// TypeScript declarations for PULSE (pulse-index.mjs). PULSE itself is plain JavaScript; this file only describes it.
// Shapes that the host fills in freely (conversation views, decision results, low-level state) are typed loosely on purpose.

export type SliderId = 'sociability' | 'assertiveness' | 'empathy' | 'patience' | 'confidence' | 'trust' | 'ambition' | 'impulsiveness' | 'riskTolerance' | 'humour' | 'discipline' | 'emotionalControl';
export type CommId = 'messageLength' | 'emojiUsage' | 'formality' | 'sarcasm' | 'responseFrequency' | 'initiationFrequency' | 'affectionExpression' | 'directness';
export type Tone = 'warm' | 'shy' | 'sarcastic' | 'blunt' | 'playful' | 'formal' | 'lazy' | 'neutral';
export type Emotion = 'happy' | 'sad' | 'angry' | 'anxious' | 'excited' | 'embarrassed' | 'jealous' | 'stressed' | 'lonely' | 'frustrated' | 'calm' | 'disappointed';
export type Reaction = 'approve' | 'amused' | 'indifferent' | 'disapprove' | 'outraged' | 'fearful' | 'gleeful' | 'grateful' | 'hurt';
export type Behaviour = 'praise' | 'laugh' | 'ignore' | 'judge' | 'report' | 'confront' | 'avoid' | 'flee' | 'celebrate' | 'thank';
export type AvailabilityState = 'free' | 'working' | 'busy' | 'sleeping';

export interface PulseProfile { version: number; presetId: string | null; personality: Record<SliderId, number>; traits: string[]; communication: Record<CommId, number> }
export interface EmotionState { v: Record<Emotion, number>; at: number }
export type Rng = () => number;

export interface PulseContext {
  relationship?: number; mood?: number; day?: number; messageIndex?: number; activity?: string | null; favourSize?: 'small' | 'medium' | 'large';
  recentSameIntent?: number; availability?: { now?: string; proposed?: string; suggestedSlot?: string }; proposedSlot?: string;
  scoreBias?: number; toneBias?: Partial<Record<Tone, number>> | null; forceReply?: boolean; content?: PulseContent;
}
export interface PulseReply {
  npcId: string; intent: string; outcome: string; tone: Tone | null; text: string | null; reason?: string; altActivity?: string | null;
  debug: { gates: string[]; score: number | null; tone?: string };
}

// ---------- content and packs ----------
export interface ActionDef { label?: string; tags?: string[]; morality?: number; severity?: number }
export interface ActivityDef { tags: string[]; risk: number; social: number; phrase: string }
type ToneLines = Partial<Record<Tone, string[]>>;
export interface PulsePack {
  id: string; name?: string; description?: string;
  activities?: Record<string, ActivityDef>; removeActivities?: string[];
  threads?: Record<string, any> | any[]; removeThreads?: string[]; threadPatches?: Record<string, { chain?: Record<string, string[]>; initiate?: Record<string, any>; affinity?: Record<string, number> }>;
  sharedNodes?: Record<string, any>; lines?: Record<string, Record<string, ToneLines>>; playerOptions?: Record<string, any>;
  timePhrases?: Record<string, string[]>; defaults?: Record<string, string>; emoji?: Partial<Record<Tone, string[]>>;
  traits?: Record<string, any>; presets?: Array<{ id: string; name?: string; sliders: Partial<Record<SliderId, number>>; traits?: string[] }>;
  stimuli?: Record<string, Partial<Record<Emotion, number>>>; remarks?: Record<string, Partial<Record<Tone, string>>>;
  actions?: Record<string, ActionDef>; tagAttitudes?: Record<string, { sliders?: Partial<Record<SliderId, number>>; traits?: Record<string, number> }>;
  reactionLines?: Partial<Record<Reaction, ToneLines>>; reactionLinesByTag?: Record<string, Partial<Record<Reaction, ToneLines>>>;
  reactionLinesByAction?: Record<string, Partial<Record<Reaction, ToneLines>>>; reactionFollowUps?: Partial<Record<Reaction, string>>;
}
export interface PulseContent {
  packs: string[]; activities: Record<string, { tags: string[]; risk: number; social: number }>; activityPhrases: Record<string, string>;
  timePhrases: Record<string, string[]>; defaults: { activity: string; altActivity: string; time: string; [k: string]: string }; emoji: Record<string, string[]>;
  playerOptions: Record<string, { label: string; wordings: string[] | Record<string, string[]> }>; responses: Record<string, Record<string, Record<string, string[]>>>;
  traits: Record<string, any>; presets: Array<{ id: string; name: string; sliders: Partial<Record<SliderId, number>>; traits: string[] }>;
  stimuli: Record<string, Partial<Record<Emotion, number>>>; remarks: Record<string, Record<string, string>>; sharedNodes: Record<string, any>; threads: Record<string, any>;
  actions: Record<string, ActionDef>; tagAttitudes: Record<string, any>; reactionLines: Record<string, ToneLines>;
  reactionLinesByTag: Record<string, Record<string, ToneLines>>; reactionLinesByAction: Record<string, Record<string, ToneLines>>; reactionFollowUps: Record<string, string>;
}
export function definePack<T extends PulsePack>(pack: T): T;
export function createContent(packs?: PulsePack[], opts?: { includeExtras?: boolean }): PulseContent;
export function describeContent(c: PulseContent): Record<string, string[]>;
export const BASE_CONTENT: PulseContent;
export const REMARKS: Record<string, Record<string, string>>;

