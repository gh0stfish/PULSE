// Run: node pulse-test-decisions.mjs   -> decisions (personality -> actions), styles (style <-> tone), effects (lasting consequences)
import { createNpcState } from './pulse-state.mjs';
import { decideInvitation, decideRequest, reactSocial, decideForgiveness, decideRisk, decideSocialPreference, decideDisagreement, decidePressure, decideProblem, trustDelta, gather, effectiveProfile, probClamp } from './pulse-decisions.mjs';
import { STYLES, STYLE_IDS, evaluateStyle, styleTendencies, toneToStyles, styleToTone, describeCompatibility, consequenceOf } from './pulse-styles.mjs';
import { applyInteraction, applyStyleConsequence, applyApology, applyGameEvent, shiftRelationship } from './pulse-effects.mjs';
import { stimulate } from './pulse-emotions.mjs';
import { createContent } from './pulse-content.mjs';
import { PRESETS } from './pulse-data.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const env = (now = 10, extra = {}) => ({ now, seed: 'dec', ...extra });
const npc = (presetId, extra = {}) => createNpcState({ id: 'n_' + presetId + (extra.suffix ?? ''), presetId, ...extra });
const rate = (fn, n = 120) => { let k = 0; for (let d = 0; d < n; d++) if (fn(d)) k++; return k / n; };

section('D1. Archetypes behave differently, nothing is impossible');
{ const arche = PRESETS.slice(0, 8).map(p => p.id), out = {};
  for (const a of arche) {
    const n = npc(a);
    out[a] = { party: rate(d => decideInvitation(n, { activity: 'party' }, env(10, { day: d })).outcome === 'accept'),
      risk: rate(d => decideRisk(n, { risk: 70, reward: 60 }, env(10, { day: d })).take),
      confront: rate(d => decideDisagreement(n, { severity: 60 }, env(10, { day: d })).choice === 'confront'),
      social: rate(d => decideSocialPreference(n, {}, env(10, { day: d })).choice === 'social') };
  }
  console.log(Object.entries(out).map(([a, r]) => `${a.padEnd(20)} party ${r.party.toFixed(2)} risk ${r.risk.toFixed(2)} confront ${r.confront.toFixed(2)} social ${r.social.toFixed(2)}`).join('\n'));
  check(out.social_butterfly.party > out.quiet_thinker.party, 'butterfly accepts parties more than quiet thinker');
  check(out.free_spirit.risk > out.worrier.risk, 'free spirit takes more risks than worrier');
  check(out.walking_commentary.confront > out.gentle_giant.confront, 'assertive NPC confronts more than gentle giant');
  check(out.social_butterfly.social > out.quiet_thinker.social, 'butterfly prefers company');
  check(Object.values(out).every(r => r.risk > 0 && r.risk < 1 && r.social > 0 && r.social < 1), 'no archetype is certain about risk or company');
}

section('D2. Determinism: re-asking cannot re-roll');
{ const n = npc('free_spirit');
  check(JSON.stringify(decideInvitation(n, { activity: 'hike' }, env(10))) === JSON.stringify(decideInvitation(n, { activity: 'hike' }, env(11))), 'same day, same answer');
  check(decideRisk(n, { risk: 50, key: 'a' }, env(10)).probability === decideRisk(n, { risk: 50, key: 'b' }, env(10)).probability, 'keys change the roll, not the probability');
  const days = new Set(); for (let d = 1; d < 40; d++) days.add(decideProblem(n, { severity: 50 }, env(10, { day: d })).choice); check(days.size > 1, 'different days can differ');
  check(probClamp(5) === 0.96 && probClamp(-5) === 0.04, 'probabilities are clamped'); }

