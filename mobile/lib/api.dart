import 'dart:convert';
import 'dart:io';

typedef RecordData = Map<String, dynamic>;

class Rejected implements Exception {
  final String message;
  Rejected(this.message);
  @override
  String toString() => message;
}

class Api {
  String? token;
  String? refreshToken;
  Future<void> Function(String? token, String? refreshToken)? onTokensUpdated;
  Future<bool>? _refreshing;
  final String? baseUrl;

  Api({this.baseUrl});

  static const _apiBaseUrl = String.fromEnvironment('API_BASE_URL');
  static const _apiUrl = String.fromEnvironment('API_URL');
  static const _isProduct = bool.fromEnvironment('dart.vm.product');
  static const _localHosts = {'127.0.0.1', 'localhost', '10.0.2.2'};

  static final String base = _normalizeBase(
    _apiBaseUrl.trim().isNotEmpty
        ? _apiBaseUrl
        : _apiUrl.trim().isNotEmpty
        ? _apiUrl
        : (_isProduct
              ? 'https://asistentef.onrender.com/api'
              : 'http://127.0.0.1:3001/api'),
  );

  String get _effectiveBase =>
      baseUrl == null ? base : _normalizeBase(baseUrl!);

  static String _normalizeBase(String raw) {
    var value = raw.trim();
    while (value.endsWith('/')) {
      value = value.substring(0, value.length - 1);
    }
    return value;
  }

  static void _validateUri(Uri uri) {
    if (uri.scheme != 'https' &&
        !(!_isProduct &&
            _localHosts.contains(uri.host) &&
            uri.scheme == 'http')) {
      throw 'Se requiere una conexión HTTPS.';
    }
  }

  Future<void> _clearTokens() async {
    token = null;
    refreshToken = null;
    await onTokensUpdated?.call(null, null);
  }

  Future<bool> _refreshAccessToken() {
    final pending = _refreshing;
    if (pending != null) return pending;
    final current = _doRefresh();
    _refreshing = current.whenComplete(() {
      if (identical(_refreshing, current)) {
        _refreshing = null;
      }
    });
    return _refreshing!;
  }

  Future<bool> _doRefresh() async {
    final currentRefresh = refreshToken;
    if (currentRefresh == null || currentRefresh.isEmpty) {
      await _clearTokens();
      throw 'Sesión vencida. Vuelve a ingresar.';
    }
    final uri = Uri.parse('$_effectiveBase/auth/refresh');
    _validateUri(uri);
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 6);
    try {
      Future<bool> sendRefresh() async {
        final req = await client.openUrl('POST', uri);
        req.followRedirects = false;
        req.headers.contentType = ContentType.json;
        req.write(jsonEncode({'refreshToken': currentRefresh}));
        final res = await req.close();
        if (res.statusCode == 401 || res.statusCode == 403) {
          await _clearTokens();
          throw 'Sesión vencida. Vuelve a ingresar.';
        }
        final data = jsonDecode(await res.transform(utf8.decoder).join());
        if (data is! RecordData) throw const FormatException();
        if (res.statusCode == 200) {
          final nextToken = data['token'];
          if (nextToken is! String || nextToken.isEmpty) {
            throw const FormatException();
          }
          token = nextToken;
          await onTokensUpdated?.call(token, refreshToken);
          return true;
        }
        throw 'Servicio no disponible.';
      }

      return await sendRefresh().timeout(const Duration(seconds: 28));
    } on String {
      rethrow;
    } on FormatException {
      throw 'Respuesta inválida. Actualiza antes de repetir.';
    } catch (_) {
      throw 'Sin conexión. Comprueba el saldo antes de repetir.';
    } finally {
      client.close(force: true);
    }
  }

  Future<RecordData> call(String path, [RecordData? body]) =>
      request(path, body, body == null ? 'GET' : 'POST');

  Future<RecordData> request(
    String path,
    RecordData? body,
    String method, {
    String? key,
  }) => _request(path, body, method, key: key, canRefresh: true);

  Future<RecordData> _request(
    String path,
    RecordData? body,
    String method, {
    String? key,
    required bool canRefresh,
  }) async {
    final uri = Uri.parse('$_effectiveBase/$path');
    _validateUri(uri);
    final usedToken = token;
    final isMfaRoute = path == 'auth/mfa' || path.startsWith('auth/mfa/');
    final isAuthRoute = path.startsWith('auth/');
    var shouldRetry = false;
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 6);
    Future<RecordData> send() async {
      final req = await client.openUrl(method, uri);
      req.followRedirects = false;
      if (key != null) req.headers.set('Idempotency-Key', key);
      if (usedToken != null) {
        req.headers.set('Authorization', 'Bearer $usedToken');
      }
      if (body != null) {
        req.headers.contentType = ContentType.json;
        req.write(jsonEncode(body));
      }
      final res = await req.close();
      if (res.statusCode == 401) {
        if (isMfaRoute) {
          var message = 'Código o verificación MFA inválidos.';
          try {
            final decoded = jsonDecode(
              await res.transform(utf8.decoder).join(),
            );
            if (decoded is RecordData &&
                decoded['message'] is String &&
                (decoded['message'] as String).isNotEmpty) {
              message = decoded['message'] as String;
            }
          } catch (_) {}
          throw Rejected(message);
        }
        if (isAuthRoute) {
          if (path == 'auth/login') {
            token = null;
            throw 'Revisa tu correo y contraseña.';
          }
          await _clearTokens();
          throw 'Sesión vencida. Vuelve a ingresar.';
        }
        if (canRefresh &&
            token != null &&
            token != usedToken &&
            usedToken != null) {
          shouldRetry = true;
          return const {};
        }
        if (canRefresh && refreshToken != null && refreshToken!.isNotEmpty) {
          shouldRetry = true;
          return const {};
        }
        await _clearTokens();
        throw 'Sesión vencida. Vuelve a ingresar.';
      }
      final data = jsonDecode(await res.transform(utf8.decoder).join());
      if (data is! RecordData) throw const FormatException();
      if (res.statusCode < 200 ||
          res.statusCode >= 300 ||
          data['success'] == false) {
        if (res.statusCode >= 400 && res.statusCode < 500) {
          throw Rejected(
            data['message'] is String
                ? data['message']
                : 'Solicitud rechazada.',
          );
        }
        throw 'Servicio no disponible.';
      }
      return data;
    }

    RecordData result;
    try {
      result = await send().timeout(const Duration(seconds: 28));
    } on Rejected {
      rethrow;
    } on String {
      rethrow;
    } on FormatException {
      throw 'Respuesta inválida. Actualiza antes de repetir.';
    } catch (_) {
      throw 'Sin conexión. Comprueba el saldo antes de repetir.';
    } finally {
      client.close(force: true);
    }

    if (shouldRetry) {
      if (token == null || token == usedToken) {
        await _refreshAccessToken();
      }
      return _request(path, body, method, key: key, canRefresh: false);
    }
    return result;
  }
}
