// Run: node pulse-test-sdk.mjs   -> the Pulse SDK: registration, interactions, events, persistence, determinism, migration
import { Pulse, generateProfile, migrateProfile } from './pulse-index.mjs';
import hyperton from './packs/hyperton.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const throws = (fn) => { try { fn(); return false; } catch { return true; } };
const jsonSafe = (v) => JSON.stringify(JSON.parse(JSON.stringify(v))) === JSON.stringify(v);

section('S1. Registration');
{ const p = new Pulse({ seed: 'sdk' });
  const a = p.registerNpc({ id: 'ava', name: 'Ava', presetId: 'social_butterfly', relationship: 60 });
  check(a.id === 'ava' && a.name === 'Ava' && a.relationship.value === 60 && a.memoryCount === 0, 'snapshot returned');
  check(throws(() => p.registerNpc({ id: 'ava' })), 'duplicate id throws');
  check(throws(() => p.registerNpc({})), 'missing id throws');
  check(throws(() => p.getNpc('nobody')), 'unknown npc throws');
  check(throws(() => p.interact('ava', 'hangout', {})), 'missing now throws');
  check(throws(() => p.interact('ava', 'dance', { now: 1 })), 'unknown intent throws');
  p.registerNpc({ id: 'gen', seed: 'npc_007' });
  check(JSON.stringify(p.getNpc('gen').profile) === JSON.stringify(generateProfile({ seed: 'npc_007' })), 'registerNpc({ seed }) = generateProfile({ seed })');
  const snap = p.getNpc('ava'); snap.relationship.value = 0; check(p.getNpc('ava').relationship.value === 60, 'snapshots are copies');
  p.setCircumstances('ava', { badDay: true }); check(p.getNpc('ava').circumstances.badDay === true, 'circumstances set');
  p.setCircumstances('ava', { badDay: false }); check(!('badDay' in p.getNpc('ava').circumstances), 'circumstances cleared with false');
  check(p.removeNpc('gen') && !p.hasNpc('gen'), 'removeNpc'); }

section('S2. Interactions, events, explanation');
{ const p = new Pulse({ seed: 'sdk' }); p.registerNpc({ id: 'ava', presetId: 'social_butterfly', relationship: 85 });
  let accepted = null; for (let d = 0; d < 20 && !accepted; d++) { const r = p.interact('ava', 'hangout', { now: d * 24 + 14, activity: 'coffee' }); if (r.outcome === 'accept') accepted = r; }
  check(accepted && accepted.events[0].type === 'plan_agreed' && accepted.events[0].activity === 'coffee', 'accepted hangout emits plan_agreed');
  check(p.drainEvents().some(e => e.type === 'plan_agreed') && p.drainEvents().length === 0, 'events are queued and drained once');
  const r = p.interact('ava', 'compliment', { now: 500 });
  check(r.text && r.effects && r.emotion.label && r.explanation && jsonSafe(r), 'interact result is complete and JSON-safe');
  const ap = p.interact('ava', 'apologise', { now: 501, severity: 40, sincerity: 90 }); check(['forgive', 'partial', 'withhold'].includes(ap.explanation.forgiveness.choice), 'apology decided');
  check(['take', 'decline'].includes(p.decide('ava', 'risk', { risk: 60, reward: 70 }, { now: 502 }).choice), 'decide() works');
  check(throws(() => p.decide('ava', 'juggle', {}, { now: 1 })), 'unknown decision throws');
  const ex = p.explain('ava', { now: 503 }); check(typeof ex.relationship === 'number' && ex.modifiers && ex.memory, 'explain() exposes the numbers');
  check(p.recall('ava', { now: 503, limit: 50 }).length >= 3, 'interactions are remembered'); }

section('S3. Conversations through the SDK');
{ const p = new Pulse({ seed: 'sdk' }); p.registerNpc({ id: 'ben', presetId: 'gentle_giant', relationship: 70 });
  const v = p.startConversation('ben', { now: 14, threadId: 'rough_day' }); check(v.ok && v.options.length, 'start');
  const r = p.chooseOption('ben', v.options[0].id, { now: 14 }); check(r.ok, 'choose');
  check(p.currentConversation('ben')?.threadId === 'rough_day', 'current conversation');
  const i = p.interact('ben', 'greet', { now: 15 }); check(i.closedConversation === 'rough_day' && p.currentConversation('ben') === null, 'a direct interaction closes the open conversation');
  const auto = p.startConversation('ben', { now: 100 }); check(auto.ok && auto.threadId, 'PULSE can pick a topic');
  p.endConversation('ben', { now: 100 }); check(p.drainEvents().filter(e => e.type === 'conversation_ended').length === 2, 'ended conversations emit events');
  check(p.topics('ben', { now: 200 }).length > 3, 'topics menu'); }

section('S4. Initiation through the SDK');
{ const p = new Pulse({ seed: 'sdk', initiationRate: 0.2 }); p.registerNpc({ id: 'cara', presetId: 'social_butterfly', relationship: 75 });
  let got = []; for (let h = 0; h < 72 && !got.length; h++) got = p.pollInitiations({ now: h });
  check(got.length === 1 && got[0].preview?.text, `NPC reaches out with a preview ("${got[0]?.preview?.text}")`);
  check(p.pendingInitiation('cara')?.threadId === got[0].threadId, 'pending recorded');
  const v = p.openInitiation('cara', { now: got[0].at + 1 }); check(v.ok && v.initiator === 'npc', 'opening it starts the NPC-led conversation');
  check(p.pendingInitiation('cara') === null, 'opening counts as answering');
  const insp = p.inspectInitiation('cara', { now: got[0].at + 2 }); check(insp.limits && insp.blocked, 'inspectInitiation explains'); }

