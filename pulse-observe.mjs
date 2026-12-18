// PULSE 3.0 event intake: steps 1-4 of the pipeline (spec, How the systems work together) for one event and its witnesses.
//
//   1. Intake      facts { actor, act, target?, object?, place?, tags?, salience?, importance? } are what PULSE relies on; `text` is flavour.
//                  Text alone is kept as a memory but teaches no beliefs until the input classifier exists (build step 8).
//   2. Perception  each witness notices with a chance set by distance and salience (itself, family, friends, the player, rare sights).
//   3. Memory      the event is stored as an `episode` memory with its source (saw it; heard it from X).
//   4. Belief      the event rules turn the facts into triples, the belief rules add what follows from them.
// A contradiction surprises the NPC; one against its own lie corners it. Everything is seeded: same seed + same events = same result.

import { makeRng } from './pulse-engine.mjs';
import { stimulate } from './pulse-emotions.mjs';
import { episodeSummary } from './pulse-memory.mjs';
import { BeliefStore, SOURCES, eventTriples, learn, normTriple, sourceWeight, viewBelief } from './pulse-beliefs.mjs';

export const PERCEPTION = Object.freeze({ range: 40, salienceBoost: 0.8 });
// How much a tie makes someone stand out to an NPC (0-1). Closeness 0-100 counts too; the larger wins.
export const TIES = Object.freeze({ family: 1, partner: 1, friend: 0.8, rival: 0.7, enemy: 0.8, coworker: 0.5, neighbour: 0.5, acquaintance: 0.3 });
// Emotional effect of a contradiction, at magnitude 50 (stimulate() scales by personality).
export const SURPRISE = Object.freeze({ excited: 10, anxious: 8 });
export const CORNERED = Object.freeze({ anxious: 28, stressed: 22, embarrassed: 12, calm: -15 });

const isObj = (o) => o != null && typeof o === 'object' && !Array.isArray(o);
const str = (v, what, required = false) => {
  if (v == null || v === '') { if (required) throw new Error(`observe: facts.${what} is required`); return null; }
  if (typeof v !== 'string') throw new Error(`observe: facts.${what} must be a string`); return v.trim();
};

export function normFacts(facts) {
  if (facts == null) return null;
  if (!isObj(facts)) throw new Error('observe: facts must be an object { actor, act, target?, object?, place?, tags? }');
  const known = ['actor', 'act', 'target', 'object', 'place', 'tags', 'salience', 'importance', 'morality', 'severity'];
  for (const k of Object.keys(facts)) if (!known.includes(k)) throw new Error(`observe: unknown fact "${k}" (known: ${known.join(', ')})`);
  const tags = facts.tags == null ? [] : Array.isArray(facts.tags) ? facts.tags : [facts.tags];
  if (tags.some(t => typeof t !== 'string')) throw new Error('observe: facts.tags must be a list of strings');
  for (const k of ['salience']) if (facts[k] != null && !(facts[k] >= 0 && facts[k] <= 1)) throw new Error(`observe: facts.${k} must be 0-1`);
  if (facts.importance != null && !(facts.importance >= 0 && facts.importance <= 100)) throw new Error('observe: facts.importance must be 0-100');
  // morality (-100..100, how people generally see the act) and severity (0-100) feed the 2.1 reaction scoring, as in react().
  if (facts.morality != null && !(typeof facts.morality === 'number' && facts.morality >= -100 && facts.morality <= 100)) throw new Error('observe: facts.morality must be -100..100');
  if (facts.severity != null && !(typeof facts.severity === 'number' && facts.severity >= 0 && facts.severity <= 100)) throw new Error('observe: facts.severity must be 0-100');
  return { actor: str(facts.actor, 'actor', true), act: str(facts.act, 'act', true), target: str(facts.target, 'target'), object: str(facts.object, 'object'),
    place: str(facts.place, 'place'), tags: [...new Set(tags)], salience: facts.salience ?? null, importance: facts.importance ?? null,
    morality: facts.morality ?? null, severity: facts.severity ?? null };
}
export function normWitness(w) {
  if (typeof w === 'string') return { id: w, distance: null, sure: false, strength: 1 };
  if (!isObj(w) || typeof w.id !== 'string') throw new Error("observe: a witness is an NPC id or { id, distance?, sure?, strength? }");
  if (w.distance != null && !(w.distance >= 0)) throw new Error('observe: witness distance must be 0 or more');
  if (w.strength != null && !(w.strength > 0 && w.strength <= 1)) throw new Error('observe: witness strength must be above 0, up to 1');
  return { id: w.id, distance: w.distance ?? null, sure: !!w.sure, strength: w.strength ?? 1 };
}

