// PULSE effects: the ONLY module that changes an NPC. It turns outcomes (replies, conversation choices) and host-reported game
// events into lasting memory, emotion, relationship and trust changes. Every function returns what it changed:
//   { relationshipDelta, trustDelta, emotionChanges: {emotion: delta}, memoryIds: [...] (+ promiseId / conflictId where relevant) }
//
//   applyInteraction(npc, intent, reply, now)       after interact(): hangout, favour, greet, ...
//   applyStyleConsequence(npc, evaluation, now, threadId)   after a conversation choice (see pulse-styles evaluateStyle)
//   applyApology(npc, choice, sincerity, now)        forgive | partial | withhold
//   applyGameEvent(npc, event, now, { stimuli })     gift, favour_done, promise_*, argument, apology, reconciliation, shared_activity,
//                                                    insult, ignored, jealousy_trigger, good_news, bad_news, rest, learn_fact, custom,
//                                                    or the name of a custom stimulus from a content pack
//   applyReaction(npc, reaction, now)                make a reaction (pulse-reactions evaluateReaction) stick
//   shiftRelationship / shiftTrust / feel            small building blocks

import { stimulate } from './pulse-emotions.mjs';
import { trustDelta } from './pulse-decisions.mjs';
import { consequenceOf } from './pulse-styles.mjs';
import { IMPORTANCE } from './pulse-memory.mjs';

const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const r1 = (n) => Math.round(n * 10) / 10;
const hasT = (npc, t) => npc.profile.traits.includes(t);
const acc = () => ({ relationshipDelta: 0, trustDelta: 0, emotionChanges: {}, memoryIds: [] });
const merge = (a, b) => {
  a.relationshipDelta = r1(a.relationshipDelta + (b.relationshipDelta ?? 0)); a.trustDelta = r1(a.trustDelta + (b.trustDelta ?? 0));
  for (const [k, v] of Object.entries(b.emotionChanges ?? {})) a.emotionChanges[k] = r1((a.emotionChanges[k] ?? 0) + v);
  a.memoryIds.push(...(b.memoryIds ?? [])); return a;
};
const sev = (v, d = 50) => typeof v === 'number' ? clamp(v) : (IMPORTANCE[v] ?? d);

// Personality scales how far one event moves the relationship: trusting people warm up faster, reactive/grudging people drop further.
function scaleRel(npc, delta) {
  const p = npc.profile.personality;
  if (delta >= 0) return delta * (0.8 + p.trust / 250) * (hasT(npc, 'loyal') ? 1.1 : 1);
  return delta * (1.3 - p.emotionalControl / 250) * (hasT(npc, 'grudge_holder') ? 1.25 : 1) * (hasT(npc, 'sensitive') ? 1.1 : 1);
}
export function shiftRelationship(npc, delta) { const b = npc.relationship.value; npc.relationship.value = r1(clamp(b + delta)); return r1(npc.relationship.value - b); }
export function shiftTrust(npc, delta) { const b = npc.relationship.trust; npc.relationship.trust = r1(clamp(b + delta)); return r1(npc.relationship.trust - b); }
// type: a stimulus name (built-in or present in `stimuli`), or a full stimulus object { type, effects }.
export function feel(npc, type, magnitude, now, stimuli = null) {
  const st = typeof type === 'object' ? { ...type, magnitude } : { type, magnitude, ...(stimuli?.[type] ? { effects: stimuli[type] } : {}) };
  return stimulate(npc.emotions, npc.profile, st, now).changes;
}

