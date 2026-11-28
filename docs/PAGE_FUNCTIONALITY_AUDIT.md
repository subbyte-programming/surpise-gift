# Page Functionality Audit

**Audit date:** 2026-11-27  
**Scope:** Frontend route declarations, admin/recipient in-page sections, API dependencies, server tests, and unauthenticated browser routing. This is not a claim that every authenticated control received visual QA.

## Frontend route inventory

The router declares **9 concrete paths**, plus a catch-all redirect. Admin sections and recipient stage experiences are views inside their parent routes, not separate URL routes.

| Route | Access | Purpose and dependencies | Test result | Remaining gap |
|---|---|---|---|---|
| `/` | Public | Suspense landing page; no API/database dependency. Anchor links, clue disclosures, creator-access navigation. | Loaded in browser; vertical content and six viewport widths were measured. Landing anchor behavior was made explicit in code; see interaction report for runtime verification status. | Final runtime check of the updated anchor handler remains pending after a local auth rate-limit response during a broad route loop. |
| `/login` | Public | Login form; `POST /api/auth/login`; cookie refresh through `GET /api/auth/me`. | Rendered in browser; synthetic login, validation, cookie, refresh, and logout tests pass. | No real owner/admin sign-in was performed. |
| `/forgot-password` | Public | Recovery form; `POST /api/auth/forgot-password`; MongoDB and SMTP required. | Rendered in browser; tests verify unavailable state and neutral response behavior. | SMTP is not configured; no real delivery. |
| `/reset-password` | Public, token required | New-password form; `POST /api/auth/reset-password`; token is read from the URL fragment and removed from the address bar. | Rendered without a token; invalid, expired, replay, and synthetic successful reset paths are tested. | No live email link was received because SMTP is not configured. |
| `/setup` | Public, one-time setup token required | Creates the first admin through `POST /api/auth/register-admin`; MongoDB and `ADMIN_SETUP_TOKEN` required. | Page rendered; endpoint is covered by code and database setup constraints. | Admin setup was not submitted; existing admin must be preserved. |
| `/invite/:token` | Public invitation | Invitation scan/verification via `POST /api/invitations/:token/scan` and `/verify`; creates a recipient session. | Synthetic invitation verification and session creation passed in API tests. | No real invitation or owner recipient browser session used. |
| `/admin` | Admin | Dashboard and the sections listed below; uses `/api/admin/dashboard`, submissions, participants, quiz attempts, QR, recipients, media, final-film and notification APIs. | Direct unauthenticated navigation redirects to `/login`; APIs return 401 without a session; synthetic Atlas workflow exercises many backend actions. | Authenticated visual QA and real admin form interactions remain unverified. |
| `/recipient` | Recipient | Journey progress, welcome video, stage cards/experience modal, Memory Vault; uses `/api/recipient/journey`, stages, progress, quizzes, participants, uploads, submissions, gallery, and download APIs. | Direct unauthenticated navigation redirects to `/login`; backend stage/quiz/submission/gallery paths are covered synthetically. | Authenticated visual/media playback and real recipient workflow remain unverified. |
| `/recipient/final-reveal` | Recipient | Published final-film experience; `GET /api/recipient/final-film`. | Direct unauthenticated navigation redirects to `/login`; synthetic API test verifies publish gate and authorized reveal response. | Actual rendered MP4 and authenticated browser playback were not verified in this environment. |
| `*` | Public fallback | Unknown routes redirect to `/`. | Browser navigation to an unknown path returned to `/`. | None observed. |

## Admin sections (`/admin`)

1. **Overview** — dashboard statistics, create journey, activate/pause, welcome-video upload.
2. **Journeys & stages** — journey settings, stage create/edit/status/duplicate/delete/reorder/preview.
3. **Letters & quizzes** — stage editor; letters and quiz JSON are configured per chapter.
4. **QR invitations** — create, inspect scans/expiry, revoke, open/download/print QR.
5. **Recipients** — verified recipient list and status.
6. **Family memories** — participant media and consent review.
7. **Media gallery** — search/filter, private downloads, recipient download permissions.
8. **Submission reviews** — approve/reject with resubmission reason and review history.
9. **Final memory studio** — approved asset selection, timeline, captions, transitions, durations, manifest export, MP4 upload, publish.
10. **Settings** — journey details and minimum participant setting.
11. **Notifications and profile** — notification fetch/mark-read/close, profile details, sign-out.

With no journey, setup-dependent sections display explicit guidance instead of empty nonfunctional panels. The dashboard section targets and notification/profile panels were previously browser-tested using mocked admin data; this audit did not repeat authenticated visual QA.

## Recipient in-page experiences (`/recipient`)

- Welcome-video playback and watched-progress reporting.
- Chapter cards with active/locked/completed states.
- Stage modal: instruction video/flyer, private letter/read-progress gate, quiz/retry state, consented participant registration, upload progress/cancel, chapter submission and rejection reason.
- Memory Vault: search, category filter, sort, albums/timeline, image/video lightbox, fullscreen video and permission-gated downloads.
- Final-film invitation appears only when the server reports the reveal is available.

The recipient shell's former “Letters” hash link had no stable target when no stage modal was open. It now points to the journey progress/chapter area and is labelled “Chapters”; actual letters remain inside each available chapter.

## Dependency and test summary

- MongoDB Atlas: accounts, journey/stage state, invitations, progress, participant records, submissions, notifications and final-film records.
- Cloudinary: signed direct uploads and private media delivery use bounded signed expiry. A generated one-pixel asset verified HTTP 200 before and HTTP 401 after the 60-second expiry; `CLOUDINARY_AUTH_TOKEN_KEY` is not required by this design.
- Automated suite: 19/19 server tests pass, including synthetic Atlas gift-hunt integration. The detailed action coverage and missing full-workflow steps are in [FULL_WORKFLOW_TEST_REPORT.md](./FULL_WORKFLOW_TEST_REPORT.md).
- No live admin/recipient browser session was used. Do not treat API integration tests as visual QA.
