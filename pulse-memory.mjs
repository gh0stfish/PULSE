// PULSE memory: what one NPC remembers about the player (or any other subject).
// Pure data + functions. No game dependencies, no randomness, no real-world clock.
//
// TIME: the host game supplies `now` (a number of game-hours, any monotonic origin) on every call.
// STRENGTH: stored as a snapshot (`strength` at `touchedAt`) and decayed lazily, so nothing ticks in the background.
// SAVING: `memory.serialize()` returns plain JSON-safe data; `NpcMemory.restore(data)` rebuilds it.
//
// Public API summary (see API.md for full docs):
//   new NpcMemory({ maxMemories, maxEpisodes? })   (3.0: episodes from observe()/inform() have their own cap)
//   add(spec)                          generic memory
//   recordConversation / recordInteraction / recordGift / recordFavour / recordSharedExperience
//   makePromise / keepPromise / breakPromise / sweepPromises
//   recordConflict / recordApology / recordReconciliation
//   learnFact / getFact / facts        player preferences and personal info
//   recall(query)                      relevance-ranked retrieval
//   topicRecent / topicCount           repetition prevention
//   aggregate(now)                     sentiment, trust, grievance, warmth summary for the decision layer
//   reinforce(id, now) / prune(now) / serialize() / static restore(data)

export const MEMORY_VERSION = 1;
const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const round1 = (n) => Math.round(n * 10) / 10;

// Importance levels (0-100). Hosts can pass a number or one of these names.
export const IMPORTANCE = { trivial: 10, minor: 30, moderate: 50, major: 75, core: 95 };

// Per-kind defaults. halfLife is the base in game-hours (scaled by importance, see halfLifeOf).
export const KINDS = {
  conversation:       { importance: 15, halfLife: 72,   valence: 0,   label: 'a conversation' },
  topic:              { importance: 8,  halfLife: 48,   valence: 0,   label: 'a topic' },
  positive:           { importance: 40, halfLife: 168,  valence: 40,  label: 'a good moment' },
  negative:           { importance: 40, halfLife: 168,  valence: -40, label: 'a bad moment' },
  promise:            { importance: 30, halfLife: 240,  valence: 0,   label: 'a promise' },
  promise_kept:       { importance: 40, halfLife: 336,  valence: 40,  label: 'a kept promise' },
  promise_broken:     { importance: 50, halfLife: 1440, valence: -60, label: 'a broken promise' },
  gift:               { importance: 45, halfLife: 480,  valence: 55,  label: 'a gift' },
  favour:             { importance: 50, halfLife: 480,  valence: 50,  label: 'a favour' },
  shared_experience:  { importance: 55, halfLife: 720,  valence: 50,  label: 'a shared experience' },
  conflict:           { importance: 60, halfLife: 720,  valence: -60, label: 'a conflict' },
  apology:            { importance: 45, halfLife: 240,  valence: 25,  label: 'an apology' },
  reconciliation:     { importance: 65, halfLife: 720,  valence: 60,  label: 'a reconciliation' },
  episode:            { importance: 30, halfLife: 336,  valence: 0,   label: 'something that happened' },   // 3.0: observe() / inform()
};
export const KIND_IDS = Object.keys(KINDS);

// 3.0 episodes: kept under their own cap (spec: 200 episodes) so a busy world never pushes out 2.1 relationship memories,
// and saved compactly: fields that equal the default, or that the episode's facts give again, are left out of the save.
export const EPISODE_CAP = 200;
export function episodeSummary(data = {}) {
  const f = data.facts, t = data.fact;
  if (f) return [f.actor, f.act, f.object, f.target && `-> ${f.target}`, f.place && `at ${f.place}`].filter(Boolean).join(' ');
  if (t) { const what = [t.subject, t.negated ? 'not' : null, t.relation, t.object].filter(Boolean).join(' '); return data.source === 'system' ? `known: ${what}` : `${data.from} said: ${what}`; }
  return null;
}
const episodeSubject = (d) => d.facts?.actor ?? d.fact?.subject ?? 'world';
const episodeTags = (d) => d.facts ? [...new Set([...(d.facts.tags ?? []), d.facts.act])] : [];
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
function compactEpisode(m) {
  const d = m.data ?? {}, o = { id: m.id, kind: m.kind };
  if (m.subject !== episodeSubject(d)) o.subject = m.subject;
  if (m.summary !== (episodeSummary(d) ?? KINDS.episode.label)) o.summary = m.summary;
  o.importance = m.importance;
  if (m.valence !== KINDS.episode.valence) o.valence = m.valence;
  if (!sameList(m.tags, episodeTags(d))) o.tags = m.tags;
  if (m.topic != null) o.topic = m.topic;
  o.data = d;
  if (m.halfLife !== KINDS.episode.halfLife) o.halfLife = m.halfLife;
  o.createdAt = m.createdAt;
  if (m.touchedAt !== m.createdAt) o.touchedAt = m.touchedAt;
  if (m.strength !== 100) o.strength = m.strength;
  if (m.recalls) o.recalls = m.recalls;
  return o;
}
function expandEpisode(o) {
  const d = o.data ?? {};
  return { id: o.id, kind: 'episode', subject: o.subject ?? episodeSubject(d), summary: o.summary ?? episodeSummary(d) ?? KINDS.episode.label,
    importance: o.importance ?? KINDS.episode.importance, valence: o.valence ?? KINDS.episode.valence, tags: o.tags ?? episodeTags(d), topic: o.topic ?? null, data: d,
    halfLife: o.halfLife ?? KINDS.episode.halfLife, createdAt: o.createdAt, touchedAt: o.touchedAt ?? o.createdAt, strength: o.strength ?? 100, recalls: o.recalls ?? 0 };
}