// ---------- replies to interactions ----------
const OUTCOME_REL = { accept: 1.2, warm: 1, joke: 0.4, neutral: 0, ask_info: 0, counter: 0.2, reschedule: 0, busy: 0, no_reply: -0.2, decline: -0.4, cold: -1, annoyed: -1.5 };
const OUTCOME_FEEL = {
  hangout: { accept: ['looking_forward', 45] },
  compliment: { warm: ['compliment', 50], joke: ['compliment', 35], cold: ['conversation_bad', 15] },
  tease: { joke: ['teased_playful', 40], neutral: ['teased_playful', 10], cold: ['teased_hurtful', 50] },
  greet: { warm: ['conversation_good', 15] }, check_in: { warm: ['conversation_good', 20], neutral: ['conversation_neutral', 20] },
  ask_advice: { warm: ['conversation_good', 15] },
};
export function applyInteraction(npc, intent, reply, now) {
  const out = acc(), o = reply.outcome;
  out.relationshipDelta = shiftRelationship(npc, scaleRel(npc, OUTCOME_REL[o] ?? 0));
  const f = OUTCOME_FEEL[intent]?.[o] ?? (o === 'annoyed' ? ['pressure', 30] : null);
  if (f) out.emotionChanges = feel(npc, f[0], f[1], now);
  if (intent === 'compliment' && o === 'cold') out.trustDelta = shiftTrust(npc, -0.5);
  out.memoryIds.push(npc.memory.recordInteraction({ intent, outcome: o, now }).id);
  npc.contact.lastAt = now;
  return out;
}

// ---------- conversation choices ----------
export function applyStyleConsequence(npc, ev, now, threadId = null) {
  const out = acc(), c = consequenceOf(ev.style, ev.reaction, ev.score);
  out.relationshipDelta = shiftRelationship(npc, scaleRel(npc, c.relationship));
  if (c.trust) out.trustDelta = shiftTrust(npc, c.trust);
  if (c.stimulus) out.emotionChanges = feel(npc, c.stimulus.type, c.stimulus.magnitude, now);
  if (c.memory) out.memoryIds.push(npc.memory.add({ kind: c.memory.kind, now, valence: c.memory.valence, importance: Math.abs(c.memory.valence) >= 40 ? 35 : 20,
    summary: `${ev.style} remark (${ev.reaction})${threadId ? ' in ' + threadId : ''}`, tags: ['style', ev.style, ev.reaction, ...(threadId ? [threadId] : [])],
    data: { style: ev.style, reaction: ev.reaction, threadId } }).id);
  npc.contact.lastAt = now;
  return out;
}

// ---------- reactions to player actions ----------
const REACTION_FEEL = {
  approve: { happy: 6 }, amused: { happy: 5, excited: 3 }, gleeful: { happy: 10, excited: 6 }, grateful: { happy: 14, calm: 4 },
  disapprove: { disappointed: 8, frustrated: 4 }, outraged: { angry: 16, frustrated: 6 }, fearful: { anxious: 18, stressed: 6 }, hurt: { sad: 14, angry: 6, disappointed: 6 },
};
// opts (3.0): { emotionScale? (surprise makes it felt more strongly), emotionsOnly? (the act was not the player's: only feelings change) }
export function applyReaction(npc, r, now, { emotionScale = 1, emotionsOnly = false } = {}) {
  const out = acc(), sev = (r.severity ?? 50) / 100, k = r.witnessed === false ? 0.5 : 1;
  if (!emotionsOnly) out.relationshipDelta = shiftRelationship(npc, scaleRel(npc, r.stance * 0.045 * (0.5 + sev) * k));
  if (REACTION_FEEL[r.reaction]) out.emotionChanges = feel(npc, { type: 'reaction:' + r.reaction, effects: REACTION_FEEL[r.reaction] }, Math.min(100, r.intensity * k * 1.2 * emotionScale), now);
  if (emotionsOnly) return out;
  if (r.personal === 'victim' && r.stance < 0) out.trustDelta = shiftTrust(npc, trustDelta(npc, 'rude', r.intensity));
  if (r.reaction === 'grateful') out.trustDelta = shiftTrust(npc, trustDelta(npc, 'helped', r.intensity));
  if (r.reaction !== 'indifferent' || r.severity >= 60) {
    out.memoryIds.push(npc.memory.add({ kind: r.stance >= 0 ? 'positive' : 'negative', now, valence: clamp(r.stance, -100, 100),
      importance: clamp(15 + sev * 45 + (r.reaction === 'hurt' || r.reaction === 'grateful' ? 20 : 0)) * (r.witnessed === false ? 0.7 : 1),
      summary: `${r.witnessed === false ? 'Heard about' : 'Saw'} the player: ${r.action} (${r.reaction})`, topic: r.action,
      tags: ['action', r.action, r.reaction, ...r.tags, r.witnessed === false ? 'hearsay' : 'witnessed'], data: { action: r.action, reaction: r.reaction, stance: r.stance } }).id);
  }
  return out;
}

