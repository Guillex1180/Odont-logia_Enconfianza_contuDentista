// Dental Intelligence 2027 — Centro Odontológico (un solo centro).
// Node.js + Express + PostgreSQL. Sin planes comerciales ni SaaS.
// Secretos solo por variables de entorno: DATABASE_URL, DEMO_PASSWORD, JWT_SECRET.
// DB_SCHEMA=dental (opcional) aísla las tablas en un esquema propio si la
// base se comparte con otra app (ej. la base gratuita de Almina en Render).
// SEED_DEMO=false deja la base vacía sin datos demo (solo administradora
// inicial); RESET_DENTAL_DB=true limpia una vez solo el esquema de Dental
// (quitar la variable después de usarla). Ver seed.js y db.js.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const jwt = require('jsonwebtoken');
const { pool, migrate, audit } = require('./db');
const { seed, hashPassword } = require('./seed');
const V = require('./validators');
const WA = require('./whatsapp');
const { registerRecordRoutes } = require('./record');
const { securityHeaders, forceHttps, rateLimit, wrapAsyncHandlers } = require('./security');

const app = express();
wrapAsyncHandlers(app);
app.set('trust proxy', 1); // Render termina TLS en su proxy
app.disable('x-powered-by');
app.use(forceHttps());
app.use(securityHeaders);
app.use(express.json({ limit: '2mb', verify: (req, res, buf) => {
  // Cuerpo crudo solo para verificar la firma del webhook de Meta.
  if (req.originalUrl.startsWith('/api/whatsapp/webhook')) req.rawBody = buf;
} }));
const authLimiter = rateLimit({
  windowMs: 15 * 60e3, max: Number(process.env.RATE_LIMIT_AUTH_MAX) || 30,
  message: 'Demasiados intentos de acceso. Espera unos minutos e inténtalo de nuevo.' });
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/verify', authLimiter);
app.use(express.static(path.join(__dirname, '..', 'public')));

const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.JWT_SECRET) console.warn('[AVISO] JWT_SECRET no definido: se usa uno efímero; las sesiones se cierran al reiniciar.');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  let payload;
  try { payload = jwt.verify(token, JWT_SECRET); }
  catch { return res.status(401).json({ error: 'Sesión expirada o inválida' }); }
  try {
    // Rol y estatus frescos desde la BD: desactivar o cambiar el rol de una
    // cuenta surte efecto de inmediato, sin esperar a que venza el token.
    const r = await pool.query(
      'SELECT id, email, name, role, specialty, license, patient_id, active FROM users WHERE id=$1',
      [payload.id]);
    const user = r.rows[0];
    if (!user) return res.status(401).json({ error: 'Sesión expirada o inválida' });
    if (user.active === false) return res.status(403).json({ error: 'Cuenta desactivada. Contacta a la administración del centro.' });
    req.user = user;
    next();
  } catch (e) { next(e); }
}
const CLINICAL = ['admin', 'director', 'dentist'];
const STAFF = ['admin', 'director', 'dentist', 'reception', 'assistant', 'finance', 'inventory'];
function requireRoles(...roles) {
  return (req, res, next) => roles.includes(req.user.role)
    ? next() : res.status(403).json({ error: 'Tu rol no tiene permiso para esta acción' });
}
const staffOnly = requireRoles(...STAFF);
// Express 4 no captura errores de handlers async: envolver para que lleguen
// al middleware de error JSON en vez de dejar la petición colgada.
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Agrega `paid` (suma de pagos) a filas de presupuestos.
async function withPaid(budgetRows) {
  if (!budgetRows.length) return budgetRows;
  const r = await pool.query(
    'SELECT budget_id, COALESCE(SUM(amount),0)::float AS paid FROM payments GROUP BY budget_id');
  const map = Object.fromEntries(r.rows.map(x => [x.budget_id, x.paid]));
  budgetRows.forEach(b => { b.paid = map[b.id] || 0; });
  return budgetRows;
}
const clinicalOnly = requireRoles(...CLINICAL);
async function patientExists(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return false;
  return !!(await pool.query('SELECT 1 FROM patients WHERE id=$1', [n])).rows[0];
}
const NO_PATIENT = { error: 'El paciente no existe' };

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'dental-intelligence-centro' }));
// Comprobación de disponibilidad con base de datos (sin datos clínicos).
app.get('/api/health/ready', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, db: 'up' }); }
  catch { res.status(503).json({ ok: false, db: 'down' }); }
});

// ---------- Autenticación con OTP ----------
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  const r = await pool.query('SELECT * FROM users WHERE email=$1', [String(email || '').toLowerCase().trim()]);
  const user = r.rows[0];
  if (!user) return res.status(401).json({ error: 'Correo o contraseña incorrectos' });
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    return res.status(423).json({ error: 'Cuenta bloqueada temporalmente por intentos fallidos' });
  }
  if (hashPassword(String(password || ''), user.password_salt) !== user.password_hash) {
    const attempts = user.failed_attempts + 1;
    const lock = attempts >= 5 ? new Date(Date.now() + 15 * 60e3) : null;
    await pool.query('UPDATE users SET failed_attempts=$1, locked_until=$2 WHERE id=$3', [attempts, lock, user.id]);
    await audit(user.email, req.ip, 'login_fallido', `intento ${attempts}`);
    return res.status(401).json({ error: 'Correo o contraseña incorrectos' });
  }
  if (user.active === false) {
    await audit(user.email, req.ip, 'login_cuenta_desactivada', user.role);
    return res.status(403).json({ error: 'Cuenta desactivada. Contacta a la administración del centro.' });
  }
  await pool.query('UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=$1', [user.id]);
  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  await pool.query('INSERT INTO otp_challenges (email, code_hash, expires_at) VALUES ($1,$2,$3)',
    [user.email, codeHash, new Date(Date.now() + 5 * 60e3)]);
  console.log('[OTP] Código de verificación emitido (válido 5 min)');
  await audit(user.email, req.ip, 'login_otp_emitido', user.role);
  const show = process.env.SHOW_OTP_ON_SCREEN === 'true';
  res.json({ otp_required: true, email: user.email, delivery: show ? 'screen' : 'log',
    ...(show ? { test_code: code } : {}) });
});

app.post('/api/auth/verify', async (req, res) => {
  const { email, code } = req.body || {};
  const r = await pool.query(
    `SELECT * FROM otp_challenges WHERE email=$1 AND used=FALSE AND expires_at > NOW()
     ORDER BY id DESC LIMIT 1`, [String(email || '').toLowerCase().trim()]);
  const challenge = r.rows[0];
  const codeHash = crypto.createHash('sha256').update(String(code || '')).digest('hex');
  if (!challenge || challenge.code_hash !== codeHash) {
    await audit(email, req.ip, 'otp_fallido', null);
    return res.status(401).json({ error: 'Código incorrecto o vencido' });
  }
  await pool.query('UPDATE otp_challenges SET used=TRUE WHERE id=$1', [challenge.id]);
  const u = await pool.query('SELECT * FROM users WHERE email=$1', [challenge.email]);
  const user = u.rows[0];
  if (!user || user.active === false) {
    return res.status(403).json({ error: 'Cuenta desactivada. Contacta a la administración del centro.' });
  }
  const token = jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role,
      specialty: user.specialty, patient_id: user.patient_id },
    JWT_SECRET, { expiresIn: '30m' });
  await audit(user.email, req.ip, 'login_exitoso', user.role);
  res.json({ token, name: user.name, role: user.role, specialty: user.specialty });
});

app.get('/api/auth/accounts', async (req, res) => {
  // Lista pública de cuentas demo para la pantalla de acceso (sin contraseñas).
  const r = await pool.query('SELECT email, name, role, specialty FROM users WHERE COALESCE(active, TRUE) = TRUE ORDER BY id');
  res.json(r.rows);
});


