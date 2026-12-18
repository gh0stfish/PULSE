#!/usr/bin/env node
// PULSE server: exposes one Pulse instance over local HTTP or stdin/stdout, so any engine can use it.
//
//   node bin/pulse-server.mjs [--port 7777] [--host 127.0.0.1] [--seed my-game] [--pack hyperton] [--pack ./my-pack.mjs]
//                             [--hours-per-day 24] [--world world.json] [--load save.json] [--stdio]
//
// HTTP:  POST /rpc  body = { id, method, args } or a batch array  ->  { id, ok, result | error }
//        GET  /health -> { ok: true, version, packs, npcs }
// stdio: one JSON request per line on stdin, one JSON response per line on stdout (good for a child process / pipe).
//
// The server binds to 127.0.0.1 by default and has no authentication: it is meant to run next to the game, not on the internet.

import http from 'node:http';
import readline from 'node:readline';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Pulse, PULSE_VERSION } from '../pulse-sdk.mjs';
import { createBridge } from '../pulse-bridge.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2), opt = { port: 7777, host: '127.0.0.1', seed: 'pulse', packs: [], stdio: false, load: null, world: null, hoursPerDay: 24 };
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = () => { const x = args[++i]; if (x === undefined) { console.error(`missing value for ${a}`); process.exit(2); } return x; };
  if (a === '--port') opt.port = Number(v()); else if (a === '--host') opt.host = v(); else if (a === '--seed') opt.seed = v();
  else if (a === '--pack') opt.packs.push(v()); else if (a === '--stdio') opt.stdio = true; else if (a === '--load') opt.load = v();
  else if (a === '--hours-per-day') opt.hoursPerDay = Number(v()); else if (a === '--world') opt.world = v();
  else if (a === '--help' || a === '-h') { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 13).map(l => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }
  else { console.error(`unknown option ${a} (try --help)`); process.exit(2); }
}

async function loadPack(name) {
  const builtin = join(here, '..', 'packs', name.endsWith('.mjs') ? name : name + '.mjs');
  const file = existsSync(resolve(name)) ? resolve(name) : builtin;
  if (!existsSync(file)) throw new Error(`pack not found: ${name}`);
  const mod = await import(pathToFileURL(file).href);
  return mod.default ?? mod.pack;
}

const packs = [];
for (const p of opt.packs) packs.push(await loadPack(p));
const pulse = new Pulse({ seed: opt.seed, packs, time: { hoursPerDay: opt.hoursPerDay }, world: opt.world ? JSON.parse(readFileSync(opt.world, 'utf8')) : undefined });
if (opt.load) pulse.importState(JSON.parse(readFileSync(opt.load, 'utf8')));
const bridge = createBridge(pulse);
const log = (...m) => console.error('[pulse]', ...m);   // logs go to stderr so stdout stays clean for stdio mode

if (opt.stdio) {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => { if (line.trim()) process.stdout.write(bridge.handleText(line) + '\n'); });
  log(`PULSE ${PULSE_VERSION} ready on stdio (packs: ${pulse.content.packs.join(', ') || 'none'})`);
} else {
  const server = http.createServer((req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true, version: PULSE_VERSION, packs: pulse.content.packs, npcs: pulse.npcIds().length });
    if (req.method !== 'POST' || req.url !== '/rpc') return send(404, { ok: false, error: 'use POST /rpc or GET /health' });
    let body = ''; req.setEncoding('utf8');
    req.on('data', (c) => { body += c; if (body.length > 5e6) { send(413, { ok: false, error: 'request too large' }); req.destroy(); } });
    req.on('end', () => { if (!res.writableEnded) send(200, bridge.handleText(body)); });
  });
  server.listen(opt.port, opt.host, () => log(`PULSE ${PULSE_VERSION} listening on http://${opt.host}:${server.address().port}/rpc (packs: ${pulse.content.packs.join(', ') || 'none'})`));
}
