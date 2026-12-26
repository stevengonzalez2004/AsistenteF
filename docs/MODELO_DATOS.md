# Persistencia

```mermaid
erDiagram
 usuarios ||--o{ cuentas : posee
 usuarios ||--o{ movimientos : registra
 cuentas ||--o{ movimientos : origen_destino
 usuarios ||--o{ fin_miembros : participa
 fin_grupos ||--o{ fin_miembros : autoriza
 fin_grupos ||--o{ invitaciones : concede
 fin_grupos ||--o{ recursos_grupo : contiene
 recursos_grupo ||--o{ operaciones_grupo : afecta
 usuarios ||--o{ avisos : recibe
 usuarios ||--o{ conversaciones : consulta
 usuarios ||--o{ solicitudes : confirma
```

Las migraciones 000–004 se conservan. La 005 normaliza ADMIN a ADMINISTRADOR y clasifica cada membresía antigua según la propiedad. La baja lógica preserva participaciones. Solo se admite una invitación pendiente por persona y espacio. Las claves compuestas impiden referencias entre espacios. Un presupuesto general usa categoría nula y un índice único por mes y usuario. Importes NUMERIC con dos decimales y comprobaciones de saldo no negativo. Añade migraciones nuevas sin modificar las aplicadas.