// ---------- Personal / Odontólogos (gestión desde la app) ----------
// Crear/editar/desactivar: admin y director. Restablecer contraseña: solo
// admin. Un director no puede crear ni modificar cuentas admin (evita
// escalada de privilegios). Nunca se devuelve hash ni sal de contraseña.
const ROLES = ['admin', 'director', 'dentist', 'reception', 'assistant', 'finance', 'inventory', 'patient'];
const EMAIL_RE = V.EMAIL_RE;
const STAFF_FIELDS = 'id, email, name, role, specialty, license, patient_id, active, created_at';
const cleanText = (v, max = 160) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};
async function activeAdminCount() {
  const r = await pool.query(
    "SELECT COUNT(*)::int AS n FROM users WHERE role='admin' AND COALESCE(active, TRUE) = TRUE");
  return r.rows[0].n;
}
// Odontólogos que pueden atender: rol dentist activo y también el director
// médico activo (puede atender pacientes además de dirigir).
async function findActiveDentistByName(name) {
  const r = await pool.query(
    `SELECT ${STAFF_FIELDS} FROM users
     WHERE name=$1 AND role IN ('dentist','director') AND COALESCE(active, TRUE) = TRUE
     ORDER BY id LIMIT 1`, [String(name || '').trim()]);
  return r.rows[0] || null;
}

app.get('/api/staff', auth, requireRoles('admin', 'director'), wrap(async (req, res) => {
  const r = await pool.query(`SELECT ${STAFF_FIELDS} FROM users ORDER BY active DESC, role, name`);
  res.json(r.rows);
}));
app.get('/api/dentists', auth, staffOnly, wrap(async (req, res) => {
  const r = await pool.query(
    `SELECT ${STAFF_FIELDS} FROM users
     WHERE role IN ('dentist','director') AND COALESCE(active, TRUE) = TRUE
     ORDER BY name`);
  res.json(r.rows);
}));

function validateStaffBody(body, { requirePassword = false } = {}) {
  const name = cleanText(body.name, 120);
  const role = String(body.role || '').trim();
  if (!name) return { error: 'El nombre es obligatorio' };
  if (!ROLES.includes(role)) return { error: 'Rol no válido' };
  let specialty = cleanText(body.specialty, 120);
  if (role === 'dentist' && !specialty) specialty = 'Odontología general';
  if (role !== 'dentist' && role !== 'director') specialty = specialty || null;
  const license = (role === 'dentist' || role === 'director') ? cleanText(body.license, 40) : null;
  let patientId = null;
  if (role === 'patient') {
    patientId = Number(body.patient_id) || null;
    if (!patientId) return { error: 'Para una cuenta de paciente elige el paciente vinculado' };
  }
  const out = { name, role, specialty, license, patient_id: patientId };
  if (requirePassword || body.password !== undefined) {
    const password = String(body.password || '');
    const pwErr = V.passwordError(password);
    if (pwErr) return { error: pwErr };
    out.password = password;
  }
  return { value: out };
}

