# Entertainment platform implementation ledger

Scope: USA; company-owned music and movies. Existing mobile changes preserved.
This ledger tracks the entire report. An unchecked item is NOT a completed feature.

## Foundation
- [ ] Password reset grants, abuse protection and session revocation
- [ ] Role/ownership authorization and safe catalog projections
- [ ] Server-derived entitlements and playback/download grants
- [ ] Verified billing lifecycle, raw webhooks, deduplication and reconciliation
- [ ] Atomic commerce, inventory, immutable order snapshots and refunds
- [ ] Reproducible builds, configuration, active CI and regression tests

## Consumer product
- [ ] Central audio coordinator, queue/repeat/shuffle and system controls
- [ ] Video adapter, captions/quality/resume and interruption handling
- [ ] Durable native offline transfer, restart recovery, expiry and account isolation
- [ ] Lyrics synchronized to the engine
- [ ] Real discovery, search, details, library/history and downloads
- [ ] Shared design tokens and accessible responsive screens
- [ ] Subscription purchase/restore/manage flows
- [ ] Merchandise checkout, delivery and order history
- [ ] Sleep timer/data saver/quality preferences

## Services and operations
- [ ] Idempotent ingest jobs and validated progressive download renditions
- [ ] Private CDN/object delivery, protected manifests and segments
- [ ] Admin catalog/rights/lyrics/order/support workflows and audit
- [ ] Versioned API contracts, pagination, database migrations/indexes
- [ ] Privacy-safe telemetry, alerting, backups and rollback procedures
- [ ] Physical-device matrix, accessibility, performance/load testing and beta

## External prerequisites (cannot be verified by source changes)
- Apple/Google developer access, signing and billing product configuration
- Staging infrastructure and private CDN/origin deployment
- Real media/lyrics, fulfilled product catalog, shipping/tax policies
- Physical iOS/Android devices and test purchases
- Protection preference (app-managed expiry versus DRM)
- Team capacity, launch load and acceptance of release metrics

Each implementation entry below records validation and remaining limits.

## Implementation checkpoint — 2026-11-15

The checkboxes above remain acceptance gates for the entire report. Source implementation and automated checks do not establish device reliability or production readiness.

| Area | Implemented in this change set | Validation / remaining work |
|---|---|---|
| Authentication | Hashed, attempt-limited email/reset challenges; single-use reset grant; session revocation; current database roles; SecureStore token storage | Reset, email replay and revoked-session tests pass. SMS placeholder now fails closed. OAuth/account deletion and privacy flows need further validation. |
| Access control | Product administration and order ownership checks; published catalog filtering; server entitlements; signed playback/offline grants | Premium denial and cross-account order tests pass. Private CDN deployment and per-tier resolution enforcement remain gates. |
| Native billing | Apple signed transaction/status verification; Google subscriptions API verification and acknowledgement; account binding; notifications; reconciliation; mobile purchase/restore/manage | Plan validation passes. Real sandbox purchases, upgrades, refunds and notification delivery require developer accounts and configured products. |
| Commerce | Atomic inventory reservation; immutable order/address snapshots; server shipping/tax quotes; PaymentSheet; signed raw webhook; event deduplication; tax transaction/reversal; order expiry worker; real order history and payment retry | Signed webhook, duplicate, missing-payment retry and price/quantity tests pass. Real tax/payment sandbox and concurrent inventory stress tests remain. |
| Ingest | Idempotent MediaConvert submission; audio-only music output; HLS ladder; progressive MP4; reconciliation independent of reads; S3 output checks | Settings unit test passes. Run real source fixtures in staging; captions ingest, per-tier manifests and comprehensive media QC remain. |
| Audio/video | Native audio coordinator; queue/repeat/shuffle; remote controls; lyrics; video native controls, captions/audio selection and resume; mutual playback pause; offline expiry checks | JS bundles and iOS native app compile. Full device playback matrix, mid-stream URL recovery and background sleep-timer certification remain. |
| Downloads | Android DownloadManager; iOS background URLSession; persisted task reconciliation; Wi-Fi preference; file size checks; account/expiry checks; restart/delete UI | Offline-policy tests pass. Native module autolinks. Device termination/reboot/storage/network tests and Android native compilation and device validation remain. |
| Product UI | Real catalog/search/details; favorites; playlists; continue watching; downloads; native membership; real cart/order history; shared tokens and accessible labels | Syntax and TypeScript checks pass. Visual review, large text, TalkBack/VoiceOver, tablet layout and comprehensive navigation QA remain. |
| Administration | Authenticated catalog/lyrics/rights, plans and fulfillment APIs with transactional audit events | Authorization, publish-state, lyric-order and audit tests pass. Dedicated admin UI, cursor pagination and support workflows remain. |
| Operations | Lockfiles, active CI, Docker `npm ci`, migration dry-run script, configuration template and operations guide | Backend audit reported zero vulnerabilities. Mobile has unresolved transitive advisories requiring a framework/dependency maintenance decision. No staging/production migration or deployment was executed. |

