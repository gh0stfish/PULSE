// PULSE conversation manager: runs the authored conversation threads against a live NPC.
//
// It selects/starts threads, shows the right node in the NPC's current voice, evaluates the player's choice using the NPC's
// personality + emotions + relationship + memories, follows branches, applies consequences (relationship, trust, emotion, memory),
// ends conversations, and returns GAME EVENTS (plan_agreed, favour_granted, ...) for the host to act on. It never executes gameplay.
//
// The manager is stateless: all conversation progress lives in `npc.conversation` (plain data, saved with the NPC), so a conversation
// can be saved and resumed mid-way. All text, activities and threads come from a content object (pulse-content.mjs), so a game's
// content packs are used automatically.
//
// env (host-supplied, every call): { now (game hours), availabilityState?: 'free'|'working'|'busy'|'sleeping', slot?: 'morning'|'afternoon'|'evening'|'night',
//                                    availability?: engine availability {now, proposed, suggestedSlot}, day?, nonce? }

import { BASE_CONTENT, createContent } from './pulse-content.mjs';
import { TUNING } from './pulse-data.mjs';
import { toneScores, makeRng, fillPlaceholders } from './pulse-engine.mjs';
import { gather, effectiveProfile, decideInvitation, decideRequest } from './pulse-decisions.mjs';
import { toneBias, dominant, stimulusFromMemory, stimulate } from './pulse-emotions.mjs';
import { evaluateStyle, STYLE_IDS } from './pulse-styles.mjs';
import { applyInteraction, applyStyleConsequence, applyGameEvent, shiftRelationship, feel } from './pulse-effects.mjs';

const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));

// The core threads + PULSE 2 extras (+ any packs), with extra initiation metadata merged in. Kept for compatibility; prefer createContent().
export function buildThreadLibrary({ includeExtras = true, packs = [] } = {}) { return createContent(packs, { includeExtras }).threads; }

const UNAVAILABLE = new Set(['sleeping', 'busy']);
const LIGHT_CATEGORIES = new Set(['small_talk', 'plans', 'affection']);   // a thread can override with `light: true|false`
const PLAN_SLOT = { morning: 'later_today', afternoon: 'later_today', evening: 'tonight', night: 'tomorrow' };
export const MAX_STEPS = 24;

// What happens (beyond the generic good/neutral/bad effects) when specific threads end. Data-driven so it is easy to extend.
export const END_HOOKS = {
  confront:        { good: [['reconcile']], bad: [['argument', 'moderate']], neutral: [['feel', 'apology_received', 15]] },
  npc_apology:     { good: [['reconcile']], neutral: [['feel', 'apology_received', 20]], bad: [['feel', 'conversation_bad', 25]] },
  rough_day:       { good: [['feel', 'comforted', 60]] },
  good_news:       { good: [['feel', 'good_news', 25]] },
  thinking_of_you: { good: [['feel', 'comforted', 40]] },
  miss_you:        { good: [['feel', 'comforted', 55]] },
  favour_ask:      { good: [['favour', 'small']] },
};

// The conversational move of a 2.1 thread line (conflict threads: 'confront'), so move rules apply to conversations too.
export const LINE_MOVES = Object.freeze({ open: 'greet', reply: 'answer', close: 'farewell', remark: 'remark' });
const PLAYER_VOICE = Object.freeze({ ts: {} });   // the player's own lines are not NPC speech, so the world's line rules skip them

export class ConversationManager {
  // options: { content?, threads? (override the content's threads), seed, excludeThreads, excludeCategories, endHooks? }
  constructor({ content = BASE_CONTENT, threads = null, shared = null, seed = 'pulse', excludeThreads = [], excludeCategories = [], endHooks = {} } = {}) {
    this.content = content; this.threads = threads ?? content.threads; this.shared = shared ?? content.sharedNodes; this.seed = seed;
    this.excludeThreads = new Set(excludeThreads); this.excludeCategories = new Set(excludeCategories);
    this.endHooks = { ...END_HOOKS, ...endHooks };
  }

