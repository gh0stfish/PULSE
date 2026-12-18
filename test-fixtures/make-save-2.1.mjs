// Makes test-fixtures/save-2.1.json with PULSE 2.1. Run from a checkout of main (62f874e): node make-save-2.1.mjs <that checkout> <out.json>
import { writeFileSync } from 'node:fs';
const { Pulse } = await import(process.argv[2] + '/pulse-sdk.mjs');
const p = new Pulse({ seed: 'fixture-2.1' });
p.registerNpc({ id: 'ava', name: 'Ava', presetId: undefined, personality: { sociability: 80, empathy: 70 } });
p.registerNpc({ id: 'ben', name: 'Ben', personality: { sociability: 30, confidence: 75 } });
const steal = { type: 'stole_wallet', label: 'stealing a wallet', tags: ['crime'], morality: -80, severity: 80 };
p.react('ava', steal, { now: 5 }); p.react('ben', steal, { now: 5 });
p.interact('ava', 'greet', { now: 8 }); p.interact('ben', 'compliment', { now: 9 });
const c = p.startConversation('ava', { now: 10, threadId: p.topics('ava', { now: 10 })[0]?.threadId });
if (c?.ok) { const v = p.getConversationView('ava', { now: 10 }); if (v?.options?.[0]) p.chooseOption('ava', v.options[0].id, { now: 10 }); }
p.recordEvent('ben', { type: 'argument' }, { now: 12 });
p.tickAll({ now: 30 });
writeFileSync(process.argv[3], JSON.stringify({ note: 'A save made by PULSE 2.1 (main at 62f874e) for the 3.0 save-compatibility tests. Do not edit by hand.', state: p.exportState() }, null, 1));
console.log('ok', JSON.stringify(p.exportState()).length);
