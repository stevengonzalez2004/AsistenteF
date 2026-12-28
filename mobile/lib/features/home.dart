import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import '../api.dart';
import '../services/session.dart';
import '../services/updater.dart';
import '../shared/fields.dart';
import 'mfa.dart';
part 'navigation.dart';
part 'dashboard.dart';
part 'operations.dart';
part 'spaces.dart';
part 'more.dart';

typedef Rows = List<RecordData>;
Rows rows(dynamic data) => (data as List).cast<RecordData>();
String money(dynamic amount, dynamic currency) =>
    '$currency ${double.parse(amount.toString()).toStringAsFixed(2)}';
String today() => DateTime.now().toIso8601String().substring(0, 10);
const currencies = {
  'USD': 'USD',
  'EUR': 'EUR',
  'COP': 'COP',
  'MXN': 'MXN',
  'PEN': 'PEN',
  'ARS': 'ARS',
  'CLP': 'CLP',
};

class Home extends StatefulWidget {
  final Session session;
  final VoidCallback exit;
  final ValueChanged<bool> theme;
  final bool large, contrast;
  final AppUpdater? updater;
  final void Function(String, bool) onDisplay;
  const Home(
    this.session,
    this.exit,
    this.theme, {
    super.key,
    required this.large,
    required this.contrast,
    this.updater,
    required this.onDisplay,
  });
  @override
  State<Home> createState() => _HomeState();
}

