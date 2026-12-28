part of 'home.dart';

extension _Other on _HomeState {
  Future<void> logout() async {
    if (!await confirm(
      context,
      'Cerrar sesión',
      'Esto también cerrará las demás sesiones de tu cuenta.',
    )) {
      return;
    }
    await run(() async {
      try {
        await api.call('auth/logout', {});
      } finally {
        await s.clear();
      }
    });
  }

  List<Widget> more() => [
    for (final section in {
      'Planificación': {
        'Presupuestos': Icons.pie_chart_outline,
        'Metas': Icons.savings_outlined,
        'Deudas': Icons.payments_outlined,
        'Recordatorios': Icons.event_repeat,
      },
      'Análisis y colaboración': {
        if (canViewAudit) 'Auditoría': Icons.fact_check_outlined,
        'Reportes': Icons.bar_chart,
        'Asistente': Icons.auto_awesome_outlined,
        'Espacios': Icons.groups_outlined,
        'Notificaciones': Icons.notifications_none,
      },
      'Cuenta': {
        'Perfil': Icons.person_outline,
        if (!isAuditor) 'Seguridad MFA': Icons.verified_user_outlined,
        'Configuración': Icons.settings_outlined,
      },
    }.entries) ...[
      heading(section.key),
      for (final item in section.value.entries)
        tile(item.key, '', icon: item.value, tap: () => go(item.key)),
    ],
    tile(
      'Buscar actualizaciones',
      'Versión instalada v$kInstalledVersion',
      icon: Icons.system_update_alt_rounded,
      tap: checkForUpdatesManually,
    ),
    action('Cerrar sesión', logout),
  ];
  List<Widget> notices() => [
    if (!isAuditor)
      action('Marcar todas como leídas', () => mark({'todos': true})),
    if (rows(alerts['items']).isEmpty) empty('Sin notificaciones.'),
    for (final a in rows(alerts['items']))
      tile(
        a['mensaje'],
        a['fecha'].substring(0, 10),
        icon: a['leido'] ? Icons.done_all : Icons.mark_email_unread_outlined,
        actions: isAuditor || a['leido']
            ? []
            : [
                action('Marcar como leída', () => mark({'id': a['id']})),
              ],
      ),
  ];
  void mark(RecordData b) {
    if (isAuditor) return;
    run(() async {
      await api.request('finanzas/avisos', b, 'PATCH');
      await load();
    });
  }
  List<Widget> personalInfo() => [
    tile(profile['nombre'], profile['correo'], icon: Icons.person_outline),
    if (!isAuditor)
      tile(
        'Verificación en dos pasos (MFA)',
        profile['mfa_enabled'] == true ? 'Activada' : 'Desactivada',
        icon: profile['mfa_enabled'] == true
            ? Icons.verified_user
            : Icons.security_outlined,
        tap: () => go('Seguridad MFA'),
      ),
    if (!isAuditor) action('Editar perfil', () => update(false)),
    if (!isAuditor) action('Cambiar contraseña', () => update(true)),
    tile(
      'Buscar actualizaciones',
      'Versión instalada v$kInstalledVersion',
      icon: Icons.system_update_alt_rounded,
      tap: checkForUpdatesManually,
    ),
    action('Cerrar sesión', logout),
  ];

  List<Widget> mfaSection() => [
    MfaSettingsView(
      session: s,
      enabled: profile['mfa_enabled'] == true,
      onChanged: setMfaEnabled,
    ),
  ];
  Future<void> update(bool password) async {
    if (isAuditor) return;
    final b = await formSheet(
      context,
      password ? 'Cambiar contraseña' : 'Editar perfil',
      password
          ? [
              const Field('passwordActual', 'Contraseña actual', secret: true),
              const Field('nuevaPassword', 'Nueva contraseña', secret: true),
            ]
          : [
              name(profile),
              Field(
                'fechaNacimiento',
                'Fecha de nacimiento',
                date: true,
                optional: true,
                initial: profile['fechaNacimiento'] ?? '',
              ),
            ],
    );
    if (b == null || !mounted) return;
    await run(() async {
      await api.request(
        password ? 'usuarios/me/password' : 'usuarios/me/perfil',
        b,
        'PUT',
      );
      if (password) {
        await s.clear();
      } else {
        await load();
      }
    });
  }

  List<Widget> settings() => [
    SwitchListTile(
      title: const Text('Modo oscuro'),
      value: Theme.of(context).brightness == Brightness.dark,
      onChanged: widget.theme,
    ),
    if (!isAuditor)
      SwitchListTile(
        title: const Text('Alertas financieras'),
        value: alerts['alertas'],
        onChanged: (v) => mark({'alertas': v}),
      ),
    if (!isAuditor)
      action(
        'Moneda · ${profile["moneda"]}',
        () => entry(
          'Moneda de presentación',
          [currency],
          'finanzas/preferencias',
          method: 'PATCH',
        ),
      ),
    if (!isAuditor)
      tile(
        'Verificación en dos pasos (MFA)',
        profile['mfa_enabled'] == true ? 'Activada' : 'Desactivada',
        icon: profile['mfa_enabled'] == true
            ? Icons.verified_user
            : Icons.security_outlined,
        tap: () => go('Seguridad MFA'),
      ),
    if (!isAuditor) action('Cambiar contraseña', () => update(true)),
    tile(
      'Buscar actualizaciones',
      'Versión instalada v$kInstalledVersion',
      icon: Icons.system_update_alt_rounded,
      tap: checkForUpdatesManually,
    ),
    action('Cerrar sesión', logout),
  ];
  Future<void> ask([String? suggestion]) async {
    if (isAuditor) return;
    final b = await formSheet(context, 'Consultar mis finanzas', [
      Field('pregunta', 'Pregunta', initial: suggestion ?? ''),
    ], submit: 'Consultar');
    if (b == null || !mounted) return;
    await run(() async {
      await api.call('ia/preguntar', b);
      chat = rows(await get('ia/historial'));
    });
  }

  List<Widget> assistant() => [
    heading('Asistente financiero'),
    Text(
      isAuditor
          ? 'Modo AUDITOR · Historial en solo lectura. No puedes enviar nuevas consultas.'
          : 'Cálculos locales. Si Groq está activo, recibe un resumen del tema consultado. No ejecuta pagos.',
    ),
    if (!isAuditor)
      Wrap(
        children: [
          for (final q in [
            '¿Cuánto gasté?',
            'Comparar meses',
            '¿Cómo van mis metas?',
            'Mis presupuestos',
          ])
            action(q, () => ask(q)),
        ],
      ),
    if (!isAuditor) add('Nueva pregunta', () => ask()),
    for (final c in chat.reversed) tile(c['pregunta'], c['respuesta']),
  ];
}
