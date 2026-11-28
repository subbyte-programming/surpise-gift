# Test Report

**Run date:** 2026-11-27

## Latest verification (gift-hunt and security follow-up)

| Check | Latest result | Evidence / boundary |
|---|---|---|
| `npm test --prefix server` | PASS | 19/19, 0 failed, 0 skipped. Includes the synthetic Atlas gift-hunt workflow, rate-limit checks, and invalid proof format/size rejection. |
| `npm run build` | PASS | TypeScript/Vite build succeeded. App chunk: 108.08 kB (26.20 kB gzip); vendor chunk: 465.11 kB (153.31 kB gzip). |
| `npm run lint --prefix client` | PASS WITH WARNINGS | Exit 0; six `react(set-state-in-effect)` warnings remain (four in `App.tsx`, two in `GiftHunt.tsx`). |
| API health | PASS | Local `/api/health` returned `ok`. |
| Protected API access | PASS | Seven direct unauthenticated API requests returned 401; role-crossing automated tests returned 403. |
| Responsive browser checks | PARTIAL | Landing page horizontal overflow check ran at 360, 390, 768, 1024, 1280 and 1440 px. Protected authenticated layouts were not verified. A broad route-resize pass encountered a local auth 429; its results were not used. |
| SMTP | NOT CONFIGURED | Safe `smtp:check` output reported no configuration and no network request. No email was sent. |
| Atlas cleanup | PASS | Post-test counts: 1 user, 1 journey, and zero stages, gifts, discoveries, reset jobs, media assets, sessions, notifications, invitations, submissions, films, participants, letter progress, and quiz attempts. |
| FFmpeg/FFprobe | BLOCKED | Neither executable is available in this environment. No MP4 render or probe was repeated in this recheck. |
| Private-media URL expiry | PASS | SDK-generated URLs include bounded signed expiry. A generated one-pixel Cloudinary asset returned HTTP 200 before expiry and HTTP 401 after 60 seconds; the asset was deleted. `CLOUDINARY_AUTH_TOKEN_KEY` is not required by this delivery design. |
| Deployment | NOT PERFORMED | No publish/deploy action was taken. |

Earlier local renderer and real Cloudinary video-upload results below are historical project evidence; they were not reproduced during this recheck. The real Cloudinary expiry test above used a separate generated one-pixel image, not gift or personal media.

## Automated checks

| Check | Result | Notes |
| --- | --- | --- |
| `npm test --prefix server` | PASS | Latest run: 19 tests passed, 0 failed, 0 skipped. The Atlas gift-hunt, password-reset/session-revocation, proof-validation, and rate-limit checks ran. |
| `npm run build` | PASS | Latest run: TypeScript/Vite build succeeded. App chunk: 108.08 kB (26.20 kB gzip); vendor chunk: 465.11 kB (153.31 kB gzip), below the 500 kB advisory threshold. |
| `npm run lint --prefix client` | PASS WITH WARNINGS | Exit code 0. Six `react(set-state-in-effect)` warnings remain: four in `client/src/App.tsx` and two in `client/src/GiftHunt.tsx`; no lint errors. |
| Local FFmpeg renderer | PASS | Generated synthetic video, still-image, and audio inputs produced a 12-second 1280×720 H.264/AAC MP4; FFprobe verified the output streams. |
| Real Cloudinary video flow | PASS | Generated 3-second MP4 used the app's signed authenticated upload, confirmation, video-duration metadata lookup, private retrieval, FFprobe, final publish gate, and recipient gallery. The private playback URL returned the video successfully. |
| API health | PASS | Local `/api/health` reported the API healthy and Atlas connected. |
| Atlas/database cleanup | PASS | The synthetic integration removed its temporary data; the separate Cloudinary expiry asset was deleted. `npm run db:check --prefix server` connected successfully. |

## Security regression and media coverage

- Invitation verification no longer returns raw journey or stage documents. Regression assertions confirm both are absent from verification responses; recipient-safe stage/quiz responses omit answer keys.
- Password recovery validates email/password inputs, returns generic account-independent responses, stores only a SHA-256 reset-token hash, expires tokens after 30 minutes, enforces one use, and invalidates pre-reset JWT sessions by incrementing `authVersion`.
- The Atlas test reset a synthetic recipient account, confirmed the old session was rejected, signed in with the new password, and verified the same token could not be replayed. No original account was modified.
- SMTP delivery is not configured in the current environment, so live email delivery could not be verified. Missing configuration returns an explicit 503. If configured delivery later fails, the API keeps the same neutral response to prevent account enumeration, logs a safe error code, and invalidates the undelivered token.
- Atlas integration verifies role isolation, QR verification/session cookies, stage lifecycle, reading/quiz gates, participant consent/uniqueness, required uploads, submission review/resubmission, notifications, and stage unlocking.
- Download tests deny recipient downloads by default, allow them only after admin permission, and return a signed attachment redirect.
- Cloudinary's default video resource response omitted duration. The app now requests video media metadata at confirmation; the real synthetic test stored the expected 3-second duration.
- Invalid and wrong-purpose upload confirmations were rejected. The synthetic video was uploaded using the server-issued public ID, returned privately, and deleted after the test. No user media was used.
- Gift-hunt proof confirmation rejects unsupported image formats and files larger than 10 MB before creating a media record.

## Browser and data checks

- Public landing and login pages rendered at 360, 390, 768, and 1280 px with no horizontal overflow.
- Browser reduced-motion emulation was confirmed; the final reveal respects the user's reduced-motion preference.
- The shared browser remains on `/login`. Admin/recipient visual workflows were not exercised because owner authentication is required; credentials were not requested or handled.
- The local final-film workflow and real Cloudinary tests used generated-only assets and removed their temporary Atlas/Cloudinary records. The separate expiry check confirmed 200 before and 401 after the 60-second expiration.
- Final Atlas baseline counts: 1 user (1 admin), 1 journey, and 0 stages, invitations, sessions, participants, media assets, submissions, films, or notifications. `npm run db:check --prefix server` connected successfully.

## Outstanding owner validation

1. Sign in through the shared `/login` browser page to review the admin dashboard, recipient Memory Vault, and published reveal visually.
2. No Vercel deployment was performed. Configure secrets/origin privately and deploy only when approved by the owner.
3. Configure SMTP privately and send a real test email before relying on password recovery.
4. Review the four non-blocking lint warnings if a larger data-loading refactor is desired.
