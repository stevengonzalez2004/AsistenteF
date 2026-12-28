import 'package:google_sign_in/google_sign_in.dart';

typedef GoogleIdTokenProvider = Future<String?> Function(String serverClientId);
typedef GoogleGatewayFactory = GoogleSignInGateway Function([String? serverClientId]);

abstract interface class GoogleSignInGateway {
  Future<void> signOut();
  Future<String?> signInAndGetIdToken();
}

class _PlatformGoogleSignInGateway implements GoogleSignInGateway {
  final GoogleSignIn _google;

  _PlatformGoogleSignInGateway({String? serverClientId})
    : _google = GoogleSignIn(
        scopes: const ['email'],
        serverClientId: serverClientId,
      );

  @override
  Future<void> signOut() => _google.signOut();

  @override
  Future<String?> signInAndGetIdToken() async {
    final account = await _google.signIn();
    if (account == null) return null;
    final auth = await account.authentication;
    final idToken = auth.idToken;
    if (idToken == null || idToken.isEmpty) {
      throw 'Google no devolvió un token válido. Intenta nuevamente.';
    }
    return idToken;
  }
}

GoogleSignInGateway _defaultGatewayFactory([String? serverClientId]) =>
    _PlatformGoogleSignInGateway(serverClientId: serverClientId);

/// Limpia de forma segura cualquier sesión Google cacheada en el dispositivo.
Future<void> signOut({GoogleGatewayFactory? gatewayFactory}) async {
  try {
    final google = (gatewayFactory ?? _defaultGatewayFactory)();
    await google.signOut();
  } catch (_) {
    // Ignorar errores si no existe sesión Google activa o el servicio no está disponible.
  }
}

/// Obtiene un ID Token de Google usando el Web Client ID devuelto por `/api/auth/google/config`.
/// Ejecuta `signOut()` previamente para forzar siempre el selector nativo de cuentas en Android.
Future<String?> authenticateWithGoogle(
  String serverClientId, {
  GoogleGatewayFactory? gatewayFactory,
}) async {
  final google = (gatewayFactory ?? _defaultGatewayFactory)(serverClientId);
  try {
    await google.signOut();
  } catch (_) {}
  return google.signInAndGetIdToken();
}

Future<String?> defaultGoogleIdTokenProvider(String serverClientId) =>
    authenticateWithGoogle(serverClientId);