section('D3. Memory, emotion and relationship feed decisions');
{ const a = npc('gentle_giant', { suffix: 'a' }), b = npc('gentle_giant', { suffix: 'a' });
  b.memory.recordConflict({ topic: 'x', severity: 'major', now: 0 }); b.memory.recordConflict({ topic: 'y', severity: 'major', now: 1 });
  check(gather(b, 5).relationship < gather(a, 5).relationship, 'grievance lowers the effective relationship');
  check(decideForgiveness(b, { severity: 50 }, env(5)).probability < decideForgiveness(a, { severity: 50 }, env(5)).probability, 'unresolved conflicts make forgiveness harder');
  const c = npc('social_butterfly', { suffix: 'c' }), d = npc('social_butterfly', { suffix: 'c' });
  stimulate(d.emotions, d.profile, { type: 'insulted', magnitude: 100 }, 0);
  check(decideInvitation(d, { activity: 'coffee' }, env(0)).bias < decideInvitation(c, { activity: 'coffee' }, env(0)).bias, 'anger lowers willingness');
  check(effectiveProfile(d, 0).personality.patience < d.profile.personality.patience, 'effective copy loses patience');
  check(d.profile.personality.patience === c.profile.personality.patience, 'stored personality is never changed');
  const r = reactSocial(c, 'greet', {}, env(0)); check(typeof r.outcome === 'string', 'social reaction works');
  check(decideRequest(c, { size: 'large' }, env(0)).kind === 'request', 'favour request works');
  check(['rise', 'steady', 'snap', 'freeze', 'crumble'].includes(decidePressure(c, { intensity: 80 }, env(0)).choice), 'pressure decision works'); }

section('D4. Trust moves asymmetrically');
{ const trusting = npc('social_butterfly'), wary = npc('hustler', { traits: ['grudge_holder'] });
  check(trustDelta(trusting, 'helped') > trustDelta(wary, 'helped'), 'trusting NPCs give trust faster');
  check(trustDelta(wary, 'lied') < trustDelta(trusting, 'lied'), 'grudge holders lose trust faster');
  check(Math.abs(trustDelta(trusting, 'broken_promise')) > trustDelta(trusting, 'kept_promise'), 'losing trust is faster than earning it');
  let threw = false; try { trustDelta(trusting, 'nope'); } catch { threw = true; } check(threw, 'unknown trust event throws'); }

section('D5. Styles <-> tones compatibility');
{ check(STYLE_IDS.length === 11 && STYLE_IDS.includes('blunt') && STYLE_IDS.includes('pushy'), '11 styles incl. blunt and pushy');
  check(toneToStyles('playful')[0] === 'funny', 'playful tone maps to funny first');
  check(styleToTone('supportive').warm === 1, 'supportive sounds warm');
  const t = styleTendencies(npc('walking_commentary').profile); check(t.teasing > styleTendencies(npc('worrier').profile).teasing, 'sarcastic NPC teases more than a worrier');
  check(typeof describeCompatibility(npc('hustler').profile).favouredStyle === 'string', 'compatibility description');
  const playful = npc('walking_commentary'), sensitive = npc('worrier');
  const avg = (n, style) => { let s = 0; for (let i = 0; i < 30; i++) s += evaluateStyle(n.profile, style, { seed: 's', step: i }).score; return s / 30; };
  check(avg(playful, 'teasing') > avg(sensitive, 'teasing'), 'teasing lands better on a playful NPC than a sensitive one');
  const sadCtx = { emotions: { sad: 80 }, seed: 's' }, calmCtx = { emotions: {}, seed: 's' };
  check(evaluateStyle(sensitive.profile, 'supportive', sadCtx).score > evaluateStyle(sensitive.profile, 'supportive', calmCtx).score, 'support matters more when sad');
  check(evaluateStyle(playful.profile, 'funny', { emotions: { angry: 90 }, seed: 's' }).score < evaluateStyle(playful.profile, 'funny', calmCtx).score, 'jokes land worse on an angry NPC');
  check(evaluateStyle(playful.profile, 'pushy', { relationship: 90, seed: 's' }).score > evaluateStyle(playful.profile, 'pushy', { relationship: 20, seed: 's' }).score, 'pushiness tolerated more from friends');
  let threw = false; try { evaluateStyle(playful.profile, 'yodel'); } catch { threw = true; } check(threw, 'unknown style throws');
  check(consequenceOf('honest', 'good', 6).trust > 0 && consequenceOf('dismissive', 'bad', -8).relationship < 0, 'consequences have the right sign'); }

