# API Documentation

The Express API is mounted under `/api`. Local development serves it on port 5000 and the Vite client proxies `/api` requests.

## Authentication

- `POST /api/auth/login` - sign in with email and password; sets an HttpOnly session cookie.
- `POST /api/auth/forgot-password` - request a reset email; responses do not disclose whether the email is registered.
- `POST /api/auth/reset-password` - atomically consume a single-use reset token and set a new password.
- `GET /api/internal/process-reset-mail-jobs` - process at most one queued reset email; requires a constant-time checked `Authorization: Bearer <CRON_SECRET>` header and MongoDB.
- `POST /api/auth/register-admin` - one-time admin setup; requires the `x-admin-setup-token` header and refuses setup once an admin exists.
- `GET /api/auth/me` - return the authenticated user's profile.
- `POST /api/auth/logout` - clear the session cookie.
- Admin and recipient routes accept an authenticated HttpOnly cookie or an `Authorization: Bearer <JWT>` header. Cookie-authenticated mutations require an allowed `Origin`.
- Login attempts are rate-limited. Password reset tokens are stored as SHA-256 hashes, expire after 30 minutes, can be used once, and increment the user's auth version to revoke existing sessions.

## Public invitation routes

- `POST /api/invitations/:token/scan` - record an invitation scan without disclosing recipient or journey details.
- `POST /api/invitations/:token/verify` - verify the email and private code, claim the invitation, and establish a recipient session.
- `GET /api/invitations/:token/preview` - validate a live invitation without recording a scan or creating a recipient session; returns invitation-page details only.

## Admin routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/admin/dashboard` | Dashboard totals and the admin's journeys; pass `?journeyId=<id>` to select an owned journey (400 for an invalid ID, 404 if it is not owned). |
| `GET` | `/api/admin/journey` | List the admin's journeys. |
| `POST` | `/api/admin/journey` | Create a journey. |
| `PATCH` | `/api/admin/journey/:journeyId` | Update journey settings and content. |
| `PATCH` | `/api/admin/journey/:journeyId/status` | Change journey status. |
| `GET` | `/api/admin/stages/:stageId` | Load an editable stage. |
| `POST` | `/api/admin/stages` | Create a stage. |
| `PATCH` | `/api/admin/stages/:stageId` | Update stage content and requirements. |
| `PATCH` | `/api/admin/stages/:stageId/status` | Draft, activate, lock, or complete a stage. |
| `POST` | `/api/admin/stages/:stageId/duplicate` | Duplicate a stage as a draft. |
| `POST` | `/api/admin/stages/reorder` | Reorder stages within a journey. |
| `DELETE` | `/api/admin/stages/:stageId` | Delete a stage when allowed by its workflow state. |
| `POST` | `/api/admin/qr` | Create a QR invitation and private verification code. |
| `GET` | `/api/admin/qr` | List invitations and scan status. |
| `POST` | `/api/admin/qr/:id/revoke` | Revoke an invitation. |
| `POST` | `/api/admin/upload/signature` | Authorize and sign an admin media upload. |
| `POST` | `/api/admin/media/confirm` | Confirm a Cloudinary upload and save its metadata. |
| `GET` | `/api/admin/recipients` | List recipients associated with the admin's journeys. |
| `GET` | `/api/admin/help` | List private help conversations for the admin's journeys. |
| `POST` | `/api/admin/help/:conversationId/messages` | Send a private reply to an owned help conversation. |
| `POST` | `/api/admin/help/:conversationId/resolve` | Mark an owned help conversation resolved. |
| `GET` | `/api/admin/media` | List media for the admin's journeys. |
| `GET` | `/api/admin/media/:mediaId/download` | Download approved media after checking admin ownership. |
| `PATCH` | `/api/admin/media/:mediaId/download` | Set whether a recipient may download an approved asset. |
| `GET` | `/api/admin/participants` | List family participants and their review state. |
| `POST` | `/api/admin/participants/:participantId/review` | Approve or reject a participant submission. |
| `GET` | `/api/admin/quiz-attempts` | List quiz attempts requiring review. |
| `POST` | `/api/admin/quiz-attempts/:attemptId/review` | Review a quiz attempt. |
| `GET` | `/api/admin/submissions` | List stage submissions. |
| `POST` | `/api/admin/submissions/:id/review` | Approve or reject a stage submission. |
| `POST` | `/api/admin/final-film` | Save a draft manifest; edits revoke any prior publication. |
| `POST` | `/api/admin/final-film/:journeyId/publish` | Publish an uploaded rendered MP4 after all stages are complete. |
| `GET` | `/api/admin/final-film/:journeyId` | Load the journey's film manifest, rendered video, and eligible media. |
| `GET` | `/api/admin/journeys/:journeyId/export` | Export journey data. |
| `GET` | `/api/admin/gift-hunt/:journeyId` | Load an owned hunt, private locations, media, and discovery history. |
| `POST` | `/api/admin/gift-hunt/:journeyId` | Create the seven-entry draft. |
| `PATCH` | `/api/admin/gift-hunt/:journeyId` | Save draft settings or publish, pause, or resume a hunt. |
| `POST` | `/api/admin/gift-hunt/:journeyId/gifts` | Add a gift entry. |
| `PATCH` | `/api/admin/gift-hunt/:journeyId/gifts/:giftId` | Edit gift settings, clue, location, notes, and media references. |
| `POST` | `/api/admin/gift-hunt/:journeyId/reorder` | Reorder gift IDs before discovery history exists. |
| `DELETE` | `/api/admin/gift-hunt/:journeyId/gifts/:giftId` | Remove an unused entry or deactivate one with history. |
| `POST` | `/api/admin/gift-hunt/:journeyId/gifts/:giftId/unlock` | Unlock the next manually gated gift after prior discovery. |
| `GET` | `/api/admin/gift-hunt/:journeyId/gifts/:giftId/preview` | Preview recipient-safe gift content. |
| `GET` | `/api/admin/gift-hunt/:journeyId/history` | Load owned discovery and review history. |
| `POST` | `/api/admin/gift-hunt/:journeyId/upload-signature` | Sign an authenticated gift-preview or handwritten-note image upload. |
| `POST` | `/api/admin/gift-hunt/:journeyId/media/confirm` | Verify Cloudinary folder, ownership, purpose, format, and size for a gift image. |
| `POST` | `/api/admin/gift-hunt/:journeyId/discoveries/:discoveryId/review` | Approve or reject a recipient discovery. |

