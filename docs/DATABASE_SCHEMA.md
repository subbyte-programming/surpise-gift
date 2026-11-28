# Database Schema

MongoDB Atlas is accessed through Mongoose. The application defines 15 models; letter/quiz content and gift entries/notes are embedded documents, not separate collections. Schemas use timestamps unless noted.

## Models

| Model | Main fields and relationships |
| --- | --- |
| `User` | Name, unique lowercase email, password hash, role (`admin` or `recipient`), active flag, auth version, and select-hidden password-reset token hash/expiry/request cooldown. A partial unique index permits one admin; reset-token hashes are sparse and unique. |
| `Journey` | Recipient/admin references, title, recipient name/email, status, start/completion dates, welcome-video/media settings, minimum participants. |
| `Stage` | Journey reference, sequence number, title and description, cover/flyer/instruction media references, embedded letter and quiz, upload/participant requirements, unlock conditions, lifecycle status. |
| `QRInvitation` | Journey reference, unique token hash, verification-code hash, expiry/revocation/use times, verified recipient, scan history. Raw secrets are not stored. |
| `JourneySession` | Journey/invitation/recipient references, verification state, device metadata, welcome-video progress and completion timestamps. |
| `LetterProgress` | Journey/stage/recipient references, scroll percentage, server-accumulated reading time, and read state. |
| `QuizAttempt` | Journey/stage/recipient references, submitted answers, marks, attempt number, pass and review state. Answer keys remain in the stage quiz. |
| `FamilyParticipant` | Journey/stage references, display and normalized names, consent, personal message, review state, media references, review history. A unique index prevents duplicate normalized names per stage and journey. |
| `MediaAsset` | Journey/stage/gift/note/owner references, Cloudinary public ID, format, resource type/duration, purpose (including `final-film`, `gift-preview`, `gift-note`, and `gift-proof`), approval state, and recipient download permission. Delivery URLs are generated only for authorized responses and are not persisted by new uploads. |
| `Submission` | Journey/stage/recipient references, status, submitted media IDs, and review/resubmission history. |
| `Notification` | User and optional stage references, title/message/link, read state. |
| `FinalFilm` | Unique journey reference, ordered timeline and per-clip duration, optional rendered video `MediaAsset` reference, publication timestamp, and export status. |
| `GiftHunt` | Unique journey/admin reference, status, final message/reveal settings, ordered embedded gifts, private locations, per-gift clues and unlock/proof/approval settings, and embedded chits. |
| `GiftDiscovery` | Hunt/journey/gift/recipient references, pending/discovered/rejected status, proof media, review state, and append-only action history. A unique index prevents duplicate discovery records per hunt/gift/recipient. |
| `PasswordResetMailJob` | Select-hidden recipient email and keyed dedupe hash, queued/processing/sent/suppressed/failed state, retry count/timing, safe error code, and TTL cleanup date. The raw reset token is never stored in the job. |

## Relationships

- An admin owns journeys; a journey contains ordered stages.
- A stage embeds its letter and quiz and can refer to shared `MediaAsset` records.
- Invitations and recipient sessions are associated with one journey. A verified recipient's access is checked against that journey. Password reset increments the user's auth version so previous JWT sessions are rejected.
- Reading progress, quiz attempts, participants, submissions, and media are scoped to a journey and, where applicable, a stage and recipient.
- A film stores an ordered timeline of approved media references. Its uploaded rendered video is a separate private `MediaAsset`; a saved manifest alone is never treated as a finished or published film.
- Publication is gated on all journey stages being complete and a verified approved video asset. Saving a changed timeline clears the rendered-video reference and publication timestamp.
- A gift hunt belongs to one journey; recipients derive access from their verified `JourneySession`. Only the currently unlocked gift and previously completed entries are serialized. Physical locations remain admin-only.
- Gift discoveries are unique by hunt, gift, and recipient. An approval-required gift does not unlock the next clue until approved; rejected entries may be resubmitted and retain review history.
- Password reset jobs are claimed atomically by the local worker or protected scheduler endpoint. Cloudinary URLs are not stored and are issued with a bounded `expires_at` parameter.

## Integrity and privacy

MongoDB indexes enforce unique email, one admin, unique invitation and password-reset token hashes, unique normalized participant names per journey/stage, one film manifest per journey, one hunt per journey, and one discovery per hunt/gift/recipient. Passwords, invitation tokens, verification codes, and password-reset tokens are not stored in plaintext. Media ownership, approval, download permission, and journey access are verified in API handlers before reads, downloads, uploads, reviews, or publication.
