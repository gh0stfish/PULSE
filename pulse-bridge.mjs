// PULSE bridge: drive a Pulse instance with JSON messages, so engines that are not JavaScript (Godot, Unity, Unreal, GameMaker,
// Defold, a Python server...) can use PULSE over HTTP, a pipe, a WebSocket or anything else that carries text.
//
//   request:  { id?, method: 'interact', args: ['ava', 'hangout', { now: 10, activity: 'coffee' }] }
//   response: { id, ok: true, result }  |  { id, ok: false, error: 'message' }
//   A request may also be an array (a batch); the response is then an array in the same order.
//
// Only the public, data-in/data-out methods below can be called. Nothing in this file opens a socket: see bin/pulse-server.mjs
// for a ready-made HTTP + stdio server, or call `bridge.handle(...)` from your own transport.

export const BRIDGE_METHODS = Object.freeze([
  'setWorld', 'getWorld', 'checkAction', 'allowedActions', 'checkLine',
  'registerNpc', 'removeNpc', 'hasNpc', 'npcIds', 'getNpc', 'setRelationship', 'setCircumstances', 'setFlags', 'drainEvents',
  'clockInfo', 'describeContent', 'playerOptions', 'playerLine',
  'react', 'reactAll', 'opinionOf', 'setAttitudes', 'attitudes',
  'interact', 'decide',
  'topics', 'startConversation', 'currentConversation', 'getConversationView', 'chooseOption', 'endConversation',
  'updateEmotion', 'getEmotion', 'recordEvent', 'tick', 'tickAll',
  'pollInitiations', 'inspectInitiation', 'openInitiation', 'pendingInitiation',
  'observe', 'inform', 'believe', 'beliefs', 'setPerson', 'people',
  'intentions', 'intend', 'cancelIntention', 'reportOutcome', 'learning',
  'recall', 'facts', 'remember', 'memorySummary', 'explain',
  'exportNpc', 'importNpc', 'exportState', 'importState',
]);
const ALLOWED = new Set(BRIDGE_METHODS);

export function handleRequest(pulse, req) {
  const id = req && typeof req === 'object' && 'id' in req ? req.id : null;
  try {
    if (!req || typeof req !== 'object' || Array.isArray(req)) throw new Error('request must be an object { method, args }');
    if (typeof req.method !== 'string') throw new Error('request needs a `method` (string)');
    if (req.method === 'ping') return { id, ok: true, result: 'pong' };
    if (req.method === 'methods') return { id, ok: true, result: [...BRIDGE_METHODS] };
    if (!ALLOWED.has(req.method)) throw new Error(`unknown method ${req.method}`);
    const args = req.args ?? [];
    if (!Array.isArray(args)) throw new Error('`args` must be an array');
    const result = pulse[req.method](...args);
    return { id, ok: true, result: result === undefined ? null : JSON.parse(JSON.stringify(result)) };
  } catch (e) {
    return { id, ok: false, error: e?.message ?? String(e) };
  }
}

export function createBridge(pulse) {
  const handle = (req) => (Array.isArray(req) ? req.map(r => handleRequest(pulse, r)) : handleRequest(pulse, req));
  return {
    pulse,
    handle,
    // Text in, text out: one JSON request (or batch) per call. Malformed JSON gives an error response, never a throw.
    handleText(text) {
      let req; try { req = JSON.parse(text); } catch (e) { return JSON.stringify({ id: null, ok: false, error: 'invalid JSON: ' + e.message }); }
      return JSON.stringify(handle(req));
    },
  };
}
