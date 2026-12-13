<img src="docs/images/logo.png" alt="JeevanVaani logo: a green cross with a leaf" width="96">

# JeevanVaani

**Voice emergency help for rural India.** Say or type what is wrong in Odia, Hindi, English or a mix. JeevanVaani works out how urgent it is, tells you what to do until help arrives, and gives the dispatcher and the ASHA worker a clear ticket.

**Try it now: https://jeevanvaani-805e.web.app** (no account and no password: type a name and choose a role)

**Android app: [download JeevanVaani.apk](https://github.com/ShreyanDash/JeevanVaani/raw/main/JeevanVaani.apk)** (8 MB, Android 7 or newer). Only the Android app sends the family SMS by itself and rings while closed.

> This is a hackathon prototype. It does **not** call 112 or send a real ambulance. Every ambulance, worker and hospital in it is made up. In a real emergency, dial 112.

| Get help | On a call | What to do | Help is coming | Dispatcher |
|---|---|---|---|---|
| ![Start screen for the caller, with a large microphone button over morning hills](docs/images/get-help.png) | ![An urgent call under a red sky, with a danger question and the first step of advice](docs/images/on-a-call.png) | ![A sun that beats and counts chest pushes, above the first-aid steps](docs/images/steps.png) | ![Minutes until help arrives, shown as a light on a road at night](docs/images/help-coming.png) | ![The call as the dispatcher sees it](docs/images/dispatcher.png) |

The sky shows how serious the call is, and the hills move when words are heard. The light on the road follows the estimated time. It does not track a real vehicle.

### Tested on a real phone

The caller writes or says "My friend is having severe bleeding what shall i do". The app marks it RED, gives the first-aid steps in Odia and English, and sends a message to close family.

| The call | What the family receives |
|---|---|
| <img src="docs/images/real-call.png" alt="An urgent bleeding call with step 5 of 6 in Odia and English, and a note that the SMS was sent" width="270"> | <img src="docs/images/family-sms.png" alt="The message in Odia with the problem, the caller's words, a map link and a request to call now" width="300"> |

The message says in Odia: very urgent, who needs help, the problem, the caller's own words, the place, "please call now", and that the app has not called 112. This was a test, not a real emergency. Family names and the exact place are covered for privacy.

## The problem

In an emergency, the first minutes are often spent working out what happened, how bad it is and where the person is. It is harder still when the caller is scared and mixes languages, and the nearest help is a health worker in another village.

## What the app does

| For | Feature |
|---|---|
| Caller | Speak or type in mixed Odia, Hindi and English |
| Caller | First-aid steps from the first message, read aloud one at a time, so both hands stay free |
| Caller | Short Yes, No or Not sure questions that find hidden danger |
| Caller | A steady beat for chest compressions when someone is not breathing |
| Family | An SMS with the problem and a map link, sent by itself from the Android app after a 10 second countdown |
| Dispatcher | Every call sorted as RED, AMBER or GREEN, with the rule and the exact words behind it |
| Dispatcher | Suggested ambulance, ASHA worker and hospital. A person always confirms. |
| ASHA worker | The phone rings for a new task, even when the app is closed, with one large button for each step |
| Admin | Corrections by dispatchers retrain the model, and the new version is compared with the old one |
| Everyone | Works without internet for typed calls, levels and first aid. Phones with the same team code share calls. |

**Built to be careful.** Written rules decide first, and the model may only raise a call from AMBER to RED, never lower one. Nothing is written down until the caller agrees. No audio is kept, and phone numbers and names are removed before saving.

**Built with** Next.js, React, TypeScript, Tailwind CSS, Capacitor (Android), Firebase, and Python with FastAPI and scikit-learn as the tested reference.

**More:** [demo script](docs/DEMO_SCRIPT.md), [model card and test results](docs/MODEL_CARD.md), [security](docs/SECURITY.md)

## Use it on any device

| Device | How |
|---|---|
| iPhone, iPad, laptop, any phone | Open https://jeevanvaani-805e.web.app. Use Add to Home Screen or Install in the browser menu to keep it like an app. |
| Android 7 or newer | Install [JeevanVaani.apk](https://github.com/ShreyanDash/JeevanVaani/raw/main/JeevanVaani.apk). Only this one rings when the app is closed. |

Both are the same app, need no laptop, account or password, and share calls with each other. After the first visit the website also opens without internet.

To install the Android app:

1. Download `JeevanVaani.apk` on the phone and open it. Android asks once to allow installing from that app, and may warn that it is not from the Play Store.
2. Type a name, choose a role, press Start. The team code is optional.

Press the menu button at the top to switch role, or hold the Profile button.

| Works offline | Needs the internet |
|---|---|
| Typing a call, sample calls, levels, sending help, tasks, corrections, retraining, first aid text | Sharing calls with a team, map pictures, opening Directions, and speech recognition on many phones, ringing |

**Quick questions:** after the first message the caller gets up to four questions, one at a time, with Yes, No and Not sure. A dangerous answer makes the call RED at once. The questions are in `backend/app/data/questions.json`. They are read aloud when the microphone is off and the phone has a voice for the language.

**Share calls between phones:** press New code on one phone, on the start screen or in Profile, and type that code on the others. A call made on one phone then appears on the rest within a second or two. Without internet, changes wait on the phone and are sent later. Without a code, calls stay on the phone and one phone can play every role in turn.

**Invite others** in Profile sends a link that opens the website with the code filled in. All ASHA phones in a team see, and ring for, every call that was given to an ASHA worker.

**Ringing:** a dispatcher or ASHA worker switches on "On duty" at the top of their page. RED calls and requests for help ring at alarm volume for up to a minute, others make one sound. The Android app does this while it is closed, through its own line to the database, so it shows a small fixed notification and uses some battery. Allow it to run in the background when it asks. The website rings only while its page is open. Switching to a role without calls, such as Caller, pauses it until you switch back. Force-stopping the app ends ringing until it is opened again.

**Hands-free advice:** the steps are read aloud one at a time, with Repeat and Next. If the microphone is on, the app waits until the caller has been silent for 5 seconds, rests the microphone while it reads, and then listens again. A danger question goes first. If nobody answers it for 12 seconds, the steps are read anyway.

**SMS to close family:** up to 5 people can be added on the start screen, on the call screen or in Profile. When a call becomes AMBER or RED, the Android app counts down 10 seconds and then sends them an SMS with the caller's name, the problem, the caller's words and a map link. It sends once more if an AMBER call becomes RED. For GREEN calls the caller can send it with a button. The place is where the phone is at that moment. It does not follow the phone, but **Send new place** sends it again. Normal SMS prices apply. Websites are not allowed to send SMS, so there a button opens the finished message and the person presses send.

**Share my location** on the caller's screen sends the exact spot to the team. **Your call** shows the caller what is happening, and about when the ambulance arrives. The helpers are made up, so from a place more than 100 km from the demo villages the time is counted from the village that was named.

## Build the app again

```powershell
cd frontend
npm install
npm test
npm run android:sync
cd android
.\gradlew.bat assembleDebug
```

The result is `frontend/android/app/build/outputs/apk/debug/app-debug.apk`. It is signed with a debug key, which is fine for sharing by hand and not accepted by the Play Store. The wrapper uses Gradle 9.3.0, because current Android Studio ships JDK 25 and older Gradle cannot run on it.

## Run it in a browser

You need Node 20 or newer. Use `run-demo.ps1` on Windows, `./run-demo.sh` elsewhere, then open http://localhost:3000. Tabs of the same browser share their calls, so Caller and Dispatcher can sit side by side.

## Three demo paths

As Caller, under "Try a sample call". The full run is in [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

1. **Postpartum bleeding** becomes RED at the bleeding line (PPH-02), then PPH-01 at "dizzy".
2. **Small cut** stays GREEN, although the caller says "khoon" (blood).
3. **Correction:** the pregnancy call is AMBER on v1. Set it to RED, retrain as admin, play it again, and it becomes RED through ML-ESC-01.

Keys on an open call: `1` `2` `3` set the level (lowering needs a second press), `Enter` opens Send help and a second `Enter` confirms, `/` writes a note, `Esc` closes.

## How it works

```
speech on the device -> consent check -> redaction -> extraction -> written rules -> model (AMBER to RED only)
  -> dispatcher confirms or changes -> ASHA worker, ambulance, facility -> field updates -> close
  -> corrections -> retraining -> v1 against v2
```

The app is in `frontend/` (Next.js, packed for Android with Capacitor). Its engine is `frontend/lib/local/`: redaction, rules, fields, model, retraining and storage, all on the device.

`backend/` is the same logic in Python with FastAPI and scikit-learn. The app does not need it. It is the reference: `python export_app_data.py` copies its rules, word lists, texts and model into the app, with the answers to 262 calls, and `npm test` fails if the app answers any of them differently. Run the export after every change to the rules. Location sharing, ringing and the caller's live status exist only in the app.

## The online part

The website is on Firebase Hosting and needs no computer of yours to stay on. To publish a new version:

```powershell
cd frontend
npm run build:web
cd ../firebase
firebase deploy --only hosting
```

Team calls are in a Firebase Realtime Database (project `jeevanvaani-805e`, Singapore, free plan). The app talks to it directly from `frontend/lib/local/sync.ts`. The access rules are in `firebase/database.rules.json`. After changing them:

```powershell
cd firebase
firebase deploy --only database
```

To use your own project, change `SERVER` and `SITE` in `frontend/lib/team.ts` and the project in `firebase/.firebaserc`.

## Acceptance criteria

| Criterion | How it is checked |
|---|---|
| RED in under 5 s of speech, with evidence | `test_red_path`. With a live microphone: **check by hand** |
| The GREEN script never escalates | `test_green_path_never_escalates` |
| An override reaches the Learning page | `test_correction_loop`, and seen in the browser |
| Every decision shows rules and phrases | `test_rules`, `test_explanation_format` |
| No audio kept | `test_assignment_field_update_and_closure` |
| Redaction in storage, logs and reports | `test_redaction`, `test_redaction_in_logs`, `test_access_log_lines_are_clean_and_readable` |
| Works with SMS failing | `test_assignment_field_update_and_closure`, and the SMS probe in the scan |
| No emoji, stray gradients or sales words | `npm run check:design`, part of every build |
| Keyboard-only console | Done by hand in the browser |
| Android project builds | `gradlew assembleDebug` succeeds |
| The app answers like the tested server | `npm test` in `frontend/`: 262 calls, 34 redactions, one retraining |

```powershell
cd backend
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m pytest -q
```

## Measured results

200 synthetic test calls, rules and model together: RED recall 71.4% on v1 and 83.3% on v2, RED precision 95.2% and 95.9%, and no GREEN call raised. **v2 still leaves 14 of 84 RED calls at AMBER.** See [docs/MODEL_CARD.md](docs/MODEL_CARD.md).

## Security

Consent first, no audio kept, details removed before saving, and an activity log. Without a team code the app sends nothing to a server. With one, calls go to Firebase, and **anyone with the code can read, change and delete them**. **There is no password and the app does not encrypt its storage**, so it is for made-up data only. See [docs/SECURITY.md](docs/SECURITY.md).

## Limitations

- Results come from synthetic data. Nothing has been tested on real calls.
- Rules and first-aid scripts need clinical review, and the Odia and Hindi text needs a fluent reader.
- Speech recognition depends on the browser or phone. Odia support varies, and many devices have no Odia voice for reading aloud. Typing always works.
- The app does not contact an ambulance. Its "Call 112" button opens the phone dialler.
- There is no live telephony. Calls come from the browser or app.
- The free Firebase plan allows 100 connections at once. A phone on duty with the app open uses two.
- The family SMS needs a SIM with balance and signal. "Sent" means it left the phone, not that anyone read it.
- The team's alerts show and ring inside the app. Team SMS and Whisper exist only in the Python server, and both are untested with real services.
- Road distance is guessed as 1.4 times the straight line at 35 km/h, so travel times are rough.
- Calls stay until you press Delete everything in Profile. Removing the app does not delete a team's online calls, and nothing deletes them automatically.
- The map uses OpenStreetMap tiles. Set `NEXT_PUBLIC_TILE_URL` to use your own.

## Sponsor tools

Both are used while building, on our own made-up or fixed text. No key is inside the app or the website, and the app works without either.

| Tool | What it does here | State |
|---|---|---|
| Adaption | `backend/adaption_expand.py` grows the synthetic training sentences. Our own small model is then trained on them and compared with v1 on the same 200 test calls. | Run on 2026-12-13. Mixed result, so the new model is **not** in the app. It exposed a gap in Hindi and Odia script, which we then fixed in the rules: RED calls caught there rose from 12 to 22 of 42. See `docs/MODEL_CARD.md` |
| Gnani.ai | `backend/gnani_voice.py` records the first-aid texts in Hindi and English, so they play without internet. Odia keeps the device's voice, because Gnani has none. | In use: 32 recordings (the 12 texts added on 2026-12-13 use the device's voice), voice Shivani, checked against the text with speech-to-text. No Hindi speaker has reviewed them yet |
