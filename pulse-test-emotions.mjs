// Run: node pulse-test-emotions.mjs   -> emotions: baselines, decay, stimuli, cascades, expression, influence on behaviour
import { createEmotionState, emotionValues, stimulate, absence, dominant, moodOf, describe, behaviourModifiers, expression, toneBias, commShift, baselineOf, halfLifeFor, stimulusFromMemory, EMOTIONS, STIMULI } from './pulse-emotions.mjs';
import { generateProfile } from './pulse-engine.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const P = (presetId, extra = {}) => generateProfile({ seed: 'emo-' + presetId, presetId, ...extra });
const hothead = P('hothead'), stoic = P('stoic_professional'), worrier = P('worrier'), butterfly = P('social_butterfly');

section('E1. Baseline and decay');
{ const s = createEmotionState(stoic, 0), b = baselineOf(stoic);
  check(EMOTIONS.every(e => s.v[e] === b[e]), 'new state rests at baseline');
  check(b.calm > baselineOf(hothead).calm, 'composed personality has a calmer baseline');
  stimulate(s, stoic, { type: 'insulted', magnitude: 80 }, 0);
  const a0 = emotionValues(s, stoic, 0).angry, a6 = emotionValues(s, stoic, 6).angry, a48 = emotionValues(s, stoic, 48).angry;
  check(a0 > a6 && a6 > a48, `anger decays (${a0} -> ${a6} -> ${a48})`);
  check(Math.abs(a48 - b.angry) < 3, 'decays back toward baseline, not a random value');
  check(halfLifeFor(stoic, 'angry') < halfLifeFor(hothead, 'angry'), 'composed/patient NPCs cool off faster');
  check(halfLifeFor(P('hothead', { traits: ['grudge_holder'] }), 'disappointed') > halfLifeFor(P('hothead', { traits: ['blunt'] }), 'disappointed'), 'grudge holders stay disappointed longer');
  check(halfLifeFor(stoic, 'disappointed') > halfLifeFor(stoic, 'angry'), 'disappointment lingers longer than anger');
  const before = JSON.stringify(s); emotionValues(s, stoic, 100); check(JSON.stringify(s) === before, 'reading values does not mutate state'); }

section('E2. Stimuli, opposition and cascades');
{ const s = createEmotionState(worrier, 0);
  const r = stimulate(s, worrier, { type: 'gift', magnitude: 60 }, 0);
  check(r.changes.happy > 0 && r.changes.excited > 0, 'gift makes happy and excited');
  const s2 = createEmotionState(worrier, 0); stimulate(s2, worrier, { type: 'good_news', magnitude: 80 }, 0); const sadBefore = s2.v.sad;
  stimulate(s2, worrier, { type: 'bad_news', magnitude: 80 }, 0); check(s2.v.sad > sadBefore && s2.v.happy < 40, 'bad news after good news shifts the balance');
  const s3 = createEmotionState(hothead, 0); stimulate(s3, hothead, { type: 'promise_broken', magnitude: 100 }, 0); stimulate(s3, hothead, { type: 'promise_broken', magnitude: 100 }, 0);
  check(s3.v.sad > 0, 'heavy disappointment spills into sadness');
  check(EMOTIONS.every(e => s3.v[e] >= 0 && s3.v[e] <= 100), 'values stay within 0-100');
  const s4 = createEmotionState(stoic, 0); stimulate(s4, stoic, { type: 'insulted', magnitude: 90 }, 0); const ang = s4.v.angry; stimulate(s4, stoic, { type: 'reconciliation', magnitude: 80 }, 0);
  check(s4.v.angry < ang, 'reconciliation soothes anger');
  let threw = false; try { stimulate(createEmotionState(stoic, 0), stoic, { type: 'nope' }, 0); } catch { threw = true; } check(threw, 'unknown stimulus throws');
  const s5 = createEmotionState(stoic, 0), c = stimulate(s5, stoic, { type: 'dragon_attack', magnitude: 70, effects: { anxious: 30, stressed: 20 } }, 0).changes;
  check(c.anxious > 0 && c.stressed > 0, 'custom inline stimulus (effects) works');
  threw = false; try { stimulate(createEmotionState(stoic, 0), stoic, { type: 'x', effects: { hungry: 10 } }, 0); } catch { threw = true; } check(threw, 'custom stimulus with unknown emotion throws');
  const hh = createEmotionState(hothead, 0), st = createEmotionState(stoic, 0);
  stimulate(hh, hothead, { type: 'insulted' }, 0); stimulate(st, stoic, { type: 'insulted' }, 0);
  check(hh.v.angry > st.v.angry, 'reactive personality feels the same insult more'); }

