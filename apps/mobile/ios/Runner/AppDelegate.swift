import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    registerPhoneSettingsChannel(engineBridge.pluginRegistry)
  }

  /// `musa/phone_settings` (lib/core/push/phone_settings.dart): opens this
  /// app's notification settings (iOS 16+) or its Settings page.
  private func registerPhoneSettingsChannel(_ registry: FlutterPluginRegistry) {
    guard let registrar = registry.registrar(forPlugin: "MusaPhoneSettings") else { return }
    let channel = FlutterMethodChannel(
      name: "musa/phone_settings", binaryMessenger: registrar.messenger())
    channel.setMethodCallHandler { call, result in
      guard call.method == "openNotificationSettings" || call.method == "openAppSettings" else {
        result(FlutterMethodNotImplemented)
        return
      }
      let address: String
      if call.method == "openAppSettings" {
        // The app's own Settings page: camera and microphone switches.
        address = UIApplication.openSettingsURLString
      } else if #available(iOS 16.0, *) {
        address = UIApplication.openNotificationSettingsURLString
      } else {
        address = UIApplication.openSettingsURLString
      }
      guard let url = URL(string: address) else {
        result(false)
        return
      }
      UIApplication.shared.open(url, options: [:]) { opened in result(opened) }
    }
  }
}
