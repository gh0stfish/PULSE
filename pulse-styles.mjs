// PULSE style compatibility layer.
//
// The conversation library tags every player option with a STYLE (curious, teasing, supportive, ...).
// The engine describes NPCs with TONES (warm, shy, sarcastic, ...) and communication sliders (directness, sarcasm, ...).
// These are two different vocabularies. Neither is renamed or discarded; this module translates between them:
//
//   STYLES[style].tones      how the PLAYER's style sounds, in engine tones          (style -> tone)
//   styleTendencies(profile) how likely THIS NPC is to speak in each style          (tone/comm -> style)
//   evaluateStyle(...)       how this NPC RECEIVES a style, given personality + comm tendencies + emotions + relationship + memory
//   consequenceOf(...)       what that reception changes (relationship, trust, emotion, memory)
//
// Eleven styles exist in the shipped library: the nine in the design brief plus `blunt` and `pushy`.

import { toneScores, makeRng } from './pulse-engine.mjs';

const clamp = (n, lo = -Infinity, hi = Infinity) => Math.max(lo, Math.min(hi, n));
const r1 = (n) => Math.round(n * 10) / 10;

// Field guide:
//   base       intrinsic goodness of the style regardless of who hears it (score points)
//   tones      style -> tone mapping (0-1 weights): the tones this style "sounds like"
//   sliders    slider -> weight: positive = NPCs HIGH in the slider like it, negative = they dislike it
//   comm       communication tendency -> weight: same sign convention
//   traits     trait -> flat score change
//   emotions   emotion -> weight at full intensity: how the NPC's current feeling changes the reception
//   rel        score added per point of relationship above/below 50 (some styles need familiarity)
export const STYLES = {
  curious:    { base: 3,  tones: { neutral: .6, warm: .3 },            sliders: { sociability: .25, empathy: .1, trust: .15 }, comm: {}, traits: { secretive: -4, shy: -1 },
                emotions: { angry: -4, stressed: -2, lonely: 3 }, rel: .03 },
  teasing:    { base: 0,  tones: { playful: .8, sarcastic: .5 },        sliders: { humour: .5, confidence: .3, emotionalControl: .2 }, comm: { sarcasm: .4 },
                traits: { sensitive: -12, easily_embarrassed: -8, sarcastic: 6, flirtatious: 4, grudge_holder: -3 },
                emotions: { sad: -8, angry: -10, embarrassed: -6, happy: 4, stressed: -5, excited: 3 }, rel: .12 },
  supportive: { base: 6,  tones: { warm: 1 },                           sliders: { empathy: .1, trust: .1 }, comm: { affectionExpression: .2 }, traits: { independent: -2, loyal: 2, protective: 3 },
                emotions: { sad: 8, anxious: 8, stressed: 6, lonely: 6, embarrassed: 3, angry: -3 }, rel: .02 },
  dismissive: { base: -12, tones: { lazy: .6, blunt: .4 },              sliders: { empathy: -.15, confidence: .1 }, comm: {}, traits: { sensitive: -6, grudge_holder: -5, independent: 3, blunt: 2 },
                emotions: { sad: -10, lonely: -10, angry: -6, anxious: -6 }, rel: .05 },
  boastful:   { base: -2, tones: { playful: .4, blunt: .2 },            sliders: { ambition: .2, empathy: -.2, confidence: -.05 }, comm: {}, traits: { opportunistic: 4, competitive: 1, attention_seeker: -3 },
                emotions: { jealous: -8, sad: -5, angry: -4, excited: 4, happy: 3 }, rel: .03 },
  funny:      { base: 3,  tones: { playful: 1 },                        sliders: { humour: .5, confidence: .05, emotionalControl: .1 }, comm: { sarcasm: .1 }, traits: { optimistic: 2 },
                emotions: { angry: -9, sad: -2, stressed: -3, happy: 5, excited: 4, anxious: 2 }, rel: .02 },
  honest:     { base: 2,  tones: { neutral: .6, blunt: .5 },            sliders: { trust: .1 }, comm: { directness: .35 }, traits: { blunt: 5, secretive: -3, perfectionist: 1, sensitive: -2 },
                emotions: { angry: 3, sad: -2 }, rel: .02 },
  practical:  { base: 2,  tones: { formal: .7, neutral: .6 },           sliders: { discipline: .3, ambition: .2, patience: .1 }, comm: { formality: .2 }, traits: { work_focused: 4, perfectionist: 3, procrastinator: -2, spontaneous: -2 },
                emotions: { stressed: 7, anxious: 5, sad: -4, lonely: -3 }, rel: 0 },
  charming:   { base: 1,  tones: { warm: .8, playful: .5 },             sliders: { confidence: .05, sociability: .2, trust: -.3, empathy: .1 }, comm: { affectionExpression: .25, emojiUsage: .15 },
                traits: { flirtatious: 5, shy: -3, easily_embarrassed: -3, blunt: -3, secretive: -2 }, emotions: { happy: 4, lonely: 5, angry: -7, embarrassed: -4 }, rel: .08 },
  blunt:      { base: -1, tones: { blunt: 1 },                          sliders: { assertiveness: .25, empathy: -.3, emotionalControl: .15 }, comm: { directness: .3 }, traits: { blunt: 6, sensitive: -6, easily_embarrassed: -4, shy: -3, competitive: 2 },
                emotions: { angry: -5, sad: -8, anxious: -6, stressed: -3 }, rel: .04 },
  pushy:      { base: -6, tones: { blunt: .6, formal: .2 },             sliders: { assertiveness: -.35, patience: .2, impulsiveness: .1, ambition: .1 }, comm: {}, traits: { loyal: 2, opportunistic: 2, independent: -5, secretive: -3, grudge_holder: -3 },
                emotions: { stressed: -9, angry: -6, anxious: -6 }, rel: .15 },
};
export const STYLE_IDS = Object.keys(STYLES);

