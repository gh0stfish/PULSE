// PULSE reactions: how ONE NPC reacts to something the player did. This is the core of PULSE for most games.
//
// The GAME defines what actions exist and what they mean (in a content pack, or inline). PULSE decides, per NPC, how that NPC feels
// about it, from personality, their own attitudes, relationship with the player, what they remember, what they feel right now, and
// whatever social context the game supplies (e.g. a town-standing score the game keeps itself). Two NPCs watching the same act can
// approve, shrug, be scared, be outraged, or be delighted that someone is finally more hated than they are.
//
// The game chooses how much comes back:
//   lines: 0   -> just the reaction (stance, reaction, behaviour): drive animations, AI, emotes, standing systems
//   lines: 1   -> plus a one-line bark
//   lines: 2-5 -> plus a short multi-line comment
//   followUp   -> if the game's pack maps the reaction to a conversation thread, the id is returned so a dialogue-heavy game can start it
//
// action (pack action id, or an object):
//   { type, label?, tags?: [...], morality?: -100..100 (how people generally see it, default 0), severity?: 0-100 (how big, default 50),
//     victim?: npcId | name, beneficiary?: npcId }
// opts:
//   { now, lines?: 0-5 (default 1), witnessed?: true (false = heard about it), apply?: true (false = preview, nothing changes),
//     context?: { crowd?: -100..100 (how the community sees the player), selfStanding?: -100..100 (how the community sees THIS NPC),
//                 victimRelation?: -100..100 (how this NPC feels about the victim), danger?: 0-100 },
//     playerName?, victimName?, force?: true (always speak if lines > 0),
//     about?: { relationship?, sentiment?, grievance? } (3.0: the act was someone else's, not the player's; how this NPC feels about them) }
//
// evaluateReaction() is pure (reads the NPC); applyReaction() in pulse-effects.mjs makes the reaction stick (memory, emotion, relationship).

import { makeRng, toneScores, fillPlaceholders } from './pulse-engine.mjs';
import { TUNING } from './pulse-data.mjs';
import { gather, effectiveProfile } from './pulse-decisions.mjs';
import { toneBias, expression, moodOf } from './pulse-emotions.mjs';
import { BASE_CONTENT } from './pulse-content.mjs';

const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const r1 = (n) => Math.round(n * 10) / 10;
const p1 = (v) => (v - 50) / 50;
const hasT = (npc, t) => npc.profile.traits.includes(t);

// Resolve an action id or object against the content's action table.
export function resolveAction(content, action) {
  const base = typeof action === 'string' ? content.actions[action] : (action?.type ? content.actions[action.type] : null);
  if (typeof action === 'string' && !base) throw new Error(`Unknown action ${action}. Define it in a content pack (actions) or pass an object { type, tags, morality, severity }.`);
  const a = { type: typeof action === 'string' ? action : action?.type, ...(base ?? {}), ...(typeof action === 'object' ? action : {}) };
  if (!a.type) throw new Error('react(): action needs a `type`');
  a.tags = [...new Set([...(base?.tags ?? []), ...(typeof action === 'object' ? action.tags ?? [] : [])])];
  a.morality = clamp(a.morality ?? 0, -100, 100); a.severity = clamp(a.severity ?? 50);
  return a;
}

// How this NPC feels about a tag (-50..50 before per-NPC overrides, which are added on top and clamped to -100..100).
export function attitudeToward(npc, tag, content = BASE_CONTENT) {
  const def = content.tagAttitudes[tag], p = npc.profile.personality; let a = 0;
  if (def) { for (const [k, w] of Object.entries(def.sliders ?? {})) a += w * p1(p[k]); for (const [t, w] of Object.entries(def.traits ?? {})) if (hasT(npc, t)) a += w; }
  return clamp(a + (npc.attitudes?.[tag] ?? 0), -100, 100);
}

// -1 (contrarian: likes what the crowd hates) .. +1 (conformist: echoes the crowd)
export function conformity(npc) {
  const p = npc.profile.personality;
  let c = 0.35 + 0.3 * p1(p.sociability) - 0.3 * p1(p.confidence) - 0.25 * p1(p.assertiveness) + 0.15 * p1(p.discipline);
  if (hasT(npc, 'independent')) c -= 0.35; if (hasT(npc, 'friendly') || hasT(npc, 'clingy')) c += 0.15; if (hasT(npc, 'sarcastic')) c -= 0.15;
  return Math.max(-1, Math.min(1, c));
}

const SAY_PLACEHOLDERS = /\{(action|victim|player)\}/g;

