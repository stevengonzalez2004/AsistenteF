part of 'home.dart';

extension _Finance on _HomeState {
  Field get currency => Field(
    'moneda',
    'Moneda',
    initial: profile['moneda'],
    choices: currencies,
  );
  Field name([dynamic item]) =>
      Field('nombre', 'Nombre', initial: item?['nombre'] ?? '');
  Field amount([String key = 'monto', dynamic item]) => Field(
    key,
    {
          'objetivo': 'Objetivo',
          'limite': 'Límite',
          'saldo_inicial': 'Saldo inicial (opcional)',
        }[key] ??
        'Importe',
    optional: key == 'saldo_inicial',
    initial: item?[key]?.toString() ?? '',
    amount: true,
  );
  Field account([String key = 'cuenta_id', dynamic item]) => Field(
    key,
    key == 'destino_id' ? 'Destino' : 'Cartera',
    initial: item?[key]?.toString() ?? '',
    choices: {
      for (final w in personal)
        (key == 'cuenta_origen' ? w['nombre'].toString() : w['id'].toString()):
            "${w['nombre']} · ${w['moneda']}",
    },
  );
  Field category([bool general = false, dynamic item]) => Field(
    'categoria_id',
    'Categoría',
    choices: {
      if (general) 'all': 'General',
      for (final c in categories) c['id'].toString(): c['nombre'],
    },
    initial: item?['categoria_id']?.toString() ?? '',
  );
  void movement(String type, [RecordData? m]) {
    entry(
      m == null
          ? (type == 'INGRESO' ? 'Nuevo ingreso' : 'Nuevo gasto')
          : 'Editar movimiento',
      [
        amount('monto', m),
        account('cuenta_origen', m),
        Field(
          'categoria',
          'Categoría',
          choices: {for (final c in categories) c['nombre']: c['nombre']},
          initial: m?['categoria'] ?? 'Otros',
        ),
        Field(
          'descripcion',
          'Descripción',
          optional: true,
          initial: m?['descripcion'] ?? '',
        ),
      ],
      m == null ? 'movimientos' : 'movimientos/${m["id"]}',
      method: m == null ? 'POST' : 'PUT',
      defaults: {'tipo': type},
    );
  }

  Widget movementTile(RecordData m, bool edit) => tile(
    m['descripcion'] ?? m['tipo'],
    '${m['cuenta_origen']} · ${m['fecha'].substring(0, 10)}',
    icon: m['tipo'] == 'INGRESO'
        ? Icons.south_west
        : m['tipo'] == 'GASTO'
        ? Icons.north_east
        : Icons.swap_horiz,
    value: money(m['monto'], m['moneda']),
    actions: edit && !isAuditor && m['editable'] == true
        ? [
            action('Editar', () => movement(m['tipo'], m)),
            action(
              'Anular',
              () => submit(
                'movimientos/${m["id"]}',
                {},
                method: 'DELETE',
                detail: 'Revertir ${m["descripcion"]} y recalcular saldos.',
              ),
            ),
          ]
        : [],
  );
  List<Widget> journal() {
    final list = movements.where(
      (m) => [
        m['descripcion'],
        m['tipo'],
        m['categoria'],
        m['cuenta_origen'],
        m['fecha'],
      ].join(' ').toLowerCase().contains(search.toLowerCase()),
    );
    return [
      TextField(
        onChanged: filter,
        decoration: const InputDecoration(
          prefixIcon: Icon(Icons.search),
          labelText: 'Buscar por texto, fecha o cartera',
        ),
      ),
      heading('Historial'),
      if (list.isEmpty) empty('Sin movimientos para mostrar.'),
      for (final m in list) movementTile(m, true),
    ];
  }

  List<Widget> register() => isAuditor
      ? auditView()
      : [
          tile(
            'Ingreso',
            'Dinero recibido',
            icon: Icons.south_west,
            tap: () => movement('INGRESO'),
          ),
          tile(
            'Gasto',
            'Pago o compra',
            icon: Icons.north_east,
            tap: () => movement('GASTO'),
          ),
          tile(
            'Transferencia',
            'Entre mis carteras',
            icon: Icons.swap_horiz,
            tap: transfer,
          ),
        ];
  Future<void> transfer() async {
    if (isAuditor) return;
    if (personal.length < 2) {
      go('Carteras');
      return;
    }
    final b = await formSheet(context, 'Transferencia', [
      account('origen_id'),
      account('destino_id'),
      amount(),
    ]);
    if (b == null || !mounted) return;
    RecordData? preview;
    await run(() async {
      preview = (await api.call('finanzas/transferencias/preview', b))['data'];
    });
    if (preview == null || !mounted) return;
    final p = preview!;
    if (p['conversion'] == true) {
      b.addAll({'confirmar': true, 'tasa': p['cotizacion']['tasa']});
    }
    String label(String k) =>
        personal.firstWhere((w) => w['id'].toString() == b[k])['nombre'];
    await submit(
      'finanzas/transferencias',
      b,
      detail:
          "${label('origen_id')} → ${label('destino_id')}\n${p['monto_origen']} ${p['moneda_origen']} → ${p['monto_destino']} ${p['moneda_destino']}",
    );
  }

