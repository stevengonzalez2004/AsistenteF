part of 'home.dart';

extension _Overview on _HomeState {
  List<Widget> dashboard() => [
    Text(
      'Hola, ${profile['nombre']}',
      style: Theme.of(
        context,
      ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.bold),
    ),
    const SizedBox(height: 8),
    if (isAuditor)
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
                  const Text(
                    'Modo AUDITOR · Solo lectura',
                    style: TextStyle(fontWeight: FontWeight.w700),
                  ),
                  Text(
                    'Las operaciones de escritura están deshabilitadas.',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
            action('Auditoría', () => go('Auditoría')),
          ],
        ),
      ),
    Container(
      padding: const EdgeInsets.fromLTRB(16, 6, 16, 14),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [Color(0xff1f6fe5), Color(0xff103b98)],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(18),
      ),
      child: DefaultTextStyle(
        style: const TextStyle(color: Colors.white, fontSize: 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    panel['saldo_total_completo'] == true
                        ? 'Saldo total'
                        : 'Saldo parcial · faltan tasas',
                  ),
                ),
                IconButton(
                  tooltip: 'Ocultar importes',
                  onPressed: toggleAmounts,
                  icon: Icon(
                    hidden ? Icons.visibility_off : Icons.visibility,
                    color: Colors.white,
                  ),
                ),
              ],
            ),
            FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                hidden
                    ? '••••••'
                    : money(panel['saldo_total'], panel['moneda']),
                style: const TextStyle(
                  fontSize: 28,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -1,
                ),
              ),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                for (final k in ['ingresos', 'gastos'])
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          k == 'ingresos' ? 'Ingresos' : 'Gastos',
                          style: const TextStyle(color: Color(0xffdbeaff)),
                        ),
                        Text(
                          hidden ? '••••' : panel[k],
                          style: const TextStyle(
                            fontWeight: FontWeight.w600,
                            fontSize: 15,
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    ),
    const SizedBox(height: 8),
    if (!isAuditor)
      Row(
        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
        children: [
          for (final a in [
            ('Ingreso', Icons.south_west),
            ('Gasto', Icons.north_east),
            ('Transferir', Icons.swap_horiz),
          ])
            Expanded(
              child: Column(
                children: [
                  IconButton.filledTonal(
                    onPressed: () => a.$1 == 'Transferir'
                        ? transfer()
                        : movement(a.$1.toUpperCase()),
                    icon: Icon(a.$2),
                  ),
                  Text(a.$1),
                ],
              ),
            ),
        ],
      ),
    heading('Evolución mensual'),
    chart(),
    heading('Movimientos recientes'),
    if (movements.isEmpty)
      empty(
        isAuditor
            ? 'Sin movimientos para mostrar.'
            : 'Registra un ingreso para empezar.',
      ),
    for (final m in movements.take(4)) movementTile(m, false),
    if (!hidden) ...[
      heading('Presupuestos'),
      ...budgetCards(),
      heading('Ahorro'),
      ...goalCards(),
    ],
  ];
  Widget chart() {
    final data = rows(panel['tendencia']);
    double number(RecordData d, String k) => double.parse(d[k].toString());
    final peak = data.fold<double>(
      1,
      (n, d) => max(n, max(number(d, 'ingresos'), number(d, 'gastos'))),
    );
    return box(
      Column(
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              for (final d in data)
                Expanded(
                  child: Tooltip(
                    message: hidden
                        ? 'Mes'
                        : "${d['ingresos']} / ${d['gastos']}",
                    child: Column(
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            for (final k in ['ingresos', 'gastos'])
                              Container(
                                width: 9,
                                height: 3 + 85 * number(d, k) / peak,
                                margin: const EdgeInsets.symmetric(
                                  horizontal: 2,
                                ),
                                decoration: BoxDecoration(
                                  color: Color(
                                    k == 'ingresos' ? 0xff3b8bff : 0xffdc4c4c,
                                  ),
                                  borderRadius: BorderRadius.circular(6),
                                ),
                              ),
                          ],
                        ),
                        Text(d['mes'].toString().substring(5)),
                      ],
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 10),
          const Text(
            'Ingresos en verde · Gastos en rojo',
            style: TextStyle(fontSize: 12),
          ),
        ],
      ),
    );
  }

  List<Widget> reports() => [
    heading('Ingresos y gastos · ${panel['moneda']}'),
    chart(),
    for (final d in rows(panel['tendencia']))
      tile(
        d['mes'],
        'Ingresos ${d['ingresos']} · Gastos ${d['gastos']}${d['completo'] ? '' : ' · Parcial'}',
      ),
    heading('Gastos por categoría · $month'),
    for (final c in rows(panel['gastos_categoria']))
      tile(
        c['categoria'],
        '${c['cantidad']} movimientos',
        value: money(c['monto_total'], panel['moneda']),
      ),
    ...budgetCards(),
  ];
}