  // ---------- plumbing ----------
  thread(id) { const t = this.threads[id]; return t && !this.excludeThreads.has(id) && !this.excludeCategories.has(t.category) ? t : null; }
  threadIds() { return Object.keys(this.threads).filter(id => this.thread(id)); }
  _node(thread, id) { return thread.nodes[id] ?? this.shared[id] ?? null; }
  _env(env) { return { now: env.now, seed: this.seed, availability: env.availability, day: env.day, nonce: env.nonce, content: this.content }; }
  _rng(npc, conv, label) { return makeRng(`conv|${this.seed}|${conv.id}|${conv.nodeId}|${conv.step}|${label}`); }
  _voice(npc, env) {   // tone scores for this NPC right now: personality + relationship + emotional expression
    const g = gather(npc, env.now), prof = effectiveProfile(npc, env.now, g), ts = toneScores(prof, g.relationship, this.content), b = toneBias(npc.profile, npc.emotions, env.now);
    for (const [t, v] of Object.entries(b)) if (t in ts) ts[t] = clamp(ts[t] + v);
    return { ts, g };
  }
  _fill(text, vars) {
    const C = this.content;
    return fillPlaceholders(text, {
      activity: vars.activity ? (C.activityPhrases[vars.activity] ?? vars.activity) : C.defaults.activity,
      altActivity: vars.counterActivity ? (C.activityPhrases[vars.counterActivity] ?? vars.counterActivity) : C.defaults.altActivity,
      time: C.timePhrases[vars.slot]?.[0] ?? C.defaults.time,
      item: vars.item ?? 'gift', text: vars.text ?? '', topic: vars.topic ?? 'it',
    });
  }
  // Pick a tone variant (weighted by this NPC's voice) and a line within it. `meta` = { threadId, part: open|reply|close|remark }
  // describes the line for the world's line rules (lineGate), which see its move and tags, not only its text.
  _say(sayObj, voice, rng, vars, meta = null) {
    const tones = Object.keys(sayObj).filter(t => sayObj[t]?.length);
    const ws = tones.map(t => [t, Math.pow(Math.max(1, voice.ts[t] ?? 40) / 100, TUNING.toneSharpness)]), tot = ws.reduce((a, [, w]) => a + w, 0);
    let x = rng() * tot, tone = ws[ws.length - 1][0]; for (const [t, w] of ws) { x -= w; if (x <= 0) { tone = t; break; } }
    const lines = sayObj[tone], text = this._fill(lines[Math.floor(rng() * lines.length)], vars);
    return { tone, text: voice !== PLAYER_VOICE ? this._gate(text, tone, meta) : text };
  }
  // The world's line rules (lineGate, set by the SDK) on one NPC line, with its move and tags.
  _gate(text, tone, meta) {
    if (!this.lineGate || text == null) return text;
    const t = meta?.threadId ? this.threads[meta.threadId] : null, part = meta?.part ?? 'reply';
    const move = t?.category === 'conflict' && part !== 'close' && part !== 'remark' ? 'confront' : LINE_MOVES[part];
    const tags = [tone && `tone:${tone}`, t && `category:${t.category}`, meta?.threadId && `thread:${meta.threadId}`, meta?.intent && `intent:${meta.intent}`].filter(Boolean);
    return this.lineGate(text, { move, tags });
  }
  chooseActivity(npc, rng) {   // the activity an NPC proposes: social/risk fit, tag preferences, a little randomness
    const p = npc.profile.personality, tr = npc.profile.traits, ws = Object.entries(this.content.activities).map(([id, a]) => {
      let s = 2 - Math.abs(a.social - p.sociability) / 50 - Math.abs(a.risk - p.riskTolerance) / 50;
      if (tr.includes('homebody') && a.tags.includes('home')) s += 1; if (tr.includes('fitness_enthusiast') && a.tags.includes('active')) s += 1;
      if (tr.includes('night_owl') && a.tags.includes('night')) s += 0.8; if (tr.includes('thrill_seeker') && a.tags.includes('adventure')) s += 1;
      return [id, Math.exp(s)]; });
    const tot = ws.reduce((a, [, w]) => a + w, 0); let x = rng() * tot; for (const [id, w] of ws) { x -= w; if (x <= 0) return id; } return ws[0][0];
  }

