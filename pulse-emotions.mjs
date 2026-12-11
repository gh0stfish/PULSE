// PULSE emotions: a temporary emotional state, kept strictly separate from the permanent personality profile.
// Pure functions over a plain-data state object { v: {emotion: 0-100}, at: gameHours }. No randomness, no real clock.
//
//   createEmotionState(profile, now)            -> state resting at the personality's baseline
//   emotionValues(state, profile, now)          -> current intensities (lazy decay toward baseline)
//   stimulate(state, profile, stimulus, now)    -> apply an event; returns { changes, dominant }
//   absence(state, profile, hours, now)         -> loneliness growing while the player is away
//   dominant / moodOf / describe                -> read-outs
//   behaviourModifiers(state, profile, now)     -> how the emotional state biases decisions
//   expression(...) / toneBias(...) / commShift -> how THIS personality shows the emotion in speech
//   stimulusFromMemory(memory, strength)        -> emotional reaction to remembering something

export const EMOTIONS = ['happy', 'sad', 'angry', 'anxious', 'excited', 'embarrassed', 'jealous', 'stressed', 'lonely', 'frustrated', 'calm', 'disappointed'];

// halfLife: game-hours for an emotion to lose half its distance from baseline (before personality scaling).
// valence: contribution to overall mood. opposes: raising this emotion pushes these down.
export const EMOTION_DEFS = {
  happy:        { halfLife: 10, valence:  1.0, opposes: ['sad', 'lonely', 'disappointed'] },
  sad:          { halfLife: 24, valence: -1.0, opposes: ['happy', 'excited'] },
  angry:        { halfLife: 6,  valence: -1.0, opposes: ['calm', 'happy'] },
  anxious:      { halfLife: 14, valence: -0.8, opposes: ['calm'] },
  excited:      { halfLife: 4,  valence:  0.9, opposes: ['sad'] },
  embarrassed:  { halfLife: 3,  valence: -0.5, opposes: [] },
  jealous:      { halfLife: 30, valence: -0.7, opposes: ['calm', 'happy'] },
  stressed:     { halfLife: 20, valence: -0.7, opposes: ['calm'] },
  lonely:       { halfLife: 36, valence: -0.7, opposes: ['happy'] },
  frustrated:   { halfLife: 12, valence: -0.7, opposes: ['calm'] },
  calm:         { halfLife: 16, valence:  0.4, opposes: ['angry', 'anxious', 'stressed', 'frustrated'] },
  disappointed: { halfLife: 18, valence: -0.6, opposes: ['happy', 'excited'] },
};
const NEGATIVE = EMOTIONS.filter(e => EMOTION_DEFS[e].valence < 0);
const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const r1 = (n) => Math.round(n * 10) / 10;
const has = (profile, t) => profile.traits.includes(t);

// Base change (at magnitude 50) per stimulus. Negative numbers soothe.
export const STIMULI = {
  compliment:        { happy: 14, embarrassed: 8, calm: 3 },
  teased_playful:    { happy: 8, excited: 3 },
  teased_hurtful:    { embarrassed: 14, angry: 10, sad: 6 },
  insulted:          { angry: 24, sad: 10, embarrassed: 6 },
  ignored:           { sad: 10, lonely: 10, frustrated: 8, angry: 4 },
  gift:              { happy: 22, excited: 10, embarrassed: 4 },
  favour_received:   { happy: 16, calm: 5 },
  favour_refused:    { disappointed: 14, frustrated: 6 },
  pressure:          { stressed: 14, anxious: 8 },
  work_pressure:     { stressed: 20, anxious: 8 },
  promise_kept:      { happy: 10, calm: 8 },
  promise_broken:    { angry: 20, disappointed: 24, sad: 8 },
  conflict:          { angry: 18, stressed: 10, anxious: 6 },
  apology_received:  { calm: 10, angry: -18, disappointed: -10, frustrated: -8 },
  reconciliation:    { happy: 14, calm: 14, angry: -30, disappointed: -20, anxious: -10, frustrated: -15 },
  invite_declined:   { disappointed: 14, lonely: 6, sad: 6 },
  looking_forward:   { excited: 8, happy: 6 },
  good_news:         { excited: 22, happy: 18 },
  bad_news:          { sad: 22, anxious: 10, stressed: 8 },
  jealousy_trigger:  { jealous: 22, sad: 6, angry: 6 },
  shared_activity_good: { happy: 20, excited: 8, lonely: -25, calm: 6 },
  shared_activity_bad:  { frustrated: 12, disappointed: 10 },
  conversation_good: { happy: 8, lonely: -10, calm: 4 },
  conversation_neutral: { lonely: -3 },
  conversation_bad:  { sad: 6, frustrated: 8, disappointed: 4 },
  comforted:         { sad: -18, lonely: -15, anxious: -10, calm: 8 },
  rest:              { calm: 15, stressed: -20, anxious: -10, frustrated: -8 },
};

