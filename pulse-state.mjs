// PULSE state: the serialisable per-NPC record, plus migration of PULSE 1 NPCs and older saves.
//
// NPC record (live): { id, name, profile, relationship: { value, trust }, emotions: { v, at }, memory: NpcMemory, contact: { lastAt },
//   conversation: { active, log, seq }, initiation: { lastAt, lastByThread, day, sentToday, pending, unanswered, nudged }, flags, circumstances,
//   attitudes: { tag: -100..100 } (per-NPC opinion overrides for action tags, on top of what personality implies) }
// serializeNpc() turns it into plain JSON-safe data (memory included); restoreNpc() rebuilds it.

import { generateProfile, migrateProfile } from './pulse-engine.mjs';
import { NpcMemory } from './pulse-memory.mjs';
import { createEmotionState, EMOTIONS } from './pulse-emotions.mjs';
import { BASE_CONTENT } from './pulse-content.mjs';
import { BeliefStore } from './pulse-beliefs.mjs';
import { serializeIntentions, restoreIntentions } from './pulse-intentions.mjs';
import { serializeLearning, restoreLearning } from './pulse-learning.mjs';

// People this NPC knows (3.0): { otherId: { trust 0-100, closeness 0-100, tie } }. Validated here so saves and specs share one rule.
export function normPerson(p, where = 'person') {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error(`${where} must be { trust?, closeness?, tie? }`);
  for (const k of Object.keys(p)) if (!['trust', 'closeness', 'tie'].includes(k)) throw new Error(`${where}: unknown field "${k}" (known: trust, closeness, tie)`);
  for (const k of ['trust', 'closeness']) if (p[k] != null && !(typeof p[k] === 'number' && p[k] >= 0 && p[k] <= 100)) throw new Error(`${where}.${k} must be 0-100`);
  if (p.tie != null && typeof p.tie !== 'string') throw new Error(`${where}.tie must be a string (family, partner, friend, rival, enemy, coworker, neighbour, acquaintance...)`);
  const out = {}; for (const k of ['trust', 'closeness', 'tie']) if (p[k] != null) out[k] = p[k]; return out;
}

export const STATE_VERSION = 2;
const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const freshInitiation = () => ({ lastAt: null, lastByThread: {}, day: null, sentToday: 0, pending: null, unanswered: 0, nudged: false });

// spec: { id, name?, pulse? (existing profile), seed?, presetId?, personality?, traits?, communication?, relationship?, trust?, now?,
//         flags?, circumstances?, attitudes?, maxMemories?, maxEpisodes? (3.0), people? (3.0) }   (3.0 backstory beliefs go through Pulse.registerNpc, which checks the rules)
export function createNpcState(spec, { content = BASE_CONTENT } = {}) {
  if (!spec || (typeof spec.id !== 'string' && typeof spec.id !== 'number') || spec.id === '') throw new Error('NPC spec needs an `id` (string)');
  const id = String(spec.id);
  const profile = spec.pulse
    ? migrateProfile(spec.pulse, { content, seed: id })
    : generateProfile({ seed: spec.seed ?? id, presetId: spec.presetId, personality: spec.personality, traits: spec.traits, communication: spec.communication, content });
  for (const t of profile.traits) if (!content.traits[t]) throw new Error(`NPC ${id}: unknown trait ${t}`);
  const now = num(spec.now, 0);
  if (spec.maxEpisodes != null && !(Number.isInteger(spec.maxEpisodes) && spec.maxEpisodes > 0)) throw new Error(`NPC ${id}: maxEpisodes must be a whole number above 0`);
  const npc = {
    id, name: spec.name ?? id, profile,
    relationship: { value: clamp(num(spec.relationship, 50)), trust: clamp(num(spec.trust, Math.round(20 + profile.personality.trust * 0.6))) },
    emotions: createEmotionState(profile, now),
    memory: new NpcMemory({ maxMemories: spec.maxMemories ?? 200, ...(spec.maxEpisodes != null ? { maxEpisodes: spec.maxEpisodes } : {}) }),
    contact: { lastAt: null },
    conversation: { active: null, log: [], seq: 0 },
    initiation: freshInitiation(),
    flags: { ...(spec.flags ?? {}) },
    circumstances: { ...(spec.circumstances ?? {}) },
    attitudes: { ...(spec.attitudes ?? {}) },
  };
  if (spec.people != null) {
    if (typeof spec.people !== 'object' || Array.isArray(spec.people)) throw new Error(`NPC ${id}: people must be { otherId: { trust?, closeness?, tie? } }`);
    npc.people = Object.fromEntries(Object.entries(spec.people).map(([o, p]) => [o, normPerson(p, `NPC ${id}: people.${o}`)]));
  }
  return npc;
}

