// PULSE decisions: personality (plus memory, emotion, relationship) drives what an NPC actually DOES.
//
// Every decision is a probability or a weighted choice, never an absolute rule: an introvert usually declines a party
// but sometimes goes; a hothead usually confronts but sometimes walks away. All rolls use a seeded RNG, so the same NPC
// state + same situation + same seed gives the same answer.
//
// NPC shape (see pulse-state.mjs): { id, profile, relationship: {value, trust}, emotions, memory: NpcMemory, ... }
// env: { now (game hours), seed (string), day? (override the calendar day used for same-day determinism), nonce? (force a fresh roll), availability?,
//        content? (a content object from pulse-content.mjs; defaults to the core library) }.  All functions are pure: they READ the npc and return a decision.
// Applying consequences (relationship, memory, emotion) is pulse-effects.mjs's job.
//
//   decideInvitation / decideRequest / reactSocial   -> reuse the engine's respond() with emotion+memory-adjusted inputs
//   decideForgiveness / decideRisk / decideSocialPreference
//   decideDisagreement / decidePressure / decideProblem
//   trustDelta                                       -> how easily THIS NPC's trust moves

import { respond, renderOutcome, makeRng } from './pulse-engine.mjs';
import { emotionValues, behaviourModifiers, moodOf, toneBias, commShift } from './pulse-emotions.mjs';

const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const r2 = (n) => Math.round(n * 100) / 100;
const p1 = (p, k) => (p[k] - 50) / 50;                       // slider -> -1..1
const logistic = (x) => 1 / (1 + Math.exp(-x));
const hasT = (profile, ...ts) => ts.some(t => profile.traits.includes(t));
const dayOf = (now) => Math.floor(now / 24) + 1;
const envDay = (env) => env.day ?? dayOf(env.now);      // hosts with their own calendar pass `day`; otherwise 24 game-hours = 1 day
export const probClamp = (x) => Math.max(0.04, Math.min(0.96, x));  // personality never makes a choice certain

function softmax(entries, rng, temp = 1) {
  const mx = Math.max(...entries.map(([, s]) => s)), ws = entries.map(([k, s]) => [k, Math.exp((s - mx) / temp)]);
  const tot = ws.reduce((a, [, w]) => a + w, 0), probs = Object.fromEntries(ws.map(([k, w]) => [k, r2(w / tot)]));
  let x = rng() * tot; for (const [k, w] of ws) { x -= w; if (x <= 0) return { choice: k, probabilities: probs }; }
  return { choice: ws[ws.length - 1][0], probabilities: probs };
}
const rngFor = (npc, env, kind, key = '') => makeRng(`dec|${env.seed ?? 'pulse'}|${npc.id}|${kind}|${key}|${env.nonce ?? envDay(env)}`);

// ---------- shared inputs ----------
// Everything a decision may look at, computed once. `relationship` blends the stored value with what memory says lately.
export function gather(npc, now) {
  const profile = npc.profile, vals = emotionValues(npc.emotions, profile, now), mods = behaviourModifiers(npc.emotions, profile, now);
  const mem = npc.memory.aggregate(now);
  const relationship = clamp(npc.relationship.value + mem.sentiment * 0.08 + mem.trust * 0.05 - mem.grievance * 0.12);
  return { profile, p: profile.personality, vals, mods, mem, relationship, trust: npc.relationship.trust };
}

// A COPY of the profile adjusted for the current moment: earned trust blends into the trust slider, bad feelings shorten patience,
// emotions shift communication. The stored personality is never changed.
export function effectiveProfile(npc, now, g = gather(npc, now)) {
  const prof = npc.profile, p = { ...prof.personality }, c = { ...prof.communication }, shift = commShift(prof, npc.emotions, now);
  p.trust = clamp(Math.round(p.trust * 0.55 + g.trust * 0.45));
  p.patience = clamp(Math.round(p.patience - g.mods.patiencePenalty));
  for (const [k, d] of Object.entries(shift)) if (k in c) c[k] = clamp(Math.round(c[k] + d));
  return { ...prof, personality: p, communication: c };
}
function engineCall(npc, env, extra, g) {
  const now = env.now, prof = effectiveProfile(npc, now, g);
  const recentSame = (intent) => npc.memory.all().filter(m => m.data?.intent === intent && now - m.createdAt <= 12).length;
  return { engineNpc: { id: npc.id, pulse: prof }, recentSame, base: {
    relationship: Math.round(g.relationship), mood: clamp(moodOf(npc.emotions, npc.profile, now) * 0.5, -20, 20), day: env.day ?? dayOf(now),
    toneBias: toneBias(npc.profile, npc.emotions, now), availability: env.availability ?? {}, ...(env.content ? { content: env.content } : {}), ...extra } };
}

