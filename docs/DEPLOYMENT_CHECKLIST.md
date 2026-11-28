# Deployment Checklist

**Status:** Prepared, not deployed.

## Application and hosting

- [x] Vercel config builds the client and publishes `client/dist`.
- [x] `/api/*` rewrites to `server/api/index.js`, which exports the Express app.
- [x] API middleware connects to MongoDB on requests and `connectDatabase()` reuses an in-flight connection promise.
- [x] Client uses same-origin relative `/api` requests.
- [x] Health endpoint responds locally with `status: ok`.
- [ ] Deploy only after owner authorization; no deployment was performed.

## Private configuration (set in platform settings; never commit)

- [x] `MONGODB_URI` is configured locally; Atlas connection and synthetic cleanup verified.
- [x] `JWT_SECRET` is configured locally; value was not read or displayed.
- [ ] `ADMIN_SETUP_TOKEN` production readiness not verified; keep it separate from `JWT_SECRET`.
- [x] `CLIENT_ORIGIN` is configured locally and used for CORS, cookie-origin checks, and password-reset links.
- [x] Cloudinary cloud name/API key/API secret are configured locally; values were not read or displayed.
- [x] `CLOUDINARY_AUTH_TOKEN_KEY` is not required by this implementation; private URLs use signed Cloudinary API downloads with bounded `expires_at`.
- [ ] SMTP sender/host are not configured. Configure privately and run `npm run smtp:check --prefix server`; then perform an owner-authorized recovery email test.

## Limits and production behavior

- [x] JSON API body limit is 1 MB.
- [x] Media uploads are direct from browser to Cloudinary; client checks 100 MB and server confirms Cloudinary asset size. API function does not proxy file bytes.
- [x] API authentication requires current MongoDB account state when `MONGODB_URI` is configured.
- [x] Production cookies use `HttpOnly`, `Secure`, and `SameSite=None`; cookie-authenticated mutations check allowed origin.
- [x] FFmpeg rendering is a separate local workflow and is not run inside Vercel functions.
- [ ] Verify configured production `CLIENT_ORIGIN`, cookies, mail sender, Atlas access restrictions, Cloudinary API credentials/TTL and browser media playback before launch. Local 60-second provider expiry was verified with a generated asset.
- [ ] Current environment has no `ffmpeg` or `ffprobe`; use a maintained render host/worker or install those tools on a controlled workstation before producing the final film.

See [DEPLOYMENT.md](./DEPLOYMENT.md), [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md), and [SECURITY_AUDIT.md](./SECURITY_AUDIT.md).
