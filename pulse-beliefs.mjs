// PULSE 3.0 beliefs: what one NPC thinks is true, as subjective fact triples.
//
//   (subject, relation, object)  e.g. ('player', 'owns', 'car'), ('player', 'is', 'rich'), ('mara', 'alibi', 'library')
//   + negated (the NPC thinks it is NOT so), confidence 0-1, source (saw, told, heard, inferred, backstory), from (who told them),
//     locked (a story fact no rumour, decay or learning can move), isLie (a claim the NPC makes while knowing better),
//     secret (the NPC knows it but will not say it: a line that states it is blocked), tags
//
// Each NPC has its own store, so NPCs hold rumours, are wrong, and lie. Evidence moves confidence with fixed rules (spec, Update rules):
//   source weight w:   saw 0.9 · told by the person 0.6 · heard 0.4 x trust in the teller · worked it out 0.3
//   supporting:        c <- c + (1 - c) x w x strength
//   contradicting:     c <- c x (1 - w x strength); below 0.1 the belief is dropped, and the new evidence can take its place
// A lie is never dropped: contradicting evidence wears its cover down instead, and the NPC is cornered (the FactTrack idea).
//
// Independent evidence only: each piece of evidence carries origin keys (who first had it, and on what grounds: 'rose:m12' is Rose's
// sighting in memory m12). A belief remembers the origins behind it (`origins`) and against it (`against`). A claim whose origins are all
// already counted, either way, is a repeat (change 'repeated') and moves nothing: the same teller saying it again, or the same story
// coming round through someone else. Once the teller has new grounds (a new sighting), what they say carries a new origin and counts.
//
// Imply rules are small authored rules, plain data: event rules turn an event's facts into triples (arriving in a vehicle -> owns it),
// belief rules turn a belief into another, worked out at 0.3 x the premise's confidence (owns something expensive -> is rich).
// No randomness, no clock of its own: the host's `now` is passed in.

export const BELIEF_VERSION = 2;   // 2: compact records (default fields left out); version 1 records still restore
export const SOURCES = Object.freeze({ saw: 0.9, told: 0.6, heard: 0.4, inferred: 0.3, backstory: 1, system: 1 });   // system: the game itself (scripted events)
export const BELIEF_LIMITS = Object.freeze({ cap: 300, dropBelow: 0.1, minNew: 0.01, implyDepth: 2, origins: 12 });

// Exclusive relations hold one object at a time: evidence for a new object contradicts the old one. Others can hold many.
export const RELATIONS = Object.freeze({
  owns: { exclusive: false }, is: { exclusive: false }, seen_at: { exclusive: false }, knows: { exclusive: false },
  lives_in: { exclusive: true }, works_as: { exclusive: true }, works_at: { exclusive: true }, married_to: { exclusive: true },
  killed_by: { exclusive: true }, alibi: { exclusive: true },
});

// Built-in imply rules. `$name` reads a field (event: actor, act, target, object, place; belief: subject, relation, object);
// 'a|b' takes the first that is set. A world card adds rules, replaces one by giving its id, or removes one with { id, disabled: true }.
export const DEFAULT_IMPLIES = Object.freeze([
  { id: 'event_act', on: 'event', when: {}, then: { subject: '$actor', relation: '$act', object: '$target|$place|$object' }, keepTags: true },
  { id: 'event_place', on: 'event', when: { has: ['place'] }, then: { subject: '$actor', relation: 'seen_at', object: '$place' } },
  { id: 'event_owns_vehicle', on: 'event', when: { has: ['object'], anyTags: ['vehicle'] }, then: { subject: '$actor', relation: 'owns', object: '$object' }, keepTags: true },
  { id: 'event_owns_bought', on: 'event', when: { has: ['object'], act: ['buy', 'bought', 'wear', 'wore', 'own'] }, then: { subject: '$actor', relation: 'owns', object: '$object' }, keepTags: true },
  { id: 'rich', when: { relation: 'owns', anyTags: ['expensive', 'luxury'] }, then: { subject: '$subject', relation: 'is', object: 'rich' } },
  { id: 'thief', when: { anyTags: ['theft'] }, then: { subject: '$subject', relation: 'is', object: 'thief' } },
  { id: 'criminal', when: { anyTags: ['crime'] }, then: { subject: '$subject', relation: 'is', object: 'criminal' } },
  { id: 'violent', when: { anyTags: ['violence'] }, then: { subject: '$subject', relation: 'is', object: 'violent' } },
  { id: 'kind', when: { anyTags: ['kindness'] }, then: { subject: '$subject', relation: 'is', object: 'kind' } },
  { id: 'generous', when: { anyTags: ['generosity'] }, then: { subject: '$subject', relation: 'is', object: 'generous' } },
  { id: 'reckless', when: { anyTags: ['reckless'] }, then: { subject: '$subject', relation: 'is', object: 'reckless' } },
].map(r => Object.freeze(r)));