  // ---------- eligibility ----------
  // Why can't (or shouldn't) this conversation happen now? initiator: 'player' | 'npc'.
  eligibility(npc, threadId, env, initiator = 'player') {
    const t = this.thread(threadId); if (!t) return { ok: false, reason: 'unknown_or_excluded_thread' };
    if (npc.conversation.active) return { ok: false, reason: 'already_in_conversation' };
    if (UNAVAILABLE.has(env.availabilityState ?? 'free')) return { ok: false, reason: 'npc_unavailable' };
    if (!t.entry?.[initiator]) return { ok: false, reason: 'no_entry_for_initiator' };
    const g = gather(npc, env.now), rel = g.relationship, ini = t.initiate ?? {};
    if (initiator === 'player') { if (rel < (t.playerTopic?.minRel ?? 0)) return { ok: false, reason: 'relationship_too_low' }; }
    else {
      let maxRel = ini.maxRel ?? 101; for (const [cond, v] of Object.entries(ini.maxRelWhen ?? {})) if (this._condition(npc, cond, env.now)) maxRel = Math.max(maxRel, v);
      if (rel < (ini.minRel ?? 0) || rel > maxRel) return { ok: false, reason: 'relationship_out_of_range' };
    }
    const window = initiator === 'npc' ? (ini.cooldownHours ?? 24) : Math.min(ini.cooldownHours ? ini.cooldownHours / 2 : 24, 36);
    if (npc.memory.topicRecent(threadId, env.now, window)) return { ok: false, reason: 'recently_discussed' };
    // Social sensitivity: nobody wants light chatter in the middle of a fight.
    const d = dominant(npc.emotions, npc.profile, env.now);
    if ((t.light ?? LIGHT_CATEGORIES.has(t.category)) && (g.mem.grievance >= 40 || (d.emotion === 'angry' && d.intensity >= 65))) return { ok: false, reason: 'inappropriate_now' };
    return { ok: true };
  }
  _condition(npc, cond, now) {
    if (cond === 'unresolvedConflict') return npc.memory.unresolvedConflicts().length > 0;
    if (cond === 'brokenPromise') return npc.memory.aggregate(now).brokenPromises > 0;
    return false;
  }
  // The topics a player can raise with this NPC right now (for a "talk about..." menu).
  topics(npc, env) {
    return this.threadIds().filter(id => this.thread(id).playerTopic).map(id => { const t = this.thread(id), e = this.eligibility(npc, id, env, 'player');
      return { threadId: id, label: t.playerTopic.label, category: t.category, ok: e.ok, reason: e.reason ?? null }; });
  }

