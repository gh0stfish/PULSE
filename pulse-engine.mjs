// PULSE engine: profile generation + response selection. Pure functions, no game dependencies.
// Game integration points: `context.relationship`, `context.availability` (see DEFAULT_CONTEXT) and `context.content`
// (a content object from pulse-content.mjs; defaults to the core library).
import { SLIDER_IDS, COMM_IDS, TONES, TUNING, INTENTS, GENERAL_OUTCOMES, DEFAULT_CONTEXT, BANDS } from './pulse-data.mjs';
import { BASE_CONTENT } from './pulse-content.mjs';

export const PROFILE_VERSION = 1;
const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));

// ---------- seeded randomness (same seed -> same numbers) ----------
function xmur(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return (h ^= h >>> 16) >>> 0; };
}
export function makeRng(seed) {
  let a = xmur(String(seed))();
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r) => (r() + r() + r() + r() - 2) / 0.577;
export function weightedPick(entries, rng) {
  const total = entries.reduce((s, [, w]) => s + Math.max(0, w), 0);
  if (total <= 0) return entries[0][0];
  let x = rng() * total;
  for (const [k, w] of entries) { x -= Math.max(0, w); if (x <= 0) return k; }
  return entries[entries.length - 1][0];
}

// ---------- trait helpers ----------
const traitSum = (profile, field, key, content = BASE_CONTENT) => profile.traits.reduce((s, t) => s + (content.traits[t]?.[field]?.[key] ?? 0), 0);

// ---------- profile generation ----------
function pickTraits(rng, p, preset, content) {
  const T = content.traits, [lo, hi] = TUNING.traitCount;
  const n = lo + Math.floor(rng() * (hi - lo + 1));
  const chosen = [];
  while (chosen.length < n) {
    const cands = Object.keys(T).filter(t => !chosen.includes(t) &&
      !chosen.some(c => T[c].conflicts?.includes(t) || T[t].conflicts?.includes(c)));
    if (!cands.length) break;
    const entries = cands.map(t => {
      let fit = 0;
      for (const [k, l] of Object.entries(T[t].leans || {})) fit += l * ((p[k] - 50) / 50);
      return [t, Math.max(0.05, 1 + fit * 1.8) + (preset.traits?.includes(t) ? 1.2 : 0)];
    });
    chosen.push(weightedPick(entries, rng));
  }
  return chosen;
}

function deriveCommunication(rng, p, traits, content = BASE_CONTENT) {
  const j = () => gauss(rng) * TUNING.commJitter;
  const c = {};
  c.formality = 50 + (p.discipline - 50) * .35 + (50 - p.humour) * .25 + (50 - p.impulsiveness) * .2;
  c.messageLength = 50 + (p.sociability - 50) * .3 + (p.empathy - 50) * .2;
  c.emojiUsage = 45 + (p.humour - 50) * .3 + (p.sociability - 50) * .25 + (50 - c.formality) * .3;
  c.sarcasm = 30 + (p.humour - 50) * .35 + (p.assertiveness - 50) * .25 + (50 - p.empathy) * .25;
  c.responseFrequency = 50 + (p.sociability - 50) * .4 + (p.discipline - 50) * .2 + (p.impulsiveness - 50) * .1;
  c.initiationFrequency = 40 + (p.sociability - 50) * .5 + (p.confidence - 50) * .3;
  c.affectionExpression = 40 + (p.empathy - 50) * .4 + (p.sociability - 50) * .2 + (50 - p.emotionalControl) * .15;
  c.directness = 50 + (p.assertiveness - 50) * .4 + (50 - p.empathy) * .2 + (p.confidence - 50) * .15;
  for (const id of COMM_IDS) c[id] = clamp(Math.round(c[id] + j() + traits.reduce((s, t) => s + (content.traits[t]?.commBoost?.[id] ?? 0), 0)));
  return c;
}