const ID = /^[a-z][a-z0-9_]*$/;
const EVENT_FIELDS = ['actor', 'act', 'target', 'object', 'place'];
const BELIEF_FIELDS = ['subject', 'relation', 'object'];
const isObj = (o) => o != null && typeof o === 'object' && !Array.isArray(o);
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const r3 = (n) => Math.round(n * 1000) / 1000;
const clamp01 = (n) => Math.max(0, Math.min(1, n));

// ---------- validation (used by defineWorld) ----------
export function validateRelations(rel, where = 'relations') {
  if (rel == null) return {};
  if (!isObj(rel)) throw new Error(`${where} must be an object { relation: { exclusive } }`);
  const out = {};
  for (const [id, d] of Object.entries(rel)) {
    if (!ID.test(id)) throw new Error(`${where}: relation id "${id}" must be lower-case letters, digits and _`);
    if (!isObj(d) || Object.keys(d).some(k => k !== 'exclusive') || (d.exclusive != null && typeof d.exclusive !== 'boolean')) throw new Error(`${where}.${id} must be { exclusive: true | false }`);
    out[id] = { exclusive: !!d.exclusive };
  }
  return out;
}
export function validateImplies(rules, where = 'implies') {
  if (rules == null) return [];
  if (!Array.isArray(rules)) throw new Error(`${where} must be a list of rules`);
  return rules.map((r, i) => {
    const at = `${where}[${i}]${r?.id ? ` (${r.id})` : ''}`;
    if (!isObj(r) || typeof r.id !== 'string' || !r.id) throw new Error(`${at}: a rule needs an id`);
    if (r.disabled === true) { if (Object.keys(r).some(k => !['id', 'disabled'].includes(k))) throw new Error(`${at}: a disabled rule takes only { id, disabled: true }`); return { id: r.id, disabled: true }; }
    for (const k of Object.keys(r)) if (!['id', 'on', 'when', 'then', 'source', 'keepTags'].includes(k)) throw new Error(`${at}: unknown field "${k}"`);
    const on = r.on ?? 'belief'; if (!['event', 'belief'].includes(on)) throw new Error(`${at}: on must be 'event' or 'belief'`);
    const fields = on === 'event' ? EVENT_FIELDS : BELIEF_FIELDS;
    const when = r.when ?? {}; if (!isObj(when)) throw new Error(`${at}: when must be an object`);
    const whenKeys = on === 'event' ? ['act', 'tags', 'anyTags', 'has'] : ['relation', 'subject', 'object', 'tags', 'anyTags', 'negated'];
    for (const k of Object.keys(when)) if (!whenKeys.includes(k)) throw new Error(`${at}: unknown condition "${k}" (known for ${on} rules: ${whenKeys.join(', ')})`);
    for (const k of ['act', 'tags', 'anyTags', 'relation', 'subject', 'object']) if (when[k] != null && list(when[k]).some(x => typeof x !== 'string')) throw new Error(`${at}: when.${k} must be a string or a list of strings`);
    if (when.has != null && list(when.has).some(x => !fields.includes(x))) throw new Error(`${at}: when.has lists fields of the event (${fields.join(', ')})`);
    if (when.negated != null && typeof when.negated !== 'boolean') throw new Error(`${at}: when.negated must be true or false`);
    const t = r.then; if (!isObj(t) || typeof t.subject !== 'string' || typeof t.relation !== 'string') throw new Error(`${at}: then needs { subject, relation, object? }`);
    for (const k of Object.keys(t)) if (!['subject', 'relation', 'object', 'negated'].includes(k)) throw new Error(`${at}: then: unknown field "${k}"`);
    for (const k of ['subject', 'relation', 'object']) if (t[k] != null) for (const part of String(t[k]).split('|')) if (part.startsWith('$') && !fields.includes(part.slice(1))) throw new Error(`${at}: then.${k} reads "${part}", but ${on} rules can read ${fields.map(f => '$' + f).join(', ')}`);
    const source = r.source ?? (on === 'event' ? 'same' : 'inferred'); if (!['same', 'inferred'].includes(source)) throw new Error(`${at}: source must be 'same' or 'inferred'`);
    return JSON.parse(JSON.stringify({ id: r.id, on, when, then: t, source, keepTags: !!r.keepTags }));
  });
}
// Built-ins plus a card's rules: same id replaces, { id, disabled } removes.
export function mergeImplies(extra = []) {
  const byId = new Map(DEFAULT_IMPLIES.map(r => [r.id, r]));
  for (const r of extra) { if (r.disabled) byId.delete(r.id); else byId.set(r.id, r); }
  return [...byId.values()];
}

