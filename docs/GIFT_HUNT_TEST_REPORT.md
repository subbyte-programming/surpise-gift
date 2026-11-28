# Gift Hunt Test Report

**Test environment:** Synthetic Atlas integration; no real recipient, gift location, or personal media.

## Executed coverage

| Test | Result |
|---|---|
| Default seven gifts; add/remove extra entry; reorder before discovery | PASS |
| Configure private locations, clues, hints, personal chits, unlock/proof/approval settings | PASS |
| Admin-only location visibility; recipient API location exclusion | PASS |
| Recipient sees only gift 1 initially; direct future gift submission rejected | PASS |
| `nextClue` hidden while the next gift is manually locked and revealed after unlock | PASS |
| Admin preview omits locations and future clues | PASS |
| Private preview and handwritten-note response URLs include signed expiry parameters | PASS (SDK-generated URLs; provider not contacted) |
| Discovery confirmation and duplicate rejection | PASS |
| Confirmation rate limit | PASS (15 requests/hour; integration confirms the limit response) |
| Admin approval, rejection, and resubmission | PASS |
| Pause blocks recipient access; resume restores it | PASS |
| Manual unlock requires the prior gift to be discovered | PASS |
| Required proof missing/wrong gift rejected; unsupported format and >10 MB rejected; valid current-gift proof accepted | PASS (synthetic Cloudinary resource metadata) |
| No-approval gift advances automatically; approval-required gifts wait | PASS |
| Completion/final-film gate and post-completion final-film access | PASS |
| Synthetic test record cleanup | PASS on the final integration run; users/journeys returned to baseline and no gift records remained |
| Authenticated mobile/browser walkthrough | BLOCKED; owner login not used |
| Actual Cloudinary signed URL expiry | PASS (separate generated one-pixel asset returned 200 before and 401 after 60 seconds; asset deleted) |
| Actual Cloudinary gift-image upload and authenticated mobile/browser walkthrough | NOT RUN |

The gift cases are included in `server/test/mongo.integration.test.js`. The latest full server suite passed 19/19.

## Cleanup

The integration creates synthetic user/journey/session/gift/media/discovery/notification/reset-queue records and removes them in `finally`. The run verifies reset queue record counts remain at their pre-test baseline. Atlas was checked after an earlier test iteration and its orphaned synthetic gift/reset records were removed; counts showed one original user and one original journey, with zero gift hunts/discoveries.

No deployment or publication occurred.