export function serializeNpc(npc) {
  return clone({
    stateVersion: STATE_VERSION, id: npc.id, name: npc.name, profile: npc.profile, relationship: npc.relationship, emotions: npc.emotions,
    memory: npc.memory.serialize(), contact: npc.contact, conversation: npc.conversation, initiation: npc.initiation, flags: npc.flags, circumstances: npc.circumstances, attitudes: npc.attitudes ?? {},
    // 3.0 parts appear only once used, so a 2.1 save stays byte for byte the same.
    ...(npc.beliefs?.size || npc.beliefs?._next > 1 ? { beliefs: npc.beliefs.serialize() } : {}),
    ...(npc.people && Object.keys(npc.people).length ? { people: npc.people } : {}),
    ...(npc.intentions?.list.length ? { intentions: serializeIntentions(npc.intentions) } : {}),
    ...(npc.learning ? { learning: serializeLearning(npc.learning) } : {}),
    ...(npc.appraised?.length ? { appraised: npc.appraised } : {}),
  });
}

// Accepts a serializeNpc() record (any STATE_VERSION) or a PULSE 1 record { id, name, pulse }.
export function restoreNpc(data, { now = 0, content = BASE_CONTENT } = {}) {
  if (!data || typeof data !== 'object') throw new Error('restoreNpc: expected an NPC record');
  if (data.stateVersion == null) {                                     // PULSE 1: profile only, fresh neutral state
    const { id, name, pulse, relationship, trust } = data;
    return createNpcState({ id, name, pulse: pulse ?? data.profile, relationship, trust, now }, { content });
  }
  const npc = createNpcState({ id: data.id, name: data.name, pulse: data.profile, now }, { content });
  if (data.relationship) npc.relationship = { value: clamp(num(data.relationship.value, 50)), trust: clamp(num(data.relationship.trust, npc.relationship.trust)) };
  if (data.emotions?.v && typeof data.emotions.at === 'number') {
    const v = {}; for (const e of EMOTIONS) v[e] = clamp(num(data.emotions.v[e], npc.emotions.v[e]));
    npc.emotions = { v, at: data.emotions.at };
  }
  npc.memory = NpcMemory.restore(data.memory);
  npc.contact = { lastAt: data.contact?.lastAt ?? null };
  npc.conversation = { active: clone(data.conversation?.active) ?? null, log: clone(data.conversation?.log) ?? [], seq: num(data.conversation?.seq, 0) };
  npc.initiation = { ...freshInitiation(), ...clone(data.initiation ?? {}) };
  npc.initiation.lastByThread ??= {};
  npc.flags = clone(data.flags) ?? {};
  npc.circumstances = clone(data.circumstances) ?? {};
  npc.attitudes = clone(data.attitudes) ?? {};
  if (data.beliefs) npc.beliefs = BeliefStore.restore(data.beliefs);
  if (data.intentions) npc.intentions = restoreIntentions(data.intentions, `NPC ${npc.id}: intentions`);
  if (data.learning) {
    npc.learning = restoreLearning(data.learning, `NPC ${npc.id}: learning`);
    // 3.0 temperament drift moves values by half points; the profile loader rounds, so keep the saved values as they are.
    for (const [k, v] of Object.entries(data.profile?.personality ?? {})) if (k in npc.profile.personality && typeof v === 'number' && Number.isFinite(v)) npc.profile.personality[k] = clamp(v);
  }
  if (data.appraised != null) {
    const ok = Array.isArray(data.appraised) && data.appraised.length <= 16 && data.appraised.every(a => Array.isArray(a) && a.length === 7 && typeof a[0] === 'string' &&
      ['react', 'observe'].includes(a[1]) && typeof a[2] === 'string' && a.slice(3).every(v => typeof v === 'number' && Number.isFinite(v)));
    if (!ok) throw new Error(`NPC ${npc.id}: appraised must be a list (at most 16) of [eventId, react | observe, reaction, intensity, stance, severity, at]`);
    npc.appraised = clone(data.appraised);
  }
  if (data.people) npc.people = Object.fromEntries(Object.entries(data.people).map(([o, p]) => [o, normPerson(p, `NPC ${npc.id}: people.${o}`)]));
  return npc;
}
