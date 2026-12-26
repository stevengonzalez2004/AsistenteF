# Componentes

```mermaid
flowchart LR
 Angular -->|JSON y Bearer| Express
 Flutter -->|JSON y Bearer| Express
 Express --> Sesion --> Permisos --> Finanzas
 Finanzas --> DB[(PostgreSQL o PGlite)]
 Finanzas -->|cotizaciones| Frankfurter
 Express --> Analisis --> Finanzas
 Analisis -->|resumen opcional| Groq
 Sesion -->|recuperación| SMTP
```

La identidad procede del token y se contrasta con el estado del usuario en cada petición protegida. Los servicios validan propiedad y membresía. Los asientos y recibos se confirman en una transacción. Flutter guarda token y operación pendiente en almacenamiento seguro y consulta la referencia al recuperar conexión. La web conserva sesión en localStorage, un riesgo residual ante inyección de scripts. No se deben registrar cuerpos HTTP ni respaldos en las evidencias.

La IA calcula indicadores en el servidor. Sin proveedor responde con resultados locales. Groq no tiene herramientas para operar ni acceso directo a SQL. El centro de avisos genera alertas financieras al consultarlo y conserva el estado de lectura en la base.
