import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:finanzas/main.dart' as app;

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets(
    'RF-01 a RF-06 · Android y Angular',
    (t) async {
      Future<String> sync(String n) async {
        final client = HttpClient();
        try {
          final req = await client.getUrl(
            Uri.parse('http://127.0.0.1:39765/$n'),
          );
          final res = await req.close().timeout(const Duration(minutes: 3));
          expect(res.statusCode, 200);
          return await res.transform(utf8.decoder).join();
        } finally {
          client.close(force: true);
        }
      }

      Future<void> settle() async {
        await t.pumpAndSettle(
          const Duration(milliseconds: 100),
          EnginePhase.sendSemanticsUpdate,
          const Duration(seconds: 50),
        );
      }

      Future<void> touch(Finder f) async {
        await t.ensureVisible(f);
        await settle();
        await t.tap(f);
        await settle();
      }

      Future<void> tap(String label) => touch(find.text(label).last);
      Future<void> field(int index, String value) async {
        final form = find.byType(TextFormField);
        final f = form.evaluate().isEmpty
            ? find.byType(TextField).at(index)
            : find.descendant(
                of: form.at(index),
                matching: find.byType(TextField),
              );
        await t.ensureVisible(f);
        await t.enterText(f, value);
        await t.pump();
      }

      Future<void> select(int i, String value) async {
        await touch(find.byType(DropdownButtonFormField<String>).at(i));
        await tap(value);
      }

      Future<void> save() async {
        await tap('Continuar');
        await tap('Confirmar');
        expect(find.text('Operación confirmada.'), findsOneWidget);
      }

      Future<void> refresh() => touch(find.byTooltip('Actualizar'));
      Future<void> tab(int i) =>
          touch(find.byType(NavigationDestination).at(i));
      Future<void> more(String section) async {
        await tab(4);
        if (find.text(section).evaluate().isEmpty) {
          await t.drag(find.byType(ListView), const Offset(0, -380));
          await settle();
        }
        await tap(section);
      }

      final pw = await sync('start');
      Future<void> login(String user) async {
        await field(0, '$user@example.test');
        await field(1, pw);
        await tap('Ingresar');
        expect(find.text('Mis finanzas'), findsOneWidget);
      }

      app.main();
      await settle();
      await login('iris');
      await sync('2');
      await refresh();
      await tab(3);
      expect(find.text('Banco'), findsOneWidget);
      await sync('4');
      await tab(2);
      await tap('Ingreso');
      await field(0, '60');
      await select(0, 'Banco · USD');
      await field(1, 'Ingreso prueba');
      await save();
      await sync('5');
      await refresh();
      await tab(1);
      expect(find.text('Gasto prueba'), findsWidgets);
      await sync('8');
      await tab(2);
      await tap('Transferencia');
      await select(0, 'Banco · USD');
      await select(1, 'Efectivo · USD');
      await field(0, '25');
      await save();
      await sync('9');
      await refresh();
      await more('Presupuestos');
      expect(find.textContaining('de 80'), findsWidgets);
      await sync('12');
      await more('Metas');
      await tap('Nueva meta');
      await field(0, 'Viaje');
      await field(1, '100');
      await save();
      await sync('13');
      await refresh();
      expect(find.textContaining('USD 20'), findsWidgets);
      await sync('15');
      for (final name in [
        'Deudas',
        'Recordatorios',
        'Reportes',
        'Notificaciones',
        'Configuración',
        'Asistente',
      ]) {
        await more(name);
        expect(find.text(name), findsWidgets);
        if (name == 'Asistente') {
          await tap('¿Cuánto gasté?');
          await tap('Consultar');
          expect(find.text('¿Cuánto gasté?'), findsAtLeastNWidgets(2));
        }
      }
      await more('Perfil');
      await tap('Cerrar sesión');
      await tap('Confirmar');
      await tap('Crear cuenta');
      await field(0, 'Ben Demo');
      await field(1, 'ben@example.test');
      await field(2, pw);
      await tap('Continuar');
      await login('ben');
      await sync('18');
      await refresh();
      await more('Espacios');
      await tap('Aceptar');
      await tap('Confirmar');
      expect(find.text('Hogar'), findsWidgets);
      await sync('accept');
      await refresh();
      await tap('Hogar');
      await tap('INGRESO');
      await select(0, 'Común');
      await field(0, '30');
      await field(1, 'Fondo común');
      await save();
      expect(find.text('USD 30.00'), findsWidgets);
      await sync('19');
      await refresh();
      expect(find.text('Ya no tienes acceso a este espacio.'), findsOneWidget);
      expect(find.text('Hogar'), findsNothing);
      await sync('20');
    },
    timeout: const Timeout(Duration(minutes: 12)),
  );
}
