# 03 · Seguridad y privacidad

## Implementado en esta rama
| Control | Detalle | Archivo |
|---|---|---|
| Cabeceras HTTP | CSP, X‑Frame‑Options DENY, nosniff, Referrer‑Policy, Permissions‑Policy, HSTS (si HTTPS) | `server/security.js` |
| Sin caché de datos clínicos | `Cache-Control: no-store` en `/api/*` | `security.js` |
| HTTPS forzado | Redirección 308 en producción (`/api/health` exento); `trust proxy` para Render | `security.js` |
| Rate limiting | `/api/auth/login` y `/verify`: 30 / 15 min / IP (`RATE_LIMIT_AUTH_MAX`) además del bloqueo por cuenta | `security.js`, `index.js` |
| Política de contraseñas | ≥10 caracteres, letra + número/símbolo, ≤128 | `validators.js` |
| Cierre por inactividad | 15 min en el cliente (el JWT sigue venciendo a 30 min) | `public/app.js` |
| Errores seguros | Todos los handlers async capturan errores → JSON genérico 500, sin stack | `security.js` |
| Minimización en auditoría | Se guarda `paciente <id>` en vez de nombre/título de nota | `index.js` |
| Auditoría ampliada | `expediente_consultado`, `cita_estatus`, pagos con id de presupuesto | `index.js` |
| Archivos | Lista blanca de extensiones (jpg, jpeg, png, webp, dcm, pdf), rechazo de rutas/caracteres especiales | `validators.js` |
| CSV | Neutralización de fórmulas (`= + - @`) | `validators.js` |
| Integridad | Adenda debe pertenecer al mismo paciente; paciente inexistente → 404 | `index.js` |
| `.gitignore` | `.env*` (excepto `.env.example`), dumps, `uploads/` | `.gitignore` |

## Riesgos pendientes (no resueltos)
1. **OTP en log / pantalla**: no hay canal de entrega real (correo/SMS). `SHOW_OTP_ON_SCREEN` debe ser `false` con datos reales. *Alta.*
2. **JWT en `localStorage`** (expuesto a XSS). Alternativa: cookie `HttpOnly; Secure; SameSite=Strict` + CSRF. Cambio de arquitectura de sesión; requiere aprobación. *Media.*
3. **CSP con `'unsafe-inline'`**: la SPA usa estilos/scripts en línea; endurecer requiere refactor. *Media.*
4. **PBKDF2 120 000 iteraciones**: subir a ≥600 000 invalida hashes existentes salvo rehash al iniciar sesión. No se cambió. *Media.*
5. **JWT_SECRET efímero** si no se define: sesiones se pierden al reiniciar. Definirlo en Render. *Media.*
6. **Sin cifrado de campos clínicos en reposo** (depende del cifrado del proveedor). *Media.*
7. **Rate limit en memoria**: no se comparte entre instancias. *Baja* con una sola instancia.
8. **Consentimientos informados / historial de modificaciones** de expedientes: no existen como módulo (ver ROADMAP). *Media.*
9. `DEMO_PASSWORD` comparte una misma contraseña entre cuentas demo; solo para demostración.
10. Los datos del repositorio son ficticios; no cargar datos reales sin resolver 1, 2 y 6.

## Respaldo y recuperación
Ver `09-DESPLIEGUE.md`.

## WhatsApp Cloud API
- Token solo en el backend; `/api/whatsapp/status` es público y devuelve únicamente `configured` y el enlace wa.me.
- Webhook POST con `WHATSAPP_APP_SECRET`: firma HMAC-SHA256 obligatoria. **Sin esa variable el webhook acepta cualquier POST** (cualquiera podría falsificar confirmaciones): definirla en producción.
- Los teléfonos no se escriben en la auditoría. El nombre y teléfono del paciente se envían a Meta (tercero): requiere aviso de privacidad y consentimiento del paciente.
- Los errores de Meta se muestran a personal autorizado; no incluyen el token.
