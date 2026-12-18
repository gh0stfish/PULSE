// PULSE 3.0 intentions: steps 7 and 8 of the pipeline (spec, How the systems work together).
//
//   7. Intention  after a reaction, the action policy scores the follow-through actions the rules allow and picks one with a softmax.
//                 Temperament sets the delay (impulsive NPCs act at once, others take time) and the persistence (a grudge holder keeps a
//                 grievance alive, a forgetful NPC may drop it).
//   8. Tick       due intentions become host events (`npc_action`), checked against the rules once more on the way out.
//
// Build step 3 uses the hand-written priors only: score(a) = prior(a | temperament, reaction). The learned part of the score
// (clip(w_a . x, +-0.3 |prior|)) and reportOutcome() come in build step 4; gossip delivery (a tell reaching its listener) in step 5.
//
//   P(a) = e^(score(a)/T) / sum_b e^(score(b)/T),   T = 0.2 + 0.8 * impulsiveness / 100
//
// Everything is seeded per NPC: the same seed and the same events give the same intentions, byte for byte.

import { makeRng } from './pulse-engine.mjs';

export const INTENTION_VERSION = 1;
export const INTENTION_LIMITS = Object.freeze({ active: 5, history: 10, renewals: 1 });
export const INTENTION_STATUS = Object.freeze(['pending', 'due', 'done', 'expired', 'blocked', 'dropped', 'cancelled']);
const ACTIVE = new Set(['pending', 'due']);
export const isActive = (it) => ACTIVE.has(it.status);

// Follow-through actions an intention can hold, and how each is timed. delay: hours before acting, for an NPC of middling impulsiveness
// on a 24-hour day (scaled to the game's day). window: how long, from forming it, the NPC means to do it, in days, at persistence 0.5.
// `to`: the action is aimed at a listener (who hears it), not at the actor. `negative`: a hostile goal a grudge keeps alive.
export const INTENTION_ACTIONS = Object.freeze({
  tell:          { delay: 3, window: 1,    to: true },
  warn:          { delay: 1, window: 0.5,  to: true },
  report:        { delay: 4, window: 1,    negative: true },
  confront:      { delay: 2, window: 1.5,  negative: true },
  retaliate:     { delay: 12, window: 3,   negative: true },
  avoid:         { delay: 0, window: 0.5,  negative: true, lasts: 1.5 },
  flee:          { delay: 0, window: 0.05, now: true },
  seek:          { delay: 4, window: 1 },
  thank:         { delay: 3, window: 2 },
  ask_for_money: { delay: 6, window: 2 },
});

// prior(a | reaction): the base table. Temperament, emotions and beliefs adjust it in priorScores().
// Rework plan: anger leads to confronting, fear to avoiding, gratitude to seeking you out.
export const INTENTION_PRIORS = Object.freeze({
  approve:     { tell: 0.35, seek: 0.25, ignore: 0.45 },
  amused:      { tell: 0.45, ignore: 0.5 },
  indifferent: { tell: 0.05, ignore: 1 },
  gleeful:     { tell: 0.6, ignore: 0.3 },
  grateful:    { thank: 0.8, seek: 0.35, tell: 0.3, ignore: 0.1 },
  disapprove:  { tell: 0.45, report: 0.3, avoid: 0.3, warn: 0.3, ignore: 0.4 },
  fearful:     { avoid: 0.7, flee: 0.5, warn: 0.35, report: 0.3, tell: 0.25, ignore: 0.05 },
  outraged:    { confront: 0.6, report: 0.45, retaliate: 0.3, tell: 0.4, avoid: 0.3, ignore: 0.05 },
  hurt:        { avoid: 0.6, tell: 0.4, retaliate: 0.25, confront: 0.25, ignore: 0.2 },
});
// Which reactions can also lead to asking a (believed) rich person for money.
const MONEY_REACTIONS = new Set(['approve', 'amused', 'indifferent', 'gleeful', 'grateful']);
// Ties that make someone worth warning.
const CLOSE_TIES = new Set(['family', 'partner', 'friend']);