// ---------- compatibility in both directions ----------
// style -> tone: the tone weights a style resembles.
export const styleToTone = (style) => ({ ...(STYLES[style]?.tones ?? { neutral: 1 }) });
// tone -> styles: which styles resemble a tone, best first. (The inverse mapping of the table above.)
export function toneToStyles(tone) {
  return STYLE_IDS.map(s => [s, STYLES[s].tones[tone] ?? 0]).filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([s]) => s);
}
// How likely this NPC is to speak in each style (0-100): its tone scores blended through the style->tone table,
// plus communication tendencies (directness -> blunt/honest, sarcasm -> teasing, affection -> supportive/charming, formality -> practical).
export function styleTendencies(profile, relationship = 50, content) {
  const ts = toneScores(profile, relationship, content), c = profile.communication, out = {};
  const commPull = {
    teasing: c.sarcasm * .5 + c.emojiUsage * .1, blunt: c.directness * .6, honest: c.directness * .4 + (100 - c.sarcasm) * .1,
    supportive: c.affectionExpression * .5, charming: c.affectionExpression * .35 + c.emojiUsage * .2, practical: c.formality * .4,
    funny: c.emojiUsage * .25 + c.sarcasm * .15, curious: c.messageLength * .3, boastful: c.initiationFrequency * .15, dismissive: (100 - c.responseFrequency) * .3, pushy: c.directness * .3,
  };
  for (const s of STYLE_IDS) {
    const tw = Object.entries(STYLES[s].tones), norm = tw.reduce((a, [, w]) => a + w, 0);
    const toneAvg = tw.reduce((a, [t, w]) => a + w * ts[t], 0) / norm;
    out[s] = r1(clamp(toneAvg * 0.6 + (commPull[s] ?? 0) * 0.6 + 8, 0, 100));
  }
  return out;
}
// Human-readable bridge for docs/debugging.
export function describeCompatibility(profile, relationship = 50, content) {
  const ts = toneScores(profile, relationship, content), tend = styleTendencies(profile, relationship, content);
  const topTone = Object.entries(ts).sort((a, b) => b[1] - a[1])[0][0];
  return { dominantTone: topTone, stylesForTone: toneToStyles(topTone), tendencies: tend, favouredStyle: Object.entries(tend).sort((a, b) => b[1] - a[1])[0][0] };
}

