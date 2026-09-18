// AC3 — Part G bounded intent queue with backpressure and expiration.
//
// The Life Director scheduler produces intents out of band. The adapter consumes
// them asynchronously through this bounded queue; it never polls a map-server
// tick and it never blocks the RO world.

export type QueueTier = 0 | 1 | 2;

export interface QueuePolicy {
  /** Hard upper bound on queued intents. */
  readonly capacity: number;
  /** Above this backlog the queue degrades. */
  readonly highWatermark: number;
  /** Below this backlog the queue returns to normal. */
  readonly lowWatermark: number;
  /** Maximum intents dispatched per drain pass. */
  readonly maxDispatchPerDrain: number;
  /** Reject new intents with priority below this when degraded. */
  readonly degradedMinPriority: number;
}

export const DEFAULT_QUEUE_POLICY: QueuePolicy = {
  capacity: 4096,
  highWatermark: 2048,
  lowWatermark: 512,
  maxDispatchPerDrain: 64,
  degradedMinPriority: 0,
};

export interface QueueEntry<T> {
  readonly id: string;
  readonly characterId: string;
  readonly priority: number;
  readonly enqueuedAtMs: number;
  readonly expiresAtMs: number;
  readonly payload: T;
}

export type EnqueueResult<T> =
  | { readonly outcome: 'ADMITTED'; readonly evicted?: QueueEntry<T> }
  | { readonly outcome: 'DUPLICATE' }
  | { readonly outcome: 'EXPIRED' }
  | { readonly outcome: 'REJECTED_FULL' }
  | { readonly outcome: 'REJECTED_BACKPRESSURE' }
  | { readonly outcome: 'EVICTED_BY_PRIORITY'; readonly evicted: QueueEntry<T> };

export class BoundedIntentQueue<T> {
  private readonly policy: QueuePolicy;
  private readonly entries: QueueEntry<T>[] = [];
  private readonly index = new Map<string, QueueEntry<T>>();
  private currentTier: QueueTier = 0;

  constructor(policy: Partial<QueuePolicy> = {}) {
    this.policy = { ...DEFAULT_QUEUE_POLICY, ...policy };
  }

  get size(): number {
    return this.entries.length;
  }

  get tier(): QueueTier {
    return this.currentTier;
  }

  has(id: string): boolean {
    return this.index.has(id);
  }

  /** Remove and return an entry by id. */
  remove(id: string): QueueEntry<T> | undefined {
    const entry = this.index.get(id);
    if (!entry) return undefined;
    this.index.delete(id);
    const at = this.entries.indexOf(entry);
    if (at >= 0) this.entries.splice(at, 1);
    return entry;
  }

  /** Drop every entry that has expired at `nowMs`; returns the dropped ids. */
  expire(nowMs: number): readonly string[] {
    const dropped: string[] = [];
    for (const entry of Array.from(this.entries)) {
      if (entry.expiresAtMs <= nowMs) {
        this.remove(entry.id);
        dropped.push(entry.id);
      }
    }
    return dropped;
  }

  enqueue(entry: QueueEntry<T>, nowMs: number): EnqueueResult<T> {
    if (entry.expiresAtMs <= nowMs) return { outcome: 'EXPIRED' };
    if (this.index.has(entry.id)) return { outcome: 'DUPLICATE' };

    this.updateTier();
    if (
      this.currentTier > 0 &&
      entry.priority < this.policy.degradedMinPriority
    ) {
      return { outcome: 'REJECTED_BACKPRESSURE' };
    }

    if (this.entries.length >= this.policy.capacity) {
      const lowest = this.lowestPriorityEntry();
      if (lowest && lowest.priority < entry.priority) {
        this.remove(lowest.id);
        this.insert(entry);
        return { outcome: 'EVICTED_BY_PRIORITY', evicted: lowest };
      }
      this.updateTier();
      return { outcome: this.currentTier > 0 ? 'REJECTED_BACKPRESSURE' : 'REJECTED_FULL' };
    }

    this.insert(entry);
    return { outcome: 'ADMITTED' };
  }

  /**
   * Highest priority first, then oldest first, bounded by maxDispatchPerDrain.
   * Expired entries are removed and never returned.
   */
  dequeueBatch(nowMs: number): readonly QueueEntry<T>[] {
    this.expire(nowMs);
    const ordered = [...this.entries].sort(
      (a, b) => b.priority - a.priority || a.enqueuedAtMs - b.enqueuedAtMs,
    );
    const batch = ordered.slice(0, this.policy.maxDispatchPerDrain);
    for (const entry of batch) this.remove(entry.id);
    this.updateTier();
    return batch;
  }

  backlog(nowMs: number): number {
    this.expire(nowMs);
    return this.entries.length;
  }

  private insert(entry: QueueEntry<T>): void {
    this.entries.push(entry);
    this.index.set(entry.id, entry);
    this.updateTier();
  }

  private lowestPriorityEntry(): QueueEntry<T> | undefined {
    let lowest: QueueEntry<T> | undefined;
    for (const entry of this.entries) {
      if (!lowest || entry.priority < lowest.priority) lowest = entry;
    }
    return lowest;
  }

  private updateTier(): void {
    const backlog = this.entries.length;
    if (backlog > this.policy.highWatermark) {
      this.currentTier = 2;
    } else if (backlog > this.policy.lowWatermark) {
      if (this.currentTier !== 2) this.currentTier = 1;
    } else {
      this.currentTier = 0;
    }
  }
}
