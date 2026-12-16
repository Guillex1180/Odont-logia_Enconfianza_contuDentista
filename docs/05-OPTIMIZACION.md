# 05 · Optimización

## Hecho
- Paginación (`limit` ≤ 200, `offset`) en `GET /api/patients`; búsqueda limitada a 100 caracteres.
- `Cache-Control: no-store` en la API (privacidad sobre velocidad).
- Dependencias: 3 de producción, todas en uso. `npm audit`: 0 vulnerabilidades.

## Medición
**No se midieron tiempos antes/después**: `pg-mem` no es representativo del rendimiento de PostgreSQL y no hay entorno de carga. No se publican cifras.

## Pendiente (propuesto, bajo riesgo, requiere PostgreSQL real para verificar)
- Índices: `appointments(starts_at)`, `appointments(dentist, starts_at)`, `appointments(office, starts_at)`, `payments(budget_id)`, `notes/findings/treatments/budgets/images(patient_id)`, `patients(lower(name))` o `pg_trgm` para `ILIKE`.
- `withPaid()` suma pagos de **todos** los presupuestos; filtrar por `budget_id = ANY($1)`.
- `/api/dashboard` carga todas las fechas de citas; agrupar en SQL con `date_trunc`.
- `/api/appointments`, `/api/budgets` y listados sin paginar.
- `public/app.js` es un único archivo de ~800 líneas; dividir por módulo y cargar bajo demanda.
