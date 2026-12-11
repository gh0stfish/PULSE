// PULSE content: everything setting-specific (activities, dialogue lines, conversation threads, traits, presets, custom emotional
// stimuli...) gathered into ONE per-instance object, so a game can add, replace or remove content without editing PULSE's files.
//
//   createContent(packs?, { includeExtras = true })   -> a content object (the core library plus the packs, applied in order)
//   definePack(spec)                                    -> validates a pack and returns it (use it in your own pack files)
//   BASE_CONTENT                                        -> the core, setting-neutral content (no packs)
//
// A pack is plain data. Every field is optional:
//   {
//     id: 'my-game',                                    required, for error messages
//     activities:     { id: { tags: [...], risk: 0-100, social: 0-100, phrase: 'go fishing' } },
//     removeActivities: ['rooftop'],                    also removes conversation options that propose them
//     threads:        { id: thread } | [thread, ...]      conversation threads (format: pulse-conversations.mjs)
//     removeThreads:  ['gossip'],
//     threadPatches:  { id: { chain?: { good?: [...], neutral?: [...], bad?: [...] }, initiate?: {...}, affinity?: {...} } },
//     sharedNodes:    { _id: node }                      extra shared nodes (ids start with "_")
//     lines:          { intent: { outcome: { tone: [lines] } } }   replaces those cells of the reply library (use `_general` for busy/annoyed)
//     playerOptions:  { intent: { label, wordings } },
//     timePhrases:    { slotKey: ['phrase'] },  defaults: { activity, altActivity, time },  emoji: { tone: [...] },
//     traits:         { id: traitDefinition }            (format: TRAITS in pulse-data.mjs)
//     presets:        [ { id, name, sliders, traits } ]  (format: PRESETS in pulse-data.mjs; same id replaces)
//     stimuli:        { name: { emotion: delta } }       custom emotional events, usable with updateEmotion/recordEvent
//     remarks:        { memoryKind: { tone: 'line' } }   how NPCs mention memories ({item} {text} {activity} placeholders)
//
//     -- reactions (pulse-reactions.mjs): what the player can DO in your game, and how NPCs respond --
//     actions:        { id: { label?: 'stealing bread', tags: ['crime'], morality: -100..100, severity: 0-100 } }
//     tagAttitudes:   { tag: { sliders: { slider: points }, traits: { trait: points } } }   how personality feels about a tag
//     reactionLines:          { reaction: { tone: [lines] } }                 replaces generic cells
//     reactionLinesByTag:     { tag: { reaction: { tone: [lines] } } }        used first for actions with that tag
//     reactionLinesByAction:  { actionId: { reaction: { tone: [lines] } } }   used first of all
//     reactionFollowUps:      { reaction: threadId }                          a conversation to offer after that reaction
//   }

import { ACTIVITIES, PRESETS, TRAITS, TONES, INTENTS, SLIDER_IDS } from './pulse-data.mjs';
import LIBRARY from './pulse-library.mjs';
import { THREADS, SHARED_NODES } from './pulse-conversations.mjs';
import { EXTRA_THREADS, INITIATE_AUGMENTS } from './pulse-conversations-extra.mjs';
import { STIMULI, EMOTIONS } from './pulse-emotions.mjs';
import { REACTIONS, REACTION_LINES, TAG_ATTITUDES } from './pulse-reactions-library.mjs';

// How an NPC might refer to something it remembers. Keys are memory kinds; variants follow engine tones.
export const REMARKS = {
  gift:              { neutral: "Thanks again for the {item}, by the way.", shy: "Um, thanks again for the {item}.", blunt: "Still appreciate the {item}." },
  favour:            { neutral: "I haven't forgotten that favour you did for me.", shy: "Um, I still remember that favour. Thank you.", blunt: "I owe you for that favour. I remember." },
  promise_broken:    { neutral: "I haven't forgotten about \"{text}\".", blunt: "You still owe me on \"{text}\".", shy: "Um... about \"{text}\"... it still bothers me a little." },
  promise_kept:      { neutral: "You've always kept your word with me. I've noticed.", blunt: "You keep your word. I respect that." },
  shared_experience: { neutral: "I still think about when we did {activity}.", playful: "Still thinking about {activity}. Best time!", blunt: "Good time, {activity}. I remember it." },
  conflict:          { neutral: "Things have felt a little off since our argument.", blunt: "We never really sorted that argument out.", shy: "Um, I'm still thinking about our argument." },
  reconciliation:    { neutral: "I'm glad we sorted things out.", blunt: "Glad we're good." },
};