app.post('/api/staff', auth, requireRoles('admin', 'director'), wrap(async (req, res) => {
  const body = req.body || {};
  const email = String(body.email || '').toLowerCase().trim();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Correo no válido' });
  const v = validateStaffBody(body, { requirePassword: true });
  if (v.error) return res.status(400).json({ error: v.error });
  if (req.user.role === 'director' && v.value.role === 'admin') {
    return res.status(403).json({ error: 'Solo una administradora puede crear cuentas de administración' });
  }
  if (v.value.patient_id) {
    const p = await pool.query('SELECT id FROM patients WHERE id=$1', [v.value.patient_id]);
    if (!p.rows[0]) return res.status(400).json({ error: 'El paciente vinculado no existe' });
  }
  const dup = await pool.query('SELECT id FROM users WHERE email=$1', [email]);
  if (dup.rows[0]) return res.status(409).json({ error: 'Ya existe una cuenta con ese correo' });
  const salt = crypto.randomBytes(16).toString('hex');
  try {
    const r = await pool.query(
      `INSERT INTO users (email, name, role, specialty, license, patient_id, active, password_hash, password_salt)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7,$8) RETURNING ${STAFF_FIELDS}`,
      [email, v.value.name, v.value.role, v.value.specialty, v.value.license,
       v.value.patient_id, hashPassword(v.value.password, salt), salt]);
    await audit(req.user.email, req.ip, 'personal_creado', `${email} (${v.value.role})`);
    res.status(201).json(r.rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Ya existe una cuenta con ese correo' });
    throw e;
  }
}));

async function loadStaffTarget(req, res) {
  const r = await pool.query(`SELECT ${STAFF_FIELDS} FROM users WHERE id=$1`, [Number(req.params.id)]);
  const target = r.rows[0];
  if (!target) { res.status(404).json({ error: 'Cuenta no encontrada' }); return null; }
  if (req.user.role === 'director' && target.role === 'admin') {
    res.status(403).json({ error: 'Solo una administradora puede modificar cuentas de administración' });
    return null;
  }
  return target;
}
// Protege a la última administradora activa y la propia cuenta.
async function guardAdminRemoval(req, res, target, { newRole, newActive }) {
  const losesAdmin = target.role === 'admin' && target.active !== false &&
    ((newRole && newRole !== 'admin') || newActive === false);
  if (target.id === req.user.id && (newActive === false || (newRole && newRole !== req.user.role))) {
    res.status(400).json({ error: 'No puedes desactivar ni cambiar el rol de tu propia cuenta' });
    return false;
  }
  if (losesAdmin && (await activeAdminCount()) <= 1) {
    res.status(400).json({ error: 'No se puede dejar el centro sin administradora activa' });
    return false;
  }
  return true;
}

app.patch('/api/staff/:id', auth, requireRoles('admin', 'director'), wrap(async (req, res) => {
  const target = await loadStaffTarget(req, res);
  if (!target) return;
  const body = req.body || {};
  const merged = {
    name: body.name !== undefined ? body.name : target.name,
    role: body.role !== undefined ? body.role : target.role,
    specialty: body.specialty !== undefined ? body.specialty : target.specialty,
    license: body.license !== undefined ? body.license : target.license,
    patient_id: body.patient_id !== undefined ? body.patient_id : target.patient_id,
  };
  const v = validateStaffBody(merged);
  if (v.error) return res.status(400).json({ error: v.error });
  if (req.user.role === 'director' && v.value.role === 'admin') {
    return res.status(403).json({ error: 'Solo una administradora puede asignar el rol de administración' });
  }
  const newActive = body.active === undefined ? target.active !== false : !!body.active;
  if (!(await guardAdminRemoval(req, res, target, { newRole: v.value.role, newActive }))) return;
  if (v.value.patient_id) {
    const p = await pool.query('SELECT id FROM patients WHERE id=$1', [v.value.patient_id]);
    if (!p.rows[0]) return res.status(400).json({ error: 'El paciente vinculado no existe' });
  }
  const r = await pool.query(
    `UPDATE users SET name=$1, role=$2, specialty=$3, license=$4, patient_id=$5, active=$6
     WHERE id=$7 RETURNING ${STAFF_FIELDS}`,
    [v.value.name, v.value.role, v.value.specialty, v.value.license,
     v.value.patient_id, newActive, target.id]);
  await audit(req.user.email, req.ip, 'personal_editado',
    `${target.email} (${target.role}→${v.value.role}, activo=${newActive})`);
  res.json(r.rows[0]);
}));

async function setStaffActive(req, res, active) {
  const target = await loadStaffTarget(req, res);
  if (!target) return;
  if (!(await guardAdminRemoval(req, res, target, { newActive: active }))) return;
  const r = await pool.query(
    `UPDATE users SET active=$1 WHERE id=$2 RETURNING ${STAFF_FIELDS}`, [active, target.id]);
  await audit(req.user.email, req.ip,
    active ? 'personal_reactivado' : 'personal_desactivado', target.email);
  res.json(r.rows[0]);
}
app.post('/api/staff/:id/deactivate', auth, requireRoles('admin', 'director'),
  wrap((req, res) => setStaffActive(req, res, false)));
app.post('/api/staff/:id/reactivate', auth, requireRoles('admin', 'director'),
  wrap((req, res) => setStaffActive(req, res, true)));

app.post('/api/staff/:id/reset-password', auth, requireRoles('admin'), wrap(async (req, res) => {
  const target = await loadStaffTarget(req, res);
  if (!target) return;
  const password = String((req.body || {}).password || '');
  const pwErr = V.passwordError(password);
  if (pwErr) return res.status(400).json({ error: pwErr });
  const salt = crypto.randomBytes(16).toString('hex');
  await pool.query(
    'UPDATE users SET password_hash=$1, password_salt=$2, failed_attempts=0, locked_until=NULL WHERE id=$3',
    [hashPassword(password, salt), salt, target.id]);
  await audit(req.user.email, req.ip, 'personal_contrasena_restablecida', target.email);
  res.json({ ok: true, email: target.email });
}));

// ---------- Panel ----------
app.get('/api/dashboard', auth, staffOnly, async (req, res) => {
  const [patients, apptDates, budgets, payments, lowStock, followups, byStatus] = await Promise.all([
    pool.query('SELECT COUNT(*)::int AS n FROM patients'),
    pool.query(`SELECT starts_at FROM appointments WHERE status <> 'Cancelada' ORDER BY starts_at`),
    pool.query('SELECT COALESCE(SUM(amount-discount),0)::float AS total FROM budgets'),
    pool.query('SELECT COALESCE(SUM(amount),0)::float AS total FROM payments'),
    pool.query('SELECT COUNT(*)::int AS n FROM inventory WHERE stock <= min_stock'),
    pool.query(`SELECT COUNT(*)::int AS n FROM followups WHERE status='Pendiente'`),
    pool.query('SELECT status, COUNT(*)::int AS n FROM appointments GROUP BY status ORDER BY status'),
  ]);
  const todayStr = new Date().toDateString();
  const byDayMap = {};
  let citasHoy = 0;
  for (const row of apptDates.rows) {
    const d = new Date(row.starts_at);
    if (d.toDateString() === todayStr) citasHoy++;
    const key = d.toISOString().slice(0, 10);
    byDayMap[key] = (byDayMap[key] || 0) + 1;
  }
  res.json({
    pacientes: patients.rows[0].n, citas_hoy: citasHoy,
    presupuestos_total: budgets.rows[0].total, cobrado: payments.rows[0].total,
    saldo: budgets.rows[0].total - payments.rows[0].total,
    inventario_bajo: lowStock.rows[0].n, seguimientos_pendientes: followups.rows[0].n,
    citas_por_estatus: byStatus.rows,
    citas_por_dia: Object.entries(byDayMap).slice(0, 14).map(([day, n]) => ({ day, n })),
  });
});

// ---------- Pacientes y expediente ----------
app.get('/api/patients', auth, staffOnly, async (req, res) => {
  const q = `%${String(req.query.q || '').slice(0, 100)}%`;
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const r = await pool.query(
    'SELECT * FROM patients WHERE name ILIKE $1 ORDER BY name LIMIT $2 OFFSET $3', [q, limit, offset]);
  res.json(r.rows);
});
app.post('/api/patients', auth, requireRoles('admin', 'director', 'dentist', 'reception'), async (req, res) => {
  const body = req.body || {};
  const name = cleanText(body.name, 120);
  if (!name) return res.status(400).json({ error: 'El nombre es obligatorio' });
  const email = V.normalizeEmail(body.email);
  if (email.error) return res.status(400).json({ error: email.error });
  const phone = V.normalizePhone(body.phone);
  if (phone.error) return res.status(400).json({ error: phone.error });
  const birth = V.normalizeBirthDate(body.birth_date);
  if (birth.error) return res.status(400).json({ error: birth.error });
  // Paciente duplicado: mismo nombre y misma fecha de nacimiento, o mismo correo.
  const sameName = birth.value
    ? await pool.query('SELECT id FROM patients WHERE LOWER(name)=LOWER($1) AND birth_date=$2 LIMIT 1', [name, birth.value])
    : await pool.query('SELECT id FROM patients WHERE LOWER(name)=LOWER($1) AND birth_date IS NULL LIMIT 1', [name]);
  const sameEmail = email.value
    ? await pool.query('SELECT id FROM patients WHERE LOWER(email)=$1 LIMIT 1', [email.value]) : { rows: [] };
  const dup = { rows: sameName.rows.length ? sameName.rows : sameEmail.rows };
  if (dup.rows[0] && body.confirm_duplicate !== true) {
    return res.status(409).json({ error: 'Ya existe un paciente con el mismo nombre y fecha de nacimiento, o con el mismo correo', duplicate_of: dup.rows[0].id });
  }
  const r = await pool.query(
    `INSERT INTO patients (name, birth_date, email, phone, allergies, conditions, medications, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'Nuevo') RETURNING *`,
    [name, birth.value, email.value, phone.value, cleanText(body.allergies, 500),
     cleanText(body.conditions, 500), cleanText(body.medications, 500)]);
  await audit(req.user.email, req.ip, 'paciente_creado', `id ${r.rows[0].id}`);
  res.status(201).json(r.rows[0]);
});
app.get('/api/patients/:id', auth, staffOnly, async (req, res) => {
  const id = Number(req.params.id);
  const [p, notes, findings, appts, treats, budgets, images] = await Promise.all([
    pool.query('SELECT * FROM patients WHERE id=$1', [id]),
    pool.query('SELECT * FROM notes WHERE patient_id=$1 ORDER BY id DESC', [id]),
    pool.query('SELECT * FROM findings WHERE patient_id=$1 ORDER BY id DESC', [id]),
    pool.query('SELECT * FROM appointments WHERE patient_id=$1 ORDER BY starts_at DESC LIMIT 20', [id]),
    pool.query('SELECT * FROM treatments WHERE patient_id=$1 ORDER BY id DESC', [id]),
    pool.query('SELECT * FROM budgets WHERE patient_id=$1 ORDER BY id DESC', [id]),
    pool.query('SELECT * FROM images WHERE patient_id=$1 ORDER BY id DESC', [id]),
  ]);
  if (!p.rows[0]) return res.status(404).json({ error: 'Paciente no encontrado' });
  await audit(req.user.email, req.ip, 'expediente_consultado', `paciente ${id}`);
  await withPaid(budgets.rows);
  res.json({ patient: p.rows[0], notes: notes.rows, findings: findings.rows,
    appointments: appts.rows, treatments: treats.rows, budgets: budgets.rows, images: images.rows });
});
app.post('/api/patients/:id/notes', auth, clinicalOnly, async (req, res) => {
  const { title, body, signed, addendum_of } = req.body || {};
  const cleanTitle = cleanText(title, 160);
  if (!cleanTitle) return res.status(400).json({ error: 'El título es obligatorio' });
  if (!(await patientExists(req.params.id))) return res.status(404).json(NO_PATIENT);
  if (addendum_of) {
    // Integridad del expediente: la adenda debe corresponder a una nota del mismo paciente.
    const orig = await pool.query('SELECT 1 FROM notes WHERE id=$1 AND patient_id=$2',
      [Number(addendum_of), Number(req.params.id)]);
    if (!orig.rows[0]) return res.status(400).json({ error: 'La nota original de la adenda no existe en este expediente' });
  }
  const r = await pool.query(
    `INSERT INTO notes (patient_id, author, title, body, signed, addendum_of)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [Number(req.params.id), req.user.name, cleanTitle, String(body || '').slice(0, 10000), !!signed, addendum_of ? Number(addendum_of) : null]);
  await audit(req.user.email, req.ip, addendum_of ? 'adenda_creada' : 'nota_creada', `paciente ${req.params.id}`);
  res.status(201).json(r.rows[0]);
});
app.post('/api/patients/:id/findings', auth, clinicalOnly, async (req, res) => {
  const { tooth, surface, condition, observation } = req.body || {};
  if (!tooth || !condition) return res.status(400).json({ error: 'Pieza y condición son obligatorias' });
  if (!/^\d{2}$/.test(String(tooth)) || !/^(1[1-8]|2[1-8]|3[1-8]|4[1-8]|5[1-5]|6[1-5]|7[1-5]|8[1-5])$/.test(String(tooth))) {
    return res.status(400).json({ error: 'Pieza dental no válida (notación FDI, ej. 46)' });
  }
  if (!(await patientExists(req.params.id))) return res.status(404).json(NO_PATIENT);
  const r = await pool.query(
    `INSERT INTO findings (patient_id, tooth, surface, condition, observation, author)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [Number(req.params.id), String(tooth), surface || null, condition, observation || '', req.user.name]);
  await audit(req.user.email, req.ip, 'hallazgo_odontograma', `pieza ${tooth} ${condition}`);
  res.status(201).json(r.rows[0]);
});
app.post('/api/patients/:id/images', auth, requireRoles(...CLINICAL, 'assistant'), async (req, res) => {
  const { kind, filename } = req.body || {};
  const fileErr = V.imageFilenameError(filename);
  if (fileErr) return res.status(400).json({ error: fileErr });
  const imgKind = kind || 'Foto';
  if (!V.IMAGE_KINDS.includes(imgKind)) return res.status(400).json({ error: 'Tipo de imagen no válido' });
  if (!(await patientExists(req.params.id))) return res.status(404).json(NO_PATIENT);
  const r = await pool.query(
    'INSERT INTO images (patient_id, kind, filename) VALUES ($1,$2,$3) RETURNING *',
    [Number(req.params.id), imgKind, String(filename).trim()]);
  await audit(req.user.email, req.ip, 'imagen_registrada', `paciente ${req.params.id}`);
  res.status(201).json(r.rows[0]);
});

// ---------- Agenda (rechaza traslapes por odontólogo y consultorio) ----------
app.get('/api/appointments', auth, staffOnly, async (req, res) => {
  const r = await pool.query(
    `SELECT a.*, p.name AS patient_name FROM appointments a
     JOIN patients p ON p.id=a.patient_id ORDER BY a.starts_at LIMIT 200`);
  res.json(r.rows.map(x => ({ ...x, wa_label: WA.statusLabel(x) })));
});
app.post('/api/appointments', auth, requireRoles('admin', 'director', 'dentist', 'reception'), async (req, res) => {
  const { patient_id, dentist, office, starts_at, ends_at, reason } = req.body || {};
  if (!patient_id || !dentist || !starts_at || !ends_at) {
    return res.status(400).json({ error: 'Paciente, odontólogo e horario son obligatorios' });
  }
  const startD = V.validDateTime(starts_at), endD = V.validDateTime(ends_at);
  if (!startD || !endD) return res.status(400).json({ error: 'Fecha u hora de la cita no válida' });
  if (endD <= startD) {
    return res.status(400).json({ error: 'La hora de fin debe ser posterior al inicio' });
  }
  if (endD - startD > 8 * 3600e3) return res.status(400).json({ error: 'Una cita no puede durar más de 8 horas' });
  if (!(await patientExists(patient_id))) return res.status(404).json(NO_PATIENT);
  const dentistUser = await findActiveDentistByName(dentist);
  if (!dentistUser) {
    return res.status(400).json({ error: 'Selecciona un odontólogo activo del centro (agrégalo en Personal / Odontólogos)' });
  }
  const clash = await pool.query(
    `SELECT id FROM appointments WHERE status <> 'Cancelada'
       AND (dentist=$1 OR office=$2) AND starts_at < $4 AND ends_at > $3 LIMIT 1`,
    [dentistUser.name, office || 'Consultorio 1', starts_at, ends_at]);
  if (clash.rows.length) {
    return res.status(409).json({ error: 'Traslape: el odontólogo o el consultorio ya tienen una cita en ese horario' });
  }
  const r = await pool.query(
    `INSERT INTO appointments (patient_id, dentist, office, starts_at, ends_at, reason)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [patient_id, dentistUser.name, office || 'Consultorio 1', starts_at, ends_at, reason || '']);
  await audit(req.user.email, req.ip, 'cita_creada', `${dentistUser.name} ${starts_at}`);
  res.status(201).json(r.rows[0]);
});
app.patch('/api/appointments/:id', auth, requireRoles('admin', 'director', 'dentist', 'reception'), async (req, res) => {
  const status = (req.body || {}).status;
  if (!V.APPOINTMENT_STATUSES.includes(status)) {
    return res.status(400).json({ error: `Estatus no válido. Opciones: ${V.APPOINTMENT_STATUSES.join(', ')}` });
  }
  const r = await pool.query('UPDATE appointments SET status=$1 WHERE id=$2 RETURNING *',
    [status, Number(req.params.id)]);
  if (!r.rows[0]) return res.status(404).json({ error: 'Cita no encontrada' });
  await audit(req.user.email, req.ip, 'cita_estatus', `cita ${r.rows[0].id} → ${status}`);
  res.json(r.rows[0]);
});

// ---------- Tratamientos, cirugías, inventario, laboratorios, seguimientos ----------
function listRoute(pathName, sql) {
  app.get(pathName, auth, staffOnly, async (req, res) => res.json((await pool.query(sql)).rows));
}
listRoute('/api/treatments', `SELECT t.*, p.name AS patient_name FROM treatments t
  JOIN patients p ON p.id=t.patient_id ORDER BY t.id DESC`);
listRoute('/api/surgeries', `SELECT s.*, p.name AS patient_name FROM surgeries s
  JOIN patients p ON p.id=s.patient_id ORDER BY s.scheduled_at`);
listRoute('/api/inventory', 'SELECT * FROM inventory ORDER BY name');
listRoute('/api/lab-orders', `SELECT l.*, p.name AS patient_name FROM lab_orders l
  JOIN patients p ON p.id=l.patient_id ORDER BY l.due_date`);
listRoute('/api/followups', `SELECT f.*, p.name AS patient_name FROM followups f
  JOIN patients p ON p.id=f.patient_id ORDER BY f.due_date`);

app.post('/api/treatments', auth, clinicalOnly, async (req, res) => {
  const { patient_id, name, tooth, progress } = req.body || {};
  if (!patient_id || !name) return res.status(400).json({ error: 'Paciente y tratamiento obligatorios' });
  if (!(await patientExists(patient_id))) return res.status(404).json(NO_PATIENT);
  const r = await pool.query(
    `INSERT INTO treatments (patient_id, name, tooth, dentist, progress) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [patient_id, name, tooth || null, req.user.name, Math.min(100, Math.max(0, Number(progress) || 0))]);
  res.status(201).json(r.rows[0]);
});
app.post('/api/surgeries', auth, clinicalOnly, async (req, res) => {
  const { patient_id, name, scheduled_at } = req.body || {};
  if (!patient_id || !name) return res.status(400).json({ error: 'Paciente y cirugía obligatorios' });
  if (!(await patientExists(patient_id))) return res.status(404).json(NO_PATIENT);
  if (scheduled_at && !V.validDateTime(scheduled_at)) return res.status(400).json({ error: 'Fecha de cirugía no válida' });
  const checklist = JSON.stringify([
    { item: 'Consentimiento informado firmado', done: false },
    { item: 'Ayuno confirmado', done: false },
    { item: 'Material estéril preparado', done: false },
    { item: 'Antibiótico profiláctico valorado', done: false }]);
  const r = await pool.query(
    `INSERT INTO surgeries (patient_id, name, dentist, scheduled_at, checklist) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [patient_id, name, req.user.name, scheduled_at || null, checklist]);
  await audit(req.user.email, req.ip, 'cirugia_programada', name);
  res.status(201).json(r.rows[0]);
});
app.patch('/api/surgeries/:id/checklist', auth, requireRoles(...CLINICAL, 'assistant'), async (req, res) => {
  const r = await pool.query('UPDATE surgeries SET checklist=$1 WHERE id=$2 RETURNING *',
    [JSON.stringify(req.body.checklist || []), Number(req.params.id)]);
  res.json(r.rows[0]);
});
app.post('/api/inventory', auth, requireRoles('admin', 'director', 'inventory'), async (req, res) => {
  const { name, category, stock, min_stock } = req.body || {};
  if (!cleanText(name, 120)) return res.status(400).json({ error: 'Nombre obligatorio' });
  const st = V.wholeQty(stock, 'Existencia'), mn = V.wholeQty(min_stock, 'Existencia mínima');
  if (st.error || mn.error) return res.status(400).json({ error: st.error || mn.error });
  const r = await pool.query(
    'INSERT INTO inventory (name, category, stock, min_stock) VALUES ($1,$2,$3,$4) RETURNING *',
    [cleanText(name, 120), cleanText(category, 60) || 'General', st.value, mn.value]);
  res.status(201).json(r.rows[0]);
});
app.post('/api/lab-orders', auth, requireRoles(...CLINICAL, 'assistant', 'reception'), async (req, res) => {
  const { patient_id, lab, work, due_date } = req.body || {};
  if (!patient_id || !lab || !work) return res.status(400).json({ error: 'Paciente, laboratorio y trabajo obligatorios' });
  const due = V.isoDateOnly(due_date, 'Fecha de entrega');
  if (due.error) return res.status(400).json({ error: due.error });
  if (!(await patientExists(patient_id))) return res.status(404).json(NO_PATIENT);
  const r = await pool.query(
    'INSERT INTO lab_orders (patient_id, lab, work, due_date) VALUES ($1,$2,$3,$4) RETURNING *',
    [patient_id, lab, work, due.value]);
  res.status(201).json(r.rows[0]);
});
app.post('/api/followups', auth, requireRoles(...CLINICAL, 'reception', 'assistant'), async (req, res) => {
  const { patient_id, title, due_date } = req.body || {};
  if (!patient_id || !title) return res.status(400).json({ error: 'Paciente y título obligatorios' });
  const due = V.isoDateOnly(due_date, 'Fecha de seguimiento');
  if (due.error) return res.status(400).json({ error: due.error });
  if (!(await patientExists(patient_id))) return res.status(404).json(NO_PATIENT);
  const r = await pool.query(
    'INSERT INTO followups (patient_id, title, due_date) VALUES ($1,$2,$3) RETURNING *',
    [patient_id, title, due.value]);
  res.status(201).json(r.rows[0]);
});

// ---------- Finanzas: presupuestos imprimibles y pagos ----------
app.get('/api/budgets', auth, requireRoles('admin', 'director', 'dentist', 'finance', 'reception'), async (req, res) => {
  const r = await pool.query(
    `SELECT b.*, p.name AS patient_name FROM budgets b
     JOIN patients p ON p.id=b.patient_id ORDER BY b.id DESC`);
  await withPaid(r.rows);
  res.json(r.rows);
});
app.post('/api/budgets', auth, requireRoles('admin', 'director', 'dentist', 'finance'), async (req, res) => {
  const { patient_id, concept, amount, discount, dentist } = req.body || {};
  if (!patient_id || !concept) {
    return res.status(400).json({ error: 'Paciente, concepto y monto válido obligatorios' });
  }
  const amt = V.moneyAmount(amount);
  if (amt.error) return res.status(400).json({ error: amt.error });
  const disc = V.moneyAmount(discount === undefined || discount === '' ? 0 : discount, { allowZero: true });
  if (disc.error) return res.status(400).json({ error: disc.error });
  if (disc.value > amt.value) return res.status(400).json({ error: 'El descuento no puede superar el importe' });
  if (!(await patientExists(patient_id))) return res.status(404).json(NO_PATIENT);
  let dentistName = req.user.name;
  if (dentist) {
    const dentistUser = await findActiveDentistByName(dentist);
    if (!dentistUser) {
      return res.status(400).json({ error: 'Selecciona un odontólogo activo del centro (agrégalo en Personal / Odontólogos)' });
    }
    dentistName = dentistUser.name;
  }
  const count = await pool.query('SELECT COUNT(*)::int AS n FROM budgets');
  const folio = `PRES-${String(count.rows[0].n + 1).padStart(4, '0')}`;
  const r = await pool.query(
    `INSERT INTO budgets (folio, patient_id, dentist, concept, amount, discount)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [folio, patient_id, dentistName, concept, amt.value, disc.value]);
  await audit(req.user.email, req.ip, 'presupuesto_creado', folio);
  res.status(201).json(r.rows[0]);
});
app.post('/api/budgets/:id/payments', auth, requireRoles('admin', 'director', 'finance', 'reception'), async (req, res) => {
  const { amount, method, concept, reference, allow_credit } = req.body || {};
  const amt = V.moneyAmount(amount);
  if (amt.error) return res.status(400).json({ error: amt.error });
  const payMethod = method || 'Tarjeta';
  if (!['Tarjeta', 'Efectivo', 'Transferencia', 'SPEI'].includes(payMethod)) {
    return res.status(400).json({ error: 'Método de pago no válido (Tarjeta, Efectivo o Transferencia/SPEI)' });
  }
  const bid = Number(req.params.id);
  const b = await pool.query('SELECT amount, discount FROM budgets WHERE id=$1', [bid]);
  if (!b.rows[0]) return res.status(404).json({ error: 'Presupuesto no encontrado' });
  const paid = await pool.query('SELECT COALESCE(SUM(amount),0)::float AS paid FROM payments WHERE budget_id=$1', [bid]);
  const balance = Number(b.rows[0].amount) - Number(b.rows[0].discount) - Number(paid.rows[0].paid);
  // Regla demo del expediente: no pagar de más salvo marcarlo saldo a favor.
  const isCredit = amt.value > balance + 0.005;
  if (isCredit && allow_credit !== true) {
    return res.status(400).json({ error: `El pago excede el saldo pendiente (${money(balance)}). Marca saldo a favor para permitirlo.` });
  }
  const r = await pool.query(
    `INSERT INTO payments (budget_id, amount, method, concept, reference, received_by, is_credit)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [bid, amt.value, payMethod, cleanText(concept, 300), cleanText(reference, 120),
     req.user.name, isCredit]);
  await audit(req.user.email, req.ip, 'pago_registrado', `presupuesto ${bid} ${amt.value} ${payMethod}`);
  res.status(201).json(r.rows[0]);
});

async function budgetDocument(id) {
  const r = await pool.query(
    `SELECT b.*, p.name AS patient_name FROM budgets b
     JOIN patients p ON p.id=b.patient_id WHERE b.id=$1`, [id]);
  await withPaid(r.rows);
  const b = r.rows[0];
  if (!b) return null;
  const s = (await pool.query('SELECT * FROM settings WHERE id=1')).rows[0];
  const total = Number(b.amount) - Number(b.discount);
  const balance = total - Number(b.paid);
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Presupuesto ${esc(b.folio)}</title>
<style>body{font-family:Arial,sans-serif;color:#0f2a43;max-width:760px;margin:32px auto;padding:0 20px}
h1{color:#0b3b66}.turq{color:#0e9594}table{width:100%;border-collapse:collapse;margin:18px 0}
td,th{border:1px solid #cbd5e1;padding:10px;text-align:left}.r{text-align:right}
.firmas{display:flex;gap:40px;margin-top:64px}.firmas div{flex:1;border-top:1px solid #334155;padding-top:8px}
@media print{button{display:none}}</style></head><body>
<h1>${esc(s.center_name)}</h1><p>${esc(s.address)} · ${esc(s.phone)} · ${esc(s.email)}</p>
<h2>Presupuesto <span class="turq">${esc(b.folio)}</span></h2>
<p><strong>Paciente:</strong> ${esc(b.patient_name)}<br>
<strong>Odontólogo:</strong> ${esc(b.dentist || '')}<br>
<strong>Fecha:</strong> ${new Date(b.created_at).toLocaleDateString('es-MX')}</p>
<table><tr><th>Concepto</th><th class="r">Importe</th></tr>
<tr><td>${esc(b.concept)}</td><td class="r">${money(b.amount)}</td></tr>
<tr><td>Descuento</td><td class="r">− ${money(b.discount)}</td></tr>
<tr><td><strong>Total</strong></td><td class="r"><strong>${money(total)}</strong></td></tr>
<tr><td>Pagado</td><td class="r">${money(b.paid)}</td></tr>
<tr><td><strong>Saldo</strong></td><td class="r"><strong>${money(balance)}</strong></td></tr></table>
<p>Documento de demostración con datos ficticios. Presupuesto sujeto a valoración clínica.</p>
<div class="firmas"><div>Firma del paciente</div><div>Firma del odontólogo</div></div>
<p style="margin-top:32px"><button onclick="window.print()">Imprimir / Guardar como PDF</button></p>
</body></html>`;
}
app.get('/api/budgets/:id/print', auth, async (req, res) => {
  const check = await pool.query('SELECT patient_id, folio FROM budgets WHERE id=$1', [Number(req.params.id)]);
  if (!check.rows[0]) return res.status(404).json({ error: 'Presupuesto no encontrado' });
  if (req.user.role === 'patient' && req.user.patient_id !== check.rows[0].patient_id) {
    return res.status(403).json({ error: 'Solo puedes ver tus propios presupuestos' });
  }
  if (!STAFF.includes(req.user.role) && req.user.role !== 'patient') {
    return res.status(403).json({ error: 'Sin permiso' });
  }
  await audit(req.user.email, req.ip, 'presupuesto_impreso', check.rows[0].folio);
  res.type('html').send(await budgetDocument(Number(req.params.id)));
});

// ---------- Portal del paciente (solo su información) ----------
app.get('/api/portal', auth, requireRoles('patient'), async (req, res) => {
  const id = req.user.patient_id;
  const [p, appts, budgets, treats] = await Promise.all([
    pool.query('SELECT id, name, email, phone, status FROM patients WHERE id=$1', [id]),
    pool.query('SELECT * FROM appointments WHERE patient_id=$1 ORDER BY starts_at', [id]),
    pool.query('SELECT * FROM budgets WHERE patient_id=$1 ORDER BY id DESC', [id]),
    pool.query('SELECT * FROM treatments WHERE patient_id=$1 ORDER BY id DESC', [id]),
  ]);
  await withPaid(budgets.rows);
  const balance = budgets.rows.reduce((s, b) => s + Number(b.amount) - Number(b.discount) - Number(b.paid || 0), 0);
  res.json({ patient: p.rows[0], appointments: appts.rows, budgets: budgets.rows, treatments: treats.rows,
    balance, nextAppointment: appts.rows.find(a => new Date(a.starts_at) > new Date() && a.status !== 'Cancelada') || null });
});
app.post('/api/portal/appointments/:id/respond', auth, requireRoles('patient'), async (req, res) => {
  const decision = req.body && req.body.decision;
  if (!['confirmada', 'reagendar_solicitado'].includes(decision)) {
    return res.status(400).json({ error: 'decision debe ser confirmada o reagendar_solicitado' });
  }
  const status = decision === 'confirmada' ? 'Confirmada' : 'Solicitó reagendar';
  const r = await pool.query(
    `UPDATE appointments SET status=$1, wa_response=$2, wa_updated_at=NOW()
     WHERE id=$3 AND patient_id=$4 AND status <> 'Cancelada' RETURNING *`,
    [status, decision, Number(req.params.id), req.user.patient_id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'Cita no encontrada' });
  await audit(req.user.email, req.ip, decision === 'confirmada' ? 'portal_cita_confirmada' : 'portal_reagendar_solicitado', `cita ${r.rows[0].id}`);
  res.json({ appointment: { ...r.rows[0], wa_label: WA.statusLabel(r.rows[0]) } });
});

// ---------- Reportes CSV, configuración y auditoría ----------
app.get('/api/reports/summary', auth, requireRoles('admin', 'director', 'finance'), wrap(async (req, res) => {
  const [patients, appts, wa, budgets, low] = await Promise.all([
    pool.query('SELECT COUNT(*)::int AS total FROM patients'),
    pool.query('SELECT status, COUNT(*)::int AS total FROM appointments GROUP BY status ORDER BY status'),
    pool.query(`SELECT COALESCE(wa_response, wa_status, 'sin_enviar') AS estado, COUNT(*)::int AS total
                FROM appointments GROUP BY COALESCE(wa_response, wa_status, 'sin_enviar') ORDER BY estado`),
    pool.query('SELECT * FROM budgets'),
    pool.query('SELECT COUNT(*)::int AS total FROM inventory WHERE stock <= min_stock'),
  ]);
  await withPaid(budgets.rows);
  const billed = budgets.rows.reduce((s, b) => s + Number(b.amount) - Number(b.discount), 0);
  const paid = budgets.rows.reduce((s, b) => s + Number(b.paid || 0), 0);
  const reschedule = await pool.query(
    `SELECT a.id, p.name AS paciente, a.starts_at, a.dentist FROM appointments a
     JOIN patients p ON p.id=a.patient_id WHERE a.status='Solicitó reagendar' ORDER BY a.starts_at`);
  res.json({ patients: patients.rows[0].total, appointmentsByStatus: appts.rows,
    whatsapp: wa.rows, billed, paid, balance: billed - paid,
    lowInventory: low.rows[0].total, rescheduleRequests: reschedule.rows,
    autoReminders: process.env.WHATSAPP_AUTO_REMINDERS === 'true' });
}));
app.get('/api/reports/:kind.csv', auth, requireRoles('admin', 'director', 'finance'), async (req, res) => {
  const kinds = {
    pacientes: 'SELECT id, name, email, phone, status FROM patients ORDER BY id',
    citas: `SELECT a.id, p.name AS paciente, a.dentist, a.office, a.starts_at, a.status
            FROM appointments a JOIN patients p ON p.id=a.patient_id ORDER BY a.starts_at`,
    presupuestos: `SELECT b.folio, p.name AS paciente, b.concept, b.amount, b.discount, b.status
                   FROM budgets b JOIN patients p ON p.id=b.patient_id ORDER BY b.id`,
    inventario: 'SELECT id, name, category, stock, min_stock FROM inventory ORDER BY id',
  };
  const sql = kinds[req.params.kind];
  if (!sql) return res.status(404).json({ error: 'Reporte no encontrado' });
  const r = await pool.query(sql);
  const cols = r.rows.length ? Object.keys(r.rows[0]) : (r.fields || []).map(f => f.name);
  const csv = [cols.join(','), ...r.rows.map(row =>
    cols.map(c => `"${V.csvSafe(row[c] instanceof Date ? row[c].toISOString() : row[c]).replace(/"/g, '""')}"`).join(','))].join('\n');
  await audit(req.user.email, req.ip, 'reporte_exportado', req.params.kind);
  res.type('text/csv').set('Content-Disposition', `attachment; filename="${req.params.kind}.csv"`).send(csv);
});
app.get('/api/settings', auth, async (req, res) => {
  res.json((await pool.query('SELECT * FROM settings WHERE id=1')).rows[0]);
});
app.put('/api/settings', auth, requireRoles('admin', 'director'), async (req, res) => {
  const { center_name, address, phone, email, hours } = req.body || {};
  if (email && V.normalizeEmail(email).error) return res.status(400).json({ error: 'Correo electrónico no válido' });
  if (phone && V.normalizePhone(phone).error) return res.status(400).json({ error: V.normalizePhone(phone).error });
  const r = await pool.query(
    `UPDATE settings SET center_name=COALESCE($1,center_name), address=COALESCE($2,address),
       phone=COALESCE($3,phone), email=COALESCE($4,email), hours=COALESCE($5,hours)
     WHERE id=1 RETURNING *`,
    [center_name || null, address || null, phone || null, email || null, hours || null]);
  await audit(req.user.email, req.ip, 'configuracion_actualizada', center_name || '');
  res.json(r.rows[0]);
});
app.get('/api/audit', auth, requireRoles('admin', 'director'), async (req, res) => {
  const r = await pool.query('SELECT * FROM audit_log ORDER BY id DESC LIMIT 100');
  res.json(r.rows);
});


// ---------- WhatsApp Cloud API (envíos y eventos reales de Meta) ----------
const WA_ROLES = ['admin', 'director', 'dentist', 'reception'];
const clip = (v, n) => String(v ?? '').slice(0, n);

// Estado público para la sección Contacto: nunca incluye token ni identificadores.
app.get('/api/whatsapp/status', (req, res) => {
  const digits = String(process.env.WHATSAPP_PUBLIC_NUMBER || '').replace(/\D/g, '');
  res.json({ configured: WA.missingEnv().length === 0,
    link: digits.length >= 10 ? `https://wa.me/${digits}` : null });
});

function waLabels(startsAt, tz) {
  const d = new Date(startsAt);
  const zone = tz || 'America/Mexico_City';
  return {
    dateLabel: new Intl.DateTimeFormat('es-MX', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long' }).format(d),
    timeLabel: new Intl.DateTimeFormat('es-MX', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false }).format(d),
  };
}

// Envía el recordatorio de una cita. Los datos de la cita salen de la base de
// datos (no se confía en etiquetas del cliente); patientPhone del cliente solo
// se usa si el paciente no tiene teléfono registrado.
async function sendReminderForAppointment(appointmentId, fallbackPhone, user, ip) {
  const r = await pool.query(
    `SELECT a.id, a.dentist, a.starts_at, a.status, p.name AS patient_name, p.phone AS patient_phone
     FROM appointments a JOIN patients p ON p.id=a.patient_id WHERE a.id=$1`, [appointmentId]);
  const a = r.rows[0];
  if (!a) throw new WA.WhatsAppError('Cita no encontrada', { httpStatus: 404, code: 'not_found' });
  if (a.status === 'Cancelada') throw new WA.WhatsAppError('La cita está cancelada: no se envía recordatorio', { httpStatus: 400, code: 'cancelled' });
  if (new Date(a.starts_at) <= new Date()) throw new WA.WhatsAppError('La cita ya pasó: no se envía recordatorio', { httpStatus: 400, code: 'past' });
  const to = WA.normalizePhoneE164(a.patient_phone || fallbackPhone);
  if (!to) throw new WA.WhatsAppError('El paciente no tiene un teléfono válido para WhatsApp (10 dígitos o formato internacional)', { httpStatus: 400, code: 'bad_phone' });
  const tz = (await pool.query('SELECT timezone FROM settings WHERE id=1')).rows[0]?.timezone;
  const { dateLabel, timeLabel } = waLabels(a.starts_at, tz);
  try {
    const sent = await WA.sendReminderTemplate({ to, patientName: a.patient_name, dateLabel, timeLabel, doctorName: a.dentist });
    const u = await pool.query(
      `UPDATE appointments SET wa_message_id=$1, wa_status='sent', wa_response=NULL, wa_error=NULL,
         wa_sent_at=NOW(), wa_updated_at=NOW() WHERE id=$2 RETURNING *`, [sent.messageId, a.id]);
    await audit(user.email, ip, 'whatsapp_recordatorio_enviado', `cita ${a.id}`);
    return { appointment: u.rows[0], messageId: sent.messageId };
  } catch (e) {
    if (e instanceof WA.WhatsAppError && e.code !== 'config_missing') {
      await pool.query(`UPDATE appointments SET wa_status='failed', wa_error=$1, wa_updated_at=NOW() WHERE id=$2`,
        [clip(e.message, 500), a.id]);
      await audit(user.email, ip, 'whatsapp_recordatorio_error', `cita ${a.id}: ${clip(e.message, 200)}`);
    }
    throw e;
  }
}
function sendWaError(res, e) {
  if (e instanceof WA.WhatsAppError) {
    return res.status(e.httpStatus).json({ error: e.message,
      whatsapp: { code: e.code, detail: e.detail, missing: e.missing } });
  }
  throw e;
}

app.post('/api/whatsapp/send-reminder', auth, requireRoles(...WA_ROLES), async (req, res) => {
  const body = req.body || {};
  const id = Number(body.appointmentId);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'appointmentId es obligatorio' });
  try {
    const out = await sendReminderForAppointment(id, body.patientPhone, req.user, req.ip);
    res.status(201).json({ ok: true, messageId: out.messageId,
      appointment: { ...out.appointment, wa_label: WA.statusLabel(out.appointment) } });
  } catch (e) { sendWaError(res, e); }
});

// Disparador: citas que empiezan en las próximas 24 h y aún sin recordatorio.
async function runDueReminders(user, ip) {
  const due = await pool.query(
    `SELECT id FROM appointments WHERE status <> 'Cancelada' AND wa_message_id IS NULL
       AND starts_at > $1 AND starts_at <= $2 ORDER BY starts_at LIMIT 100`,
    [new Date(), new Date(Date.now() + 24 * 3600e3)]);
  const results = [];
  for (const row of due.rows) {
    try {
      const out = await sendReminderForAppointment(row.id, null, user, ip);
      results.push({ appointmentId: row.id, ok: true, messageId: out.messageId });
    } catch (e) {
      if (!(e instanceof WA.WhatsAppError)) throw e;
      results.push({ appointmentId: row.id, ok: false, error: e.message, whatsapp: { code: e.code, detail: e.detail } });
    }
  }
  return { total: results.length, sent: results.filter(x => x.ok).length,
    failed: results.filter(x => !x.ok).length, results };
}
app.post('/api/whatsapp/send-due-reminders', auth, requireRoles(...WA_ROLES), async (req, res) => {
  const missing = WA.missingEnv();
  if (missing.length) {
    return res.status(503).json({ error: `WhatsApp no está configurado: faltan las variables de entorno ${missing.join(', ')}`,
      whatsapp: { code: 'config_missing', missing } });
  }
  res.json(await runDueReminders(req.user, req.ip));
});

// Verificación del webhook (Meta envía hub.mode, hub.verify_token, hub.challenge).
app.get('/api/whatsapp/webhook', (req, res) => {
  const expected = String(process.env.WHATSAPP_VERIFY_TOKEN || '');
  const given = String(req.query['hub.verify_token'] || '');
  const ok = expected && req.query['hub.mode'] === 'subscribe' &&
    given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!ok) return res.sendStatus(403);
  res.status(200).type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
});

