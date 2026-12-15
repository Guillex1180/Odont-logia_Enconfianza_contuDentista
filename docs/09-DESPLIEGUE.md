# 09 · Despliegue, respaldo y recuperación

## Configuración
Render Web Service: `npm install` / `npm start`. Health check: `/api/health` (liveness) y `/api/health/ready` (BD).
Variables (ver `.env.example`): `DATABASE_URL`, `DB_SCHEMA`, `JWT_SECRET` (obligatorio en producción), `DEMO_PASSWORD`, `SEED_DEMO`, `NODE_ENV=production`, `SHOW_OTP_ON_SCREEN=false`, `RATE_LIMIT_AUTH_MAX`.
Desarrollo vs producción: `NODE_ENV=production` activa la redirección HTTPS y HSTS; en local no.

## Respaldo
- Render Postgres gratuito: **sin respaldos automáticos garantizados** y expira a los 30 días en el plan free; no usar para datos reales sin plan de pago.
- Respaldo manual diario recomendado (mover dumps fuera del repositorio, cifrados):
  `pg_dump --no-owner --schema=dental "$DATABASE_URL" | gzip > dental-$(date +%F).sql.gz`
- Retención sugerida: 7 diarios, 4 semanales.

## Recuperación
1. Crear base/servicio nuevo y apuntar `DATABASE_URL`.
2. `gunzip -c dental-AAAA-MM-DD.sql.gz | psql "$DATABASE_URL"`.
3. Arrancar la app (las migraciones son idempotentes) y comprobar `/api/health/ready`.
4. Probar el procedimiento al menos una vez al trimestre en una base distinta.
**Advertencia:** `RESET_DENTAL_DB=true` borra el esquema; quitarla tras usarla.

## Monitoreo propuesto (sin costo)
UptimeRobot (gratis) sobre `/api/health/ready`; revisión semanal de `audit_log` para `login_fallido` y `otp_fallido`; logs de Render.

## Costos
Una sola instancia y una base. Costo adicional cero en esta rama. Para datos reales: plan de pago de BD con respaldos.
