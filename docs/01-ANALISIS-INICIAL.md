# 01 · Análisis inicial (rama `auditoria-kiro`)

## Stack
Node ≥ 20, Express 4, PostgreSQL (`pg`), JWT (`jsonwebtoken`), frontend estático en JS vanilla (`public/`). Dev: `pg-mem`. Despliegue previsto: Render. `npm audit` inicial: 0 vulnerabilidades.

## Estructura
| Ruta | Líneas aprox. | Función |
|---|---|---|
| `server/index.js` | 650 → ~800 | Todas las rutas API, auth, RBAC, plantilla HTML de presupuesto |
| `server/db.js` | 185 | Pool, esquema opcional `DB_SCHEMA`, migraciones inline, auditoría |
| `server/seed.js` | 190 | Datos ficticios (50 pacientes, 14 cuentas) y modo limpio |
| `public/app.js` | ~770 | SPA sin framework |
| `test-local.js` | 268 | Integración con `pg-mem` |

## Hallazgos (estado antes de los cambios)
- **Sin validaciones de formato**: correo/teléfono/fecha de nacimiento no se validaban en pacientes; importes se convertían con `Number(x) || 0`; el descuento podía superar el importe; un pago podía exceder el saldo.
- **Pacientes duplicados** y citas con `patient_id` inexistente producían 500 por violación de FK.
- **Estatus de cita** aceptaba cualquier texto (`PATCH /api/appointments/:id`) y no se auditaba.
- **Imágenes**: solo se guarda `filename` (no hay subida binaria); sin validar extensión ni caracteres de ruta.
- **Logs/auditoría con datos personales**: nombre del paciente y títulos de notas en `audit_log`.
- **Sin límite de intentos** por IP en login/OTP (solo bloqueo por cuenta); sin cabeceras de seguridad; sin HTTPS forzado; `x-powered-by` expuesto.
- **Handlers async sin captura** en la mayoría de rutas (petición colgada ante error de BD).
- **Contraseñas**: mínimo 8 caracteres sin otra regla. PBKDF2‑SHA256 120 000 iteraciones (aceptable, por debajo de la recomendación actual de OWASP de 600 000).
- **Sesión**: JWT 30 min en `localStorage`, sin cierre por inactividad en el cliente.
- **CSV**: vulnerable a inyección de fórmulas.
- **Deuda técnica**: `index.js` monolítico, migraciones inline sin versionado, `dentist` guardado como texto (no FK), sin paginación en la mayoría de listados, sin índices secundarios, sin linter, sin CI, sin cobertura.
- **OTP**: se escribe en el log del servidor (`[OTP] ... código`), es el mecanismo de entrega actual; con `SHOW_OTP_ON_SCREEN=true` se devuelve en la respuesta. Es una limitación conocida del modo demo.

## Pruebas iniciales
`npm test` → todas pasaron (suite de integración con pg-mem, 0 fallos). `npm audit` → 0 vulnerabilidades.

## Limitaciones del entorno de evaluación
`pg-mem` no soporta `IS NOT DISTINCT FROM` ni subconsultas correlacionadas; las consultas nuevas se escribieron para ser compatibles. **No se probó contra PostgreSQL real.**