### Confirmed automated results

- Backend: 13 regression tests passed using an isolated MongoDB replica set; backend source syntax check passed.
- Mobile: 19 transport, offline-policy, download-concurrency, queue/recovery and telemetry tests passed; source parse and TypeScript checks passed; Android and iOS Hermes bundles exported successfully after Expo-compatible dependency alignment.
- Expo dependency check: local compatibility map reports dependencies up to date; network-backed verification was not available for that invocation.
- CocoaPods: dependency installation and local download-module registration succeeded.
- iOS native build: **SUCCEEDED** for Debug, arm64 iOS Simulator, Xcode 26.1.1, without code signing. Download, video, Nitro and native billing modules compiled and linked. Durable fixes in the Podfile/app project handle spaces in checkout paths, glog textual headers and Folly Swift C++ flags. This is a compile/link result, not a device playback or store-purchase test.
- Android native compile/device validation: not performed; Android SDK was not found at the standard local path.

See [OPERATIONS.md](OPERATIONS.md) for configuration, workers, migrations, sandbox test cases and rollback. The initial architecture PDF remains the full roadmap; this ledger records actual implementation evidence and gaps.

### Download lifecycle follow-up

Native download mutations and status polling now run in sequence. Polling only reconciles active transfers, preserving explicit paused/error states. Account identity is captured before authorization and checked again before and after native work; stale polling results are ignored after account changes. Replacing an account’s download record removes its previous native file to avoid orphaned storage. Regression tests cover serialization, failure recovery and stale state rejection. Device-level background transfer checks remain required.

### Responsiveness and failure handling follow-up

- API transport now cancels after 20 seconds, supports caller cancellation, handles empty responses and non-JSON gateway errors, and never automatically replays writes.
- Catalog search cancels superseded requests, resets filters/page together, prevents duplicate end-of-list callbacks from skipping pages, and blocks further pagination until a failed page is retried. Memoized rows and bounded list rendering reduce unnecessary work.
- Mini-player native animation loops stop on pause/unmount and do not block list interactions. Dismissed player position resets when reopened. Shopping no longer pauses audio.
- Listening-history network failures no longer surface as audio playback errors.
- Download polling runs only while its screen is focused and the app is active; polling waits for completion before scheduling another pass.
- Movie resume requests are canceled on title changes and ignore late responses once the viewer is already watching or seeking.

These are source-level improvements, not measured FPS or startup-time guarantees. Seven mobile unit tests cover transport cancellation/timeouts/response handling, download concurrency and offline access. UI scrolling, navigation race cases and video seeking still require simulator/device interaction testing.

Next release validation should use release builds on a recent and an older supported iPhone and low/mid/high-tier Android phones: record cold launch, time to first audio/video frame, dropped frames during catalog scrolling, memory after repeated player entry/exit, and background battery usage. Exercise airplane mode, slow networks, interruptions, rapid searches, account switches and payment cancellation. Remaining high-priority engineering work includes dependency maintenance, automatic stream authorization renewal, queue restoration, tier-specific video resolution enforcement, and production crash/performance monitoring.

### Playback recovery, queue restoration and optional monitoring

