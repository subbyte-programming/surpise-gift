# Application Security Audit

**Review date:** 2026-11-27  
**Scope:** Authentication, password recovery, SMTP transport configuration, Cloudinary private media delivery, gift-hunt API privacy/ownership, and serverless worker configuration. No credentials were printed, and no deployment was performed.

## Review finding and remediation

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | [vercel.json](../vercel.json) | 8-10 | The initial source review found no durable worker in the Vercel serverless deployment, so password-reset jobs could remain queued indefinitely. **Fixed in source:** a protected cron endpoint and once-per-minute schedule were added; production activation remains unverified because deployment was not authorized. | 9/10 |

No critical or high-severity findings were reported. No currently known source-level security finding remains open. Production readiness still has verification blockers below.

## Control review

- **Password reset:** neutral account-independent response; minimum response delay; per-IP rate limit and per-address cooldown/deduplication; reset mail is asynchronous; 256-bit tokens are hashed at rest, expire after 30 minutes, are consumed once, and increment the auth version. Failed delivery clears the matching token. Expired-token submission now removes stale reset fields.
- **Timing evidence:** two synthetic samples per account class overlapped (known: 762–775 ms; unknown: 763–771 ms). This reduces but does not prove perfect timing indistinguishability.
- **SMTP:** non-465 delivery requires STARTTLS; port 465 requires implicit TLS; certificates are validated; SMTP credentials and reset tokens are not logged. Live SMTP is not configured.
- **Authentication:** database-backed auth checks current active-user/auth-version state and fails closed if the database cannot be checked. Invalid/expired JWTs, logout, role separation, and post-reset session invalidation are tested.
- **Private media:** authorized responses use Cloudinary SDK authenticated `private_download_url` values with signed `expires_at`; TTL is bounded to 60–3,600 seconds (default 1,800). New uploads do not persist a generated delivery URL. Missing configuration/format fails closed. `CLOUDINARY_AUTH_TOKEN_KEY` is not used by this signed API-download implementation and is not required.
- **Gift hunt:** recipient responses omit private locations and future clues; `nextClue` is released only after the next gift unlocks. Recipient access is journey-session-owned, proof uploads are scoped by recipient/gift/purpose, review is admin-only, and duplicate discovery records are prevented by a unique index and duplicate-key handling.
- **Vercel worker:** `/api/internal/process-reset-mail-jobs` requires a random `CRON_SECRET` bearer value and handles at most one job per invocation. Vercel cron runs only after a production deployment; live scheduling remains unverified.

## Verification and limitations

- Backend suite includes Atlas gift-hunt flow, reset timing and queue failure tests, session revocation, expiry, SMTP TLS configuration, proof-upload format/size rejection, and signed URL unit tests. Latest full suite passed 19/19.
- Private-download URL construction is verified against the installed Cloudinary SDK. A generated one-pixel asset returned HTTP 200 before and HTTP 401 after the 60-second expiry. Real browser video range playback has not been verified.
- Synthetic Cloudinary metadata is mocked for gift-image confirmations; no real media was used.
- The Atlas test uses unique synthetic data and cleans it. A post-run count showed one user and one journey, with zero stages, gift hunts/discoveries, reset jobs, media assets, sessions, notifications, or other synthetic records.
- `CLOUDINARY_AUTH_TOKEN_KEY` was absent locally but is not part of the current delivery flow. Production Cloudinary credentials/TTL were not inspected.
- Owner authenticated browser QA, live SMTP delivery, Vercel Cron activation, and deployment were not performed.

See [CLOUDINARY_PRIVATE_MEDIA_SECURITY.md](./CLOUDINARY_PRIVATE_MEDIA_SECURITY.md), [PASSWORD_RESET_SECURITY.md](./PASSWORD_RESET_SECURITY.md), and [GIFT_HUNT_SECURITY_AUDIT.md](./GIFT_HUNT_SECURITY_AUDIT.md) for details.
