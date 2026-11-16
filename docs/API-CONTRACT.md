# Changed API contract

API prefix: `/api/v1`. Consumer requests require `Authorization: Bearer <session>` except account entry and cryptographically authenticated store/webhook endpoints. Responses use `{data: ...}` on success and `{message, code}` on error. Clients must branch on HTTP status; older controllers may return a numeric envelope code.

| Method/path | Request | Success data |
|---|---|---|
| POST `/auth/forgot-password` | `{email}` | Generic acknowledgement; never an OTP |
| POST `/auth/verify-forgot-password-token` | `{email, otp}` | `{resetToken}` opaque single-use grant |
| POST `/auth/reset-password` | `{email, resetToken, newPassword}` | Completion; previous sessions revoked |
| GET `/auth/me` | — | Public current account |
| POST `/auth/logout` | — | Server session-version revocation |
| GET `/me/entitlements` | — | `{capabilities, validUntil}` derived from valid subscriptions |
| POST `/playback-sessions` | `{mediaId}` | Authorized URL, headers, expiry, title/artwork/type and lyrics |
| POST `/download-grants` | `{mediaId}` | Progressive URL, headers, expected bytes, MIME, server time and offline expiry |
| POST `/playback-progress` | `{mediaId, position, duration}` seconds | `{saved:true}` |
| GET `/playback-progress/:mediaId` | — | Saved progress or null |
| GET `/continue-watching` | — | Latest 20 progress records with catalog metadata |
| GET `/billing/account` | — | Stable store account UUID |
| POST `/purchases/verify` | `{provider:'apple', transactionId}` or `{provider:'google', purchaseToken}` | Refreshed entitlements after server verification |
| POST `/store/checkout` | `Idempotency-Key` header; `{addressId}` | Reserved order with immutable prices, shipping, tax and expiry |
| POST `/payment/merchandise` | `{orderId, paymentMethodType:'card'}` | `{paymentId, orderId, clientSecret}` for native PaymentSheet |
| GET `/store/order-history` | — | Current account's latest 100 orders |
| GET `/store/order/:orderId` | — | Owned order; other accounts receive not-found |

Do not persist signed network URLs in the library. Send all grant headers to the media engine; offline URLs must refer to the locally verified file. A 403 grant denial is an access decision; the client cannot override it using cached subscription state. A 409 rendition-not-ready response must not fall back to the original upload URL.

Webhooks: Stripe `/payment/webhook` uses the unmodified body and Stripe signature. Apple `/store-notifications/apple` uses the signed notification payload. Google `/store-notifications/google` verifies Pub/Sub OIDC identity and re-reads subscription state from Google. Consumer JWT authorization is not a substitute for webhook authentication.

This document describes the implemented change surface, not a full OpenAPI definition. Legacy endpoints remain for compatibility and should be versioned/deprecated after client adoption. Cursor pagination and uniform error envelopes are unfinished roadmap items.

## Experience expansion

All routes below require the authenticated account; user IDs are derived server-side.

- `GET /experience/search?q=&type=&page=1`: `{items, hasMore}`, 20 mixed media/product results per page; `type` accepts empty/music/movie/podcast/product. Each result has `kind` and `_id`. Only public, available media and active products are returned.
- `GET /experience/saved/:mediaId`: `{favorite, watchLater}`. Existing `/media-library/favourites` and `/media-library/watch-later` endpoints perform mutations.
- `GET /experience/wishlist`: up to 100 most recent saved active products. `GET /experience/wishlist/:productId` returns `{saved}`; `PUT` saves idempotently and `DELETE` removes idempotently.
- `GET/PATCH /experience/preferences`: boolean `saveHistory` and `recommendations`. Defaults true. Turning history off prevents new server progress records; it does not delete existing records or device queue snapshots.
- `DELETE /experience/history` and `DELETE /experience/history/:mediaId`: clear account-scoped playback and legacy watching history. New playback can recreate history while saving is enabled.
- `GET /experience/recommendations`: `{items, personalized}`; recent genres when enabled/history exists, otherwise recent releases. Empty when disabled.
- `GET /experience/related/:mediaId`: `{titles, products}` from curated links, filtered by availability.
- `GET /download-options/:mediaId`: permitted `{quality,label,bytes}` entries after download-entitlement validation. `POST /download-grants` accepts optional `quality` (`auto`, `small`, `standard`, `high`) and returns the selected quality/label/bytes. Unsupported or unavailable quality returns 409. No private object keys appear in catalog responses.
- `GET /admin/media?page=1`: 30 items per page. `GET /admin/media/:id` provides editorial detail including related title/product names. `PATCH /admin/media/:id` additionally accepts `lyricsText` (plain text or LRC) and up to 20 valid IDs each in `relatedMediaIds`/`relatedProductIds`. All existing admin authorization/audit requirements apply.