  // ---------- start ----------
  start(npc, threadId, env, { initiator = 'player', fromInitiation = false } = {}) {
    const t = this.thread(threadId); const e = this.eligibility(npc, threadId, env, initiator);
    if (!e.ok && !(fromInitiation && e.reason === 'recently_discussed')) return { ok: false, reason: e.reason };
    const seq = npc.conversation.seq + 1, entry = t.entry[initiator];
    const conv = { id: `${npc.id}#${seq}`, threadId, nodeId: entry, initiator, startedAt: env.now, step: 0, history: [], vars: { slot: PLAN_SLOT[env.slot] ?? 'tonight' }, lastReply: null, remarked: false };
    if (t.proposeActivity) conv.vars.activity = this.chooseActivity(npc, this._rng(npc, conv, 'activity'));
    npc.conversation.seq = seq; npc.conversation.active = conv; npc.contact.lastAt = env.now;   // any conversation = the player is in touch
    const view = this.render(npc, env);
    if (initiator === 'player' && t.playerTopic) view.playerLine = this._say({ neutral: t.playerTopic.lines }, PLAYER_VOICE, this._rng(npc, conv, 'opener'), conv.vars).text;
    return view;
  }
  // The NPC's opening line for a thread without starting it (used for NPC-initiated message previews).
  preview(npc, threadId, env, initiator = 'npc') {
    const t = this.thread(threadId); if (!t || !t.entry[initiator]) return null;
    const conv = { id: `${npc.id}#${npc.conversation.seq + 1}`, threadId, nodeId: t.entry[initiator], step: 0, vars: { slot: PLAN_SLOT[env.slot] ?? 'tonight' } };
    if (t.proposeActivity) conv.vars.activity = this.chooseActivity(npc, this._rng(npc, conv, 'activity'));
    const node = this._node(t, conv.nodeId); if (!node?.say) return null;
    return this._say(node.say, this._voice(npc, env), this._rng(npc, conv, 'say'), conv.vars, { threadId, part: initiator === 'npc' ? 'open' : 'reply' });
  }

  current(npc) { return npc.conversation.active; }

  // A saved conversation whose thread was later removed (pack changed) is dropped instead of crashing.
  _live(npc) {
    const conv = npc.conversation.active; if (!conv) return null;
    const t = this.threads[conv.threadId]; if (t && this._node(t, conv.nodeId)) return { conv, t };
    npc.conversation.active = null; return null;
  }

  // ---------- render ----------
  render(npc, env) {
    const live = this._live(npc); if (!live) return { ok: false, reason: 'no_active_conversation' };
    const { conv, t } = live, node = this._node(t, conv.nodeId), voice = this._voice(npc, env);
    let npcText = null, tone = null;
    if (node.say) { const s = this._say(node.say, voice, this._rng(npc, conv, 'say'), conv.vars, { threadId: conv.threadId, part: conv.step === 0 && conv.initiator === 'npc' ? 'open' : 'reply' }); npcText = s.text; tone = s.tone; }
    else if (conv.lastReply?.text) { npcText = conv.lastReply.text; tone = conv.lastReply.tone; }
    const view = { ok: true, ended: false, conversationId: conv.id, threadId: conv.threadId, nodeId: conv.nodeId, initiator: conv.initiator, step: conv.step, speaker: 'npc', npcText, tone, remark: null, options: [], events: [] };
    if (conv.step === 0 && !conv.remarked) { view.remark = this._remark(npc, t, conv, voice, env); conv.remarked = true; }
    for (const o of node.options ?? []) {
      if (!this._requires(npc, o.requires, env)) continue;
      const vars = { ...conv.vars, ...(o.activity ? { activity: o.activity } : {}) };
      view.options.push({ id: o.id, text: this._fill(o.text[Math.floor(this._rng(npc, conv, 'opt' + o.id)() * o.text.length)], vars), style: o.style, intent: o.intent ?? null });
    }
    return view;
  }
  _requires(npc, req, env) {   // option gating: { rel: [min,max], flag, notFlag, trait }
    if (!req) return true; const rel = gather(npc, env.now).relationship;
    if (req.rel && (rel < req.rel[0] || rel > req.rel[1])) return false;
    if (req.flag && !npc.flags[req.flag]) return false; if (req.notFlag && npc.flags[req.notFlag]) return false;
    if (req.trait && ![].concat(req.trait).some(tr => npc.profile.traits.includes(tr))) return false;
    return true;
  }
  // NPCs sometimes refer to something they remember (a gift, a broken promise, a shared hike...). At most one remark per conversation.
  _remark(npc, thread, conv, voice, env) {
    const R = this.content.remarks, rng = this._rng(npc, conv, 'remark'); if (rng() > 0.15 + (npc.profile.communication.messageLength / 100) * 0.3) return null;
    const preferred = thread.category === 'conflict' ? ['conflict', 'promise_broken', 'reconciliation'] : null;
    const cands = npc.memory.recall({ now: env.now, kinds: preferred ?? Object.keys(R), limit: 6, minStrength: 35 })
      .filter(r => r.memory.importance >= 40 && env.now - (r.memory.data.lastRemarkAt ?? -1e9) > 72 && R[r.memory.kind]);
    if (!cands.length) return null;
    const m = cands[0].memory; m.data.lastRemarkAt = env.now; npc.memory.reinforce(m.id, env.now, 8);
    const st = stimulusFromMemory(m, cands[0].strength); if (st && ['promise_broken', 'conflict'].includes(st.type)) stimulate(npc.emotions, npc.profile, { type: st.type, magnitude: st.magnitude * 0.25 }, env.now);
    const vars = { item: m.data.item, text: m.data.text, activity: m.data.activity ? this.content.activityPhrases[m.data.activity] ?? m.data.activity : undefined };
    const say = Object.fromEntries(Object.entries(R[m.kind]).map(([k, v]) => [k, [v]]));
    const s = this._say(say, voice, rng, vars, { threadId: conv.threadId, part: 'remark' }); return { memoryId: m.id, kind: m.kind, text: s.text };
  }

