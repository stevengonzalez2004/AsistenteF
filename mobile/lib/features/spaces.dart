part of 'home.dart';

extension _Spaces on _HomeState {
  void respond(dynamic id, String state) => submit(
    'finanzas/invitaciones/$id',
    {'estado': state},
    method: 'PATCH',
    detail: 'Invitación · $state',
  );
  List<Widget> spaces() => [
    if (!isAuditor)
      add(
        'Crear espacio',
        () => entry('Nuevo espacio', [name(), currency], 'finanzas/grupos'),
      ),
    heading('Invitaciones'),
    if (invitations.isEmpty) empty('Sin invitaciones pendientes.'),
    for (final i in invitations)
      tile(
        i['nombre'],
        i['escritura'] ? 'Escritura' : 'Lectura',
        actions: isAuditor
            ? []
            : [
                action('Aceptar', () => respond(i['id'], 'ACEPTADA')),
                action('Rechazar', () => respond(i['id'], 'RECHAZADA')),
              ],
      ),
    heading('Mis espacios'),
    if (rows(panel['grupos']).isEmpty) empty(),
    for (final g in rows(panel['grupos']))
      tile(
        g['nombre'],
        '${g["moneda"]} · ${g["rol"]}',
        icon: Icons.group_outlined,
        tap: () {
          groupId = g['id'];
          group = {};
          go('Detalle');
          refresh();
        },
      ),
  ];
  String get path => 'finanzas/grupos/$groupId';
  void permission(String act, [dynamic id]) => submit(
    path,
    {'accion': act, 'usuario_id': id},
    method: 'PATCH',
    detail: '$act · ${group["grupo"]["nombre"]}',
  );
  Options resources(String type) => {
    for (final r in rows(group['recursos']))
      if (r['tipo'] == type) r['id'].toString(): r['nombre'],
  };
  void shared(String type) => entry(
    '$type · ${group["grupo"]["nombre"]}',
    [
      Field('cartera_id', 'Cartera compartida', choices: resources('CARTERA')),
      if (type == 'GASTO')
        Field(
          'recurso_id',
          'Presupuesto opcional',
          optional: true,
          choices: resources('PRESUPUESTO'),
        ),
      if (type == 'APORTE')
        Field('recurso_id', 'Meta', choices: resources('META')),
      amount(),
      const Field('descripcion', 'Descripción'),
    ],
    '$path/operaciones',
    defaults: {'tipo': type},
  );
  List<Widget> space() {
    if (group.isEmpty) return [empty('Actualiza para consultar el espacio.')];
    final g = group['grupo'], owner = g['rol'] == 'PROPIETARIO';
    return [
      heading(g['nombre']),
      Text('${g["rol"]} · ${g["moneda"]}'),
      if (!isAuditor)
        if (owner) ...[
          Wrap(
            children: [
              action(
                'Invitar',
                () => entry('Invitar con lectura', [
                  const Field('correo', 'Correo registrado'),
                ], '$path/miembros'),
              ),
              action(
                'Renombrar',
                () => entry(
                  'Editar espacio',
                  [name(g)],
                  path,
                  method: 'PATCH',
                  defaults: {'accion': 'EDITAR'},
                ),
              ),
            ],
          ),
          for (final i in rows(group['invitaciones']))
            tile(
              i['nombre'],
              'Pendiente',
              actions: [
                action(
                  'Cancelar invitación',
                  () => respond(i['id'], 'CANCELADA'),
                ),
              ],
            ),
          Wrap(
            children: [
              for (final type in ['CARTERA', 'PRESUPUESTO', 'META'])
                action(
                  '+ $type',
                  () => entry(
                    'Crear $type',
                    [name(), if (type != 'CARTERA') amount('objetivo')],
                    '$path/recursos',
                    defaults: {'tipo': type},
                  ),
                ),
            ],
          ),
        ] else
          action('Abandonar espacio', () => permission('SALIR')),
      for (final r in rows(group['recursos']))
        tile(
          r['nombre'],
          r['tipo'],
          value: money(r['saldo'], g['moneda']),
          progress: r['objetivo'] == null
              ? null
              : double.parse(r['saldo']) / double.parse(r['objetivo']),
        ),
      if (!isAuditor && g['escritura'] && resources('CARTERA').isNotEmpty)
        Wrap(
          children: [
            for (final type in [
              'INGRESO',
              'GASTO',
              if (resources('META').isNotEmpty) 'APORTE',
            ])
              action(type, () => shared(type)),
          ],
        ),
      heading('Integrantes'),
      for (final m in rows(group['miembros']))
        if (m['activo'])
          tile(
            m['nombre'],
            m['escritura'] ? 'Escritura' : 'Lectura',
            actions: !isAuditor && owner && m['rol'] == 'COLABORADOR'
                ? [
                    action(
                      m['escritura'] ? 'Solo lectura' : 'Dar escritura',
                      () => permission(
                        m['escritura'] ? 'LECTURA' : 'ESCRITURA',
                        m['id'],
                      ),
                    ),
                    action('Revocar', () => permission('REVOCAR', m['id'])),
                  ]
                : [],
          ),
      heading('Historial'),
      if (rows(group['movimientos']).isEmpty) empty(),
      for (final m in rows(group['movimientos']))
        tile(
          m['descripcion'],
          '${m["autor"]} · ${m["tipo"]} · ${m["cartera"]}',
          value: money(m['monto'], g['moneda']),
        ),
    ];
  }
}