section('E3. Loneliness and absence');
{ const s = createEmotionState(butterfly, 0), i = createEmotionState(P('stoic_professional', { traits: ['independent'] }), 0);
  absence(s, butterfly, 24, 24); check(s.v.lonely === baselineOf(butterfly).lonely, 'first day away is free');
  absence(s, butterfly, 120, 120); const ind = P('stoic_professional', { traits: ['independent'] }); absence(i, ind, 120, 120);
  check(s.v.lonely > i.v.lonely, 'sociable NPCs get lonelier than independent ones');
  check(s.v.lonely <= 85, 'loneliness is capped'); }

section('E4. Read-outs');
{ const s = createEmotionState(stoic, 0);
  check(dominant(s, stoic, 0).emotion === 'calm' && describe(s, stoic, 0).label === 'calm', 'resting NPC is calm');
  check(moodOf(s, stoic, 0) === 0, 'resting mood is 0 (their normal)');
  stimulate(s, stoic, { type: 'good_news', magnitude: 80 }, 0);
  check(moodOf(s, stoic, 0) > 0 && ['excited', 'happy'].includes(dominant(s, stoic, 0).emotion), 'good news lifts mood');
  check(/excited|happy/.test(describe(s, stoic, 0).label), 'label names the emotion'); }

section('E5. Expression: same emotion, different personalities');
{ check(expression(hothead, 'angry').mode === 'outburst', 'hothead: outburst');
  check(expression(stoic, 'angry').mode === 'masked', 'stoic: masked');
  check(['withdrawn', 'masked'].includes(expression(worrier, 'angry').mode), 'worrier: withdrawn');
  const h = createEmotionState(hothead, 0), st = createEmotionState(stoic, 0);
  stimulate(h, hothead, { type: 'insulted', magnitude: 90 }, 0); stimulate(st, stoic, { type: 'insulted', magnitude: 90 }, 0);
  const bh = toneBias(hothead, h, 0), bs = toneBias(stoic, st, 0);
  check((bh.blunt ?? 0) > (bs.blunt ?? 0), 'angry hothead sounds blunter');
  check((bs.formal ?? 0) > (bh.formal ?? 0), 'angry stoic sounds more formal');
  check(commShift(hothead, h, 0).emojiUsage < 0, 'anger reduces emoji'); }

section('E6. Emotion influences behaviour');
{ const calm = createEmotionState(butterfly, 0), angry = createEmotionState(butterfly, 0), lonely = createEmotionState(butterfly, 0);
  stimulate(angry, butterfly, { type: 'insulted', magnitude: 90 }, 0); absence(lonely, butterfly, 200, 200);
  const m0 = behaviourModifiers(calm, butterfly, 0), ma = behaviourModifiers(angry, butterfly, 0), ml = behaviourModifiers(lonely, butterfly, 200);
  check(ma.inviteBias < m0.inviteBias, 'angry NPC is less keen on invitations');
  check(ma.confrontBias > m0.confrontBias, 'angry NPC confronts more');
  check(ml.initiationMult > m0.initiationMult, 'lonely NPC reaches out more');
  check(ma.patiencePenalty > 0, 'anger shortens patience'); }

section('E7. Emotion from memory');
{ check(stimulusFromMemory({ kind: 'gift', importance: 50 }, 80).type === 'gift', 'remembered gift -> gift stimulus');
  check(stimulusFromMemory({ kind: 'conversation', importance: 50 }) === null, 'trivial memory kinds stir nothing');
  check(Object.keys(STIMULI).length >= 25, 'stimulus table present'); }

section('E8. Determinism');
{ const run = () => { const s = createEmotionState(worrier, 0); for (let i = 0; i < 30; i++) stimulate(s, worrier, { type: Object.keys(STIMULI)[i % 27], magnitude: 20 + i * 2 }, i * 3); return JSON.stringify(emotionValues(s, worrier, 120)); };
  check(run() === run(), 'same inputs -> same state'); }

console.log(`\n${passed} passed, ${failures} failed`);
if (failures) process.exit(1);