const PACK_KEYS = new Set(['id', 'name', 'description', 'activities', 'removeActivities', 'threads', 'removeThreads', 'threadPatches', 'sharedNodes', 'lines',
  'playerOptions', 'timePhrases', 'defaults', 'emoji', 'traits', 'presets', 'stimuli', 'remarks',
  'actions', 'tagAttitudes', 'reactionLines', 'reactionLinesByTag', 'reactionLinesByAction', 'reactionFollowUps']);
const clone = (o) => JSON.parse(JSON.stringify(o));
const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);

export function definePack(spec) {
  const err = (m) => { throw new Error(`PULSE pack ${spec?.id ?? '(no id)'}: ${m}`); };
  if (!isObj(spec)) throw new Error('PULSE pack: expected an object');
  if (typeof spec.id !== 'string' || !spec.id) err('`id` (string) is required');
  for (const k of Object.keys(spec)) if (!PACK_KEYS.has(k)) err(`unknown field "${k}"`);
  for (const [id, a] of Object.entries(spec.activities ?? {})) {
    if (!isObj(a)) err(`activity ${id} must be an object`);
    if (typeof a.phrase !== 'string') err(`activity ${id} needs a \`phrase\` (e.g. "go fishing")`);
    if (!Array.isArray(a.tags)) err(`activity ${id} needs \`tags\` (array)`);
    for (const k of ['risk', 'social']) if (typeof a[k] !== 'number' || a[k] < 0 || a[k] > 100) err(`activity ${id}.${k} must be 0-100`);
  }
  for (const [name, table] of Object.entries(spec.stimuli ?? {})) {
    if (!isObj(table)) err(`stimulus ${name} must be { emotion: delta }`);
    for (const [e, d] of Object.entries(table)) { if (!EMOTIONS.includes(e)) err(`stimulus ${name}: unknown emotion "${e}" (known: ${EMOTIONS.join(', ')})`); if (typeof d !== 'number') err(`stimulus ${name}.${e} must be a number`); }
  }
  for (const [intent, outs] of Object.entries(spec.lines ?? {})) {
    if (intent !== '_general' && !INTENTS[intent]) err(`lines: unknown intent "${intent}"`);
    for (const [o, tones] of Object.entries(outs)) for (const [t, arr] of Object.entries(tones)) {
      if (!TONES.includes(t)) err(`lines.${intent}.${o}: unknown tone "${t}"`);
      if (!Array.isArray(arr) || !arr.every(l => typeof l === 'string')) err(`lines.${intent}.${o}.${t} must be an array of strings`);
    }
  }
  for (const [id, a] of Object.entries(spec.actions ?? {})) {
    if (!isObj(a)) err(`action ${id} must be an object`);
    if (a.tags && !Array.isArray(a.tags)) err(`action ${id}.tags must be an array`);
    if (a.morality != null && (typeof a.morality !== 'number' || a.morality < -100 || a.morality > 100)) err(`action ${id}.morality must be -100..100`);
    if (a.severity != null && (typeof a.severity !== 'number' || a.severity < 0 || a.severity > 100)) err(`action ${id}.severity must be 0-100`);
  }
  for (const [tag, d] of Object.entries(spec.tagAttitudes ?? {})) for (const k of Object.keys(d.sliders ?? {})) if (!SLIDER_IDS.includes(k)) err(`tagAttitudes.${tag}: unknown slider ${k}`);
  const checkReactionCells = (obj, path) => { for (const [r, tones] of Object.entries(obj ?? {})) {
    if (!REACTIONS.includes(r)) err(`${path}: unknown reaction "${r}" (known: ${REACTIONS.join(', ')})`);
    for (const [t, arr] of Object.entries(tones)) { if (!TONES.includes(t)) err(`${path}.${r}: unknown tone "${t}"`); if (!Array.isArray(arr) || !arr.every(l => typeof l === 'string')) err(`${path}.${r}.${t} must be an array of strings`); } } };
  checkReactionCells(spec.reactionLines, 'reactionLines');
  for (const [k, v] of Object.entries(spec.reactionLinesByTag ?? {})) checkReactionCells(v, `reactionLinesByTag.${k}`);
  for (const [k, v] of Object.entries(spec.reactionLinesByAction ?? {})) checkReactionCells(v, `reactionLinesByAction.${k}`);
  for (const r of Object.keys(spec.reactionFollowUps ?? {})) if (!REACTIONS.includes(r)) err(`reactionFollowUps: unknown reaction "${r}"`);
  for (const p of spec.presets ?? []) { if (!p.id || !isObj(p.sliders)) err('each preset needs `id` and `sliders`'); for (const k of Object.keys(p.sliders)) if (!SLIDER_IDS.includes(k)) err(`preset ${p.id}: unknown slider ${k}`); }
  const threads = Array.isArray(spec.threads) ? spec.threads : Object.values(spec.threads ?? {});
  for (const t of threads) if (!t?.id || !isObj(t.nodes) || !isObj(t.entry)) err('each thread needs `id`, `entry` and `nodes`');
  return spec;
}