// ---------- baseline and decay ----------
export function baselineOf(profile) {
  const p = profile.personality, b = Object.fromEntries(EMOTIONS.map(e => [e, 0]));
  b.calm = 15 + p.emotionalControl * 0.35;
  b.happy = 8 + (p.trust - 50) * 0.1 + (has(profile, 'optimistic') ? 10 : 0);
  b.anxious = Math.max(0, (50 - p.confidence) * 0.3) + (has(profile, 'sensitive') ? 4 : 0);
  b.lonely = has(profile, 'clingy') ? 8 : 0;
  b.stressed = has(profile, 'work_focused') ? 6 : 0;
  for (const e of EMOTIONS) b[e] = Math.max(0, Math.round(b[e] * 10) / 10);
  return b;
}

// Personality changes how long each emotion lasts.
export function halfLifeFor(profile, emotion) {
  const p = profile.personality; let h = EMOTION_DEFS[emotion].halfLife;
  const neg = EMOTION_DEFS[emotion].valence < 0;
  if (neg) h *= 1.3 - (p.emotionalControl / 100) * 0.6;            // composed people recover faster (0.7x .. 1.3x)
  if (neg && has(profile, 'optimistic')) h *= 0.85;
  if (['angry', 'disappointed', 'jealous'].includes(emotion) && has(profile, 'grudge_holder')) h *= 1.8;
  if (emotion === 'angry') h *= 1.25 - (p.patience / 100) * 0.5;      // patient people cool off sooner
  if (['sad', 'embarrassed', 'anxious'].includes(emotion) && has(profile, 'sensitive')) h *= 1.3;
  if (emotion === 'lonely' && has(profile, 'clingy')) h *= 1.3;
  if (['excited', 'happy'].includes(emotion)) h *= 1.1 - (p.emotionalControl / 100) * 0.3;
  return h;
}

export function createEmotionState(profile, now = 0) { return { v: baselineOf(profile), at: now }; }

// Brings the state up to `now` (mutates and returns it). Safe to call repeatedly.
export function settle(state, profile, now) {
  const dt = Math.max(0, now - state.at); if (dt === 0) return state;
  const base = baselineOf(profile);
  for (const e of EMOTIONS) state.v[e] = base[e] + ((state.v[e] ?? base[e]) - base[e]) * Math.pow(0.5, dt / halfLifeFor(profile, e));
  state.at = now; return state;
}
export function emotionValues(state, profile, now) {
  const s = settle({ v: { ...state.v }, at: state.at }, profile, now);
  return Object.fromEntries(EMOTIONS.map(e => [e, r1(s.v[e])]));
}

// ---------- stimuli ----------
function reactivity(profile, emotion) {
  const p = profile.personality;
  let r = 0.65 + ((100 - p.emotionalControl) / 100) * 0.85;           // reactive people feel events more (0.65 .. 1.5)
  if (['sad', 'embarrassed', 'anxious'].includes(emotion) && has(profile, 'sensitive')) r *= 1.25;
  if (emotion === 'embarrassed') r *= has(profile, 'easily_embarrassed') ? 1.5 : 1;
  if (['embarrassed', 'anxious'].includes(emotion)) r *= 1.3 - (p.confidence / 100) * 0.6;
  if (['happy', 'excited'].includes(emotion) && has(profile, 'optimistic')) r *= 1.15;
  if (['lonely', 'jealous'].includes(emotion) && has(profile, 'clingy')) r *= 1.3;
  if (emotion === 'angry') r *= 0.8 + (p.assertiveness / 100) * 0.4;
  if (emotion === 'angry' && has(profile, 'grudge_holder')) r *= 1.15;
  return r;
}

