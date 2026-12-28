# Operations runbook

How to run, deploy, and fix this system. Written for the engineer on call,
who may not be the engineer who built it.

> **Known gaps, 23 December 2026.** No model is registered in the Django admin,
> so the steps below that use the admin do not work yet. Use a Django shell. The
> `SyncRecordsOlderThan72h` metric is always zero: the server cannot count
> records it has not received. See `CHECKLIST-AUDIT.md`.

## Run it locally

```bash
docker compose up -d                     # PostgreSQL 16 + Redis 7
cd backend
python -m venv .venv && ./.venv/bin/pip install -r requirements-dev.txt
DB_PASSWORD=mmdsa-dev DB_SSLMODE=disable ./.venv/bin/python manage.py migrate
DB_PASSWORD=mmdsa-dev DB_SSLMODE=disable ./.venv/bin/python manage.py seed_geography
DB_PASSWORD=mmdsa-dev DB_SSLMODE=disable ./.venv/bin/python manage.py seed_programme
DB_PASSWORD=mmdsa-dev DB_SSLMODE=disable ./.venv/bin/python manage.py runserver
# Test on PostgreSQL, the engine the pilot runs. SQLite hides real faults:
DB_PASSWORD=mmdsa-dev DB_SSLMODE=disable ./.venv/bin/python -m pytest tests/

cd ../dashboard
npm install && npm run dev               # proxies /api to localhost:8000
```

## Deploy

Deployment is a deliberate operator act, not a push trigger.

```bash
cd infra
npm ci
npx cdk diff --context env=pilot         # read this. all of it.
npx cdk deploy --context env=pilot --all
```

Order on first deploy: Network, Data, App, Observability. CDK resolves the
dependencies itself. Before the first deploy with real data, the go-live
list in the README is binding: TLS certificate ARN, every secret replaced,
`TERMII_WEBHOOK_SECRET` set, ethics approvals on file. Also set an AWS
billing alarm — cost surprises are incidents too.

### The demonstration on Vercel

Each push to `main` publishes the demonstration. A push to another branch builds
nothing: `git.deploymentEnabled` in `vercel.json` stops it. A preview has no
database settings, so it can only fail.

Do not give previews the settings of the live demonstration. Each build reloads
the made-up data, so a preview would erase the live copy.

## Roll back

- **Application**: `git revert` the offending commit, push, redeploy the app
  stack. Under five minutes.
- **Infrastructure**: a failed stack update rolls back automatically; a bad
  successful one reverts by deploying the previous commit's synth.
- **A bad alert rule change**: no deploy needed — set `is_enabled=false` or
  restore the threshold in the admin; the audit log holds every prior value.

## The texts about a positive result

The engine runs every 15 minutes and looks for a positive result that nobody has
acknowledged.

| Time after result entry | Who gets one text | Setting on the `POS_UNACK` rule |
|---|---|---|
| 2 hours | Each facility supervisor of that facility | `threshold_value` |
| 6 hours | Each state supervisor of that state | `threshold_value` plus `escalate_after_hours` |

- The texts accept no reply. The facility supervisor acknowledges the result in
  MMDSA, on the Tests page. The alert has a button that opens the result.
- The text to the state stops only when the result itself is acknowledged.
- If the log says "was not texted", no such supervisor with a telephone number
  exists. Create one with `provision_user`.
- The sender name is MMDSA. Termii must approve it before any text arrives.

## The WhatsApp reminders

The scheduler sends each mentor mother her most urgent tasks: the Baby Code, what
to do, and by when. It never sends a name, a result or a clinical word.

| Time (Lagos), Monday to Saturday | Name | Who gets it |
|---|---|---|
| 07:30 | `tasks_today` | Each mentor mother who agreed and has an open alert |
| 15:00 | `urgent_tasks` | The same, but only if an open alert is critical |

- A reminder gives three tasks. TASKS gives the full list. Each child has one line.
- Each line comes from the record as it is now. Work that is done is left out, and
  so is a child who died, moved away or finished. The alert can still be open.
- If nobody has acknowledged a positive result, the line tells her to call the
  supervisor and not to contact the family yet.
- She gets nothing before she agrees. A supervisor records the agreement on the
  Reminders page, or she turns it on in Settings.
- STOP ends the messages. After that, only she can start them again.
- If WhatsApp does not deliver a reminder in two hours, she gets a text with the
  first task.
- The bot answers TASKS, STOP and START. It answers all other messages with
  instructions, and does not store them. It cannot close a task.
- The bot does not answer an unknown number.
- A state programme manager or a system administrator can pause a reminder on the
  Reminders page. The audit log records it.