async function applyDeliveryStatus(st) {
  const wamid = String(st.id || '');
  let r = await pool.query('SELECT id, wa_status, wa_response FROM appointments WHERE wa_message_id=$1', [wamid]);
  if (!r.rows[0] && wamid) {
    // Carrera real: Meta puede entregar el estado (delivered) antes de que el
    // envío termine de guardar el wamid. Un reintento corto lo rescata.
    await new Promise(resolve => setTimeout(resolve, 1500));
    r = await pool.query('SELECT id, wa_status, wa_response FROM appointments WHERE wa_message_id=$1', [wamid]);
  }
  if (!r.rows[0]) {
    // Respaldo por destinatario: solo si hay exactamente una cita reciente en
    // estado Enviado/Entregado para ese número (sin ambigüedad).
    const recipient = WA.normalizePhoneE164(st.recipient_id);
    if (recipient) {
      const cand = await pool.query(
        `SELECT a.id, a.wa_status, a.wa_response, p.phone FROM appointments a
         JOIN patients p ON p.id=a.patient_id
         WHERE a.wa_message_id IS NOT NULL AND a.wa_status IN ('sent','delivered')
           AND a.wa_sent_at > $1 ORDER BY a.wa_sent_at DESC LIMIT 50`,
        [new Date(Date.now() - 7 * 86400e3)]);
      const hits = cand.rows.filter(x => WA.normalizePhoneE164(x.phone) === recipient);
      if (hits.length === 1) r = { rows: hits };
    }
  }
  const a = r.rows[0];
  if (!a) {
    await audit('whatsapp', null, 'whatsapp_estado_sin_cita', `estado ${clip(st.status, 20)} sin cita coincidente`);
    return false;
  }
  // La respuesta del paciente (botón) implica entregado+leído: un estado de
  // entrega tardío nunca degrada Confirmada/Reagendar ni baja de Leído.
  const floor = a.wa_response ? 'read' : a.wa_status;
  const next = WA.nextDeliveryStatus(floor, st.status);
  const err = next === 'failed' && Array.isArray(st.errors) && st.errors[0]
    ? clip(`${st.errors[0].code || ''} ${st.errors[0].title || st.errors[0].message || ''}`.trim(), 500) : null;
  await pool.query('UPDATE appointments SET wa_status=$1, wa_error=COALESCE($2, wa_error), wa_updated_at=NOW() WHERE id=$3',
    [next, err, a.id]);
  await audit('whatsapp', null, 'whatsapp_estado_entrega', `cita ${a.id}: ${clip(st.status, 20)}`);
  return true;
}
async function findAppointmentForReply(message) {
  const ctx = message.context && message.context.id;
  if (ctx) {
    const r = await pool.query('SELECT id FROM appointments WHERE wa_message_id=$1', [String(ctx)]);
    if (r.rows[0]) return r.rows[0].id;
  }
  // Respaldo por teléfono: recordatorio más reciente enviado a ese número.
  const from = String(message.from || '').replace(/\D/g, '');
  if (!from) return null;
  const r = await pool.query(
    `SELECT a.id, p.phone FROM appointments a JOIN patients p ON p.id=a.patient_id
     WHERE a.wa_message_id IS NOT NULL AND a.status <> 'Cancelada' AND a.starts_at > $1
     ORDER BY a.wa_sent_at DESC LIMIT 200`, [new Date(Date.now() - 86400e3)]);
  const hit = r.rows.find(x => WA.normalizePhoneE164(x.phone) === WA.normalizePhoneE164(from));
  return hit ? hit.id : null;
}
async function applyButtonReply(message) {
  if (!['button', 'interactive', 'text'].includes(message.type)) return false;
  const decision = WA.classifyButton(message);
  if (!decision) return false;
  const id = await findAppointmentForReply(message);
  if (!id) return false;
  const status = decision === 'confirmada' ? 'Confirmada' : 'Solicitó reagendar';
  // Tocar el botón implica que el mensaje fue entregado y leído: se refleja
  // en wa_status aunque Meta no haya mandado (o se haya perdido) el estado.
  await pool.query(
    `UPDATE appointments SET wa_response=$1, status=$2, wa_status='read', wa_updated_at=NOW()
     WHERE id=$3 AND status <> 'Cancelada'`,
    [decision, status, id]);
  await audit('whatsapp', null, decision === 'confirmada' ? 'whatsapp_cita_confirmada' : 'whatsapp_reagendar_solicitado', `cita ${id}`);
  return true;
}