const importanceValue = (v, fallback) => typeof v === 'string' ? (IMPORTANCE[v] ?? fallback) : (typeof v === 'number' ? clamp(v) : fallback);

// Important memories last longer: 0.5x the base half-life at importance 0, 1.5x at 50, 2.5x at 100.
export const halfLifeOf = (m) => m.halfLife * (0.5 + m.importance / 50);
// Important memories never fade fully away: they keep a floor of their original weight.
export const floorOf = (m) => m.importance >= 70 ? m.importance * 0.3 : 0;

export function strengthAt(m, now) {
  const dt = Math.max(0, now - m.touchedAt), floor = floorOf(m);
  if (m.strength <= floor) return m.strength;
  return floor + (m.strength - floor) * Math.pow(0.5, dt / halfLifeOf(m));
}

export class NpcMemory {
  constructor({ maxMemories = 200, maxEpisodes = EPISODE_CAP } = {}) {
    this.maxMemories = maxMemories;     // 2.1 memories (everything but episodes)
    this.maxEpisodes = maxEpisodes;     // 3.0 episodes
    this._nextId = 1;
    this._list = [];          // memory records, insertion order
    this._facts = {};         // key -> { value, learnedAt, confidence }
  }

  // ---------- creation ----------
  // spec: { kind, summary, now, importance?, valence?, tags?, topic?, data?, subject?, halfLife?, strength? }
  add(spec) {
    const def = KINDS[spec.kind];
    if (!def) throw new Error('Unknown memory kind ' + spec.kind);
    if (typeof spec.now !== 'number') throw new Error('add(): `now` (game hours) is required');
    const m = {
      id: 'm' + this._nextId++,
      kind: spec.kind,
      subject: spec.subject ?? 'player',
      summary: spec.summary ?? def.label,
      importance: importanceValue(spec.importance, def.importance),
      valence: clamp(spec.valence ?? def.valence, -100, 100),
      tags: [...new Set(spec.tags ?? [])],
      topic: spec.topic ?? null,
      data: spec.data ? JSON.parse(JSON.stringify(spec.data)) : {},
      halfLife: spec.halfLife ?? def.halfLife,
      createdAt: spec.now,
      touchedAt: spec.now,
      strength: clamp(spec.strength ?? 100),
      recalls: 0,
    };
    this._list.push(m);
    if (this._overCap()) this.prune(spec.now);
    return m;
  }

  get(id) { return this._list.find(m => m.id === id) ?? null; }
  all() { return [...this._list]; }
  strengthOf(m, now) { return strengthAt(typeof m === 'string' ? this.get(m) : m, now); }