class _HomeState extends State<Home> with WidgetsBindingObserver {
  Session get s => widget.session;
  Api get api => s.api;
  RecordData profile = {},
      panel = {},
      alerts = {},
      group = {},
      auditLog = {},
      globalMetrics = {};
  Rows movements = [], categories = [], invitations = [], chat = [];
  String get role => (profile['rol'] ?? '').toString().toUpperCase();
  bool get isAuditor => role == 'AUDITOR';
  bool get canViewAudit =>
      const ['AUDITOR', 'ADMIN', 'ADMINISTRADOR'].contains(role);
  Rows get wallets => rows(panel['carteras'] ?? []);
  Rows get goals => rows(panel['metas'] ?? []);
  Rows get personal => wallets
      .where((w) => !goals.any((g) => g['cuenta_id'] == w['id']))
      .toList();
  String page = 'Inicio',
      message = '',
      search = '',
      month = today().substring(0, 7);
  String? availableUpdateTag;
  late final AppUpdater _updater = widget.updater ?? AppUpdater();
  bool busy = false, hidden = false, pending = false, failed = false;
  int? groupId;
  Timer? timer;
  final scroll = ScrollController();
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    refresh();
    unawaited(checkUpdateSilently());
    timer = Timer.periodic(const Duration(minutes: 1), (_) {
      if (!busy &&
          WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) {
        refresh();
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    timer?.cancel();
    scroll.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !busy) refresh();
  }

  Future<dynamic> get(String path) async => (await api.call(path))['data'];
  Future<void> load() async {
    final user = await api.call('usuarios/me/perfil');
    if (user['id'] is! int) throw const FormatException();
    s.pendingKey = 'pending_${user["id"]}';
    pending = await s.check();
    // Un fallo de consulta auxiliar no debe bloquear el acceso al saldo.
    final missing = <String>[];
    Future<dynamic> optional(
      String path,
      String label,
      dynamic fallback,
    ) async {
      try {
        final data = await get(path);
        if (fallback is List) return rows(data).toList();
        if (data is! RecordData || data['items'] is! List) {
          throw const FormatException();
        }
        return data;
      } catch (_) {
        if (api.token == null) rethrow;
        missing.add(label);
        return fallback;
      }
    }

    Future<RecordData> optionalMap(String path, String label) async {
      try {
        final data = await get(path);
        if (data is! RecordData) {
          throw const FormatException();
        }
        return data;
      } catch (_) {
        if (api.token == null) rethrow;
        missing.add(label);
        return {};
      }
    }

    final userRole = (user['rol'] ?? '').toString().toUpperCase();
    final userCanAudit = const [
      'AUDITOR',
      'ADMIN',
      'ADMINISTRADOR',
    ].contains(userRole);
    final result = await Future.wait<dynamic>([
      get('finanzas/panel?mes=$month'),
      get('finanzas/historial'),
      get('finanzas/categorias'),
      optional('finanzas/avisos', 'avisos', {'items': []}),
      optional('finanzas/invitaciones', 'invitaciones', []),
      optional('ia/historial', 'asistente', []),
      if (userCanAudit)
        optionalMap('reportes/auditoria?page=1&limit=25', 'auditoría'),
      if (userCanAudit)
        optionalMap('reportes/web/dashboard-admin', 'indicadores globales'),
    ]);
    final next = result.first;
    if (next is! RecordData ||
        [
          'carteras',
          'metas',
          'presupuestos',
          'tendencia',
          'grupos',
          'deudas',
        ].any((key) => next[key] is! List)) {
      throw const FormatException();
    }
    final history = rows(result[1]).toList();
    final options = rows(result[2]).toList();
    profile = user;
    s.setProfile(user);
    panel = next;
    movements = history;
    categories = options;
    alerts = result[3];
    invitations = rows(result[4]);
    chat = rows(result[5]);
    auditLog = userCanAudit ? (result[6] as RecordData) : {};
    globalMetrics = userCanAudit ? (result[7] as RecordData) : {};
    if (userRole == 'AUDITOR' && page == 'Registrar') {
      page = 'Auditoría';
    }
    if (missing.isNotEmpty) {
      failed = true;
      message =
          '$message No se pudo actualizar ${missing.join(', ')}. Reintenta.'
              .trim();
    }
    if (groupId != null) {
      group = {};
      if (rows(panel['grupos']).any((g) => g['id'] == groupId)) {
        group = await get('finanzas/grupos/$groupId');
      } else {
        groupId = null;
        page = 'Espacios';
        message = 'Ya no tienes acceso a este espacio.';
      }
    }
  }

  Future<void> run(Future<void> Function() fn) async {
    if (busy) return;
    setState(() {
      busy = true;
      message = '';
      failed = false;
    });
    try {
      await fn();
    } catch (e) {
      failed = true;
      message = e is String || e is Rejected
          ? e.toString()
          : 'No fue posible validar la respuesta. Actualiza la información.';
      if (s.pendingKey.isNotEmpty) {
        pending = await s.pending() != null;
      }
    } finally {
      if (api.token == null) {
        await s.clear();
        if (mounted) widget.exit();
      }
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> refresh() => run(load);
  Future<void> checkUpdateSilently() async {
    final result = await _updater.checkLatest();
    if (mounted && result.hasUpdate && result.latestTag != null) {
      setState(() => availableUpdateTag = result.latestTag);
    }
  }
  Future<void> checkForUpdatesManually() async {
    if (busy) return;
    setState(() {
      busy = true;
      failed = false;
      message = '';
    });
    try {
      final result = await _updater.checkLatest();
      if (!mounted) return;
      if (result.hasUpdate && result.latestTag != null) {
        availableUpdateTag = result.latestTag;
        await _updater.openDownload(result.downloadUrl);
        message = 'Abriendo descarga de ${result.latestTag}.';
      } else {
        availableUpdateTag = null;
        message = 'Ya tienes la última versión instalada (v$kInstalledVersion).';
      }
    } catch (_) {
      failed = true;
      message = 'No se pudo abrir el enlace de actualización.';
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }
  Future<void> openUpdateDownload() async {
    try {
      await _updater.openDownload();
    } catch (_) {
      if (mounted) {
        setState(() {
          failed = true;
          message = 'No se pudo abrir el enlace de descarga.';
        });
      }
    }
  }
  void toggleAmounts() => setState(() => hidden = !hidden);
  void setMfaEnabled(bool enabled) => setState(() {
    profile = {...profile, 'mfa_enabled': enabled};
    s.setProfile(profile);
  });
  void filter(String value) => setState(() => search = value);
  void go(String name) {
    setState(() {
      page = name;
      search = '';
      message = '';
      if (name != 'Detalle') groupId = null;
    });
    if (scroll.hasClients) scroll.jumpTo(0);
  }

  Future<void> submit(
    String path,
    RecordData b, {
    String method = 'POST',
    String? detail,
  }) async {
    if (isAuditor) {
      setState(() {
        failed = true;
        message = 'Modo AUDITOR: cuenta de solo lectura.';
      });
      return;
    }
    if (busy || pending) return;
    if (!await confirm(
      context,
      'Revisar operación',
      detail ?? '¿Confirmas los cambios en $page?',
    )) {
      return;
    }
    await run(() async {
      await s.write(path, b, method: method);
      message = 'Operación confirmada.';
      await load();
    });
  }

  Future<void> entry(
    String title,
    List<Field> fields,
    String path, {
    String method = 'POST',
    RecordData? defaults,
    void Function(RecordData)? prepare,
  }) async {
    if (isAuditor) {
      setState(() {
        failed = true;
        message = 'Modo AUDITOR: cuenta de solo lectura.';
      });
      return;
    }
    if (pending || busy) return;
    final input = await formSheet(context, title, fields);
    if (input == null || !mounted) return;
    final summary = fields
        .where((f) => input.containsKey(f.key) && !f.secret)
        .map((f) => '${f.label} · ${f.choices?[input[f.key]] ?? input[f.key]}')
        .join('\n');
    prepare?.call(input);
    await submit(
      path,
      {...?defaults, ...input},
      method: method,
      detail: '$title\n$summary',
    );
  }

  Future<void> history(String path, String title) => run(() async {
    final items = rows(await get('finanzas/$path'));
    if (!mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (_) => ListView(
        padding: const EdgeInsets.all(18),
        children: [
          heading(title),
          if (items.isEmpty) empty(),
          for (final h in items)
            tile(
              h['cuenta'] ?? title,
              '${h['fecha'] ?? ''}',
              value: money(h['monto'], h['moneda'] ?? panel['moneda']),
            ),
        ],
      ),
    );
  });
  Widget heading(String title) => Padding(
    padding: const EdgeInsets.only(top: 10, bottom: 6),
    child: Text(
      title,
      style: Theme.of(
        context,
      ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
    ),
  );
  Widget empty([String text = 'Aún no hay registros.']) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 10),
    child: Text(text),
  );
  Widget box(Widget child) => Container(
    margin: const EdgeInsets.only(bottom: 8),
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: Theme.of(context).colorScheme.surface,
      border: Border.all(color: Theme.of(context).colorScheme.outlineVariant),
      borderRadius: BorderRadius.circular(14),
    ),
    child: child,
  );
  Widget tile(
    String title,
    String sub, {
    String? value,
    List<Widget> actions = const [],
    double? progress,
    IconData? icon,
    VoidCallback? tap,
  }) => InkWell(
    onTap: tap,
    borderRadius: BorderRadius.circular(14),
    child: box(
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              if (icon != null) ...[
                Icon(icon, color: Theme.of(context).colorScheme.primary),
                const SizedBox(width: 12),
              ],
              Expanded(
                child: Text(
                  title,
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
              ),
              if (value != null)
                Flexible(
                  child: Text(
                    hidden ? '••••' : value,
                    textAlign: TextAlign.end,
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                ),
              if (tap != null) const Icon(Icons.chevron_right),
            ],
          ),
          if (sub.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(sub, style: Theme.of(context).textTheme.bodySmall),
            ),
          if (progress != null)
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: LinearProgressIndicator(
                value: progress.clamp(0, 1),
                borderRadius: BorderRadius.circular(6),
                minHeight: 7,
              ),
            ),
          if (actions.isNotEmpty) Wrap(children: actions),
        ],
      ),
    ),
  );
  Widget action(String title, VoidCallback fn) =>
      TextButton(onPressed: fn, child: Text(title));
  Widget add(String title, VoidCallback fn) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: FilledButton.icon(
      onPressed: fn,
      icon: const Icon(Icons.add),
      label: Text(title),
    ),
  );
  List<Widget> auditView() {
    final kpis = globalMetrics['kpis'] is RecordData
        ? globalMetrics['kpis'] as RecordData
        : const <String, dynamic>{};
    String kpiValue(String key) {
      final entry = kpis[key];
      if (entry is RecordData && entry['valor'] != null) {
        return entry['valor'].toString();
      }
      return '—';
    }

    final servidor = globalMetrics['servidor'] is RecordData
        ? (globalMetrics['servidor'] as RecordData)['estado']?.toString() ?? '—'
        : '—';
    final baseDatos = globalMetrics['baseDatos'] is RecordData
        ? (globalMetrics['baseDatos'] as RecordData)['estado']?.toString() ??
              '—'
        : '—';
    final resumen = auditLog['resumen'] is RecordData
        ? auditLog['resumen'] as RecordData
        : const <String, dynamic>{};
    final usuariosPorRol = resumen['usuariosPorRol'] is RecordData
        ? resumen['usuariosPorRol'] as RecordData
        : const <String, dynamic>{};
    final accionesFrecuentes = resumen['accionesFrecuentes'] is List
        ? (resumen['accionesFrecuentes'] as List).whereType<RecordData>()
        : const <RecordData>[];
    final eventos = auditLog['eventos'] is List
        ? (auditLog['eventos'] as List).whereType<RecordData>().toList()
        : const <RecordData>[];

    return [
      box(
        Row(
          children: [
            Icon(
              Icons.visibility_outlined,
              color: Theme.of(context).colorScheme.primary,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    isAuditor
                        ? 'Modo AUDITOR · Solo lectura'
                        : 'Panel de auditoría',
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  Text(
                    isAuditor
                        ? 'Supervisión global sin permisos de modificación.'
                        : 'Resumen de eventos e indicadores de plataforma.',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
      heading('Indicadores globales'),
      tile(
        'Usuarios activos',
        'Registrados: ${kpiValue('usuariosRegistrados')}',
        value: kpiValue('usuariosActivos'),
        icon: Icons.people_outline,
      ),
      tile(
        'Movimientos totales',
        'Actividad consolidada en plataforma',
        value: kpiValue('cantidadMovimientos'),
        icon: Icons.swap_vert,
      ),
      tile(
        'Estado del sistema',
        'Servidor: $servidor · Base de datos: $baseDatos',
        icon: Icons.dns_outlined,
      ),
      heading('Resumen de bitácora'),
      tile(
        'Total de eventos',
        'Últimas 24 h: ${resumen['eventosUltimas24h'] ?? '—'}',
        value: (resumen['totalEventos'] ?? '—').toString(),
        icon: Icons.fact_check_outlined,
      ),
      tile(
        'Usuarios por rol',
        'USUARIO: ${usuariosPorRol['USUARIO'] ?? 0} · ADMINISTRADOR: ${usuariosPorRol['ADMINISTRADOR'] ?? 0} · AUDITOR: ${usuariosPorRol['AUDITOR'] ?? 0}',
        icon: Icons.badge_outlined,
      ),
      if (accionesFrecuentes.isNotEmpty)
        tile(
          'Acciones frecuentes',
          accionesFrecuentes
              .map((a) => '${a['accion'] ?? '—'} (${a['cantidad'] ?? 0})')
              .join(' · '),
          icon: Icons.analytics_outlined,
        ),
      heading('Eventos de bitácora'),
      if (eventos.isEmpty) empty('Sin eventos de auditoría para mostrar.'),
      for (final e in eventos)
        tile(
          '${e['accion'] ?? 'EVENTO'} · ${e['entidad'] ?? '—'}',
          [
            if ((e['usuario_correo'] ?? e['usuario_nombre']) != null)
              '${e['usuario_correo'] ?? e['usuario_nombre']}${e['usuario_rol'] != null ? ' (${e['usuario_rol']})' : ''}',
            if (e['creado_en'] != null) e['creado_en'].toString(),
            if (e['detalle'] != null && e['detalle'].toString().isNotEmpty)
              e['detalle'].toString(),
          ].join(' · '),
          icon: Icons.history,
        ),
    ];
  }

  List<Widget> content() => switch (page) {
    'Inicio' => dashboard(),
    'Movimientos' => journal(),
    'Registrar' => isAuditor ? auditView() : register(),
    'Auditoría' => canViewAudit ? auditView() : dashboard(),
    'Carteras' => accounts(),
    'Más' => more(),
    'Presupuestos' => budgets(),
    'Metas' => savings(),
    'Deudas' => debts(),
    'Recordatorios' => recurring(),
    'Reportes' => reports(),
    'Espacios' => spaces(),
    'Detalle' => space(),
    'Notificaciones' => notices(),
    'Asistente' => assistant(),
    'Perfil' => personalInfo(),
    'Seguridad MFA' => isAuditor ? settings() : mfaSection(),
    _ => settings(),
  };
  @override
  Widget build(BuildContext context) {
    final hasNotices = rows(
      alerts['items'] ?? [],
    ).any((a) => a['leido'] == false);
    return PopScope(
      canPop: page == 'Inicio',
      onPopInvokedWithResult: (pop, _) {
        if (!pop) go(page == 'Detalle' ? 'Espacios' : 'Inicio');
      },
      child: Scaffold(
        body: SafeArea(
          child: Column(
            children: [
              navigation(hasNotices),
              if (!_sections.containsKey(page) && page != 'Auditoría')
                Row(
                  children: [
                    BackButton(
                      onPressed: () => go(
                        page == 'Detalle'
                            ? 'Espacios'
                            : page == 'Más'
                            ? 'Inicio'
                            : 'Más',
                      ),
                    ),
                    Expanded(
                      child: Text(
                        page,
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                    ),
                  ],
                ),
              if (busy) const LinearProgressIndicator(),
              if (availableUpdateTag != null)
                Container(
                  key: const ValueKey('update-banner'),
                  margin: const EdgeInsets.fromLTRB(12, 6, 12, 0),
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                    color: Theme.of(context).colorScheme.secondaryContainer,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: _blue.withValues(alpha: 0.45)),
                  ),
                  child: Row(
                    children: [
                      const Icon(
                        Icons.system_update_alt_rounded,
                        size: 18,
                        color: _blue,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'Nueva versión $availableUpdateTag disponible',
                          style: const TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      TextButton(
                        onPressed: openUpdateDownload,
                        style: TextButton.styleFrom(
                          foregroundColor: _blue,
                          minimumSize: const Size(48, 34),
                          padding: const EdgeInsets.symmetric(horizontal: 10),
                        ),
                        child: const Text('Actualizar'),
                      ),
                    ],
                  ),
                ),
              if (message.isNotEmpty)
                ListTile(
                  title: Text(message),
                  trailing: failed
                      ? IconButton(
                          onPressed: refresh,
                          icon: const Icon(Icons.refresh),
                        )
                      : IconButton(
                          onPressed: () => setState(() => message = ''),
                          icon: const Icon(Icons.close),
                        ),
                ),
              if (pending && !isAuditor)
                ListTile(
                  title: const Text('Operación sin confirmar'),
                  subtitle: const Text(
                    'Se verificará la referencia antes de reenviar.',
                  ),
                  trailing: action(
                    'Verificar',
                    () => run(() async {
                      if (await s.check() &&
                          context.mounted &&
                          await confirm(
                            context,
                            'Sin registro confirmado',
                            '¿Reintentar la misma operación?',
                          )) {
                        await s.write('', {}, retry: true);
                      }
                      await load();
                    }),
                  ),
                ),
              Expanded(
                child: RefreshIndicator(
                  onRefresh: refresh,
                  child: AbsorbPointer(
                    absorbing: busy,
                    child: ListView(
                      controller: scroll,
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.fromLTRB(12, 6, 12, 20),
                      children: panel.isEmpty
                          ? [
                              if (!busy) action('Reintentar', refresh),
                              action('Cerrar sesión', logout),
                            ]
                          : content(),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
