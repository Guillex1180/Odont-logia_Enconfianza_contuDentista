# 07 · Mejoras implementadas

Archivos nuevos: `server/security.js`, `server/validators.js`, `test-unit.js`, `.github/workflows/ci.yml`, `docs/*`.
Modificados: `server/index.js`, `public/app.js`, `test-local.js`, `package.json`, `.env.example`, `.gitignore`, `README.md`.

1. Cabeceras de seguridad, `no-store` en API, HTTPS forzado, `trust proxy`, sin `x-powered-by`.
2. Límite de intentos en login/OTP por IP.
3. Contraseña ≥10 caracteres con letra y número/símbolo (staff y restablecimiento).
4. Captura de errores async en todas las rutas (antes solo algunas).
5. Validaciones de pacientes (correo, teléfono, nacimiento, duplicados), citas, pagos, presupuestos, inventario, fechas, imágenes, piezas FDI, adendas.
6. 404 en lugar de 500 cuando el paciente/presupuesto/cita no existe.
7. Estatus de cita validado y auditado; consulta de expediente auditada.
8. Auditoría sin nombres de pacientes ni títulos de notas.
9. CSV a prueba de inyección de fórmulas.
10. Paginación en pacientes; `GET /api/health/ready` con verificación de BD.
11. Frontend: cierre por inactividad (15 min), anti doble envío, confirmación de pagos y de duplicados, campo fecha de nacimiento, tipos de imagen.
12. CI en GitHub Actions; `.gitignore` reforzado; `.env.example` ampliado.

## Compatibilidad
No se eliminó ninguna funcionalidad ni dato. **Cambio de comportamiento:** contraseñas nuevas deben cumplir la política (las existentes siguen funcionando); un pago ya no puede exceder el saldo; los estatus de cita deben ser de la lista.
