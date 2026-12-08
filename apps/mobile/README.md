# Musa Theory (mobile)

Flutter app for students, instructors and admins. Setup, run and check commands are in the
[root README](../../README.md#mobile-app).

```
lib/core/config     Build-time config (APP_ENV, API_BASE_URL via --dart-define-from-file)
lib/core/network    Dio client, AppFailure mapping, connectivity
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