app.post('/api/whatsapp/webhook', async (req, res) => {
  // Con WHATSAPP_APP_SECRET definido se exige la firma X-Hub-Signature-256:
  // evita que un tercero falsifique confirmaciones de citas.
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (secret && !WA.verifySignature(req.rawBody, req.get('x-hub-signature-256'), secret)) {
    console.warn('[WhatsApp webhook] rechazado: firma inválida');
    await audit('whatsapp', null, 'whatsapp_webhook_firma_invalida', null).catch(() => {});
    return res.sendStatus(403);
  }
  const body = req.body || {};
  if (body.object !== 'whatsapp_business_account') return res.sendStatus(404);
  let statuses = 0, messages = 0, applied = 0;
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const st of value.statuses || []) { statuses++; if (await applyDeliveryStatus(st)) applied++; }
      for (const m of value.messages || []) { messages++; if (await applyButtonReply(m)) applied++; }
    }
  }
  // Log operativo sin teléfonos, tokens ni contenido del mensaje.
  console.log(`[WhatsApp webhook] estados=${statuses} mensajes=${messages} aplicados=${applied}`);
  await audit('whatsapp', null, 'whatsapp_webhook_recibido', `estados ${statuses}, mensajes ${messages}, aplicados ${applied}`).catch(() => {});
  res.sendStatus(200);
});

// ---------- Expediente clínico unificado (demo, Fase 2) ----------
registerRecordRoutes(app, { pool, audit, auth, requireRoles, wrap, esc, money, V, cleanText, patientExists });

// Errores async de la API: respuesta JSON en vez de petición colgada.
app.use('/api', (err, req, res, next) => {
  console.error('Error API:', err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Error interno del servidor' });
});
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

const PORT = process.env.PORT || 3000;
(async () => {
  await migrate();
  await seed();
  if (process.env.WHATSAPP_AUTO_REMINDERS === 'true' && WA.missingEnv().length === 0) {
    const tick = () => runDueReminders({ email: 'sistema' }, null)
      .then(r => { if (r.total) console.log(`[WhatsApp automático] citas=${r.total} enviadas=${r.sent} errores=${r.failed}`); })
      .catch(e => console.error('[WhatsApp automático]', e.message));
    setTimeout(tick, 60e3);
    setInterval(tick, 15 * 60e3);
    console.log('[WhatsApp automático] recordatorios 24 h cada 15 min');
  }
  app.listen(PORT, () => console.log(`Dental Intelligence Centro escuchando en puerto ${PORT}`));
})().catch(e => { console.error('Error al arrancar:', e); process.exit(1); });
