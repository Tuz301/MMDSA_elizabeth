# Systems checklist review

Review of the branch `web-app-demo` against "The 2026 Complete Systems
Checklist" on 23 December 2026. It replaces the audit of 22 September, which
recorded 37 items as met. Several of those were not. Each verdict here comes from
running the code or reading the exact lines, not from an earlier document.

| Verdict | Items |
|---|---|
| Met | 27 |
| Partly met | 18 |
| Not met | 5 |
| Not applicable, with a reason | 6 |
| Total | 56 |

"Fixed" means that this review found the fault, corrected it on the branch and
added a test (`backend/tests/test_checklist.py`,
`backend/tests/test_state_text.py`, `dashboard/src/test/worklist.test.tsx`).

## Before the pilot can start

Nothing below is deployed. Each item stops the pilot by itself.

1. **Sign-in.** The identity pool requires a second factor. The dashboard has no
   step for it (`dashboard/src/auth/cognito.ts`), so sign-in stops with an error.
2. **Server start.** The launch script does not supply `COGNITO_USER_POOL_ID`,
   `COGNITO_WEB_CLIENT_ID`, `TERMII_WEBHOOK_SECRET`, `REDIS_URL`,
   `ALLOWED_HOSTS` or `AUDIT_BUCKET`. The application refuses to start.
3. **Dashboard to API.** CloudFront has no `/api` route, and the API permits no
   other address. If you add the route, set `TRUSTED_PROXIES=2`, and replace the
   403 and 404 rules, which would change API errors into the dashboard page.
4. **Sender name.** Choose a neutral name, register it with Termii and set
   `TERMII_SENDER_ID`. The application does not start without it.
5. **Logs stay on the server.** The CloudWatch agent is installed and has no
   configuration.
6. **Error tracking.** None.

## All items

### 1. Data layer

| Item | Verdict | Evidence |
|---|---|---|
| 1.1 Queue system | Partly | Celery sends messages outside the request. Appointment reminders and the text to the state supervisor enter the queue. No other alert creates a text. |
| 1.2 Caching | Met | By decision, the server does not cache clinical lists. The dashboard keeps results in memory and clears them when the user changes. |
| 1.3 Indexes | Met | Query plans on PostgreSQL use an index for the EID, alert and appointment worklists. The handset download sorts visits without one, which is acceptable at pilot size. |
| 1.4 Transactions | Met | Fixed. Two people could acknowledge one result at the same moment, and both times were written. The row is now locked. |
| 1.5 Schema and migrations | Met | No difference between models and migrations. The build runs the migrations. |
| 1.6 Normalization | Met | One deliberate copy: an alert keeps the severity its rule had when it was raised. |
| 1.7 Soft deletes | Partly | The models support it. But no screen can delete or restore a record, because no model is registered in the Django admin. |
| 1.8 Pub/sub | N/A | One service. Not necessary at this size. |

### 2. Reliability

| Item | Verdict | Evidence |
|---|---|---|
| 2.1 Retry with backoff | Met | Fixed. If the SMS gateway accepted the call and then sent nothing, the message stayed queued for ever. It is now retried and counted. Each retry also waited a fixed 3 minutes, not the increasing delay that the code claimed. The delay now grows. |
| 2.2 Circuit breaker | Not met | None. Acceptable for the pilot: one outside service and three attempts. |
| 2.3 Idempotency | Met | Fixed. A repeated infant registration created two infants and two test schedules. It now returns the first infant. |
| 2.4 Graceful degradation | Met | Fixed. When the server failed, the overview showed a green 0 and "Every positive result has been seen". It now shows the fault. A Redis fault no longer stops requests. |
| 2.5 Timeouts | Partly | Added for database connection, database query (pilot), sign-in keys and cache. Background jobs have no time limit. |
| 2.6 Dead letter queue | Partly | A failed message stays as a FAILED row and an alarm exists. Replay needs a developer at a shell. Other failed jobs leave only a log line. |

### 3. Scale

| Item | Verdict | Evidence |
|---|---|---|
| 3.1 Rate limiting | Partly | Fixed: the handset limit did not apply at all, and a false address header escaped the webhook limit. The "auth" limit is still used by no page. |
| 3.2 Stateless design | Met | Tokens, not server sessions. Rate counts now go to Redis in the pilot. |
| 3.3 Scaling | Partly | A scaling group is defined in code. It has never been deployed. |
| 3.4 Load balancing | Partly | Fixed: the health check got status 400 or 301, so every server would have been marked unhealthy. Not yet proved on AWS. |
| 3.5 Async heavy work | Met | The slowest local page took 0.13 s before the audit writes were batched. No request sends a message. |
| 3.6 Connection pooling | Met | Connections are reused. The demonstration uses a pooler. |