// A seeded "whim": everybody has off days and good days. Scales with impulsiveness. Same NPC + same day + same situation = same whim,
// so re-asking cannot reroll, but even an extreme personality will occasionally surprise (an introvert says yes, a socialite stays in).
function whim(npc, env, kind, key, amp) {
  const r = makeRng(`whim|${env.seed ?? 'pulse'}|${npc.id}|${kind}|${key}|${env.nonce ?? envDay(env)}`), imp = npc.profile.personality.impulsiveness / 100;
  const wild = r() < 0.07 + 0.1 * imp;                                   // now and then someone really does act out of character
  return (r() * 2 - 1) * (amp + 7 * imp) * (wild ? 4 : 1);
}

// ---------- invitations, requests, social reactions (engine-backed) ----------
// sit: { activity?, slot?, availability?: {now, proposed, suggestedSlot}, messageIndex? }
export function decideInvitation(npc, sit = {}, env) {
  const g = gather(npc, env.now), { engineNpc, recentSame, base } = engineCall(npc, env, {}, g);
  const bias = g.mods.inviteBias + g.mem.warmth * 0.04 - g.mem.grievance * 0.06 + (g.mem.sentiment * 0.02) + whim(npc, env, 'invite', sit.activity ?? '-', 11);
  const r = respond(engineNpc, 'hangout', { ...base, activity: sit.activity ?? null, scoreBias: bias, recentSameIntent: recentSame('hangout'),
    messageIndex: sit.messageIndex ?? 0, availability: { ...(env.availability ?? {}), ...(sit.availability ?? {}) } });
  return { kind: 'invitation', ...r, bias: r2(bias), relationshipUsed: base.relationship };
}
// sit: { size: 'small'|'medium'|'large', availability?, messageIndex? }
export function decideRequest(npc, sit = {}, env) {
  const g = gather(npc, env.now), { engineNpc, recentSame, base } = engineCall(npc, env, {}, g);
  const bias = g.mods.favourBias + g.mem.trust * 0.05 + g.mem.warmth * 0.03 - g.mem.grievance * 0.08 + g.mem.sentiment * 0.02 + whim(npc, env, 'favour', sit.size ?? 'small', 9);
  const r = respond(engineNpc, 'favour', { ...base, favourSize: sit.size ?? 'small', scoreBias: bias, recentSameIntent: recentSame('favour'),
    messageIndex: sit.messageIndex ?? 0, availability: { ...(env.availability ?? {}), ...(sit.availability ?? {}) } });
  return { kind: 'request', ...r, bias: r2(bias), relationshipUsed: base.relationship };
}
// greet | check_in | compliment | tease | ask_advice
export function reactSocial(npc, intent, sit = {}, env) {
  const g = gather(npc, env.now), { engineNpc, recentSame, base } = engineCall(npc, env, {}, g);
  const bias = g.mem.sentiment * 0.03 - g.mem.grievance * 0.06 + (intent === 'tease' ? -g.vals.embarrassed * 0.04 - g.vals.angry * 0.05 : 0);
  const r = respond(engineNpc, intent, { ...base, scoreBias: bias, recentSameIntent: recentSame(intent), messageIndex: sit.messageIndex ?? 0, availability: { ...(env.availability ?? {}), ...(sit.availability ?? {}) } });
  return { kind: 'social', ...r, bias: r2(bias), relationshipUsed: base.relationship };
}

// ---------- forgiveness ----------
// sit: { severity 0-100, sincerity 0-100, hoursSince, key }  ->  choice: 'forgive' | 'partial' | 'withhold'
export function decideForgiveness(npc, sit = {}, env) {
  const g = gather(npc, env.now), p = g.p, sev = sit.severity ?? 50, sin = sit.sincerity ?? 60, hrs = sit.hoursSince ?? 6;
  const f = [];
  const add = (n, v) => { f.push([n, r2(v)]); return v; };
  let x = 0.2;
  x += add('empathy', 0.9 * p1(p, 'empathy')) + add('patience', 0.6 * p1(p, 'patience')) + add('emotionalControl', 0.5 * p1(p, 'emotionalControl'));
  x += add('sincerity', ((sin - 50) / 50) * 1.4) - add('severity', ((sev - 50) / 50) * 1.2);
  x += add('relationship', ((g.relationship - 50) / 50) * 0.8) + add('time', Math.min(1, hrs / 72) * 0.5);
  x += add('grudge', hasT(npc.profile, 'grudge_holder') ? -1.2 : 0) + add('loyal', hasT(npc.profile, 'loyal') ? 0.5 : 0);
  x += add('emotion', g.mods.forgivenessBias) - add('unresolved', (g.mem.grievance / 100) * 0.8) - add('betrayals', g.mem.betrayals * 0.4);
  const prob = probClamp(logistic(x * 1.2)), r = rngFor(npc, env, 'forgive', sit.key ?? '')();
  const choice = r < prob - 0.25 ? 'forgive' : r < prob + 0.2 ? 'partial' : 'withhold';
  return { kind: 'forgiveness', choice, probability: r2(prob), factors: f };
}