// stimulus: { type, magnitude = 50, effects? }. Returns { changes: {emotion: delta}, dominant }.
// `effects` ({ emotion: delta at magnitude 50 }) defines a custom stimulus inline, so a game can describe its own events
// ("dragon_attack", "lost_match") without touching this table. Content packs register named ones (see pulse-content.mjs).
export function stimulate(state, profile, stimulus, now) {
  const table = stimulus.effects ?? STIMULI[stimulus.type]; if (!table) throw new Error('Unknown emotional stimulus ' + stimulus.type);
  for (const e of Object.keys(table)) if (!EMOTION_DEFS[e]) throw new Error(`Unknown emotion "${e}" in stimulus ${stimulus.type ?? '(custom)'}`);
  settle(state, profile, now);
  const mag = (stimulus.magnitude ?? 50) / 50, before = { ...state.v }, base = baselineOf(profile);
  for (const [e, delta] of Object.entries(table)) {
    let d = delta * mag * reactivity(profile, e);
    if (d > 0) d *= Math.max(0.15, 1 - state.v[e] / 130);             // diminishing returns near the ceiling
    else d *= 1;                                                        // soothing is not damped
    state.v[e] = clamp(state.v[e] + d);
    if (d > 0) for (const o of EMOTION_DEFS[e].opposes) state.v[o] = Math.max(0, state.v[o] - d * 0.35);
  }
  // Cascades: strong feelings spill into related ones, so transitions are gradual and plausible.
  const spill = (from, thr, to, k) => { if (state.v[from] > thr && state.v[from] > before[from]) state.v[to] = clamp(state.v[to] + (state.v[from] - thr) * k); };
  spill('disappointed', 60, 'sad', 0.35);
  spill('frustrated', 65, 'angry', profile.personality.emotionalControl < 50 ? 0.35 : 0.12);
  spill('anxious', 65, 'stressed', 0.2);
  spill('lonely', 65, 'sad', 0.2);
  const changes = {};
  for (const e of EMOTIONS) { const d = state.v[e] - before[e]; if (Math.abs(d) >= 0.05) changes[e] = r1(d); }
  return { changes, dominant: dominant(state, profile, now) };
}

// Loneliness grows with time away from the player, faster for sociable/clingy NPCs. Call from the host's time tick.
export function absence(state, profile, hours, now) {
  settle(state, profile, now);
  const p = profile.personality;
  const rate = 0.2 * (0.4 + p.sociability / 100 * 1.2) * (has(profile, 'clingy') ? 1.6 : 1) * (has(profile, 'independent') ? 0.5 : 1);
  const grow = Math.max(0, hours - 24) * rate;                            // the first day away is free
  const target = clamp(baselineOf(profile).lonely + grow, 0, 85);
  if (state.v.lonely < target) state.v.lonely = target;
  return state.v.lonely;
}

// ---------- read-outs ----------
export function dominant(state, profile, now) {
  const vals = emotionValues(state, profile, now), base = baselineOf(profile);
  let best = null, bestExcess = 10;
  for (const e of EMOTIONS) { const x = vals[e] - base[e]; if (e !== 'calm' && x >= bestExcess) { best = e; bestExcess = x; } }
  return best ? { emotion: best, intensity: vals[best] } : { emotion: 'calm', intensity: vals.calm };
}
const rawMood = (vals) => EMOTIONS.reduce((s, e) => s + EMOTION_DEFS[e].valence * vals[e], 0) * 0.25;
// Overall mood relative to this NPC's resting mood, roughly -30..30 (0 = their normal).
export function moodOf(state, profile, now) { return r1(clamp(rawMood(emotionValues(state, profile, now)) - rawMood(baselineOf(profile)), -30, 30)); }
export const bandOf = (v) => v < 25 ? 'slightly' : v < 50 ? 'moderately' : v < 75 ? 'quite' : 'very';
export function describe(state, profile, now) {
  const d = dominant(state, profile, now), ex = expression(profile, d.emotion, d.intensity);
  return { emotion: d.emotion, intensity: d.intensity, mood: moodOf(state, profile, now), mode: ex.mode, visibility: ex.visibility,
    label: d.emotion === 'calm' ? 'calm' : `${bandOf(d.intensity)} ${d.emotion} (${ex.mode})` };
}