export function evaluateReaction(npc, action, opts = {}, { content = BASE_CONTENT, seed = 'pulse' } = {}) {
  const now = opts.now; if (typeof now !== 'number') throw new Error('react(): `now` is required');
  const a = resolveAction(content, action), ctx = opts.context ?? {}, g = gather(npc, now), p = npc.profile.personality;
  const sev = a.severity / 100, witnessed = opts.witnessed !== false, f = [];
  const add = (name, v) => { if (Math.abs(v) >= 0.05) f.push([name, r1(v)]); return v; };
  const self = a.victim != null && a.victim === npc.id, benefits = a.beneficiary != null && a.beneficiary === npc.id;

  let score = 0, glee = 0;
  const moralW = 0.45 + 0.5 * ((p.empathy - 50) / 100 + 0.5) + 0.25 * p1(p.discipline);              // ~0.2 (callous) .. ~1.2 (principled)
  score += add('morality', a.morality * moralW * 0.6);
  for (const t of a.tags) score += add('attitude:' + t, attitudeToward(npc, t, content) * (0.5 + sev) * 0.6);
  if (self) score += add('personal', a.morality < 0 ? -(35 + 55 * sev) : (25 + 40 * sev));
  else if (benefits) score += add('personal', 20 + 35 * sev);
  else if (typeof ctx.victimRelation === 'number' && a.morality < 0) score += add('victim', -ctx.victimRelation * 0.35 * (0.5 + sev));
  // opts.about (3.0): the actor is not the player, so the NPC's feelings toward that person stand in for its view of the player.
  const ab = opts.about;
  score += add('relationship', ((ab ? ab.relationship ?? 50 : g.relationship) - 50) * 0.3);
  score += add('history', ab ? (ab.sentiment ?? 0) * 0.08 - (ab.grievance ?? 0) * 0.1 : g.mem.sentiment * 0.08 - g.mem.grievance * 0.1);
  const conf = conformity(npc);
  if (typeof ctx.crowd === 'number') score += add('crowd', ctx.crowd * 0.3 * conf);
  if (a.morality < 0 && typeof ctx.selfStanding === 'number' && typeof ctx.crowd === 'number' && ctx.selfStanding < -15 && ctx.crowd < ctx.selfStanding) {   // a misdeed by someone hated even more
    glee = ((ctx.selfStanding - ctx.crowd) / 100) * (1.3 - p.empathy / 100) * (hasT(npc, 'grudge_holder') || hasT(npc, 'sarcastic') ? 1.3 : 1);
    score += add('schadenfreude', glee * 45);
  }
  score += add('mood', moodOf(npc.emotions, npc.profile, now) * 0.3 - g.vals.angry * 0.08);
  const rng = makeRng(`react|${seed}|${npc.id}|${a.type}|${Math.round(now * 100)}|${opts.nonce ?? ''}`);
  score += add('whim', (rng() * 2 - 1) * (6 + 8 * p.impulsiveness / 100));
  const stance = Math.round(clamp(score, -100, 100));

  // Category
  const scaredOf = (a.tags.includes('violence') ? 30 : 0) + (ctx.danger ?? 0) * 0.6 + sev * 30;
  const timid = (100 - p.confidence) * 0.5 + g.vals.anxious * 0.5 + (hasT(npc, 'shy') ? 10 : 0);
  let reaction;
  if (self) reaction = stance >= 0 ? 'grateful' : (p.assertiveness > 55 || g.vals.angry > 40 ? 'outraged' : 'hurt');
  else if (benefits && stance >= 0) reaction = 'grateful';
  else if (glee * 45 > 12 && stance > -15) reaction = 'gleeful';                 // glad someone is hated more, unless they really object to the act
  else if (stance >= 18) reaction = a.morality < 0 && p.humour > 55 ? 'amused' : 'approve';
  else if (stance >= 6 && a.morality < 0 && p.humour > 60) reaction = 'amused';
  else if (stance > -12) reaction = 'indifferent';
  else if (stance > -40) reaction = (scaredOf + timid > 95 && stance < -25) ? 'fearful' : 'disapprove';
  else reaction = scaredOf + timid > 80 ? 'fearful' : (p.assertiveness >= 40 || g.vals.angry >= 40 || stance <= -70 ? 'outraged' : 'disapprove');
  const intensity = Math.round(clamp(Math.abs(stance) * (0.7 + sev * 0.6) * (witnessed ? 1 : 0.6) + (reaction === 'fearful' ? scaredOf * 0.3 : 0)));

  // What they DO (the game decides what each behaviour means)
  const behaviour = {
    approve: 'praise', amused: 'laugh', indifferent: 'ignore', gleeful: 'celebrate', grateful: 'thank', hurt: 'avoid',
    disapprove: (p.discipline > 65 && p.trust < 45 && sev > 0.5) ? 'report' : 'judge',
    fearful: intensity > 55 ? 'flee' : 'avoid',
    outraged: (p.assertiveness > 58 || hasT(npc, 'blunt')) && !(p.confidence < 40) ? 'confront' : (p.discipline > 55 ? 'report' : 'avoid'),
  }[reaction];

  // Do they say anything?
  const ex = expression(npc.profile, reaction === 'fearful' ? 'anxious' : 'angry', intensity), c = npc.profile.communication;
  let talk = (0.35 + c.messageLength / 200 + p.sociability / 250) * (0.55 + intensity / 100) * (0.6 + ex.visibility * 0.5);
  if (reaction === 'indifferent') talk *= 0.45; if (reaction === 'fearful' && behaviour === 'flee') talk *= 0.7;
  const speaks = !!opts.force || rng() < Math.min(0.95, talk);
  const want = Math.max(0, Math.min(5, Math.round(opts.lines ?? 1)));
  const lines = speaks && want ? pickLines(npc, now, reaction, a, want, rng, content, opts) : { lines: [], tone: null };

  const seenBefore = npc.memory.all().filter(m => m.data?.action === a.type).length;
  const followUp = content.reactionFollowUps?.[reaction] ?? null;
  return { npcId: npc.id, action: a.type, tags: a.tags, reaction, stance, intensity, behaviour, speaks: speaks && want > 0, lines: lines.lines, tone: lines.tone,
    severity: a.severity, morality: a.morality, personal: self ? 'victim' : benefits ? 'beneficiary' : null, witnessed, seenBefore, followUp, factors: f };
}

