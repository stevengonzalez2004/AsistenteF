import 'package:flutter_test/flutter_test.dart';
import 'package:finanzas/api.dart';
import 'package:finanzas/main.dart';
import 'package:finanzas/services/session.dart';
import 'package:flutter/material.dart';

class Memory implements Vault {
  final store = <String, String?>{};
  @override
  Future<String?> get(String name) async => store[name];
  @override
  Future<void> set(String name, String? value) async {
    store[name] = value;
  }
}

class Fake extends Api {
  bool confirmed = false, invalid = false;
  int writes = 0;
  bool offlineChat = false;
  @override
  Future<RecordData> request(
    String path,
    RecordData? body,
    String method, {
    String? key,
  }) async {
    writes++;
    confirmed = true;
    throw 'Sin conexión';
  }

  @override
  Future<RecordData> call(String path, [RecordData? body]) async {
    if (offlineChat && path == 'ia/historial') throw 'Sin conexión';
    if (path == 'auth/login') return {'token': 'local-test'};
    if (path == 'usuarios/me/perfil') {
      return {'id': 4, 'nombre': 'Prueba', 'moneda': 'USD'};
    }
    if (path.contains('operaciones')) {
      return {
        'data': invalid ? 'malformada' : {'confirmada': confirmed},
      };
    }
    if (path.contains('panel')) {
      return {
        'data': {
          'moneda': 'USD',
          'saldo_total': '20',
          'saldo_total_completo': true,
          'ingresos': '20',
          'gastos': '0',
          'metas': [],
          'deudas': [],
          'grupos': [],
          'carteras': [
            {'id': 1, 'nombre': 'Caja', 'saldo_actual': 20, 'moneda': 'USD'},
          ],
          'presupuestos': [],
          'tendencia': [],
        },
      };
    }
    if (path.endsWith('avisos')) {
      return {
        'data': {'items': [], 'alertas': true},
      };
    }
    return {'data': []};
  }
}

void main() {
  testWidgets(
    'RF-01 registro y recuperación esperan la entrada sin indicar carga',
    (t) async {
      await t.pumpWidget(Finanzas(api: Fake(), vault: Memory()));
      await t.pumpAndSettle();
      for (final label in ['Crear cuenta', 'Olvidé mi contraseña']) {
        await t.tap(find.text(label));
        await t.pumpAndSettle(
          const Duration(milliseconds: 100),
          EnginePhase.sendSemanticsUpdate,
          const Duration(seconds: 3),
        );
        expect(find.byType(LinearProgressIndicator), findsNothing);
        await t.tap(find.text('Continuar'));
        await t.pumpAndSettle();
        expect(find.text('Completa este campo'), findsWidgets);
        Navigator.of(t.element(find.text('Continuar'))).pop();
        await t.pumpAndSettle();
      }
    },
  );
  testWidgets('RF-09 RNF-12 saldo disponible sin asistente y recuperación', (
    t,
  ) async {
    final api = Fake()..offlineChat = true;
    final vault = Memory();
    await vault.set('session', 'local-test');
    await t.pumpWidget(Finanzas(api: api, vault: vault));
    await t.pumpAndSettle();
    expect(find.text('USD 20.00'), findsOneWidget);
    expect(find.textContaining('actualizar asistente'), findsOneWidget);
    api.offlineChat = false;
    await t.tap(find.byTooltip('Actualizar'));
    await t.pumpAndSettle();
    expect(find.textContaining('actualizar asistente'), findsNothing);
    expect(find.text('USD 20.00'), findsOneWidget);
  });
  testWidgets('RF-01 RF-08 inicio, validación, navegación y monto inválido', (
    t,
  ) async {
    t.view.physicalSize = const Size(360, 740);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(Finanzas(api: Fake(), vault: Memory()));
    await t.pumpAndSettle();
    await t.tap(find.text('Ingresar'));
    await t.pumpAndSettle();
    expect(find.textContaining('Completa'), findsOneWidget);
    await t.enterText(find.byType(TextField).first, 'demo@example.test');
    await t.enterText(find.byType(TextField).last, 'test');
    await t.tap(find.text('Ingresar'));
    await t.pumpAndSettle();
    expect(find.text('USD 20.00'), findsOneWidget);
    await t.tap(find.byIcon(Icons.account_balance_wallet_outlined));
    await t.pumpAndSettle();
    expect(find.text('Caja'), findsOneWidget);
    await t.tap(find.text('Nueva cartera'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextFormField).at(1), '-5');
    await t.tap(find.text('Continuar'));
    await t.pumpAndSettle();
    expect(find.textContaining('positivo'), findsOneWidget);
  });
  test(
    'RNF-12 pérdida de respuesta, reinicio y consulta sin doble cargo',
    () async {
      final vault = Memory(), api = Fake();
      final s = Session(api, vault)..pendingKey = 'pending_4';
      await expectLater(
        s.write('movimientos', {'monto': 20}),
        throwsA(isA<String>()),
      );
      final restarted = Session(api, vault)..pendingKey = 'pending_4';
      api.invalid = true;
      await expectLater(restarted.check(), throwsA(isA<String>()));
      expect(await restarted.pending(), isNotNull);
      api.invalid = false;
      await restarted.write('', {}, retry: true);
      expect(api.writes, 1);
      expect(await restarted.pending(), isNull);
    },
  );
}
