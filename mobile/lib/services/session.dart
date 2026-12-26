import 'dart:convert';
import 'dart:math';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../api.dart';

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

class Session {
  final Api api;
  final Vault vault;
  Session(this.api, this.vault) {
    api.onTokensUpdated = (token, refreshToken) async {
      await vault.set('session', token);
      await vault.set('refresh_session', refreshToken);
    };
  }
  String pendingKey = '';
  bool sending = false;
  Future<void> restore() async {
    api.token = await vault.get('session');
    api.refreshToken = await vault.get('refresh_session');
  }

  Future<void> clear() async {
    api.token = null;
    api.refreshToken = null;
    await vault.set('session', null);
    await vault.set('refresh_session', null);
  }

  Future<void> login(RecordData input) async {
    final result = await api.call('auth/login', input);
    if (result['token'] is! String || result['token'].isEmpty) {
      throw 'Respuesta de sesión inválida.';
    }
    api.token = result['token'];
    final rt = result['refreshToken'];
    api.refreshToken = (rt is String && rt.isNotEmpty) ? rt : null;
    await vault.set('session', api.token);
    await vault.set('refresh_session', api.refreshToken);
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
