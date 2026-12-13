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

const app = express();
app.use(express.json({ limit: '1mb' }));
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

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'dental-intelligence-centro' }));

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
  console.log(`[OTP] Código de verificación para ${user.email} (válido 5 min): ${code}`);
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
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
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
    if (password.length < 8) return { error: 'La contraseña debe tener al menos 8 caracteres' };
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
  if (password.length < 8) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
  }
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
  const q = `%${req.query.q || ''}%`;
  const r = await pool.query(
    'SELECT * FROM patients WHERE name ILIKE $1 ORDER BY name LIMIT 100', [q]);
  res.json(r.rows);
});
app.post('/api/patients', auth, requireRoles('admin', 'director', 'dentist', 'reception'), async (req, res) => {
  const { name, email, phone, allergies, conditions, medications } = req.body || {};
  if (!name) return res.status(400).json({ error: 'El nombre es obligatorio' });
  const r = await pool.query(
    `INSERT INTO patients (name, email, phone, allergies, conditions, medications, status)
     VALUES ($1,$2,$3,$4,$5,$6,'Nuevo') RETURNING *`,
    [name, email || null, phone || null, allergies || null, conditions || null, medications || null]);
  await audit(req.user.email, req.ip, 'paciente_creado', name);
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
  await withPaid(budgets.rows);
  res.json({ patient: p.rows[0], notes: notes.rows, findings: findings.rows,
    appointments: appts.rows, treatments: treats.rows, budgets: budgets.rows, images: images.rows });
});
app.post('/api/patients/:id/notes', auth, clinicalOnly, async (req, res) => {
  const { title, body, signed, addendum_of } = req.body || {};
  if (!title) return res.status(400).json({ error: 'El título es obligatorio' });
  const r = await pool.query(
    `INSERT INTO notes (patient_id, author, title, body, signed, addendum_of)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [Number(req.params.id), req.user.name, title, body || '', !!signed, addendum_of || null]);
  await audit(req.user.email, req.ip, addendum_of ? 'adenda_creada' : 'nota_creada', title);
  res.status(201).json(r.rows[0]);
});
app.post('/api/patients/:id/findings', auth, clinicalOnly, async (req, res) => {
  const { tooth, surface, condition, observation } = req.body || {};
  if (!tooth || !condition) return res.status(400).json({ error: 'Pieza y condición son obligatorias' });
  const r = await pool.query(
    `INSERT INTO findings (patient_id, tooth, surface, condition, observation, author)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [Number(req.params.id), String(tooth), surface || null, condition, observation || '', req.user.name]);
  await audit(req.user.email, req.ip, 'hallazgo_odontograma', `pieza ${tooth} ${condition}`);
  res.status(201).json(r.rows[0]);
});
app.post('/api/patients/:id/images', auth, requireRoles(...CLINICAL, 'assistant'), async (req, res) => {
  const { kind, filename } = req.body || {};
  if (!filename) return res.status(400).json({ error: 'Nombre de archivo obligatorio' });
  const r = await pool.query(
    'INSERT INTO images (patient_id, kind, filename) VALUES ($1,$2,$3) RETURNING *',
    [Number(req.params.id), kind || 'Foto', filename]);
  await audit(req.user.email, req.ip, 'imagen_registrada', filename);
  res.status(201).json(r.rows[0]);
});

