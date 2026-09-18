export type QuestStatus =
  | 'RUNNING'
  | 'SUSPENDED'
  | 'READY'
  | 'NEEDS_ATTENTION'
  | 'TRIAL_ACTIVE'
  | 'TRIAL_FAILED'
  | 'COMPLETED';

export type InterruptPolicy = 'SAFE' | 'DEFERRED' | 'LOCKED';
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'TRIAL';
export type PreflightStatus = 'PASS' | 'WARNING' | 'INSUFFICIENT' | 'CRITICAL';
export type CombatPolicyMode =
  | 'NORMAL'
  | 'NO_ATTACK'
  | 'TARGET_WHITELIST'
  | 'THREAT_AVOID';
export type MissionStageTypeValue =
  | 'NAVIGATION'
  | 'DIALOG'
  | 'CHOICE'
  | 'QUIZ'
  | 'TRIAL'
  | 'ROUTE_EVENT'
  | 'DEATH'
  | 'SUPPLY'
  | 'RESULT';
export type QuestStepType =
  | 'DIALOG'
  | 'CHOICE'
  | 'REQUIREMENT'
  | 'OBJECTIVE'
  | 'TRIAL'
  | 'ROUTE_EVENT'
  | 'COMMIT';
export type CommitType =
  | 'JOB_CHANGE'
  | 'CONSUME_ITEM'
  | 'GIVE_ITEM'
  | 'SET_QUEST_VARIABLE';
export type ObjectiveCompletionMode = 'TRANSITION' | 'SERVER_AUTHORITY';

export interface QuestStep {
  id: string;
  type: QuestStepType;
  interruptPolicy: InterruptPolicy;
  [key: string]: unknown;
}

export interface MissionDialogLine {
  id: string;
  text: string;
  speaker: string | null;
  pacingMs: number;
  sourceRef: string | null;
}

export interface MissionInteractionAction {
  id: string;
  label: string;
  kind: 'SERVER_ACTION' | 'SERVER_COMMIT';
}

export interface MissionInteractionProjection {
  interactionId: string;
  adapterId: string | null;
  questId: number | null;
  authorityIdentity: {
    questSessionId: string | null;
    currentStepId: string | null;
    questId: number | null;
  };
  npcId: string | null;
  npcKey: string | null;
  npcName: string | null;
  npcVisualKey: string | null;
  dialogLines: MissionDialogLine[];
  currentLine: number;
  autoAdvanceAllowed: boolean;
  requiresPlayerInput: boolean;
  availableActions: MissionInteractionAction[];
  completed: boolean;
  revision: number;
  generation: number;
  presentationOnly: true;
  sourceRef: string | null;
}

export interface NavigationStage {
  type: 'NAVIGATION';
  map?: string;
  route?: unknown;
  progress?: unknown;
}

export interface DialogStage {
  type: 'DIALOG';
  dialog?: unknown;
}

export interface ChoiceStage {
  type: 'CHOICE';
  choices?: unknown[];
}

export interface QuizStage {
  type: 'QUIZ';
  quiz?: unknown;
}

export interface TrialStage {
  type: 'TRIAL';
  trialId?: string;
  status?: string;
}

export interface RouteEventStage extends RouteEvent {
  type: 'ROUTE_EVENT';
}

export interface DeathStage {
  type: 'DEATH';
  checkpoint?: QuestCheckpoint | null;
  deathCount?: number;
  circuitBreakerTripped?: boolean;
}

export interface SupplyStage {
  type: 'SUPPLY';
  reason?: string;
  originalObjective?: unknown;
}

export interface ResultStage {
  type: 'RESULT';
  result?: string;
  status?: QuestStatus;
  checkpoint?: QuestCheckpoint | null;
}

export type MissionStage = (
  | NavigationStage
  | DialogStage
  | ChoiceStage
  | QuizStage
  | TrialStage
  | RouteEventStage
  | DeathStage
  | SupplyStage
  | ResultStage
) & Partial<MissionInteractionProjection>;