Implemented account-bound audio queue restoration with position, fresh grants and no cold-start autoplay; bounded concurrent grant loading; coalesced automatic renewal with backoff and entitlement-denial handling; cancellation of pending work on logout/new selections; and pause-preserving error recovery. Video now loads and renews sources asynchronously and retains position with bounded retries. Device-level HLS/segment/cookie and interruption validation is still required; source replacement can buffer briefly.

Added optional Expo-compatible Sentry native/JS crash and performance integration with reporting disabled by default. The user has no Sentry project; no account, DSN, hosted dashboard, event delivery or alerts have been provisioned. Source-map upload hooks are conditional on CI secrets. See the mobile repository's `docs/RELIABILITY.md` for activation, privacy, device profiling and release requirements.

Removed three unused native dependencies and applied compatible PostCSS/AJV updates. The online npm audit decreased from 33 to 25 advisories (1 low, 21 moderate, 3 high); a framework/Metro migration and player compatibility review remain necessary. An offline npm audit is not evidence of zero vulnerabilities.

The iOS Release build exposed a React Native Hermes script bug with spaces in checkout paths. A version-scoped, repeatable postinstall patch uses argument-based tar invocation. The iOS Release build succeeded and the app launched on an iPhone 17 Pro simulator (iOS 26.1) without Metro. The startup check found and fixed missing Expo manifest generation caused by an unquoted checkout path; a release-artifact validator now checks the manifest, scheme and embedded JavaScript. This is startup validation, not physical-device playback certification.

The simulator visual check also exposed a leftover development shortcut menu on the entry route. It was replaced with an accessible, scrollable welcome screen offering sign-in and account creation.

### Consumer feature expansion — 2026-11-16

Added server-backed watchlist/favorite state, merchandise wishlist, unified paginated search, history controls and simple genre-based recommendations. Public catalog/library/search now honors availability windows. The app includes virtualized library/player lists, queue append/play-next/move/remove, a shared in-session sleep deadline, full-screen synchronized lyrics, playlist play-all/edit/remove, richer download storage/status views, explicit subtitle/audio selection and movie playback speed.

New ingest jobs produce three offline quality outputs; their metadata is published only after object existence/size checks. `/download-options/:mediaId` exposes actual permitted choices; download grants select the requested file. Existing completed uploads are not reprocessed automatically. New rendition metadata supports plan-height filtering; legacy metadata and streaming tier manifests still require work. No cloud transcode was submitted during implementation.

Added an in-app administrator console for ingest visibility, availability/publishing edits, LRC/plain lyric imports and curated media/merchandise relationships, using audited server writes. Product records accept supplied size-guide text. No real catalog data was changed.

Validation: 22 mobile unit tests and 19 backend regression tests pass; source/type checks and Android/iOS Hermes bundle exports pass. Index migration definitions include new preferences/wishlist models and query indexes; no live migration or deployment was run. The mobile `docs/FEATURE-IMPROVEMENTS.md` lists implemented scope, rollout order and outstanding integrations. This does not mark the original acceptance gates complete.

### 2026-11-16 follow-up: streaming tiers and notification outbox

New movie ingest creates separate HLS packages with maximum 480/720/1080 heights. Playback grants restrict the CDN cookie path to the selected, entitled package. `streamQuality` accepts `auto`, `data-saver`, or an available height label. Legacy movies without verified tier metadata fail closed; existing catalog migration/reprocessing is a deployment prerequisite. No production migration or transcode job was run. Separate packages increase storage/transcode usage.

Push APIs: authenticated GET/PATCH `/push/settings`, PUT `/push/devices`, DELETE `/push/devices/:installationId`. Preferences default off. Admin POST `/admin/media/:id/announce` and `/admin/orders/:id/notify` queue eligible opt-in deliveries. Set `PUSH_ENABLED=true` only after credentials and device setup. `npm run deliver:pushes` processes the outbox and checks Expo receipts; schedule it in the deployment environment. Optional `EXPO_ACCESS_TOKEN` is server-only. Notification models are included in the index migration. Queue insertion is idempotent per event/token; provider request timeouts can still produce duplicate delivery. No live sends were performed.

Validation: 21 backend tests pass, including tier caps, opt-in, event deduplication, account-scoped device removal, and recovery of expired receipt-processing leases without resending.
