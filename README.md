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
reportes CSV, configuración del centro, auditoría y gestión de
personal/odontólogos desde la app.

WhatsApp real, DICOM, CFDI y agentes de IA quedan marcados como **integración
futura**: no se simulan servicios externos. Todos los datos son ficticios.

## Personal / Odontólogos

En base limpia (`SEED_DEMO=false`) solo existe la administradora inicial.
Entra con ella y abre **Personal / Odontólogos** (visible para administradora
y director médico) para agregar odontólogos y demás personal: nombre, correo,
rol, especialidad y cédula profesional (odontólogos/director), contraseña
inicial (mínimo 10 caracteres, con letra y número o símbolo) y, para cuentas de paciente, el paciente
vinculado. Desde ahí también se edita nombre/rol/especialidad/cédula/estatus,
se desactiva o reactiva una cuenta (las desactivadas no pueden iniciar
sesión ni aparecen en selectores) y, solo como administradora, se restablece
la contraseña. Un director no puede crear ni modificar cuentas de
administración, y no se puede dejar el centro sin administradora activa.

Los selectores de odontólogo de Agenda y de presupuestos se llenan con los
odontólogos activos reales; el director médico también aparece porque puede
atender. En modo demo las 14 cuentas ficticias se resincronizan al reiniciar;
en modo limpio la administradora inicial solo se crea si no existe, para no
revertir cambios ni contraseñas restablecidas desde la app.

## Despliegue en Render (gratis)

1. Sube esta carpeta a un repositorio nuevo de GitHub.
2. Base de datos PostgreSQL en Render. Ojo: el plan gratuito de Render solo
   permite **una base activa por cuenta**. Si ya tienes una (por ejemplo la
   de Almina, `almina-db`), no crees otra: reutiliza esa misma base y aísla
   esta app en su propio esquema con `DB_SCHEMA=dental` (ver paso 4); sus
   tablas quedan separadas y no se mezclan con las de la otra app. Si no
   tienes base, crea una **PostgreSQL** (plan Free) y copia su
   *Internal Database URL*.
3. Crea un **Web Service** desde el repositorio:
   - Runtime: Node · Build Command: `npm install` · Start Command: `npm start`
   - Health Check Path: `/api/health`
   - Si el código vive en una subcarpeta del repo, pon esa carpeta en *Root Directory*.
4. En *Environment* define las variables:
   - `DATABASE_URL`: la URL interna de la base PostgreSQL de Render (si
     compartes la base de Almina, vincula esa misma base, `almina-db`).
   - `DB_SCHEMA`: `dental` para compartir una base existente sin mezclar
     tablas: al arrancar se crea el esquema `dental` si no existe y todas
     las consultas operan dentro de él (`search_path` por conexión).
     Déjala sin definir si esta app tiene su propia base.
   - `DEMO_PASSWORD`: contraseña de las cuentas demo (todas comparten la misma;
     sin esta variable no se crean cuentas y el log lo avisa).
   - `JWT_SECRET`: un secreto largo aleatorio (por ejemplo 64 caracteres hex).
   - `SHOW_OTP_ON_SCREEN`: `true` solo para pruebas (muestra el código OTP en
     pantalla); ponlo en `false` para uso real.
   - `SEED_DEMO`: sin definir o `true` siembra los datos ficticios y las
     14 cuentas demo. `false` deja la base **limpia y vacía**, sin pacientes
     ni cuentas demo: solo la administradora inicial
     (`valeria@centro.example`, contraseña desde `DEMO_PASSWORD`) y la
     configuración básica del centro, para empezar de cero.
   - `RESET_DENTAL_DB`: limpieza única, ver abajo. Déjala sin definir o en
     `false` en operación normal.
   - `NODE_ENV`: `production`
5. Despliega. Al arrancar se crean las tablas y se siembran los datos ficticios.
   La pantalla de acceso lista las cuentas demo por rol (administradora Valeria
   Montes, director médico, 5 odontólogos, recepción, asistentes, finanzas,
   inventario y paciente).

