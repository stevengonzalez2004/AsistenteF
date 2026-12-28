import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:finanzas/api.dart';
import 'package:finanzas/main.dart';
import 'package:finanzas/services/google_auth.dart' as google_auth;
import 'package:finanzas/services/session.dart';
import 'package:finanzas/services/updater.dart';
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
  testWidgets('Navegación compacta y preferencias a 360 px', (t) async {
    t.view.physicalSize = const Size(360, 740);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final vault = Memory();
    await vault.set('session', 'local-test');
    await t.pumpWidget(Finanzas(api: Fake(), vault: vault));
    await t.pumpAndSettle();
    for (final label in ['Ampliar texto', 'Alto contraste', 'Modo oscuro']) {
      await t.tap(find.byTooltip(label));
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
    }
    expect(await vault.get('contrast'), 'true');
    expect(await vault.get('large'), 'true');
    expect(await vault.get('theme'), 'light');
    await t.drag(find.text('Carteras'), const Offset(-230, 0));
    await t.pumpAndSettle();
    final assistant = find.byKey(const ValueKey('nav-Asistente'));
    await t.ensureVisible(assistant);
    await t.pumpAndSettle();
    await t.tap(assistant);
    await t.pumpAndSettle();
    expect(find.text('Nueva pregunta'), findsOneWidget);
    await t.tap(find.byTooltip('Más'));
    await t.pumpAndSettle();
    expect(find.text('Planificación'), findsOneWidget);
  });

  test('isNewerReleaseVersion compara etiquetas de GitHub Releases correctamente', () {
    expect(isNewerReleaseVersion('v2.1.3', '2.1.4'), isFalse);
    expect(isNewerReleaseVersion('v2.1.4', '2.1.4'), isFalse);
    expect(isNewerReleaseVersion('2.1.4', '2.1.4'), isFalse);
    expect(isNewerReleaseVersion('v2.1.5', '2.1.4'), isTrue);
    expect(isNewerReleaseVersion('2.2.0', '2.1.4'), isTrue);
    expect(isNewerReleaseVersion('v3.0', '2.1.4'), isTrue);
    expect(isNewerReleaseVersion('v2.1.0-BL2', '2.1.4'), isFalse);
    expect(isNewerReleaseVersion('invalid-tag', '2.1.4'), isFalse);
  });

  testWidgets('Auto-actualizador muestra aviso discreto y abre descarga APK externa', (t) async {
    final launchedUrls = <String>[];
    final updater = AppUpdater(
      currentVersion: '2.1.4',
      releaseFetcher: () async => 'v2.1.5',
      externalLauncher: (url) async => launchedUrls.add(url),
    );
    final vault = Memory();
    await vault.set('session', 'local-test');
    await t.pumpWidget(Finanzas(api: Fake(), vault: vault, updater: updater));
    await t.pumpAndSettle();

    expect(find.byKey(const ValueKey('update-banner')), findsOneWidget);
    expect(find.text('Nueva versión v2.1.5 disponible'), findsOneWidget);

    await t.tap(find.text('Actualizar'));
    await t.pumpAndSettle();
    expect(launchedUrls, [kLatestApkUrl]);

    await t.tap(find.byKey(const ValueKey('nav-Más')));
    await t.pumpAndSettle();
    await t.scrollUntilVisible(
      find.text('Buscar actualizaciones'),
      200,
      scrollable: find
          .descendant(
            of: find.byType(ListView),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await t.tap(find.text('Buscar actualizaciones'));
    await t.pumpAndSettle();
    expect(launchedUrls.length, 2);
    expect(launchedUrls.last, kLatestApkUrl);
  });

  testWidgets('Google Sign-In se oculta si enabled=false y soporta MFA cuando enabled=true', (t) async {
    // Caso 1: deshabilitado -> botón oculto
    await t.pumpWidget(Finanzas(api: _GoogleFake(enabled: false), vault: Memory()));
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('google-signin-btn')), findsNothing);

    // Caso 2: habilitado con MFA -> pasa serverClientId, envía idToken y abre paso MFA
    String? seenClientId;
    final googleApi = _GoogleFake(
      enabled: true,
      clientId: 'render-web-client.apps.googleusercontent.com',
      requireMfa: true,
    );
    final vault = Memory();
    await t.pumpWidget(
      Finanzas(
        key: UniqueKey(),
        api: googleApi,
        vault: vault,
        googleSignIn: (serverClientId) async {
          seenClientId = serverClientId;
          return 'fake-google-id-token';
        },
      ),
    );
    await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('google-signin-btn')), findsOneWidget);

    await t.tap(find.byKey(const ValueKey('google-signin-btn')));
    await t.pumpAndSettle();
    expect(seenClientId, 'render-web-client.apps.googleusercontent.com');
    expect(googleApi.receivedIdToken, 'fake-google-id-token');
    expect(find.text('Verificación en dos pasos'), findsOneWidget);

    await t.enterText(find.byType(TextField), '123456');
    await t.tap(find.text('Verificar'));
    await t.pumpAndSettle();
    expect(find.text('USD 20.00'), findsOneWidget);
    expect(await vault.get('session'), 'google-mfa-verified-token');
  });

  test('Google auth limpia sesión previa antes de signIn y Session.clear invoca signOut seguro', () async {
    final calls = <String>[];
    String? seenServerClientId;
    final token = await google_auth.authenticateWithGoogle(
      'web-client-force-picker.apps.googleusercontent.com',
      gatewayFactory: ([serverClientId]) {
        seenServerClientId = serverClientId;
        return _FakeGoogleGateway(calls, throwOnSignOut: true, token: 'picker-token');
      },
    );
    expect(seenServerClientId, 'web-client-force-picker.apps.googleusercontent.com');
    expect(calls, ['signOut', 'signIn']);
    expect(token, 'picker-token');

    final signOutCalls = <String>[];
    await google_auth.signOut(
      gatewayFactory: ([serverClientId]) =>
          _FakeGoogleGateway(signOutCalls, throwOnSignOut: true),
    );
    expect(signOutCalls, ['signOut']);

    var sessionGoogleSignOutCount = 0;
    final vault = Memory();
    await vault.set('session', 'active-token');
    final session = Session(
      Fake(),
      vault,
      googleSignOut: () async {
        sessionGoogleSignOutCount++;
        throw Exception('No active Google session');
      },
    );
    await session.clear();
    expect(sessionGoogleSignOutCount, 1);
    expect(await vault.get('session'), isNull);
    expect(kInstalledVersion, '2.1.5');
  });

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
    await t.tap(find.byKey(const ValueKey('nav-Carteras')));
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

  test(
    'Refresh transparente ante 401 conserva Idempotency-Key y limpia sesión si refresh falla',
    () => HttpOverrides.runWithHttpOverrides(() async {
      final server = await HttpServer.bind('127.0.0.1', 0);
      addTearDown(() => server.close(force: true));

      final idempotencyKeys = <String?>[];
      final authHeaders = <String?>[];
      var refreshCalls = 0;
      var moveCalls = 0;
      var refreshShouldFail = false;

      server.listen((req) async {
        final body = await utf8.decoder.bind(req).join();
        final path = req.uri.path;
        req.response.headers.contentType = ContentType.json;

        if (path == '/api/auth/refresh') {
          refreshCalls++;
          final decoded = jsonDecode(body) as Map<String, dynamic>;
          if (refreshShouldFail || decoded['refreshToken'] != 'rt-valid') {
            req.response.statusCode = 401;
            req.response.write(jsonEncode({'success': false}));
          } else {
            req.response.statusCode = 200;
            req.response.write(jsonEncode({'token': 'access-refreshed'}));
          }
          await req.response.close();
          return;
        }

        if (path == '/api/movimientos') {
          moveCalls++;
          authHeaders.add(req.headers.value(HttpHeaders.authorizationHeader));
          idempotencyKeys.add(req.headers.value('Idempotency-Key'));
          if (req.headers.value(HttpHeaders.authorizationHeader) !=
              'Bearer access-refreshed') {
            req.response.statusCode = 401;
            req.response.write(jsonEncode({'success': false}));
          } else {
            req.response.statusCode = 201;
            req.response.write(
              jsonEncode({
                'success': true,
                'data': {'id': 99},
              }),
            );
          }
          await req.response.close();
          return;
        }

        req.response.statusCode = 404;
        req.response.write(jsonEncode({'success': false}));
        await req.response.close();
      });

      final vault = Memory();
      final api = Api(baseUrl: 'http://127.0.0.1:${server.port}/api');
      final session = Session(api, vault);
      api.token = 'access-expired';
      api.refreshToken = 'rt-valid';
      await vault.set('session', api.token);
      await vault.set('refresh_session', api.refreshToken);

      final res = await api.request(
        'movimientos',
        {'monto': 45},
        'POST',
        key: 'idem-abc-123',
      );
      expect(res['success'], true);
      expect(refreshCalls, 1);
      expect(moveCalls, 2);
      expect(authHeaders, ['Bearer access-expired', 'Bearer access-refreshed']);
      expect(idempotencyKeys, ['idem-abc-123', 'idem-abc-123']);
      expect(api.token, 'access-refreshed');
      expect(await vault.get('session'), 'access-refreshed');
      expect(await vault.get('refresh_session'), 'rt-valid');

      // Si refresh falla con 401/403, limpia tokens y lanza mensaje controlado.
      refreshShouldFail = true;
      api.token = 'access-old';
      await expectLater(
        session.api.request('movimientos', {'monto': 10}, 'POST', key: 'k-2'),
        throwsA('Sesión vencida. Vuelve a ingresar.'),
      );
      expect(api.token, isNull);
      expect(api.refreshToken, isNull);
      expect(await vault.get('session'), isNull);
      expect(await vault.get('refresh_session'), isNull);
    }, _RealHttpOverrides()),
  );

  testWidgets(
    'Modo AUDITOR oculta escritura y muestra vista Auditoría con indicadores y bitácora',
    (t) async {
      final api = _AuditorFake();
      final vault = Memory();
      await vault.set('session', 'auditor-token');
      await t.pumpWidget(Finanzas(api: api, vault: vault));
      await t.pumpAndSettle();

      // En Inicio: banner de solo lectura y sin acciones rápidas de escritura.
      expect(find.text('Modo AUDITOR · Solo lectura'), findsOneWidget);
      expect(find.text('Ingreso'), findsNothing);
      expect(find.text('Gasto'), findsNothing);
      expect(find.text('Transferir'), findsNothing);
      expect(find.text('Registrar'), findsNothing);

      // En Carteras: sin botón Nueva cartera ni acciones Editar/Cerrar.
      await t.tap(find.byKey(const ValueKey('nav-Carteras')));
      await t.pumpAndSettle();
      expect(find.text('Caja'), findsOneWidget);
      expect(find.text('Nueva cartera'), findsNothing);
      expect(find.text('Editar'), findsNothing);
      expect(find.text('Cerrar'), findsNothing);

      // En Auditoría: indicadores globales y eventos de bitácora.
      await t.tap(find.byKey(const ValueKey('nav-Auditoría')));
      await t.pumpAndSettle();
      expect(find.text('Indicadores globales'), findsOneWidget);
      expect(find.text('Usuarios activos'), findsOneWidget);
      expect(find.text('12'), findsOneWidget);
      expect(find.text('Movimientos totales'), findsOneWidget);
      expect(find.text('345'), findsOneWidget);
      expect(find.textContaining('Servidor: OK'), findsOneWidget);
      await t.scrollUntilVisible(
        find.text('LOGIN · USUARIO'),
        200,
        scrollable: find
            .descendant(
              of: find.byType(ListView),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      expect(find.text('LOGIN · USUARIO'), findsOneWidget);
      expect(find.textContaining('admin@example.test'), findsOneWidget);

      // En Más: aparece la opción Auditoría.
      await t.tap(find.byKey(const ValueKey('nav-Más')));
      await t.pumpAndSettle();
      expect(find.text('Auditoría'), findsWidgets);
    },
  );

  testWidgets(
    'MFA login recibe mfa_required, tolera código inválido y completa verify-login',
    (t) async {
      final api = _MfaFake();
      final vault = Memory();
      await t.pumpWidget(Finanzas(api: api, vault: vault));
      await t.pumpAndSettle();

      await t.enterText(find.byType(TextField).first, 'mfa@example.test');
      await t.enterText(find.byType(TextField).last, 'ClaveSegura1!');
      await t.tap(find.text('Ingresar'));
      await t.pumpAndSettle();

      // No se debe haber persistido sesión tras mfa_required: true.
      expect(api.token, isNull);
      expect(await vault.get('session'), isNull);
      expect(find.text('Verificación en dos pasos'), findsOneWidget);
      expect(find.textContaining('mfa@example.test'), findsOneWidget);

      // Código inválido mantiene el paso MFA sin perder estado.
      await t.enterText(find.byType(TextField).first, '000000');
      await t.tap(find.text('Verificar'));
      await t.pumpAndSettle();
      expect(find.text('Código MFA inválido.'), findsOneWidget);
      expect(find.text('Verificación en dos pasos'), findsOneWidget);
      expect(api.token, isNull);

      // Código válido completa verify-login y entra a Inicio.
      await t.enterText(find.byType(TextField).first, '123456');
      await t.tap(find.text('Verificar'));
      await t.pumpAndSettle();
      expect(api.token, 'jwt-mfa-ok');
      expect(await vault.get('session'), 'jwt-mfa-ok');
      expect(await vault.get('refresh_session'), 'rt-mfa-ok');
      expect(find.text('USD 20.00'), findsOneWidget);
    },
  );

  testWidgets(
    'MFA setup muestra secreto, códigos de respaldo y no cierra sesión ante 401',
    (t) async {
      final api = _MfaFake();
      final vault = Memory();
      await vault.set('session', 'jwt-active');
      await vault.set('refresh_session', 'rt-active');
      await t.pumpWidget(Finanzas(api: api, vault: vault));
      await t.pumpAndSettle();

      await t.tap(find.byKey(const ValueKey('nav-Más')));
      await t.pumpAndSettle();
      await t.scrollUntilVisible(
        find.text('Seguridad MFA'),
        200,
        scrollable: find
            .descendant(
              of: find.byType(ListView),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await t.tap(find.text('Seguridad MFA'));
      await t.pumpAndSettle();

      expect(find.text('Verificación en dos pasos (MFA)'), findsOneWidget);
      expect(find.text('Desactivada'), findsWidgets);

      await t.tap(find.text('Activar verificación en dos pasos'));
      await t.pumpAndSettle();
      expect(find.text('JBSWY3DPEHPK3PXP'), findsOneWidget);
      expect(
        find.textContaining('otpauth://totp/AsistenteFinanciero:'),
        findsOneWidget,
      );

      // Código inválido simulado como Rejected (401 de auth/mfa/verify-setup).
      await t.enterText(find.byType(TextField).first, '999999');
      await t.scrollUntilVisible(
        find.text('Verificar y activar'),
        150,
        scrollable: find
            .descendant(
              of: find.byType(ListView),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await t.ensureVisible(find.text('Verificar y activar'));
      await t.pumpAndSettle();
      await t.tap(find.text('Verificar y activar'));
      await t.pumpAndSettle();
      expect(find.text('Código TOTP incorrecto.'), findsOneWidget);
      expect(api.token, 'jwt-active');
      expect(await vault.get('session'), 'jwt-active');
      expect(find.text('JBSWY3DPEHPK3PXP'), findsOneWidget);

      // Código válido activa MFA y muestra los 8 códigos de respaldo.
      await t.enterText(find.byType(TextField).first, '654321');
      await t.ensureVisible(find.text('Verificar y activar'));
      await t.pumpAndSettle();
      await t.tap(find.text('Verificar y activar'));
      await t.pumpAndSettle();
      expect(find.text('Activada'), findsWidgets);
      expect(find.text('Códigos de respaldo'), findsOneWidget);
      for (final code in _MfaFake.recoveryCodes) {
        expect(find.text(code), findsOneWidget);
      }
      expect(api.mfaEnabled, isTrue);
    },
  );

  test(
    'HTTP 401 en auth/mfa/verify-setup lanza Rejected sin limpiar tokens ni refrescar',
    () => HttpOverrides.runWithHttpOverrides(() async {
      final server = await HttpServer.bind('127.0.0.1', 0);
      addTearDown(() => server.close(force: true));

      var refreshCalls = 0;
      server.listen((req) async {
        await utf8.decoder.bind(req).join();
        req.response.headers.contentType = ContentType.json;
        if (req.uri.path == '/api/auth/refresh') {
          refreshCalls++;
          req.response.statusCode = 200;
          req.response.write(jsonEncode({'token': 'should-not-happen'}));
        } else if (req.uri.path == '/api/auth/mfa/verify-setup') {
          req.response.statusCode = 401;
          req.response.write(
            jsonEncode({'success': false, 'message': 'Código TOTP inválido.'}),
          );
        } else {
          req.response.statusCode = 404;
          req.response.write(jsonEncode({'success': false}));
        }
        await req.response.close();
      });

      final vault = Memory();
      final api = Api(baseUrl: 'http://127.0.0.1:${server.port}/api');
      final session = Session(api, vault);
      api.token = 'jwt-keep-alive';
      api.refreshToken = 'rt-keep-alive';
      await vault.set('session', api.token);
      await vault.set('refresh_session', api.refreshToken);

      await expectLater(
        session.verifySetupMfa('000000'),
        throwsA(
          isA<Rejected>().having(
            (e) => e.message,
            'message',
            'Código TOTP inválido.',
          ),
        ),
      );
      expect(refreshCalls, 0);
      expect(api.token, 'jwt-keep-alive');
      expect(api.refreshToken, 'rt-keep-alive');
      expect(await vault.get('session'), 'jwt-keep-alive');
      expect(await vault.get('refresh_session'), 'rt-keep-alive');
    }, _RealHttpOverrides()),
  );
}

class _MfaFake extends Fake {
  static const recoveryCodes = [
    'AAAA-1111',
    'BBBB-2222',
    'CCCC-3333',
    'DDDD-4444',
    'EEEE-5555',
    'FFFF-6666',
    'GGGG-7777',
    'HHHH-8888',
  ];

  bool mfaEnabled = false;

  @override
  Future<RecordData> call(String path, [RecordData? body]) async {
    if (path == 'auth/login') {
      return {
        'mfa_required': true,
        'mfa_token': 'temp-mfa-jwt',
        'message': 'Ingresa tu código de verificación en dos pasos.',
        'usuario': {
          'id': 4,
          'correo': body?['correo'] ?? 'mfa@example.test',
          'rol': 'USUARIO',
        },
      };
    }
    if (path == 'auth/mfa/verify-login') {
      if (body?['code'] != '123456') {
        throw Rejected('Código MFA inválido.');
      }
      mfaEnabled = true;
      return {
        'token': 'jwt-mfa-ok',
        'refreshToken': 'rt-mfa-ok',
        'usuario': {
          'id': 4,
          'nombre': 'Prueba',
          'correo': 'mfa@example.test',
          'rol': 'USUARIO',
          'mfa_enabled': true,
        },
      };
    }
    if (path == 'auth/mfa/setup') {
      return {
        'success': true,
        'secret_base32': 'JBSWY3DPEHPK3PXP',
        'otpauth_uri':
            'otpauth://totp/AsistenteFinanciero:prueba@example.test?secret=JBSWY3DPEHPK3PXP&issuer=AsistenteFinanciero',
        'issuer': 'AsistenteFinanciero',
      };
    }
    if (path == 'auth/mfa/verify-setup') {
      if (body?['code'] != '654321') {
        throw Rejected('Código TOTP incorrecto.');
      }
      mfaEnabled = true;
      return {
        'success': true,
        'mfa_enabled': true,
        'recovery_codes': recoveryCodes,
      };
    }
    if (path == 'auth/mfa/disable') {
      if (body?['code'] != '654321') {
        throw Rejected('Código inválido.');
      }
      mfaEnabled = false;
      return {'success': true, 'mfa_enabled': false, 'message': 'Desactivada'};
    }
    if (path == 'usuarios/me/perfil') {
      return {
        'id': 4,
        'nombre': 'Prueba',
        'correo': 'prueba@example.test',
        'rol': 'USUARIO',
        'moneda': 'USD',
        'mfa_enabled': mfaEnabled,
      };
    }
    return super.call(path, body);
  }
}

class _GoogleFake extends Fake {
  final bool enabled;
  final String? clientId;
  final bool requireMfa;
  String? receivedIdToken;

  _GoogleFake({
    this.enabled = false,
    this.clientId = 'web-client-123.apps.googleusercontent.com',
    this.requireMfa = false,
  });

  @override
  Future<RecordData> call(String path, [RecordData? body]) async {
    if (path == 'auth/google/config') {
      return {'enabled': enabled, 'clientId': enabled ? clientId : null};
    }
    if (path == 'auth/google') {
      receivedIdToken = body?['idToken'] as String?;
      if (requireMfa) {
        return {
          'mfa_required': true,
          'mfa_token': 'google-mfa-temp',
          'message': 'Se requiere código MFA para completar acceso con Google.',
          'usuario': {
            'id': 4,
            'correo': 'google@example.test',
            'rol': 'USUARIO',
          },
        };
      }
      return {
        'token': 'google-session-token',
        'refreshToken': 'google-refresh-token',
        'usuario': {
          'id': 4,
          'nombre': 'Usuario Google',
          'correo': 'google@example.test',
          'rol': 'USUARIO',
          'moneda': 'USD',
        },
      };
    }
    if (path == 'auth/mfa/verify-login') {
      return {
        'token': 'google-mfa-verified-token',
        'refreshToken': 'google-mfa-refresh-token',
        'usuario': {
          'id': 4,
          'nombre': 'Usuario Google',
          'correo': 'google@example.test',
          'rol': 'USUARIO',
          'moneda': 'USD',
          'mfa_enabled': true,
        },
      };
    }
    return super.call(path, body);
  }
}

class _RealHttpOverrides extends HttpOverrides {}

class _FakeGoogleGateway implements google_auth.GoogleSignInGateway {
  final List<String> calls;
  final bool throwOnSignOut;
  final String? token;

  _FakeGoogleGateway(this.calls, {this.throwOnSignOut = false, this.token});

  @override
  Future<void> signOut() async {
    calls.add('signOut');
    if (throwOnSignOut) throw StateError('sin sesión');
  }

  @override
  Future<String?> signInAndGetIdToken() async {
    calls.add('signIn');
    return token;
  }
}

class _AuditorFake extends Fake {
  @override
  Future<RecordData> call(String path, [RecordData? body]) async {
    if (path == 'usuarios/me/perfil') {
      return {
        'id': 9,
        'nombre': 'Auditora',
        'correo': 'auditora@example.test',
        'rol': 'AUDITOR',
        'moneda': 'USD',
      };
    }
    if (path.startsWith('reportes/auditoria')) {
      return {
        'success': true,
        'data': {
          'resumen': {
            'totalEventos': 42,
            'eventosUltimas24h': 7,
            'usuariosPorRol': {'USUARIO': 10, 'ADMINISTRADOR': 1, 'AUDITOR': 1},
            'accionesFrecuentes': [
              {'accion': 'LOGIN', 'cantidad': 15},
            ],
          },
          'eventos': [
            {
              'id': 1,
              'usuario_id': 2,
              'usuario_nombre': 'Admin',
              'usuario_correo': 'admin@example.test',
              'usuario_rol': 'ADMINISTRADOR',
              'accion': 'LOGIN',
              'entidad': 'USUARIO',
              'entidad_id': '2',
              'detalle': 'Inicio exitoso',
              'creado_en': '2026-12-26T20:00:00Z',
            },
          ],
          'meta': {'total': 42, 'page': 1, 'limit': 25},
        },
      };
    }
    if (path == 'reportes/web/dashboard-admin') {
      return {
        'success': true,
        'data': {
          'kpis': {
            'usuariosActivos': {'valor': 12},
            'usuariosRegistrados': {'valor': 15},
            'cantidadMovimientos': {'valor': 345},
          },
          'servidor': {'estado': 'OK'},
          'baseDatos': {'estado': 'CONECTADA'},
        },
      };
    }
    return super.call(path, body);
  }
}
