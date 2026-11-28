# Architecture Plan

## Runtime

The React client calls `/api`. Local development proxies API requests to Express on port 5000. Vercel serves the built client and routes API requests to the serverless Express entry.

## Security boundaries

- Admin routes require `role=admin`.
- Recipient routes require `role=recipient` and journey/session ownership.
- QR scan creates only a restricted recipient session; it does not authenticate an account.
- Invitation verification returns identity only; it does not return raw stage documents or quiz answers.
- Upload signatures are generated only after server-side authorization.
- Media stays private in Cloudinary and is returned only through authorized API responses; recipient downloads require explicit admin permission.
- Quiz answers are graded and stored server-side.
- The final reveal is served only after all stages are complete and an admin publishes a verified rendered video.

## Data relationships

User 1:N Journey (admin); Journey 1:N Stage; Stage 1:N Letter/Quiz/Submission; Journey 1:N QRInvitation/Session/Notification/FinalFilm.

## Implementation status

1. Repository, design system, database, authentication: implemented; Atlas connection verified.
2. Admin dashboard, journeys, stages, QR invitations: implemented and Atlas integration-tested.
3. Recipient invitation, welcome progress, letters, and quizzes: implemented and API-tested; quiz keys remain server-side.
4. Family participants and signed media uploads: implemented; a generated video completed real Cloudinary upload, confirmation, private playback, metadata, and cleanup checks.
5. Submission approval, rejection, resubmission, and unlocking: implemented and Atlas integration-tested.
6. Memory Vault and final film: approved-media search, categories, timeline/lightbox, download permissions, local FFmpeg rendering, and an explicit private publish gate are implemented and tested with generated media.
7. Security hardening: the invitation-verification stage/answer disclosure was removed and regression-tested.
8. Authenticated browser QA and deployment: not completed; admin/recipient sign-in and production deployment remain manual owner steps.

See [PROJECT_AUDIT.md](./PROJECT_AUDIT.md) and [TEST_REPORT.md](./TEST_REPORT.md) for evidence and outstanding work.

