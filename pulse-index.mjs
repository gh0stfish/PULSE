// PULSE package entry point. Most games only need `Pulse` (and maybe `definePack`).
export { Pulse, PULSE_VERSION } from './pulse-sdk.mjs';
export { definePack, createContent, describeContent, BASE_CONTENT, REMARKS } from './pulse-content.mjs';
export { makeClock, DEFAULT_SLOTS, DEFAULT_CLOCK } from './pulse-time.mjs';
export { defineWorld, DEFAULT_WORLD, NPC_ACTIONS, MOVES, WORLD_VERSION, checkAction, fallbackAction, ACTION_FALLBACKS, maskActions, checkMove, excludedByRules, checkLine, gateLine, wordsFor, describeWorld } from './pulse-world.mjs';
export { BeliefStore, SOURCES as BELIEF_SOURCES, BELIEF_LIMITS, RELATIONS, DEFAULT_IMPLIES, eventTriples, impliedBy, learn, clashes, sourceWeight } from './pulse-beliefs.mjs';
export { observeEvent, informNpc, noticeChance, personSalience, trustIn, PERCEPTION, TIES } from './pulse-observe.mjs';
export { INTENTION_ACTIONS, INTENTION_PRIORS, INTENTION_LIMITS, INTENTION_STATUS, priorScores, softmaxPick, temperatureOf, persistenceOf, delayOf, listenersOf } from './pulse-intentions.mjs';
export { LEARNING, FEATURES, features, learnedTerm, rewardOf, banditUpdate, expectSurprise, consolidate, REACTION_DRIFT, OUTCOME_DRIFT } from './pulse-learning.mjs';
export { createBridge, handleRequest, BRIDGE_METHODS } from './pulse-bridge.mjs';
export { evaluateReaction, resolveAction, attitudeToward, conformity, opinionOf } from './pulse-reactions.mjs';
export { REACTIONS, REACTION_LINES, TAG_ATTITUDES } from './pulse-reactions-library.mjs';

// Lower-level building blocks, for hosts that want finer control.
export { NpcMemory, IMPORTANCE, KINDS as MEMORY_KINDS, strengthAt } from './pulse-memory.mjs';
export { EMOTIONS, EMOTION_DEFS, STIMULI, createEmotionState, emotionValues, stimulate, absence, dominant, moodOf, describe as describeEmotion, expression,
  behaviourModifiers, toneBias, commShift, baselineOf } from './pulse-emotions.mjs';
export { STYLES, STYLE_IDS, evaluateStyle, styleTendencies, toneToStyles, styleToTone, describeCompatibility, consequenceOf } from './pulse-styles.mjs';
export * as decisions from './pulse-decisions.mjs';
export * as effects from './pulse-effects.mjs';
export { ConversationManager, validateThreads, buildThreadLibrary, END_HOOKS, MAX_STEPS } from './pulse-conversation-manager.mjs';
export { InitiationPlanner, slotOfHour } from './pulse-initiation.mjs';
export { createNpcState, serializeNpc, restoreNpc, STATE_VERSION } from './pulse-state.mjs';
// PULSE 1 core
export { generateProfile, migrateProfile, respond, renderOutcome, toneScores, makeRng, validateLibrary, playerOptions, renderPlayerOption, bandLabel } from './pulse-engine.mjs';
export { SLIDER_IDS, SLIDERS, COMM_IDS, TONES, INTENTS, ACTIVITIES, PRESETS, TRAITS, TUNING } from './pulse-data.mjs';
