# Deployment

## MongoDB Atlas

1. Create a cluster and database user.
2. Add the deployment platform's outbound network addresses to Network Access. For local development, add only your current public IP; avoid opening access to `0.0.0.0/0` unless temporarily required.
3. Copy the connection string into `MONGODB_URI`.
4. Replace the password placeholder and URL-encode any reserved characters in the database password.
5. Start the server once; Mongoose initializes the application collections and indexes from the models.

## Initial administrator

1. Generate a separate random value for `ADMIN_SETUP_TOKEN` and keep it private in `server/.env`.
2. Start the app and open `/setup`.
3. Enter the setup token, administrator name/email, and a unique password of at least 12 characters.
4. The endpoint refuses setup after the first admin account exists.
5. Set a long random `JWT_SECRET`; do not use the development default in production.

## Password recovery email

Password recovery requires an outbound SMTP account. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, and `SMTP_FROM`; configure both `SMTP_USER` and `SMTP_PASSWORD` when the relay requires authentication. SMTP TLS is enforced (STARTTLS for non-465 ports, implicit TLS for port 465). Set `CLIENT_ORIGIN` to the exact HTTPS frontend origin in production. The application uses `CLIENT_ORIGIN` as the password-reset link base; a separate `APP_BASE_URL` variable is not used. Keep mail credentials in the server's environment settings, never in the frontend or chat.

The API puts a generic reset request in MongoDB and responds after a 750 ms minimum; SMTP delivery happens later. Unknown and known email addresses use the same public response. Delivery failures clear the undelivered token and are logged by safe error code only. Tokens are hashed at rest, expire after 30 minutes, and are consumed once. The endpoint remains rate-limited and deduplicated per address.

For local development, the password-reset worker starts only when the SMTP settings pass configuration validation and `CLIENT_ORIGIN` is valid. Otherwise it logs one startup warning and does not poll the queue; pending reset jobs remain queued until the required configuration is supplied and the server is restarted. Configure and verify SMTP before exercising password recovery.

The local Express entry starts the queue worker. Vercel's serverless entry does not run a persistent worker, so `vercel.json` schedules `/api/internal/process-reset-mail-jobs` once per minute; each authorized invocation processes at most one job. Set a random alphanumeric `CRON_SECRET` of at least 32 characters in the Vercel production environment. Vercel sends it as a bearer token. The endpoint fails closed if the secret or MongoDB is unavailable. The schedule runs only after an authorized production deployment; no deployment or live schedule activation was performed here. A standalone worker can also be run with `npm run mail:worker --prefix server`.

Run `npm run smtp:check --prefix server` to verify SMTP TLS/connectivity/authentication without sending an email or printing credentials. Then, only with owner authorization, send one recovery email to a test inbox and complete the reset workflow.

## Cloudinary

Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in server/Vercel environment variables. These settings are required for private media upload and playback. The browser receives a short-lived signed upload payload and uploads directly; credentials are never returned to the client. Private reads use the installed Cloudinary SDK's `private_download_url` for authenticated assets with an `expires_at` parameter; the application does not store generated delivery URLs. Set `PRIVATE_MEDIA_URL_TTL_SECONDS` between 60 and 3600 (default 1800 seconds). If an asset's stored format or Cloudinary public ID is missing, the server confirms the matching authenticated asset with Cloudinary and saves only verified metadata; it never rewrites the media file. Delivery fails closed if Cloudinary cannot verify the asset or if credentials/TTL are invalid.

Uploaded files appear in Cloudinary Console under **Media Library > `secret-journey`**. Admin stage assets use `journey-<journeyId>/admin-<adminId>/<purpose>/stage-<stageId>`; welcome and final-film assets omit the stage segment. Recipient stage uploads use `journey-<journeyId>/recipient-<recipientId>/stage-<stageId>`. Gift Hunt uploads are nested below the corresponding `gift-hunt/gift-<giftId>` folder. The actual photo/video files are in Cloudinary; journey text, stage configuration, invitation records, and asset metadata are in MongoDB. Neither should be committed to Git.

Uploads use Cloudinary's `authenticated` delivery type, not public delivery. The app issues short-lived signed download URLs only after its authorization checks. This protects assets from anonymous public access, but Cloudinary account users can still access them; protect the Cloudinary account with MFA and keep API secrets only in ignored `server/.env` or private deployment settings.