// ---------- risk ----------
// sit: { risk 0-100, reward 0-100, key } -> { take: bool, probability }
export function decideRisk(npc, sit = {}, env) {
  const g = gather(npc, env.now), p = g.p, risk = sit.risk ?? 50, reward = sit.reward ?? 50, t = npc.profile;
  let x = -0.3 + 1.6 * p1(p, 'riskTolerance') + 0.6 * p1(p, 'impulsiveness') + 1.4 * ((reward - risk) / 100) + 1.0 * p1(p, 'ambition') * (reward / 100)
    - 0.8 * p1(p, 'discipline') * (risk / 100) + g.mods.riskBias * 1.5
    + (hasT(t, 'thrill_seeker') ? 0.8 : 0) + (hasT(t, 'homebody') ? -0.6 : 0) + (hasT(t, 'optimistic') ? 0.3 : 0) + (hasT(t, 'spontaneous') ? 0.4 : 0);
  const prob = probClamp(logistic(x)), take = rngFor(npc, env, 'risk', sit.key ?? '')() < prob;
  return { kind: 'risk', choice: take ? 'take' : 'decline', take, probability: r2(prob) };
}

// ---------- social vs solitude ----------
export function decideSocialPreference(npc, sit = {}, env) {
  const g = gather(npc, env.now), t = npc.profile;
  let drive = 50 + 38 * p1(g.p, 'sociability') + g.mods.socialDrive;
  for (const [tr, d] of Object.entries({ friendly: 8, shy: -10, independent: -10, homebody: -6, clingy: 8, attention_seeker: 6, work_focused: -4 })) if (hasT(t, tr)) drive += d;
  drive = clamp(drive, 0, 100);
  const prob = probClamp(logistic((drive - 50) / 18)), social = rngFor(npc, env, 'social', sit.key ?? '')() < prob;
  return { kind: 'social_preference', choice: social ? 'social' : 'solitude', probability: r2(prob), drive: Math.round(drive) };
}

