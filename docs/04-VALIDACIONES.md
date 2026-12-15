# 04 · Validaciones (backend; mensajes en español)

| Regla | Dónde | Resultado |
|---|---|---|
| Nombre obligatorio (paciente, nota, inventario) | `index.js` | 400 |
| Correo válido (pacientes, configuración) | `validators.normalizeEmail` | 400 |
| Teléfono 8–15 dígitos | `normalizePhone` | 400 |
| Fecha de nacimiento real, no futura, ≤120 años | `normalizeBirthDate` | 400 |
| Paciente duplicado (nombre + nacimiento, o correo) | `POST /api/patients` | 409 con `duplicate_of`; reintento con `confirm_duplicate:true` |
| Paciente inexistente en notas, hallazgos, imágenes, citas, tratamientos, cirugías, laboratorio, seguimientos, presupuestos | `patientExists` | 404 (antes 500) |
| Adenda de nota ajena a otro expediente | `POST /notes` | 400 |
| Pieza dental en notación FDI (11‑48, 51‑85) | `POST /findings` | 400 |
| Fechas/hora de cita válidas, fin > inicio, ≤8 h | `POST /appointments` | 400 |
| Traslape de odontólogo o consultorio | ya existía | 409 |
| Estatus de cita en lista blanca, auditado | `PATCH /appointments/:id` | 400 / 404 |
| Importe > 0, ≤ 2 decimales, ≤ 10 M | `moneyAmount` | 400 |
| Descuento ≥ 0 y ≤ importe | `POST /budgets` | 400 |
| Pago ≤ saldo, método en lista, presupuesto existente | `POST /budgets/:id/payments` | 400 / 404 |
| Inventario: enteros ≥ 0 | `wholeQty` | 400 |
| Fechas de entrega/seguimiento AAAA‑MM‑DD | `isoDateOnly` | 400 |
| Imagen: extensión y nombre seguros, tipo permitido | `imageFilenameError` | 400 |
| Contraseña robusta | `passwordError` | 400 |

## Frontend
- Campo de fecha de nacimiento, `type="tel"`, `minlength=10` en contraseñas.
- Confirmación al detectar duplicado y antes de registrar un pago.
- **Doble clic**: `api()` bloquea reenvíos idénticos mientras la petición sigue en curso; el botón del formulario de pacientes se deshabilita.

## No implementado todavía
Disponibilidad de consultorios como entidad (hoy texto libre), horarios laborales por odontólogo, máquina de estados de tratamientos/presupuestos (`TREATMENT_STATUSES` está definido pero no se aplica porque no hay endpoint de cambio de estado), restricciones CHECK en la BD (requieren migración; ver ROADMAP).
