# Mentor Mother Digital Supervision Application (MMDSA)

A supervision system for the PMTCT pilot in Nigeria: server, supervisor
dashboard, Android app and AWS infrastructure. A joint project of APIN and
DataPharm Technologies Limited.

**See it:** <https://mmdsa-demo.vercel.app>. All data there is made up.

## What this system is for

An HIV-exposed infant tests positive. The result reaches the facility. In a paper
system nothing tells a person to act until somebody reviews a register, and that
can take weeks. During that time the infant gets no treatment.

This system makes the time between a result and an action visible, short and
measurable. Everything else in this repository supports that purpose, or keeps
the families safe.

## Status, 29 December 2026

| Part | State |
|---|---|
| Server and API | Built and tested. Runs in the demonstration |
| Supervisor dashboard | Built and tested. Runs in the demonstration. The pilot sign-in is not complete |
| Android app for mentor mothers | Built. Passes its test on Android 9, 14 and 16 emulators. Not tested on a real phone |
| Text messages (Termii) | Built. Never tested on a real phone network |
| WhatsApp reminders | Built. Off until a Meta business account exists |
| AWS infrastructure | Written as code. Never deployed |

**The pilot cannot start yet.** See [Before the pilot](#before-the-pilot).

## How the parts connect

```mermaid
flowchart LR
  S[Supervisor<br>dashboard] --> API
  M[Mentor mother<br>Android app] <--> API
  API[Server<br>Django REST API] --> DB[(PostgreSQL)]
  API --> Q[Scheduler and queue<br>Celery, Redis]
  Q --> DB
  Q --> T[Termii<br>text messages]
  Q --> W[Meta<br>WhatsApp]
  T <--> P[Mentor mother's<br>telephone]
  W <--> P
```

1. A supervisor enters a result on the dashboard.
2. The server raises an alert. Its rules are fixed, and there is no AI.
3. The mentor mother gets a message with a code and no name.
4. She visits the family and records the visit in the app, with or without a
   network. The server checks the location.
5. If nobody acknowledges a positive result, the facility supervisor gets a text
   after 2 hours, and the state supervisor gets one after 6 hours.

## Repository layout

| Folder | Contents | Guide |
|---|---|---|
| `backend/` | Django 5.2 and Django REST Framework | [Runbook](docs/RUNBOOK.md) |
| `dashboard/` | Supervisor dashboard. React, TypeScript, Vite | [Dashboard](dashboard/README.md) |
| `mobile/` | Android app. React Native, Expo | [Android app](docs/MOBILE.md) |
| `infra/` | AWS CDK in TypeScript. Four stacks | [Infrastructure](infra/README.md) |
| `scripts/` | Release scripts for the server and the dashboard | [Infrastructure](infra/README.md) |
| `docs/` | Runbook, Android guide, and [checklist review](docs/CHECKLIST-AUDIT.md) | |

Parts of the server, in `backend/apps/`:

| App | Purpose |
|---|---|
| `accounts` | Users, five roles, and the area that each user can see |
| `registry` | States, facilities, mentor mothers, families, infants |
| `visits` | Home visits, location check, and the exchange with the phone |
| `eid` | Infant test appointments, samples, results, start of treatment |
| `alerts` | The alert rules |
| `messaging` | Text messages, WhatsApp, the privacy guard, and replies |
| `audit` | The audit trail and the retention jobs |
| `common` | Encrypted fields, metrics, shared code |
| `demo` | The public demonstration. The pilot does not install it |

## Run it on your computer

You need Python 3.12 or later and Node.js 22.

**The demonstration**, with made-up data and entry with one click:

```bash
cd backend
python -m venv .venv && ./.venv/bin/pip install -r requirements-dev.txt
export DJANGO_SETTINGS_MODULE=config.settings.demo USE_SQLITE=1
export FIELD_ENCRYPTION_KEY=$(./.venv/bin/python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")
./.venv/bin/python manage.py migrate
./.venv/bin/python manage.py seed_demo      # erases the database first
./.venv/bin/python manage.py runserver

# In a second terminal
cd dashboard
npm install
VITE_AUTH_MODE=demo npm run dev
```

**An empty system**, as the pilot starts. Use a new terminal:

```bash
cd backend
export USE_SQLITE=1
./.venv/bin/python manage.py migrate
./.venv/bin/python manage.py seed_geography   # states and local government areas
./.venv/bin/python manage.py seed_programme   # alert rules and message texts
```

The pilot uses PostgreSQL, and SQLite hides some faults. The
[runbook](docs/RUNBOOK.md) shows how to work with PostgreSQL and Redis.

**The Android app.** GitHub builds it. Open Actions, select "Android", open the
newest run, and download `mmdsa-demo`. You must sign in to GitHub.

## Tests

```bash
cd backend   && USE_SQLITE=1 ./.venv/bin/python -m pytest tests/
cd backend   && USE_SQLITE=1 ./.venv/bin/python -m pytest tests_demo/ --ds=config.settings.demo
cd dashboard && npm test
cd mobile    && npm install && npm run check
cd infra     && npm install && npx cdk synth --context env=pilot
```

GitHub runs the server, dashboard and infrastructure checks on each push, with
PostgreSQL. A change in `mobile/` also builds the app and uses it on three
emulators.

## Rules that shape the code

**A message names no person and no illness.** Other people can read a message on
her phone, and it can disclose the status of a child or of the mentor mother. A
message identifies an infant by the Baby Code only. `apps/messaging/guards.py`
checks each complete message, and stops one that contains a clinical word, a
telephone number, a date or an address. A template cannot insert a name. The
guard cannot recognise a name that a person types into a template, so a second
person must read each new template.

**A supervisor enters clinical data. A mentor mother does not.** She is a peer
supporter, not a clinician. The server enforces this with `CanEnterClinicalData`.
The audit trail can then always say who recorded a result.

**The server decides if a visit was at the house.** A person can defeat a check
that runs on a phone. There are five verdicts, because honest failures exist: a
wrong household point, a weak signal under a roof, or a poor receiver. Only
`OUT_OF_RANGE` raises a flag. Its text asks the supervisor to check the household
point, and accuses nobody.

**The default is no access.** A model that is not in `SCOPE_PATHS` returns no
rows. A developer who forgets this step sees an empty list immediately. With the
opposite default, each user could see each patient, and no test would fail.

**The phone stores no name.** It keeps codes, tasks and visits, all encrypted.
When she needs a name or a number, the app asks the server, and the server
records it.

**No street map of households.** The company that supplies the map would learn
where each family lives.

## Messages to mentor mothers

| Way | Use |
|---|---|
| WhatsApp | 07:30: open tasks. 15:00: urgent tasks. Monday to Saturday. The bot answers TASKS, STOP and START |
| Text message | If WhatsApp does not deliver in two hours. Also for a mentor mother with no smartphone, who replies with a keyword |
| Android app | The same tasks, and the visit record |

She gets no WhatsApp reminder before she agrees. After STOP, only she can start
the reminders again.

If the pilot starts before the phones arrive, run `seed_programme --sms-only`.
This stops the two rules that watch the phones, so that supervisors do not get
alerts about phones that do not exist.

## The API

The API is at `/api/v1/`. Its documentation is at `/api/v1/schema/docs/`, after
sign-in.

- Each list shows only the user's own area.
- If a role may not read names, the response does not contain them.
- A change of state is a POST action, not an edit of a status field.
- Termii and WhatsApp call `/api/v1/messaging/webhooks/`. The server checks the
  signature of each call, and refuses all calls until the secret is set.

## The public demonstration

`config/settings/demo.py` runs the system on made-up data, and `vercel.json`
publishes it. Each push to `main` publishes it again. **It must never hold a
patient record.**

- Only the demonstration settings install the one-click entry. The pilot cannot
  turn it on.
- The data loads again each night at 02:00, Lagos time.
- The server discards names, telephone numbers, addresses, visit notes and real
  positions before it saves (`apps/demo/scrub.py`).
- It sends no text and no WhatsApp message.

## Decisions that need sign-off

| Decision | Reason |
|---|---|
| The pilot states are Ogun and Plateau (September 2026) | They load from `apps/registry/fixtures/geography.json`. No state name is in the code, and a test checks this. To change the site, edit that file |
| Django 5.2 LTS. Annex B says 4.2 | Support for 4.2 ended in April 2026. Support for 5.2 continues to 2028 |
| Load balancer with AWS WAF. Annex B says API Gateway | The same rate limits and filters, with one step less and no charge for each request |
| SQLCipher on the phone. The proposal says WatermelonDB | WatermelonDB does not encrypt the records |
| WhatsApp reminders. The proposal does not have them | The protocol, the consent form and the data protection annex must describe them. Meta is a new data processor outside Nigeria |

## Before the pilot

Each item in the first list stops the pilot. The evidence is in the
[checklist review](docs/CHECKLIST-AUDIT.md).

**Build**

1. Add the second-factor step to the dashboard sign-in. The identity service
   requires it, and nobody can sign in without it.
2. Add the missing settings to the launch script of the servers.
3. Add the route from the pilot dashboard to the API.
4. Send the server logs to CloudWatch, and add error tracking.

**Arrange**

1. Get the NHREC and state ethics approvals (Annex C). Confirm which committee
   applies.
2. Get a clinician to approve the words of the messages
   (`backend/apps/messaging/guidance.py`).
3. Register the sender name MMDSA with Termii. Then test on MTN and Airtel
   phones. **This is the largest risk:** the system depends on two-way text
   messages, and nobody has tested them on a real network.
4. Open the WhatsApp business account.
5. Make the signing key for the Android app, and select how mentor mothers get
   the app.
6. Test the app on the cheapest phone that the pilot will use.
7. Translate the app into Hausa, Igbo and Yoruba.

**Set, before real patient data enters**

1. Set a TLS certificate. Without one the connection is not encrypted, and the
   CDK gives a warning.
2. Replace each `REPLACE_AFTER_DEPLOY` value in Secrets Manager, and set
   `TERMII_WEBHOOK_SECRET`. The pilot does not start without them.
3. Set a real alarm address (`--context alarmEmail=...`).

## Known limits

- Only a positive result sends texts to supervisors. The other alerts show on the
  dashboard and send no text to supervisors.
- Only an alert about a positive result closes by itself when the work is done.
  The others stay open on the Alerts page.
- The 7-year retention job only simulates. There is no procedure to erase a
  record.

## Report a security problem

Do not open a public issue, and do not put patient data in this repository. Tell
the project team directly.