// seed: stable string (e.g. NPC id). Pass `personality`/`traits`/`communication` to hand-author important NPCs.
// `content` lets packs supply extra presets and traits.
export function generateProfile({ seed, presetId, personality: fixedP, traits: fixedT, communication: fixedC, content = BASE_CONTENT } = {}) {
  const rng = makeRng('gen|' + seed), PRESETS = content.presets;
  const preset = presetId ? PRESETS.find(p => p.id === presetId) : PRESETS[Math.floor(rng() * PRESETS.length)];
  if (!preset) throw new Error('Unknown preset ' + presetId);
  const personality = {};
  for (const id of SLIDER_IDS) personality[id] = clamp(Math.round((preset.sliders[id] ?? 50) + gauss(rng) * TUNING.jitter));
  Object.assign(personality, fixedP || {});
  const traits = fixedT ? [...fixedT] : pickTraits(rng, personality, preset, content);
  const communication = { ...deriveCommunication(rng, personality, traits, content), ...(fixedC || {}) };
  return { version: PROFILE_VERSION, presetId: preset.id, personality, traits, communication };
}

// Existing NPCs without a profile get one generated once (caller must save it).
export function ensureProfile(npc, content = BASE_CONTENT) { return npc.pulse ?? generateProfile({ seed: npc.id, content }); }

// Repairs and validates a stored profile. A valid profile comes back deep-equal (same values, same key order).
// Missing sliders -> 50; values rounded and clamped to 0-100; unknown traits dropped; a missing or incomplete `communication`
// block is filled from the personality (deterministically, seeded by `seed`).
export function migrateProfile(profile, { content = BASE_CONTENT, seed = 'migrate' } = {}) {
  if (!profile || typeof profile !== 'object') throw new Error('migrateProfile: expected a profile object');
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v)) : d);
  const srcP = profile.personality ?? {}, personality = {};
  for (const k of Object.keys(srcP)) if (SLIDER_IDS.includes(k)) personality[k] = num(srcP[k], 50);
  for (const k of SLIDER_IDS) if (!(k in personality)) personality[k] = 50;
  const traits = [...new Set((Array.isArray(profile.traits) ? profile.traits : []).filter(t => content.traits[t]))];
  const srcC = profile.communication ?? {}, communication = {};
  for (const k of Object.keys(srcC)) if (COMM_IDS.includes(k) && typeof srcC[k] === 'number') communication[k] = num(srcC[k], 50);
  if (COMM_IDS.some(k => !(k in communication))) {
    const derived = deriveCommunication(makeRng('migrate|' + seed), personality, traits, content);
    for (const k of COMM_IDS) if (!(k in communication)) communication[k] = derived[k];
  }
  return { version: PROFILE_VERSION, presetId: profile.presetId ?? null, personality, traits, communication };
}
export const bandLabel = (v) => BANDS.find(([max]) => v <= max)[1];

// ---------- tone ----------
export function toneScores(profile, rel, content = BASE_CONTENT) {
  const p = profile.personality, m = profile.communication;
  const s = {
    warm: .35 * p.empathy + .25 * p.sociability + .2 * m.affectionExpression + .2 * rel,
    shy: .5 * (100 - p.confidence) + .3 * (100 - p.sociability) + .2 * (100 - m.directness),
    sarcastic: .6 * m.sarcasm + .25 * p.humour + .15 * p.assertiveness,
    blunt: .55 * m.directness + .25 * p.assertiveness + .2 * (100 - p.empathy),
    playful: .5 * p.humour + .25 * p.sociability + .15 * p.impulsiveness + .1 * m.emojiUsage,
    formal: .6 * clamp(m.formality + (40 - rel) * .3) + .2 * p.discipline + .2 * (100 - rel),
    lazy: .45 * (100 - p.discipline) + .35 * (100 - p.ambition) + .2 * (100 - p.riskTolerance),
    neutral: 35,
  };
  for (const t of TONES) s[t] = clamp(s[t] + traitSum(profile, 'toneBoost', t, content));
  return s;
}

// ---------- library access ----------
const cell = (content, intent, outcome, tone) =>
  content.responses[intent]?.[outcome]?.[tone] ?? content.responses._general?.[outcome]?.[tone] ?? null;
const availableTones = (content, intent, outcome) => TONES.filter(t => cell(content, intent, outcome, t)?.length);

