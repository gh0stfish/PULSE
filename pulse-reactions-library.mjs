// PULSE reaction lines: what an NPC might SAY when reacting to something the player did. Setting-neutral; games override or extend
// them in a content pack (reactionLines / reactionLinesByTag / reactionLinesByAction).
// Shape: { reaction: { tone: [lines] } }. Every reaction needs a `neutral` cell. Each line is one standalone sentence or two, so lines can be
// stacked into a 2-5 line comment. Placeholders: {action} (the action's label, e.g. "stealing bread"), {victim}, {player}.
// Lines that use {action} or {victim} are only picked when the game supplied that value.

export const REACTIONS = ['approve', 'amused', 'indifferent', 'disapprove', 'outraged', 'fearful', 'gleeful', 'grateful', 'hurt'];

export const REACTION_LINES = {
  approve: {
    neutral: ["Good for you.", "Now that's how it's done.", "I like that.", "Can't argue with that.", "{action}? Respect.", "More people should do that."],
    warm: ["That was a really good thing you did.", "You've got a good heart, you know that?", "That made my day, honestly."],
    blunt: ["Good call.", "Right move.", "Finally, someone with sense."],
    playful: ["Ooh, look at you!", "Okay, that was pretty cool.", "Ten out of ten, no notes."],
    formal: ["Well done.", "That was commendable.", "I approve."],
    shy: ["Um... that was really nice.", "I thought that was good. Just saying."],
    sarcastic: ["Look at you, being a decent person. Shocking.", "Wow, a functioning moral compass. Rare."],
    lazy: ["Nice. Can't be bothered to clap, but nice.", "Yeah, good stuff."],
  },
  amused: {
    neutral: ["Ha! Didn't see that coming.", "Okay, that's kind of funny.", "{action}? Bold.", "I shouldn't laugh. I'm laughing."],
    playful: ["HA! Do it again!", "Oh, this is the best thing I've seen all week.", "Chaos. I love it."],
    sarcastic: ["Oh, wonderful. Truly a role model.", "Classy. Real classy. I'm entertained, though."],
    blunt: ["Ha. Bold.", "Didn't think you had it in you."],
    shy: ["Heh... that was kind of funny...", "Um, I probably shouldn't laugh."],
    lazy: ["Ha. Fair enough.", "Huh. Okay, that was funny."],
  },
  indifferent: {
    neutral: ["Not my business.", "Whatever.", "Huh.", "Doesn't affect me.", "Seen worse."],
    blunt: ["Don't care.", "Not my problem."],
    lazy: ["Meh.", "Too tired to have an opinion.", "Cool. Anyway."],
    formal: ["I have no opinion on the matter.", "That is none of my concern."],
    shy: ["Um... okay.", "I'll just... keep walking."],
    sarcastic: ["Wow. Riveting.", "Oh no. Anyway."],
  },
  disapprove: {
    neutral: ["That wasn't right.", "I saw that.", "Really? {action}?", "You should be ashamed of yourself.", "I expected better.", "People are going to talk."],
    warm: ["I thought you were better than that.", "That's not like you. At least, I hope it isn't."],
    blunt: ["That was wrong.", "Not cool.", "Cut it out."],
    formal: ["That was quite inappropriate.", "I'm disappointed in you.", "That conduct was unbecoming."],
    shy: ["Um... I don't think you should have done that.", "I... can't believe you did that."],
    sarcastic: ["Wow. Proud of yourself?", "Great. Just great.", "Nice one. Really."],
    playful: ["Ooh, not a good look.", "Yikes. Bad move."],
    lazy: ["Ugh. Really?", "Seriously? Come on."],
  },
  outraged: {
    neutral: ["How dare you!", "That's unforgivable!", "I can't believe what I just saw!", "Somebody should do something about you!", "{action}?! Unbelievable!"],
    blunt: ["You've got some nerve.", "Try that again and see what happens.", "We're going to have a problem."],
    formal: ["This is an outrage.", "That is absolutely unacceptable.", "I will not stand for this."],
    warm: ["How could you? I'm so angry right now.", "I can't even look at you right now."],
    sarcastic: ["Oh, brilliant. Absolutely brilliant. You monster.", "Wow. Just wow. Unbelievable."],
    playful: ["Okay, NOT funny. Not even a little.", "Whoa, way over the line!"],
    shy: ["That's... that's horrible!", "I can't believe you'd do that!"],
    lazy: ["Oh, come ON.", "Unbelievable. Even I'm getting up for this one."],
  },
  fearful: {
    neutral: ["Stay away from me.", "I don't want any trouble.", "I didn't see anything.", "Please, just leave me alone.", "Somebody help!"],
    shy: ["Um... I'm just going to go.", "P-please don't...", "I-I didn't see anything, I swear."],
    blunt: ["Back off.", "Keep your distance."],
    formal: ["I would rather not be involved.", "Please, keep away from me."],
    warm: ["Please, nobody needs to get hurt.", "Let's all just calm down."],
    sarcastic: ["Great. A psycho. Exactly what this day needed.", "Love that for me. Running now."],
    playful: ["Nope. Nope nope nope.", "Aaand I'm leaving!"],
    lazy: ["Nope. Not dealing with this.", "I'm out."],
  },
  gleeful: {
    neutral: ["Ha! Someone people hate more than me. This is great.", "Finally, I'm not the worst one around here.", "Oh, this is delicious.", "Keep it up. Takes the heat off me."],
    sarcastic: ["Oh, please, keep going. You're making me look like a saint.", "Wonderful. Let them hate you for a change."],
    playful: ["Hah! Best day ever.", "Oh, they're going to LOVE you now."],
    blunt: ["Good. Better you than me.", "Ha. Serves them right."],
    shy: ["Heh... is it bad that I'm kind of happy about this?", "Um... at least it's not me this time."],
    formal: ["How very satisfying.", "Well. That is a welcome change of fortune."],
    lazy: ["Ha. Not my problem anymore.", "Nice. Now they'll leave me alone."],
  },
  grateful: {
    neutral: ["Thank you. I mean it.", "I won't forget this.", "You didn't have to do that. Thank you.", "I owe you one."],
    warm: ["Thank you so much. Really.", "You're one of the good ones."],
    blunt: ["Thanks. I owe you.", "Appreciated."],
    formal: ["I am in your debt.", "Thank you. Sincerely."],
    shy: ["Oh! Um, thank you so much...", "Th-thank you. Really."],
    playful: ["My hero! Seriously, thanks!", "You're the best. Officially."],
    sarcastic: ["Wow. A good deed. For me. I'm almost touched.", "Thanks. Don't let it go to your head."],
    lazy: ["Oh. Nice. Thanks.", "Hey, thanks. Saved me the trouble."],
  },
  hurt: {
    neutral: ["Why would you do that to me?", "That hurt.", "I thought we were okay.", "I didn't deserve that."],
    shy: ["Oh... okay. I see how it is.", "I... why?"],
    warm: ["I really thought I could trust you.", "That hurt more than you know."],
    blunt: ["That was low.", "Noted. Won't forget it."],
    formal: ["I see. I won't forget this.", "That was uncalled for."],
    sarcastic: ["Wow. Thanks. Really appreciate that.", "Great. Love that for me."],
    playful: ["Ouch. Okay. Ouch.", "Wow, that stung."],
    lazy: ["Ugh. Thanks a lot.", "Really? Great."],
  },
};

