// PULSE 3.0 world card: what kind of game this is, the game's own words, and what NPCs may and may not do.
//
//   const world = defineWorld({
//     genre: 'mystery', setting: 'small town', era: 'modern', tone: 'cosy',
//     words: { places: ['park', 'diner'], vehicles: ['car', 'bike'], money: ['dollars'] },
//     rules: { canStartConversations: false, actions: ['tell', 'report', 'avoid', 'ignore'], forbidWords: ['damn'] },
//   });
//   checkAction(world, 'seek', { target: 'player' })   // -> { ok: false, action: 'seek', rule: 'canStartConversations', reason: '...' }
//   checkLine(world, 'Damn, nice car.')                // -> { ok: false, rule: 'forbidWords', match: 'damn', reason: '...' }
//
// The game sends the card once per game. Rules are a hard mask: they are checked before anything is scored and again before anything
// goes out, so no amount of learning can make an NPC break them. Everything here is plain, JSON-safe data, so a world card travels
// through the JSON bridge and the save unchanged.

// What PULSE 3.0 can ask the game to have an NPC do. `startsConversation` actions need the NPC to go up to the target and talk, so the
// `canStartConversations: false` rule masks them when the target is the player. The first ten are 2.1's reaction behaviours.
import { RELATIONS, validateRelations, validateImplies, mergeImplies } from './pulse-beliefs.mjs';

export const NPC_ACTIONS = Object.freeze({
  praise:        { startsConversation: false, label: 'praise the act' },
  laugh:         { startsConversation: false, label: 'laugh it off' },
  ignore:        { startsConversation: false, label: 'do nothing' },
  judge:         { startsConversation: false, label: 'disapprove quietly' },
  report:        { startsConversation: false, label: 'report it to someone in charge' },
  confront:      { startsConversation: true,  label: 'confront the target' },
  avoid:         { startsConversation: false, label: 'keep away from the target' },
  flee:          { startsConversation: false, label: 'run away' },
  celebrate:     { startsConversation: false, label: 'celebrate' },
  thank:         { startsConversation: true,  label: 'go and thank the target' },
  tell:          { startsConversation: false, label: 'pass a fact on to someone' },
  seek:          { startsConversation: true,  label: 'seek the target out' },
  warn:          { startsConversation: true,  label: 'warn the target' },
  retaliate:     { startsConversation: false, label: 'get back at the target' },
  ask_for_money: { startsConversation: true,  label: 'ask the target for money' },
});

// Conversational moves the 3.0 dialogue grammar will use. A world can allow or forbid them now; packs may add more.
export const MOVES = Object.freeze(['greet', 'farewell', 'answer', 'ask', 'clarify', 'remark', 'remark_possession', 'accuse', 'deny_accusation',
  'deflect', 'confess', 'panic', 'confront', 'warn', 'thank', 'apologise', 'gossip', 'refuse', 'agree']);

export const WORLD_VERSION = 1;
const CARD_FIELDS = new Set(['id', 'genre', 'setting', 'era', 'tone', 'description', 'words', 'rules', 'actionDefs', 'moves', 'relations', 'implies']);
const RULE_FIELDS = new Set(['canStartConversations', 'canRemark', 'canLie', 'actions', 'forbidActions', 'moves', 'forbidMoves',
  'forbidWords', 'forbidLineTags', 'forbidFacts', 'maxLineLength', 'fallbackLine']);
const ID = /^[a-z][a-z0-9_]*$/;

const fail = (msg) => { throw new Error(`world card: ${msg}`); };
const isObj = (o) => o != null && typeof o === 'object' && !Array.isArray(o);
const strList = (v, what) => {
  if (v == null) return [];
  const list = typeof v === 'string' ? [v] : v;
  if (!Array.isArray(list) || list.some(x => typeof x !== 'string' || !x.trim())) fail(`${what} must be a string or a list of non-empty strings`);
  return [...new Set(list.map(x => x.trim()))];
};
const idList = (v, what, known) => {
  const list = strList(v, what);
  for (const x of list) if (!known.has(x)) fail(`${what}: unknown ${what.includes('ove') ? 'move' : 'action'} "${x}" (known: ${[...known].join(', ')})`);
  return list;
};
const bool = (v, what, dflt) => { if (v == null) return dflt; if (typeof v !== 'boolean') fail(`rules.${what} must be true or false`); return v; };
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };

