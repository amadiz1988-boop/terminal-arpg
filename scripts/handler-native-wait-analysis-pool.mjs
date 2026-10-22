// G8L-211 CI speed (test helper only, the guard itself is unchanged): one analyze() of the real tree takes tens of
// seconds and the guard's tests ask for ~30 of them, one after another. A test file lists the file sets it is about to
// analyze; they are computed up front in worker threads (one guard module per worker) and kept by the content of the
// files. analyze() in the test then returns the stored answer for exactly the same files, or computes it in-process as
// before for anything not listed, so a stale or missing list only costs time and never changes an answer.
import { createHash } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

export const treeKey = (files) => {
  const hash = createHash('sha256');
  for (const { path, text } of files) hash.update(path).update('\0').update(text).update('\0');
  return hash.digest('hex');
};

// The same heap ceiling the CLI and the test runner use (--max-old-space-size=2048), per worker.
const WORKER_LIMITS = { maxOldGenerationSizeMb: 2048 };
export const defaultWorkers = () => Math.max(1, Math.min(4, availableParallelism() - 1));

// fileSets: arrays of { path, text }. Returns Map(treeKey -> analysis); duplicates are analyzed once.
export async function analyzeAll(fileSets, { guardUrl, root, workers = defaultWorkers() }) {
  const jobs = new Map();
  for (const files of fileSets) jobs.set(treeKey(files), files);
  const queue = [...jobs];
  const out = new Map();
  const runWorker = () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { guardUrl, root }, resourceLimits: WORKER_LIMITS });
    const next = () => {
      const job = queue.shift();
      if (!job) { worker.terminate().then(() => resolve(), reject); return; }
      worker.postMessage(job);
    };
    worker.on('message', ([key, analysis]) => { out.set(key, analysis); next(); });
    worker.on('error', reject);
    worker.on('exit', (code) => { if (queue.length || code > 1) reject(new Error(`analysis worker exited ${code}`)); });
    worker.once('online', next);
  });
  await Promise.all(Array.from({ length: Math.min(workers, queue.length) }, runWorker));
  return out;
}

if (!isMainThread && workerData?.guardUrl) {
  const guard = await import(workerData.guardUrl);
  parentPort.on('message', ([key, files]) => parentPort.postMessage([key, guard.analyze(files, { root: workerData.root })]));
}
