# iOS screen-share extension (Phase 9 spike) — NOT yet part of the Xcode project

These are the five Swift files and the `Info.plist` of LiveKit's sample **Broadcast Upload
Extension** (copied from `livekit/client-sdk-flutter`, `example/ios/LiveKit Broadcast Extension`,
read through before use; they only move screen frames over a local socket between the extension
and the app). Only `SampleHandler.swift` was changed: the App Group and log subsystem names.

They are **not wired into `Runner.xcodeproj`**. Adding an extension target means editing the Xcode
project, which needs Xcode on a Mac, and nothing here has been built or run on an iPhone.
Do the steps below on a Mac with the Apple Developer account, then follow
[docs/LIVEKIT_SPIKE.md](../../../../docs/LIVEKIT_SPIKE.md) §5 to test.

1. Open `ios/Runner.xcworkspace` in Xcode. **File → New → Target → Broadcast Upload Extension**.
   Name it `BroadcastExtension`, language Swift, untick *Include UI Extension*. Set its bundle ID
   to `com.musadrivingtheory.musaTheory.BroadcastExtension` and its deployment target to iOS 14+
   (the Runner's too).
2. Delete the `SampleHandler.swift` Xcode generated. Drag the files in this folder into the new
   target (tick *only* the `BroadcastExtension` target for each). Replace the target's
   `Info.plist` with the one here, or copy its `NSExtension` block.
3. Select **Runner** and **BroadcastExtension** → *Signing & Capabilities* → **+ Capability** →
   **App Groups** → add `group.com.musadrivingtheory.musaTheory` to **both** (the same name as
   `appGroupIdentifier` in `SampleHandler.swift`). If you change the bundle ID, change both.
4. In `ios/Runner/Info.plist` add:
   ```xml
   <key>RTCAppGroupIdentifier</key>
   <string>group.com.musadrivingtheory.musaTheory</string>
   ```
5. In the Apple Developer portal, register the extension's App ID and the App Group, then let
   Xcode create the provisioning profiles for both targets.
6. Build to a real iPhone or iPad (screen capture does not work in the simulator).

The Dart side already asks for it: `ScreenShareCaptureOptions(useiOSBroadcastExtension: true)` in
`lib/features/dev/livekit_spike/livekit_spike_screen.dart`. On iOS the person then picks the
extension in the system broadcast sheet and taps *Start Broadcast*.