// Fills {placeholders}; a value that starts a sentence is capitalised ("{time} works." -> "Tomorrow works.").
export function fillPlaceholders(line, vars) {
  return line.replace(/\{(\w+)\}/g, (_, k, off) => {
    const v = vars[k] ?? ''; const before = line.slice(0, off).trimEnd();
    return (before === '' || /[.!?]$/.test(before)) ? v.charAt(0).toUpperCase() + v.slice(1) : v;
  });
}

function pickLine(lines, vars, ctx, lengthPref, rng) {
  const needs = (l) => [...l.matchAll(/\{(\w+)\}/g)].map(m => m[1]);
  let pool = lines.filter(l => needs(l).every(k => k !== 'activity' || ctx.activity));
  if (!pool.length) pool = lines;
  if (pool.length > 1) {
    const sorted = [...pool].sort((a, b) => a.length - b.length);
    const target = lengthPref / 100;
    const entries = sorted.map((l, i) => { const rank = i / (sorted.length - 1);
      return [l, Math.exp(-((rank - target) ** 2) / (2 * 0.3 ** 2))]; });
    return fillPlaceholders(weightedPick(entries, rng), vars);
  }
  return fillPlaceholders(pool[0], vars);
}

// ---------- scoring helpers ----------
function activityBias(profile, actId, content) {
  const act = content.activities[actId]; if (!act) return 0;
  const p = profile.personality;
  let b = ((act.risk - 50) / 50) * ((p.riskTolerance - 50) / 50) * 15;
  b += ((act.social - 50) / 50) * ((p.sociability - 50) / 50) * 10;
  for (const tag of act.tags) b += traitSum(profile, 'activityTags', tag, content);
  return b;
}
function bestAlternative(profile, current, content) {
  const base = current ? activityBias(profile, current, content) : 0;
  let best = null, bestScore = base + 3;
  for (const id of Object.keys(content.activities)) {
    if (id === current) continue;
    const b = activityBias(profile, id, content);
    if (b > bestScore) { best = id; bestScore = b; }
  }
  return best;
}

function buildCtx(context) {
  return { ...DEFAULT_CONTEXT, ...context, availability: { ...DEFAULT_CONTEXT.availability, ...context.availability } };
}

