// PULSE 3.0 action learning: the learned part of the action policy, player expectations, and the daily consolidation pass.
//
//   score(a) = prior(a | temperament, reaction) + clip(w_a . x, +-0.3 |prior(a)|)        (spec, Action policy)
//   reward r = 0.5 x game outcome + 0.3 x change in the NPC's own mood + 0.2 x goal met   (a part not known is left out, the rest
//   share its weight: no outcome gives 0.6 mood + 0.4 goal)
//   w_a <- w_a + eta (r - rbar) x,   rbar <- 0.9 rbar + 0.1 r,   eta = 0.05 x (0.5..2 by the NPC's top emotion), each weight in -1..1
//
// Once per game day the consolidation pass runs: weights shrink 1% toward 0, expectation counts 5%, beliefs not refreshed that day
// drift 2% toward 0.5 (locked facts never move), and the temperament drifts a little after strong events, never more than 10 points
// from its birth values. Nothing here is random: the same events and outcomes give the same weights, byte for byte.

import { EMOTIONS, emotionValues, moodOf } from './pulse-emotions.mjs';
import { SLIDER_IDS } from './pulse-data.mjs';

export const LEARNING_VERSION = 1;
export const LEARNING = Object.freeze({ eta: 0.05, share: 0.3, rbarKeep: 0.9, shrink: 0.01, expectShrink: 0.05, beliefDrift: 0.02,
  driftStep: 0.5, driftMax: 10, surpriseCap: 4, strongReaction: 70, strongReward: 0.5, pendingMax: 48, decimals: 4 });

// The context feature vector x (spec: about 48 numbers). A bias, the 12 emotions, 8 personality values, the relationship to the target,
// confidence in the top 3 beliefs about the target, the reaction (one-hot) and the event's act and tags hashed into 16 slots.
export const FEATURE_SLIDERS = Object.freeze(['sociability', 'assertiveness', 'empathy', 'confidence', 'impulsiveness', 'discipline', 'emotionalControl', 'trust']);
export const FEATURE_REACTIONS = Object.freeze(['approve', 'amused', 'indifferent', 'gleeful', 'grateful', 'disapprove', 'fearful', 'outraged', 'hurt']);
export const TAG_SLOTS = 16;
export const FEATURES = Object.freeze(['bias', ...EMOTIONS.map(e => 'emotion:' + e), ...FEATURE_SLIDERS.map(s => 'trait:' + s), 'relationship',
  'belief1', 'belief2', 'belief3', ...FEATURE_REACTIONS.map(r => 'reaction:' + r), ...Array.from({ length: TAG_SLOTS }, (_, i) => 'tags' + i)]);

const clamp = (n, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, n));
const rd = (n, d = LEARNING.decimals) => { const k = 10 ** d; return Math.round(n * k) / k; };
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export const tagSlot = (tag) => hash(String(tag)) % TAG_SLOTS;

// x for one decision. ctx: { now, reaction, target, tags: [act, ...tags] }
export function features(npc, ctx) {
  const vals = emotionValues(npc.emotions, npc.profile, ctx.now), p = npc.profile.personality, t = ctx.target;
  const rel = t === 'player' ? npc.relationship.value : t != null && npc.people?.[t] ? npc.people[t].closeness ?? 50 : 50;
  const about = t != null && npc.beliefs ? npc.beliefs.query({ subject: t, limit: 3 }).map(b => b.confidence) : [];
  const tags = new Array(TAG_SLOTS).fill(0); for (const g of ctx.tags ?? []) tags[tagSlot(g)] = 1;
  const x = [1, ...EMOTIONS.map(e => vals[e] / 100), ...FEATURE_SLIDERS.map(s => (p[s] - 50) / 50), (rel - 50) / 50,
    about[0] ?? 0, about[1] ?? 0, about[2] ?? 0, ...FEATURE_REACTIONS.map(r => (r === ctx.reaction ? 1 : 0)), ...tags];
  return x.map(v => rd(v, 3));
}
// How strong the NPC's top emotion is (calm aside), 0-100: big moments teach more.
export function peakEmotion(npc, now) { const v = emotionValues(npc.emotions, npc.profile, now); return Math.round(Math.max(...EMOTIONS.filter(e => e !== 'calm').map(e => v[e]))); }
export const etaFor = (peak) => rd(LEARNING.eta * (0.5 + 1.5 * clamp(peak / 100, 0, 1)), 5);
export const moodNow = (npc, now) => moodOf(npc.emotions, npc.profile, now);