// ---------- influence on decisions ----------
// All outputs are plain numbers the decision layer adds to its scores. Intensities are 0-100.
export function behaviourModifiers(state, profile, now) {
  const e = emotionValues(state, profile, now), k = (n) => n / 100;
  return {
    inviteBias:  k(e.happy) * 8 + k(e.excited) * 10 + k(e.lonely) * 9 - k(e.angry) * 12 - k(e.sad) * 7 - k(e.stressed) * 10 - k(e.anxious) * 6 - k(e.embarrassed) * 4,
    favourBias:  k(e.happy) * 7 + k(e.excited) * 3 + k(e.calm) * 3 - k(e.angry) * 12 - k(e.stressed) * 9 - k(e.sad) * 6 - k(e.frustrated) * 5,
    riskBias:    k(e.excited) * 0.6 + k(e.angry) * 0.3 + k(e.happy) * 0.3 - k(e.anxious) * 0.8 - k(e.stressed) * 0.3 - k(e.sad) * 0.2,
    socialDrive: k(e.lonely) * 40 + k(e.excited) * 30 + k(e.happy) * 20 - k(e.sad) * 20 - k(e.embarrassed) * 30 - k(e.anxious) * 20 - k(e.stressed) * 20 - k(e.angry) * 10,
    confrontBias: k(e.angry) * 0.8 + k(e.frustrated) * 0.4 + k(e.jealous) * 0.3 - k(e.anxious) * 0.5 - k(e.embarrassed) * 0.3 - k(e.calm) * 0.15,
    forgivenessBias: k(e.calm) * 0.5 + k(e.happy) * 0.3 + k(e.lonely) * 0.3 - k(e.angry) * 0.8 - k(e.disappointed) * 0.4 - k(e.jealous) * 0.3,
    trustBias:   k(e.happy) * 0.2 - k(e.anxious) * 0.4 - k(e.jealous) * 0.5 - k(e.angry) * 0.3,
    patiencePenalty: k(e.angry) * 25 + k(e.stressed) * 20 + k(e.frustrated) * 20,   // subtracted from the patience slider (effective copy only)
    initiationMult: Math.max(0.2, 1 + k(e.lonely) * 0.8 + k(e.excited) * 0.5 + k(e.happy) * 0.3 + k(e.angry) * 0.4 + k(e.frustrated) * 0.3 - k(e.embarrassed) * 0.6 - k(e.anxious) * 0.3 - k(e.stressed) * 0.3),
    pressureLoad: k(e.stressed) * 0.8 + k(e.anxious) * 0.6 - k(e.calm) * 0.4,
  };
}

