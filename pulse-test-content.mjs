// Run: node pulse-test-content.mjs   -> game-agnostic layer: content packs, custom clock, JSON bridge, HTTP and stdio server
import { Pulse, definePack, createContent, BASE_CONTENT, makeClock, createBridge, validateLibrary, respond, generateProfile } from './pulse-index.mjs';
import hyperton from './packs/hyperton.mjs';
import tavern from './examples/fantasy-tavern-pack.mjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const throwsMsg = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
const dir = dirname(fileURLToPath(import.meta.url));

section('P1. Pack validation gives clear errors');
{ check(throwsMsg(() => definePack({}), /id/), 'id required');
  check(throwsMsg(() => definePack({ id: 'x', colour: 1 }), /unknown field "colour"/), 'unknown field named');
  check(throwsMsg(() => definePack({ id: 'x', activities: { fish: { tags: [], risk: 10, social: 10 } } }), /phrase/), 'activity needs a phrase');
  check(throwsMsg(() => definePack({ id: 'x', activities: { fish: { tags: [], risk: 300, social: 10, phrase: 'fish' } } }), /0-100/), 'activity ranges checked');
  check(throwsMsg(() => definePack({ id: 'x', stimuli: { scared: { terrified: 20 } } }), /unknown emotion "terrified"/), 'stimulus emotions checked');
  check(throwsMsg(() => definePack({ id: 'x', lines: { greet: { warm: { grumpy: ['hi'] } } } }), /unknown tone/), 'line tones checked');
  check(throwsMsg(() => createContent([{ id: 'x', threadPatches: { nope: { chain: {} } } }]), /no such thread/), 'patching a missing thread fails');
  const brokenThread = { id: 'x', threads: [{ id: 'bad', category: 'small_talk', entry: { player: 'a' }, nodes: { a: { say: { neutral: ['hi'] }, options: [{ id: '1', text: ['x'], style: 'curious', next: 'missing' }] } } }] };
  check(throwsMsg(() => new Pulse({ packs: [brokenThread] }), /broken threads/), 'Pulse refuses content with broken threads'); }

section('P2. Packs add, replace and remove content without touching the core');
{ const C = createContent([tavern]);
  check(C.activities.dice && C.activityPhrases.dice && !BASE_CONTENT.activities.dice, 'activity added on a copy only');
  check(!C.activities.rooftop && BASE_CONTENT.activities.rooftop, 'activity removed on a copy only');
  const R = createContent([{ id: 'r', removeActivities: ['movie'] }]);
  check(R.sharedNodes._make_plans.options.length === 3 && BASE_CONTENT.sharedNodes._make_plans.options.length === 4, 'removing an activity drops the options that propose it');
  check(C.sharedNodes._make_plans.options.map(o => o.activity).join() === 'dice,archery,feast', 'packs can replace shared nodes');
  check(C.threads.harvest_festival && C.presets.some(p => p.id === 'grumpy_blacksmith') && C.traits.superstitious, 'threads, presets, traits added');
  check(validateLibrary(C).errors.length === 0, 'library with pack still valid');
  const prof = generateProfile({ seed: 'smith', presetId: 'grumpy_blacksmith', content: C });
  check(prof.presetId === 'grumpy_blacksmith', 'pack preset generates profiles');
  const r = respond({ id: 'smith', pulse: prof }, 'greet', { content: C, relationship: 90, mood: 10 });
  const all = Object.values(C.responses.greet).flatMap(t => Object.values(t).flat());
  check(all.includes(r.text.replace(/ \S+$/u, '')) || all.includes(r.text), 'replies come from the pack-adjusted library');
  check(C.responses.greet.warm.neutral.some(l => /Well met/.test(l)), 'pack lines replace library cells');
  check(throwsMsg(() => respond({ id: 'smith', pulse: prof }, 'hangout', { activity: 'dice' }), /Unknown activity dice/), 'pack activity is unknown without the pack'); }

section('P3. A full game loop on pack content');
{ const p = new Pulse({ seed: 'tavern', packs: [tavern] });
  p.registerNpc({ id: 'brom', name: 'Brom', presetId: 'grumpy_blacksmith', relationship: 70 });
  const u = p.updateEmotion('brom', { type: 'dragon_sighting', magnitude: 80 }, { now: 10 }); check(u.changes.anxious > 0, 'pack stimulus through updateEmotion');
  const ev = p.recordEvent('brom', { type: 'dragon_sighting', magnitude: 60 }, { now: 11 }); check(ev.emotionChanges.anxious > 0, 'pack stimulus through recordEvent');
  const v = p.startConversation('brom', { now: 14, threadId: 'harvest_festival' }); check(v.ok && /festival/i.test(v.npcText), 'pack thread runs through the SDK');
  check(p.describeContent().packs.includes('fantasy-tavern') && p.describeContent().customStimuli.includes('dragon_sighting'), 'describeContent');
  check(p.playerLine('hangout', { activity: 'dice' }).includes('dice'), 'player lines use pack activity phrases'); }

