# Four-minute demo

**Before you start:** open the app on one phone. After a rehearsal, press Delete everything in Profile, type your name and choose Caller. To switch role, press the menu button at the top. With two or three phones, press New code on one, use Invite others, then give each phone its own role. Any laptop or iPhone can join at https://jeevanvaani-805e.web.app. Switch on "On duty" on the dispatcher's and ASHA worker's phones.

| Time | Do | Say |
|---|---|---|
| 0:00 | Start screen | "On an emergency call, the first minutes go on working out what happened and where. JeevanVaani turns the call into a ticket while the caller is still talking." |
| 0:25 | Caller: press Tap and speak and agree, then speak. Or play "Bleeding after a birth" | "The caller mixes Odia, Hindi and English. Nothing is written down until they agree." |
| 0:40 | Caller: press Share my location | "The dispatcher gets the exact spot, not just a village name." |
| 0:45 | The dispatcher's phone rings, even when locked. Open the RED call | "RED after under five seconds of speech. Here is the rule and the exact words that triggered it. The phone number was removed before it was saved." |
| 1:15 | Press Send help, then Confirm and send | "The system suggests, the dispatcher confirms. The ASHA worker's phone rings, and the caller sees that help is coming and about when." |
| 1:40 | Switch to ASHA worker: press I am on my way | "One large button at a time. This also works without internet, and is shared once it is back." |
| 1:50 | Caller: type "jhada hauchi", then answer Yes, No, Yes | "If the words are unclear, three taps find the danger. The call goes from AMBER to RED, and the advice is there from the first message." |
| 1:55 | Caller on the Android phone, with your own second number added as family: wait for the countdown | "Their family gets an SMS with the problem and a map link. The steps are read aloud one by one, so both hands stay free." |
| 2:00 | Play "A small cut" | "The caller says the word blood. It stays GREEN, because they also said it has stopped." |
| 2:25 | Play "Pregnant, with a headache", open it as dispatcher and press RED | "It does not know 'darkness in front of the eyes'. It says AMBER. The dispatcher knows better and sets RED." |
| 2:55 | Switch to Admin: press Learn from 1 new correction | "That correction is now training data. v2 is compared with v1 on the same synthetic test set." |
| 3:20 | Play the pregnancy call again | "Same words, now RED. The model can only raise AMBER, and only for review." |
| 3:40 | Switch to Auditor: Privacy | "No audio kept, details removed, every view recorded. A human makes every final decision." |

**If something fails:** no microphone, type the words or play the script. No internet, everything still works except map pictures and, on many phones, speech.

## Questions judges may ask

**Is this an AI doctor?** No. It extracts, sorts and reads scripts. Written rules set the level and a person decides.

**How accurate is it?** On 200 synthetic calls, RED recall went from 71.4% to 83.3% after one retraining, with precision near 95%. It has never been tested on real calls. Details are in the model card.

**What about the RED calls it misses?** In that test they stayed AMBER, which still goes to a person. None went to GREEN. The Yes and No questions are there to catch more of them, but we have not measured that with real callers.

**Why not use a large language model?** A dispatcher must see why a call is RED. A rule number and the caller's own words can be checked in seconds, and they work offline.

**Do two phones see the same call?** Yes, with the same team code, through a Firebase database. Without internet a phone keeps working and sends its changes later.

**Is it connected to 108 or 112?** No. Hospitals, workers and ambulances here are fictional.

**How good is the Odia?** The rules read Odia in both scripts. Speech recognition depends on the browser or phone, and Odia support varies, so typing always works.

**Who approved the first-aid text?** No one yet. Every script is marked as waiting for clinical and language review.