// 0-1: how much this person stands out to the NPC.
export function personSalience(npc, who) {
  if (who == null) return 0;
  if (who === npc.id) return 1;
  if (who === 'player') return 0.3 + Math.abs(npc.relationship.value - 50) / 100;
  const p = npc.people?.[who]; if (!p) return 0.1;
  return Math.max(TIES[p.tie] ?? 0.2, (p.closeness ?? 0) / 100);
}
// Trust 0-100 this NPC places in what `who` tells it.
export function trustIn(npc, who) {
  if (who === 'player') return npc.relationship.trust;
  return npc.people?.[who]?.trust ?? npc.profile.personality.trust;
}

// The chance a witness notices the event: 1 up close, falling off with distance, lifted by salience.
export function noticeChance(npc, facts, w) {
  if (w.sure || (facts && (facts.target === npc.id || facts.actor === npc.id))) return 1;
  const base = w.distance == null ? 1 : Math.max(0, 1 - w.distance / PERCEPTION.range);
  const sal = facts ? Math.max(personSalience(npc, facts.actor), personSalience(npc, facts.target), facts.salience ?? 0) : 0;
  return Math.min(1, base + (1 - base) * PERCEPTION.salienceBoost * sal);
}

// 0-100, on 2.1's memory scale.
export function episodeImportance(npc, facts) {
  if (!facts) return 15;
  if (facts.importance != null) return facts.importance;
  const sal = Math.max(personSalience(npc, facts.actor), personSalience(npc, facts.target), facts.salience ?? 0);
  const self = facts.target === npc.id ? 25 : 0;
  return Math.round(Math.min(95, 12 + 30 * sal + 6 * Math.min(4, facts.tags.length) + self));
}
// Memories keep only the facts that were given (saves stay small; see the save-size note in MIGRATION.md).
const compactFacts = (f) => Object.fromEntries(Object.entries(f).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length)));
const summaryOf = (facts) => episodeSummary({ facts });

export function ensureBeliefState(npc) { npc.beliefs ??= new BeliefStore(); npc.people ??= {}; return npc; }

// Contradictions shift emotions: surprise when a belief is knocked down, a cornered feeling when the NPC's own lie is.
function feelContradictions(npc, contradictions, now) {
  const own = contradictions.filter(c => c.ownLie), other = contradictions.filter(c => !c.ownLie && !c.locked);
  const out = { surprise: 0, cornered: false, emotions: {} };
  const add = (changes) => { for (const [e, d] of Object.entries(changes ?? {})) out.emotions[e] = Math.round(((out.emotions[e] ?? 0) + d) * 10) / 10; };
  if (other.length) {
    out.surprise = Math.round(Math.max(...other.map(c => c.before - c.after)) * 100) / 100;
    add(stimulate(npc.emotions, npc.profile, { effects: SURPRISE, magnitude: Math.min(100, 30 + 70 * out.surprise) }, now).changes);
  }
  if (own.length) {
    out.cornered = true;
    add(stimulate(npc.emotions, npc.profile, { effects: CORNERED, magnitude: own.some(c => c.effect === 'exposed') ? 90 : 60 }, now).changes);
  }
  return out;
}