// ---------- per-NPC state ----------
export function ensureLearning(npc, day) {
  if (!npc.learning) {
    const birth = Object.fromEntries(SLIDER_IDS.map(s => [s, npc.profile.personality[s]]));
    npc.learning = { day: day ?? null, rbar: 0, w: {}, expect: { counts: {}, total: 0 }, birth, pending: [], outcomes: 0 };
  }
  return npc.learning;
}
const dot = (w, x) => { let s = 0; for (let i = 0; i < x.length; i++) s += (w[i] ?? 0) * x[i]; return s; };
// The learned part of an action's score, capped at 30% of the prior's size: learning nudges, it does not rule.
export function learnedTerm(L, action, x, prior) {
  const w = L?.w?.[action]; if (!w || !x) return 0;
  const cap = LEARNING.share * Math.abs(prior);
  return rd(clamp(dot(w, x), -cap, cap));
}

// r in -1..1. game: -1..1, or null when the game reported nothing. mood: change in the NPC's mood (-1..1). goal: 1 met, 0 not met,
// null not known. A part that is not known is left out and the others share its weight, so nothing unknown counts as a success or a
// failure: no game outcome gives 0.6 mood + 0.4 goal (the spec's rule), no goal 0.625 outcome + 0.375 mood, neither the mood alone.
export const REWARD_WEIGHTS = Object.freeze({ game: 0.5, mood: 0.3, goal: 0.2 });
export function rewardOf({ game = null, mood = 0, goal = null }) {
  const parts = { game, mood, goal };
  let sum = 0, weight = 0;
  for (const [k, w] of Object.entries(REWARD_WEIGHTS)) if (parts[k] != null) { sum += w * parts[k]; weight += w; }
  return rd(clamp(sum / weight));
}
// The bandit update for the action taken. -> { before, after (w . x), delta, rbar }
export function banditUpdate(L, action, x, r, eta) {
  const w = (L.w[action] ??= new Array(FEATURES.length).fill(0));
  const before = dot(w, x), adv = r - L.rbar;
  for (let i = 0; i < x.length; i++) if (x[i] !== 0) w[i] = rd(clamp(w[i] + eta * adv * x[i]));
  L.rbar = rd(LEARNING.rbarKeep * L.rbar + (1 - LEARNING.rbarKeep) * r);
  L.outcomes++;
  return { before: rd(before), after: rd(dot(w, x)), advantage: rd(adv), rbar: L.rbar };
}

// ---------- player expectations (spec, Player expectations) ----------
// Surprise = -log2(count for the tag / total), capped at 4, for the rarest of the act's tags; nothing seen yet, nothing expected.
export function expectSurprise(L, keys) {
  const e = L.expect; if (!e.total || !keys.length) return 0;
  return rd(Math.max(...keys.map(k => { const c = e.counts[k] ?? 0; return c <= 0 ? LEARNING.surpriseCap : Math.min(LEARNING.surpriseCap, -Math.log2(c / e.total)); })), 3);
}
export function countExpect(L, keys) { for (const k of new Set(keys)) L.expect.counts[k] = rd((L.expect.counts[k] ?? 0) + 1, 3); L.expect.total = rd(L.expect.total + 1, 3); }

// ---------- temperament drift ----------
// Strong reactions (intensity 70+) and strong outcomes (|r| 0.5+) nudge one or two values by 0.5, applied at the daily pass
// (at most 48 nudges wait for it: an NPC nobody ticks for a long time does not build up an endless queue).
export const REACTION_DRIFT = Object.freeze({ fearful: { confidence: -1, riskTolerance: -1 }, outraged: { patience: -1, emotionalControl: -1 }, hurt: { trust: -1 }, grateful: { trust: 1 } });
export const OUTCOME_DRIFT = Object.freeze({ confront: 'assertiveness', retaliate: 'assertiveness', ask_for_money: 'assertiveness', seek: 'sociability', thank: 'sociability',
  tell: 'sociability', warn: 'empathy', report: 'discipline' });
export function noteStrongReaction(L, reaction, intensity) {
  if (intensity < LEARNING.strongReaction || !REACTION_DRIFT[reaction]) return;
  for (const [s, sign] of Object.entries(REACTION_DRIFT[reaction])) if (L.pending.length < LEARNING.pendingMax) L.pending.push([s, sign * LEARNING.driftStep]);
}
export function noteStrongOutcome(L, action, r) {
  if (Math.abs(r) < LEARNING.strongReward || !OUTCOME_DRIFT[action]) return;
  if (L.pending.length < LEARNING.pendingMax) L.pending.push([OUTCOME_DRIFT[action], Math.sign(r) * LEARNING.driftStep]);
}