// ---------- triples ----------
const normId = (v, what) => { if (typeof v !== 'string' || !v.trim()) throw new Error(`belief: ${what} must be a non-empty string`); return v.trim(); };
export function normTriple(t) {
  if (!isObj(t)) throw new Error('belief: expected { subject, relation, object }');
  const relation = normId(t.relation, 'relation').toLowerCase().replace(/\s+/g, '_');
  return { subject: normId(t.subject, 'subject'), relation, object: t.object == null ? null : normId(String(t.object), 'object'), negated: !!t.negated,
    tags: [...new Set(list(t.tags).map(String))].sort() };
}
const sameFact = (a, b) => a.subject === b.subject && a.relation === b.relation && a.object === b.object;
// Does new evidence `e` clash with belief `b`? Same fact with the other sign, or another object of an exclusive relation.
export function clashes(e, b, relations = RELATIONS) {
  if (sameFact(e, b)) return e.negated !== b.negated;
  return e.subject === b.subject && e.relation === b.relation && !e.negated && !b.negated && !!relations[e.relation]?.exclusive;
}
// Trust 0-100 in the teller only matters for 'heard'.
export function sourceWeight(source, trust = 100) {
  const w = SOURCES[source]; if (w == null) throw new Error(`belief: unknown source "${source}" (known: ${Object.keys(SOURCES).join(', ')})`);
  return source === 'heard' ? w * clamp01(trust / 100) : w;
}

// ---------- the store ----------
export class BeliefStore {
  constructor({ cap = BELIEF_LIMITS.cap } = {}) { this.cap = cap; this._next = 1; this._list = []; }
  get size() { return this._list.length; }
  all() { return [...this._list]; }
  get(id) { return this._list.find(b => b.id === id) ?? null; }
  find(t, { lie = false } = {}) { const n = normTriple(t); return this._list.find(b => sameFact(b, n) && b.negated === n.negated && b.isLie === lie) ?? null; }
  clashing(t, relations) { const n = normTriple(t); return this._list.filter(b => clashes(n, b, relations)); }

  // Put a belief in directly (backstory, story facts, an NPC's cover story). spec: triple + { confidence?, locked?, isLie?, source?, from? }
  set(spec, { now = 0 } = {}) {
    const n = normTriple(spec), lie = !!spec.isLie;
    const confidence = spec.confidence == null ? 1 : Number(spec.confidence);
    if (!(confidence >= 0 && confidence <= 1)) throw new Error('belief: confidence must be 0-1');
    let b = this.find(n, { lie });
    if (b?.locked && !spec.locked) throw new Error(`belief: ${n.subject} ${n.relation} ${n.object ?? ''} is a locked story fact; it cannot be unlocked or overwritten`.replace(/ +$/, ''));
    if (!b) { b = this._make(n, { source: spec.source ?? 'backstory', from: spec.from ?? null, now }); b.isLie = lie; this._list.push(b); }
    Object.assign(b, { confidence, locked: !!spec.locked, source: spec.source ?? b.source, from: spec.from ?? b.from, updatedAt: now, tags: [...new Set([...b.tags, ...n.tags])].sort() });
    if (spec.secret != null) { if (spec.secret) b.secret = true; else delete b.secret; }
    this._enforceCap(); return b;
  }
  remove(id) { const i = this._list.findIndex(b => b.id === id); if (i < 0) return false; this._list.splice(i, 1); return true; }