### Dejar Dental limpio y vacío (sin datos de demostración)

Para formatear solo Dental sin tocar otra app que comparta la base
(por ejemplo Almina en `public`):

1. Define `DB_SCHEMA=dental`, `SEED_DEMO=false` y `RESET_DENTAL_DB=true`,
   y redespliega/reinicia una vez. Al arrancar se elimina **solo** el
   esquema `dental` (`DROP SCHEMA IF EXISTS "dental" CASCADE`), se recrea,
   se migran las tablas vacías y, por `SEED_DEMO=false`, no se siembra
   ningún dato demo: queda solo la administradora inicial
   `valeria@centro.example` (contraseña desde `DEMO_PASSWORD`) y la
   configuración básica del centro.
2. **Quita `RESET_DENTAL_DB` (o ponla en `false`) en cuanto termine ese
   arranque.** Si se queda en `true`, cada reinicio vuelve a borrar el
   esquema de Dental. Deja `SEED_DEMO=false` para que no vuelva la demo.
3. Seguridad: sin `DB_SCHEMA` definido, `RESET_DENTAL_DB=true` **no borra
   nada** (avisa en logs), y tampoco borra esquemas protegidos como
   `public`. `SEED_DEMO=false` por sí solo no borra datos existentes:
   solo evita sembrar la demo; el borrado lo hace el reset de un solo uso.

> Límites del plan gratis de Render: el servicio web se duerme tras inactividad
> y tarda ~1 minuto en despertar; la base PostgreSQL gratuita vence a los 30 días
> si no se actualiza a un plan de pago.

## Desarrollo local

```bash
npm install
node test-local.js   # pruebas con PostgreSQL en memoria (pg-mem), sin base real
```

Para correrlo con una base real: define `DATABASE_URL`, `DEMO_PASSWORD` y
`JWT_SECRET` y ejecuta `npm start`. Agrega `DB_SCHEMA=dental` si la base se
comparte con otra app y quieres las tablas de Dental en su propio esquema.

## Seguridad

- Ninguna contraseña ni secreto vive en el código: todo va por variables de entorno.
- Contraseñas con hash PBKDF2 y sal por usuario; OTP de 6 dígitos válido 5 minutos
  (solo se guarda su hash); JWT de 30 minutos; bloqueo de 15 minutos tras
  5 intentos fallidos; permisos por rol validados en el servidor; auditoría de
  accesos y acciones sensibles. El portal del paciente solo ve su información.

## Identidad visual (Luxury Minimalism / Editorial)

Página principal pública con hero de pantalla completa («El arte de
transformar sonrisas»), navegación transparente que pasa a marfil con
desenfoque, secciones de clínica, tratamientos, tecnología con modelo
dental demostrativo ilustrativo, antes/después con imágenes de
demostración identificadas, experiencia orientativa «Descubre tu próxima
sonrisa», cinco especialistas, acceso/portal y contacto, más el asistente
DÍANA con respuestas frecuentes locales (sin IA conectada). La misma
identidad —blanco porcelana, marfil, beige arena, dorado champaña,
verde oliva y verde bosque, serif editorial en títulos— se aplica a todos
los módulos internos. Sin fuentes ni imágenes externas bloqueantes;
WhatsApp, correo, IA y 3D clínico quedan pendientes de conexión y no se
simulan como operativos.

## Instalación y ejecución local
```bash
npm install
cp .env.example .env      # completa DATABASE_URL, JWT_SECRET, DEMO_PASSWORD
npm run dev               # http://localhost:3000
```
Requiere Node ≥ 20 y PostgreSQL. Variables en `.env.example` (nunca subas `.env`).

## Pruebas
`npm test` (unitarias + integración con pg-mem), `npm run check` (sintaxis). CI: `.github/workflows/ci.yml`.

