# The Secret Journey

A private, mobile-first MERN surprise experience for a remotely invited recipient.

## Architecture

- `client/`: React + Vite + TypeScript + Tailwind-compatible CSS.
- `server/`: Express serverless API + Mongoose.
- MongoDB Atlas stores application records.
- Cloudinary stores authenticated private images and videos; browser uploads use signed parameters and backend delivery links expire.
- HttpOnly JWT session cookies with separate admin and recipient authorization.
- Polling notifications provide a serverless-compatible fallback.

## Local development

1. Copy `server/.env.example` to `server/.env`.
2. Set `MONGODB_URI`, a long random `JWT_SECRET`, and `ADMIN_SETUP_TOKEN`. Add SMTP settings to enable queued password recovery, and Cloudinary credentials to enable private media uploads and expiring delivery. Vercel deployments also require a private `CRON_SECRET` for scheduled reset-mail processing.
3. Run `npm install` at the repository root, then `npm run install:all`.
4. Run `npm run dev`.
5. Open `http://localhost:5173`.
6. Open `/setup` once to create the first admin. Setup closes after the first admin is created.

After setup, sign in at `/login`. The forgot-password flow requires a configured SMTP sender; see [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md#password-recovery-email). Check SMTP connectivity without sending an email using `npm run smtp:check --prefix server`.

To run a second, loopback-only frontend at `http://127.0.0.1:5175` alongside port 5173, run `npm run dev:5175 --prefix client`. Opening `/admin` without an authenticated admin session correctly redirects to `/login`.

The server exposes demo-mode data only for local development when MongoDB is not configured. Production auth fails closed when MongoDB or the JWT secret is unavailable.

## Project status

The [gift hunt workflow](./docs/GIFT_HUNT_WORKFLOW.md), [gift hunt security audit](./docs/GIFT_HUNT_SECURITY_AUDIT.md), and [gift hunt test report](./docs/GIFT_HUNT_TEST_REPORT.md) document the physical treasure hunt. Password reset and expiring Cloudinary delivery are described in [docs/PASSWORD_RESET_SECURITY.md](./docs/PASSWORD_RESET_SECURITY.md) and [docs/CLOUDINARY_PRIVATE_MEDIA_SECURITY.md](./docs/CLOUDINARY_PRIVATE_MEDIA_SECURITY.md). The current audit, progress, and results are documented in [docs/PROJECT_AUDIT.md](./docs/PROJECT_AUDIT.md), [docs/IMPLEMENTATION_PROGRESS.md](./docs/IMPLEMENTATION_PROGRESS.md), [docs/TEST_REPORT.md](./docs/TEST_REPORT.md), and [docs/FINAL_VIDEO_WORKFLOW.md](./docs/FINAL_VIDEO_WORKFLOW.md). Authenticated owner browser QA and deployment remain owner steps. The final film is rendered locally with FFmpeg; Vercel functions do not render video.

