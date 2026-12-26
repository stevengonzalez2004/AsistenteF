import 'dart:io';
import 'dart:convert';
import 'package:finanzas/api.dart';

Future<void> main() async {
  final api = Api();
  final pass = Platform.environment['TEST_PASS']!;
  Future<dynamic> f(String path, [RecordData? b]) async =>
      (await api.call('finanzas/$path', b))['data'];
  void check(bool ok) {
    if (!ok) throw StateError('No coincide el estado');
  }

  await for (final step
      in stdin.transform(utf8.decoder).transform(const LineSplitter())) {
    final n = step.trim();
    if (n == '2') {
      api.token = (await api.call('auth/login', {
        'correo': 'iris@example.test',
        'password': pass,
      }))['token'];
    }
    if (n == '4') {
      final w = await f('carteras');
      check(w.last['nombre'] == 'Banco');
    }
    if (n == '5') {
      await api.request(
        'movimientos',
        {
          'tipo': 'INGRESO',
          'monto': 60,
          'cuenta_origen': 'Banco',
          'categoria': 'Otros',
          'descripcion': 'Ingreso prueba',
        },
        'POST',
        key: 'ingreso_prueba',
      );
    }
    if (n == '8') {
      check(
        (await f(
          'historial',
        )).any((m) => m['tipo'] == 'GASTO' && double.parse(m['monto']) == 10),
      );
    }
    if (n == '9') {
      final w = await f('carteras');
      await f('transferencias', {
        'origen_id': w.last['id'],
        'destino_id': w.first['id'],
        'monto': 25,
        'idempotencia': 'prueba_transfer',
      });
    }
    if (n == '12') {
      check((await f('presupuestos')).isNotEmpty);
    }
    if (n == '13') {
      await f('metas', {'nombre': 'Viaje', 'objetivo': 100});
    }
    if (n == '15') {
      check(double.parse((await f('metas')).first['ahorrado']) == 20);
    }
    if (n == '18') {
      final login = {'correo': 'ben@example.test', 'password': pass};
      await api.call('auth/registro', {...login, 'nombre': 'Ben Demo'});
      stdout.writeln('INVITE');
      continue;
    }
    if (n == 'accept') {
      api.token = (await api.call('auth/login', {
        'correo': 'ben@example.test',
        'password': pass,
      }))['token'];
      final i = (await f('invitaciones')).first;
      await api.request('finanzas/invitaciones/${i['id']}', {
        'estado': 'ACEPTADA',
      }, 'PATCH');
    }
    if (n == '19') {
      final g = await f('grupos/1');
      await f('grupos/1/operaciones', {
        'tipo': 'INGRESO',
        'cartera_id': g['recursos'].first['id'],
        'monto': 30,
        'idempotencia': 'prueba_espacio',
      });
    }
    if (n == '20') {
      try {
        await f('grupos/1');
        throw StateError('Acceso persistente');
      } on Rejected {
        check((await f('grupos')).isEmpty);
      }
    }
    stdout.writeln('OK $n');
    if (n == '20') break;
  }
}