  // ---------- choose ----------
  choose(npc, optionId, env) {
    const live = this._live(npc); if (!live) return { ok: false, reason: 'no_active_conversation' };
    const { conv, t } = live, node = this._node(t, conv.nodeId), opt = (node.options ?? []).find(o => o.id === optionId);
    if (!opt || !this._requires(npc, opt.requires, env)) return { ok: false, reason: 'invalid_option' };
    const events = [], consequences = { relationshipDelta: 0, trustDelta: 0, emotionChanges: {} };
    const add = (r) => { consequences.relationshipDelta += r.relationshipDelta ?? 0; consequences.trustDelta += r.trustDelta ?? 0; for (const [k, v] of Object.entries(r.emotionChanges ?? {})) consequences.emotionChanges[k] = (consequences.emotionChanges[k] ?? 0) + v; };
    let next, reaction = null, outcome = null, score = null, factors = null;
    const denv = this._env(env);
    if (opt.intent) {
      const sit = { activity: opt.activity ?? conv.vars.activity, size: opt.favourSize, messageIndex: conv.step, availability: env.availability };
      const r = opt.intent === 'hangout' ? decideInvitation(npc, { ...sit }, denv) : decideRequest(npc, { size: opt.favourSize ?? 'small', messageIndex: conv.step, availability: env.availability }, denv);
      outcome = r.outcome; score = r.debug?.score ?? null; conv.lastReply = { outcome, text: this._gate(r.text, r.tone, { threadId: conv.threadId, part: 'reply', intent: opt.intent }), tone: r.tone };   // decision replies pass the line rules too
      if (opt.intent === 'hangout') { if (outcome === 'accept') conv.vars.activity = opt.activity ?? conv.vars.activity; if (r.altActivity) conv.vars.counterActivity = r.altActivity; }
      else conv.vars.favourSize = opt.favourSize ?? 'small';
      add(applyInteraction(npc, opt.intent, r, env.now));
      next = typeof opt.next === 'string' ? opt.next : (opt.next[outcome] ?? opt.next.default);
    } else {
      const g = gather(npc, env.now);
      const ev = evaluateStyle(npc.profile, opt.style, { relationship: g.relationship, emotions: g.vals, memory: g.mem, trust: g.trust, seed: `${this.seed}|${conv.id}`, step: conv.step, content: this.content });
      reaction = ev.reaction; score = ev.score; factors = ev.factors; conv.lastReply = null;
      add(applyStyleConsequence(npc, ev, env.now, conv.threadId));
      next = typeof opt.next === 'string' ? opt.next : (opt.next[reaction] ?? opt.next.neutral ?? opt.next.default);
    }
    if (typeof opt.rel === 'number') add({ relationshipDelta: shiftRelationship(npc, opt.rel) });
    if (opt.set) for (const [k, v] of Object.entries(opt.set)) { npc.flags[k] = v; npc.memory.learnFact(k, v, env.now, 70); }
    if (opt.emit) events.push(this._event(npc, conv, opt.emit, env));
    conv.history.push({ node: conv.nodeId, option: opt.id, style: opt.style, reaction, outcome, score });
    conv.step++;
    if (!next || !this._node(t, next)) next = '_end_neutral';
    if (conv.step >= MAX_STEPS && !this._node(t, next).end) next = '_end_neutral';
    conv.nodeId = next;
    const nextNode = this._node(t, next);
    if (nextNode.set) for (const [k, v] of Object.entries(nextNode.set)) { npc.flags[k] = v; npc.memory.learnFact(k, v, env.now, 70); }
    if (nextNode.end) return { ...this._finish(npc, t, conv, nextNode, env, events, consequences), choice: { optionId, style: opt.style, reaction, outcome, score, factors } };
    return { ok: true, ended: false, choice: { optionId, style: opt.style, reaction, outcome, score, factors }, consequences: this._round(consequences), events, view: this.render(npc, env) };
  }
  _round(c) { return { relationshipDelta: Math.round(c.relationshipDelta * 10) / 10, trustDelta: Math.round(c.trustDelta * 10) / 10, emotionChanges: c.emotionChanges }; }
  _event(npc, conv, emit, env) {
    const ev = { type: emit.type, npcId: npc.id, threadId: conv.threadId, at: env.now, ...emit };
    if (emit.type === 'plan_agreed') { ev.activity = conv.vars.activity ?? null; ev.slot = conv.vars.slot ?? null; }
    if (emit.type === 'favour_granted') ev.size = conv.vars.favourSize ?? 'small';
    if (emit.type.startsWith('opportunity_')) ev.detail = npc.circumstances.hasOpportunity ?? null;   // whatever the host stored
    return ev;
  }