// ---------- apologies ----------
export function applyApology(npc, choice, sincerity = 60, now) {
  const out = acc();
  out.memoryIds.push(npc.memory.recordApology({ now, sincerity }).id);
  out.reconciled = false;
  if (choice === 'forgive' && npc.memory.unresolvedConflicts().length) { out.memoryIds.push(npc.memory.recordReconciliation({ now }).id); out.reconciled = true; }
  out.emotionChanges = choice === 'forgive' ? feel(npc, 'reconciliation', 50, now) : choice === 'partial' ? feel(npc, 'apology_received', 40, now) : feel(npc, 'apology_received', 15, now);
  out.relationshipDelta = shiftRelationship(npc, scaleRel(npc, { forgive: 2, partial: 0.5, withhold: -0.3 }[choice] ?? 0));
  out.trustDelta = shiftTrust(npc, choice === 'withhold' ? 0 : trustDelta(npc, 'apology', sincerity));
  npc.contact.lastAt = now;
  return out;
}

// ---------- game events reported by the host ----------
export const GAME_EVENT_TYPES = ['gift', 'favour_done', 'promise_made', 'promise_kept', 'promise_broken', 'argument', 'apology', 'reconciliation', 'shared_activity',
  'insult', 'ignored', 'jealousy_trigger', 'good_news', 'bad_news', 'rest', 'learn_fact', 'custom'];