// ---------- time ----------
export interface ClockOptions { hoursPerDay?: number; slots?: Array<{ id: string; from: number; to: number }>; fallbackSlot?: string; quietSlots?: string[] }
export interface Clock { hoursPerDay: number; hourOf(now: number): number; dayOf(now: number): number; slotOf(hour: number): string; isQuiet(slot: string): boolean; slotIds(): string[] }
export function makeClock(opts?: ClockOptions): Clock;
export const DEFAULT_SLOTS: ReadonlyArray<{ id: string; from: number; to: number }>;
export const DEFAULT_CLOCK: Clock;

// ---------- reactions ----------
export interface ActionInput extends ActionDef { type: string; victim?: string; beneficiary?: string }
export interface ReactionContext { crowd?: number; selfStanding?: number; victimRelation?: number; danger?: number }
export interface ReactOptions {
  now: number; lines?: number; context?: ReactionContext | Record<string, ReactionContext> | ((npcId: string) => ReactionContext);
  witnessed?: boolean; apply?: boolean; force?: boolean; playerName?: string; victimName?: string; nonce?: string | number;
}
export interface ReactionResult {
  npcId: string; action: string; tags: string[]; reaction: Reaction; stance: number; intensity: number; behaviour: Behaviour; speaks: boolean;
  lines: string[]; tone: Tone | null; severity: number; morality: number; personal: 'victim' | 'beneficiary' | null; witnessed: boolean;
  seenBefore: number; followUp: string | null; factors: Array<[string, number]>;
}
/** The minimal NPC shape the pure reaction functions read (a Pulse NPC record satisfies it). */
export interface ReactingNpc {
  id: string; profile: PulseProfile; relationship: { value: number; trust: number }; emotions: EmotionState; memory: NpcMemory; attitudes?: Record<string, number>;
}
export function evaluateReaction(npc: ReactingNpc, action: string | ActionInput, opts: ReactOptions & { context?: ReactionContext }, env?: { content?: PulseContent; seed?: string }): ReactionResult;
export function resolveAction(content: PulseContent, action: string | ActionInput): Required<Pick<ActionInput, 'type' | 'tags' | 'morality' | 'severity'>> & ActionInput;
export function attitudeToward(npc: ReactingNpc, tag: string, content?: PulseContent): number;
export function conformity(npc: ReactingNpc): number;
export function opinionOf(npc: ReactingNpc, now: number): Opinion;
export interface Opinion { npcId: string; value: number; label: 'hostile' | 'cold' | 'neutral' | 'friendly' | 'devoted'; trust: number; sentiment: number; grievance: number; warmth: number }
export const REACTIONS: Reaction[];
export const REACTION_LINES: Record<Reaction, ToneLines>;
export const TAG_ATTITUDES: Record<string, any>;