### 4. Security

| Item | Verdict | Evidence |
|---|---|---|
| 4.1 Authentication | Not met | The pilot sign-in requires a second factor, and the dashboard cannot ask for one. Nobody can sign in. There is no token refresh, so work stops after 30 minutes. Sign-out does not revoke the token. |
| 4.2 Authorization | Met | All five roles were tested. A record outside the scope returns 404, not 403, so that nobody can learn that it exists. |
| 4.3 Input validation | Met | Fixed. One malformed record blocked a handset upload for ever. It is now rejected alone. |
| 4.4 Secrets | Met | No secret was found in the full public history. Settings refuse placeholder values. |
| 4.5 HTTPS | Partly | On for the demonstration. The pilot has no certificate yet. |
| 4.6 Privacy | Partly | Names are encrypted and each read is audited. But the 7-year retention job only simulates, no erasure procedure exists, and no neutral SMS sender name is chosen. The old default is removed, and the gateway refuses a name that discloses the programme. |

### 5. Observability

| Item | Verdict | Evidence |
|---|---|---|
| 5.1 Structured logs | Partly | Fixed: an error did not produce valid JSON. Lines now hold request and user identifiers. But no AWS setting sends the logs off the server. |
| 5.2 Metrics | Partly | Request time and status are now logged. The metric for hours from result to action is never sent. |
| 5.3 Alerting | Partly | The 48-hour alarm for positive results is sound. The handset backlog alarm can never fire, because its count is always zero. |
| 5.4 Tracing | Not met | Acceptable for one service. Each reply now carries a request identifier. |
| 5.5 Error tracking | Not met | None. The checklist requires it before the first real users. |

### 6. Deployment

| Item | Verdict | Evidence |
|---|---|---|
| 6.1 Feature flags | Met | Alert rules can be switched off and changed without a release. |
| 6.2 CI/CD | Met | GitHub runs all checks on each push. Release to the pilot is manual by decision. |
| 6.3 Rollback | Partly | The procedure is written. Nobody has tried it. |
| 6.4 Environment parity | Met | On the branch only. The checks on main still use SQLite, which hid a crash that PostgreSQL shows. |
| 6.5 12-factor | Met | Configuration comes from the environment. |

### 7. Code quality

| Item | Verdict | Evidence |
|---|---|---|
| 7.1 Separation of concerns | Met | Scope, privacy, alert rules and messaging each have one place. |
| 7.2 DRY | Met | Eight list tables in the dashboard now share one component. |
| 7.3 SOLID | Met | By reading. No fault found. |
| 7.4 YAGNI | Met | No speculative service found. |
| 7.5 Dependency injection | Met | Settings supply each outside service, and the tests replace them. |
| 7.6 Testing | Partly | 168 server tests and 26 dashboard tests. No automatic end-to-end test runs in CI. |
| 7.7 Version control | Partly | Clear commits. But work went straight to main with no review by a second person. |

### 8. Network

| Item | Verdict | Evidence |
|---|---|---|
| 8.1 DNS and HTTP | Met | Correct verbs and status codes. |
| 8.2 CDN | Partly | The pilot dashboard has no route to the API, and the API permits no other address. Each request would be blocked. |
| 8.3 API design | Met | Versioned, paged, one error form. Search by code was added. |
| 8.4 Webhooks | Met | Signature is checked, and a repeated call has no effect. |
| 8.5 Serverless and edge | N/A | Considered and declined for the pilot. The demonstration uses it. |

### 9. AI

| Item | Verdict | Evidence |
|---|---|---|
| 9.1 AI as infrastructure | N/A | The alert engine uses fixed rules by design, so that the evaluation can attribute the effect. |
| 9.2 RAG | N/A | No AI component. |
| 9.3 Vector database | N/A | No AI component. |
| 9.4 AI observability | N/A | No AI component. |

### 10. Cost and operations

| Item | Verdict | Evidence |
|---|---|---|
| 10.1 Cost | Not met | No budget alarm, no cost for each site, and no estimate for growth. |
| 10.2 Multi-tenancy | Met | Each query is limited to the user's area. The default is no rows. |
| 10.3 Incident response | Partly | A runbook exists. It names no owner and has no status page. |
| 10.4 Documentation | Partly | Three procedures in the runbook use the Django admin, which is empty. No record of architecture decisions. |
