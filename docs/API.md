# Servicios

Con el servidor local abre [Swagger UI](http://127.0.0.1:3001/api/docs/) o [OpenAPI](http://127.0.0.1:3001/api/openapi.json). Se deshabilitan en producción. El contrato se genera desde los routers de Express. Sus cuerpos son orientativos y las restricciones de negocio se validan en el servicio.

Usa POST /api/auth/registro y POST /api/auth/login. Envía el token mediante Authorization Bearer. Para consultar carteras usa GET /api/finanzas/carteras. Una transferencia usa POST /api/finanzas/transferencias, por ejemplo:

```json
{"origen_id":1,"destino_id":2,"monto":"15.00","idempotencia":"prueba_unica_001"}
```

Envía además Idempotency-Key con una referencia única para usar el recibo de operación. Ante una respuesta perdida consulta GET /api/finanzas/operaciones/{clave} antes de reenviar exactamente la misma solicitud. Una clave reutilizada con otros datos genera 409. La exportación propia acepta mes, cartera y formato pdf o csv en /api/finanzas/exportar. Las invitaciones se responden con PATCH /api/finanzas/invitaciones/{id} y estado ACEPTADA, RECHAZADA o CANCELADA según permisos.