  // ---------- convenience recorders ----------
  recordConversation({ threadId, topic = null, result = 'neutral', now, summary, importance, tags = [] }) {
    const valence = { good: 25, neutral: 0, bad: -30 }[result] ?? 0;
    const m = this.add({ kind: 'conversation', now, topic: topic ?? threadId, valence, importance,
      summary: summary ?? `Talked about ${topic ?? threadId}`, tags: [...tags, 'conversation', result], data: { threadId, result } });
    return m;
  }
  recordInteraction({ intent, outcome, now, valence, importance, summary, tags = [] }) {
    const v = valence ?? ({ warm: 20, accept: 25, joke: 10, neutral: 0, ask_info: 0, counter: -2, reschedule: -5, busy: -3, no_reply: -8, decline: -15, cold: -25, annoyed: -30 }[outcome] ?? 0);
    return this.add({ kind: v >= 0 ? 'positive' : 'negative', now, valence: v, importance: importance ?? (Math.abs(v) >= 25 ? 40 : 20),
      summary: summary ?? `${intent}: ${outcome}`, tags: [...tags, intent, outcome], data: { intent, outcome } });
  }
  recordGift({ item, value = 'minor', now, importance, tags = [] }) {
    const imp = importanceValue(importance, { minor: 35, moderate: 55, major: 80 }[value] ?? 45);
    return this.add({ kind: 'gift', now, importance: imp, summary: `Player gave ${item}`, tags: [...tags, 'gift'], data: { item, value } });
  }
  // direction: 'player_did' (player helped NPC) | 'npc_did' (NPC helped player)
  recordFavour({ direction = 'player_did', size = 'small', now, summary, tags = [] }) {
    const imp = { small: 35, medium: 55, large: 80 }[size] ?? 45;
    const valence = direction === 'player_did' ? 40 + imp * 0.3 : 15;   // being helped feels warmer than helping
    return this.add({ kind: 'favour', now, importance: imp, valence, summary: summary ?? `Favour (${direction}, ${size})`,
      tags: [...tags, 'favour', direction], data: { direction, size } });
  }
  recordSharedExperience({ activity, now, enjoyment = 60, importance, tags = [] }) {
    return this.add({ kind: 'shared_experience', now, importance, valence: clamp(enjoyment, -100, 100), topic: activity,
      summary: `Did ${activity} together`, tags: [...tags, 'shared', activity], data: { activity } });
  }

  // ---------- promises ----------
  // by: 'player' (player promised the NPC) | 'npc' (NPC promised the player)
  makePromise({ text, by = 'player', dueAt = null, importance = 'minor', now, tags = [] }) {
    return this.add({ kind: 'promise', now, importance, summary: text, tags: [...tags, 'promise', by],
      data: { by, dueAt, status: 'open', text } });
  }
  keepPromise(id, now) {
    const p = this._openPromise(id);
    p.data.status = 'kept'; p.data.resolvedAt = now; p.strength = Math.min(p.strength, 50); p.touchedAt = now;
    return this.add({ kind: 'promise_kept', now, importance: p.importance, valence: 25 + p.importance * 0.35,
      summary: `Kept promise: ${p.data.text}`, tags: ['promise', p.data.by, 'kept'], data: { promiseId: id, by: p.data.by } });
  }
  // A forgotten minor promise is a small mark; breaking a major one is a betrayal (tagged, with extra weight).
  breakPromise(id, now, { forgotten = false } = {}) {
    const p = this._openPromise(id);
    p.data.status = 'broken'; p.data.resolvedAt = now; p.strength = Math.min(p.strength, 50); p.touchedAt = now;
    const betrayal = p.importance >= 70 && !forgotten;
    const imp = clamp(p.importance + (betrayal ? 15 : 0) - (forgotten ? 10 : 0));
    return this.add({ kind: 'promise_broken', now, importance: imp, valence: -(15 + imp * 0.6) * (forgotten ? 0.7 : 1),
      summary: `Broke promise: ${p.data.text}`, tags: ['promise', p.data.by, 'broken', ...(betrayal ? ['betrayal'] : [])],
      data: { promiseId: id, by: p.data.by, betrayal, forgotten } });
  }
  openPromises() { return this._list.filter(m => m.kind === 'promise' && m.data.status === 'open'); }
  // Auto-break open player promises that are overdue (grace in game-hours). Returns the new promise_broken memories.
  sweepPromises(now, graceHours = 12) {
    const out = [];
    for (const p of this.openPromises()) if (p.data.dueAt != null && now > p.data.dueAt + graceHours) out.push(this.breakPromise(p.id, now, { forgotten: true }));
    return out;
  }
  _openPromise(id) {
    const p = this.get(id);
    if (!p || p.kind !== 'promise') throw new Error('No such promise ' + id);
    if (p.data.status !== 'open') throw new Error('Promise already ' + p.data.status);
    return p;
  }

