import 'package:finanzas/api.dart';
import 'dart:io';
import 'dart:math';

void check(bool valid) {
  if (!valid) {
    throw StateError('Resultado inesperado');
  }
}

Future<void> main() async {
  final api = Api();
  final credentials = {
    'correo': 'movil@example.test',
    'password': 'Ficticia!${Random.secure().nextInt(100000000)}Z',
  };
  await api.call('auth/registro', {...credentials, 'nombre': 'Prueba Móvil'});
  api.token = (await api.call('auth/login', credentials))['token'];
  Future<dynamic> finance(String path, [RecordData? body]) async =>
      (await api.call('finanzas/$path', body))['data'];
  final a = await finance('carteras', {
    'nombre': 'Origen prueba',
    'saldo_inicial': '100',
  });
  final b = await finance('carteras', {
    'nombre': 'Destino prueba',
    'saldo_inicial': '5',
  });
  final g = await finance('metas', {
    'nombre': 'Viaje prueba',
    'objetivo': '50',
  });
  await finance('transferencias', {
    'origen_id': a['id'],
    'destino_id': b['id'],
    'monto': '12.50',
    'idempotencia': 'transferencia_test',
  });
  await finance('metas/${g['id']}/aportes', {
    'cuenta_id': a['id'],
    'monto': '10',
    'idempotencia': 'aporte_test',
  });
  final wallets = await finance('carteras');
  double balance(dynamic id) => double.parse(
    wallets.firstWhere((w) => w['id'] == id)['saldo_actual'].toString(),
  );
  check(balance(a['id']) == 77.5 && balance(b['id']) == 17.5);
  check(
    double.parse((await finance('metas')).first['ahorrado'].toString()) == 10,
  );
  await api.call('auth/logout', {});
  try {
    await finance('carteras');
    throw StateError('Sesión aún activa');
  } on String {
    check(api.token == null);
  }
  stdout.writeln(
    'RF-01 RF-04 RF-06 OK: 77.50, 17.50, meta 10.00 y sesión revocada',
  );
}
