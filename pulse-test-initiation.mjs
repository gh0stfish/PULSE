// Run: node pulse-test-initiation.mjs   -> NPC-initiated contact: frequency, caps, cooldowns, slots, unanswered handling, reasons
import { InitiationPlanner } from './pulse-initiation.mjs';
import { createNpcState } from './pulse-state.mjs';
import { stimulate, absence } from './pulse-emotions.mjs';
import { makeClock } from './pulse-time.mjs';
import { PRESETS } from './pulse-data.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const mk = (id, presetId, rel = 65, extra = {}) => createNpcState({ id, presetId, relationship: rel, ...extra });

// Simulate `days` days of hourly polling. answer: 'always' | 'never'.
function simulate({ days = 14, answer = 'always', presets = PRESETS.slice(0, 6).map(p => p.id), planner = new InitiationPlanner({ seed: 'sim' }) } = {}) {
  const npcs = presets.map((p, i) => mk('n' + i + '_' + p, p, 65)), per = Object.fromEntries(npcs.map(n => [n.id, []]));
  for (let h = 0; h < days * 24; h++) {
    for (const init of planner.poll(npcs, { now: h })) {
      per[init.npcId].push(init);
      if (answer === 'always') { const n = npcs.find(x => x.id === init.npcId); planner.markAnswered(n); n.contact.lastAt = h; n.memory.recordConversation({ threadId: init.threadId, now: h, result: 'good' }); }
    }
  }
  return { npcs, per };
}

section('I1. Frequency depends on personality, and stays polite');
{ const { per } = simulate({ answer: 'always' });
  const rates = Object.fromEntries(Object.entries(per).map(([id, l]) => [id, l.length / 14]));
  console.log(Object.entries(rates).map(([id, r]) => `${id.padEnd(26)} ${r.toFixed(2)}/day`).join('\n'));
  const social = Object.entries(rates).find(([id]) => id.includes('social_butterfly'))[1], quiet = Object.entries(rates).find(([id]) => id.includes('quiet_thinker'))[1];
  check(social > quiet, 'social NPC reaches out more than a quiet one');
  check(Object.values(rates).every(r => r > 0), 'everybody reaches out sometimes');
  let maxDay = 0; for (const l of Object.values(per)) { const byDay = {}; for (const i of l) byDay[Math.floor(i.at / 24)] = (byDay[Math.floor(i.at / 24)] ?? 0) + 1; maxDay = Math.max(maxDay, ...Object.values(byDay), 0); }
  check(maxDay <= 3, `never more than 3 per NPC per day (max ${maxDay})`);
  const all = Object.values(per).flat(); check(all.every(i => i.slot !== 'night'), 'no contact at night');
  check(all.every(i => Array.isArray(i.reasons) && i.reasons.length > 0), 'every contact says why'); }

section('I2. Unanswered messages: one nudge, then silence');
{ const { per } = simulate({ answer: 'never' });
  for (const [id, l] of Object.entries(per)) {
    const conv = l.filter(i => i.kind === 'conversation').length, nudges = l.filter(i => i.kind === 'nudge').length;
    check(conv <= 2 && nudges <= 2 && l.length <= 4, `${id}: ignored player gets few messages (${conv} conversations, ${nudges} nudges)`);
  }
  const p = new InitiationPlanner({ seed: 'x' }), n = mk('u', 'social_butterfly');
  p.commit(n, { npcId: 'u', threadId: 'bored', kind: 'conversation', at: 10 }); check(n.initiation.pending && n.initiation.unanswered === 1, 'commit records a pending message');
  p.markAnswered(n); check(n.initiation.pending === null && n.initiation.unanswered === 0, 'answering clears it'); }

section('I3. Caps, gaps and cooldowns');
{ const p = new InitiationPlanner({ seed: 'cap', rate: 50 }), n = mk('c', 'social_butterfly'), lim = p.limits(n);
  check(lim.dailyCap >= 1 && lim.dailyCap <= 3 && lim.minGapHours >= 4 && lim.minGapHours <= 12, 'limits derived from personality');
  const first = p.evaluate(n, { now: 14 }); check(first && first.kind === 'conversation', 'eager planner initiates');
  p.commit(n, first); p.markAnswered(n);
  check(p.evaluate(n, { now: 15 }) === null, 'minimum gap respected');
  const c = p.analyseThread(n, first.threadId, { now: 16 }, (await import('./pulse-decisions.mjs')).gather(n, 16));
  check(c.ok === false && c.blocked === 'cooldown', 'the same thread is on cooldown');
  const g = new InitiationPlanner({ seed: 'g', rate: 50, globalMaxPerDay: 2 }), crowd = PRESETS.map((pr, i) => mk('g' + i, pr.id));
  check(g.poll(crowd, { now: 14 }).length <= 2, 'global daily cap across NPCs'); }