section('S5. Time passing: loneliness and expired promises');
{ const p = new Pulse({ seed: 'sdk' }); p.registerNpc({ id: 'dev', presetId: 'social_butterfly' });
  p.interact('dev', 'greet', { now: 0 });
  const pr = p.recordEvent('dev', { type: 'promise_made', text: 'bring snacks', dueAt: 10, importance: 'moderate' }, { now: 1 });
  const t = p.tick('dev', { now: 200 }); check(t.brokenPromises.length === 1 && p.drainEvents().some(e => e.type === 'promise_expired' && e.promiseId === pr.promiseId), 'overdue promise expires with an event');
  check(p.getEmotion('dev', { now: 200 }).values.lonely > 5, 'absence makes them lonely'); }

section('S6. Save and load');
{ const mkPulse = () => new Pulse({ seed: 'save', packs: [hyperton] });
  const a = mkPulse(); a.registerNpc({ id: 'eli', presetId: 'free_spirit', relationship: 70 }); a.registerNpc({ id: 'fay', presetId: 'worrier' });
  a.interact('eli', 'hangout', { now: 5, activity: 'sparring' }); a.recordEvent('fay', { type: 'gift', item: 'scarf', value: 'major' }, { now: 6 });
  a.startConversation('eli', { now: 7, threadId: 'hero_news' });
  const save = JSON.parse(JSON.stringify(a.exportState()));
  check(save.packs.includes('hyperton') && save.npcs.length === 2, 'save records packs and NPCs');
  const b = mkPulse(); b.importState(save);
  check(JSON.stringify(b.exportState()) === JSON.stringify(a.exportState()), 'round trip is lossless');
  const ra = a.chooseOption('eli', 'a', { now: 8 }), rb = b.chooseOption('eli', 'a', { now: 8 });
  check(JSON.stringify(ra) === JSON.stringify(rb), 'behaviour identical after load (mid-conversation)');
  check(JSON.stringify(a.interact('fay', 'greet', { now: 30 })) === JSON.stringify(b.interact('fay', 'greet', { now: 30 })), 'interactions identical after load');
  check(throws(() => new Pulse({ seed: 'save' }).importState(save)), 'loading a save without its packs is refused with a clear error');
  const one = a.exportNpc('fay'), c = new Pulse({ seed: 'save', packs: [hyperton] }); c.importNpc(one);
  check(c.recall('fay', { now: 7, tags: ['gift'] })[0]?.summary.includes('scarf'), 'single NPC export/import keeps memories');
  check(throws(() => c.importNpc(one)) && !throws(() => c.importNpc(one, { replace: true })), 'importNpc refuses duplicates unless replace'); }

section('S7. Migration from PULSE 1');
{ const old = [{ id: 'npc_001', name: 'Ava', pulse: generateProfile({ seed: 'npc_001' }) }, { id: 'npc_002', name: 'Ben', pulse: generateProfile({ seed: 'npc_002' }) }];
  const p = new Pulse({ seed: 'legacy' }); check(p.importState({ npcs: old }).length === 2, 'PULSE 1 records import');
  check(JSON.stringify(p.getNpc('npc_001').profile) === JSON.stringify(old[0].pulse), 'valid v1 profile adopted unchanged');
  const q = new Pulse({ seed: 'legacy' }); q.registerNpc({ id: 'x', pulse: old[1].pulse }); check(JSON.stringify(q.getNpc('x').profile) === JSON.stringify(old[1].pulse), 'registerNpc({ pulse }) adopts unchanged');
  const broken = { presetId: 'hothead', personality: { sociability: 140, empathy: '?', humour: 33.6 }, traits: ['blunt', 'not_a_trait'] };
  const fixed = migrateProfile(broken, { seed: 'b' });
  check(fixed.personality.sociability === 100 && fixed.personality.empathy === 50 && fixed.personality.humour === 34 && fixed.personality.trust === 50, 'sliders repaired');
  check(fixed.traits.join() === 'blunt' && Object.keys(fixed.communication).length === 8, 'unknown traits dropped, communication derived');
  check(JSON.stringify(migrateProfile(broken, { seed: 'b' })) === JSON.stringify(fixed), 'repair is deterministic');
  const partial = { stateVersion: 1, id: 'z', profile: old[0].pulse, relationship: { value: 77 } };
  const r = new Pulse().importNpc(partial); check(r.relationship.value === 77 && r.initiation.sentToday === 0 && r.conversation.log.length === 0, 'older saves get missing fields filled'); }

section('S8. Determinism');
{ const run = (seed) => { const p = new Pulse({ seed }); for (const [id, pre] of [['a', 'social_butterfly'], ['b', 'hothead'], ['c', 'worrier']]) p.registerNpc({ id, presetId: pre, relationship: 60 });
    const out = []; for (let h = 0; h < 120; h += 3) { out.push(p.pollInitiations({ now: h })); out.push(p.interact(['a', 'b', 'c'][h % 3], ['greet', 'hangout', 'tease', 'favour'][h % 4], { now: h, activity: 'coffee' })); }
    return JSON.stringify(out) + JSON.stringify(p.exportState()); };
  check(run('d1') === run('d1'), 'same seed + inputs -> identical');
  check(run('d1') !== run('d2'), 'different seeds differ'); }

console.log(`\n${passed} passed, ${failures} failed`);
if (failures) process.exit(1);