  // New evidence for a triple. opts: { source, weight (from sourceWeight), strength? (0-1, default 1), from?, now, episodeId?, rule?, relations?,
  //   origins? (origin keys behind this evidence), claim? (true for something told: a repeat of counted origins then changes nothing) }
  // -> { belief (the supported one, or null), change: new|stronger|unchanged|discounted|ignored|repeated, contradictions: [...] }
  evidence(t, opts) {
    const n = normTriple(t), relations = opts.relations ?? RELATIONS, ws = clamp01(opts.weight * (opts.strength ?? 1)), now = opts.now ?? 0;
    const keys = [...new Set(opts.origins ?? [])], claim = !!opts.claim && keys.length > 0;
    if (claim) {   // a claim already counted, for or against, is a repeat: no new support, no new doubt
      const here = this.find(n), seen = new Set([...(here?.origins ?? []), ...this._list.filter(x => clashes(n, x, relations)).flatMap(x => x.against ?? [])]);
      if (keys.every(k => seen.has(k))) return { belief: here, change: 'repeated', contradictions: [] };
    }
    const contradictions = [], overturned = [];
    let knowsOtherwise = false, stillDoubts = false;
    for (const b of this._list.filter(x => clashes(n, x, relations))) {
      const before = b.confidence, row = { beliefId: b.id, subject: b.subject, relation: b.relation, object: b.object, negated: b.negated, before: r3(before) };
      if (b.locked && !b.isLie) { knowsOtherwise = true; contradictions.push({ ...row, after: r3(before), effect: 'held', locked: true }); continue; }
      b.confidence = before * (1 - ws); b.updatedAt = now;
      if (keys.length) b.against = addKeys(b.against, keys);
      if (b.isLie) {                                    // the NPC's own story is being picked apart
        if (b.confidence < BELIEF_LIMITS.dropBelow && !b.exposed) { b.exposed = true; b.exposedAt = now; }
        contradictions.push({ ...row, after: r3(b.confidence), effect: b.exposed ? 'exposed' : 'weakened', ownLie: true }); continue;
      }
      if (b.confidence < BELIEF_LIMITS.dropBelow) { this.remove(b.id); overturned.push(...(b.origins ?? [])); contradictions.push({ ...row, after: 0, effect: 'dropped' }); }
      else { contradictions.push({ ...row, after: r3(b.confidence), effect: 'weakened' }); if (b.confidence >= ws) stillDoubts = true; }
    }
    if (knowsOtherwise || stillDoubts) return { belief: null, change: 'discounted', contradictions };
    if (this.find(n, { lie: true }) && !this.find(n)) return { belief: null, change: 'ignored', contradictions };   // someone repeats the NPC's own lie back
    let b = this.find(n), change;
    if (b) {
      if (b.locked) change = 'unchanged';
      else { b.confidence = b.confidence + (1 - b.confidence) * ws; change = 'stronger'; }
      b.evidence++; b.updatedAt = now; b.tags = [...new Set([...b.tags, ...n.tags])].sort();
    } else {
      if (ws < BELIEF_LIMITS.minNew) return { belief: null, change: 'ignored', contradictions };
      b = this._make(n, { source: opts.source, from: opts.from ?? null, now }); b.confidence = ws; b.rule = opts.rule ?? null; this._list.push(b); change = 'new';
      if (overturned.length) b.against = addKeys(b.against, overturned);   // the story it replaced stays counted: repeating it is not new
    }
    if (keys.length) b.origins = addKeys(b.origins, keys);
    if (opts.episodeId && !b.episodes.includes(opts.episodeId)) { b.episodes.push(opts.episodeId); if (b.episodes.length > 5) b.episodes.shift(); }
    this._enforceCap(b.id);
    return { belief: this.get(b.id), change, contradictions };
  }

  // query: { subject?, relation?, object?, negated?, minConfidence?, includeLies?, lockedOnly?, limit? } -> best first
  query(q = {}) {
    const match = (v, want) => want == null || list(want).includes(v);
    return this._list.filter(b => match(b.subject, q.subject) && match(b.relation, q.relation) && match(b.object, q.object)
      && (q.negated == null || b.negated === q.negated) && (q.includeLies || !b.isLie) && (!q.lockedOnly || b.locked) && b.confidence >= (q.minConfidence ?? 0))
      .sort((a, b) => b.confidence - a.confidence || (a.id < b.id ? -1 : 1)).slice(0, q.limit ?? Infinity);
  }

