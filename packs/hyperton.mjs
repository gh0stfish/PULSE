// Hyperton content pack: the setting-specific content from the original PULSE build (a city of heroes and villains).
// It is NOT loaded by default. Use it with:   new Pulse({ packs: [hyperton] })   or   node bin/pulse-server.mjs --pack hyperton
// It is also a complete, real-world example of a content pack: new activities, a new thread, and patches to existing threads.
import { definePack } from '../pulse-content.mjs';

const S = (neutral, tones = {}) => { const o = { neutral: [].concat(neutral) }; for (const [k, v] of Object.entries(tones)) o[k] = [].concat(v); return o; };
const O = (id, text, style, next, extra = {}) => ({ id, text: [].concat(text), style, next, ...extra });

const HERO_NEWS = { id: 'hero_news', category: 'hyperton', light: true,
  initiate: { weight: 3, minRel: 20, slots: ['morning', 'afternoon', 'evening'], cooldownHours: 36, traitBoost: { gossip_lover: 1.5, thrill_seeker: 2 } },
  affinity: { riskTolerance: .4, sociability: .2 },
  playerTopic: { label: 'Ask about the hero fight downtown', lines: ["Did you see that fight downtown?", "Heard anything about the hero and villain clash?"] },
  entry: { npc: 'open', player: 'p_open' },
  chain: { good: ['gossip', 'weekend_plans'] },
  nodes: {
    open: { say: S("Did you see that?! There was a huge fight downtown. Hero versus villain, the sky lit up!", { shy: "Um, did you see that? A hero and a villain were fighting downtown. It was scary...", blunt: "Hero and villain tore up downtown. Did you see it?", playful: "Okay, I just watched a hero-villain brawl from my window. 10/10 would gasp again!", formal: "Did you witness the altercation downtown? A hero and a villain, quite dramatic." }),
      options: [ O('a', "Wait, what happened? Who was it?", 'curious', 'details'), O('b', "Are you okay? Were you close?", 'supportive', 'safe'), O('c', "Pfft, I could have handled that.", 'boastful', 'brag'), O('d', "Next time I want popcorn and a seat.", 'funny', { good: '_end_good', neutral: 'details', bad: '_end_bad' }) ] },
    p_open: { say: S("Yes! Wild, right? I saw the smoke from my window.", { shy: "Yeah... it was scary. I saw the smoke from my window.", blunt: "Yeah. Saw the smoke. Big mess.", playful: "Yes! Best free show in the city. I saw the smoke from my window.", formal: "Indeed. I saw the smoke from my window." }),
      options: [ O('a', "Do you know who was involved?", 'curious', 'details'), O('b', "Hope you're okay.", 'supportive', 'safe'), O('c', "I'd have shut that down in a minute.", 'boastful', 'brag'), O('d', "Typical Tuesday, honestly.", 'funny', '_end_good') ] },
    details: { say: S("A masked hero took on a whole crew. Property damage everywhere, but nobody got hurt. Mostly.", { shy: "A masked hero fought a whole crew... lots of damage, but nobody got hurt. I think.", blunt: "Masked hero versus a whole crew. Lots of damage. No casualties. Probably.", playful: "A masked hero versus a whole crew! Explosions! Nobody hurt! Mostly!", formal: "A masked hero confronted an entire crew. Considerable damage, but no serious injuries reported." }),
      options: [ O('a', "Do you think the hero is okay?", 'supportive', 'opinion'), O('b', "Honestly, the city needs more heroes.", 'honest', 'opinion'), O('c', "Villains are getting bolder.", 'practical', 'opinion') ] },
    opinion: { say: S("Honestly? It makes me feel safer and terrified at the same time.", { shy: "I don't know... it makes me feel safe and scared at the same time.", blunt: "Safer and scared. Both.", playful: "Safer and terrified! Who doesn't love a good contradiction?", formal: "It leaves me both reassured and unsettled." }),
      options: [ O('a', "Same. Stay safe out there.", 'supportive', '_end_good', { set: { likes_heroics: true } }), O('b', "Let's get coffee and talk about it.", 'charming', '_make_plans'), O('c', "Eh, it's just life in the city.", 'practical', '_end_neutral') ] },
    safe: { say: S("I'm fine! Shaken, but fine. Thanks for asking. You're sweet.", { shy: "Um, I'm fine. Thanks for asking. That's really kind.", blunt: "Fine. A bit shaken. Thanks for asking.", playful: "Fine! Mostly adrenaline. Thanks for caring!" }), options: [ O('a', "Let me know if you ever need anything.", 'supportive', '_end_good'), O('b', "Want to grab something to calm down?", 'supportive', '_make_plans') ] },
    brag: { say: S("Sure you could. Let's see you try it sometime.", { shy: "Um, sure. If you say so.", blunt: "Sure you could. Prove it.", playful: "Oh, big talk! I'd pay to see that.", formal: "I'm sure you could. I'd like to see that." }),
      options: [ O('a', "Challenge accepted.", 'boastful', '_end_neutral'), O('b', "Kidding. Glad you're okay.", 'honest', '_end_good') ] },
  } };

export default definePack({
  id: 'hyperton',
  description: 'Heroes, villains and city life from the original Hyperton build.',
  activities: {
    sparring:    { tags: ['active', 'adventure'], risk: 60, social: 45, phrase: 'do some sparring' },
    patrol_ride: { tags: ['adventure', 'outdoor', 'night'], risk: 85, social: 50, phrase: 'ride along on a patrol' },
  },
  threads: [HERO_NEWS],
  threadPatches: {
    weekend_plans: { chain: { good: ['hero_news'] } },
    food_talk: { chain: { good: ['hero_news'] } },
    gossip: { chain: { good: ['hero_news'] } },
  },
});