New collections: `ExperiencePreferences` (unique user), `ProductWishlist` (unique user/product). Update staging indexes using the existing migration before rollout. No auto-migration is performed by the app. Search and recommendation responses do not grant playback access; playback/download authorization remains separate.

## Artist follows and resume (2026-11-16)

Authenticated, account-scoped routes under `/api/v1`:
- GET `/experience/artists/following`: up to 100 active followed artists.
- GET `/experience/artists/:artistId/follow`: `{following}`.
- PUT/DELETE `/experience/artists/:artistId/follow`: idempotent follow/unfollow. PUT validates an active artist; re-follow reactivates the existing record.
- GET `/experience/following-releases`: up to 30 available titles linked through followed artists' media arrays.
- GET `/playback-progress/:mediaId`: `{position,duration,updatedAt}` or null; unavailable media returns 404, history disabled returns null.

Admin POST `/admin/media/:id/announce` requires push configured and an available published title. It queues one event per title/device for opted-in followers of artists linked to that media. Unfollowing is checked again before delivery. No recipients or no new deliveries returns `{queued:0}`; this is not delivery confirmation. The mobile editor exposes this as an explicit action.

Index migration includes UserFollowArtist's unique user/artist pair. Deployment and physical-device validation remain required.

## Creator/admin studio (2026-11-16)

All routes below require a verified authenticated account. `/studio/applications`, application decisions, content decisions, and `/admin/*` additionally require the database-backed admin role.

- GET `/studio/me`: current role, own application and artist profile.
- PUT `/studio/application`: stageName, bio, optional HTTPS portfolioUrl, rightsConfirmed=true. Pending submissions cannot be overwritten. Updates increment revision.
- GET `/studio/applications?status=pending&page=1`: admin application queue, 30 per page.
- POST `/studio/applications/:id/review`: decision approved/changes_requested/rejected, integer revision, note (required except approval). Approval creates/updates artist ownership and role atomically with an audit event.
- GET `/studio/content?page=1` and GET/PATCH `/studio/content/:id`: approved creator's own content. PATCH permits title, description, language, HTTPS thumbnailUrl, lyricsText; it unpublishes an approved title and increments reviewRevision. Pending titles cannot be edited.
- POST `/studio/content/:id/submit`: requires a completed processed draft with title/description. Locks content pending review.
- POST `/studio/content/:id/withdraw`: pending → private draft, increments revision.
- POST `/studio/content/:id/preview`: creator owner/admin only; signed preview expires after 300 seconds. Not a public playback grant.
- POST `/studio/reviews/:id`: admin decision and matching reviewRevision; note required for changes/rejection. Optional boolean isPremium/downloadEnabled applies on approval. Approval activates and publishes the reviewed content, retaining availability windows.
- GET `/admin/overview`, `/admin/artists`, `/admin/products`, `/admin/plans`, existing `/admin/orders`, `/admin/audit` power the studio pages.
- POST `/admin/artists/:id/link-owner`: verified account email and note; only previously unlinked legacy profiles. Grants artist access and records consent.
- POST `/admin/artists/:id/suspend`: note required; removes artist upload access and unpublishes their content transactionally.
- POST `/admin/products`: create a product. PATCH `/admin/products/:id` requires the loaded updatedAt timestamp and rejects stale stock changes.
- POST `/admin/plans`: creates an inactive Free/Premium/Premium+ plan; existing PUT updates plan fields. Native store configuration is external.

Publication now also requires reviewStatus=approved in shared public-media predicates and playback grants. Legacy flags alone no longer authorize playback. `/artist` creation/edit/delete are admin-only; old media edit/delete routes direct clients to studio routes, and artist thumbnail mutations must pass through reviewed draft metadata. Deploy indexes and review legacy ownership/content before enabling this policy in production. The native uploader uses the existing multipart API and requires configured S3/MediaConvert; it is foreground-only and does not resume after interruption.