  // ---------- conflicts, apologies, reconciliation ----------
  recordConflict({ topic = null, severity = 'moderate', now, summary, tags = [] }) {
    const imp = importanceValue(severity, 50);
    return this.add({ kind: 'conflict', now, importance: imp, valence: -(25 + imp * 0.5), topic, summary: summary ?? `Conflict${topic ? ' over ' + topic : ''}`,
      tags: [...tags, 'conflict'], data: { resolved: false, severity } });
  }
  // sincerity 0-100. An apology softens the linked conflict a little; reconciliation resolves it.
  recordApology({ conflictId = null, now, sincerity = 60, by = 'player' }) {
    const c = conflictId ? this.get(conflictId) : this.unresolvedConflicts()[0] ?? null;
    if (c) c.strength = Math.max(0, c.strength - sincerity * 0.3);
    return this.add({ kind: 'apology', now, valence: 10 + sincerity * 0.3, importance: c ? Math.min(c.importance, 60) : 30,
      summary: `${by === 'player' ? 'Player' : 'NPC'} apologised`, tags: ['apology', by], data: { conflictId: c?.id ?? null, sincerity, by } });
  }
  recordReconciliation({ conflictId = null, now }) {
    const c = conflictId ? this.get(conflictId) : this.unresolvedConflicts()[0] ?? null;
    if (c) { c.data.resolved = true; c.data.resolvedAt = now; c.strength = Math.min(c.strength, 60); c.touchedAt = now; }
    return this.add({ kind: 'reconciliation', now, summary: 'Made up after a conflict', tags: ['reconciliation'], data: { conflictId: c?.id ?? null } });
  }
  unresolvedConflicts() { return this._list.filter(m => m.kind === 'conflict' && !m.data.resolved); }

  // ---------- facts: player preferences and personal information ----------
  learnFact(key, value, now, confidence = 80) {
    const old = this._facts[key];
    this._facts[key] = { value, learnedAt: now, confidence: old && old.value === value ? clamp(old.confidence + 10) : clamp(confidence) };
    return this._facts[key];
  }
  getFact(key) { return this._facts[key]?.value; }
  facts() { return Object.fromEntries(Object.entries(this._facts).map(([k, f]) => [k, f.value])); }
  forgetFact(key) { delete this._facts[key]; }

  // ---------- retrieval ----------
  // query: { now, tags?, kinds?, topic?, subject?, limit?, minStrength?, touch? }. Returns [{ memory, strength, relevance }] best first.
  // relevance = strength x importance weight x match. `touch:true` reinforces recalled memories (use when the NPC actually mentions them).
  recall(query) {
    const { now, tags = [], kinds = null, topic = null, subject = 'player', limit = 5, minStrength = 5, touch = false } = query;
    if (typeof now !== 'number') throw new Error('recall(): `now` is required');
    const hasFeatures = tags.length > 0 || !!topic;
    const rows = [];
    for (const m of this._list) {
      if (subject && m.subject !== subject) continue;
      if (kinds && !kinds.includes(m.kind)) continue;
      const s = strengthAt(m, now);
      if (s < minStrength) continue;
      let match = 0.5;
      if (hasFeatures) {
        const tagScore = tags.length ? m.tags.filter(t => tags.includes(t)).length / tags.length : 0;
        match = Math.max(tagScore, topic && m.topic === topic ? 1 : 0);
        if (match === 0) continue;
      }
      const relevance = (s / 100) * (0.5 + m.importance / 200) * (0.25 + 0.75 * match);
      rows.push({ memory: m, strength: round1(s), relevance: Math.round(relevance * 1000) / 1000 });
    }
    rows.sort((a, b) => b.relevance - a.relevance || (a.memory.id < b.memory.id ? -1 : 1));
    const out = rows.slice(0, limit);
    if (touch) for (const r of out) this.reinforce(r.memory.id, now);
    return out;
  }
  // Recalling a memory refreshes it. Important memories get a smaller boost cap because they rarely fade anyway.
  reinforce(id, now, amount = 15) {
    const m = this.get(id); if (!m) return null;
    m.strength = clamp(strengthAt(m, now) + amount); m.touchedAt = now; m.recalls++;
    return m;
  }

  // ---------- repetition prevention ----------
  // How many conversation/topic memories on `topic` happened within the last `windowHours`? Independent of strength.
  topicCount(topic, now, windowHours = 48) {
    return this._list.filter(m => (m.kind === 'conversation' || m.kind === 'topic') && m.topic === topic && now - m.createdAt <= windowHours).length;
  }
  topicRecent(topic, now, windowHours = 48) { return this.topicCount(topic, now, windowHours) > 0; }
  lastTopicAt(topic) {
    const t = this._list.filter(m => (m.kind === 'conversation' || m.kind === 'topic') && m.topic === topic).map(m => m.createdAt);
    return t.length ? Math.max(...t) : null;
  }

