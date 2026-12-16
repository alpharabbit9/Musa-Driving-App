# Musa Theory (mobile)

Flutter app for students, instructors and admins. Setup, run and check commands are in the
[root README](../../README.md#mobile-app).

```
lib/core/config     Build-time config (APP_ENV, API_BASE_URL via --dart-define-from-file)
lib/core/monitoring Sentry crash reporting (off without SENTRY_DSN), with scrubbing
lib/core/network    Dio client, AppFailure mapping, connectivity
lib/core/push       Push notifications (Firebase), permission, deep links
lib/core/storage    Secure storage (tokens, from Phase 3)
lib/core/theme      Design tokens (primitives → semantic → components) and ThemeData
lib/core/widgets    Component library; import widgets.dart
lib/core/router     GoRouter and route constants
lib/core/utils      UkTime: Europe/London formatting (GMT/BST)
lib/features        Screens, one folder per feature
tool/               Brand asset generator
```

Rules for UI work: use tokens only (`context.colors`, `context.type`, `AppSpace`, `AppRadius`),
never raw hex or sizes; keep touch targets at 48dp or more; never signal state with colour
alone; check new screens at 200% text size.

## Push notifications

Push uses Firebase Cloud Messaging, configured at build time instead of with
`google-services.json` or `GoogleService-Info.plist`. The values come from the Firebase console
(Project settings → Your apps):

- the project, sender and app IDs go in `config/<env>.json`, which is in git;
- the Google API keys go in `config/<env>.keys.json`, which is **git-ignored**. Copy
  `config/keys.example.json` to make it, and pass both files:

```
flutter run --dart-define-from-file=config/dev.json --dart-define-from-file=config/dev.keys.json
```

Without the keys file the app runs without push: notifications still appear in the Notifications
screen, and Settings → Notifications says push isn't available.

The API sends the pushes, and needs `PUSH_PROVIDER=fcm` and `FCM_SERVICE_ACCOUNT_JSON` (see
`apps/api/.env.example`).

- Android: the `classes` channel is created in `MainActivity.kt`, and the status-bar icon is
  `res/drawable/ic_notification.xml`. Android 13+ asks for permission after sign-in.
- iOS: also needs the Push Notifications capability and an APNs key uploaded to Firebase.
  That requires the Apple developer account (Phase 8). `UIBackgroundModes` already has
  `remote-notification`.

## Class links

`https://<join website>/join/ABCD-EFGH` opens the app at that class (`lib/core/router/join_link.dart`). Someone
signed out or waiting for approval signs in first; the link is kept in memory until then.

The website's address comes from `WEB_BASE_URL` in `config/<env>.json`:

- **Android:** the Gradle build puts its hostname in the manifest. Android checks the website's
  `assetlinks.json`, which needs the signing certificate's fingerprint (docs/ENVIRONMENT.md §4.1). Without it,
  links open the website. Only `https` addresses open the app, so a dev build answers to `join.invalid` instead of
  `localhost`. To try a link on an emulator:
  `adb shell am start -a android.intent.action.VIEW -d "https://join.invalid/join/ABCD-EFGH" com.musadrivingtheory.musa_theory`
- **iOS:** needs the Apple Developer account. Set `JOIN_HOST` in `ios/Flutter/Release.xcconfig` to the
  hostname, then in Xcode: Runner → *Build Settings* → *Code Signing Entitlements* → `Runner/Runner.entitlements`,
  with the *Associated Domains* capability on the App ID.

## Profile photos

Profile → tap the photo (or the Photo row) → Take a photo / Choose from library / Remove.
The picker shrinks the image to 1024 px (JPEG quality 85), the app empties the JPEG's GPS block
(`lib/features/profile/jpeg_metadata.dart`) and checks type and size (2 MB) before asking the API
for an upload link. The file goes straight to storage with a signed PUT, then the API confirms it.

Locally this needs the SeaweedFS container (`pnpm db:up`) and the storage lines in
`apps/api/.env`. An emulator or phone can't reach `localhost:8333`, so set `S3_PUBLIC_ENDPOINT`
(`http://10.0.2.2:8333` for the Android emulator, `http://<PC LAN IP>:8333` for a phone).

iOS asks for camera and photo access with the texts in `ios/Runner/Info.plist`.

## Crash reporting (Sentry)

Set `SENTRY_DSN` in `config/<env>.json` to turn it on (empty = off). Events are scrubbed in
`lib/core/monitoring/error_reporting.dart`: no user, no request details, no screenshots, and phone
numbers and long digit runs (codes) are masked. `APP_ENV` is the Sentry environment.

## Release builds

Android: copy `android/key.properties.example` to `android/key.properties` (git-ignored) and
point it at the upload keystore. Without it, `flutter build appbundle` signs with the debug key
and prints a warning; Play refuses that.

```
flutter build appbundle --release --dart-define-from-file=config/staging.json --dart-define-from-file=config/staging.keys.json
flutter build ipa --release --dart-define-from-file=config/staging.json --dart-define-from-file=config/staging.keys.json   # macOS + Apple account
```

Store setup (Play internal testing, TestFlight) is in
[docs/DEPLOYMENT_RUNBOOK.md](../../docs/DEPLOYMENT_RUNBOOK.md). One app ID is shared by all
environments for now, so a phone holds either the staging or the production build.