// One witness takes in one event (or one piece of news). evidence: { facts?, text?, source, from?, weight, strength, eventId }
function takeIn(npc, ev, env) {
  ensureBeliefState(npc);
  const { facts, triples } = ev;
  const m = npc.memory.add({ kind: 'episode', subject: facts?.actor ?? ev.subjectOf ?? 'world', now: env.now, importance: ev.importance,
    summary: ev.summary, tags: facts ? [...facts.tags, facts.act] : ev.tags ?? [],
    data: { eventId: ev.eventId, source: ev.source, ...(ev.from ? { from: ev.from } : {}), ...(facts ? { facts: compactFacts(facts) } : {}), ...(ev.fact ? { fact: ev.fact } : {}),
      ...(ev.text && ev.text !== ev.summary ? { text: ev.text } : {}) } });
  const acc = { changes: [], contradictions: [] };
  // Origins: a sighting is this NPC's own, new evidence (`rose:m12`); a telling carries the origins the teller's knowledge rests on.
  const origins = ev.origins ?? [`${npc.id}:${m.id}`], claim = !!ev.claim;
  for (const t of triples) learn(npc.beliefs, t, { source: t.source === 'inferred' ? 'inferred' : ev.source, weight: t.source === 'inferred' ? SOURCES.inferred : ev.weight,
    strength: ev.strength, from: ev.from ?? null, now: env.now, episodeId: m.id, rule: t.rule ?? null, relations: env.world.relations, implies: env.world.implies,
    origins, claim: claim && t.source !== 'inferred' }, 0, acc);
  const feel = feelContradictions(npc, acc.contradictions, env.now);
  return { memoryId: m.id, beliefs: acc.changes, contradictions: acc.contradictions, surprise: feel.surprise, cornered: feel.cornered, emotions: feel.emotions };
}

// The same witness listed twice counts once, at its best: nearest distance, strongest view, sure if either is.
export function mergeWitnesses(list) {
  const byId = new Map();
  for (const w of list) {
    const o = byId.get(w.id);
    if (!o) { byId.set(w.id, { ...w }); continue; }
    o.distance = o.distance == null || w.distance == null ? null : Math.min(o.distance, w.distance);
    o.sure = o.sure || w.sure; o.strength = Math.max(o.strength, w.strength);
  }
  return [...byId.values()];
}
const hasEpisode = (npc, eventId) => npc.memory.all().some(m => m.kind === 'episode' && m.data?.eventId === eventId);

// event: { id?, text?, facts?, witnesses: [id | { id, distance?, sure?, strength? }] }. env: { now, seed, world, eventId, npcs: Map, appraise? }
export function observeEvent(event, env) {
  if (!isObj(event)) throw new Error('observe: expected { text?, facts?, witnesses }');
  for (const k of Object.keys(event)) if (!['id', 'text', 'facts', 'witnesses'].includes(k)) throw new Error(`observe: unknown field "${k}" (known: id, text, facts, witnesses)`);
  if (event.witnesses != null && !Array.isArray(event.witnesses)) throw new Error('observe: witnesses must be a list');
  if (event.text != null && typeof event.text !== 'string') throw new Error('observe: text must be a string');
  const facts = normFacts(event.facts);
  if (!facts && !event.text) throw new Error('observe: send facts (and text for flavour), or at least text');
  const witnesses = mergeWitnesses((event.witnesses ?? []).map(normWitness).filter(w => w.id !== 'player'));
  for (const w of witnesses) if (!env.npcs.has(w.id)) throw new Error(`observe: unknown witness ${w.id}`);
  const triples = facts ? eventTriples(facts, env.world.implies) : [];
  const out = { eventId: env.eventId, at: env.now, understood: !!facts, facts, text: event.text ?? null, witnesses: [] };
  for (const w of witnesses) {
    const npc = env.npcs.get(w.id);
    if (event.id != null && hasEpisode(npc, env.eventId)) { out.witnesses.push({ npcId: w.id, duplicate: true }); continue; }   // already took this event in
    const chance = noticeChance(npc, facts, w);
    const noticed = chance >= 1 || makeRng(`observe|${env.seed}|${env.eventId}|${w.id}`)() < chance;
    if (!noticed) { out.witnesses.push({ npcId: w.id, noticed: false, chance: Math.round(chance * 100) / 100 }); continue; }
    const r = takeIn(npc, { facts, triples, text: event.text, source: 'saw', weight: SOURCES.saw, strength: w.strength, eventId: env.eventId,
      importance: episodeImportance(npc, facts), summary: event.text ?? summaryOf(facts) }, env);
    // Steps 5-7 (3.0 build step 3): the SDK's appraisal hook feels, reacts and forms an intention, under the world's rules.
    const after = env.appraise && facts ? env.appraise(npc, { facts, took: r, eventId: env.eventId, witnesses: witnesses.map(x => x.id) }) : null;
    out.witnesses.push({ npcId: w.id, noticed: true, chance: Math.round(chance * 100) / 100, source: 'saw', ...r, ...(after ?? {}) });
  }
  return out;
}