// ---------- memory ----------
export interface Memory { id: string; kind: string; subject: string; summary: string; importance: number; valence: number; tags: string[]; topic: string | null; data: Record<string, any>; halfLife: number; createdAt: number; touchedAt: number; strength: number; recalls: number }
export class NpcMemory {
  constructor(opts?: { maxMemories?: number });
  maxMemories: number;
  add(spec: { kind: string; now: number; summary?: string; importance?: number | string; valence?: number; tags?: string[]; topic?: string | null; data?: Record<string, any>; subject?: string; halfLife?: number; strength?: number }): Memory;
  get(id: string): Memory | null; all(): Memory[];
  recall(q: { now: number; tags?: string[]; kinds?: string[]; topic?: string; subject?: string; limit?: number; minStrength?: number; touch?: boolean }): Array<{ memory: Memory; strength: number; relevance: number }>;
  aggregate(now: number): { sentiment: number; trust: number; grievance: number; warmth: number; unresolvedConflicts: number; openPromises: number; brokenPromises: number; betrayals: number; keptPromises: number };
  learnFact(key: string, value: unknown, now: number, confidence?: number): unknown; getFact(key: string): unknown; facts(): Record<string, unknown>;
  prune(now: number): void; compact(now: number, threshold?: number): number; serialize(): any; static restore(data: any): NpcMemory;
  [k: string]: any;
}
export const IMPORTANCE: Record<'trivial' | 'minor' | 'moderate' | 'major' | 'core', number>;
export const MEMORY_KINDS: Record<string, any>;
export function strengthAt(m: Memory, now: number): number;

// ---------- emotions ----------
export const EMOTIONS: Emotion[];
export const EMOTION_DEFS: Record<Emotion, { halfLife: number; valence: number; opposes: Emotion[] }>;
export const STIMULI: Record<string, Partial<Record<Emotion, number>>>;
export function createEmotionState(profile: PulseProfile, now?: number): EmotionState;
export function emotionValues(state: EmotionState, profile: PulseProfile, now: number): Record<Emotion, number>;
export function stimulate(state: EmotionState, profile: PulseProfile, stimulus: { type: string; magnitude?: number; effects?: Partial<Record<Emotion, number>> }, now: number): { changes: Partial<Record<Emotion, number>>; dominant: { emotion: Emotion; intensity: number } };
export function absence(state: EmotionState, profile: PulseProfile, hours: number, now: number): number;
export function dominant(state: EmotionState, profile: PulseProfile, now: number): { emotion: Emotion; intensity: number };
export function moodOf(state: EmotionState, profile: PulseProfile, now: number): number;
export function describeEmotion(state: EmotionState, profile: PulseProfile, now: number): { emotion: Emotion; intensity: number; mood: number; mode: string; visibility: number; label: string };
export function expression(profile: PulseProfile, emotion: Emotion, intensity?: number): { mode: 'outburst' | 'withdrawn' | 'masked' | 'vent' | 'open'; visibility: number; emotion: Emotion; intensity: number };
export function behaviourModifiers(state: EmotionState, profile: PulseProfile, now: number): Record<string, number>;
export function toneBias(profile: PulseProfile, state: EmotionState, now: number): Record<string, number>;
export function commShift(profile: PulseProfile, state: EmotionState, now: number): Record<string, number>;
export function baselineOf(profile: PulseProfile): Record<Emotion, number>;
export function settle(state: EmotionState, profile: PulseProfile, now: number): EmotionState;
export function halfLifeFor(profile: PulseProfile, emotion: Emotion): number;
export const bandOf: (v: number) => string;
export function stimulusFromMemory(mem: Memory, strength?: number): { type: string; magnitude: number } | null;