export interface RouteEvent {
  nodeId: string;
  availableChoices: string[];
  selectedRoute: string | null;
  result: unknown;
  nextNode: string | null;
  checkpoint: unknown;
  encounterTrigger: unknown;
  failed: boolean;
  deadEnd: boolean;
  backtrack: boolean;
}

export interface QuestCheckpoint {
  stepId: string;
  completedSteps: string[];
  data: unknown;
  createdAt: string;
}

export interface SupplyReservation {
  totalHpRecovery: number;
  totalSpRecovery: number;
  reservedHpRecovery: number;
  reservedSpRecovery: number;
  availableRouteHpRecovery: number;
  availableRouteSpRecovery: number;
}

export interface QuestAuthority {
  source: 'rAthena/MariaDB';
  currentJob: number;
  baseLevel: number;
  jobLevel: number;
  questId: number | null;
  questState: number | null;
  hp: number | null;
  maxHp: number | null;
  sp: number | null;
  maxSp: number | null;
  dead: boolean;
  observedAt: string;
}

export interface QuestRuntimeState {
  stateVersion: 2;
  charId: number;
  accountId: number;
  revision: number;
  questSessionId: string | null;
  objectiveId: string | null;
  objectiveGeneration: number;
  agentLease: {
    questSessionId: string;
    objectiveId: string;
    generation: number;
    sourceRevision: number;
    issuedAt: string;
  } | null;
  processedAgentEvents: string[];
  authority: QuestAuthority;
  careerTarget: string | null;
  questId: number | null;
  currentStep: QuestStep | null;
  completedSteps: string[];
  activeTrial: { id: string; startedAt: string } | null;
  checkpoint: QuestCheckpoint | null;
  questStatus: QuestStatus;
  currentObjective: unknown;
  originalObjective: unknown;
  temporaryObjective: unknown;
  supplyPending: boolean;
  supplyReservation: SupplyReservation;
  trialInventoryLock: boolean;
  interruptPolicy: InterruptPolicy;
  combatPolicy: { mode: CombatPolicyMode; targets: number[]; names?: string[]; engageAllowedTargets?: boolean };
  previousCombatPolicy: { mode: CombatPolicyMode; targets: number[]; names?: string[] } | null;
  routeEvent: RouteEvent | null;
  missionStage: MissionStage;
  death: {
    stepId: string | null;
    count: number;
    threshold: number;
    lastDeath: unknown;
  };
  updatedAt: string;
}

export const QUEST_STATE_VERSION: 2;
export const QuestStatus: Readonly<Record<QuestStatus, QuestStatus>>;
export const InterruptPolicy: Readonly<Record<InterruptPolicy, InterruptPolicy>>;
export const RiskLevel: Readonly<Record<RiskLevel, RiskLevel>>;
export const PreflightStatus: Readonly<Record<PreflightStatus, PreflightStatus>>;
export const CombatPolicy: Readonly<Record<CombatPolicyMode, CombatPolicyMode>>;
export const MissionStageType: Readonly<
  Record<MissionStageTypeValue, MissionStageTypeValue>
>;
export const QuestStepType: Readonly<Record<QuestStepType, QuestStepType>>;
export const CommitType: Readonly<Record<CommitType, CommitType>>;
export const ObjectiveCompletionMode: Readonly<
  Record<ObjectiveCompletionMode, ObjectiveCompletionMode>
>;
export function assertInterruptPolicy(value: unknown): InterruptPolicy;
export function assertRiskLevel(value: unknown): RiskLevel;
export function assertMissionStage(stage: unknown): MissionStage;
export function assertQuestStep(step: unknown): QuestStep;
export function normalizeTargetWhitelist(targets?: unknown[]): number[];
export function normalizeTargetNameWhitelist(names?: unknown[]): string[];
export function assertCombatPolicy(policy: unknown): {
  mode: CombatPolicyMode;
  targets: number[];
  names: string[];
  engageAllowedTargets?: boolean;
};
export function assertRouteEvent(event: unknown): RouteEvent;
