# The Secret Gift Map

## Admin setup

1. Sign in as the journey owner and open **The Secret Gift Map** on the admin dashboard.
2. Create the default seven-gift draft. The list can be extended (up to 50 entries), reordered, edited, deactivated, or removed before discovery history exists.
3. For each active gift, configure its private physical location, recipient clue, optional hint, next-gift clue, personal chit(s), proof requirement, approval requirement, and automatic/manual unlock rule.
4. Upload optional authenticated gift-preview and handwritten-note images. Uploads use server-signed Cloudinary parameters and are confirmed against the expected journey, gift, note, folder, and purpose.
5. Add a final completion message and choose a final reveal message or the published final film. Preview recipient-safe content, then save the draft.
6. Publish only after every active gift has a name, private location, clue, at least one personal note, the required next clue (except on the final gift), and a final completion message. At least six active gifts are required.
7. Pause/resume a published hunt as needed. Review discovery history, inspect proof, approve or reject pending confirmations, and manually unlock a gift configured for manual gating.

The recipient is associated with the journey through a verified `JourneySession`. Only the current unlocked gift and previously discovered gifts are returned. The actual physical location is never serialized to recipient APIs. A future gift's clue and its previous gift's `nextClue` remain hidden until that next gift is unlocked.

## Recipient flow

The recipient opens **THE SECRET GIFT HUNT** within their existing journey. Gift 1 becomes available when the published hunt starts. On each unlocked card, the recipient sees its clue, eligible personal chits, and any authorized preview image. A configured hint is optional. They may submit “I Found My Gift” and, when configured, must attach a proof image.

If creator approval is required, the gift remains pending until approved. Rejection preserves the review history and permits resubmission. Approval advances the sequence unless the next gift requires manual unlock. Gifts without approval become discovered immediately after all configured proof requirements pass. The final message/reveal is exposed only when all active gifts are discovered; a final-film reveal also requires a published film.

## API and data

- `GiftHunt` is unique per journey and stores ordered embedded `GiftItem` entries and `GiftNote` chits.
- `GiftDiscovery` stores one uniquely indexed discovery per hunt/gift/recipient, proof reference, status, and review history.
- Admin routes use admin-role authentication and journey ownership.
- Recipient routes derive journey ownership from the verified recipient session; the client cannot supply another journey or advance the current gift by changing a URL.
- Gift proof and owner images are stored as private authenticated Cloudinary assets. Delivery links are generated after authorization and expire according to `PRIVATE_MEDIA_URL_TTL_SECONDS`.

The full route list is in [API_DOCUMENTATION.md](./API_DOCUMENTATION.md). Configuration and operational limitations are in [DEPLOYMENT.md](./DEPLOYMENT.md).

## Verification boundary

The Atlas integration uses isolated synthetic users, journeys, gift records, and messages, and removes only those records. Cloudinary resource confirmation in the gift test is mocked; no real gift image or personal media was uploaded. The admin/recipient UI builds successfully, but authenticated owner browser QA and real-device mobile interaction remain blocked pending owner sign-in. See [GIFT_HUNT_TEST_REPORT.md](./GIFT_HUNT_TEST_REPORT.md).