// ---------- Agenda (rechaza traslapes por odontólogo y consultorio) ----------
app.get('/api/appointments', auth, staffOnly, async (req, res) => {
  const r = await pool.query(
    `SELECT a.*, p.name AS patient_name FROM appointments a
     JOIN patients p ON p.id=a.patient_id ORDER BY a.starts_at LIMIT 200`);
  res.json(r.rows);
});
app.post('/api/appointments', auth, requireRoles('admin', 'director', 'dentist', 'reception'), async (req, res) => {
  const { patient_id, dentist, office, starts_at, ends_at, reason } = req.body || {};
  if (!patient_id || !dentist || !starts_at || !ends_at) {
    return res.status(400).json({ error: 'Paciente, odontólogo e horario son obligatorios' });
  }
  if (new Date(ends_at) <= new Date(starts_at)) {
    return res.status(400).json({ error: 'La hora de fin debe ser posterior al inicio' });
  }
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
  const r = await pool.query('UPDATE appointments SET status=$1 WHERE id=$2 RETURNING *',
    [req.body.status, Number(req.params.id)]);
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
  const r = await pool.query(
    `INSERT INTO treatments (patient_id, name, tooth, dentist, progress) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [patient_id, name, tooth || null, req.user.name, Math.min(100, Math.max(0, Number(progress) || 0))]);
  res.status(201).json(r.rows[0]);
});
app.post('/api/surgeries', auth, clinicalOnly, async (req, res) => {
  const { patient_id, name, scheduled_at } = req.body || {};
  if (!patient_id || !name) return res.status(400).json({ error: 'Paciente y cirugía obligatorios' });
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
  if (!name) return res.status(400).json({ error: 'Nombre obligatorio' });
  const r = await pool.query(
    'INSERT INTO inventory (name, category, stock, min_stock) VALUES ($1,$2,$3,$4) RETURNING *',
    [name, category || 'General', Number(stock) || 0, Number(min_stock) || 0]);
  res.status(201).json(r.rows[0]);
});
app.post('/api/lab-orders', auth, requireRoles(...CLINICAL, 'assistant', 'reception'), async (req, res) => {
  const { patient_id, lab, work, due_date } = req.body || {};
  if (!patient_id || !lab || !work) return res.status(400).json({ error: 'Paciente, laboratorio y trabajo obligatorios' });
  const r = await pool.query(
    'INSERT INTO lab_orders (patient_id, lab, work, due_date) VALUES ($1,$2,$3,$4) RETURNING *',
    [patient_id, lab, work, due_date || null]);
  res.status(201).json(r.rows[0]);
});
app.post('/api/followups', auth, requireRoles(...CLINICAL, 'reception', 'assistant'), async (req, res) => {
  const { patient_id, title, due_date } = req.body || {};
  if (!patient_id || !title) return res.status(400).json({ error: 'Paciente y título obligatorios' });
  const r = await pool.query(
    'INSERT INTO followups (patient_id, title, due_date) VALUES ($1,$2,$3) RETURNING *',
    [patient_id, title, due_date || null]);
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
  if (!patient_id || !concept || !(Number(amount) > 0)) {
    return res.status(400).json({ error: 'Paciente, concepto y monto válido obligatorios' });
  }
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
    [folio, patient_id, dentistName, concept, Number(amount), Number(discount) || 0]);
  await audit(req.user.email, req.ip, 'presupuesto_creado', folio);
  res.status(201).json(r.rows[0]);
});
app.post('/api/budgets/:id/payments', auth, requireRoles('admin', 'director', 'finance', 'reception'), async (req, res) => {
  const { amount, method } = req.body || {};
  if (!(Number(amount) > 0)) return res.status(400).json({ error: 'Monto válido obligatorio' });
  const r = await pool.query(
    'INSERT INTO payments (budget_id, amount, method) VALUES ($1,$2,$3) RETURNING *',
    [Number(req.params.id), Number(amount), method || 'Tarjeta']);
  await audit(req.user.email, req.ip, 'pago_registrado', `${amount} ${method || 'Tarjeta'}`);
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
  res.json({ patient: p.rows[0], appointments: appts.rows, budgets: budgets.rows, treatments: treats.rows });
});

// ---------- Reportes CSV, configuración y auditoría ----------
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
    cols.map(c => `"${String(row[c] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
  await audit(req.user.email, req.ip, 'reporte_exportado', req.params.kind);
  res.type('text/csv').set('Content-Disposition', `attachment; filename="${req.params.kind}.csv"`).send(csv);
});
app.get('/api/settings', auth, async (req, res) => {
  res.json((await pool.query('SELECT * FROM settings WHERE id=1')).rows[0]);
});
app.put('/api/settings', auth, requireRoles('admin', 'director'), async (req, res) => {
  const { center_name, address, phone, email, hours } = req.body || {};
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
  app.listen(PORT, () => console.log(`Dental Intelligence Centro escuchando en puerto ${PORT}`));
})().catch(e => { console.error('Error al arrancar:', e); process.exit(1); });