  Widget walletCard(RecordData wallet, {required List<Widget> actions}) {
    final currency = wallet['moneda'];
    final value = money(wallet['saldo_actual'], currency);
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(18),
        gradient: RadialGradient(
          center: Alignment.topLeft,
          radius: 2.4,
          stops: const [0, 0.55, 1],
          colors: switch (currency) {
            'USD' => const [
              Color(0xff3d95ff),
              Color(0xff1659d6),
              Color(0xff0b3a9c),
            ],
            'EUR' => const [
              Color(0xff7c6cff),
              Color(0xff4b3fd6),
              Color(0xff2a1f8f),
            ],
            'MXN' => const [
              Color(0xffb26cf0),
              Color(0xff7a34c9),
              Color(0xff4a1585),
            ],
            'COP' => const [
              Color(0xffc47a12),
              Color(0xff8f4f06),
              Color(0xff5c3003),
            ],
            _ => const [
              Color(0xff4b5565),
              Color(0xff2c333f),
              Color(0xff171b22),
            ],
          },
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  wallet['nombre'],
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              const Icon(
                Icons.account_balance_wallet_outlined,
                color: Colors.white,
                size: 20,
              ),
            ],
          ),
          const SizedBox(height: 6),
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              hidden ? '•••• $currency' : value,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 23,
                fontWeight: FontWeight.bold,
              ),
            ),
          ),
          if (actions.isNotEmpty)
            TextButtonTheme(
              data: TextButtonThemeData(
                style: TextButton.styleFrom(
                  foregroundColor: Colors.white,
                  backgroundColor: const Color(0xff111214),
                  minimumSize: const Size(48, 34),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10),
                  ),
                ),
              ),
              child: Wrap(spacing: 8, children: actions),
            ),
        ],
      ),
    );
  }

  List<Widget> accounts() => [
    if (!isAuditor)
      add(
        'Nueva cartera',
        () => entry('Nueva cartera', [
          name(),
          amount('saldo_inicial'),
          currency,
        ], 'finanzas/carteras'),
      ),
    if (!isAuditor)
      if (personal.length > 1)
        action('Transferir', transfer)
      else
        empty('Crea dos carteras para transferir.'),
    for (final w in wallets)
      walletCard(
        w,
        actions: !isAuditor && personal.contains(w)
            ? [
                action(
                  'Editar',
                  () => entry(
                    'Editar cartera',
                    [name(w)],
                    'finanzas/carteras/${w["id"]}',
                    method: 'PATCH',
                  ),
                ),
                action(
                  'Cerrar',
                  () => submit(
                    'finanzas/carteras/${w["id"]}',
                    {'cerrar': true},
                    method: 'PATCH',
                    detail: 'Cerrar ${w["nombre"]}. Debe tener saldo cero.',
                  ),
                ),
              ]
            : [],
      ),
  ];
  List<Widget> budgets() => [
    if (!isAuditor)
      add(
        'Nuevo presupuesto',
        () => entry(
          'Presupuesto',
          [
            category(true),
            amount('limite'),
            Field('mes', 'Mes · AAAA-MM', initial: month),
            currency,
          ],
          'finanzas/presupuestos',
          prepare: (b) {
            if (b['categoria_id'] == 'all') b['categoria_id'] = null;
          },
        ),
      ),
    ...budgetCards(!isAuditor),
  ];
  List<Widget> budgetCards([bool edit = false]) => [
    if (rows(panel['presupuestos']).isEmpty)
      empty('Sin presupuestos este mes.'),
    for (final b in rows(panel['presupuestos']))
      tile(
        b['categoria'],
        '${b["moneda"]} ${b["gastado"]} de ${b["limite"]}',
        value: '${b["porcentaje"]}%',
        progress: b['porcentaje'] / 100,
        actions: edit
            ? [
                action(
                  'Editar',
                  () => entry(
                    'Actualizar límite',
                    [amount('limite', b)],
                    'finanzas/presupuestos/${b["id"]}',
                    method: 'PUT',
                  ),
                ),
                action(
                  'Eliminar',
                  () => submit(
                    'finanzas/presupuestos/${b["id"]}',
                    {},
                    method: 'DELETE',
                    detail: 'Eliminar presupuesto de ${b["categoria"]}',
                  ),
                ),
              ]
            : [],
      ),
  ];
  void goal([RecordData? g]) => entry(
    'Meta de ahorro',
    [
      name(g),
      amount('objetivo', g),
      Field(
        'fecha_objetivo',
        'Fecha objetivo',
        optional: true,
        date: true,
        initial: g?['fecha_objetivo'] ?? '',
      ),
      if (g == null) currency,
    ],
    g == null ? 'finanzas/metas' : 'finanzas/metas/${g["id"]}',
    method: g == null ? 'POST' : 'PATCH',
  );
  List<Widget> savings() => [
    if (!isAuditor) add('Nueva meta', () => goal()),
    ...goalCards(true),
  ];
  List<Widget> goalCards([bool edit = false]) => [
    if (goals.isEmpty)
      empty(
        isAuditor
            ? 'Sin metas registradas.'
            : 'Crea una meta para seguir tu ahorro.',
      ),
    for (final g in goals)
      tile(
        g['nombre'],
        '${g["moneda"]} ${g["ahorrado"]} de ${g["objetivo"]}',
        progress: g['porcentaje'] / 100,
        value: '${g["porcentaje"]}%',
        actions: edit
            ? [
                if (!isAuditor) action('Editar', () => goal(g)),
                if (!isAuditor)
                  action(
                    'Aportar',
                    () => entry(
                      'Aportar a ${g["nombre"]}',
                      [account(), amount()],
                      'finanzas/metas/${g["id"]}/aportes',
                    ),
                  ),
                action(
                  'Historial',
                  () => history('metas/${g["id"]}/aportes', 'Aportes'),
                ),
              ]
            : [],
      ),
  ];
  List<Widget> debts() => [
    if (!isAuditor)
      add(
        'Nueva deuda',
        () => entry('Deuda', [
          name(),
          const Field('contraparte', 'Persona o entidad'),
          const Field(
            'tipo',
            'Tipo',
            choices: {'PAGAR': 'Por pagar', 'COBRAR': 'Por cobrar'},
          ),
          amount(),
          currency,
          const Field(
            'fecha_vencimiento',
            'Vencimiento',
            date: true,
            optional: true,
          ),
        ], 'finanzas/deudas'),
      ),
    if (rows(panel['deudas']).isEmpty) empty(),
    for (final d in rows(panel['deudas']))
      tile(
        d['nombre'],
        '${d["tipo"]} · ${d["contraparte"]} · ${d["fecha_vencimiento"] ?? d["estado"]}',
        value: money(d['pendiente'], d['moneda']),
        actions: [
          if (!isAuditor && d['estado'] == 'PENDIENTE')
            action(
              'Abonar',
              () => entry('Abono · ${d["nombre"]}', [
                account(),
                amount(),
              ], 'finanzas/deudas/${d["id"]}/abonos'),
            ),
          action(
            'Historial',
            () => history('deudas/${d["id"]}/abonos', 'Abonos'),
          ),
        ],
      ),
  ];
  void reminder([RecordData? r]) => entry(
    'Recordatorio',
    [
      name(r),
      Field(
        'tipo',
        'Tipo',
        initial: r?['tipo'] ?? 'GASTO',
        choices: const {'GASTO': 'Gasto', 'INGRESO': 'Ingreso'},
      ),
      account('cuenta_id', r),
      category(false, r),
      amount('monto', r),
      Field(
        'frecuencia',
        'Frecuencia',
        initial: r?['frecuencia'] ?? 'MENSUAL',
        choices: const {
          'SEMANAL': 'Semanal',
          'MENSUAL': 'Mensual',
          'ANUAL': 'Anual',
        },
      ),
      Field(
        'proxima_fecha',
        'Próxima fecha',
        date: true,
        initial: r?['proxima_fecha'] ?? today(),
      ),
    ],
    r == null ? 'finanzas/recurrentes' : 'finanzas/recurrentes/${r["id"]}',
    method: r == null ? 'POST' : 'PUT',
  );
  List<Widget> recurring() => [
    if (!isAuditor) add('Nuevo recordatorio', () => reminder()),
    if (rows(panel['recurrentes']).isEmpty) empty(),
    for (final r in rows(panel['recurrentes']))
      tile(
        r['nombre'],
        '${r["proxima_fecha"]} · ${r["activo"] ? r["frecuencia"] : "Inactivo"}',
        value: money(r['monto'], r['moneda']),
        actions: isAuditor || !r['activo']
            ? []
            : [
                action('Editar', () => reminder(r)),
                action(
                  'Desactivar',
                  () => submit(
                    'finanzas/recurrentes/${r["id"]}',
                    {},
                    method: 'DELETE',
                    detail: 'Desactivar ${r["nombre"]}',
                  ),
                ),
                if (r['vencido'])
                  action(
                    'Confirmar',
                    () => submit(
                      'finanzas/recurrentes/${r["id"]}/confirmar',
                      {'fecha_prevista': r['proxima_fecha'], 'confirmar': true},
                      detail:
                          'Registrar ${r["tipo"]} por ${r["monto"]} ${r["moneda"]}',
                    ),
                  ),
              ],
      ),
  ];
}