// ---------- the daily pass ----------
// days: how many game days have passed since the last pass (a long gap catches up in one go). -> what changed
export function consolidate(npc, days, { now, hoursPerDay = 24 } = {}) {
  const L = npc.learning, out = { days, beliefs: 0, drift: {} };
  if (days <= 0) return out;
  const keepW = (1 - LEARNING.shrink) ** days, keepE = (1 - LEARNING.expectShrink) ** days;
  for (const w of Object.values(L.w)) for (let i = 0; i < w.length; i++) if (w[i]) w[i] = rd(w[i] * keepW);
  for (const k of Object.keys(L.expect.counts)) { L.expect.counts[k] = rd(L.expect.counts[k] * keepE, 3); if (L.expect.counts[k] < 0.01) delete L.expect.counts[k]; }
  L.expect.total = rd(L.expect.total * keepE, 3); if (L.expect.total < 0.01) L.expect.total = 0;
  // Beliefs nobody refreshed fade toward unsure. Only from above: an unsure belief does not grow surer by being left alone.
  // Locked story facts and the NPC's own lies never move. Each belief fades for the whole days it has gone unrefreshed, and never for
  // more days than this pass covers (earlier days were faded by earlier passes): a belief refreshed halfway through a long gap fades for
  // the half after it, one refreshed within the last day not at all. So ticking daily or after a long gap gives the same confidence.
  if (npc.beliefs) for (const b of npc.beliefs.all()) {
    if (b.locked || b.isLie || b.confidence <= 0.5) continue;
    const stale = Math.min(days, Math.floor((now - b.updatedAt) / hoursPerDay));
    if (stale < 1) continue;
    b.confidence = rd(0.5 + (b.confidence - 0.5) * (1 - LEARNING.beliefDrift) ** stale, 6); out.beliefs++;
  }
  // Temperament: each strong event moves a value by at most 0.5, and never more than 10 from its birth value.
  const p = npc.profile.personality;
  for (const [s, d] of L.pending) {
    const lo = Math.max(0, L.birth[s] - LEARNING.driftMax), hi = Math.min(100, L.birth[s] + LEARNING.driftMax);
    const before = p[s]; p[s] = rd(Math.max(lo, Math.min(hi, p[s] + d)), 1);
    if (p[s] !== before) out.drift[s] = rd((out.drift[s] ?? 0) + p[s] - before, 1);
  }
  L.pending = [];
  return out;
}

// ---------- saves ----------
export function serializeLearning(L) { return JSON.parse(JSON.stringify({ v: LEARNING_VERSION, ...L })); }
export function restoreLearning(d, where = 'learning') {
  const bad = (m) => { throw new Error(`${where}: ${m}`); };
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  if (!d || typeof d !== 'object') bad('expected an object');
  if (d.v != null && d.v > LEARNING_VERSION) bad(`made by a newer PULSE (version ${d.v})`);
  if (!(d.day === null || Number.isInteger(d.day))) bad('day must be a whole number or null');
  if (!num(d.rbar) || d.rbar < -1 || d.rbar > 1) bad('rbar must be -1..1');
  if (!d.w || typeof d.w !== 'object') bad('w must be { action: [weights] }');
  for (const [a, w] of Object.entries(d.w)) if (!Array.isArray(w) || w.length !== FEATURES.length || !w.every(v => num(v) && v >= -1 && v <= 1)) bad(`weights for ${a} must be ${FEATURES.length} numbers in -1..1`);
  if (!d.expect || typeof d.expect !== 'object' || !num(d.expect.total) || !d.expect.counts || !Object.values(d.expect.counts).every(v => num(v) && v >= 0)) bad('expect must be { counts, total }');
  if (!d.birth || !SLIDER_IDS.every(s => num(d.birth[s]))) bad('birth must hold every personality value');
  if (!Array.isArray(d.pending) || !d.pending.every(x => Array.isArray(x) && SLIDER_IDS.includes(x[0]) && num(x[1]))) bad('pending must be [[slider, change]]');
  if (!Number.isInteger(d.outcomes) || d.outcomes < 0) bad('outcomes must be a whole number');
  const { v, ...rest } = JSON.parse(JSON.stringify(d)); void v;
  return rest;
}

// A readable summary of what an NPC has learned. -> { outcomes, rbar, actions: { a: { size, top: [[feature, w]] } }, expectations, drift }
export function describeLearning(npc) {
  const L = npc.learning; if (!L) return null;
  const actions = Object.fromEntries(Object.entries(L.w).map(([a, w]) => [a, { size: rd(Math.sqrt(w.reduce((s, v) => s + v * v, 0))),
    top: w.map((v, i) => [FEATURES[i], v]).filter(([, v]) => v).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]) || (x[0] < y[0] ? -1 : 1)).slice(0, 5) }]));
  const drift = Object.fromEntries(SLIDER_IDS.filter(s => npc.profile.personality[s] !== L.birth[s]).map(s => [s, rd(npc.profile.personality[s] - L.birth[s], 1)]));
  return { outcomes: L.outcomes, rbar: L.rbar, actions, expectations: { total: L.expect.total, counts: { ...L.expect.counts } }, drift, lastDay: L.day };
}
