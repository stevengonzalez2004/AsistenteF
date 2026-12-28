import 'package:google_sign_in/google_sign_in.dart';

typedef GoogleIdTokenProvider = Future<String?> Function(String serverClientId);

/// Obtiene un ID Token de Google usando el Web Client ID devuelto por `/api/auth/google/config`.
/// Retorna `null` si el usuario cancela el diálogo.
Future<String?> defaultGoogleIdTokenProvider(String serverClientId) async {
  final googleSignIn = GoogleSignIn(
    scopes: const ['email'],
    serverClientId: serverClientId,
  );
  final account = await googleSignIn.signIn();
  if (account == null) return null;
  final auth = await account.authentication;
  final idToken = auth.idToken;
  if (idToken == null || idToken.isEmpty) {
    throw 'Google no devolvió un token válido. Intenta nuevamente.';
  }
  return idToken;
}
