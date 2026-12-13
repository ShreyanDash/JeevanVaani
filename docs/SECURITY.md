# Security

## The phone app

Without a team code, everything is in the app's private storage on the phone. With one, the same data is also in a Firebase Realtime Database in Singapore.

| Point | How it is |
|---|---|
| Consent | No words are accepted before "Yes, I agree". After a "No" the call is deleted at once. |
| Personal details | Phone, Aadhaar, PAN, OTP, names and house numbers are removed before saving. `npm test` compares 34 cases with the Python version. |
| Audio | Never saved. The phone's speech service may send audio to its maker. |
| Team code | 8 random letters and numbers, about a thousand billion combinations, so guessing one is not practical. The database refuses anything without a valid code, and codes cannot be listed. **The code is the only key:** anyone who has it can read, change and delete the team's calls, with any role. |
| What is shared | Calls after removal of personal details, corrections, learned versions, the activity log, and the names people typed on the start screen. Removal happens on the phone, before sending. |
| Exact place | The team gets it only when the caller presses Share my location. It is then readable like the rest of the call, and the Auditor screens hide it. Ringing notifications name the village only. |
| Close family | Names and numbers are in the phone's storage only, never in the team's data. `npm test` checks this. Delete everything removes them. |
| Family SMS | Sent from the caller's own SIM, for real calls by a Caller, never for samples. It holds the caller's name, the problem, up to 90 letters of what they said after personal details are removed, and a map link. SMS is not encrypted. There is a 10 second countdown with Do not send. The app asks for permission to send SMS only, so it cannot read any. |
| Invite link | Holds the team code after `#`, so browsers do not send it to the website. Anyone who gets the link can join. |
| Website | Public, with a content security policy. It holds no calls itself. |
| Misuse | Anyone who takes the database address out of the app or website can make teams of their own and use up the free quota. Real use needs sign-in and Firebase App Check. |
| Network | Firebase when there is a team code, map pictures, and links the user opens. Unencrypted HTTP is off, and Android backup of the data is off. |
| Roles | They shape what each screen shows. **They are not protection:** there is no password, and anyone holding the phone can choose any role. |
| Storage | Protected by Android's app sandbox, **not encrypted by the app**. Use made-up data only. |
| Activity log | Cannot be edited in the app and keeps the newest 500 entries. Delete everything removes it. In a team, someone could change it by writing to the database directly. |

The rest of this page is about the optional Python server in `backend/`, which the app does not use.

## What protects the caller

| Risk | What is in place | Test |
|---|---|---|
| Recording without agreement | No words are accepted before consent. A "no" ends the call with the 112 and 108 notice. | `test_consent_required` |
| Voice kept on disk | No audio is stored. The optional upload for Whisper works on a temporary file that is deleted straight away. | `/health` reports the count |
| Names and numbers in storage | Phone, Aadhaar, PAN, OTP, name and house number are removed before anything is saved. | `test_redaction` |
| Names, numbers and tokens in logs | A filter cleans every log line, including errors and web addresses. | `test_redaction_in_logs`, `test_access_log_lines_are_clean_and_readable` |
| Reading another caller's call | Every call and socket checks the owner, and unknown and forbidden both answer 404. | `test_call_ownership_http_and_ws` |
| Too much access | One permission table for five roles. ASHA workers see only their own tickets. Auditors see the village, never the landmark. | `test_rbac` |
| Leaked alert links | A link token opens one ticket only, and expires. | `test_link_token_is_for_one_incident` |
| Tampered audit log | Append-only, enforced in the app and by SQLite triggers. | `test_every_view_is_audited` |
| Demo settings used for real | Outside `APP_ENV=dev` the server refuses the default password and a missing `JWT_SECRET`. | `test_production_guard` |
| The open demo used for real | Accounts open without a password only when `APP_ENV=dev`. Every other mode asks. | `test_open_access_is_for_dev_only` |
| Password guessing | Sign-in is rate limited. | `test_rate_limiter` |

## Scan results

Run on 12 December 2026 on this machine, with bandit, pip-audit and eight live probes written for this app.

| | Before | After |
|---|---|---|
| Code findings (bandit) | 0 | 0 |
| Known package vulnerabilities (pip-audit) | 0 | 0 |
| Live probes passed | 8 of 8 | 8 of 8 |

Both are clean because the protections were built in from the start, so there is no dramatic before and after. "Before" is the first complete backend, "after" is the version with the fixes below. The reports are in `backend/security/reports/`. To run it again:

```powershell
cd backend
.venv\Scripts\python -m security.run_scan after
```

`npm audit` first reported an old `postcss` inside Next.js. An override in `package.json` fixed it, and it now reports 0.

**Found by hand during testing, not by the scanners, and fixed:**

1. After a dispatcher lowered a call, a new danger sign such as "not breathing" could leave it lowered. Now any new, more serious rule raises it again.
2. After an override to RED, the ticket still showed the AMBER advice. The advice now follows the dispatcher's level.
3. The log filter broke the web server's request lines. They now print cleaned.

## Limits to know before any real use

- **Encryption at rest is off until you set `ENCRYPTION_KEY`.** It covers transcripts, notes, timeline, corrections and alert text. The short evidence phrases, village and landmark in the ticket itself are not encrypted.
- Transcripts stay until someone deletes the database. There is no automatic deletion.
- Name redaction follows spoken patterns such as "mera naam". A name said another way can get through.
- Text typed into the demo is redacted by the server, so it crosses the network first. Speech recognition is done by the browser or the phone, and its maker may process the audio on its own servers.
- Live updates pass the sign-in token in the socket address, because browsers cannot set headers there. It is removed from this app's logs, but a proxy in front could record it.
- The rate limiter and live updates live in one process. Several servers would need shared ones.
- **The demo has no password.** Anyone who can reach the server can open any account, admin included. Set `OPEN_ACCESS=0` to ask for a password.
- With passwords on, all demo accounts share one.