// ---------- the decision ----------
// npc: { id, name?, pulse? }   intentId: key of INTENTS   context: see DEFAULT_CONTEXT (+ content)
export function respond(npc, intentId, context = {}) {
  const content = context.content ?? BASE_CONTENT;
  const profile = ensureProfile(npc, content);
  const intent = INTENTS[intentId];
  if (!intent) throw new Error('Unknown intent ' + intentId);
  const ctx = buildCtx(context);
  if (ctx.activity && !content.activities[ctx.activity]) throw new Error(`Unknown activity ${ctx.activity}. Known: ${Object.keys(content.activities).join(', ')} (add more with a content pack)`);
  const p = profile.personality, comm = profile.communication, av = ctx.availability;

  // decisions are seeded by the situation (not messageIndex): re-asking the same thing the same day can't be rerolled.
  const base = `${npc.id}|${ctx.day}|${intentId}|${ctx.activity || '-'}|${ctx.favourSize}`;
  const rngD = makeRng('d|' + base), rngL = makeRng('l|' + base + '|' + ctx.messageIndex);
  const debug = { gates: [], score: null };
  const done = (outcome, extra = {}) => finish(npc, profile, intentId, outcome, ctx, rngL, debug, extra, content);

  // Gates: availability and game rules come before personality.
  if (av.now === 'sleeping') { debug.gates.push('sleeping'); return done('no_reply', { reason: 'sleeping' }); }
  const tolerance = TUNING.annoyedBase + p.patience * TUNING.annoyedPerPatience;
  if (ctx.recentSameIntent > tolerance) { debug.gates.push('repeat'); return done('annoyed'); }
  if (av.now !== 'free') {
    const chance = TUNING.busyBase + (p.discipline / 100) * TUNING.busyPerDiscipline;
    if (rngD() < chance) { debug.gates.push('busy:' + av.now); return done('busy'); }
  }
  if (intent.ignorable && !ctx.forceReply) {
    const ch = ((100 - comm.responseFrequency) / 100) * TUNING.noReplyMax * (ctx.relationship >= 70 ? 0.4 : 1);
    if (rngD() < ch) { debug.gates.push('low_response_frequency'); return done('no_reply', { reason: 'low_response_frequency' }); }
  }

  // Score = weighted personality + relationship + mood + trait bias + host/emotion bias + seeded noise.
  const stat = (k) => (k === 'relationship' ? ctx.relationship : p[k]);
  let score = 0;
  for (const [k, w] of Object.entries(intent.weights)) score += w * (stat(k) - 50);
  for (const [f, w] of Object.entries(intent.flagWeights || {})) score += w * traitSum(profile, 'flags', f, content);
  const moodMult = TUNING.moodScale[0] + (TUNING.moodScale[1] - TUNING.moodScale[0]) * (p.emotionalControl / 100);
  score += (ctx.mood + traitSum(profile, 'flags', 'moodBonus', content)) * moodMult;
  score += traitSum(profile, 'intentBias', intentId, content);
  score += ctx.scoreBias ?? 0;
  score += (rngD() * 2 - 1) * intent.noise * (0.6 + 0.9 * (p.impulsiveness / 100));

  let outcome, altActivity = null;

  if (intent.kind === 'social') {
    outcome = intent.bands.find(([min]) => score >= min)[1];
    if (intent.joke?.from.includes(outcome) && rngD() < clamp((p.humour - 45) / 100 * intent.joke.factor, 0, 0.7)) outcome = 'joke';
  } else {
    let actBias = 0;
    if (intentId === 'hangout') { actBias = activityBias(profile, ctx.activity, content); score += actBias; }
    if (intentId === 'favour') score += intent.sizePenalty[ctx.favourSize] * (1.25 - p.riskTolerance / 200);
    if (intentId === 'hangout') altActivity = bestAlternative(profile, ctx.activity, content);
    const hasAct = intentId === 'hangout' && !!ctx.activity;
    const big = intentId === 'favour' && ctx.favourSize !== 'small';
    const humourW = 3 + p.humour * .2;

    if (score >= intent.accept) {
      outcome = weightedPick([['accept', 90], ['ask_info', (intentId === 'hangout' && !ctx.activity) ? (p.trust < 45 ? 25 : 8) : 0]], rngD);
    } else if (score >= intent.decline) {
      outcome = weightedPick([
        ['counter', intentId === 'hangout' ? ((hasAct && actBias < -4 && altActivity) ? 45 : (altActivity ? p.assertiveness * .12 : 0)) : (big ? 22 : 0)],
        ['reschedule', 4 + p.discipline * .2 + p.ambition * .1],
        ['ask_info', 8 + (100 - p.trust) * .25 + (hasAct || intentId === 'favour' ? 0 : 20) + (100 - p.confidence) * .1 - p.impulsiveness * .1],
        ['joke', humourW],
      ], rngD);
    } else {
      outcome = weightedPick([['decline', 40 + p.assertiveness * .6], ['reschedule', 10 + p.empathy * .3], ['joke', humourW * .6]], rngD);
    }
    // Hard rule: personality can never create a conflicting plan.
    if (av.proposed !== 'free') {
      debug.gates.push('proposed_unavailable:' + av.proposed);
      outcome = score >= intent.decline ? 'reschedule' : 'decline';
    }
  }
  debug.score = Math.round(score * 10) / 10;
  return done(outcome, { altActivity });
}

// Speak an outcome that was decided elsewhere (e.g. a forgiveness choice) in this NPC's voice, using the same seeding as respond().
export function renderOutcome(npc, intentId, outcome, context = {}) {
  const content = context.content ?? BASE_CONTENT;
  if (!INTENTS[intentId]) throw new Error('Unknown intent ' + intentId);
  const profile = ensureProfile(npc, content), ctx = buildCtx(context);
  const base = `${npc.id}|${ctx.day}|${intentId}|${ctx.activity || '-'}|${ctx.favourSize}`;
  return finish(npc, profile, intentId, outcome, ctx, makeRng('l|' + base + '|' + ctx.messageIndex), { gates: ['rendered'], score: null }, {}, content);
}

