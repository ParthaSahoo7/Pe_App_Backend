# Staging setup and release gates

This change set is an implementation in progress, not a production-release certificate. Production was not modified. The MongoDB tests use an isolated replica set. Existing data must be reviewed before enabling the new schema and routes.

## Configuration

Use `.env.example` as an inventory, never commit actual credentials. MongoDB must support transactions (replica set or Atlas). Configure a strong JWT secret, the existing SMTP/OAuth settings, private S3, MediaConvert IAM role and queue, and a CloudFront distribution with a private origin and trusted signing key. Restrict CORS to deployed clients. Terminate TLS at the trusted ingress. Configure Express proxy trust only for that ingress before using IP-based rate limits behind a proxy.

Apple: configure bundle/app IDs, issuer/key IDs, a mounted private key and Apple root CA certificate files. `APPLE_ROOT_CA_PATHS` is a comma-separated list. Use Sandbox in staging and Production for release. Create subscription products in App Store Connect and bind their exact identifiers to plans.

Google: configure Play package name, service-account credentials with subscription permissions, Pub/Sub push audience and service-account email. Bind exact Play product IDs to plans. Set the push endpoint to `/api/v1/store-notifications/google`. Apple server notifications go to `/api/v1/store-notifications/apple`. Test renewal, cancellation, refund, grace, account hold, upgrade, restore, duplicate/out-of-order delivery and purchase ownership using store sandboxes.

Merchandise uses Stripe separately from native subscriptions. Configure Stripe Tax registration, merchandise tax code, shipping cents, webhook secret, and publishable key in mobile. Keep `COMMERCE_ENABLED=false` until sandbox tax, stock, shipping, payment and refund checks pass. Stripe webhook: `/api/v1/payment/webhook`; raw bytes must remain intact. Tax transactions and full reversals use stable idempotency keys. Partial refunds and returns after shipping need a support workflow.

Public terms/privacy URLs must be published and set in Expo `extra.termsUrl` and `extra.privacyUrl`. Real product pricing comes from the native stores. Legal review and account-deletion/privacy fulfillment are still release gates.

## Database rollout

1. Back up the target database and verify restoring that backup into staging.
2. Run `node scripts/migrate-indexes.js` against staging. It defaults to dry-run. Review duplicate carts and legacy subscription indexes.
3. Run `node scripts/migrate-indexes.js --apply` only against the reviewed target. It removes the obsolete unique user/status subscription index and conflicting nonunique cart index, then creates required indexes. It does not merge or delete user data.
4. Review existing orders, prices, subscription capabilities and catalog metadata. Old orders lack immutable snapshots; old media lacks verified offline renditions. Do not automatically mark them valid. Existing email challenges must be requested again because they now use hashed OTPs.
5. Create/update native plans through the authenticated admin API. Assign capabilities explicitly; defaults deny premium/offline access. Never infer entitlements solely from a plan name.

Production connection disables automatic index building. A failed unique-index migration is a release blocker. Store purchase, event deduplication, cart, order and progress indexes must exist before traffic is admitted.

## Workers

Schedule these on deployment infrastructure; no production scheduler has been changed here:

- `npm run reconcile:ingest`: every minute. Reconciles pending/processing MediaConvert jobs, checks master playlist and progressive output, and records size/duration. Completion does not publish content or enable downloading; an administrator reviews and enables it.
- `npm run reconcile:purchases`: at least hourly, in addition to authenticated notifications. A failed record does not prevent checking other records; failures produce a nonzero exit for alerting.
- `npm run reconcile:orders`: every minute. Cancels expired payment intents before releasing reserved inventory. Paid/processing exceptions need webhook reconciliation; alert on failures rather than releasing stock prematurely.

Monitor worker exits, oldest pending ingest age, notification failures, paid orders awaiting confirmation, stock conflicts, auth failures and media-start failures. Logs must exclude credentials, signed media URLs and purchase receipts. A complete telemetry dashboard/alert deployment remains outstanding.

## Admin API

`/api/v1/admin` requires a current database-backed admin role. Listing endpoints cap responses at 100; cursor pagination and a dedicated admin interface remain future work.

- GET/PATCH `/media[/id]`: catalog, publication, availability windows, lyrics and offline rights. Publishing before ingest completion is rejected. Lyrics require ordered nonnegative timestamps.
- PUT `/plans/:id`: configure products and explicit capabilities on a valid plan ID.
- GET/PATCH `/orders[/id]`: paid → shipped (tracking required) → delivered only.
- GET `/audit`: recent administrator changes. Mutations and their audit event commit in one transaction.

## Required release validation

Test real devices at the minimum OS and current OS: small/large iPhones, iPad layout, Pixel, Samsung, and a low-memory Android device. Include airplane mode, metered network, Wi-Fi loss, background, screen lock, headset/Bluetooth changes, incoming calls, reboot, force quit, low storage, expired subscriptions, account switching, interrupted purchase and expired URLs. Measure start latency, rebuffering, memory, battery, crash-free sessions and accessibility with VoiceOver/TalkBack and large text.

Native download behavior differs by OS: user force quit may cancel an iOS transfer; the app detects the missing native task and offers restart. Download cancellation intentionally restarts with a fresh grant; resumable byte-range pause is not claimed. Offline rights are enforced by the app and expiry checks, not DRM. DRM would require a separate protected media/license pipeline.

Outstanding engineering gates: enforce tier-specific video resolution at the delivery boundary; verify HLS cookie propagation to every manifest/segment on both players; physical-device validation of the new stream renewal/recovery; full account deletion/support workflows; complete captions ingest; native device certification; expanded purchase/inventory concurrency tests; activation/verification of optional crash/performance reporting and load testing; a maintained player/framework upgrade strategy. The retained RN Track Player v4 integration is not a long-term maintenance commitment.

## Rollback

Keep prior image and mobile build identifiers. Turn off commerce or unpublish affected catalog entries when needed. Stop workers before reverting schemas. Restore only from a tested snapshot and reconcile payment/store events since that snapshot; never blindly erase paid orders or purchases. Roll back server code with schema compatibility reviewed, then validate health/auth/grants and payment notification delivery before restoring traffic.

## Verified local build

On 2026-11-15, the iOS Debug arm64 Simulator app built successfully using Xcode 26.1.1 with signing disabled. The persistent native build fixes are in `ios/Podfile` and `ios/MusicApp.xcodeproj/project.pbxproj`; avoid regenerating those files without preserving the path-quoting and Swift C++ compatibility changes. A clean remote build and signed device build are still required. JavaScript export succeeded for Android and iOS; Android native compilation is not yet verified.


## Reliability follow-up verification

The iOS arm64 Simulator Release build now also succeeds, and startup was verified on iPhone 17 Pro / iOS 26.1 without Metro. Installation runs the mobile repository's `scripts/patch-native-paths.cjs` to preserve Hermes extraction and Expo Constants manifest generation under paths with spaces. Validate packaged Release apps with `node scripts/verify-ios-bundle.cjs /path/to/MusicApp.app` before launch checks. Mobile regression coverage now has 19 passing tests. Optional monitoring and device profiling instructions are in the mobile repository's `docs/RELIABILITY.md`; reporting remains disabled without a Sentry project/DSN. Native Android and physical-device profiling remain unverified.