// ---------- styles ----------
export const STYLES: Record<string, any>;
export const STYLE_IDS: string[];
export function evaluateStyle(profile: PulseProfile, style: string, ctx?: Record<string, any>): { style: string; score: number; reaction: 'good' | 'neutral' | 'bad'; factors: Array<[string, number]> };
export function styleTendencies(profile: PulseProfile, relationship?: number, content?: PulseContent): Record<string, number>;
export function toneToStyles(tone: string): string[];
export function styleToTone(style: string): Record<string, number>;
export function describeCompatibility(profile: PulseProfile, relationship?: number, content?: PulseContent): Record<string, any>;
export function consequenceOf(style: string, reaction: 'good' | 'neutral' | 'bad', score?: number): { relationship: number; trust: number; stimulus: { type: string; magnitude: number } | null; memory: { kind: string; valence: number } | null };

// ---------- PULSE 1 core ----------
export function generateProfile(opts?: { seed?: string; presetId?: string; personality?: Partial<Record<SliderId, number>>; traits?: string[]; communication?: Partial<Record<CommId, number>>; content?: PulseContent }): PulseProfile;
export function migrateProfile(profile: unknown, opts?: { content?: PulseContent; seed?: string }): PulseProfile;
export function respond(npc: { id: string; name?: string; pulse?: PulseProfile }, intentId: string, context?: PulseContext): PulseReply;
export function renderOutcome(npc: { id: string; pulse?: PulseProfile }, intentId: string, outcome: string, context?: PulseContext): PulseReply;
export function toneScores(profile: PulseProfile, rel: number, content?: PulseContent): Record<Tone, number>;
export function makeRng(seed: string | number): Rng;
export function weightedPick<T>(entries: Array<[T, number]>, rng: Rng): T;
export function fillPlaceholders(line: string, vars: Record<string, string | null | undefined>): string;
export function validateLibrary(content?: PulseContent): { errors: string[]; coverage: Record<string, any>; totalLines: number };
export function playerOptions(content?: PulseContent): Array<{ intent: string; kind: string; label: string }>;
export function renderPlayerOption(intentId: string, context?: PulseContext, rng?: Rng): string;
export function bandLabel(v: number): string;
export const SLIDER_IDS: SliderId[]; export const SLIDERS: Record<SliderId, { low: string; high: string }>; export const COMM_IDS: CommId[]; export const TONES: Tone[];
export const INTENTS: Record<string, any>; export const ACTIVITIES: Record<string, { tags: string[]; risk: number; social: number }>;
export const PRESETS: Array<{ id: string; name: string; sliders: Record<SliderId, number>; traits: string[] }>; export const TRAITS: Record<string, any>; export const TUNING: Record<string, any>;
export const DEFAULT_CONTEXT: Required<Omit<PulseContext, 'content' | 'proposedSlot'>>; export const GENERAL_OUTCOMES: string[]; export const BANDS: Array<[number, string]>; export const SLOTS: string[];

// ---------- state, bridge, lower-level classes ----------
export function createNpcState(spec: NpcSpec, opts?: { content?: PulseContent }): any;
export function serializeNpc(npc: any): any;
export function restoreNpc(data: any, opts?: { now?: number; content?: PulseContent }): any;
export const STATE_VERSION: number;
export const decisions: Record<string, (...args: any[]) => any>;
export const effects: Record<string, (...args: any[]) => any>;
export class ConversationManager { constructor(opts?: Record<string, any>); [k: string]: any }
export class InitiationPlanner { constructor(opts?: Record<string, any>); [k: string]: any }
export function validateThreads(threads: Record<string, any>, shared?: Record<string, any>, content?: PulseContent | null): { errors: string[] };
export function buildThreadLibrary(opts?: { includeExtras?: boolean; packs?: PulsePack[] }): Record<string, any>;
export const END_HOOKS: Record<string, any>; export const MAX_STEPS: number;
export function slotOfHour(h: number, clock?: Clock): string;
export const BRIDGE_METHODS: readonly string[];
export function handleRequest(pulse: Pulse, req: any): { id: unknown; ok: boolean; result?: unknown; error?: string };
export function createBridge(pulse: Pulse): { pulse: Pulse; handle(req: any): any; handleText(text: string): string };

