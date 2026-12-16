# 02 · Arquitectura

```
Navegador (public/: index.html, app.js, styles.css)
   │  HTTPS + JWT Bearer
Express (server/index.js)
   ├─ security.js   cabeceras, HTTPS, rate limit, captura de errores async
   ├─ validators.js validaciones puras (sin BD)
   ├─ seed.js       datos ficticios / modo limpio
   └─ db.js         pool pg, migraciones, auditoría
PostgreSQL (esquema opcional DB_SCHEMA=dental en base compartida)
```

## Autenticación y autorización
1. `POST /api/auth/login` verifica PBKDF2 y emite OTP de 6 dígitos (hash SHA‑256, 5 min).
2. `POST /api/auth/verify` canjea el OTP por JWT (30 min).
3. Middleware `auth` recarga rol/estatus desde la BD en cada petición: desactivar una cuenta surte efecto inmediato.
4. RBAC por `requireRoles(...)`. Roles: admin, director, dentist, reception, assistant, finance, inventory, patient.

## Modelo de datos
users, otp_challenges, audit_log, settings, patients, notes, findings, appointments, treatments, surgeries, budgets, payments, inventory, lab_orders, followups, images. Un solo centro; **no hay `clinic_id`** (no multi‑tenant).

## Evaluación de escalabilidad (Fase 8, solo análisis)
| Requisito | Estado | Brecha |
|---|---|---|
| 5 odontólogos | Cubierto | — |
| Múltiples consultorios | Parcial | `office` es texto libre; falta tabla `offices` |
| Multi‑tenant SaaS | No | Añadir `clinic_id` a todas las tablas + filtros obligatorios + RLS de PostgreSQL |
| Documentos | No | Hoy solo nombre de archivo; requiere almacenamiento de objetos (S3) con URLs firmadas |
| API / integraciones | Parcial | API REST existe; falta versionado `/v1` y claves de API |
| WhatsApp / AWS / IA | No | Marcados como integración futura; no se simula |

**Propuesta de diseño multi‑tenant (pendiente de autorización, no implementada):** columna `clinic_id` + índice compuesto en cada tabla, `clinic_id` dentro del JWT, middleware que lo inyecte en cada consulta y políticas RLS como segunda barrera. Migración en dos pasos (columna nullable con valor por defecto → NOT NULL). Requiere aprobación antes de ejecutarse.