const clamp = (n, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
const r2 = (n) => Math.round(n * 100) / 100;
const p1 = (v) => (v - 50) / 50;
const hasT = (npc, t) => npc.profile.traits.includes(t);

// T = 0.2 + 0.8 * impulsiveness / 100: impulsive NPCs choose more randomly, disciplined ones stick with the best-scoring action.
export const temperatureOf = (npc) => r2(0.2 + 0.8 * npc.profile.personality.impulsiveness / 100);

// 0.05-1: how long this NPC keeps an intention alive. Discipline and grudges hold it; forgetfulness and procrastination let it go.
export function persistenceOf(npc, action) {
  const p = npc.profile.personality, neg = !!INTENTION_ACTIONS[action]?.negative;
  let s = 0.3 + 0.4 * p.discipline / 100;
  if (neg && hasT(npc, 'grudge_holder')) s += 0.4;
  if (hasT(npc, 'perfectionist')) s += 0.1;
  if (hasT(npc, 'forgetful')) s -= 0.3;
  if (hasT(npc, 'procrastinator')) s -= 0.1;
  return r2(clamp(s, 0.05, 1));
}
// Hours before acting. Impulsive NPCs (75+, or spontaneous) act at once; disciplined ones plan; fear acts now.
export function delayOf(npc, action, hoursPerDay = 24) {
  const def = INTENTION_ACTIONS[action], p = npc.profile.personality;
  if (!def || def.now || def.delay === 0) return 0;
  if (p.impulsiveness >= 75 || hasT(npc, 'spontaneous')) return 0;
  let f = 1.4 - p.impulsiveness / 100 + 0.2 * p.discipline / 100;
  if (hasT(npc, 'procrastinator')) f += 0.5;
  return r2(def.delay * f * hoursPerDay / 24);
}

// Score the candidate actions for one reaction. ctx: { reaction, intensity, severity, vals (emotions 0-100), beliefs (BeliefStore),
//   about (the actor), listeners: [ids], warnees: [ids], news? (0-1: how new the fact it could pass on is) }. -> { actor: prior } for each action this reaction can lead to.
export function priorScores(npc, ctx) {
  const base = INTENTION_PRIORS[ctx.reaction]; if (!base) return { ignore: 1 };
  const p = npc.profile.personality, e = ctx.vals ?? {}, k = (ctx.intensity ?? 50) / 100, sev = (ctx.severity ?? 50) / 100;
  const out = { ...base };
  const rich = ctx.about ? ctx.beliefs?.find({ subject: ctx.about, relation: 'is', object: 'rich' }) : null;
  if (rich && !rich.isLie && rich.confidence >= 0.6 && MONEY_REACTIONS.has(ctx.reaction) && ctx.about !== npc.id) out.ask_for_money = 0.15 + 0.35 * rich.confidence;
  const mod = {
    tell: 0.35 * p1(p.sociability) + 0.25 * (ctx.news ?? 0) + (hasT(npc, 'talkative') ? 0.2 : 0) - (hasT(npc, 'shy') ? 0.15 : 0),   // news is worth passing on
    warn: 0.3 * p1(p.empathy) + 0.1 * p1(p.sociability),
    seek: 0.2 * p1(p.sociability) + 0.15 * p1(p.confidence) - (hasT(npc, 'shy') ? 0.2 : 0) + 0.25 * (e.happy ?? 0) / 100,
    thank: 0.25 * p1(p.empathy) + 0.2 * (e.happy ?? 0) / 100 - (hasT(npc, 'shy') ? 0.1 : 0),
    confront: 0.35 * p1(p.assertiveness) + 0.2 * p1(p.confidence) + 0.4 * (e.angry ?? 0) / 100 - 0.3 * (e.anxious ?? 0) / 100 + (hasT(npc, 'blunt') ? 0.15 : 0) - (hasT(npc, 'shy') ? 0.25 : 0),
    avoid: 0.4 * (e.anxious ?? 0) / 100 + 0.2 * (e.sad ?? 0) / 100 - 0.2 * p1(p.confidence) + (hasT(npc, 'shy') ? 0.2 : 0),
    flee: 0.5 * (e.anxious ?? 0) / 100 - 0.3 * p1(p.confidence),
    report: 0.3 * p1(p.discipline) - 0.15 * p1(p.trust) + 0.2 * (sev - 0.5),
    retaliate: (hasT(npc, 'grudge_holder') ? 0.4 : 0) + 0.3 * (e.angry ?? 0) / 100 - 0.35 * p1(p.empathy) - 0.2 * p1(p.emotionalControl),
    ask_for_money: 0.3 * p1(p.assertiveness) - 0.3 * p1(p.empathy) + 0.15 * p1(p.ambition),
    // calm, controlled people let more go; a weak reaction rarely leads anywhere
    ignore: 0.15 * p1(p.emotionalControl) + 0.3 * (0.4 - k),
  };
  for (const a of Object.keys(out)) {
    out[a] += mod[a] ?? 0;
    if (a !== 'ignore') out[a] += 0.3 * (k - 0.5);   // stronger feelings, more follow-through
    out[a] = r2(out[a]);
  }
  // Actions with nobody to aim at are not options at all.
  if (!ctx.listeners?.length) delete out.tell;
  if (!ctx.warnees?.length) delete out.warn;
  return out;
}

// The seeded softmax. scores: { action: score }. -> { action, p: { action: probability }, T }
export function softmaxPick(scores, T, rng) {
  const acts = Object.keys(scores); if (!acts.length) return { action: null, p: {}, T };
  const top = Math.max(...acts.map(a => scores[a])), ws = acts.map(a => Math.exp((scores[a] - top) / T)), tot = ws.reduce((s, w) => s + w, 0);
  const p = Object.fromEntries(acts.map((a, i) => [a, r2(ws[i] / tot)]));
  let x = rng() * tot, action = acts[acts.length - 1];
  for (let i = 0; i < acts.length; i++) { x -= ws[i]; if (x <= 0) { action = acts[i]; break; } }
  return { action, p, T };
}

// Who an NPC would tell (or warn): people it knows who are NPCs in this game, closest first; never the people the news is about,
// nor those who saw it too. -> [ids]
export function listenersOf(npc, { exclude = [], isNpc = () => true, warn = false } = {}) {
  const skip = new Set([npc.id, 'player', ...exclude]);
  return Object.entries(npc.people ?? {})
    .filter(([id, p]) => !skip.has(id) && isNpc(id) && (!warn || CLOSE_TIES.has(p.tie) || (p.closeness ?? 0) >= 60) && p.tie !== 'enemy' && p.tie !== 'rival')
    .map(([id, p]) => [id, (p.closeness ?? 40) / 100 + (CLOSE_TIES.has(p.tie) ? 0.3 : 0) + (p.trust ?? 50) / 400])
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
}

// ---------- the per-NPC intention list ----------
export function ensureIntentions(npc) { npc.intentions ??= { next: 1, list: [] }; return npc.intentions; }
export const activeIntentions = (npc) => (npc.intentions?.list ?? []).filter(isActive);

// Build one intention record. spec: { action, target?, to?, fact?, about?, eventId?, reaction?, strength, why? }, env: { now, hoursPerDay }
export function makeIntention(npc, spec, env) {
  const def = INTENTION_ACTIONS[spec.action], hpd = env.hoursPerDay ?? 24;
  const persistence = spec.persistence ?? persistenceOf(npc, spec.action);
  const dueAt = r2(env.now + (spec.delay ?? delayOf(npc, spec.action, hpd)));
  // Measured from when it was formed. News goes stale whoever holds it, so a tell or warn keeps its window; other goals last as long
  // as the NPC's persistence keeps them.
  const deadline = r2(Math.max(dueAt + 0.5, env.now + (spec.window ?? def?.window ?? 1) * hpd * (def?.to ? 1 : 0.5 + persistence)));
  const it = { id: null, action: spec.action, target: spec.target ?? null, to: spec.to ?? null, fact: spec.fact ?? null, about: spec.about ?? null, eventId: spec.eventId ?? null,
    createdAt: env.now, dueAt, deadline, strength: r2(clamp(spec.strength, 0.01, 1)), persistence, status: 'pending' };
  if (def?.lasts) it.durationHours = r2(def.lasts * hpd * (0.5 + persistence) * 2);
  if (spec.scripted) it.scripted = true;
  if (spec.why) it.why = spec.why;
  return it;
}
const sameGoal = (a, b) => a.action === b.action && a.target === b.target && a.to === b.to && a.about === b.about && JSON.stringify(a.fact) === JSON.stringify(b.fact);

// Add an intention, keeping at most 5 active. The same goal again reinforces the one already held instead of duplicating it;
// when full, a stronger newcomer replaces the weakest, and a weaker one is not taken up.
// -> { intention, change: 'new' | 'reinforced' | 'replaced' | 'not_taken', replaced? }
export function addIntention(npc, it, limits = INTENTION_LIMITS) {
  const st = ensureIntentions(npc), active = st.list.filter(isActive);
  const same = active.find(o => sameGoal(o, it));
  if (same) {
    same.strength = r2(1 - (1 - same.strength) * (1 - it.strength * 0.5));
    same.deadline = Math.max(same.deadline, it.deadline);
    if (it.dueAt < same.dueAt) same.dueAt = it.dueAt;
    return { intention: same, change: 'reinforced' };
  }
  let replaced = null;
  if (active.length >= limits.active) {
    const weakest = [...active].sort((a, b) => a.strength - b.strength || b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))[0];
    if (weakest.strength >= it.strength) return { intention: null, change: 'not_taken' };
    weakest.status = 'dropped'; weakest.reason = 'replaced'; weakest.endedAt = it.createdAt; replaced = weakest.id;
  }
  it.id = 'i' + st.next++;
  st.list.push(it); trimHistory(st, limits);
  return replaced ? { intention: it, change: 'replaced', replaced } : { intention: it, change: 'new' };
}
// Finished intentions are kept for a while (step 4's reportOutcome() will look them up), the oldest going first.
export function trimHistory(st, limits = INTENTION_LIMITS) {
  const ended = st.list.filter(i => !isActive(i));
  if (ended.length <= limits.history) return;
  // Those still waiting to teach the NPC something (step 4: an outcome not yet learned from) go last.
  const waits = (i) => (i.x ? 1 : 0);
  const drop = new Set(ended.sort((a, b) => waits(a) - waits(b) || (a.endedAt ?? a.createdAt) - (b.endedAt ?? b.createdAt)).slice(0, ended.length - limits.history).map(i => i.id));
  st.list = st.list.filter(i => !drop.has(i.id));
}
export function endIntention(st, it, status, now, reason) {
  it.status = status; it.endedAt = now; if (reason) it.reason = reason; trimHistory(st);
}