// One NPC is told something. fact: { from, subject, relation, object?, negated?, tags?, strength?, source? }
// Told by the person it is about = 'told' (0.6); anyone else = 'heard' (0.4 x trust in the teller).
// source 'system' is the game itself (a scripted event, an announcement): no teller, weight 1, bound by no NPC's rules.
// env.origins: the origin keys this telling carries (the SDK works them out from what the teller knows); default: the teller alone.
export function informNpc(npc, fact, env) {
  if (!isObj(fact)) throw new Error('inform: expected { from, subject, relation, object? }');
  for (const k of Object.keys(fact)) if (!['from', 'subject', 'relation', 'object', 'negated', 'tags', 'strength', 'source'].includes(k)) throw new Error(`inform: unknown field "${k}"`);
  const system = fact.source === 'system';
  if (system && fact.from != null) throw new Error("inform: source 'system' is the game itself and takes no `from` (an NPC or the player telling is not the system)");
  if (!system && (typeof fact.from !== 'string' || !fact.from)) throw new Error("inform: `from` (who says it: an NPC id or player) is required, or source: 'system' for the game itself");
  if (fact.from === npc.id) throw new Error('inform: an NPC cannot tell itself something');
  if (fact.strength != null && !(fact.strength > 0 && fact.strength <= 1)) throw new Error('inform: strength must be above 0, up to 1');
  const t = normTriple(fact), source = fact.source ?? (fact.from === t.subject ? 'told' : 'heard');
  if (!['told', 'heard', 'saw', 'inferred', 'system'].includes(source)) throw new Error(`inform: source must be told, heard, saw, inferred or system`);
  const trust = system ? 100 : trustIn(npc, fact.from), weight = sourceWeight(source, trust);
  const what = [t.subject, t.negated ? 'not' : null, t.relation, t.object].filter(Boolean).join(' ');
  const r = takeIn(npc, { facts: null, triples: [{ ...t, rule: null }], source, from: fact.from ?? null, weight, strength: fact.strength ?? 1, eventId: env.eventId,
    origins: env.origins ?? [system ? 'system' : fact.from], claim: !system,   // the game's word is never 'a repeat': it re-establishes
    importance: Math.round(12 + 30 * Math.max(personSalience(npc, t.subject), system ? 0 : personSalience(npc, fact.from) * 0.5)), summary: episodeSummary({ from: fact.from, source, fact: t }),
    tags: t.tags, subjectOf: t.subject, fact: { subject: t.subject, relation: t.relation, ...(t.object != null ? { object: t.object } : {}), ...(t.negated ? { negated: true } : {}) } }, env);
  return { eventId: env.eventId, npcId: npc.id, from: fact.from ?? null, source, weight: Math.round(weight * 1000) / 1000, ...r };
}

export { viewBelief };