section('D6. Effects: interactions and conversation choices');
{ const n = npc('social_butterfly', { suffix: 'e' }); const rel0 = n.relationship.value;
  const fx = applyInteraction(n, 'hangout', { outcome: 'accept' }, 5);
  check(n.relationship.value > rel0 && fx.memoryIds.length === 1 && n.contact.lastAt === 5, 'accepted hangout: closer, remembered, in touch');
  const fx2 = applyInteraction(n, 'tease', { outcome: 'cold' }, 6); check(fx2.relationshipDelta < 0 && fx2.emotionChanges.embarrassed > 0, 'hurtful tease stings');
  const ev = { style: 'supportive', reaction: 'good', score: 9 }; const sc = applyStyleConsequence(n, ev, 7, 'rough_day');
  check(sc.relationshipDelta > 0 && n.memory.get(sc.memoryIds[0]).tags.includes('rough_day'), 'good style choice remembered with its thread');
  const ap = applyApology(n, 'forgive', 80, 8); check(ap.trustDelta > 0, 'forgiven apology restores some trust');
  check(shiftRelationship(n, 500) <= 100 && n.relationship.value === 100, 'relationship clamped'); }

section('D7. Effects: game events');
{ const n = npc('gentle_giant', { suffix: 'g' });
  const g = applyGameEvent(n, { type: 'gift', item: 'book', value: 'major' }, 1); check(g.relationshipDelta > 0 && g.emotionChanges.happy > 0, 'gift: warmer and happier');
  const p = applyGameEvent(n, { type: 'promise_made', text: 'help me move', importance: 'major', dueAt: 20 }, 2); check(typeof p.promiseId === 'string', 'promise returns an id');
  const before = n.relationship.trust; const b = applyGameEvent(n, { type: 'promise_broken', promiseId: p.promiseId }, 30);
  check(b.trustDelta < 0 && n.relationship.trust < before && n.memory.aggregate(30).betrayals === 1, 'breaking a major promise is a betrayal');
  const a = applyGameEvent(n, { type: 'argument', topic: 'money', severity: 'major' }, 31); check(typeof a.conflictId === 'string' && n.memory.unresolvedConflicts().length === 1, 'argument creates a conflict');
  applyGameEvent(n, { type: 'reconciliation' }, 40); check(n.memory.unresolvedConflicts().length === 0, 'reconciliation resolves it');
  applyGameEvent(n, { type: 'learn_fact', key: 'favourite_food', value: 'ramen' }, 41); check(n.memory.getFact('favourite_food') === 'ramen', 'learn_fact stores a fact');
  const s = applyGameEvent(n, { type: 'shared_activity', activity: 'hike', enjoyment: 80 }, 42); check(s.relationshipDelta > 0, 'enjoyed shared activity');
  const c = applyGameEvent(n, { type: 'custom', stimulus: { effects: { excited: 20 } }, memory: { kind: 'positive', summary: 'Won the tournament together', importance: 'moderate' }, relationship: 2 }, 43);
  check(c.emotionChanges.excited > 0 && c.memoryIds.length === 1 && c.relationshipDelta > 0, 'custom event: emotion + memory + relationship');
  const content = createContent([{ id: 't', stimuli: { dragon_attack: { anxious: 25, stressed: 15 } } }]);
  const d = applyGameEvent(n, { type: 'dragon_attack', magnitude: 70 }, 44, { stimuli: content.stimuli }); check(d.emotionChanges.anxious > 0, 'pack stimulus usable as an event type');
  let threw = false; try { applyGameEvent(n, { type: 'nope' }, 45); } catch { threw = true; } check(threw, 'unknown event type throws'); }

console.log(`\n${passed} passed, ${failures} failed`);
if (failures) process.exit(1);
