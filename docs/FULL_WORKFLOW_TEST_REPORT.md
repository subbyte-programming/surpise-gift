# Full Synthetic Workflow Test Report

**Run date:** 2026-11-27  
**Backend command:** `npm test --prefix server`  
**Result:** **19 passed, 0 failed, 0 skipped**. The Atlas integration used generated IDs and synthetic content, then removed its temporary records. Gift-hunt proof validation also rejected unsupported formats and files over 10 MB.

## Phase flow checklist

| # | Journey step | Status | Evidence / limitation |
|---:|---|---|---|
| 1 | Admin login | Partial | Demo admin login is tested; Atlas integration signs a synthetic admin JWT directly rather than using the real admin's login. |
| 2 | Create journey | Pass | Integration creates an isolated synthetic journey. |
| 3 | Configure stages | Pass | Creates stages, duplicates a draft, and exercises active/locked states. |
| 4 | Generate QR invitation | Pass | Synthetic invitation created; verification code is not embedded in QR output. |
| 5 | Scan invitation | Pass | Scan tracking and replay handling tested. |
| 6 | Verify recipient session | Pass | Synthetic recipient is created and receives an HttpOnly session cookie. |
| 7 | Play welcome video | Partial | Welcome-progress API gates are tested; a real video was not played in a browser. |
| 8 | Open secret letter | Partial | Reading-progress API is exercised; authenticated modal rendering was not tested. |
| 9 | Save reading progress | Pass | Time and scroll-progress constraints tested through the API. |
| 10 | Submit quiz and check score/retries | Partial | Server grading and pass result tested; retry limit was not exhausted. |
| 11 | Upload four distinct family memories | Partial | Four synthetic participant records are created, but they reference one synthetic media record; no four-file provider upload occurred. |
| 12 | Review submissions | Pass | Admin listing and status transition tested. |
| 13 | Reject with reason | Pass | Rejection reason is stored; a missing reason is rejected. |
| 14 | Resubmit rejected item | Pass | Resubmission after rejection succeeds. |
| 15 | Approve required submissions | Pass | Approved submission transitions the test chapter and triggers notifications. |
| 16 | Unlock a gift-opening instruction | Not run | The test does not model a distinct gift-opening stage/video. |
| 17 | Upload synthetic gift-moment video | Not run | No gift-moment media file was uploaded. |
| 18 | Approve gift-moment submission | Not run | Depends on the unmodelled gift-moment upload. |
| 19 | Unlock next configured stage | Pass | Following stage becomes active after approval. |
| 20 | Verify notifications | Pass | Synthetic notification creation and persistence assertions pass. |
| 21 | Verify Memory Vault | Pass (API) | Synthetic recipient gallery returns approved media; UI filters/lightbox were not browser-tested. |
| 22 | Build final-film timeline | Pass | Timeline saves as a draft/manifest through the admin API. |
| 23 | Render an actual MP4 | Blocked | `ffmpeg` is not installed or available on PATH; no temporary MP4 could be produced. |
| 24 | Verify MP4 metadata with FFprobe | Blocked | `ffprobe` is not installed or available on PATH. |
| 25 | Upload final MP4 privately | Not run | No rendered MP4 was available; current synthetic test creates a database media record instead of uploading to Cloudinary. |
| 26 | Publish final film | Pass (API) | Publish gate succeeds with a synthetic approved video record after the test stages are completed. |
| 27 | Verify final reveal unlock | Pass | Recipient journey reports final reveal available after publication. |
| 28 | Open reveal as authorized recipient | Pass (API) | Recipient final-film endpoint returns the synthetic published asset. |
| 29 | Deny unauthorized access | Pass | Unauthenticated admin/recipient APIs return 401; role-crossing checks return 403. |
| 30 | Inspect cleanup/database integrity | Pass | Post-test counts match the original baseline: 1 user, 1 journey, and zero stages, invitations, sessions, participants, media, submissions, films, notifications, gift hunts/discoveries, reset jobs, letter progress or quiz attempts. |

**Step totals:** 19 pass, 5 partial, 4 not run, 2 blocked. The complete 30-step production-style journey has **not** passed. API integration is not a substitute for browser QA, actual file upload, actual FFmpeg render or real Cloudinary playback.
