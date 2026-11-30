# Cloudinary Private Media Security

## Delivery design

All private media uses Cloudinary `authenticated` delivery. After the API verifies role, journey, ownership, approval, and purpose, it generates a download URL with the installed Cloudinary SDK's `utils.private_download_url(...)` and `expires_at`. The default lifetime is 1,800 seconds; `PRIVATE_MEDIA_URL_TTL_SECONDS` accepts 60–3,600 seconds. API responses use `Cache-Control: private, no-store`. New media uploads store the Cloudinary public ID and format, not a long-lived delivery URL.

If Cloudinary credentials, media format, public ID, or a valid TTL are unavailable, delivery fails closed; it never returns the stored legacy URL. When a format or public ID is missing, a legacy `MediaAsset.secureUrl` is only used to infer candidate metadata from a canonical HTTPS Cloudinary URL for the configured cloud and resource type. The Admin API must confirm the exact authenticated asset before the recovered format or public ID is saved.

### `CLOUDINARY_AUTH_TOKEN_KEY`

Cloudinary uses this setting for a separate CDN auth-token delivery mechanism. This implementation instead uses Cloudinary's signed private-download API and does **not** read `CLOUDINARY_AUTH_TOKEN_KEY`; setting it is not required and will not alter this implementation's expiry. Do not generate or guess a production key. If the owner later chooses CDN token delivery, configure only the exact key provisioned in the Cloudinary account and implement/test that documented mode separately.

## Authorization and expiry

- URL issuance happens only after API authentication and resource-specific authorization.
- Recipient journey/media routes require a verified active journey session; admin routes require journey ownership.
- Recipient responses omit locations, future clues, admin-only media, rejected/unpublished assets, and unapproved memories.
- Logout/session revocation prevents new protected URL issuance. A URL already issued remains usable until `expires_at`; the maximum configured application lifetime is one hour.
- Cloudinary's API download endpoint is used rather than a permanent CDN URL. This may incur the provider's secure-download bandwidth/latency cost and may affect media streaming behavior; confirm on the real provider before launch.

## Verification evidence

- `server/test/media-delivery.test.js` verifies SDK-generated authenticated-download parameters, signature presence, default expiry, bounded TTL, and fail-closed missing credentials.
- The Atlas integration checks that authorized synthetic media responses contain a future `expires_at`.
- Gift-hunt integration verifies recipient privacy, ownership, manual unlock, proof validation, approval, duplicate rejection, and final reveal gating; Cloudinary Admin API metadata is stubbed for those gift upload tests.
- No real media was used in those tests.

**Provider expiry verification:** a generated one-pixel image in a unique synthetic folder returned HTTP 200 before expiry and HTTP 401 after a 60-second expiry. The test recorded only status/timing information and deleted that exact asset. This verifies expiry against the provider but does not verify video range playback, a real gift-image upload, or revocation of a live URL before expiry.

## Operational configuration

Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` privately in the server/Vercel environment, and set `PRIVATE_MEDIA_URL_TTL_SECONDS` within the allowed range. Do not put credentials in the client or chat. Existing URLs cannot be revoked centrally by the app; keep the TTL short enough for the media UX and rely on the provider expiry. See [DEPLOYMENT.md](./DEPLOYMENT.md).
