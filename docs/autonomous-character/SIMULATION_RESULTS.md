## SIMULATION

SEED = 180428838
CHARACTERS = 8
GAME_DAYS = 7
TICKS = 5376
DECISION_SEQUENCE_HASH = 283cf9cf

## DIVERSITY REPORT

ACTION_DISTRIBUTION_DISTANCE = 0.7113 (min pairwise 0.1875)
TARGET_SELECTION_DIVERSITY = 0.3806
TEMPORAL_PATTERN_DIVERSITY = 0.7136
RELATIONSHIP_NETWORK_DIVERSITY = 0.6018
MAX_PAIRWISE_SIMILARITY = 0.9491
DISTINCT_TOP_ACTIONS = 5

| CHARACTER | TOP_ACTIONS | SOLO% | PARTY% | SOCIAL% | QUEST% | EXPLORE% | HELP | INVITE | INVITES/DAY | MAX_INV/DAY | REPEAT_INV | UNIQUE_PARTNERS | MOST_FREQUENT_PARTNER | AVG_TICKS | MED_TICKS | P95_TICKS | SWITCHES |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 熱心祭司 | SEEK_PARTY(263), SOCIALIZE(231), HELP_NEARBY(78) | 0 | 47.6 | 34.4 | 1.3 | 0.1 | 78 | 38 | 5.43 | 6 | 0 | 7 | ac1-hunter(134) | 7.25 | 8 | 15 | 92 |
| 獨行刺客 | SOLO_FARM(217), EARN_MONEY(186), QUEST(125) | 32.3 | 1.2 | 0 | 18.6 | 0 | 0 | 1 | 0.14 | 1 | 0 | 0 | - | 12.04 | 11 | 26 | 55 |
| 功利騎士 | QUEST(436), RETURN_TOWN(88), SEEK_PARTY(78) | 0 | 11.6 | 0 | 64.9 | 0 | 0 | 15 | 2.14 | 4 | 0 | 4 | ac1-acolyte(1) | 15.83 | 9 | 42 | 42 |
| 冒險商人 | EARN_MONEY(320), SEEK_PARTY(231), QUEST(82) | 0 | 34.4 | 1.2 | 12.2 | 1 | 0 | 11 | 1.57 | 3 | 0 | 3 | ac1-acolyte(13) | 18.53 | 11 | 58 | 36 |
| 害羞法師 | QUEST(437), SOCIALIZE(125), RETURN_TOWN(64) | 0 | 0 | 18.6 | 65 | 0.1 | 0 | 0 | 0 | 0 | 0 | 7 | ac1-priest(113) | 17.97 | 15 | 46 | 37 |
| 社交型獵人 | SEEK_PARTY(583), SOCIALIZE(48), QUEST(14) | 0 | 87.9 | 7.1 | 2.1 | 0.3 | 8 | 16 | 2.29 | 4 | 0 | 7 | ac1-priest(55) | 6.71 | 8 | 32 | 17 |
| 佛系服事 | SOCIALIZE(360), IDLE_PERSONAL_TIME(160), HELP_NEARBY(74) | 0 | 10.1 | 53.6 | 0 | 0 | 74 | 12 | 1.71 | 3 | 0 | 7 | ac1-merchant(232) | 8.71 | 8 | 23 | 77 |
| 野心盜賊 | SOLO_FARM(228), EARN_MONEY(127), RETURN_TOWN(127) | 33.9 | 7.9 | 0 | 13.4 | 3.4 | 0 | 7 | 1 | 3 | 0 | 1 | ac1-priest(3) | 7.66 | 8 | 15 | 87 |

## DIVERSITY EXPLANATION

- 熱心祭司 → SEEK_PARTY: traits Sociability=78, Loyalty=80.2; dominant needs Progress=0.3, Wealth=0.2
- 獨行刺客 → SOLO_FARM: traits Independence=91.7, Sociability=19.9; dominant needs Social=100, Novelty=88.6
- 功利騎士 → QUEST: traits Curiosity=34.4, Discipline=82.1, Initiative=75.4; dominant needs Social=79, Safety=15
- 冒險商人 → EARN_MONEY: traits Ambition=77.8, Discipline=50; dominant needs Safety=6.2, Novelty=1.4
- 害羞法師 → QUEST: traits Curiosity=74.8, Discipline=59.2, Initiative=34.5; dominant needs Social=47.8, Safety=37.3
- 社交型獵人 → SEEK_PARTY: traits Sociability=89.2, Loyalty=64.3; dominant needs Wealth=14.6, Belonging=0
- 佛系服事 → SOCIALIZE: traits Sociability=60.4, Empathy=78.3; dominant needs Progress=85.6, Wealth=40.2
- 野心盜賊 → SOLO_FARM: traits Independence=75.1, Sociability=40.1; dominant needs Novelty=91.6, Social=79.4

## ACCEPTANCE

- EXPLAINABILITY: PASS (5376 traces, 0 incomplete)
- SAFETY_PRIORITY: PASS (0 violations)
- PERMISSION_SAFETY: PASS (0 violations)
- ANTI_THRASH: PASS (max switches 92 <= 96; median run 8 ticks >= 2; 1 tick = 15 in-game minutes)
- SOCIAL_SPAM_GUARDRAILS: PASS (REPEAT_INVITE_WITHIN_COOLDOWN=0; MAX_INITIATIONS_PER_DAY=6 <= 6)
- DIVERSITY: PASS (ACTION_DISTRIBUTION_DISTANCE=0.7113, TARGET_SELECTION_DIVERSITY=0.3806, TEMPORAL_PATTERN_DIVERSITY=0.7136, RELATIONSHIP_NETWORK_DIVERSITY=0.6018, distinctTopActions=5)
- WORLD_OPPORTUNITY_RESPONSE: PASS (selectedUnavailable=0, maxBlockedTicks=661 (filtered, never attempted))
- RELATIONSHIP_EFFECT: PASS (2064 relationship events, partnerVariety=true)

ACCEPTANCE_PASS = YES
