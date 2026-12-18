// Run: node pulse-test-docs.mjs   -> the documentation matches the code: methods, files, events, options, runnable snippets
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Pulse, BRIDGE_METHODS, definePack } from './pulse-index.mjs';
import { GAME_EVENT_TYPES } from './pulse-effects.mjs';

let failures = 0, passed = 0;
const check = (ok, msg) => { if (ok) passed++; else { failures++; console.log('  FAIL:', msg); } };
const section = (t) => console.log(`\n== ${t} ==`);
const dir = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(dir, f), 'utf8');
const docs = Object.fromEntries(['README.md', 'API.md', 'INTEGRATING.md', 'MIGRATION.md'].map(f => [f, read(f)]));
const source = readdirSync(dir).filter(f => f.endsWith('.mjs') && !f.startsWith('pulse-test')).map(read).join('\n') + read('packs/hyperton.mjs') + read('examples/fantasy-tavern-pack.mjs');
const methods = new Set(Object.getOwnPropertyNames(Pulse.prototype));

section('Docs1. Every documented pulse.method() exists');
{ for (const [f, text] of Object.entries(docs)) {
    const used = new Set([...text.matchAll(/\bpulse2?\.([a-zA-Z_]+)\(/g)].map(m => m[1]));
    for (const m of used) check(methods.has(m), `${f}: pulse.${m}() exists`);
  }
  for (const m of BRIDGE_METHODS) check(methods.has(m) && !m.startsWith('_'), `bridge method ${m} is a public SDK method`);
  const apiText = docs['API.md'];
  for (const m of methods) if (!m.startsWith('_') && m !== 'constructor') check(apiText.includes(m), `API.md mentions ${m}`); }

section('Docs2. Every file the docs point to exists');
{ const files = new Set(); for (const text of Object.values(docs)) for (const m of text.matchAll(/`((?:[\w-]+\/)*[\w-]+\.(?:mjs|md|gd))`/g)) files.add(m[1]);
  for (const f of files) if (!/your|my-|save\.json/.test(f)) check(existsSync(join(dir, f)) || existsSync(join(dir, 'examples', f)) || existsSync(join(dir, 'packs', f)), `${f} exists`); }

section('Docs3. Events and event types are real');
{ const tableTypes = [...docs['API.md'].split('## 10. Events')[1].split('##')[0].matchAll(/^\| `([a-z_]+)`/gm)].map(m => m[1]);
  check(tableTypes.length >= 10, 'events table parsed');
  for (const t of tableTypes) check(source.includes(`'${t}'`) || source.includes(`"${t}"`) || source.includes(`type: '${t}'`), `event ${t} is emitted somewhere`);
  const eventTable = docs['API.md'].split('`recordEvent(id, event, { now })`')[1].split('## 7.')[0];
  for (const t of GAME_EVENT_TYPES) check(eventTable.includes('`' + t + '`'), `recordEvent type ${t} is documented`); }

section('Docs4. Documented constructor options are read by the code');
{ const opts = [...docs['API.md'].split('## Constructor')[1].split('## 1.')[0].matchAll(/^\| `(\w+)`/gm)].map(m => m[1]);
  const sdk = read('pulse-sdk.mjs'); for (const o of opts) check(sdk.includes('options.' + o), `option ${o} is used`); }

section('Docs5. Snippets run');
{ // README tour, made concrete
  const pulse = new Pulse({ seed: 'my-game' });
  pulse.registerNpc({ id: 'ava', name: 'Ava', presetId: 'social_butterfly', relationship: 60 });
  const reply = pulse.interact('ava', 'hangout', { now: 14, activity: 'coffee' });
  check(typeof reply.outcome === 'string', 'README tour: interact');
  check(pulse.recordEvent('ava', { type: 'gift', item: 'scarf', value: 'major' }, { now: 15 }).memoryIds.length === 1, 'README tour: recordEvent');
  const townStanding = -20, pickedLock = { type: 'picked_lock', label: 'picking a lock', tags: ['crime'], morality: -40, severity: 40 };
  ['joe', 'mo'].forEach(id => pulse.registerNpc({ id }));
  check(typeof pulse.react('ava', pickedLock, { now: 10, lines: 1, context: { crowd: townStanding } }).reaction === 'string', 'README tour: react');
  check(pulse.reactAll(['ava', 'joe', 'mo'], pickedLock, { now: 10, lines: 1 }).length === 3, 'README tour: reactAll');
  pulse.removeNpc('joe'); pulse.removeNpc('mo');
  check(Array.isArray(pulse.pollInitiations({ now: 40 })) && pulse.exportState().npcs.length === 1, 'README tour: poll + save');
  const myGame = definePack({ id: 'my-rpg', activities: { dice: { tags: ['social'], risk: 30, social: 70, phrase: 'play dice at the tavern' } },
    stimuli: { dragon_sighting: { anxious: 26, stressed: 14 } }, lines: { greet: { warm: { neutral: ['Well met, friend!'] } } } });
  const p2 = new Pulse({ seed: 'my-rpg', packs: [myGame], time: { hoursPerDay: 24 } }); p2.registerNpc({ id: 'x' });
  check(p2.interact('x', 'hangout', { now: 14, activity: 'dice' }).outcome, 'README pack snippet');
  // INTEGRATING space-station pack (threads/patches/sharedNodes elided in the doc)
  const station = definePack({ id: 'space-station',
    actions: { vented_airlock: { label: 'venting an airlock', tags: ['violence', 'daring'], morality: -70, severity: 80 }, fixed_reactor: { label: 'fixing the reactor', tags: ['hard_work'], morality: 50, severity: 60 } },
    reactionLinesByTag: { violence: { fearful: { neutral: ['Not the airlock, not the airlock...'] } } },
    activities: { zero_g: { tags: ['active', 'adventure'], risk: 55, social: 40, phrase: 'float around in the zero-g lounge' }, hydro: { tags: ['outdoor', 'casual'], risk: 5, social: 45, phrase: 'walk through the hydroponics deck' } },
    removeActivities: ['hike', 'rooftop'], stimuli: { hull_breach_alarm: { anxious: 30, stressed: 20 } },
    lines: { greet: { warm: { neutral: ['Hey! Good to see a friendly face on this rock.'] } } }, timePhrases: { tonight: ['after shift change'] },
    presets: [{ id: 'grizzled_engineer', sliders: { discipline: 85, patience: 30, humour: 60 }, traits: ['blunt', 'work_focused'] }],
    traits: { claustrophobic: { category: 'Emotional', leans: { confidence: -.3 }, toneBoost: { shy: 8 } } } });
  const p3 = new Pulse({ packs: [station] }); p3.registerNpc({ id: 'eng', presetId: 'grizzled_engineer' });
  check(p3.react('eng', 'vented_airlock', { now: 2, lines: 1, force: true }).lines.length === 1, 'INTEGRATING pack actions');
  check(p3.recordEvent('eng', { type: 'hull_breach_alarm' }, { now: 1 }).emotionChanges.anxious > 0, 'INTEGRATING pack snippet');
  const p4 = new Pulse({ time: { hoursPerDay: 20, slots: [{ id: 'morning', from: 4, to: 9 }, { id: 'afternoon', from: 9, to: 14 }, { id: 'evening', from: 14, to: 18 }], fallbackSlot: 'night', quietSlots: ['night'] } });
  check(p4.clockInfo({ now: 25 }).slot === 'morning', 'INTEGRATING clock snippet'); }

section('Docs6. The API.md 3.0 snippets run as written, and say what they return');
{ const block = (heading) => { const part = docs['API.md'].split(/\n## /).find(x => x.startsWith(heading)); return /```js\n([\s\S]*?)```/.exec(part)?.[1]; };
  const run = (code, setup) => { const pulse = new Pulse({ seed: 'docs' }); setup?.(pulse);
    try { new Function('pulse', 'now', code)(pulse, 5); return { pulse, ok: true }; } catch (e) { console.log('   ', e.message); return { pulse, ok: false }; } };
  const w = block('14.'), b = block('15.');
  check(w && b, 'API.md sections 14 and 15 each have a code block');
  const r14 = run(w, (p) => p.registerNpc({ id: 'mara' }));
  check(r14.ok, 'section 14 snippet runs');
  check(r14.pulse.checkAction('seek', { target: 'player' }).rule === 'canStartConversations' && r14.pulse.checkLine('Damn, nice car.').match === 'damn', 'section 14: the results its comments give');
  const r15 = run(b, (p) => { p.registerNpc({ id: 'rose' }); p.registerNpc({ id: 'bisi', people: { rose: { trust: 70 } } }); p.registerNpc({ id: 'mara' }); });
  check(r15.ok, 'section 15 snippet runs');
  const bl = r15.pulse.beliefs('bisi', { subject: 'player', relation: 'owns' })[0];
  check(bl && Math.abs(bl.confidence - (0.9 + 0.1 * 0.28)) < 1e-9, 'section 15: bisi saw it (0.9), then heard it at weight 0.4 x trust 70 = 0.28, as the comment says');
  check(r15.pulse.beliefs('mara', { lockedOnly: true }).length === 1 && JSON.stringify(r15.pulse.people('bisi').rose) === JSON.stringify({ trust: 70, closeness: 60, tie: 'friend' }), 'section 15: locked fact and people as shown');
  const s16 = block('16.');
  check(!!s16, 'API.md section 16 has a code block');
  const r16 = run(s16, (p) => { p.registerNpc({ id: 'rose', people: { bisi: { closeness: 70, tie: 'friend' } } }); p.registerNpc({ id: 'bisi' }); });
  check(r16.ok, 'section 16 snippet runs');
  check(r16.pulse.intentions('rose', { status: 'cancelled' }).length === 1 && r16.pulse.intentions('rose', { status: 'all' }).every(i => i.status !== 'pending' || i.action !== 'confront'), 'section 16: the scripted intention is cancelled as shown');
  const s17 = block('17.');
  check(!!s17, 'API.md section 17 has a code block');
  const r17 = run(s17, (p) => { p.registerNpc({ id: 'bo', personality: { assertiveness: 90, confidence: 85, impulsiveness: 10, empathy: 60, discipline: 30 }, traits: [], people: { carl: { closeness: 80, tie: 'friend' } } }); p.registerNpc({ id: 'carl' }); });
  check(r17.ok, 'section 17 snippet runs');
  { const L = r17.pulse.learning('bo'), done = r17.pulse.intentions('bo', { status: 'done' })[0];
    check(done?.action === 'confront' && done.id === 'i1' && done.outcome?.r === -0.545 && done.outcome.reported === true, 'section 17: bo confronted (i1) and the failure gave r = -0.545, as the comment says');
    check(L.outcomes === 1 && L.rbar === -0.0545 && L.actions.confront.size < 0.0669 && L.actions.confront.size > 0.066 && JSON.stringify(L.drift) === JSON.stringify({ assertiveness: -0.5 }), 'section 17: learning() as shown, then the next day: weights 1% smaller, assertiveness drifted down 0.5'); } }

console.log(`\n${passed} passed, ${failures} failed`);
if (failures) process.exit(1);