function pickLines(npc, now, reaction, a, n, rng, content, opts) {
  const g = gather(npc, now), ts = toneScores(effectiveProfile(npc, now, g), g.relationship, content), b = toneBias(npc.profile, npc.emotions, now);
  for (const [t, v] of Object.entries(b)) if (t in ts) ts[t] = clamp(ts[t] + v);
  const vars = { action: a.label ?? null, victim: opts.victimName ?? (typeof a.victim === 'string' ? a.victim : null), player: opts.playerName ?? null };
  const usable = (l) => [...l.matchAll(SAY_PLACEHOLDERS)].every(m => vars[m[1]]);
  // Most specific first: this action, then its tags, then the generic lines.
  const levels = [content.reactionLinesByAction?.[a.type]?.[reaction], ...a.tags.map(t => content.reactionLinesByTag?.[t]?.[reaction]), content.reactionLines[reaction]].filter(Boolean);
  const tones = [...new Set(levels.flatMap(l => Object.keys(l)))].filter(t => levels.some(l => l[t]?.some(usable)));
  if (!tones.length) return { lines: [], tone: null };
  const ws = tones.map(t => [t, Math.pow(Math.max(1, ts[t] ?? 35) / 100, TUNING.toneSharpness)]), tot = ws.reduce((s, [, w]) => s + w, 0);
  let x = rng() * tot, tone = ws[ws.length - 1][0]; for (const [t, w] of ws) { x -= w; if (x <= 0) { tone = t; break; } }
  const out = [];
  const take = (pool) => { const cands = pool.filter(l => usable(l) && !out.includes(l)); while (out.length < n && cands.length) out.push(cands.splice(Math.floor(rng() * cands.length), 1)[0]); };
  for (const l of levels) { take(l[tone] ?? []); take(l.neutral ?? []); }        // specificity first (your action/tag lines), then tone
  const fill = (line) => { const t = fillPlaceholders(line, vars); return t.charAt(0).toUpperCase() + t.slice(1); };
  return { lines: out.map(fill), tone };
}

// How this NPC sees the player overall, as a simple label a game can show or aggregate (e.g. into a town-standing score).
export function opinionOf(npc, now) {
  const g = gather(npc, now), v = Math.round(g.relationship);
  const label = v < 20 ? 'hostile' : v < 40 ? 'cold' : v < 60 ? 'neutral' : v < 80 ? 'friendly' : 'devoted';
  return { npcId: npc.id, value: v, label, trust: npc.relationship.trust, sentiment: g.mem.sentiment, grievance: g.mem.grievance, warmth: g.mem.warmth };
}