// A forgetful NPC may let an intention slip when it comes due (seeded, once per intention).
export function forgets(npc, it, seed) {
  if (!hasT(npc, 'forgetful') || it.scripted) return false;
  return makeRng(`forget|${seed}|${npc.id}|${it.id}|${it.createdAt}`)() < 0.35;
}

// ---------- saves ----------
const FIELDS = ['id', 'action', 'target', 'to', 'fact', 'about', 'eventId', 'createdAt', 'dueAt', 'deadline', 'strength', 'persistence', 'status'];
export function serializeIntentions(st) { return { v: INTENTION_VERSION, next: st.next, list: JSON.parse(JSON.stringify(st.list)) }; }
export function restoreIntentions(data, where = 'intentions') {
  const bad = (m) => { throw new Error(`${where}: ${m}`); };
  if (!data || typeof data !== 'object' || !Array.isArray(data.list) || !Number.isInteger(data.next) || data.next < 1) bad('expected { v, next, list: [...] }');
  if (data.v != null && data.v > INTENTION_VERSION) bad(`made by a newer PULSE (version ${data.v})`);
  const ids = new Set(); let top = 0;
  for (const it of data.list) {
    if (!it || typeof it !== 'object') bad('each intention must be an object');
    for (const f of FIELDS) if (!(f in it)) bad(`intention ${it.id ?? '?'} is missing "${f}"`);
    if (typeof it.id !== 'string' || !/^i\d+$/.test(it.id) || ids.has(it.id)) bad(`bad or repeated intention id ${it.id}`);
    ids.add(it.id); top = Math.max(top, +it.id.slice(1));
    if (!INTENTION_ACTIONS[it.action]) bad(`intention ${it.id}: unknown action ${it.action}`);
    if (!INTENTION_STATUS.includes(it.status)) bad(`intention ${it.id}: unknown status ${it.status}`);
    for (const f of ['createdAt', 'dueAt', 'deadline']) if (typeof it[f] !== 'number' || !Number.isFinite(it[f])) bad(`intention ${it.id}: ${f} must be a number`);
    for (const f of ['strength', 'persistence']) if (!(it[f] >= 0 && it[f] <= 1)) bad(`intention ${it.id}: ${f} must be 0-1`);
    // step 4: the context it was chosen in, kept until the NPC has learned from how it went
    if (it.x != null && (!Array.isArray(it.x) || !it.x.every(v => typeof v === 'number' && Number.isFinite(v)))) bad(`intention ${it.id}: x must be a list of numbers`);
    for (const f of ['peak', 'moodAt']) if (it[f] != null && !(typeof it[f] === 'number' && Number.isFinite(it[f]))) bad(`intention ${it.id}: ${f} must be a number`);
    if (it.outcome != null) {
      const o = it.outcome;
      if (typeof o !== 'object') bad(`intention ${it.id}: outcome must be an object`);
      if (o.attempted === false ? o.r !== null : !(o.r >= -1 && o.r <= 1)) bad(`intention ${it.id}: outcome.r must be -1..1 (null when not attempted)`);
      if (o.goal != null && o.goal !== 0 && o.goal !== 1) bad(`intention ${it.id}: outcome.goal must be 0, 1 or null`);
    }
    if (it.wait != null && !['not_nearby', 'gossip_budget'].includes(it.wait)) bad(`intention ${it.id}: wait must be not_nearby or gossip_budget`);
    if (it.cause != null && !['target_unavailable', 'delayed'].includes(it.cause)) bad(`intention ${it.id}: cause must be target_unavailable or delayed`);
  }
  if (data.list.filter(isActive).length > INTENTION_LIMITS.active) bad(`more than ${INTENTION_LIMITS.active} active intentions`);
  return { next: Math.max(data.next, top + 1), list: JSON.parse(JSON.stringify(data.list)) };
}

// What the host sees of an intention (a copy): without the learning context (x, the top feeling and mood when it was formed; learning()
// describes what was learned) or the tick's note of what it is waiting for (the tick result lists that).
export const viewIntention = (it) => { if (!it) return it; const { x, peak, moodAt, wait, ...rest } = it; void x, peak, moodAt, wait; return JSON.parse(JSON.stringify(rest)); };