`CLOUDINARY_AUTH_TOKEN_KEY` is used by Cloudinary's separate CDN auth-token delivery mechanism. It is not required by this implementation because delivery uses signed, expiring Cloudinary API download URLs. Do not invent or guess this key, and do not set it as a substitute for the API credentials or TTL. Existing app authorization is checked before a URL is issued; an already issued URL remains usable only until its expiry. A generated one-pixel asset returned HTTP 200 before expiry and HTTP 401 after its 60-second expiry; browser video range playback and production settings remain unverified.

Video metadata is requested from Cloudinary during server confirmation and includes duration for video uploads. Welcome-video progress requires valid duration metadata. The final-film timeline is rendered locally with FFmpeg using [FINAL_VIDEO_WORKFLOW.md](./FINAL_VIDEO_WORKFLOW.md), then uploaded through the authenticated Cloudinary flow and published only after all stages are complete. Do not run FFmpeg inside Vercel functions.

Sessions use an HttpOnly JWT cookie. For cookie-authenticated changes, the API also checks the request origin against `CLIENT_ORIGIN`.

## QR invitations

The admin QR workspace creates journey- or chapter-specific invitations, shows their delivery status, and records recipient-specific chapter unlock exceptions. New invitation tokens are encrypted for admin re-preview and sharing. Configure `INVITATION_TOKEN_ENCRYPTION_KEY` as a stable random value of at least 32 characters in the server/Vercel environment; this independent key keeps future QR recovery separate from session signing. Existing v1 records remain decryptable using the `JWT_SECRET` that encrypted them, so keep that value stable until those invitations are replaced. Legacy invitations created before encrypted token storage remain valid but cannot be reconstructed, so generate a replacement if their image or link is needed.

An idempotent compatibility migration is available at `server/src/migrations/2026-12-revoke-to-cancel.js`. Run it from the `server` directory with `node src/migrations/2026-12-revoke-to-cancel.js` after confirming `MONGODB_URI` targets the intended database. It preserves invitation records while normalizing legacy cancellation status and ensuring the new indexes exist.

## Vercel

1. Import the repository and set the Vercel Root Directory to the repository root (not `client/`).
2. The root `vercel.json` builds `client/dist`, routes `/api/*` to the root `api/index.js` Express function, and only then applies the frontend SPA fallback. The build installs `server` dependencies before building the client.
3. Keep `VITE_API_URL` unset for this same-origin setup; the client calls `/api`. Set it only when deliberately using a separately hosted backend.
4. Add private Vercel environment variables: `MONGODB_URI`, `JWT_SECRET` (at least 32 characters in production), `INVITATION_TOKEN_ENCRYPTION_KEY` (at least 32 random characters), `ADMIN_SETUP_TOKEN`, and `CLIENT_ORIGIN` (the exact HTTPS frontend origin). Configure `CRON_SECRET` for the scheduled mail worker. Add SMTP and Cloudinary variables when those features are enabled.
5. Ensure the project has the required MongoDB, SMTP, and Cloudinary network access.
6. After owner authorization only, deploy; Vercel Cron schedules run on production deployments.
7. Verify `/api/health`, `/api/auth/me` (401 JSON when signed out), login/session/logout, and the protected scheduled worker with a controlled authorized invocation. Never expose credentials or bearer secrets in logs or chat.

## Local verification status

Current gift-flow verification used synthetic database records and mocked Cloudinary resource metadata. Separately, a real provider expiry check used a generated one-pixel asset and verified the expected status before and after the 60-second expiry; the asset was deleted. Browser video playback was not verified. `ffmpeg`/`ffprobe` are unavailable, so current-environment MP4 rendering was not tested. No production deployment was performed; authenticated admin/recipient browser walkthroughs still require owner sign-in. Keep Cloudinary credentials in the ignored `server/.env`; never paste them into chat or commit them. See [TEST_REPORT.md](./TEST_REPORT.md) and [CLOUDINARY_PRIVATE_MEDIA_SECURITY.md](./CLOUDINARY_PRIVATE_MEDIA_SECURITY.md) for current evidence.

The root `api/index.js` exports the same Express app used by the server entry point. Keep Cloudinary uploads outside Vercel request bodies. No Render deployment configuration is present in this repository.
