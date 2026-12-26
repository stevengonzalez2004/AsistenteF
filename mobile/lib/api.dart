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
  static const base = String.fromEnvironment(
    'API_URL',
    defaultValue: 'http://127.0.0.1:3001/api',
  );
  Future<RecordData> call(String path, [RecordData? body]) =>
      request(path, body, body == null ? 'GET' : 'POST');
  Future<RecordData> request(
    String path,
    RecordData? body,
    String method, {
    String? key,
  }) async {
    final uri = Uri.parse('$base/$path');
    if (uri.scheme != 'https' &&
        !(!const bool.fromEnvironment('dart.vm.product') &&
            uri.host == '127.0.0.1' &&
            uri.scheme == 'http')) {
      throw 'Se requiere una conexión HTTPS.';
    }
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 6);
    Future<RecordData> send() async {
      final req = await client.openUrl(method, uri);
      req.followRedirects = false;
      if (key != null) req.headers.set('Idempotency-Key', key);
      if (token != null) req.headers.set('Authorization', 'Bearer $token');
      if (body != null) {
        req.headers.contentType = ContentType.json;
        req.write(jsonEncode(body));
      }
      final res = await req.close();
      if (res.statusCode == 401) {
        token = null;
        throw path == 'auth/login'
            ? 'Revisa tu correo y contraseña.'
            : 'Sesión vencida. Vuelve a ingresar.';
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

    try {
      return await send().timeout(const Duration(seconds: 28));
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
  }
}
