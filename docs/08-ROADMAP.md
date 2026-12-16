# 08 · Roadmap

## Siguiente versión (requiere autorización previa)
1. Entrega real del OTP (correo/SMS) y `SHOW_OTP_ON_SCREEN=false` en producción.
2. Sesión por cookie `HttpOnly` + CSRF, o tokens de refresco con rotación.
3. Migraciones versionadas y restricciones CHECK/índices (ver `05-OPTIMIZACION.md`); `dentist` y `office` como FK.
4. Rehash PBKDF2 a ≥600 000 iteraciones en el siguiente login.
5. Subida real de imágenes a almacenamiento de objetos con URLs firmadas, validación por firma de archivo y límite de tamaño.
6. Módulos inexistentes: **consentimientos informados** (documento versionado + firma + fecha), **historial de modificaciones** del expediente (tabla de versiones), planes de tratamiento con estados.
7. ESLint + Prettier, `node:test` + `c8` (cobertura), Playwright E2E, pruebas contra PostgreSQL real (servicio en CI).
8. Dividir `index.js` en routers por dominio y `app.js` en módulos.
9. Multi‑tenant (`clinic_id` + RLS) según el diseño de `02-ARQUITECTURA.md`.
10. Integraciones: WhatsApp Business (recordatorios de cita), AWS (S3/SES), agentes de IA con anonimización previa.
11. Accesibilidad (WCAG 2.1 AA) y pruebas en Safari/Edge; no se verificaron en esta rama.
