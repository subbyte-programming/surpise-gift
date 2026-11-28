# Authentication Test Report

**Phase recheck:** 2026-11-27  
**Environment:** Local client/API with Atlas configured; no credentials or secret values are included here.

## Status

- Automated server suite: **19/19 passed**, including the synthetic Atlas journey/gift-hunt/reset flow.
- Local API health: **200 / ok**.
- SMTP: **NOT CONFIGURED**. `SMTP_HOST` and `SMTP_FROM` are absent in the local server environment. No reset email was sent.
- The original admin password and account were not changed. The real admin password was not used or requested.
- The actual admin and recipient browser sessions were not exercised; owner sign-in is still required for visual QA.

## Coverage and evidence

| Area | Result | Evidence / limitation |
|---|---|---|
| Email validation and normalization | Pass | Tests reject malformed/empty input and over-limit passwords; a synthetic demo login verifies trimming and lowercasing. |
| Invalid password | Pass (synthetic) | Invalid password returns 401 in the no-database demo test process. No real account was tested. |
| Successful login and session cookie | Pass (synthetic) | Automated tests verify role, HttpOnly cookie, and `/api/auth/me` refresh. |
| Logout | Pass (synthetic) | Test sends the required allowed `Origin`, verifies 204 and cookie clearing, then confirms `/api/auth/me` rejects the request without a cookie. |
| Invalid and expired JWT | Pass | Dedicated automated test verifies both are rejected with 401. |
| Protected APIs without a session | Pass | Direct unauthenticated GETs to admin dashboard/journey/submissions and recipient journey/gallery/final-film/notifications returned 401. |
| Admin/recipient separation | Pass | Automated tests verify each role receives 403 on the other role's endpoint. |
| Rate limiting | Implemented; threshold not load-tested | Login limiter is 10 requests/15 minutes; recovery/reset are 5 requests/hour. No high-volume requests were sent during this audit. |
| MongoDB unavailable | Pass | Middleware test verifies database-backed sessions fail closed with 503. |
| Reset-token generation/storage | Pass by code and test evidence | Reset uses 32 random bytes; only SHA-256 hash is stored; token expires after 30 minutes and is atomically consumed. |
| Expired/replayed reset token | Pass | Synthetic Atlas integration rejects expired and replayed tokens. |
| Old-session invalidation | Pass | Synthetic Atlas test verifies a pre-reset session is rejected and the new password can log in. |
| SMTP TLS and config validation | Pass (configuration-level) | Tests verify STARTTLS/implicit TLS selection, certificate validation, and paired SMTP credentials. No live SMTP connection was possible. |
| Unknown-account and delivery-failure behavior | Pass (synthetic) | Test verifies neutral responses and that failed delivery clears the undelivered token. The expected safe `ESOCKET` code was logged in the test. |
| Browser persistence and direct protected routes | Partial | Protected routes redirect to `/login` without a session. Cookie refresh is covered by API tests; a real owner session was not available for browser reload QA. |

## Safe SMTP setup and diagnostic

Use the SMTP host/port and verified sender supplied by the owner's email provider; no provider is assumed by the application. For port 587 use `SMTP_SECURE=false` (STARTTLS); for port 465 use `SMTP_SECURE=true` (implicit TLS). If authentication is required, set both `SMTP_USER` and `SMTP_PASSWORD`. Set `CLIENT_ORIGIN` to the exact frontend origin; this is also the reset-link base URL (`APP_BASE_URL` is not used).

Set values privately in `server/.env` or the deployment platform, then run:

```powershell
npm run smtp:check --prefix server
```

The diagnostic uses Nodemailer's `verify()` handshake only; it sends no message and does not print credentials. In this environment it correctly reported `SMTP is not configured` and made no network request. After owner authorization, send one recovery email only to an authorized test inbox and verify the link and synthetic reset flow.
