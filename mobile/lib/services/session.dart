import 'dart:convert';
import 'dart:math';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../api.dart';
import 'google_auth.dart' as google_auth;

abstract interface class Vault {
  Future<String?> get(String name);
  Future<void> set(String name, String? value);
}

class DeviceVault implements Vault {
  final storage = const FlutterSecureStorage();
  String scope(String key) => 'af_${Uri.encodeComponent(Api.base)}_$key';
  @override
  Future<String?> get(String name) => storage.read(key: scope(name));
  @override
  Future<void> set(String name, String? value) =>
      storage.write(key: scope(name), value: value);
}

class MfaRequired implements Exception {
  final String mfaToken;
  final String message;
  final String? correo;
  final RecordData? usuario;

  const MfaRequired({
    required this.mfaToken,
    required this.message,
    this.correo,
    this.usuario,
  });

  @override
  String toString() => message;
}

class Session {
  final Api api;
  final Vault vault;
  final Future<void> Function() _googleSignOut;
  RecordData? profile;
  Session(this.api, this.vault, {Future<void> Function()? googleSignOut})
    : _googleSignOut = googleSignOut ?? google_auth.signOut {
    api.onTokensUpdated = (token, refreshToken) async {
      await vault.set('session', token);
      await vault.set('refresh_session', refreshToken);
    };
  }
  String pendingKey = '';
  bool sending = false;
  bool get mfaEnabled => profile?['mfa_enabled'] == true;
  bool get isAuditor =>
      (profile?['rol'] ?? '').toString().toUpperCase() == 'AUDITOR';

  void setProfile(RecordData? value) {
    profile = value == null ? null : Map<String, dynamic>.from(value);
  }

  Future<void> restore() async {
    api.token = await vault.get('session');
    api.refreshToken = await vault.get('refresh_session');
  }

  Future<void> clear() async {
    api.token = null;
    api.refreshToken = null;
    profile = null;
    try {
      await _googleSignOut();
    } catch (_) {}
    await vault.set('session', null);
    await vault.set('refresh_session', null);
  }

  Future<void> _persistLogin(RecordData result) async {
    final token = result['token'];
    if (token is! String || token.isEmpty) {
      throw 'Respuesta de sesión inválida.';
    }
    api.token = token;
    final rt = result['refreshToken'];
    api.refreshToken = (rt is String && rt.isNotEmpty) ? rt : null;
    final usuario = result['usuario'];
    if (usuario is RecordData) {
      profile = Map<String, dynamic>.from(usuario);
    }
    await vault.set('session', api.token);
    await vault.set('refresh_session', api.refreshToken);
  }

  Future<void> _handleLoginResult(RecordData result, {String? fallbackCorreo}) async {
    if (result['mfa_required'] == true) {
      final mfaToken = result['mfa_token'];
      if (mfaToken is! String || mfaToken.isEmpty) {
        throw 'Respuesta de verificación MFA inválida.';
      }
      final usuario = result['usuario'] is RecordData
          ? Map<String, dynamic>.from(result['usuario'] as RecordData)
          : null;
      final correo = usuario?['correo'] is String
          ? usuario!['correo'] as String
          : fallbackCorreo;
      final message =
          result['message'] is String &&
              (result['message'] as String).isNotEmpty
          ? result['message'] as String
          : 'Ingresa el código de verificación en dos pasos.';
      throw MfaRequired(
        mfaToken: mfaToken,
        message: message,
        correo: correo,
        usuario: usuario,
      );
    }
    await _persistLogin(result);
  }

  Future<void> login(RecordData input) async {
    final result = await api.call('auth/login', input);
    await _handleLoginResult(
      result,
      fallbackCorreo: input['correo'] is String ? input['correo'] as String : null,
    );
  }

  Future<String?> fetchGoogleClientId() async {
    try {
      final config = await api.call('auth/google/config');
      if (config['enabled'] == true &&
          config['clientId'] is String &&
          (config['clientId'] as String).trim().isNotEmpty) {
        return (config['clientId'] as String).trim();
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  Future<void> loginWithGoogle(String idToken) async {
    final result = await api.call('auth/google', {'idToken': idToken});
    await _handleLoginResult(result);
  }

  Future<void> verifyMfa(String mfaToken, String code) async {
    final result = await api.call('auth/mfa/verify-login', {
      'mfa_token': mfaToken,
      'code': code.trim(),
    });
    await _persistLogin(result);
  }

  Future<RecordData> setupMfa() async {
    final result = await api.call('auth/mfa/setup', {});
    if (result['secret_base32'] is! String ||
        result['otpauth_uri'] is! String) {
      throw 'Respuesta de configuración MFA inválida.';
    }
    return result;
  }

  Future<List<String>> verifySetupMfa(String code) async {
    final result = await api.call('auth/mfa/verify-setup', {
      'code': code.trim(),
    });
    if (result['mfa_enabled'] != true) {
      throw 'No se pudo activar la verificación en dos pasos.';
    }
    profile = {...?profile, 'mfa_enabled': true};
    final rawCodes = result['recovery_codes'];
    if (rawCodes is List) {
      return rawCodes.map((e) => e.toString()).toList();
    }
    return const [];
  }

  Future<void> disableMfa(String password, String code) async {
    final result = await api.call('auth/mfa/disable', {
      'password': password,
      'code': code.trim(),
    });
    if (result['mfa_enabled'] == true) {
      throw 'No se pudo desactivar la verificación en dos pasos.';
    }
    profile = {...?profile, 'mfa_enabled': false};
  }

  Future<RecordData?> pending() async {
    final raw = await vault.get(pendingKey);
    return raw == null ? null : jsonDecode(raw) as RecordData;
  }

  Future<bool> check() async {
    final op = await pending();
    if (op == null) return false;
    final data = (await api.call('finanzas/operaciones/${op["key"]}'))['data'];
    if (data is! RecordData || data['confirmada'] is! bool) {
      throw 'No se pudo verificar la referencia.';
    }
    if (data['confirmada']) {
      await vault.set(pendingKey, null);
      return false;
    }
    return true;
  }

  Future<void> write(
    String path,
    RecordData body, {
    String method = 'POST',
    bool retry = false,
  }) async {
    if (sending) throw 'Operación en curso.';
    sending = true;
    try {
      if (pendingKey.isEmpty) throw 'Actualiza la sesión.';
      if (retry && !(await check())) return;
      final prev = await pending();
      if (prev != null && !retry) {
        throw 'Verifica la operación pendiente primero.';
      }
      final key =
          prev?['key'] ??
          base64Url.encode(
            List.generate(18, (_) => Random.secure().nextInt(256)),
          );
      final request =
          prev ??
          {
            'key': key,
            'path': path,
            'body': {...body, 'idempotencia': key},
            'method': method,
          };
      await vault.set(pendingKey, jsonEncode(request));
      try {
        final result = await api.request(
          request['path'],
          request['body'],
          request['method'],
          key: key,
        );
        if (result['success'] != true) {
          throw 'Confirma el estado de tu operación.';
        }
      } on Rejected {
        await vault.set(pendingKey, null);
        rethrow;
      }
      await vault.set(pendingKey, null);
    } finally {
      sending = false;
    }
  }
}