export function createContent(packs = [], { includeExtras = true } = {}) {
  const c = {
    packs: [],
    activities: clone(ACTIVITIES),
    activityPhrases: { ...LIBRARY.activityPhrases },
    timePhrases: clone(LIBRARY.timePhrases),
    defaults: { ...LIBRARY.defaults },
    emoji: clone(LIBRARY.emoji),
    playerOptions: clone(LIBRARY.playerOptions),
    responses: clone(LIBRARY.responses),
    traits: clone(TRAITS),
    presets: clone(PRESETS),
    stimuli: {},                                   // custom stimuli only; built-ins live in pulse-emotions STIMULI
    remarks: clone(REMARKS),
    sharedNodes: { ...SHARED_NODES },
    threads: {},
    actions: {},
    tagAttitudes: clone(TAG_ATTITUDES),
    reactionLines: clone(REACTION_LINES),
    reactionLinesByTag: {},
    reactionLinesByAction: {},
    reactionFollowUps: {},
  };
  const all = { ...THREADS, ...(includeExtras ? EXTRA_THREADS : {}) };
  for (const [id, t] of Object.entries(all)) c.threads[id] = includeExtras && INITIATE_AUGMENTS[id] ? { ...t, initiate: { ...(t.initiate ?? {}), ...INITIATE_AUGMENTS[id] } } : t;
  for (const p of packs) applyPack(c, definePack(p));
  return c;
}

