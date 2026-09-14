import type {
  MissionInteractionProjection,
  MissionStage,
  QuestRuntimeState,
} from './contracts.mjs';

export const DEFAULT_DIALOG_AUTO_DELAY_MS: 2400;

export function dialogPacingMs(value: unknown): number;

export function defineMissionInteractionDefinitions(
  definitions?: Record<string, unknown>,
): Readonly<Record<string, unknown>>;

export function projectMissionInteractionStage(input: {
  state: QuestRuntimeState;
  adapter: Record<string, unknown>;
  adapterState: Record<string, unknown> | null;
  adapterStatus: Record<string, unknown> | null;
  publicState: QuestRuntimeState & { missionStage: MissionStage };
}): Readonly<MissionStage & MissionInteractionProjection>;