// Default attitudes toward common action tags, derived from personality. A game's pack can add tags or replace these.
// `sliders`: points of attitude per slider at its extreme (value 100 -> +w, value 0 -> -w). `traits`: flat points.
// Attitude is roughly -50 (hates seeing this) .. +50 (loves seeing this), before per-NPC overrides.
export const TAG_ATTITUDES = {
  crime:     { sliders: { empathy: -18, discipline: -14, trust: -8, riskTolerance: 10, impulsiveness: 6 }, traits: { opportunistic: 14, thrill_seeker: 6, loyal: -6, protective: -10, perfectionist: -6 } },
  violence:  { sliders: { empathy: -22, emotionalControl: -12, assertiveness: 8, riskTolerance: 8 }, traits: { protective: -14, sensitive: -10, competitive: 6, thrill_seeker: 6 } },
  kindness:  { sliders: { empathy: 20, trust: 8, sociability: 6 }, traits: { loyal: 8, friendly: 8, protective: 6, opportunistic: -8 } },
  rudeness:  { sliders: { empathy: -14, humour: 8, assertiveness: 8 }, traits: { sarcastic: 10, blunt: 8, sensitive: -12, friendly: -8 } },
  daring:    { sliders: { riskTolerance: 22, impulsiveness: 10, confidence: 6 }, traits: { thrill_seeker: 14, homebody: -8 } },
  defiance:  { sliders: { assertiveness: 10, discipline: -16, trust: -6 }, traits: { independent: 10, perfectionist: -8, work_focused: -6 } },
  romance:   { sliders: { sociability: 10, empathy: 8 }, traits: { flirtatious: 14, clingy: -8 } },
  hard_work: { sliders: { discipline: 18, ambition: 12 }, traits: { work_focused: 10, procrastinator: -10 } },
};