export function applyGameEvent(npc, event, now, { stimuli = null } = {}) {
  if (!event || typeof event.type !== 'string') throw new Error('recordEvent: event needs a `type`');
  const out = acc(), m = npc.memory, rel = (d) => { out.relationshipDelta = r1(out.relationshipDelta + shiftRelationship(npc, scaleRel(npc, d))); };
  const trust = (kind, mag) => { out.trustDelta = r1(out.trustDelta + shiftTrust(npc, trustDelta(npc, kind, mag))); };
  const emo = (type, mag) => merge(out, { emotionChanges: feel(npc, type, mag, now, stimuli) });
  const mem = (rec) => { out.memoryIds.push(rec.id); return rec; };
  switch (event.type) {
    case 'gift': {
      const value = event.value ?? 'minor'; mem(m.recordGift({ item: event.item ?? 'gift', value, now, importance: event.importance }));
      emo('gift', { minor: 40, moderate: 60, major: 85 }[value] ?? 50); rel({ minor: 1.5, moderate: 3, major: 5 }[value] ?? 2); trust('gift', 50); break; }
    case 'favour_done': {
      const size = event.size ?? 'small', dir = event.direction ?? 'player_did'; mem(m.recordFavour({ direction: dir, size, now, summary: event.summary }));
      if (dir === 'player_did') { emo('favour_received', { small: 40, medium: 55, large: 75 }[size] ?? 50); rel({ small: 1.5, medium: 3, large: 5 }[size] ?? 2); trust('helped', { small: 35, medium: 55, large: 80 }[size] ?? 50); }
      else rel(0.5);
      break; }
    case 'promise_made': {
      const p = mem(m.makePromise({ text: event.text ?? 'a promise', by: event.by ?? 'player', dueAt: event.dueAt ?? null, importance: event.importance ?? 'minor', now }));
      out.promiseId = p.id; break; }
    case 'promise_kept': {
      const k = mem(m.keepPromise(event.promiseId, now)); if (k.data.by === 'player') { emo('promise_kept', 30 + k.importance * 0.5); rel(k.importance / 25); trust('kept_promise', k.importance); } break; }
    case 'promise_broken': {
      const b = mem(m.breakPromise(event.promiseId, now, { forgotten: !!event.forgotten }));
      if (b.data.by === 'player') { emo('promise_broken', Math.min(100, b.importance * (b.data.betrayal ? 1.2 : 0.8))); rel(-(b.importance / 12) * (b.data.betrayal ? 2 : 1)); trust(b.data.betrayal ? 'betrayed' : 'broken_promise', b.importance); }
      break; }
    case 'argument': {
      const s = sev(event.severity, 50), c = mem(m.recordConflict({ topic: event.topic ?? null, severity: event.severity ?? 'moderate', now, summary: event.summary }));
      out.conflictId = c.id; emo('conflict', s); rel(-s / 15); if (s >= 70) trust('rude', s); break; }
    case 'apology': {
      const sin = event.sincerity ?? 60; mem(m.recordApology({ conflictId: event.conflictId ?? null, now, sincerity: sin, by: event.by ?? 'player' }));
      emo('apology_received', sin * 0.6); rel(sin / 40); trust('apology', sin); break; }
    case 'reconciliation': {
      mem(m.recordReconciliation({ conflictId: event.conflictId ?? null, now })); emo('reconciliation', 60); rel(3); trust('apology', 50); break; }
    case 'shared_activity': {
      const enj = clamp(event.enjoyment ?? 60, -100, 100); mem(m.recordSharedExperience({ activity: event.activity ?? 'something', now, enjoyment: enj, importance: event.importance }));
      if (enj >= 0) emo('shared_activity_good', 25 + enj * 0.5); else emo('shared_activity_bad', 25 - enj * 0.5); rel(enj / 20); break; }
    case 'insult': {
      const s = sev(event.severity, 50); mem(m.add({ kind: 'negative', now, valence: -(20 + s * 0.5), importance: 25 + s * 0.4, summary: event.summary ?? 'Insulted by the player', tags: ['insult', ...(event.cause ? [event.cause] : [])] }));
      emo('insulted', s); rel(-s / 12); trust('rude', s); break; }
    case 'ignored': {
      const s = event.magnitude ?? 40; mem(m.add({ kind: 'negative', now, valence: -10 - s * 0.2, importance: 15, summary: event.summary ?? 'Ignored by the player', tags: ['ignored'] }));
      emo('ignored', s); rel(-0.5 - s / 100); break; }
    case 'jealousy_trigger': {
      const s = event.magnitude ?? 50; mem(m.add({ kind: 'negative', now, valence: -10, importance: 20, summary: event.summary ?? 'Felt jealous', tags: ['jealousy', ...(event.cause ? [event.cause] : [])] }));
      emo('jealousy_trigger', s); break; }
    case 'good_news': case 'bad_news': case 'rest': emo(event.type, event.magnitude ?? 50); break;
    case 'learn_fact': {
      if (typeof event.key !== 'string') throw new Error('learn_fact needs a `key`');
      m.learnFact(event.key, event.value, now, event.confidence ?? 80); break; }
    case 'custom': {
      // Fully host-described event: { type: 'custom', stimulus?: { type?, effects, magnitude }, memory?: memorySpec (now is filled in), relationship?: delta, trust?: delta }
      if (event.stimulus) merge(out, { emotionChanges: stimulate(npc.emotions, npc.profile, { magnitude: 50, ...event.stimulus, type: event.stimulus.type ?? 'custom' }, now).changes });
      if (event.memory) mem(m.add({ ...event.memory, now }));
      if (typeof event.relationship === 'number') rel(event.relationship);
      if (typeof event.trust === 'number') out.trustDelta = r1(out.trustDelta + shiftTrust(npc, event.trust));
      break; }
    default: {
      if (stimuli?.[event.type]) { emo(event.type, event.magnitude ?? 50); if (typeof event.relationship === 'number') rel(event.relationship); break; }
      throw new Error(`Unknown game event ${event.type}. Known: ${GAME_EVENT_TYPES.join(', ')}, or a custom stimulus from a content pack.`);
    }
  }
  return out;
}