## Seguridad y documentación
Cabeceras de seguridad, HTTPS forzado en producción, límite de intentos de acceso, política de contraseñas, auditoría sin datos personales. Detalle, riesgos pendientes, arquitectura, respaldo/recuperación y roadmap en la carpeta [`docs/`](docs/). `GET /api/health` (vivo) y `GET /api/health/ready` (base de datos).

## WhatsApp Cloud API (recordatorios y confirmaciones)
Envíos y eventos reales de Meta; no existe modo simulado.
1. En Meta crea la plantilla (idioma `es_MX`, categoría Utilidad) con 4 variables en el cuerpo: `{{1}}` paciente, `{{2}}` fecha, `{{3}}` hora, `{{4}}` odontólogo, y dos botones de respuesta rápida: **Confirmar** y **Reagendar**.
2. Define en Render las variables `WHATSAPP_API_VERSION`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_TEMPLATE_REMINDER` (y, recomendado, `WHATSAPP_APP_SECRET`; opcional `WHATSAPP_PUBLIC_NUMBER` para el enlace wa.me).
3. En Meta configura el webhook: `https://<tu-dominio>/api/whatsapp/webhook`, con tu `WHATSAPP_VERIFY_TOKEN`, y suscríbete al campo `messages`.
4. En **Agenda**: botón "Enviar recordatorio WhatsApp" por cita y "Enviar recordatorios (citas en las próximas 24 h)". Estados: Enviado, Entregado, Leído, Confirmada por WhatsApp, Solicitó reagendar por WhatsApp o el error exacto de Meta. Con `WHATSAPP_AUTO_REMINDERS=true` el servidor revisa cada 15 minutos y envía automáticamente los recordatorios de citas en las próximas 24 h aún sin enviar (en Render gratis, si el servicio duerme, se envían al despertar).
5. **Publica la app de Meta** (modo Live) antes de uso real: con la app sin publicar, Meta solo entrega webhooks de prueba del panel, así que los estados Entregado/Leído y los botones de pacientes reales pueden no llegar nunca (la cita se queda en "Enviado" aunque el mensaje sí se entregó). Al tocar un botón, el sistema marca Leído + Confirmada/Reagendar por WhatsApp aunque el estado de entrega se haya perdido.
6. **Token permanente para producción**: el token temporal de "API Setup" vence en ~24 h (Meta responde HTTP 401 al enviar). Para producción genera un token permanente de **usuario del sistema** (Meta Business Settings → Usuarios del sistema → generar token con permisos `whatsapp_business_messaging` y `whatsapp_business_management` sobre la app/WABA) y cárgalo directo en Render como `WHATSAPP_ACCESS_TOKEN`, sin pasarlo por chat ni archivos. Nunca guardes el token en el repo.
7. **Suscribe la WABA a la app**: configurar el webhook y publicar la app no basta; la cuenta de WhatsApp (WABA) debe estar suscrita a la app (`POST /<WABA_ID>/subscribed_apps` con el token de la app, verificable con `GET /<WABA_ID>/subscribed_apps`). Sin esa suscripción el envío sale, pero Meta nunca entrega Entregado/Leído ni los botones y la agenda se queda en "Enviado" (diagnosticado y corregido el 16 dic 2026). Revisar esta suscripción tras cualquier cambio de app, WABA o número.
Los datos de la cita (teléfono, fecha, hora, odontólogo) salen de la base de datos; el teléfono del cliente solo se usa si el paciente no tiene uno registrado.

## Expediente clínico unificado (demo, Fase 2)

Expediente por paciente en 6 pasos guardados por separado: privacidad,
identificación/historia, odontograma Dx/Tx, plan/presupuesto generado desde
los Tx, consentimiento con firma dibujada y cobros con saldo corrido, más
consultas por visita, catálogo demo de tratamientos con precios editables,
recibo por abono y documento unificado imprimible/PDF. Permisos por rol:
recepción no ve historia clínica, finanzas no ve notas clínicas y el paciente
solo ve lo suyo. Textos y precios de demostración: revisar con la clínica
antes de uso real.