  // ---------- aggregate view for the decision layer ----------
  // All outputs are -100..100 (or counts). Asymmetric on purpose: broken trust hurts more than kept trust helps.
  aggregate(now) {
    let sNum = 0, sDen = 0, trust = 0, grievance = 0, warmth = 0, unresolved = 0, broken = 0, betrayals = 0, kept = 0;
    for (const m of this._list) {
      if (m.subject !== 'player') continue;
      const s = strengthAt(m, now) / 100, w = s * (0.3 + m.importance / 100);
      if (m.kind !== 'topic' && m.kind !== 'promise' && m.kind !== 'episode') { sNum += m.valence * w; sDen += w; }   // sightings are not feelings
      switch (m.kind) {
        case 'promise_kept': if (m.data.by === 'player') { trust += m.importance * s * 0.4; kept++; } break;
        case 'promise_broken': if (m.data.by === 'player') { trust -= m.importance * s * (m.data.betrayal ? 2.2 : 1.1); broken++; if (m.data.betrayal) betrayals++; } break;
        case 'conflict': if (!m.data.resolved) { grievance += m.importance * s * 0.8; unresolved++; } else grievance += m.importance * s * 0.15; break;
        case 'negative': grievance += m.importance * s * 0.15; break;
        case 'gift': case 'favour': case 'shared_experience': case 'positive': case 'reconciliation': warmth += m.importance * s * 0.25; break;
      }
    }
    return {
      sentiment: round1(clamp(sDen ? sNum / sDen : 0, -100, 100)),
      trust: round1(clamp(trust, -100, 100)),
      grievance: round1(clamp(grievance, 0, 100)),
      warmth: round1(clamp(warmth, 0, 100)),
      unresolvedConflicts: unresolved, openPromises: this.openPromises().length, brokenPromises: broken, betrayals, keptPromises: kept,
    };
  }

  // ---------- housekeeping ----------
  // Drops the least valuable memories until under capacity. Memories at importance >= 70 and unresolved conflicts/promises are kept unless nothing else is left.
  // Episodes (3.0) and the other memories are pruned separately, each under its own cap, so neither crowds out the other.
  prune(now) {
    const protectedM = (m) => m.importance >= 70 || (m.kind === 'conflict' && !m.data.resolved) || (m.kind === 'promise' && m.data.status === 'open');
    const score = (m) => strengthAt(m, now) * (0.3 + m.importance / 100);
    for (const episodes of [false, true]) {
      const mine = (m) => (m.kind === 'episode') === episodes, cap = episodes ? this.maxEpisodes : this.maxMemories;
      let count = this._list.filter(mine).length;
      while (count > cap) {
        const all = this._list.filter(mine), pool = all.filter(m => !protectedM(m));
        const victims = (pool.length ? pool : all).sort((a, b) => score(a) - score(b) || (a.id < b.id ? -1 : 1));
        this._list.splice(this._list.indexOf(victims[0]), 1); count--;
      }
    }
  }
  _overCap() {
    let e = 0; for (const m of this._list) if (m.kind === 'episode') e++;
    return this._list.length - e > this.maxMemories || e > this.maxEpisodes;
  }
  // Remove memories that have decayed to nothing and carry no floor. Call occasionally (e.g. once per game day).
  compact(now, threshold = 3) {
    const before = this._list.length;
    this._list = this._list.filter(m => strengthAt(m, now) >= threshold || floorOf(m) > 0 || (m.kind === 'conflict' && !m.data.resolved) || (m.kind === 'promise' && m.data.status === 'open'));
    return before - this._list.length;
  }

  // ---------- persistence ----------
  // 2.1 memories are saved as they are (a 2.1 save stays byte for byte the same); episodes in their compact form.
  serialize() {
    return JSON.parse(JSON.stringify({ version: MEMORY_VERSION, maxMemories: this.maxMemories, ...(this.maxEpisodes !== EPISODE_CAP ? { maxEpisodes: this.maxEpisodes } : {}),
      nextId: this._nextId, memories: this._list.map(m => m.kind === 'episode' ? compactEpisode(m) : m), facts: this._facts }));
  }
  static restore(data) {
    if (!data || typeof data !== 'object') return new NpcMemory();
    const mem = new NpcMemory({ maxMemories: data.maxMemories ?? 200, maxEpisodes: data.maxEpisodes ?? EPISODE_CAP });
    mem._nextId = data.nextId ?? 1;
    mem._list = JSON.parse(JSON.stringify(data.memories ?? [])).map(m => m?.kind === 'episode' ? expandEpisode(m) : m);
    mem._facts = JSON.parse(JSON.stringify(data.facts ?? {}));
    return mem;
  }
}
