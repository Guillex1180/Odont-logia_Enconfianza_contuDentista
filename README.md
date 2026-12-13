# Dental Intelligence 2027 — Centro Odontológico

Versión independiente para **un solo centro odontológico**, sin planes comerciales,
suscripciones ni superadministración SaaS. Node.js + Express + PostgreSQL, un solo
servicio (API + frontend estático), lista para GitHub + Render gratis.

Incluye: acceso por roles del centro con OTP, panel con KPIs y gráficas, agenda
día/semana/mes que rechaza traslapes, 50 pacientes ficticios con expediente,
notas firmadas y adendas, odontograma SVG FDI (32 permanentes + 20 temporales)
con registro por superficie e historial por pieza, tratamientos, cirugías con
lista de verificación, presupuestos imprimibles (folio, total, pagado, saldo y
firmas) y pagos, inventario, laboratorios, seguimientos, portal del paciente,
reportes CSV, configuración del centro y auditoría.

WhatsApp real, DICOM, CFDI y agentes de IA quedan marcados como **integración
futura**: no se simulan servicios externos. Todos los datos son ficticios.

## Despliegue en Render (gratis)

1. Sube esta carpeta a un repositorio nuevo de GitHub.
2. En Render crea primero una base **PostgreSQL** (plan Free) y copia su
   *Internal Database URL*.
3. Crea un **Web Service** desde el repositorio:
   - Runtime: Node · Build Command: `npm install` · Start Command: `npm start`
   - Health Check Path: `/api/health`
   - Si el código vive en una subcarpeta del repo, pon esa carpeta en *Root Directory*.
4. En *Environment* define las variables:
   - `DATABASE_URL`: la URL interna de la base PostgreSQL de Render.
   - `DEMO_PASSWORD`: contraseña de las cuentas demo (todas comparten la misma;
     sin esta variable no se crean cuentas y el log lo avisa).
   - `JWT_SECRET`: un secreto largo aleatorio (por ejemplo 64 caracteres hex).
   - `SHOW_OTP_ON_SCREEN`: `true` solo para pruebas (muestra el código OTP en
     pantalla); ponlo en `false` para uso real.
   - `NODE_ENV`: `production`
5. Despliega. Al arrancar se crean las tablas y se siembran los datos ficticios.
   La pantalla de acceso lista las cuentas demo por rol (administradora Valeria
   Montes, director médico, 5 odontólogos, recepción, asistentes, finanzas,
   inventario y paciente).

> Límites del plan gratis de Render: el servicio web se duerme tras inactividad
> y tarda ~1 minuto en despertar; la base PostgreSQL gratuita vence a los 30 días
> si no se actualiza a un plan de pago.

## Desarrollo local

```bash
npm install
node test-local.js   # pruebas con PostgreSQL en memoria (pg-mem), sin base real
```

Para correrlo con una base real: define `DATABASE_URL`, `DEMO_PASSWORD` y
`JWT_SECRET` y ejecuta `npm start`.

## Seguridad

- Ninguna contraseña ni secreto vive en el código: todo va por variables de entorno.
- Contraseñas con hash PBKDF2 y sal por usuario; OTP de 6 dígitos válido 5 minutos
  (solo se guarda su hash); JWT de 30 minutos; bloqueo de 15 minutos tras
  5 intentos fallidos; permisos por rol validados en el servidor; auditoría de
  accesos y acciones sensibles. El portal del paciente solo ve su información.