  // ---------- finish ----------
  _finish(npc, t, conv, node, env, events, consequences, reason = null) {
    const result = reason ?? node.result ?? 'neutral', voice = this._voice(npc, env);
    let closing = null, tone = null;
    if (node.say) { const s = this._say(node.say, voice, this._rng(npc, conv, 'say'), conv.vars, { threadId: conv.threadId, part: 'close' }); closing = s.text; tone = s.tone; }
    else if (conv.lastReply?.text) { closing = conv.lastReply.text; tone = conv.lastReply.tone; }
    if (node.emit) events.push(this._event(npc, conv, node.emit, env));
    const add = (r) => { consequences.relationshipDelta += r.relationshipDelta ?? 0; consequences.trustDelta += r.trustDelta ?? 0; for (const [k, v] of Object.entries(r.emotionChanges ?? {})) consequences.emotionChanges[k] = (consequences.emotionChanges[k] ?? 0) + v; };
    const rec = npc.memory.recordConversation({ threadId: conv.threadId, topic: conv.threadId, result, now: env.now, tags: [t.category, conv.initiator] });
    // generic ending effects
    const gen = { good: ['conversation_good', 20, 0.5], neutral: ['conversation_neutral', 10, 0], bad: ['conversation_bad', 25, -0.8], abandoned: ['ignored', 25, -0.5] }[result] ?? ['conversation_neutral', 10, 0];
    add({ emotionChanges: feel(npc, gen[0], gen[1], env.now), relationshipDelta: gen[2] ? shiftRelationship(npc, gen[2]) : 0 });
    if (typeof node.rel === 'number') add({ relationshipDelta: shiftRelationship(npc, node.rel) });
    for (const a of this.endHooks[conv.threadId]?.[result] ?? []) {
      if (a[0] === 'reconcile') { if (npc.memory.unresolvedConflicts().length) { add(applyGameEvent(npc, { type: 'reconciliation' }, env.now)); events.push({ type: 'conflict_resolved', npcId: npc.id, threadId: conv.threadId, at: env.now }); } }
      else if (a[0] === 'argument') add(applyGameEvent(npc, { type: 'argument', topic: 'confrontation', severity: a[1] }, env.now));
      else if (a[0] === 'favour') add(applyGameEvent(npc, { type: 'favour_done', direction: 'player_did', size: a[1] }, env.now));
      else if (a[0] === 'feel') add({ emotionChanges: feel(npc, a[1], a[2], env.now, this.content.stimuli) });
      else if (a[0] === 'event') add(applyGameEvent(npc, { ...a[1] }, env.now, { stimuli: this.content.stimuli }));
    }
    events.push({ type: 'conversation_ended', npcId: npc.id, threadId: conv.threadId, at: env.now, result });
    npc.conversation.log.push({ threadId: conv.threadId, startedAt: conv.startedAt, endedAt: env.now, result, initiator: conv.initiator, steps: conv.step });
    if (npc.conversation.log.length > 40) npc.conversation.log.shift();
    npc.conversation.active = null;
    const chain = (t.chain?.[result] ?? (result === 'good' ? t.chain?.neutral : null) ?? []).filter(id => this.eligibility(npc, id, env, 'player').ok);
    return { ok: true, ended: true, result, closingText: closing, tone, conversationId: conv.id, threadId: conv.threadId, consequences: this._round(consequences), events, followUps: chain, memoryId: rec.id };
  }
  // The player walks away (or the host closes the dialogue). Walking out on an NPC who started the talk stings a little.
  abandon(npc, env) {
    const live = this._live(npc); if (!live) return { ok: false, reason: 'no_active_conversation' };
    const { conv, t } = live, consequences = { relationshipDelta: 0, trustDelta: 0, emotionChanges: {} };
    return this._finish(npc, t, conv, { end: true, result: conv.initiator === 'npc' ? 'abandoned' : 'neutral' }, env, [], consequences);
  }
}

