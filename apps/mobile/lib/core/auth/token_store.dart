import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../storage/secure_storage.dart';
import 'auth_models.dart';

/// Tokens in the platform keystore (iOS Keychain / Android Keystore), never
/// in shared preferences or logs (ADR-006, AUTHENTICATION §7).
class TokenStore {
  TokenStore(this._secure);

  final SecureStore _secure;

  static const _accessExpiresAt = 'auth.access_token_expires_at';

  /// The last number used to sign in, to pre-fill the phone screen.
  static const _lastPhone = 'auth.last_phone';

  Future<AuthTokens?> read() async {
    final access = await _secure.read(SecureKeys.accessToken);
    final refresh = await _secure.read(SecureKeys.refreshToken);
    final expires = await _secure.read(_accessExpiresAt);
    if (access == null || refresh == null) return null;
    return AuthTokens(
      accessToken: access,
      refreshToken: refresh,
      accessTokenExpiresAt:
          DateTime.tryParse(expires ?? '') ??
          DateTime.fromMillisecondsSinceEpoch(0),
    );
  }

  Future<void> save(AuthTokens tokens) async {
    await _secure.write(SecureKeys.accessToken, tokens.accessToken);
    await _secure.write(SecureKeys.refreshToken, tokens.refreshToken);
    await _secure.write(
      _accessExpiresAt,
      tokens.accessTokenExpiresAt.toUtc().toIso8601String(),
    );
  }

  Future<void> clear() async {
    await _secure.delete(SecureKeys.accessToken);
    await _secure.delete(SecureKeys.refreshToken);
    await _secure.delete(_accessExpiresAt);
  }

  Future<String?> readLastPhone() => _secure.read(_lastPhone);

  Future<void> forgetLastPhone() => _secure.delete(_lastPhone);

  Future<void> saveLastPhone(String phoneE164) =>
      _secure.write(_lastPhone, phoneE164);
}

final tokenStoreProvider = Provider<TokenStore>(
  (ref) => TokenStore(ref.watch(secureStoreProvider)),
);