// ---------- disagreement, pressure, problems (weighted choices) ----------
// sit: { severity 0-100, key }  ->  confront | avoid | concede | compromise
export function decideDisagreement(npc, sit = {}, env) {
  const g = gather(npc, env.now), p = g.p, t = npc.profile, s = ((sit.severity ?? 50) - 50) / 50, v = g.vals;
  const sc = {
    confront:   1.5 * p1(p, 'assertiveness') + 0.7 * p1(p, 'confidence') - 0.6 * p1(p, 'patience') + 0.4 * s + g.mods.confrontBias * 2 + (g.mem.grievance / 100) * 0.8
                + (hasT(t, 'blunt') ? 0.5 : 0) + (hasT(t, 'competitive') ? 0.4 : 0) + (hasT(t, 'grudge_holder') ? 0.2 : 0) - (hasT(t, 'shy') ? 0.6 : 0),
    avoid:      -1.2 * p1(p, 'assertiveness') - 0.7 * p1(p, 'confidence') + 1.2 * (v.anxious / 100) + 1.0 * (v.embarrassed / 100) + (hasT(t, 'shy', 'secretive', 'easily_embarrassed') ? 0.5 : 0) + (hasT(t, 'independent') ? 0.2 : 0),
    concede:    0.9 * p1(p, 'empathy') - 0.8 * p1(p, 'assertiveness') + 0.4 * ((g.relationship - 50) / 50) - 0.3 * s + (hasT(t, 'loyal') ? 0.3 : 0),
    compromise: 0.6 * p1(p, 'empathy') + 0.5 * p1(p, 'patience') + 0.4 * p1(p, 'emotionalControl') - 0.2 * Math.abs(p1(p, 'assertiveness')) + 0.2,
  };
  return { kind: 'disagreement', ...softmax(Object.entries(sc), rngFor(npc, env, 'disagree', sit.key ?? '')) };
}
// sit: { intensity 0-100 } -> rise | steady | snap | freeze | crumble
export function decidePressure(npc, sit = {}, env) {
  const g = gather(npc, env.now), p = g.p, t = npc.profile, L = ((sit.intensity ?? 50) / 50 - 1) + g.mods.pressureLoad;
  const sc = {
    rise:    0.8 * p1(p, 'ambition') + 0.6 * p1(p, 'riskTolerance') + 0.5 * p1(p, 'confidence') + 0.4 * p1(p, 'discipline') - 0.3 + 0.2 * L,
    steady:  0.9 * p1(p, 'emotionalControl') + 0.6 * p1(p, 'discipline') + 0.3 * p1(p, 'patience') + 0.4 - 0.3 * L,
    snap:    -1.2 * p1(p, 'emotionalControl') + 0.9 * p1(p, 'assertiveness') - 0.6 * p1(p, 'patience') + 0.5 * L + 0.6 * (g.vals.angry / 100),
    freeze:  -0.9 * p1(p, 'confidence') - 0.5 * p1(p, 'assertiveness') + 0.4 * L + 0.8 * (g.vals.anxious / 100),
    crumble: -0.9 * p1(p, 'confidence') - 0.9 * p1(p, 'emotionalControl') - 0.4 * p1(p, 'discipline') + 0.6 * L + (hasT(t, 'sensitive') ? 0.3 : 0),
  };
  return { kind: 'pressure', ...softmax(Object.entries(sc), rngFor(npc, env, 'pressure', sit.key ?? '')) };
}
// sit: { severity 0-100, solvable = true, ownFault = false } -> tackle | confront | avoid | delegate | procrastinate
export function decideProblem(npc, sit = {}, env) {
  const g = gather(npc, env.now), p = g.p, t = npc.profile, sev = (sit.severity ?? 50) / 100;
  const sc = {
    tackle:      0.8 * p1(p, 'discipline') + 0.6 * p1(p, 'ambition') + 0.4 * p1(p, 'confidence') + (sit.solvable === false ? -0.3 : 0.3),
    confront:    0.8 * p1(p, 'assertiveness') + 0.4 * p1(p, 'confidence') + (sit.ownFault ? -0.8 : 0.5) + g.mods.confrontBias,
    avoid:       -0.7 * p1(p, 'assertiveness') - 0.4 * p1(p, 'confidence') + 0.6 * sev * (1 - p1(p, 'emotionalControl')),
    delegate:    0.5 * p1(p, 'sociability') - 0.3 * p1(p, 'discipline') + 0.4 * sev + 0.3 * p1(p, 'trust') + (hasT(t, 'opportunistic') ? 0.4 : 0),
    procrastinate: -1.0 * p1(p, 'discipline') - 0.4 * p1(p, 'ambition') + 0.3 * (1 - sev) + (hasT(t, 'procrastinator') ? 0.8 : 0) + (hasT(t, 'forgetful') ? 0.3 : 0),
  };
  return { kind: 'problem', ...softmax(Object.entries(sc), rngFor(npc, env, 'problem', sit.key ?? '')) };
}

// ---------- trust ----------
// kind: kept_promise | broken_promise | honest | lied | helped | gift | betrayed | apology | rude ; magnitude 0-100 (50 = typical).
// Trusting NPCs give trust faster and lose it slower; suspicious/grudge-holding NPCs the opposite. Losing is always faster than gaining.
const TRUST_BASE = { kept_promise: 4, broken_promise: -10, honest: 3, lied: -9, helped: 4, gift: 2, betrayed: -22, apology: 2, rude: -3 };
export function trustDelta(npc, kind, magnitude = 50) {
  const base = TRUST_BASE[kind]; if (base === undefined) throw new Error('Unknown trust event ' + kind);
  const p = npc.profile.personality, t = npc.profile, m = magnitude / 50;
  if (base > 0) { let r = 0.5 + p.trust / 100; if (hasT(t, 'secretive')) r *= 0.8; if (hasT(t, 'opportunistic')) r *= 0.85; if (hasT(t, 'loyal', 'optimistic')) r *= 1.1; return r2(base * m * r); }
  let r = 1.6 - (p.trust / 100) * 0.8; if (hasT(t, 'grudge_holder')) r *= 1.3; if (hasT(t, 'optimistic')) r *= 0.9;
  return r2(base * m * r);
}

// Re-exported so callers can speak an already-decided outcome (e.g. a forgiveness choice) in the NPC's voice.
export function speak(npc, intent, outcome, sit = {}, env) {
  const g = gather(npc, env.now), { engineNpc, base } = engineCall(npc, env, {}, g);
  return renderOutcome(engineNpc, intent, outcome, { ...base, messageIndex: sit.messageIndex ?? 0 });
}
