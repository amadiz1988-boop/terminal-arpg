// Phase D — eight deterministic V1 autonomous character fixtures.
//
// These are validation archetypes, NOT permanent stereotypes.
// Profession is a descriptive label only and NEVER forces personality.
// All eight run through the SAME policy engine; only inputs differ
// (traits, needs, relationships, goals, permissions/history).

import { createTraits } from '../personality';
import { createNeeds } from '../needs';
import { profileForKind } from '../permissions';
import type {
  CharacterGoals,
  NeedVector,
  PermissionProfile,
  TraitVector,
} from '../types';

export interface ArchetypeFixture {
  readonly id: string;
  readonly name: string;
  readonly professionLabel: string;
  readonly description: string;
  readonly traits: TraitVector;
  readonly needs: NeedVector;
  readonly goals: CharacterGoals;
  readonly permissions: PermissionProfile;
}

function goals(weights: CharacterGoals['weights'], ids: readonly string[]): CharacterGoals {
  return { weights, activeGoalIds: ids };
}

export const ARCHETYPE_FIXTURES: readonly ArchetypeFixture[] = [
  {
    id: 'ac1-priest',
    name: '熱心祭司',
    professionLabel: 'Priest',
    description: 'High empathy and sociability; seeks to help and stay close to others.',
    traits: createTraits({
      Sociability: 78, Initiative: 60, Independence: 25, RiskTolerance: 35, Discipline: 55,
      Curiosity: 50, Empathy: 88, Ambition: 40, Loyalty: 80, Adaptability: 60,
    }),
    needs: createNeeds({ Safety: 20, Social: 45, Progress: 30, Wealth: 25, Novelty: 30, Belonging: 50 }),
    goals: goals({ HELP_NEARBY: 1, SEEK_PARTY: 0.6, SOCIALIZE: 0.5, QUEST: 0.3 }, ['support_companions']),
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
  },
  {
    id: 'ac1-assassin',
    name: '獨行刺客',
    professionLabel: 'Assassin',
    description: 'Highly independent and risk-tolerant; prefers solo high-reward activity.',
    traits: createTraits({
      Sociability: 20, Initiative: 62, Independence: 92, RiskTolerance: 78, Discipline: 70,
      Curiosity: 55, Empathy: 30, Ambition: 68, Loyalty: 35, Adaptability: 45,
    }),
    needs: createNeeds({ Safety: 30, Social: 10, Progress: 55, Wealth: 45, Novelty: 35, Belonging: 10 }),
    goals: goals({ SOLO_FARM: 1, EARN_MONEY: 0.7, QUEST: 0.4 }, ['solo_mastery']),
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
  },
  {
    id: 'ac1-knight',
    name: '功利騎士',
    professionLabel: 'Knight',
    description: 'Disciplined and ambitious; optimizes advancement and wealth.',
    traits: createTraits({
      Sociability: 45, Initiative: 75, Independence: 55, RiskTolerance: 55, Discipline: 82,
      Curiosity: 35, Empathy: 35, Ambition: 88, Loyalty: 60, Adaptability: 40,
    }),
    needs: createNeeds({ Safety: 25, Social: 25, Progress: 45, Wealth: 45, Novelty: 20, Belonging: 30 }),
    goals: goals({ EARN_MONEY: 0.8, QUEST: 1.5, SOLO_FARM: 0.6, SEEK_PARTY: 0.7, RETURN_TOWN: 0.5 }, ['maximize_advancement']),
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
  },
  {
    id: 'ac1-merchant',
    name: '冒險商人',
    professionLabel: 'Merchant',
    description: 'Curious, adaptable and opportunity-driven; explores and earns.',
    traits: createTraits({
      Sociability: 65, Initiative: 80, Independence: 50, RiskTolerance: 72, Discipline: 50,
      Curiosity: 85, Empathy: 45, Ambition: 78, Loyalty: 40, Adaptability: 75,
    }),
    needs: createNeeds({ Safety: 20, Social: 40, Progress: 45, Wealth: 55, Novelty: 50, Belonging: 30 }),
    goals: goals({ EXPLORE: 0.9, EARN_MONEY: 1, QUEST: 0.5, SEEK_PARTY: 0.4 }, ['discover_and_trade']),
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
  },
  {
    id: 'ac1-mage',
    name: '害羞法師',
    professionLabel: 'Mage',
    description: 'Introverted but curious and capable alone; avoids social initiation.',
    traits: createTraits({
      Sociability: 25, Initiative: 35, Independence: 70, RiskTolerance: 30, Discipline: 60,
      Curiosity: 75, Empathy: 60, Ambition: 45, Loyalty: 50, Adaptability: 55,
    }),
    needs: createNeeds({ Safety: 35, Social: 15, Progress: 50, Wealth: 30, Novelty: 45, Belonging: 20 }),
    goals: goals({ QUEST: 0.9, EXPLORE: 0.7, SOLO_FARM: 0.6 }, ['quiet_study']),
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
  },
  {
    id: 'ac1-hunter',
    name: '社交型獵人',
    professionLabel: 'Hunter',
    description: 'Highly social, adaptable and cooperative; prefers group activity.',
    traits: createTraits({
      Sociability: 90, Initiative: 72, Independence: 30, RiskTolerance: 60, Discipline: 50,
      Curiosity: 60, Empathy: 55, Ambition: 55, Loyalty: 65, Adaptability: 70,
    }),
    needs: createNeeds({ Safety: 20, Social: 55, Progress: 35, Wealth: 30, Novelty: 40, Belonging: 55 }),
    goals: goals({ SEEK_PARTY: 1, JOIN_FRIEND: 0.9, SOCIALIZE: 0.7, HELP_NEARBY: 0.5 }, ['never_hunt_alone']),
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
  },
  {
    id: 'ac1-acolyte',
    name: '佛系服事',
    professionLabel: 'Acolyte',
    description: 'Low ambition and risk; content, gentle, steady and unhurried.',
    traits: createTraits({
      Sociability: 60, Initiative: 25, Independence: 45, RiskTolerance: 28, Discipline: 40,
      Curiosity: 45, Empathy: 78, Ambition: 18, Loyalty: 62, Adaptability: 55,
    }),
    needs: createNeeds({ Safety: 30, Social: 40, Progress: 15, Wealth: 20, Novelty: 25, Belonging: 40 }),
    goals: goals({ IDLE_PERSONAL_TIME: 1, SOCIALIZE: 0.6, HELP_NEARBY: 0.6, RETURN_TOWN: 0.4 }, ['peaceful_days']),
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
  },
  {
    id: 'ac1-thief',
    name: '野心盜賊',
    professionLabel: 'Thief',
    description: 'Ambitious and risk-seeking; driven by wealth and advancement.',
    traits: createTraits({
      Sociability: 40, Initiative: 80, Independence: 75, RiskTolerance: 80, Discipline: 45,
      Curiosity: 70, Empathy: 30, Ambition: 92, Loyalty: 45, Adaptability: 65,
    }),
    needs: createNeeds({ Safety: 25, Social: 20, Progress: 55, Wealth: 60, Novelty: 50, Belonging: 15 }),
    goals: goals({ EARN_MONEY: 0.6, SOLO_FARM: 1.4, EXPLORE: 1.3, QUEST: 0.3 }, ['get_rich_fast']),
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
  },
];

export function archetypeById(id: string): ArchetypeFixture | undefined {
  return ARCHETYPE_FIXTURES.find((a) => a.id === id);
}
