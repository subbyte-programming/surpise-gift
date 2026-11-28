# Password Reset Security

## Request and delivery lifecycle

1. The endpoint validates and normalizes the email, applies the existing IP rate limit (5 requests/hour), and puts a deduplicated job in MongoDB.
2. The public response is account-independent and has a 750 ms minimum response time. SMTP is never called in the HTTP request.
3. A local worker or the protected scheduled endpoint claims jobs atomically. For an active account it generates a 256-bit random token, stores only its SHA-256 hash, and sends the raw token only in the email.
4. Tokens expire after 30 minutes, are consumed atomically once, and increment `authVersion` to revoke existing sessions. Failed delivery removes the corresponding token hash/expiry/request timestamp.
5. Unknown accounts are suppressed without sending mail. Queue jobs store normalized email and a keyed HMAC dedupe key, never the reset token. Jobs retain only safe error codes and are removed by TTL after processing.

## Scheduled worker

Vercel's serverless Express entry cannot keep a background interval alive. `vercel.json` schedules `/api/internal/process-reset-mail-jobs` every minute; the handler requires `CRON_SECRET` (at least 32 random alphanumeric characters) in a constant-time bearer comparison and processes one job per invocation. The endpoint also fails closed without MongoDB. Configure the secret in Vercel privately. The scheduler only activates on production deployments; this project was not deployed. Local `server/src/index.js` starts the in-process worker, and `npm run mail:worker --prefix server` starts a standalone worker.

## Tests and measurements

The synthetic Atlas integration checked:

- Two repeated known-address and two repeated unknown-address requests returned the same neutral `202` message.
- Both timing samples met the 750 ms minimum. Measured response times:

| Account class | Samples | Min | Median | Max |
|---|---:|---:|---:|---:|
| Known synthetic account | 2 | 762 ms | 769 ms | 775 ms |
| Unknown synthetic address | 2 | 763 ms | 767 ms | 771 ms |

The distributions overlap, but sample size is small; this does not prove perfect timing indistinguishability.

- Invalid email returned 400; six requests from a synthetic IP resulted in five accepted responses followed by 429.
- Repeated requests created one queue record per address during the cooldown.
- Database configuration unavailable and simulated queue-write failure returned generic unavailable responses; the queue failure did not reveal account existence.
- A synthetic delivery failure after token creation cleared the stored token and queued a retry; a missing SMTP configuration marked a job failed without creating a token.
- Existing Atlas tests cover expired/replayed tokens and old-session invalidation.
- No real SMTP configuration or email delivery was available. TLS/certificate policy is tested from configuration; live SMTP connectivity is not.

See [AUTHENTICATION_TEST_REPORT.md](./AUTHENTICATION_TEST_REPORT.md) for broader auth evidence and [DEPLOYMENT.md](./DEPLOYMENT.md) for setup.