function finish(npc, profile, intentId, outcome, ctx, rngL, debug, extra, content) {
  const base = { npcId: npc.id, intent: intentId, outcome, debug, ...extra };
  if (outcome === 'no_reply') return { ...base, tone: null, text: null };
  const avail = availableTones(content, intentId, outcome);
  if (!avail.length) throw new Error(`Library has no lines for ${intentId}/${outcome}`);
  const scores = toneScores(profile, ctx.relationship, content);
  for (const [t, v] of Object.entries(ctx.toneBias ?? {})) if (t in scores) scores[t] = clamp(scores[t] + v);
  const tone = weightedPick(avail.map(t => [t, Math.pow(scores[t] / 100, TUNING.toneSharpness)]), rngL);
  debug.tone = Object.entries(scores).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, v]) => `${t}:${Math.round(v)}`).join(' ');
  const pickFrom = (arr) => arr[Math.floor(rngL() * arr.length)];
  const vars = {
    activity: ctx.activity ? content.activityPhrases[ctx.activity] : content.defaults.activity,
    altActivity: extra.altActivity ? content.activityPhrases[extra.altActivity] : content.defaults.altActivity,
    time: pickFrom(content.timePhrases[ctx.availability.suggestedSlot] ?? [content.defaults.time]),
  };
  let text = pickLine(cell(content, intentId, outcome, tone), vars, ctx, profile.communication.messageLength, rngL);
  const noEmojiOutcomes = ['cold', 'annoyed', 'decline'];
  const pool = content.emoji[tone];
  if (pool?.length && !(noEmojiOutcomes.includes(outcome) && !['sarcastic', 'playful'].includes(tone)) &&
      rngL() < (profile.communication.emojiUsage / 100) * 0.75) text += ' ' + pickFrom(pool);
  return { ...base, tone, text };
}

// ---------- player-facing menu ----------
export function playerOptions(content = BASE_CONTENT) {
  return Object.entries(INTENTS).map(([id, i]) => ({ intent: id, kind: i.kind, label: content.playerOptions[id]?.label ?? id }));
}
// rng defaults to a seeded generator, so this call is deterministic unless you pass your own.
export function renderPlayerOption(intentId, context = {}, rng = makeRng(`opt|${intentId}|${context.day ?? 1}|${context.messageIndex ?? 0}`)) {
  const content = context.content ?? BASE_CONTENT;
  const ctx = { ...DEFAULT_CONTEXT, ...context };
  const opt = content.playerOptions[intentId].wordings;
  const arr = Array.isArray(opt) ? opt : opt[ctx.favourSize] ?? opt.small;
  const slot = ctx.proposedSlot || 'tonight';
  const vars = {
    activity: ctx.activity ? content.activityPhrases[ctx.activity] : content.defaults.activity,
    time: content.timePhrases[slot]?.[0] ?? slot,
  };
  return fillPlaceholders(arr[Math.floor(rng() * arr.length)], vars);
}

// ---------- library validation (run in tests / CI, and on your own packs) ----------
export function validateLibrary(content = BASE_CONTENT) {
  const errors = [], allowed = new Set(['activity', 'altActivity', 'time']);
  const coverage = {}; let total = 0;
  const check = (intent, outcome) => {
    coverage[intent] ??= {};
    const n = {}; for (const t of TONES) { const c = cell(content, intent, outcome, t); if (c) n[t] = c.length; }
    coverage[intent][outcome] = n;
    if (!n.neutral) errors.push(`${intent}/${outcome}: missing neutral fallback`);
  };
  for (const [id, i] of Object.entries(INTENTS)) {
    if (!content.playerOptions[id]) errors.push(`playerOptions missing for ${id}`);
    for (const o of [...i.outcomes, ...GENERAL_OUTCOMES]) check(id, o);
  }
  const walk = (obj, path) => { for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) { total += v.length; for (const line of v) for (const m of line.matchAll(/\{(\w+)\}/g))
      if (!allowed.has(m[1])) errors.push(`${path}/${k}: unknown placeholder {${m[1]}}`); }
    else if (typeof v === 'object') { if (path.split('/').length === 3 && !TONES.includes(k)) errors.push(`unknown tone ${path}/${k}`); walk(v, path + '/' + k); } } };
  walk(content.responses, 'responses');
  for (const a of Object.keys(content.activities)) if (!content.activityPhrases[a]) errors.push(`activityPhrases missing ${a}`);
  return { errors, coverage, totalLines: total };
}