// Static check of a thread library: every `next` target exists, every style is known, entries resolve, every non-end node has options,
// and (if `content` is given) every option activity exists. Returns { errors: [...] }. Use it on your own packs.
export function validateThreads(threads, shared = BASE_CONTENT.sharedNodes, content = null) {
  const errors = [];
  for (const [id, t] of Object.entries(threads)) {
    if (t.id !== id) errors.push(`${id}: id mismatch`);
    if (!t.nodes || typeof t.nodes !== 'object') { errors.push(`${id}: missing nodes`); continue; }
    for (const [who, nid] of Object.entries(t.entry ?? {})) if (!t.nodes[nid] && !shared[nid]) errors.push(`${id}: entry.${who} -> missing node ${nid}`);
    for (const [nid, n] of Object.entries(t.nodes)) {
      if (!n.end && !(n.options?.length)) errors.push(`${id}.${nid}: non-end node without options`);
      if (n.say && !n.say.neutral?.length) errors.push(`${id}.${nid}: say needs a neutral variant`);
      for (const o of n.options ?? []) {
        if (!STYLE_IDS.includes(o.style)) errors.push(`${id}.${nid}.${o.id}: unknown style ${o.style}`);
        if (content && o.activity && !content.activities[o.activity]) errors.push(`${id}.${nid}.${o.id}: unknown activity ${o.activity}`);
        const targets = typeof o.next === 'string' ? [o.next] : Object.values(o.next ?? {});
        for (const nx of targets) if (!t.nodes[nx] && !shared[nx]) errors.push(`${id}.${nid}.${o.id}: missing next ${nx}`);
      }
    }
  }
  if (content) for (const [nid, n] of Object.entries(shared)) for (const o of n.options ?? []) if (o.activity && !content.activities[o.activity]) errors.push(`shared ${nid}.${o.id}: unknown activity ${o.activity}`);
  return { errors };
}