function applyPack(c, p) {
  c.packs.push(p.id);
  for (const [id, a] of Object.entries(p.activities ?? {})) { c.activities[id] = { tags: [...a.tags], risk: a.risk, social: a.social }; c.activityPhrases[id] = a.phrase; }
  for (const id of p.removeActivities ?? []) { delete c.activities[id]; delete c.activityPhrases[id]; }
  const threads = Array.isArray(p.threads) ? p.threads : Object.values(p.threads ?? {});
  for (const t of threads) c.threads[t.id] = t;
  for (const id of p.removeThreads ?? []) delete c.threads[id];
  for (const [id, patch] of Object.entries(p.threadPatches ?? {})) {
    const t = c.threads[id]; if (!t) throw new Error(`PULSE pack ${p.id}: threadPatches.${id}: no such thread`);
    const next = { ...t };
    if (patch.initiate) next.initiate = { ...(t.initiate ?? {}), ...patch.initiate };
    if (patch.affinity) next.affinity = { ...(t.affinity ?? {}), ...patch.affinity };
    if (patch.chain) { next.chain = { ...(t.chain ?? {}) }; for (const [r, ids] of Object.entries(patch.chain)) next.chain[r] = [...new Set([...(next.chain[r] ?? []), ...ids])]; }
    c.threads[id] = next;
  }
  Object.assign(c.sharedNodes, p.sharedNodes ?? {});
  if (p.removeActivities?.length) dropOptionsFor(c, new Set(p.removeActivities));
  for (const [intent, outs] of Object.entries(p.lines ?? {})) for (const [o, tones] of Object.entries(outs)) {
    c.responses[intent] ??= {}; c.responses[intent][o] ??= {};
    for (const [t, arr] of Object.entries(tones)) c.responses[intent][o][t] = [...arr];
  }
  Object.assign(c.playerOptions, clone(p.playerOptions ?? {}));
  Object.assign(c.timePhrases, clone(p.timePhrases ?? {}));
  Object.assign(c.defaults, p.defaults ?? {});
  Object.assign(c.emoji, clone(p.emoji ?? {}));
  Object.assign(c.traits, clone(p.traits ?? {}));
  for (const pr of p.presets ?? []) { const i = c.presets.findIndex(x => x.id === pr.id); const full = { name: pr.id, traits: [], ...clone(pr) }; if (i >= 0) c.presets[i] = full; else c.presets.push(full); }
  Object.assign(c.stimuli, clone(p.stimuli ?? {}));
  for (const [k, v] of Object.entries(p.remarks ?? {})) c.remarks[k] = { ...(c.remarks[k] ?? {}), ...v };
  for (const [id, a] of Object.entries(p.actions ?? {})) c.actions[id] = { ...clone(a), tags: [...(a.tags ?? [])] };
  Object.assign(c.tagAttitudes, clone(p.tagAttitudes ?? {}));
  const mergeCells = (target, src) => { for (const [r, tones] of Object.entries(src ?? {})) { target[r] = { ...(target[r] ?? {}) }; for (const [t, arr] of Object.entries(tones)) target[r][t] = [...arr]; } };
  mergeCells(c.reactionLines, p.reactionLines);
  for (const [k, v] of Object.entries(p.reactionLinesByTag ?? {})) { c.reactionLinesByTag[k] ??= {}; mergeCells(c.reactionLinesByTag[k], v); }
  for (const [k, v] of Object.entries(p.reactionLinesByAction ?? {})) { c.reactionLinesByAction[k] ??= {}; mergeCells(c.reactionLinesByAction[k], v); }
  Object.assign(c.reactionFollowUps, p.reactionFollowUps ?? {});
}

// Removing an activity also removes the conversation options that propose it (copy-on-write, originals untouched).
function dropOptionsFor(c, gone) {
  const fixNodes = (nodes) => {
    let changed = false; const out = {};
    for (const [id, n] of Object.entries(nodes)) {
      if (n.options?.some(o => gone.has(o.activity))) { out[id] = { ...n, options: n.options.filter(o => !gone.has(o.activity)) }; changed = true; } else out[id] = n;
    }
    return changed ? out : nodes;
  };
  c.sharedNodes = fixNodes(c.sharedNodes);
  for (const [id, t] of Object.entries(c.threads)) { const nodes = fixNodes(t.nodes); if (nodes !== t.nodes) c.threads[id] = { ...t, nodes }; }
}

// Resolves a stimulus name against built-ins and the content's custom stimuli. Returns { type, magnitude, effects? } or throws.
export function resolveStimulus(content, stimulus) {
  if (stimulus.effects || STIMULI[stimulus.type]) return stimulus;
  const table = content?.stimuli?.[stimulus.type];
  if (!table) throw new Error(`Unknown emotional stimulus ${stimulus.type}. Built-in: ${Object.keys(STIMULI).join(', ')}. Add custom ones with a content pack (stimuli) or pass { effects: { emotion: delta } }.`);
  return { ...stimulus, effects: table };
}

// A short summary of what a content object holds (ids only), for debugging and tooling.
export function describeContent(c) {
  return { packs: [...c.packs], activities: Object.keys(c.activities), threads: Object.keys(c.threads), presets: c.presets.map(p => p.id), traits: Object.keys(c.traits),
    customStimuli: Object.keys(c.stimuli), intents: Object.keys(INTENTS), actions: Object.keys(c.actions), actionTags: Object.keys(c.tagAttitudes) };
}

export const BASE_CONTENT = createContent([]);