// Validate and normalise a world card. Returns a frozen world: { version, card, actions, moves, rules, words }.
// `card` is the normalised card itself (what the save stores; defineWorld(world.card) rebuilds the same world).
export function defineWorld(card = {}) {
  if (isWorld(card)) return card;
  if (!isObj(card)) fail('must be an object');
  for (const k of Object.keys(card)) if (!CARD_FIELDS.has(k)) fail(`unknown field "${k}" (known: ${[...CARD_FIELDS].join(', ')})`);
  const out = { id: card.id == null ? null : String(card.id) };
  out.genre = strList(card.genre, 'genre');
  for (const k of ['setting', 'era', 'tone', 'description']) {
    if (card[k] != null && typeof card[k] !== 'string') fail(`${k} must be a string`);
    out[k] = card[k] ?? null;
  }

  // Word lists: any slot name -> list of words. These fill grammar slots later ([VEHICLE] is a car in one game, a horse in another).
  const words = {};
  if (card.words != null) {
    if (!isObj(card.words)) fail('words must be an object { slot: [words] }');
    for (const [k, v] of Object.entries(card.words)) {
      const slot = k.trim().toLowerCase(); if (!ID.test(slot)) fail(`words: slot name "${k}" must be letters, digits and _`);
      words[slot] = strList(v, `words.${k}`);
    }
  }
  out.words = words;

  // The game's own NPC actions, on top of the built-in ones.
  const actionDefs = {};
  if (card.actionDefs != null) {
    if (!isObj(card.actionDefs)) fail('actionDefs must be an object { actionId: { startsConversation?, label? } }');
    for (const [id, d] of Object.entries(card.actionDefs)) {
      if (!ID.test(id)) fail(`actionDefs: action id "${id}" must be lower-case letters, digits and _`);
      if (!isObj(d)) fail(`actionDefs.${id} must be an object`);
      for (const k of Object.keys(d)) if (!['startsConversation', 'label'].includes(k)) fail(`actionDefs.${id}: unknown field "${k}"`);
      if (d.startsConversation != null && typeof d.startsConversation !== 'boolean') fail(`actionDefs.${id}.startsConversation must be true or false`);
      if (d.label != null && typeof d.label !== 'string') fail(`actionDefs.${id}.label must be a string`);
      actionDefs[id] = { startsConversation: d.startsConversation ?? NPC_ACTIONS[id]?.startsConversation ?? false, label: d.label ?? NPC_ACTIONS[id]?.label ?? id.replace(/_/g, ' ') };
    }
  }
  out.actionDefs = actionDefs;
  const extraMoves = strList(card.moves, 'moves');
  for (const m of extraMoves) if (!ID.test(m)) fail(`moves: move id "${m}" must be lower-case letters, digits and _`);
  out.moves = extraMoves;
  // Belief vocabulary (step 2): exclusive relations, and imply rules on top of the built-in ones.
  const wrap = (fn) => { try { return fn(); } catch (e) { fail(e.message); } };
  out.relations = wrap(() => validateRelations(card.relations));
  out.implies = wrap(() => validateImplies(card.implies));
  const actions = { ...NPC_ACTIONS, ...actionDefs };
  const knownActions = new Set(Object.keys(actions)), knownMoves = new Set([...MOVES, ...extraMoves]);

  // Rules. Anything not stated is allowed, except lying about locked facts (off unless the game turns it on).
  const r = card.rules ?? {};
  if (!isObj(r)) fail('rules must be an object');
  for (const k of Object.keys(r)) if (!RULE_FIELDS.has(k)) fail(`rules: unknown rule "${k}" (known: ${[...RULE_FIELDS].join(', ')})`);
  const rules = {};
  rules.canStartConversations = bool(r.canStartConversations, 'canStartConversations', true);
  rules.canRemark = bool(r.canRemark, 'canRemark', rules.canStartConversations);
  rules.canLie = bool(r.canLie, 'canLie', false);
  rules.actions = r.actions == null ? null : idList(r.actions, 'rules.actions', knownActions);
  rules.forbidActions = idList(r.forbidActions, 'rules.forbidActions', knownActions);
  rules.moves = r.moves == null ? null : idList(r.moves, 'rules.moves', knownMoves);
  rules.forbidMoves = idList(r.forbidMoves, 'rules.forbidMoves', knownMoves);
  rules.forbidWords = strList(r.forbidWords, 'rules.forbidWords').map(w => w.toLowerCase());
  rules.forbidLineTags = strList(r.forbidLineTags, 'rules.forbidLineTags');
  // Slot facts no line may state: patterns { subject?, relation?, object? } (every given field must match).
  if (r.forbidFacts != null && !Array.isArray(r.forbidFacts)) fail('rules.forbidFacts must be a list of { subject?, relation?, object? }');
  rules.forbidFacts = (r.forbidFacts ?? []).map((f, i) => {
    if (!isObj(f) || !Object.keys(f).length || Object.keys(f).some(k => !['subject', 'relation', 'object'].includes(k)) || Object.values(f).some(v => typeof v !== 'string' || !v.trim()))
      fail(`rules.forbidFacts[${i}] must be { subject?, relation?, object? } with at least one non-empty string`);
    return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim()]));
  });
  if (r.maxLineLength != null && !(Number.isInteger(r.maxLineLength) && r.maxLineLength > 0)) fail('rules.maxLineLength must be a positive whole number');
  rules.maxLineLength = r.maxLineLength ?? null;
  if (r.fallbackLine != null && typeof r.fallbackLine !== 'string') fail('rules.fallbackLine must be a string');
  rules.fallbackLine = r.fallbackLine ?? '...';
  out.rules = rules;
  if (defaultWorld && JSON.stringify(out) === JSON.stringify(defaultWorld.card)) return defaultWorld;   // a card that sets nothing is the default world

  const world = { version: WORLD_VERSION, card: out, actions, moves: [...knownMoves], rules, words,
    relations: { ...RELATIONS, ...out.relations }, implies: mergeImplies(out.implies),
    _forbid: rules.forbidWords.map(w => [w, new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu')]) };
  Object.defineProperty(world, '_forbid', { enumerable: false });
  return deepFreeze(world);
}
export const isWorld = (w) => isObj(w) && w.version === WORLD_VERSION && isObj(w.card) && isObj(w.rules) && Array.isArray(w._forbid);
let defaultWorld = null;
export const DEFAULT_WORLD = (defaultWorld = defineWorld({}));   // the empty card: everything allowed, exactly PULSE 2.1

// Can an NPC do this action? action: an id, or { type | id, target? }. ctx: { target? } ('player' or an NPC id).
// -> { ok, action, target, rule?, reason? }   `rule` names the rule that blocked it.
export function checkAction(world, action, ctx = {}) {
  const w = defineWorld(world), id = typeof action === 'string' ? action : action?.type ?? action?.id;
  const target = (action && typeof action === 'object' ? action.target : null) ?? ctx.target ?? null;
  const res = (ok, rule, reason) => (ok ? { ok, action: id, target } : { ok, action: id, target, rule, reason });
  if (typeof id !== 'string') return res(false, 'unknownAction', 'no action id given');
  const def = w.actions[id];
  if (!def) return res(false, 'unknownAction', `"${id}" is not an action this world knows`);
  if (w.rules.actions && !w.rules.actions.includes(id)) return res(false, 'actions', `the rules only allow: ${w.rules.actions.join(', ')}`);
  if (w.rules.forbidActions.includes(id)) return res(false, 'forbidActions', `the rules forbid "${id}"`);
  if (def.startsConversation && target === 'player' && !w.rules.canStartConversations) return res(false, 'canStartConversations', `NPCs may not start conversations with the player, and "${id}" would`);
  return res(true);
}

// When the rules block an action, the nearest milder one the NPC can do instead (never an escalation). The chain ends in 'ignore'.
export const ACTION_FALLBACKS = Object.freeze({
  confront: ['judge', 'avoid'], thank: ['praise'], seek: [], warn: ['tell'], ask_for_money: [], retaliate: ['avoid', 'judge'],
  report: ['tell', 'judge'], flee: ['avoid'], praise: [], laugh: [], celebrate: ['laugh', 'praise'], judge: [], tell: [], avoid: [],
});
// -> the action itself if allowed, else the first allowed fallback, else null (the NPC does nothing the game must carry out).
export function fallbackAction(world, action, ctx = {}) {
  const w = defineWorld(world);
  for (const a of [action, ...(ACTION_FALLBACKS[action] ?? []), 'ignore']) if (checkAction(w, a, ctx).ok) return a;
  return null;
}

// Split candidate actions into those the rules allow and those they block (order kept). candidates default to every known action.
export function maskActions(world, candidates, ctx = {}) {
  const w = defineWorld(world), allowed = [], blocked = [];
  for (const a of candidates ?? Object.keys(w.actions)) { const c = checkAction(w, a, ctx); if (c.ok) allowed.push(c.action); else blocked.push({ action: c.action, rule: c.rule, reason: c.reason }); }
  return { allowed, blocked };
}

export function checkMove(world, move) {
  const w = defineWorld(world);
  if (!w.moves.includes(move)) return { ok: false, move, rule: 'unknownMove', reason: `"${move}" is not a move this world knows` };
  if (w.rules.moves && !w.rules.moves.includes(move)) return { ok: false, move, rule: 'moves', reason: `the rules only allow moves: ${w.rules.moves.join(', ')}` };
  if (w.rules.forbidMoves.includes(move)) return { ok: false, move, rule: 'forbidMoves', reason: `the rules forbid the move "${move}"` };
  return { ok: true, move };
}

// May this line go out? line: a string, or { text, tags?, move?, facts? } (grammar lines carry tags, a move, and the facts their slots state).
// -> { ok, rule?, reason?, match? }. Words match whole words and phrases, ignoring case ("ass" does not match "class").
export function checkLine(world, line) {
  const w = defineWorld(world), L = typeof line === 'string' ? { text: line } : (line ?? {});
  const text = typeof L.text === 'string' ? L.text : '';
  if (L.move != null) { const m = checkMove(w, L.move); if (!m.ok) return m; }
  for (const f of L.facts ?? []) {
    const hit = w.rules.forbidFacts.find(p => Object.entries(p).every(([k, v]) => f?.[k] === v));
    if (hit) return { ok: false, rule: 'forbidFacts', match: hit, reason: `the line states ${[f.subject, f.relation, f.object].filter(Boolean).join(' ')}, which the rules forbid` };
  }
  for (const [word, re] of w._forbid) if (re.test(text)) return { ok: false, rule: 'forbidWords', match: word, reason: `the line uses the forbidden word "${word}"` };
  const badTag = (L.tags ?? []).find(t => w.rules.forbidLineTags.includes(t));
  if (badTag) return { ok: false, rule: 'forbidLineTags', match: badTag, reason: `the line is tagged "${badTag}", which the rules forbid` };
  if (w.rules.maxLineLength && text.length > w.rules.maxLineLength) return { ok: false, rule: 'maxLineLength', reason: `the line is ${text.length} characters, over the limit of ${w.rules.maxLineLength}` };
  return { ok: true };
}

// The last check before a line leaves PULSE: the line itself if allowed, otherwise the world's fallback line.
// -> { text, blocked: null | { rule, reason, match? } }
// meta: { move?, tags?, facts? } describing the line (what checkLine needs besides the text).
export function gateLine(world, text, meta = {}) {
  if (typeof text !== 'string') return { text, blocked: null };
  const w = defineWorld(world), c = checkLine(w, { ...meta, text });
  return c.ok ? { text, blocked: null } : { text: w.rules.fallbackLine, blocked: { rule: c.rule, reason: c.reason, ...(c.match ? { match: c.match } : {}) } };
}

// Whole thread categories and threads the rules rule out, so a conversation never runs on fallback lines:
// a forbidden 'confront' move closes conflict threads; forbidLineTags 'category:x' / 'thread:y' close those.
export function excludedByRules(world) {
  const w = defineWorld(world), categories = new Set(), threads = new Set();
  if (!checkMove(w, 'confront').ok) categories.add('conflict');
  for (const t of w.rules.forbidLineTags) { if (t.startsWith('category:')) categories.add(t.slice(9)); if (t.startsWith('thread:')) threads.add(t.slice(7)); }
  return { categories: [...categories], threads: [...threads] };
}

// The game's words for a slot ('vehicles', 'places', ...), or [] if the card has none.
export const wordsFor = (world, slot) => [...(defineWorld(world).words[String(slot).toLowerCase()] ?? [])];

// A plain summary (what pulse.getWorld() returns).
export function describeWorld(world) {
  const w = defineWorld(world);
  return JSON.parse(JSON.stringify({ ...w.card, allowedActions: maskActions(w).allowed, allowedActionsTowardPlayer: maskActions(w, null, { target: 'player' }).allowed,
    allowedMoves: w.moves.filter(m => checkMove(w, m).ok) }));
}
