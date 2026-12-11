// PULSE response library: ALL player-facing and NPC text lives here.
// Shape: responses[intent][outcome][tone] = [lines]. Missing cells fall back to responses._general.
// Every (intent, outcome) must have a 'neutral' cell. Placeholders: {activity} {altActivity} {time}.
// Tones: warm, shy, sarcastic, blunt, playful, formal, lazy, neutral.

const LIBRARY = {
  version: 1,

  // What the player picks from. The NPC only ever receives the intent id.
  playerOptions: {
    greet:      { label:'Say hi', wordings:["Hey!","Hi, how's it going?","Hey, what's up?"] },
    check_in:   { label:'Check in', wordings:["How have you been?","Just checking in. You doing okay?","Anything new with you?"] },
    hangout:    { label:'Ask to hang out', wordings:["Wanna {activity}?","Want to {activity} {time}?","I'm free {time}. Want to {activity}?"] },
    favour:     { label:'Ask a favour', wordings:{
                    small:["Could you do me a quick favour?","Got a second? I need a tiny favour."],
                    medium:["I need a hand with something. Can you help?","Can I ask you for a favour? It's a bit of a job."],
                    large:["I need a really big favour. Can you help?","I wouldn't ask if it wasn't important. It's a big one."] } },
    compliment: { label:'Give a compliment', wordings:["You're awesome, you know that?","You always look sharp.","I really admire how you handle things."] },
    tease:      { label:'Tease them', wordings:["Nice try. Real smooth.","Did you lose a bet or is that just your style?","Wow, bold move, champ."] },
    apologise:  { label:'Apologise', wordings:["I'm sorry about before.","Hey, I owe you an apology.","Sorry if I upset you."] },
    ask_advice: { label:'Ask for advice', wordings:["Can I get your advice on something?","I could use your take on something.","What would you do in my situation?"] },
  },

  timePhrases: { later_today:['later today'], tonight:['tonight'], tomorrow:['tomorrow'], weekend:['this weekend'], next_week:['next week'] },

  activityPhrases: {
    coffee:'grab coffee', movie:'watch a movie', gym:'hit the gym', hike:'go for a hike', party:'go to a party',
    dinner:'get dinner', gaming:'play some games', rooftop:'hang out on a rooftop', walk:'take a walk',
  },
  defaults: { activity:'hang out', altActivity:'do something else', time:'tomorrow' },

  emoji: {
    warm:['😊','💛','✨'], shy:['😅','🙈'], sarcastic:['🙄','😏'], playful:['😄','🎉','😎'], lazy:['😴','🛋️'], neutral:['🙂','👍'],
  },

  responses: {

    greet: {
      warm: {
        warm:["Hey you! So good to hear from you!","Hi! Perfect timing, I was just thinking about you."],
        playful:["Well well well, look who's texting me!","Hey hey! My favourite notification."],
        shy:["Oh, hi! Hey. Good to hear from you.","Hi... um, hey!"],
        formal:["Hello! It's lovely to hear from you.","Good to hear from you. I hope you're well."],
        lazy:["Heyyy. Good timing, I'm bored on the couch.","Hey. I was about to do nothing, so you're welcome."],
        blunt:["Hey. Good, I was hoping you'd text.","Hi. Glad you messaged."],
        sarcastic:["Oh wow, a text. From a person. How rare.","Hey, stranger. Remember me?"],
        neutral:["Hey! Good to hear from you.","Hi! What's up?"],
      },
      neutral: {
        neutral:["Hey.","Hi. What's up?"], shy:["Oh. Hi.","Hey... what's up?"], formal:["Hello.","Good day. What can I do for you?"],
        blunt:["Hey. Something you need?","Hi. What's up?"], lazy:["Yo.","Hey. Sup."], sarcastic:["Hi. Riveting opener.","Hey. Wow. Okay."],
        warm:["Hey! How are you?","Hi there!"], playful:["Heyo!","Yo yo."],
      },
      cold: {
        neutral:["Hi.","Yeah?"], blunt:["What do you want?","Yeah? What?"], sarcastic:["Oh. It's you.","Wow. Hi, I guess."],
        formal:["Hello. I'm a bit busy.","Hello."], shy:["...Hi.","Oh. Um. Hi."], lazy:["Mm. Hey.","Ugh, hey."],
      },
      joke: {
        playful:["Hey! Fun fact: this is me being thrilled.","Hi! Quick, say something funny, I'm bored."],
        sarcastic:["Oh great, my day just improved by like 3%.","Hi! You're a welcome distraction from absolutely nothing."],
        neutral:["Hey! Plot twist: I was about to text you.","Hi! Small talk or big talk today?"],
        blunt:["Hey. Quick, entertain me.","Hi. I was getting bored, so good timing."],
        lazy:["Hey. Don't ask me to move, but hi.","Hi. I'm horizontal and I regret nothing."],
      },
    },

    check_in: {
      warm: {
        warm:["I'm good, thanks for asking! How about you?","Doing well! It's nice that you checked in."],
        shy:["Oh, I'm okay! Thanks for asking. You?","I'm fine... thanks for checking. You okay?"],
        playful:["Living the dream! Mostly. You?","Surviving with style! How about you?"],
        formal:["I'm well, thank you. And you?","Quite well, thank you for asking."],
        lazy:["Chilling. It's been a good lazy day. You?","Doing nothing and loving it. You?"],
        blunt:["I'm good. What about you?","Doing fine. You?"],
        sarcastic:["Oh, living my best life. Obviously. You?","Thrilling. Truly. You?"],
        neutral:["I'm good, thanks! You?","Not bad. You?"],
      },
      neutral: {
        neutral:["Fine. You?","Okay. Busy week."], blunt:["Fine. You?"], shy:["Okay, I guess. You?"], formal:["Fine, thank you."],
        lazy:["Meh. Same as always."], sarcastic:["Oh, fantastic. Truly."], warm:["Okay! Hanging in there."],
        playful:["Eh, can't complain. Well, I can, but won't."],
      },
      cold: {
        neutral:["I'm fine.","Fine."], blunt:["Fine. Why?"], formal:["I am fine, thank you."], sarcastic:["Great. Thanks for asking, finally."],
        shy:["I'm okay.","Fine..."], lazy:["Meh."],
      },
      joke: {
        playful:["Fantastic! Don't ask follow-up questions, that's my secret.","Still alive, still fabulous!"],
        sarcastic:["Peak performance. Can you tell?","Wonderful. I'm basically glowing."],
        neutral:["Pretty good! Ask me again after coffee.","Alive and mostly functional!"],
        blunt:["Alive. Mostly. You?"], lazy:["Horizontal. Highly recommend it."],
      },
    },

    compliment: {
      warm: {
        warm:["Aw, thank you! That really means a lot.","That made my day, thank you!"],
        shy:["Oh! Um... thank you. That's really kind.","Aw... thanks. I'm blushing."],
        playful:["Stop it, you're making me blush! Keep going.","Obviously. But thank you!"],
        formal:["That's very kind of you. Thank you.","Thank you, I appreciate that."],
        lazy:["Aw, thanks. You made my lazy day better.","Ha, thanks. I'll take it."],
        blunt:["Thanks. I appreciate it.","Thank you. That was nice to hear."],
        sarcastic:["Wow, flattery. It's working, unfortunately.","Thanks. I'd say stop, but I don't want you to."],
        neutral:["Thanks! That's sweet.","Aw, thank you."],
      },
      neutral: {
        neutral:["Thanks.","Uh, thanks."], shy:["Oh. Um, thanks."], blunt:["Thanks. Is there something you want?"],
        formal:["Thank you."], sarcastic:["Thanks. That's... a thing to say."], lazy:["Cool, thanks."],
        warm:["Thanks, that's nice."], playful:["Ha, thanks! Weird, but thanks!"],
      },
      cold: {
        neutral:["...Okay.","What's this about?"], blunt:["Cut the flattery. What do you want?","What do you want?"],
        sarcastic:["Sure. What do you actually want?"], formal:["Thank you. Is there something specific?"],
        shy:["Uh... why are you saying that?"], lazy:["Okay, what's the catch?"],
      },
      joke: {
        playful:["I know! I'm basically a masterpiece.","Correct. Please continue."], sarcastic:["Finally, someone with taste."],
        neutral:["Obviously. But thank you!"], blunt:["Accurate. Thanks."], lazy:["True. Hard work looking this effortless."],
      },
    },

    tease: {
      joke: {
        playful:["Oh, it's on. Don't start what you can't finish!","Rude! ...Fair, but rude."],
        sarcastic:["Wow, did you practise that one?","Cute. Did it take you all day?"],
        warm:["Haha, okay, okay, you got me.","You're lucky I like you."],
        blunt:["Ha. Good one. I'll get you back.","Fair. Wasn't expecting that."],
        neutral:["Ha! Okay, that was funny.","Alright, that one was fair."],
        lazy:["Ha. Too tired to fight back. Well done.","Okay, that's fair. No comeback energy today."],
        shy:["Hey! Haha... okay, that was a bit funny.","Um, rude! Haha."],
        formal:["Amusing. I'll allow it."],
      },
      neutral: {
        neutral:["Ha. Okay.","Hm. Funny."], shy:["Um... okay."], blunt:["Not that funny."], formal:["I see. Noted."],
        sarcastic:["Hilarious. Truly."], lazy:["Meh. Sure."], warm:["Okay, okay. Very funny."], playful:["Ha! Okay, fair."],
      },
      cold: {
        neutral:["Not funny.","That wasn't nice."], blunt:["Not funny. Stop."], shy:["...That actually hurt a bit."],
        sarcastic:["Great. Real mature."], formal:["I don't appreciate that."], lazy:["Ugh, really?"],
        warm:["Hey, that kind of stung."], playful:["Ouch. Okay, that one landed wrong."],
      },
    },

    apologise: {
      warm: {
        warm:["Thank you for saying that. It means a lot. We're good.","Hey, it's okay. I appreciate you reaching out."],
        shy:["Oh... thank you. It's okay, really. I appreciate it."], playful:["Apology accepted! You owe me a snack, though."],
        formal:["Thank you. Apology accepted."], lazy:["It's cool. Too tired to be mad anyway."],
        blunt:["Thanks. Appreciate it. We're good."], sarcastic:["Wow, an actual apology. Accepted. Don't make it a habit."],
        neutral:["Thanks for saying that. It's okay."],
      },
      neutral: {
        neutral:["Okay. Thanks.","I'll think about it."], blunt:["Okay. We'll see."], shy:["Um, okay. Thanks."], formal:["Noted. Thank you."],
        sarcastic:["Sure. Okay."], lazy:["Yeah, okay. Whatever."], warm:["Okay, thanks. I need a moment."],
        playful:["Hm. Maybe. Buy me a coffee and we'll talk."],
      },
      cold: {
        neutral:["I'm not ready to talk about it.","Not right now."], blunt:["Sorry doesn't fix it. Not yet."],
        formal:["I'll need some time."], sarcastic:["Great. Sorry fixes everything. Wonderful."],
        shy:["I... don't really want to talk about it."], lazy:["Ugh. Not now."],
        warm:["I appreciate it, but I'm still hurt."], playful:["Nope. Still mad. Try again later."],
      },
    },

    ask_advice: {
      warm: {
        warm:["Of course! I'm happy to help. Tell me what's going on.","Always. What's on your mind?"],
        shy:["Oh! Um, I'll try. What's going on?"], playful:["Ooh, advice time! Hit me with it."],
        formal:["Certainly. Please tell me more."], lazy:["Sure, I'll help. No promises on effort, though."],
        blunt:["Sure. Give me the details and I'll be honest."], sarcastic:["Oh, you want my wisdom? Fine. Go ahead."],
        neutral:["Sure. What's going on?"],
      },
      ask_info: {
        neutral:["Depends. What's going on?","What's it about?"], shy:["Um... what kind of advice?"], blunt:["About what? Be specific."],
        formal:["Could you give me more context?"], sarcastic:["Advice on what exactly? Be specific."], lazy:["What's it about, exactly?"],
        warm:["Sure, but tell me a bit more first."], playful:["Mystery! What's it about?"],
      },
      cold: {
        neutral:["I'm not the right person for that.","Ask someone else."], blunt:["Not my problem. Ask someone else."],
        formal:["I don't think I'm the right person."], sarcastic:["Sure, because I'm so qualified. No."],
        shy:["Um, I'm not really good at that..."], lazy:["Not now. Ask someone else."], playful:["Nope! Wrong person. Try someone else."],
        warm:["I'm sorry, I can't help with this one."],
      },
    },

    hangout: {
      accept: {
        warm:["Yes! I'd love to {activity}! See you then?","Sounds great. Let's {activity}!"],
        shy:["Oh, okay! Yeah, I'd like that. Let's {activity}.","Um, sure. I'd like that."],
        sarcastic:["Wow, someone finally remembered I exist. Sure, let's {activity}.","Fine, you've convinced me. Let's {activity}."],
        blunt:["Yep. Let's {activity}.","Sure. Works for me."],
        playful:["Yesss! Let's {activity}! Don't be late!","Count me in! This is going to be fun!"],
        formal:["I'd be happy to. Let's {activity}.","That sounds lovely. I'll be there."],
        lazy:["Sure, as long as it doesn't take too much effort.","Okay, I can drag myself out for that."],
        neutral:["Sure! Let's do it.","Sounds good. See you then."],
      },
      decline: {
        warm:["I wish I could, but not this time. Rain check?","Sorry, I can't. I'd really like to another time."],
        shy:["Um... I think I'll pass. Sorry."], sarcastic:["Tempting, but no. I have a busy schedule of avoiding this."],
        blunt:["No. Not interested.","Pass. Not feeling it."], playful:["Ooh, tempting, but nope! Try me later."],
        formal:["Thank you for asking, but I must decline."], lazy:["Nah. I'm staying right here."],
        neutral:["Can't make it. Sorry.","Not this time."],
      },
      ask_info: {
        warm:["Maybe! Where are we thinking?"], shy:["Oh, um... maybe. When?","Um, where would we go?"],
        sarcastic:["Depends. What's the plan, or are we winging it?"], blunt:["Where? When? Give me details."],
        playful:["Ooh, what's the plan?"], formal:["Could you tell me more about the plans first?"],
        lazy:["Depends. How much walking is involved?"], neutral:["What did you have in mind?","Maybe. What's the plan?"],
      },
      reschedule: {
        warm:["Not then, sorry! How about {time}?","I'd love to, just not then. Does {time} work?"],
        shy:["Um, not then, I think. Maybe {time}?"], sarcastic:["Of course you pick the one time that doesn't work. How about {time}?"],
        blunt:["Not then. {time} works."], playful:["Argh, bad timing! {time} instead?"],
        formal:["That doesn't suit me, unfortunately. Would {time} work?"], lazy:["Not then. Maybe {time}? I'll try to be awake."],
        neutral:["Not then. Maybe {time}?","Not then. How about {time}?"],
      },
      counter: {
        warm:["How about we {altActivity} instead? I'd enjoy that more!"], shy:["Could we maybe {altActivity} instead?"],
        sarcastic:["Or, wild idea, we {altActivity} instead."], blunt:["No to that. {altActivity} instead?"],
        playful:["Ooh, what if we {altActivity} instead?"], formal:["Might I suggest we {altActivity} instead?"],
        lazy:["Can we {altActivity} instead? Less effort."], neutral:["How about we {altActivity} instead?"],
      },
      joke: {
        playful:["Ha! Ask me again when I'm not busy being fabulous.","Hmm, let me check my calendar. Nope, still fabulous."],
        sarcastic:["Hang out? With you? Let me clear my very full schedule."], neutral:["Hang out? Bold of you to ask."],
        blunt:["Ha. Ask me again later."], lazy:["Ha, you want me to leave the couch? Bold."],
      },
    },

    favour: {
      accept: {
        warm:["Of course! Happy to help.","Sure, count on me!"], shy:["Um, okay. I'll try to help."],
        sarcastic:["Fine. I'll help. You owe me one."], blunt:["Sure. I'll do it.","Okay. I'll help."],
        playful:["You got it! Favour mode: activated!"], formal:["Certainly. I'd be glad to help."],
        lazy:["Ugh, fine. I'll help. Just this once."], neutral:["Sure, I can help.","Yeah, no problem."],
      },
      decline: {
        warm:["I'm so sorry, I can't help with this one."], shy:["Um, sorry, I don't think I can..."],
        sarcastic:["Oh sure, let me drop everything for you. No."], blunt:["No. I can't do that.","Not doing that. Sorry."],
        playful:["Ha, no way! Ask someone else, buddy!"], formal:["I'm afraid I'll have to decline."],
        lazy:["Nope. Too much effort."], neutral:["Sorry, I can't help.","Not this time."],
      },
      ask_info: {
        neutral:["Depends. What is it?","What do you need exactly?"], warm:["Maybe! What do you need?"],
        shy:["Um... what kind of favour?"], sarcastic:["A favour? Sounds suspicious. What is it?"],
        blunt:["What is it? Be specific."], playful:["Ooh, mysterious! What is it?"],
        formal:["Could you explain what you need first?"], lazy:["What is it? How long will it take?"],
      },
      reschedule: {
        neutral:["Can't right now. Ask me later?","Not now. Maybe {time}?"], warm:["I'd love to help, but not right now. Maybe {time}?"],
        shy:["Um, can it wait until {time}?"], sarcastic:["Sure, at a better time. Like {time}."], blunt:["Not now. Ask {time}."],
        playful:["Bad timing! Ask me {time}?"], formal:["I can't at the moment. Perhaps {time}?"], lazy:["Not now. Maybe {time}?"],
      },
      counter: {
        neutral:["I can do part of it, not all.","I can help a little. Not all of it."], warm:["I can help with part of it. Is that okay?"],
        shy:["Um, I can only do some of it. Is that okay?"], sarcastic:["I'll do a bit. Don't push it."], blunt:["I'll do half. That's it."],
        playful:["I'll do the fun half!"], formal:["I can assist with part of this."], lazy:["I'll do a bit. No more."],
      },
      joke: {
        playful:["A favour? Bold. Ask me again when I'm in a good mood!"], sarcastic:["A favour? From me? Cute."],
        neutral:["You're asking me? Bold."], blunt:["Ha. No."], lazy:["Ha. Funny. Ask someone else, maybe."],
      },
    },

    _general: {
      busy: {
        neutral:["Busy right now. Text you later.","Can't talk now. Later?"], warm:["Sorry, caught up with something. Talk later?"],
        shy:["Um, I'm busy right now. Sorry."], sarcastic:["Busy. Surprisingly, I have a life."], blunt:["Busy. Later."],
        playful:["Busy bee mode! Later!"], formal:["I'm occupied at the moment. I'll reply later."], lazy:["Busy. Maybe. Later."],
      },
      annoyed: {
        neutral:["You already asked. Give me a minute.","I heard you the first time."], warm:["Hey, I got it. Please give me a minute."],
        shy:["Um... I got your message. Please wait."], sarcastic:["Wow, you really love texting me. Calm down."],
        blunt:["Stop spamming me."], playful:["Easy, tiger! One text at a time!"], formal:["I received your message. Please be patient."],
        lazy:["Ugh, I saw it. Stop."],
      },
    },
  },
};

export default LIBRARY;