// ---------- the SDK ----------
export interface NpcSpec {
  id: string; name?: string; pulse?: PulseProfile; seed?: string; presetId?: string; personality?: Partial<Record<SliderId, number>>; traits?: string[];
  communication?: Partial<Record<CommId, number>>; relationship?: number; trust?: number; now?: number; flags?: Record<string, unknown>;
  circumstances?: Record<string, unknown>; attitudes?: Record<string, number>; maxMemories?: number;
}
export interface PulseOptions {
  seed?: string; packs?: PulsePack[]; content?: PulseContent; time?: ClockOptions; threads?: Record<string, any>; excludeThreads?: string[]; excludeCategories?: string[];
  globalMaxPerDay?: number; initiationRate?: number; unansweredLimit?: number; nudgeAfterHours?: number; endHooks?: Record<string, any>;
}
export interface Env { now: number; [k: string]: any }
export interface PulseEvent { type: string; npcId: string; at: number; [k: string]: any }
export const PULSE_VERSION: string;
export class Pulse {
  constructor(options?: PulseOptions);
  seed: string; content: PulseContent; clock: Clock;
  registerNpc(spec: NpcSpec): any; removeNpc(id: string): boolean; hasNpc(id: string): boolean; npcIds(): string[]; getNpc(id: string): any;
  setRelationship(id: string, value: number, trust?: number): { value: number; trust: number };
  setCircumstances(id: string, flags: Record<string, unknown>): Record<string, unknown>; setFlags(id: string, flags: Record<string, unknown>): Record<string, unknown>;
  drainEvents(): PulseEvent[]; clockInfo(opts: Env): { now: number; day: number; hour: number; slot: string; quiet: boolean; hoursPerDay: number };
  describeContent(): Record<string, string[]>; playerOptions(): Array<{ intent: string; kind: string; label: string }>; playerLine(intent: string, context?: PulseContext): string;
  react(id: string, action: string | ActionInput, opts: ReactOptions): ReactionResult & { effects: { relationship: number; trust: number; emotions: Record<string, number> } | null; applied: boolean };
  reactAll(ids: string[] | 'all', action: string | ActionInput, opts: ReactOptions): Array<ReactionResult & { effects: any; applied: boolean }>;
  opinionOf(id: string, opts: Env): Opinion; setAttitudes(id: string, map: Record<string, number | null>): Record<string, number>; attitudes(id: string): { conformity: number; tags: Record<string, number> };
  interact(id: string, intent: string, opts: Env & Record<string, any>): any; decide(id: string, kind: string, situation: Record<string, any>, opts: Env): any;
  topics(id: string, opts: Env): Array<{ threadId: string; label: string; category: string; ok: boolean; reason: string | null }>;
  startConversation(id: string, opts: Env & { threadId?: string; initiator?: 'player' | 'npc' }): any; currentConversation(id: string): any; getConversationView(id: string, opts: Env): any;
  chooseOption(id: string, optionId: string, opts: Env): any; endConversation(id: string, opts: Env): any;
  updateEmotion(id: string, stimulus: { type: string; magnitude?: number; effects?: Partial<Record<Emotion, number>> }, opts: Env): any; getEmotion(id: string, opts: Env): any;
  recordEvent(id: string, event: { type: string; [k: string]: any }, opts: Env): any; tick(id: string, opts: Env & { graceHours?: number }): { brokenPromises: string[] }; tickAll(opts: Env): Record<string, { brokenPromises: string[] }>;
  pollInitiations(opts: Env): any[]; inspectInitiation(id: string, opts: Env): any; openInitiation(id: string, opts: Env & { threadId?: string }): any; pendingInitiation(id: string): any;
  recall(id: string, query: { now: number; tags?: string[]; kinds?: string[]; topic?: string; limit?: number }): any[]; facts(id: string): Record<string, unknown>;
  remember(id: string, spec: any): Memory; memorySummary(id: string, opts: Env): any; explain(id: string, opts: Env): any;
  exportNpc(id: string): any; importNpc(data: any, opts?: { replace?: boolean; now?: number }): any; exportState(): any; importState(state: any, opts?: { now?: number }): string[];
}