section('P4. Custom clock through the SDK');
{ const p = new Pulse({ time: { hoursPerDay: 30, slots: [{ id: 'morning', from: 5, to: 12 }, { id: 'afternoon', from: 12, to: 20 }, { id: 'evening', from: 20, to: 27 }] } });
  const c = p.clockInfo({ now: 65 }); check(c.day === 3 && c.hour === 5 && c.slot === 'morning', `30-hour days: ${JSON.stringify(c)}`);
  check(p.clockInfo({ now: 28 }).quiet === true, 'uncovered hours fall into the quiet slot');
  check(throwsMsg(() => makeClock({ hoursPerDay: 10, slots: [{ id: 'm', from: 5, to: 12 }] }), /from < to <= hoursPerDay/), 'bad slots rejected'); }

section('P5. JSON bridge');
{ const b = createBridge(new Pulse({ seed: 'br' }));
  const r1 = b.handle({ id: 1, method: 'registerNpc', args: [{ id: 'ava', presetId: 'social_butterfly' }] }); check(r1.ok && r1.id === 1 && r1.result.id === 'ava', 'call succeeds');
  const r2 = b.handle({ id: 2, method: 'interact', args: ['ava', 'greet', { now: 10 }] }); check(r2.ok && typeof r2.result.outcome === 'string', 'interact over the bridge');
  const r3 = b.handle({ id: 3, method: 'interact', args: ['nobody', 'greet', { now: 10 }] }); check(!r3.ok && /Unknown NPC/.test(r3.error), 'errors come back as data');
  check(!b.handle({ method: 'constructor' }).ok && !b.handle({ method: '_npc', args: ['ava'] }).ok, 'only public methods callable');
  const batch = b.handle([{ id: 'a', method: 'ping' }, { id: 'b', method: 'npcIds' }]); check(batch.length === 2 && batch[0].result === 'pong' && batch[1].result[0] === 'ava', 'batches');
  check(JSON.parse(b.handleText('{oops')).ok === false, 'malformed JSON handled');
  check(b.handle({ method: 'methods' }).result.includes('pollInitiations'), 'method list'); }

section('P6. Server: HTTP and stdio');
const server = join(dir, 'bin', 'pulse-server.mjs');
await new Promise((resolve) => {
  const child = spawn(process.execPath, [server, '--port', '0', '--pack', 'hyperton', '--seed', 'srv'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let buf = '', done = false;
  const finish = (ok, msg) => { if (done) return; done = true; check(ok, msg); child.kill(); resolve(); };
  setTimeout(() => finish(false, 'HTTP server did not start in time'), 8000);
  child.stderr.on('data', async (d) => {
    buf += d; const m = /listening on (http:\/\/[^\s]+\/rpc)/.exec(buf); if (!m || done) return;
    try {
      const url = m[1], call = async (body) => (await fetch(url, { method: 'POST', body: JSON.stringify(body) })).json();
      const health = await (await fetch(url.replace('/rpc', '/health'))).json(); check(health.ok && health.packs.includes('hyperton'), 'GET /health');
      await call({ id: 1, method: 'registerNpc', args: [{ id: 'ava' }] });
      const r = await call({ id: 2, method: 'interact', args: ['ava', 'hangout', { now: 14, activity: 'patrol_ride' }] });
      finish(r.ok && r.id === 2 && typeof r.result.outcome === 'string', 'POST /rpc with a pack activity');
    } catch (e) { finish(false, 'HTTP error ' + e.message); }
  });
});
await new Promise((resolve) => {
  const child = spawn(process.execPath, [server, '--stdio'], { stdio: ['pipe', 'pipe', 'ignore'] });
  let out = '', done = false;
  const finish = (ok, msg) => { if (done) return; done = true; check(ok, msg); child.kill(); resolve(); };
  setTimeout(() => finish(false, 'stdio server did not answer in time'), 8000);
  child.stdout.on('data', (d) => { out += d; const lines = out.trim().split('\n'); if (lines.length >= 2) { const r = lines.map(l => JSON.parse(l)); finish(r[0].ok && r[1].ok && r[1].result.length === 1, 'stdio: one JSON request per line'); } });
  child.stdin.write(JSON.stringify({ id: 1, method: 'registerNpc', args: [{ id: 'ben' }] }) + '\n' + JSON.stringify({ id: 2, method: 'npcIds' }) + '\n');
});

section('P7. Hyperton pack reproduces the original build');
{ const H = createContent([hyperton]);
  check(H.activities.sparring && H.activities.patrol_ride && H.threads.hero_news, 'original setting content available');
  check(BASE_CONTENT.threads._make_plans === undefined && !JSON.stringify(BASE_CONTENT.sharedNodes).includes('sparring'), 'core shared nodes are setting-neutral'); }

console.log(`\n${passed} passed, ${failures} failed`);
if (failures) process.exit(1);
