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

export const STATE_VERSION = 2;
const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const freshInitiation = () => ({ lastAt: null, lastByThread: {}, day: null, sentToday: 0, pending: null, unanswered: 0, nudged: false });

// spec: { id, name?, pulse? (existing profile), seed?, presetId?, personality?, traits?, communication?, relationship?, trust?, now?,
//         flags?, circumstances?, attitudes?, maxMemories? }
export function createNpcState(spec, { content = BASE_CONTENT } = {}) {
  if (!spec || (typeof spec.id !== 'string' && typeof spec.id !== 'number') || spec.id === '') throw new Error('NPC spec needs an `id` (string)');
  const id = String(spec.id);
  const profile = spec.pulse
    ? migrateProfile(spec.pulse, { content, seed: id })
    : generateProfile({ seed: spec.seed ?? id, presetId: spec.presetId, personality: spec.personality, traits: spec.traits, communication: spec.communication, content });
  for (const t of profile.traits) if (!content.traits[t]) throw new Error(`NPC ${id}: unknown trait ${t}`);
  const now = num(spec.now, 0);
  return {
    id, name: spec.name ?? id, profile,
    relationship: { value: clamp(num(spec.relationship, 50)), trust: clamp(num(spec.trust, Math.round(20 + profile.personality.trust * 0.6))) },
    emotions: createEmotionState(profile, now),
    memory: new NpcMemory({ maxMemories: spec.maxMemories ?? 200 }),
    contact: { lastAt: null },
    conversation: { active: null, log: [], seq: 0 },
    initiation: freshInitiation(),
    flags: { ...(spec.flags ?? {}) },
    circumstances: { ...(spec.circumstances ?? {}) },
    attitudes: { ...(spec.attitudes ?? {}) },
  };
}

export function serializeNpc(npc) {
  return clone({
    stateVersion: STATE_VERSION, id: npc.id, name: npc.name, profile: npc.profile, relationship: npc.relationship, emotions: npc.emotions,
    memory: npc.memory.serialize(), contact: npc.contact, conversation: npc.conversation, initiation: npc.initiation, flags: npc.flags, circumstances: npc.circumstances, attitudes: npc.attitudes ?? {},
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
  return npc;
}