section('I4. Availability and time slots');
{ const p = new InitiationPlanner({ seed: 'av', rate: 50 }), n = mk('a', 'social_butterfly');
  check(p.evaluate(n, { now: 14, availability: 'sleeping' }) === null, 'sleeping NPCs do not initiate');
  check(p.evaluate(n, { now: 14, availability: { a: 'busy' } }) === null, 'per-NPC availability map');
  check(p.evaluate(n, { now: 14, availability: () => 'busy' }) === null, 'availability function');
  check(p.evaluate(n, { now: 2 }) === null, 'night is quiet by default');
  check(p.slotOf({ now: 7 }) === 'morning' && p.slotOf({ now: 13 }) === 'afternoon' && p.slotOf({ now: 20 }) === 'evening' && p.slotOf({ now: 23.5 }) === 'night', 'default slots');
  const c = p.candidates(n, { now: 9 }); check(c.blocked.weekend_plans === 'slot', 'thread slot restrictions apply');
  n.conversation.active = { id: 'x' }; check(p.evaluate(n, { now: 14 }) === null, 'not while in a conversation'); }

section('I5. Custom clock (any day length)');
{ const clock = makeClock({ hoursPerDay: 10, slots: [{ id: 'morning', from: 2, to: 4 }, { id: 'afternoon', from: 4, to: 6 }, { id: 'evening', from: 6, to: 8 }] });
  const p = new InitiationPlanner({ seed: 'clk', clock, rate: 50 }), n = mk('k', 'social_butterfly');
  check(p.slotOf({ now: 13 }) === 'morning' && p.slotOf({ now: 19 }) === 'night', '10-hour day slots');
  check(p.evaluate(n, { now: 9 }) === null, 'night of a 10-hour day is quiet');
  let got = 0; const npcs = [n]; for (let h = 0; h < 100; h++) got += p.poll(npcs, { now: h }).length;
  check(got > 0, 'NPCs still initiate on a 10-hour day');
  const custom = makeClock({ quietSlots: [] }), q = new InitiationPlanner({ seed: 'q', clock: custom, rate: 50 });
  check(q.stateOf(n, { now: 2 }) === 'free', 'quiet hours can be turned off'); }

section('I6. Emotion, memory and circumstances pick the topic');
{ const p = new InitiationPlanner({ seed: 'why' });
  const lonely = mk('lon', 'social_butterfly', 70); absence(lonely.emotions, lonely.profile, 240, 240);
  const cl = p.candidates(lonely, { now: 254 }).candidates.map(c => c.threadId); check(cl.slice(0, 3).includes('miss_you'), `a lonely NPC wants to say "miss you" (top 3: ${cl.slice(0, 3)})`);
  check(p.candidates(mk('fine', 'social_butterfly', 70), { now: 14 }).blocked.miss_you === 'emotion:lonely', 'an NPC who is not lonely does not');
  const hurt = mk('hurt', 'hothead', 60); hurt.memory.recordConflict({ topic: 'money', severity: 'major', now: 0 }); stimulate(hurt.emotions, hurt.profile, { type: 'conflict', magnitude: 90 }, 1);
  const ch = p.candidates(hurt, { now: 14 }).candidates; check(ch[0]?.threadId === 'confront', `an angry NPC with a fresh argument wants to confront (top: ${ch[0]?.threadId})`);
  const kind = mk('kind', 'gentle_giant', 55); kind.memory.recordConflict({ topic: 'money', now: 0 });
  check(p.candidates(kind, { now: 40 }).candidates.some(c => c.threadId === 'npc_apology'), 'an empathic NPC may apologise first');
  const amb = mk('amb', 'hustler', 60);
  check(p.candidates(amb, { now: 14 }).blocked.opportunity === 'circumstance', 'opportunity needs the circumstance');
  amb.circumstances.hasOpportunity = { job: 'courier' };
  const ca = p.candidates(amb, { now: 14 }).candidates; check(ca[0]?.threadId === 'opportunity', `with an opportunity, an ambitious NPC calls about it (top: ${ca[0]?.threadId})`);
  check(ca[0].reasons.some(([r]) => r.startsWith('circumstance:')), 'reasons name the circumstance'); }

section('I7. Exclusions and determinism');
{ const p = new InitiationPlanner({ seed: 'ex', excludeCategories: ['affection'], excludeThreads: ['bored'] }), n = mk('e', 'social_butterfly', 80);
  const ids = p.candidates(n, { now: 14 }).candidates.map(c => c.threadId);
  check(!ids.includes('thinking_of_you') && !ids.includes('bored'), 'excluded threads and categories never initiate');
  const run = () => JSON.stringify(simulate({ days: 5, planner: new InitiationPlanner({ seed: 'det' }) }).per);
  check(run() === run(), 'same seed and inputs -> same initiations'); }

console.log(`\n${passed} passed, ${failures} failed`);
if (failures) process.exit(1);
