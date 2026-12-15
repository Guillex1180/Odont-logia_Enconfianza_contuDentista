// Prueba local SIN Postgres real: usa pg-mem (solo dev, no se despliega).
// Uso: node test-local.js
const { newDb } = require('pg-mem');
const db = newDb();
const pgMem = db.adapters.createPg();
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...args) { if (req === 'pg') return pgMem; return origLoad.call(this, req, ...args); };

const TEST_PASSWORD = 'clave-de-prueba-local';
process.env.DEMO_PASSWORD = TEST_PASSWORD;
process.env.JWT_SECRET = 'secreto-de-prueba-local';
process.env.SHOW_OTP_ON_SCREEN = 'true';
process.env.RATE_LIMIT_AUTH_MAX = '10000'; // el limitador se prueba aparte (test-unit.js)
// Esquema propio, como al compartir la base gratuita de Almina en Render.
// Nota: pg-mem acepta CREATE SCHEMA pero ignora search_path (las tablas
// caen en public solo dentro de esta prueba); en PostgreSQL real el
// parámetro de arranque `options: -c search_path=dental,public` se aplica
// a cada conexión del pool y las tablas sí quedan en el esquema dental.
process.env.DB_SCHEMA = 'dental';
process.env.PORT = '3107';

require('./server/index.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await sleep(1800);
  const base = 'http://localhost:3107';
  const j = async (p, o = {}) => {
    const r = await fetch(base + p, {
      headers: { 'Content-Type': 'application/json',
        ...(o.token ? { Authorization: 'Bearer ' + o.token } : {}) },
      method: o.method || 'GET',
      body: o.body ? JSON.stringify(o.body) : undefined,
    });
    const text = await r.text();
    let d; try { d = JSON.parse(text); } catch { d = text; }
    return { status: r.status, d };
  };
  const results = [];
  const check = (name, ok, extra = '') => {
    results.push(ok); console.log(`${ok ? 'OK  ' : 'FALLO'} ${name} ${extra}`);
  };
  async function login(email, password = TEST_PASSWORD) {
    const r = await j('/api/auth/login', { method: 'POST', body: { email, password } });
    if (!r.d.test_code) throw new Error('sin OTP en pantalla para ' + email);
    const v = await j('/api/auth/verify', { method: 'POST', body: { email, code: r.d.test_code } });
    return v.d.token;
  }
  try {
    let r = await j('/api/health');
    check('health', r.status === 200 && r.d.ok);
    r = await j('/api/auth/login', { method: 'POST', body: { email: 'valeria@centro.example', password: 'mala' } });
    check('login rechaza contraseña mala', r.status === 401);
    r = await j('/api/auth/login', { method: 'POST', body: { email: 'valeria@centro.example', password: TEST_PASSWORD } });
    check('login correcto pide OTP con código en pantalla (modo pruebas)', r.status === 200 && r.d.otp_required && !!r.d.test_code);
    r = await j('/api/auth/verify', { method: 'POST', body: { email: 'valeria@centro.example', code: '000000' } });
    check('OTP incorrecto rechazado', r.status === 401);
    const admin = await login('valeria@centro.example');
    check('OTP correcto crea sesión JWT (administradora)', !!admin);
    r = await j('/api/dashboard', { token: admin });
    check('dashboard con KPIs', r.status === 200 && r.d.pacientes === 50, `pacientes=${r.d.pacientes} citas_hoy=${r.d.citas_hoy}`);
    r = await j('/api/patients', { token: admin });
    check('50 pacientes ficticios', r.status === 200 && r.d.length === 50, `n=${r.d.length}`);
    const patientId = r.d[0].id;
    r = await j(`/api/patients/${patientId}`, { token: admin });
    check('expediente con notas, hallazgos y presupuestos',
      r.status === 200 && Array.isArray(r.d.notes) && Array.isArray(r.d.findings) && Array.isArray(r.d.budgets));
    // Agenda sin traslape
    const start = new Date(Date.now() + 10 * 86400e3); start.setHours(10, 0, 0, 0);
    const end = new Date(start.getTime() + 45 * 60e3);
    const appt = { patient_id: patientId, dentist: 'Dra. Camila Fuentes', office: 'Consultorio 1',
      starts_at: start.toISOString(), ends_at: end.toISOString(), reason: 'Prueba' };
    r = await j('/api/appointments', { token: admin, method: 'POST', body: appt });
    check('cita creada', r.status === 201);
    r = await j('/api/appointments', { token: admin, method: 'POST', body: appt });
    check('agenda rechaza traslape', r.status === 409);
    // Odontograma
    r = await j(`/api/patients/${patientId}/findings`, { token: admin, method: 'POST',
      body: { tooth: '46', surface: 'Oclusal', condition: 'Caries', observation: 'Prueba local' } });
    check('hallazgo de odontograma registrado', r.status === 201 && r.d.tooth === '46');
    // Presupuesto imprimible y pago
    r = await j('/api/budgets', { token: admin, method: 'POST',
      body: { patient_id: patientId, concept: 'Corona de zirconia', amount: 10000, discount: 1000 } });
    check('presupuesto creado con folio', r.status === 201 && /^PRES-\d{4}$/.test(r.d.folio), r.d.folio);
    const budgetId = r.d.id;
    r = await j(`/api/budgets/${budgetId}/payments`, { token: admin, method: 'POST', body: { amount: 4500, method: 'Tarjeta' } });
    check('pago registrado', r.status === 201);
    r = await j(`/api/budgets/${budgetId}/print`, { token: admin });
    check('presupuesto imprimible con folio, total, pagado, saldo y firmas',
      r.status === 200 && typeof r.d === 'string' && r.d.includes('PRES-') &&
      r.d.includes('9,000.00') && r.d.includes('4,500.00') && r.d.includes('Firma del paciente'));
    // Permisos por rol
    const reception = await login('recepcion1@centro.example');
    r = await j(`/api/patients/${patientId}/findings`, { token: reception, method: 'POST',
      body: { tooth: '11', surface: 'Mesial', condition: 'Caries' } });
    check('recepción NO puede registrar hallazgos clínicos', r.status === 403);
    r = await j('/api/dashboard', { token: reception });
    check('recepción sí ve el panel', r.status === 200);
    const patient = await login('paciente@centro.example');
    r = await j('/api/portal', { token: patient });
    check('portal del paciente solo con su información',
      r.status === 200 && r.d.patient && r.d.appointments.every(a => a.patient_id === r.d.patient.id));
    r = await j('/api/patients', { token: patient });
    check('paciente NO puede ver la lista de pacientes', r.status === 403);
    r = await j('/api/reports/pacientes.csv', { token: admin });
    check('reporte CSV', r.status === 200 && typeof r.d === 'string' && r.d.includes('name'));
    r = await j('/api/audit', { token: admin });
    check('auditoría registra acciones', r.status === 200 && r.d.length > 0);
    // ---- Validaciones y seguridad (fase 2 y 3) ----
    r = await j('/api/health');
    check('cabeceras de seguridad y sin x-powered-by', await (async () => {
      const h = (await fetch(base + '/api/health')).headers;
      return h.get('x-content-type-options') === 'nosniff' && h.get('x-frame-options') === 'DENY' &&
        h.get('cache-control') === 'no-store' && !h.get('x-powered-by');
    })());
    const pBody = { name: 'Paciente Ficticio Uno', email: 'ficticio1@example.com', phone: '55 1234 5678', birth_date: '1990-05-17' };
    r = await j('/api/patients', { token: admin, method: 'POST', body: pBody });
    check('paciente válido creado', r.status === 201 && r.d.birth_date !== undefined);
    const newPatientId = r.d.id;
    r = await j('/api/patients', { token: admin, method: 'POST', body: pBody });
    check('paciente duplicado rechazado (409)', r.status === 409 && r.d.duplicate_of === newPatientId);
    r = await j('/api/patients', { token: admin, method: 'POST', body: { ...pBody, confirm_duplicate: true } });
    check('duplicado confirmado explícitamente se permite', r.status === 201);
    r = await j('/api/patients', { token: admin, method: 'POST', body: { name: 'Otro', email: 'malo' } });
    check('correo inválido rechazado', r.status === 400 && /Correo/.test(r.d.error));
    r = await j('/api/patients', { token: admin, method: 'POST', body: { name: 'Otro', phone: 'abc' } });
    check('teléfono inválido rechazado', r.status === 400 && /Teléfono/.test(r.d.error));
    r = await j('/api/patients', { token: admin, method: 'POST', body: { name: 'Otro', birth_date: '2999-01-01' } });
    check('fecha de nacimiento futura rechazada', r.status === 400);
    r = await j('/api/patients', { token: admin, method: 'POST', body: { name: '  ' } });
    check('nombre obligatorio', r.status === 400);
    r = await j('/api/patients?limit=5&offset=0', { token: admin });
    check('paginación de pacientes', r.status === 200 && r.d.length === 5);
    r = await j(`/api/patients/${patientId}/images`, { token: admin, method: 'POST', body: { kind: 'Foto', filename: 'virus.exe' } });
    check('archivo con extensión no permitida rechazado', r.status === 400);
    r = await j(`/api/patients/${patientId}/images`, { token: admin, method: 'POST', body: { kind: 'Foto', filename: '../../etc/passwd.jpg' } });
    check('nombre de archivo con ruta rechazado', r.status === 400);
    r = await j(`/api/patients/${patientId}/images`, { token: admin, method: 'POST', body: { kind: 'Radiografía', filename: 'rx-46.png' } });
    check('imagen válida registrada', r.status === 201);
    r = await j(`/api/patients/999999/notes`, { token: admin, method: 'POST', body: { title: 'x' } });
    check('nota en paciente inexistente → 404 (no 500)', r.status === 404);
    r = await j(`/api/patients/${patientId}/findings`, { token: admin, method: 'POST', body: { tooth: '99', condition: 'Caries' } });
    check('pieza dental fuera de notación FDI rechazada', r.status === 400);
    r = await j('/api/appointments', { token: admin, method: 'POST', body: { ...appt, starts_at: 'no-fecha', ends_at: 'x' } });
    check('fecha de cita inválida rechazada', r.status === 400);
    r = await j('/api/appointments', { token: admin, method: 'POST', body: { ...appt, patient_id: 999999,
      starts_at: new Date(start.getTime() + 86400e3).toISOString(), ends_at: new Date(end.getTime() + 86400e3).toISOString() } });
    check('cita con paciente inexistente rechazada', r.status === 404);
    const apptList = await j('/api/appointments', { token: admin });
    r = await j(`/api/appointments/${apptList.d[0].id}`, { token: admin, method: 'PATCH', body: { status: 'Inventado' } });
    check('estatus de cita inválido rechazado', r.status === 400);
    r = await j(`/api/appointments/${apptList.d[0].id}`, { token: admin, method: 'PATCH', body: { status: 'Atendida' } });
    check('estatus de cita válido actualizado', r.status === 200 && r.d.status === 'Atendida');
    r = await j('/api/budgets', { token: admin, method: 'POST', body: { patient_id: patientId, concept: 'X', amount: 100, discount: 500 } });
    check('descuento mayor al importe rechazado', r.status === 400);
    r = await j('/api/budgets', { token: admin, method: 'POST', body: { patient_id: patientId, concept: 'X', amount: 10.555 } });
    check('importe con más de 2 decimales rechazado', r.status === 400);
    r = await j(`/api/budgets/${budgetId}/payments`, { token: admin, method: 'POST', body: { amount: 999999 } });
    check('pago mayor al saldo rechazado', r.status === 400 && /saldo/.test(r.d.error));
    r = await j(`/api/budgets/${budgetId}/payments`, { token: admin, method: 'POST', body: { amount: -5 } });
    check('pago negativo rechazado', r.status === 400);
    r = await j(`/api/budgets/${budgetId}/payments`, { token: admin, method: 'POST', body: { amount: 10, method: 'Bitcoin' } });
    check('método de pago inválido rechazado', r.status === 400);
    r = await j('/api/budgets/999999/payments', { token: admin, method: 'POST', body: { amount: 10 } });
    check('pago a presupuesto inexistente → 404', r.status === 404);
    r = await j('/api/inventory', { token: admin, method: 'POST', body: { name: 'Guantes', stock: -3 } });
    check('inventario con existencia negativa rechazado', r.status === 400);
    r = await j('/api/staff', { token: admin, method: 'POST', body: { name: 'Débil', email: 'debil@centro.example', role: 'dentist', password: 'abcdefghij' } });
    check('contraseña sin número ni símbolo rechazada', r.status === 400);
    r = await j('/api/audit', { token: admin });
    check('auditoría registra consulta de expediente sin nombres de pacientes',
      r.d.some(a => a.action === 'expediente_consultado') &&
      !r.d.some(a => a.action === 'paciente_creado' && /Ficticio/.test(a.details || '')));
    r = await j('/api/reports/pacientes.csv', { token: admin });
    check('CSV sin respuestas de error', r.status === 200);
    r = await j('/');
    check('frontend servido', r.status === 200 && String(r.d).includes('Dental Intelligence'));

    // --- Personal / Odontólogos ---
    r = await j('/api/staff', { token: admin });
    check('admin lista personal sin hashes',
      r.status === 200 && r.d.length >= 14 &&
      r.d.every(u => !('password_hash' in u) && !('password_salt' in u)));
    r = await j('/api/staff', { token: admin, method: 'POST', body: {
      name: 'Dra. Prueba Nueva', email: 'nueva@centro.example', role: 'dentist',
      specialty: 'Odontopediatría', license: '12345678', password: TEST_PASSWORD } });
    check('admin crea odontóloga con especialidad y cédula',
      r.status === 201 && r.d.specialty === 'Odontopediatría' &&
      r.d.license === '12345678' && r.d.active === true && !('password_hash' in r.d));
    const newDentistId = r.d.id;
    const newDentist = await login('nueva@centro.example');
    check('la odontóloga creada puede iniciar sesión', !!newDentist);
    r = await j('/api/staff', { token: reception, method: 'POST', body: {
      name: 'X', email: 'x@centro.example', role: 'dentist', password: TEST_PASSWORD } });
    check('recepción NO puede crear personal', r.status === 403);
    r = await j('/api/staff', { token: admin, method: 'POST', body: {
      name: 'Duplicada', email: 'nueva@centro.example', role: 'dentist', password: TEST_PASSWORD } });
    check('correo duplicado rechazado', r.status === 409);
    r = await j('/api/staff', { token: admin, method: 'POST', body: {
      name: 'Malo', email: 'no-es-correo', role: 'dentist', password: TEST_PASSWORD } });
    check('correo inválido rechazado', r.status === 400);
    r = await j('/api/staff', { token: admin, method: 'POST', body: {
      name: 'Corta', email: 'corta@centro.example', role: 'dentist', password: '123' } });
    check('contraseña corta rechazada', r.status === 400);
    r = await j('/api/dentists', { token: reception });
    check('selector: odontólogos activos reales (incluye la creada y al director)',
      r.status === 200 && r.d.some(d => d.name === 'Dra. Prueba Nueva') &&
      r.d.some(d => d.role === 'director') && r.d.every(d => d.active !== false));
    const start2 = new Date(Date.now() + 11 * 86400e3); start2.setHours(10, 0, 0, 0);
    r = await j('/api/appointments', { token: reception, method: 'POST', body: {
      patient_id: patientId, dentist: 'Dra. Prueba Nueva', office: 'Consultorio 2',
      starts_at: start2.toISOString(), ends_at: new Date(start2.getTime() + 45 * 60e3).toISOString(),
      reason: 'Primera cita' } });
    check('agenda puede agendar con la odontóloga creada', r.status === 201);
    r = await j('/api/appointments', { token: reception, method: 'POST', body: {
      patient_id: patientId, dentist: 'Dr. Inexistente', office: 'Consultorio 3',
      starts_at: start2.toISOString(), ends_at: new Date(start2.getTime() + 45 * 60e3).toISOString() } });
    check('agenda rechaza odontólogo que no es personal activo', r.status === 400);
    r = await j(`/api/staff/${newDentistId}`, { token: admin, method: 'PATCH',
      body: { specialty: 'Ortodoncia' } });
    check('editar especialidad de la odontóloga', r.status === 200 && r.d.specialty === 'Ortodoncia');
    const adminId = (await j('/api/staff', { token: admin })).d
      .find(u => u.email === 'valeria@centro.example').id;
    r = await j(`/api/staff/${adminId}/deactivate`, { token: admin, method: 'POST', body: {} });
    check('no se puede desactivar la propia cuenta administradora', r.status === 400);
    r = await j(`/api/staff/${newDentistId}/deactivate`, { token: admin, method: 'POST', body: {} });
    check('desactivar odontóloga', r.status === 200 && r.d.active === false);
    r = await j('/api/auth/login', { method: 'POST',
      body: { email: 'nueva@centro.example', password: TEST_PASSWORD } });
    check('cuenta desactivada NO puede iniciar sesión', r.status === 403);
    r = await j('/api/dentists', { token: admin });
    check('desactivada sale del selector de odontólogos',
      r.status === 200 && !r.d.some(d => d.name === 'Dra. Prueba Nueva'));
    const director = await login('director@centro.example');
    r = await j(`/api/staff/${newDentistId}/reset-password`, { token: director, method: 'POST',
      body: { password: 'otra-clave-123' } });
    check('director NO puede restablecer contraseñas (solo admin)', r.status === 403);
    r = await j(`/api/staff/${newDentistId}/reactivate`, { token: admin, method: 'POST', body: {} });
    check('reactivar odontóloga', r.status === 200 && r.d.active === true);
    r = await j(`/api/staff/${newDentistId}/reset-password`, { token: admin, method: 'POST',
      body: { password: 'clave-nueva-456' } });
    check('admin restablece contraseña', r.status === 200 && r.d.ok);
    const relogin = await login('nueva@centro.example', 'clave-nueva-456');
    check('login con la contraseña restablecida', !!relogin);
    r = await j('/api/audit', { token: admin });
    check('auditoría de personal sin contraseñas',
      r.status === 200 && r.d.some(a => a.action === 'personal_creado') &&
      r.d.some(a => a.action === 'personal_desactivado') &&
      !JSON.stringify(r.d).includes('clave-nueva-456'));

    // Esquema propio (DB_SCHEMA=dental): la app arrancó y respondió con el
    // esquema definido (toda la suite corrió así) y el esquema se creó.
    const dbModule = require('./server/db');
    let schemaCreated = false;
    try { schemaCreated = !!db.getSchema('dental'); } catch { schemaCreated = false; }
    check('DB_SCHEMA=dental activo y esquema creado al arrancar',
      dbModule.DB_SCHEMA === 'dental' && schemaCreated);
    let invalidRejected = false;
    try { dbModule.parseDbSchema('dental; DROP TABLE users'); } catch { invalidRejected = true; }
    check('DB_SCHEMA inválido se rechaza (anti-inyección) y vacío = esquema por defecto',
      invalidRejected && dbModule.parseDbSchema('') === null && dbModule.parseDbSchema(undefined) === null);

    // --- Limpieza única (RESET_DENTAL_DB) y modo vacío (SEED_DEMO=false) ---
    // Limitación pg-mem: no soporta DROP SCHEMA ni search_path, así que el
    // borrado físico del esquema no se puede ejecutar aquí; se prueba con un
    // pool simulado que registra el SQL exacto que se enviaría a PostgreSQL
    // real, más la decisión de seguridad. La secuencia limpia completa
    // (tablas vacías + solo administradora) sí se prueba abajo sobre las
    // tablas reales de pg-mem, vaciándolas a mano como haría el DROP SCHEMA.
    const seedModule = require('./server/seed');
    check('SEED_DEMO solo se apaga con "false"',
      seedModule.seedDemoEnabled(undefined) && seedModule.seedDemoEnabled('true') &&
      !seedModule.seedDemoEnabled('false') && !seedModule.seedDemoEnabled(' False '));
    const fakePool = () => { const queries = [];
      return { queries, query: async sql => { queries.push(sql); return { rows: [] }; } }; };
    const quiet = { log() {}, warn() {}, error() {} };
    let fake = fakePool();
    let decision = await dbModule.resetSchemaIfRequested({
      db: fake, env: { RESET_DENTAL_DB: 'true', DB_SCHEMA: 'dental' }, logger: quiet });
    check('RESET_DENTAL_DB=true con DB_SCHEMA=dental elimina y recrea solo ese esquema',
      decision.action === 'drop' &&
      fake.queries[0] === 'DROP SCHEMA IF EXISTS "dental" CASCADE' &&
      fake.queries[1] === 'CREATE SCHEMA IF NOT EXISTS "dental"' &&
      fake.queries.length === 2);
    fake = fakePool();
    decision = await dbModule.resetSchemaIfRequested({
      db: fake, env: { RESET_DENTAL_DB: 'true' }, logger: quiet });
    check('RESET_DENTAL_DB=true SIN DB_SCHEMA no borra nada',
      decision.action === 'refuse' && fake.queries.length === 0);
    fake = fakePool();
    decision = await dbModule.resetSchemaIfRequested({
      db: fake, env: { RESET_DENTAL_DB: 'true', DB_SCHEMA: 'public' }, logger: quiet });
    check('RESET_DENTAL_DB=true con DB_SCHEMA=public se rechaza (protege Almina)',
      decision.action === 'refuse' && fake.queries.length === 0);
    fake = fakePool();
    decision = await dbModule.resetSchemaIfRequested({
      db: fake, env: { DB_SCHEMA: 'dental' }, logger: quiet });
    check('sin RESET_DENTAL_DB no se borra nada al arrancar',
      decision.action === 'off' && fake.queries.length === 0);

    // Secuencia limpia completa: se vacían las tablas (equivalente local al
    // DROP SCHEMA + migración, ver limitación pg-mem arriba; no se vuelve a
    // llamar migrate() porque pg-mem falla al re-ejecutar CREATE TABLE IF
    // NOT EXISTS sobre tablas existentes, cosa que en PostgreSQL real es
    // inocua) y se siembra con SEED_DEMO=false.
    await dbModule.pool.query('DELETE FROM patients'); // cascada: citas, presupuestos, etc.
    await dbModule.pool.query('DELETE FROM inventory');
    await dbModule.pool.query('DELETE FROM users');
    await dbModule.pool.query('DELETE FROM otp_challenges');
    await dbModule.pool.query('DELETE FROM audit_log');
    process.env.SEED_DEMO = 'false';
    await seedModule.seed();
    const counts = {};
    for (const t of ['patients', 'appointments', 'budgets', 'inventory', 'users', 'settings']) {
      counts[t] = (await dbModule.pool.query(`SELECT COUNT(*)::int AS n FROM ${t}`)).rows[0].n;
    }
    const adminRow = (await dbModule.pool.query(
      "SELECT email, role FROM users WHERE email='valeria@centro.example'")).rows[0];
    check('SEED_DEMO=false: sin pacientes/citas/presupuestos/inventario demo',
      counts.patients === 0 && counts.appointments === 0 &&
      counts.budgets === 0 && counts.inventory === 0,
      JSON.stringify(counts));
    check('SEED_DEMO=false: solo la administradora inicial y configuración básica',
      counts.users === 1 && counts.settings === 1 &&
      adminRow && adminRow.role === 'admin');
    const cleanAdmin = await login('valeria@centro.example');
    r = await j('/api/dashboard', { token: cleanAdmin });
    check('base limpia utilizable: la administradora entra y el panel está en cero',
      !!cleanAdmin && r.status === 200 && r.d.pacientes === 0 && r.d.citas_hoy === 0);
    delete process.env.SEED_DEMO;
    const fails = results.filter(x => !x).length;
    console.log(fails === 0 ? '\nTODAS LAS PRUEBAS PASARON' : `\n${fails} PRUEBAS FALLARON`);
    process.exit(fails === 0 ? 0 : 1);
  } catch (e) { console.error('Error en pruebas:', e); process.exit(1); }
})();
