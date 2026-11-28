# Gift Hunt Security Audit

**Status:** Source-level controls implemented and synthetic Atlas integration verified. No deployment or authenticated owner browser walkthrough was performed.

## Findings and controls

| Area | Result | Evidence / remaining boundary |
|---|---|---|
| Physical location privacy | PASS | Recipient serialization is an explicit safe-field allowlist; integration asserts private location markers are absent from the recipient response. |
| Future clue privacy | PASS | Future gift entries are excluded. The previous gift's `nextClue` is released only after the next gift is unlocked, including manual gates. Integration checks both sides of the manual unlock. |
| Journey and role ownership | PASS (API) | Admin endpoints query the journey by authenticated admin ID. Recipient endpoints derive the journey only from a verified `JourneySession`. Role and unauthenticated boundaries are covered by integration/unit tests. |
| Gift sequencing | PASS (API) | Recipient confirmation accepts only the current unlocked gift; reordering is rejected after discovery history exists. Manual unlock requires the previous gift to be discovered. |
| Replay/duplicate submission | PASS (API) | Unique `(hunt, giftId, recipient)` index plus duplicate-key-to-409 handling prevents replay and racing duplicate records. Confirmation is rate-limited to 15 attempts/hour per IP. |
| Proof ownership and validation | PASS (synthetic) | Proof must be an image associated with the current gift, journey, recipient, and `gift-proof` purpose. Cloudinary folder, authenticated type, JPEG/PNG/WebP format allowlist, and 10 MB limit are validated. Integration rejects oversized and unsupported formats; provider metadata is mocked for this flow. |
| Owner review | PASS (API) | Only an admin owning the journey can review a pending record. Recipients cannot select approval status. Rejection and resubmission preserve action history. |
| Private media | PASS | New gift media is uploaded as authenticated assets. Signed delivery uses a bounded expiry and fails closed on missing Cloudinary credentials/format/TTL. A separate generated one-pixel asset confirmed the real provider returns 200 before and 401 after its 60-second expiry. |
| Final reveal | PASS (API) | Hunt completion requires every active gift to be discovered; final-film target additionally requires a published final film. Integration verifies the final-film endpoint is blocked before and available after completion. |
| Auditability | PASS (API) | Discoveries include status history and review actor/timestamps; review notifications are generated for the journey participants. |

## Limitations

- Synthetic Cloudinary metadata was returned by a test stub for gift uploads. The real provider expiry check used a separate generated one-pixel image, not a gift image.
- An already issued signed download URL remains usable until its bounded expiry. Revocation prevents new application URLs but cannot retroactively invalidate an issued URL.
- Admin and recipient responsive UI interaction was not tested with an authenticated browser session. Public landing responsiveness does not prove gift-card layout.
- Production deployment, cron operation, SMTP, and any physical gift location were not used.

Do not populate real locations or publish the hunt until the owner has reviewed access and all recipient-facing clues.