// ---------- expression: same emotion, different personalities ----------
// mode: outburst | withdrawn | masked | vent | open.  visibility 0-1: how much of the feeling leaks into speech.
export function expression(profile, emotion, intensity = 50) {
  const p = profile.personality; let mode = 'open';
  if (p.emotionalControl < 38 && p.assertiveness > 52) mode = 'outburst';
  else if (p.emotionalControl > 68) mode = 'masked';
  else if (p.confidence < 42 || (p.sociability < 38 && p.assertiveness < 52)) mode = 'withdrawn';
  else if (p.sociability > 62 && p.empathy > 45) mode = 'vent';
  if (has(profile, 'secretive')) mode = 'masked';
  if (has(profile, 'blunt') && EMOTION_DEFS[emotion].valence < 0 && mode !== 'masked') mode = 'outburst';
  const visibility = { outburst: 1, vent: 0.9, open: 0.75, withdrawn: 0.55, masked: 0.3 }[mode];
  return { mode, visibility, emotion, intensity };
}
const NEG_MODE_TONES = { outburst: { blunt: 1, sarcastic: 0.5 }, withdrawn: { shy: 1, lazy: 0.6 }, masked: { formal: 1, neutral: 0.6 }, vent: { warm: 0.3, blunt: 0.4 }, open: { shy: 0.4, blunt: 0.3, lazy: 0.3 } };
const POS_TONES = { happy: { warm: 0.8, playful: 0.6 }, excited: { playful: 1, warm: 0.5 }, calm: { neutral: 0.5, warm: 0.3, formal: 0.2 } };
export function toneBias(profile, state, now) {
  const vals = emotionValues(state, profile, now), base = baselineOf(profile), bias = {};
  for (const e of EMOTIONS) {
    const excess = Math.max(0, vals[e] - base[e]); if (excess < 5) continue;
    const ex = expression(profile, e, vals[e]), map = EMOTION_DEFS[e].valence < 0 ? NEG_MODE_TONES[ex.mode] : POS_TONES[e];
    if (!map) continue;
    const scale = (excess / 100) * (EMOTION_DEFS[e].valence < 0 ? 45 : 30) * ex.visibility;
    for (const [t, w] of Object.entries(map)) bias[t] = (bias[t] ?? 0) + w * scale;
    if (e === 'angry' && has(profile, 'sarcastic')) bias.sarcastic = (bias.sarcastic ?? 0) + scale * 0.8;
  }
  for (const t of Object.keys(bias)) bias[t] = r1(bias[t]);
  return bias;
}
// Deltas to communication settings (message length, emoji...) while the emotion lasts. Apply to a COPY of the profile.
export function commShift(profile, state, now) {
  const e = emotionValues(state, profile, now), k = (n) => n / 100, vis = (em) => expression(profile, em).visibility, d = {};
  const add = (key, v) => { d[key] = (d[key] ?? 0) + v; };
  add('messageLength', -20 * k(e.sad) * vis('sad') - 15 * k(e.stressed) * vis('stressed') + 15 * k(e.excited) + 10 * k(e.lonely) * vis('lonely') + 12 * k(e.angry) * (expression(profile, 'angry').mode === 'vent' ? 1 : 0));
  add('emojiUsage', 18 * k(e.happy) + 20 * k(e.excited) - 25 * k(e.angry) * vis('angry') - 20 * k(e.sad) * vis('sad'));
  add('formality', 25 * k(e.angry) * (expression(profile, 'angry').mode === 'masked' ? 1 : 0.2) + 10 * k(e.embarrassed));
  add('sarcasm', 20 * k(e.angry) * vis('angry') + 10 * k(e.frustrated));
  add('directness', 18 * k(e.angry) * vis('angry') - 15 * k(e.anxious) - 12 * k(e.embarrassed));
  add('affectionExpression', 12 * k(e.happy) + 15 * k(e.lonely) - 15 * k(e.angry) - 10 * k(e.jealous) * vis('jealous'));
  add('responseFrequency', -20 * k(e.sad) * vis('sad') - 18 * k(e.angry) * (expression(profile, 'angry').mode === 'withdrawn' ? 1 : 0.3) - 12 * k(e.embarrassed) + 10 * k(e.lonely));
  for (const key of Object.keys(d)) d[key] = r1(d[key]);
  return d;
}

// ---------- emotion from memory ----------
// Remembering something can stir feelings again (damped). `strength` is the memory's current 0-100 strength.
export function stimulusFromMemory(mem, strength = 100) {
  const typeOf = { promise_broken: 'promise_broken', promise_kept: 'promise_kept', conflict: 'conflict', gift: 'gift', favour: 'favour_received',
    reconciliation: 'reconciliation', apology: 'apology_received', shared_experience: 'shared_activity_good' }[mem.kind];
  if (!typeOf) return null;
  return { type: typeOf, magnitude: Math.round((mem.importance / 100) * (strength / 100) * 100) };
}
