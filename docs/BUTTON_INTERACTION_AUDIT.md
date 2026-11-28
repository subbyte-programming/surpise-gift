# Button and Interaction Audit

**Audit date:** 2026-11-27  
**Source inventory:** `client/src/App.tsx` contains 126 React event-binding sites, 65 button declarations, 35 link declarations, and 3 form elements. These are source counts, not counts of unique workflows. No empty click handlers or `href="#"` placeholders were found by the targeted source scan.

## Interaction groups

| Page / section | Control and intended action | API/function | Evidence and result | Remaining verification |
|---|---|---|---|---|
| Landing | First-clue, scroll-cue and return-to-start links scroll to named sections; clue summaries disclose text. | `scrollToHash`; native `<details>` | Clue disclosure opened in browser. Explicit scroll behavior was added to anchor handlers. | After the local API rate-limit response during route resizing, the new anchor behavior still needs one final browser click check. |
| Login | Submit normalized credentials; show loading/error state. | `POST /auth/login` | Synthetic success, empty input, wrong password, normalization and session cookie tests pass. | Real admin sign-in was not attempted. |
| Forgot/reset password | Submit email; validate/match new password; show neutral/error/success states. | `POST /auth/forgot-password`, `POST /auth/reset-password` | Validation, unavailable SMTP, replay/expiry and synthetic reset tests pass. | Real SMTP delivery unavailable. |
| Admin setup | Submit setup token, name, email and password. | `POST /auth/register-admin` | Form rendered; do not submit against the existing admin database. | Setup endpoint not run against live data. |
| Invitation | Scan, continue, submit email/code/password, open journey. | Invitation scan/verify API | Synthetic scan and verification passed; response does not return journey or quiz answers. | No real QR or recipient browser session. |
| Shell navigation | Admin section links scroll; recipient tabs navigate to journey chapters/gallery; mobile menu closes. | `navigateSection`, `scrollToHash` | Admin links/profile/notifications were previously tested with mock admin state. Recipient “Letters” dead anchor was changed to a “Chapters” anchor with a real target. | Recipient navigation requires authenticated visual QA. |
| Profile and sign-out | Expand account details and sign out. | `POST /auth/logout` | Automated test verifies origin check, 204, cleared cookie and rejected subsequent `/auth/me`. | Manual authenticated browser check pending. |
| Notifications | Open/close panel, load list, mark item read. | `GET /notifications`, `POST /notifications/:id/read` | Notification persistence/read behavior is covered in synthetic Atlas flow; panel was previously tested with mocked admin state. | Live admin notification panel not re-opened. |
| Journey form | Create/edit title, recipient and settings. | `POST /admin/journey`, `PATCH /admin/journey/:id` | Synthetic Atlas test creates an isolated journey; existing journey unchanged. | Live browser form not submitted. |
| Stage controls | Add/edit content, set status, duplicate/delete, reorder/preview. | `/admin/stages*`, `/admin/stages/reorder` | Atlas test creates/duplicates/activates/locks stages; delete safety is enforced in API. | All visual controls not individually clicked. |
| QR tools | Create, open, print/download SVG/PNG, revoke invitation. | `/admin/qr`, `/admin/qr/:id/revoke` | Synthetic QR scan/verify/replay and API response privacy tested. | Browser print/download action not exercised this turn. |
| Media upload | Select type/size, show progress, cancel, confirm private asset. | Upload signature, direct Cloudinary upload, media confirmation | Client limits to 100 MB; server confirmation checks metadata/size. Current synthetic integration mocks Cloudinary resource lookup rather than uploading a file. | Real provider upload not repeated; local expiring media key missing. |
| Submission review | Approve or request resubmission; require reason for rejection. | `POST /admin/submissions/:id/review` | Synthetic Atlas flow rejects with reason, resubmits and approves; repeat/missing-reason cases are rejected. | Live admin visual controls not exercised. |
| Participant and quiz review | Approve/reject participant and short-answer response. | `/admin/participants/:id/review`, `/admin/quiz-attempts/:id/review` | Consent and review paths are covered by synthetic integration. | All review UI states not individually clicked. |
| Media gallery | Search/filter assets, download, toggle recipient download permission. | `/admin/media`, `/admin/media/:id/download`, `PATCH /admin/media/:id/download` | Server integration verifies permission denial and grant. Filter behavior is implemented with derived client-side state. | Search/filter UI not exercised with real authenticated media. |
| Final-film studio | Select/reorder clips, edit captions/durations/transitions, save/export manifest, upload MP4, publish. | `/admin/final-film`, `/admin/final-film/:journeyId/publish` | Synthetic Atlas test saves timeline and verifies publication gate/reveal. | No actual MP4 render/upload in this environment; FFmpeg/FFprobe are unavailable. |
| Recipient chapter | Toggle letter, save reading progress, attempt quiz, register consenting participant, upload and submit chapter. | Recipient progress/quiz/participant/upload/submission APIs | Synthetic Atlas tests verify reading-time gate, server grading, consent, submission rejection/resubmission and unlock. | The full set was exercised via API, not a signed-in browser; four unique family files were not uploaded. |
| Memory Vault and reveal | Search/filter/sort/layout, open/close lightbox, fullscreen, download; open final reveal. | `/recipient/gallery`, media download, `/recipient/final-film` | Gallery, download authorization and final publication API paths are tested synthetically. | Browser media playback and every filter/lightbox control require authenticated session and provider data. |

## Counts and status

- **Discovered:** 126 event-binding sites in the main React component.
- **Individually browser-clicked in this phase:** a clue disclosure; the broader landing and admin controls have historical mock-browser checks.
- **Fixed during this phase:** landing section links now call explicit scroll behavior; recipient “Letters” navigation now points to a stable “Chapters” anchor.
- **No blanket “all 126 work” claim:** many controls depend on an authenticated owner session, SMTP, Cloudinary, or generated media. See the gap list above and [PAGE_FUNCTIONALITY_AUDIT.md](./PAGE_FUNCTIONALITY_AUDIT.md).