### Connect WhatsApp

Until all four values are set, no reminder is sent.

1. Make a WhatsApp Business account at Meta with a new telephone number. A number
   that a person uses in the WhatsApp app does not work.
2. Set the display name to MMDSA. Do not put APIN, HIV, mother or clinic in the
   name, the picture or the description. She sees them above each message.
3. Submit the three templates below, for one, two and three tasks. Use the category "utility", the language
   "English" (`en`) and the parameter format "named".
4. Set `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET` and
   `WHATSAPP_VERIFY_TOKEN`. Use a permanent token. A test token stops after some
   hours. You choose the verify token.
5. Register `/api/v1/messaging/webhooks/whatsapp/` as the webhook. Subscribe to
   `messages`.
6. Turn on one test handset. Then run
   `whatsapp.run_reminder("tasks_today")` from a shell and send STOP.

`mmdsa_tasks_1`:

```text
MMDSA reminder. {{summary}}

Task 1. {{first}}

Talk to the family in private. Then record in MMDSA what you did. If you cannot do a task today, call your supervisor.

Reply TASKS for your full list, or STOP to stop these messages.
```

`mmdsa_tasks_2`:

```text
MMDSA reminder. {{summary}}

Task 1. {{first}}
Task 2. {{second}}

Talk to the family in private. Then record in MMDSA what you did. If you cannot do a task today, call your supervisor.

Reply TASKS for your full list, or STOP to stop these messages.
```

`mmdsa_tasks_3`:

```text
MMDSA reminder. {{summary}}

Task 1. {{first}}
Task 2. {{second}}
Task 3. {{third}}

Talk to the family in private. Then record in MMDSA what you did. If you cannot do a task today, call your supervisor.

Reply TASKS for your full list, or STOP to stop these messages.
```

Meta asks for an example of each value. Use these:

| Value | Example |
|---|---|
| `summary` | You have 3 tasks today. |
| `first` | BX7K2MQP: URGENT. Call your supervisor today, before you contact the family. |
| `second` | BR4TN8WC: did not come on Tue 6 January. Visit the family and agree a new day. |
| `third` | BM6PH3VE: the appointment is on Wed 14 January. Remind the family, and ask if they can come. |

The words for each kind of task are in `backend/apps/messaging/guidance.py`. They
are values, so a change there needs no approval. Do not change a template in the
code alone. Meta sends the text that it approved. A
new text needs a new template.

## When an alarm fires

**`EidResultsUnacknowledged48h` (the one that matters most).** A positive
result has sat unacknowledged past the SLA. This is a programme failure
before it is a technical one: check the alert row and its escalations in the
admin, confirm SMS delivery for the facility (below), then call the LGA
coordinator. The system's job was to make this visible; yours is to make
someone act.

**`SmsDeliveryFailed` rising.** Check `OutboundMessage` rows with status
FAILED/EXPIRED and their `last_error`. Termii-side errors (HTTP 4xx from the
gateway) mean the account or sender ID; carrier DND failures mean the
number. A gateway that times out can have delivered the first attempt, so a
retry can send a reminder twice. Failed messages are replayable: re-queue by resetting status to
QUEUED and calling `send_message.delay(id)` from a shell — dispatch
re-checks state, so a message already marked as sent is not sent again.

**`SyncRecordsOlderThan72h`.** A handset is holding visit records. Find the
device in `/api/v1/visits/sync-batches/`, identify the mentor mother through
her supervisor, and get the handset somewhere with signal. This is a
field-operations page, not a server page.

**Webhook signature failures in the logs.** One or two: noise on the open
internet. A stream: either the Termii dashboard secret and
`TERMII_WEBHOOK_SECRET` have drifted (re-sync them) or someone is probing;
the endpoint fails closed either way and the WAF holds the volume.

**Database unreachable.** The app's readiness endpoint goes 503 and the
pipeline stops promoting; the health endpoint stays 200 so the ALB does not
destroy instances that cannot fix the database. Check RDS events first; the
instances are fine.

## After any incident

Write the blameless note the same day: what was seen, when, what was done,
what will prevent it. File it in `docs/incidents/` by date. An incident that
produced no note will repeat.

## Where things are

| Thing | Place |
|---|---|
| API schema (authenticated) | `/api/v1/schema/docs/` |
| Evaluation numbers | `/api/v1/metrics/summary/` |
| Audit trail, soft-deleted rows, alert rules | Django admin |
| CloudWatch dashboard and alarms | Observability stack, `MMDSA/Programme` namespace |
| Programme thresholds | `settings.PROGRAMME` (deploy-time) and `AlertRule` rows (runtime) |