## Recipient routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/recipient/journey` | Load the recipient's journey, safe stage summaries, final-reveal availability, and gift-hunt status (`null`, `draft`, `published`, `paused`, or `completed`). |
| `POST` | `/api/recipient/welcome-progress` | Record welcome-video playback progress. |
| `GET` | `/api/recipient/stages/:stageId` | Load an accessible stage. |
| `GET` | `/api/recipient/quizzes/:stageId` | Load quiz questions without answer keys. |
| `POST` | `/api/recipient/quizzes/:stageId/attempt` | Submit answers for server-side grading. |
| `POST` | `/api/recipient/letters/:stageId/progress` | Record reading progress. |
| `POST` | `/api/recipient/stages/:stageId/submit` | Submit required stage media for review. |
| `POST` | `/api/recipient/upload/signature` | Authorize and sign a recipient media upload. |
| `POST` | `/api/recipient/media/confirm` | Confirm an uploaded media asset; help attachments are private images limited to 10 MB. |
| `POST` | `/api/recipient/participants` | Add a consenting family participant. |
| `GET` | `/api/recipient/help` | Load this recipient's private help conversation. |
| `POST` | `/api/recipient/help` | Send a private help message with an optional owned image attachment. |
| `GET` | `/api/recipient/gallery` | Load approved recipient memories, intended letter assets, and published final video. |
| `GET` | `/api/recipient/media/:mediaId/download` | Download an approved asset only when the admin enabled downloads. |
| `GET` | `/api/recipient/submissions` | Load the recipient's submission history. |
| `GET` | `/api/recipient/final-film` | Load the rendered video only after all stages are complete and the admin has published it. |
| `GET` | `/api/recipient/gift-hunt` | Load only completed gifts and the currently unlocked gift; private locations and future clues are excluded. |
| `POST` | `/api/recipient/gift-hunt/:giftId/upload-signature` | Sign proof upload only for the current unlocked gift. |
| `POST` | `/api/recipient/gift-hunt/:giftId/media/confirm` | Confirm a private proof image owned by this recipient and gift. |
| `POST` | `/api/recipient/gift-hunt/:giftId/confirm` | Submit confirmation/proof for the current gift; rate-limited and replay-protected. |

## Notifications and health

- `GET /api/notifications` - list the authenticated user's notifications.
- `POST /api/notifications/:id/read` - mark one of the user's notifications read.
- `GET /api/health` - report API and database health.

## Response and privacy notes

The API returns JSON unless the QR creation response includes its generated SVG or an authorized download redirects to a signed Cloudinary attachment URL. Resource access is role- and journey-scoped. Private Cloudinary delivery URLs are generated for authorized responses with the configured expiration TTL; the API does not store them. Upload signatures are issued only after the server checks ownership and media purpose. Gift recipient responses are assembled from explicit safe fields and exclude physical locations and future clues. Invitation verification returns account identity only; stage documents and quiz answer keys are not returned there or in recipient quiz/stage responses.

The final-film manifest is not itself a film. Rendering is performed locally with `server/scripts/render-final-film.js`; the admin then uploads the MP4 through the signed private-media flow and publishes it. The publish endpoint validates stage completion, media ownership/type/approval, and video duration before making it available to the recipient.

Request validation failures return an appropriate 4xx response with a message. Provider/configuration failures are not represented as successful uploads. Private help messages are limited to the verified recipient and the admin who owns the associated journey; messages can be replied to and resolved. See [DEPLOYMENT.md](./DEPLOYMENT.md) for environment and provider setup.