  _make(n, { source, from, now }) {
    return { id: 'b' + this._next++, subject: n.subject, relation: n.relation, object: n.object, negated: n.negated, confidence: 0, source, from,
      locked: false, isLie: false, tags: n.tags, firstAt: now, updatedAt: now, evidence: 1, episodes: [], rule: null };
  }
  // Over the cap, the least certain ordinary beliefs go first. Locked facts and lies are never dropped for space.
  _enforceCap(keepId) {
    while (this._list.length > this.cap) {
      const pool = this._list.filter(b => !b.locked && !b.isLie && b.id !== keepId); if (!pool.length) break;
      pool.sort((a, b) => a.confidence - b.confidence || a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : 1)); this.remove(pool[0].id);
    }
  }
  // Saved compactly: a field at its default is left out (confidence keeps full precision). restore() fills the defaults back in
  // and checks every record, so a damaged or hand-edited save fails loudly instead of teaching the NPC nonsense.
  serialize() { return { version: BELIEF_VERSION, ...(this.cap !== BELIEF_LIMITS.cap ? { cap: this.cap } : {}), next: this._next, beliefs: this._list.map(compactBelief) }; }
  static restore(data) {
    if (data != null && (typeof data !== 'object' || Array.isArray(data))) throw new Error('beliefs: expected a saved belief store');
    const s = new BeliefStore({ cap: data?.cap ?? BELIEF_LIMITS.cap }); if (!data) return s;
    if (data.version != null && data.version > BELIEF_VERSION) throw new Error(`beliefs: saved with belief format ${data.version}, newer than this PULSE (${BELIEF_VERSION})`);
    if (data.beliefs != null && !Array.isArray(data.beliefs)) throw new Error('beliefs: beliefs must be a list');
    s._list = (data.beliefs ?? []).map((r, i) => expandBelief(r, i));
    const ids = new Set(); for (const b of s._list) { if (ids.has(b.id)) throw new Error(`beliefs: id ${b.id} appears twice`); ids.add(b.id); }
    const top = Math.max(0, ...s._list.map(b => Number(b.id.slice(1)) || 0));
    s._next = Math.max(Number.isInteger(data.next) ? data.next : 1, top + 1); return s;
  }
}

// Origin keys, newest last, at most BELIEF_LIMITS.origins of them.
function addKeys(list, keys) { const out = (list ?? []).filter(k => !keys.includes(k)); out.push(...keys); return out.slice(-BELIEF_LIMITS.origins); }

// Defaults a compact record leaves out (see serialize()).
const BELIEF_DEFAULTS = { object: null, negated: false, from: null, locked: false, isLie: false, tags: [], evidence: 1, episodes: [], rule: null, origins: [], against: [] };
function compactBelief(b) {
  const o = {};
  for (const [k, v] of Object.entries(b)) {
    if (k in BELIEF_DEFAULTS && (Array.isArray(v) ? !v.length : v === BELIEF_DEFAULTS[k])) continue;
    if (k === 'updatedAt' && v === b.firstAt) continue;
    if (k === 'exposed' && !v) continue;
    o[k] = Array.isArray(v) ? [...v] : v;
  }
  return o;
}
function expandBelief(r, i) {
  const at = `beliefs[${i}]`;
  if (!isObj(r) || typeof r.id !== 'string' || !/^b\d+$/.test(r.id)) throw new Error(`${at}: a saved belief needs an id like b12`);
  let n; try { n = normTriple(r); } catch (e) { throw new Error(`${at}: ${e.message}`); }
  if (!(typeof r.confidence === 'number' && r.confidence >= 0 && r.confidence <= 1)) throw new Error(`${at}: confidence must be 0-1`);
  if (r.source != null && SOURCES[r.source] == null) throw new Error(`${at}: unknown source "${r.source}"`);
  if (r.locked && r.isLie) throw new Error(`${at}: a belief cannot be both locked and a lie`);
  const b = { id: r.id, subject: n.subject, relation: n.relation, object: n.object, negated: n.negated, confidence: r.confidence, source: r.source ?? 'backstory',
    from: r.from ?? null, locked: !!r.locked, isLie: !!r.isLie, tags: n.tags, firstAt: r.firstAt ?? 0, updatedAt: r.updatedAt ?? r.firstAt ?? 0,
    evidence: Number.isInteger(r.evidence) ? r.evidence : 1, episodes: Array.isArray(r.episodes) ? r.episodes.map(String) : [], rule: r.rule ?? null };
  for (const k of ['origins', 'against']) if (r[k] != null) { if (!Array.isArray(r[k]) || r[k].some(x => typeof x !== 'string')) throw new Error(`${at}: ${k} must be a list of strings`); if (r[k].length) b[k] = [...r[k]]; }
  if (r.secret) b.secret = true;
  if (r.isLie && r.exposed) { b.exposed = true; if (r.exposedAt != null) b.exposedAt = r.exposedAt; }
  return b;
}