// ---------- reception ----------
// ctx: { relationship (0-100), emotions: {emotion: intensity}, memory: aggregate(), trust (0-100), seed, step, content? }
export function evaluateStyle(profile, style, ctx = {}) {
  const def = STYLES[style]; if (!def) throw new Error('Unknown conversation style ' + style);
  const p = profile.personality, c = profile.communication, rel = ctx.relationship ?? 50, emo = ctx.emotions ?? {}, mem = ctx.memory ?? {};
  const f = []; const add = (name, v) => { if (Math.abs(v) >= 0.05) f.push([name, r1(v)]); };
  add('base', def.base);
  for (const [k, w] of Object.entries(def.sliders)) add('slider:' + k, w * ((p[k] - 50) / 50) * 14);
  for (const [k, w] of Object.entries(def.comm)) add('comm:' + k, w * ((c[k] - 50) / 50) * 8);
  for (const t of profile.traits) if (def.traits[t]) add('trait:' + t, def.traits[t]);
  for (const [e, w] of Object.entries(def.emotions)) add('emotion:' + e, w * ((emo[e] ?? 0) / 100));
  add('relationship', (rel - 50) * def.rel);
  const tend = styleTendencies(profile, rel, ctx.content)[style]; add('resonance', ((tend - 35) / 65) * 3);     // people like others who talk the way they do
  add('history', (mem.sentiment ?? 0) * 0.03 - (mem.grievance ?? 0) * 0.05 + ((ctx.trust ?? 50) - 50) * 0.02);
  let score = f.reduce((a, [, v]) => a + v, 0);
  const rng = makeRng(`sty|${ctx.seed ?? 'x'}|${style}|${ctx.step ?? 0}`);
  score += (rng() * 2 - 1) * 3 * (0.5 + p.impulsiveness / 100);                           // small seeded noise: tendencies, not rules
  const reaction = score >= 4 ? 'good' : score <= -4 ? 'bad' : 'neutral';
  return { style, score: r1(score), reaction, factors: f };
}

// ---------- consequences ----------
// Raw consequence suggestions; pulse-effects.mjs scales them by personality and applies them.
const STYLE_STIMULI = {
  teasing:    { good: ['teased_playful', 40], bad: ['teased_hurtful', 60], neutral: ['teased_playful', 15] },
  dismissive: { good: null, neutral: ['ignored', 30], bad: ['ignored', 65] },
  blunt:      { bad: ['insulted', 35] },
  pushy:      { bad: ['pressure', 55], neutral: ['pressure', 25] },
  supportive: { good: ['comforted', 45], neutral: ['conversation_good', 20] },
  charming:   { good: ['compliment', 40], bad: ['conversation_bad', 30] },
  boastful:   { bad: ['conversation_bad', 35] },
};
export function consequenceOf(style, reaction, score = 0) {
  const sgn = { good: 1, neutral: 0, bad: -1 }[reaction];
  const rel = reaction === 'neutral' ? clamp(score * 0.05, -0.5, 0.5) : clamp(sgn * 1.2 + score * 0.12, -4, 4);
  const trust = style === 'honest' ? (reaction === 'good' ? 1.5 : reaction === 'bad' ? -0.5 : 0.3) : (style === 'pushy' && reaction === 'bad') ? -1.5 : (style === 'dismissive' ? -1 : reaction === 'good' ? 0.4 : 0);
  const st = STYLE_STIMULI[style]?.[reaction] ?? (reaction === 'good' ? ['conversation_good', 25] : reaction === 'bad' ? ['conversation_bad', 30] : null);
  return { relationship: r1(rel), trust: r1(trust), stimulus: st ? { type: st[0], magnitude: st[1] } : null,
    memory: reaction === 'neutral' ? null : { kind: reaction === 'good' ? 'positive' : 'negative', valence: clamp(score * 3, -70, 70) } };
}