// A plain, rounded copy for callers.
export const viewBelief = (b) => b && ({ id: b.id, subject: b.subject, relation: b.relation, object: b.object, negated: b.negated, confidence: r3(b.confidence),
  source: b.source, from: b.from, locked: b.locked, isLie: b.isLie, secret: !!b.secret, ...(b.isLie ? { exposed: !!b.exposed } : {}), tags: [...b.tags], firstAt: b.firstAt,
  updatedAt: b.updatedAt, evidence: b.evidence, episodes: [...b.episodes], origins: [...(b.origins ?? [])], rule: b.rule });

// ---------- imply rules ----------
const read = (tpl, vals) => { if (tpl == null) return null; for (const part of String(tpl).split('|')) { if (!part.startsWith('$')) return part; const v = vals[part.slice(1)]; if (v != null && v !== '') return v; } return null; };
const tagsOk = (when, tags) => (!when.tags || list(when.tags).every(t => tags.includes(t))) && (!when.anyTags || list(when.anyTags).some(t => tags.includes(t)));

// The triples an event's facts give, by the event rules. facts: { actor, act, target?, object?, place?, tags? }
export function eventTriples(facts, rules) {
  const tags = list(facts.tags), out = [];
  for (const r of rules) {
    if (r.on !== 'event') continue;
    const w = r.when;
    if (w.act && !list(w.act).includes(facts.act)) continue;
    if (!tagsOk(w, tags) || (w.has && list(w.has).some(f => facts[f] == null))) continue;
    const subject = read(r.then.subject, facts), relation = read(r.then.relation, facts);
    if (!subject || !relation) continue;
    const t = { subject, relation, object: read(r.then.object, facts), negated: !!r.then.negated, tags: r.keepTags ? tags : [] };
    if (!out.some(o => sameFact(o, normTriple(t)) && o.negated === t.negated)) out.push({ ...normTriple(t), rule: r.id, source: r.source });
  }
  return out;
}
// The triples a belief implies, by the belief rules.
export function impliedBy(belief, rules) {
  const out = [];
  for (const r of rules) {
    if ((r.on ?? 'belief') !== 'belief') continue;
    const w = r.when;
    if ((w.relation && !list(w.relation).includes(belief.relation)) || (w.subject && !list(w.subject).includes(belief.subject)) || (w.object && !list(w.object).includes(belief.object))) continue;
    if ((w.negated ?? false) !== belief.negated || !tagsOk(w, belief.tags)) continue;
    const subject = read(r.then.subject, belief), relation = read(r.then.relation, belief);
    if (!subject || !relation) continue;
    const t = normTriple({ subject, relation, object: read(r.then.object, belief), negated: !!r.then.negated, tags: r.keepTags ? belief.tags : [] });
    if (sameFact(t, belief) && t.negated === belief.negated) continue;   // a rule never re-proves its own premise
    out.push({ ...t, rule: r.id, source: r.source });
  }
  return out;
}

// Learn a triple and everything it implies. opts: as evidence() plus { implies (rule list) }.
// -> { changes: [{ belief view, change, rule, before }], contradictions: [...] }
export function learn(store, triple, opts, depth = 0, acc = { changes: [], contradictions: [] }) {
  const before = store.find(triple)?.confidence ?? null;
  const r = store.evidence(triple, opts);
  acc.contradictions.push(...r.contradictions);
  acc.changes.push({ ...(r.belief ? viewBelief(r.belief) : normTriple(triple)), change: r.change, before: before == null ? null : r3(before), rule: opts.rule ?? null });
  if (r.belief && (r.change === 'new' || r.change === 'stronger' || r.change === 'unchanged') && depth < BELIEF_LIMITS.implyDepth) {
    for (const t of impliedBy(r.belief, opts.implies ?? [])) {
      const same = t.source === 'same';
      learn(store, t, { ...opts, rule: t.rule, source: same ? opts.source : 'inferred', weight: same ? opts.weight : SOURCES.inferred, strength: same ? opts.strength ?? 1 : r.belief.confidence,
        claim: same ? opts.claim : false }, depth + 1, acc);   // worked out from the premise, so it rests on the premise's origins
    }
  }
  return acc;
}
