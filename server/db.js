// Conexión PostgreSQL (DATABASE_URL inyectada por Render) + migraciones.
//
// DB_SCHEMA (opcional): esquema propio dentro de una base compartida, para
// poder usar la única base gratuita de Render (la de Almina) sin mezclar
// tablas. Con DB_SCHEMA=dental, cada conexión del pool arranca con
// search_path=dental,public (parámetro de arranque `options` de libpq/pg),
// así TODAS las consultas, migraciones y la siembra —que usan nombres de
// tabla sin calificar— operan dentro del esquema dental. Sin DB_SCHEMA se
// usa el esquema por defecto, como antes.
//
// RESET_DENTAL_DB=true (limpieza única, opcional): solo al arrancar y solo
// si DB_SCHEMA está definido y validado, elimina ese esquema completo
// (DROP SCHEMA IF EXISTS ... CASCADE), lo recrea y migra tablas vacías.
// Sin DB_SCHEMA no borra nada. QUITA la variable después de usarla: si se
// queda en true, cada reinicio vuelve a borrar el esquema de Dental.
// Combinado con SEED_DEMO=false (ver seed.js) deja la base limpia y vacía,
// solo con la cuenta administradora inicial.
const { Pool } = require('pg');

// Solo letras, números y guion bajo (sin empezar con número), máx. 63
// caracteres: el nombre se interpola en SQL, así que se valida de forma
// estricta y se normaliza a minúsculas (como hace PostgreSQL sin comillas).
function parseDbSchema(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const value = String(raw).trim().toLowerCase();
  if (!/^[a-z_][a-z0-9_]*$/.test(value) || value.length > 63) {
    throw new Error('DB_SCHEMA inválido: usa solo letras, números y guion bajo, sin empezar con número (ej. dental)');
  }
  return value;
}

const DB_SCHEMA = parseDbSchema(process.env.DB_SCHEMA);

// Esquemas que jamás se pueden resetear: borrar public (o los del sistema)
// en una base compartida destruiría los datos de la otra app (Almina).
const PROTECTED_SCHEMAS = new Set(['public', 'pg_catalog', 'information_schema']);

// Decide si el reset procede. Pura y testeable: no toca la base.
// Devuelve { action: 'drop'|'refuse'|'off', schema, reason }.
function resetDecision(rawReset, rawSchema) {
  const requested = String(rawReset ?? '').trim().toLowerCase() === 'true';
  if (!requested) return { action: 'off', schema: null, reason: 'RESET_DENTAL_DB no es "true"' };
  let schema;
  try { schema = parseDbSchema(rawSchema); } catch (e) {
    return { action: 'refuse', schema: null, reason: e.message };
  }
  if (!schema) {
    return { action: 'refuse', schema: null,
      reason: 'RESET_DENTAL_DB=true pero DB_SCHEMA no está definido: no se borra nada. ' +
        'Define DB_SCHEMA=dental para limpiar solo el esquema de Dental.' };
  }
  if (PROTECTED_SCHEMAS.has(schema) || schema.startsWith('pg_')) {
    return { action: 'refuse', schema,
      reason: `RESET_DENTAL_DB=true pero DB_SCHEMA=${schema} es un esquema protegido: no se borra nada.` };
  }
  return { action: 'drop', schema, reason: `limpieza del esquema ${schema}` };
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && /render\.com/.test(process.env.DATABASE_URL)
    ? { rejectUnauthorized: false } : undefined,
  max: 10,
  ...(DB_SCHEMA ? { options: `-c search_path=${DB_SCHEMA},public` } : {}),
});

// Ejecuta el reset si RESET_DENTAL_DB=true y la decisión lo permite.
// Solo elimina el esquema validado de DB_SCHEMA (nunca public ni sin
// DB_SCHEMA) y lo recrea vacío; migrate() crea después las tablas.
// Acepta dependencias inyectables para poder probarlo sin Postgres real
// (pg-mem no soporta DROP SCHEMA ni search_path).
async function resetSchemaIfRequested({ db = pool, env = process.env, logger = console } = {}) {
  const decision = resetDecision(env.RESET_DENTAL_DB, env.DB_SCHEMA);
  if (decision.action === 'off') return decision;
  if (decision.action === 'refuse') {
    logger.error(`[DB] RESET RECHAZADO: ${decision.reason}`);
    return decision;
  }
  logger.warn(`[DB] RESET_DENTAL_DB=true: eliminando el esquema "${decision.schema}" completo ` +
    '(solo Dental; no se toca ningún otro esquema de la base compartida).');
  await db.query(`DROP SCHEMA IF EXISTS "${decision.schema}" CASCADE`);
  await db.query(`CREATE SCHEMA IF NOT EXISTS "${decision.schema}"`);
  logger.warn(`[DB] Esquema "${decision.schema}" recreado vacío. ` +
    'IMPORTANTE: quita RESET_DENTAL_DB (o ponla en false) ahora, o cada reinicio volverá a borrarlo.');
  return decision;
}

async function migrate() {
  await resetSchemaIfRequested();
  if (DB_SCHEMA) {
    // Crear el esquema antes de cualquier tabla: las conexiones ya traen
    // search_path=<esquema>,public, y una vez que el esquema existe todas
    // las tablas nuevas se crean dentro de él, no en public.
    await pool.query(`CREATE SCHEMA IF NOT EXISTS "${DB_SCHEMA}"`);
    console.log(`[DB] Esquema propio activo: ${DB_SCHEMA} (base compartida, tablas aisladas)`);
  }
  await pool.query(`
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    role TEXT NOT NULL, specialty TEXT, license TEXT, patient_id INT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
    failed_attempts INT NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  -- Migración segura para bases ya creadas: cédula profesional y estatus
  -- activo/inactivo del personal (gestión de odontólogos desde la app).
  ALTER TABLE users ADD COLUMN IF NOT EXISTS license TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;
  CREATE TABLE IF NOT EXISTS otp_challenges (
    id SERIAL PRIMARY KEY, email TEXT NOT NULL, code_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL, used BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS audit_log (
    id SERIAL PRIMARY KEY, email TEXT, ip TEXT, action TEXT NOT NULL,
    details TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS settings (
    id INT PRIMARY KEY, center_name TEXT NOT NULL DEFAULT 'Centro Odontológico Sonrisa Viva',
    address TEXT DEFAULT 'Av. Insurgentes Sur 1234, Ciudad de México',
    phone TEXT DEFAULT '55 1234 5678', email TEXT DEFAULT 'contacto@centro.example',
    hours TEXT DEFAULT 'Lun a Vie 9:00–19:00 · Sáb 9:00–14:00',
    timezone TEXT DEFAULT 'America/Mexico_City');
  INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
  CREATE TABLE IF NOT EXISTS patients (
    id SERIAL PRIMARY KEY, name TEXT NOT NULL, birth_date DATE, sex TEXT,
    email TEXT, phone TEXT, allergies TEXT, conditions TEXT, medications TEXT,
    status TEXT NOT NULL DEFAULT 'Activo', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS notes (
    id SERIAL PRIMARY KEY, patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    author TEXT, title TEXT NOT NULL, body TEXT, signed BOOLEAN NOT NULL DEFAULT FALSE,
    addendum_of INT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS findings (
    id SERIAL PRIMARY KEY, patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    tooth TEXT NOT NULL, surface TEXT, condition TEXT NOT NULL, observation TEXT,
    author TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS appointments (
    id SERIAL PRIMARY KEY, patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    dentist TEXT NOT NULL, office TEXT NOT NULL DEFAULT 'Consultorio 1',
    starts_at TIMESTAMPTZ NOT NULL, ends_at TIMESTAMPTZ NOT NULL,
    reason TEXT, status TEXT NOT NULL DEFAULT 'Confirmada',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  -- WhatsApp Cloud API: seguimiento real de recordatorios (wamid, entrega, respuesta).
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS wa_message_id TEXT;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS wa_status TEXT;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS wa_response TEXT;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS wa_error TEXT;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS wa_sent_at TIMESTAMPTZ;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS wa_updated_at TIMESTAMPTZ;
  CREATE TABLE IF NOT EXISTS treatments (
    id SERIAL PRIMARY KEY, patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    name TEXT NOT NULL, tooth TEXT, dentist TEXT, progress INT NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'En curso', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS surgeries (
    id SERIAL PRIMARY KEY, patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    name TEXT NOT NULL, dentist TEXT, scheduled_at TIMESTAMPTZ,
    checklist JSONB NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'Programada',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS budgets (
    id SERIAL PRIMARY KEY, folio TEXT UNIQUE NOT NULL,
    patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    dentist TEXT, concept TEXT NOT NULL, amount NUMERIC(12,2) NOT NULL,
    discount NUMERIC(12,2) NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'Pendiente',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS payments (
    id SERIAL PRIMARY KEY, budget_id INT REFERENCES budgets(id) ON DELETE CASCADE,
    amount NUMERIC(12,2) NOT NULL, method TEXT NOT NULL DEFAULT 'Tarjeta',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS inventory (
    id SERIAL PRIMARY KEY, name TEXT NOT NULL, category TEXT, stock INT NOT NULL DEFAULT 0,
    min_stock INT NOT NULL DEFAULT 0, unit TEXT DEFAULT 'pieza', expires DATE);
  CREATE TABLE IF NOT EXISTS lab_orders (
    id SERIAL PRIMARY KEY, patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    lab TEXT NOT NULL, work TEXT NOT NULL, due_date DATE,
    status TEXT NOT NULL DEFAULT 'En laboratorio', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS followups (
    id SERIAL PRIMARY KEY, patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    title TEXT NOT NULL, due_date DATE, status TEXT NOT NULL DEFAULT 'Pendiente',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS images (
    id SERIAL PRIMARY KEY, patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'Foto', filename TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  -- Expediente clínico unificado (demo): cada paso se guarda por separado
  -- para no perder avances si se cierra la pantalla a media consulta.
  CREATE TABLE IF NOT EXISTS record_sections (
    patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    section TEXT NOT NULL, data JSONB NOT NULL DEFAULT '{}',
    updated_by TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (patient_id, section));
  CREATE TABLE IF NOT EXISTS consultations (
    id SERIAL PRIMARY KEY, patient_id INT REFERENCES patients(id) ON DELETE CASCADE,
    appointment_id INT REFERENCES appointments(id) ON DELETE SET NULL,
    reason TEXT, notes TEXT, created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS treatment_catalog (
    id SERIAL PRIMARY KEY, name TEXT UNIQUE NOT NULL,
    price NUMERIC(12,2) NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT TRUE);
  CREATE TABLE IF NOT EXISTS budget_items (
    id SERIAL PRIMARY KEY, budget_id INT REFERENCES budgets(id) ON DELETE CASCADE,
    tooth TEXT, procedure TEXT NOT NULL, qty INT NOT NULL DEFAULT 1,
    unit_price NUMERIC(12,2) NOT NULL DEFAULT 0);
  ALTER TABLE budgets ADD COLUMN IF NOT EXISTS plan_status TEXT NOT NULL DEFAULT 'propuesto';
  ALTER TABLE budgets ADD COLUMN IF NOT EXISTS advance NUMERIC(12,2) NOT NULL DEFAULT 0;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS concept TEXT;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS reference TEXT;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS received_by TEXT;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS is_credit BOOLEAN NOT NULL DEFAULT FALSE;
  `);
  // Catálogo demo de tratamientos (precios de demostración, editables).
  const catalog = [
    ['Limpieza dental', 800], ['Resina', 1200], ['Endodoncia', 4500],
    ['Corona', 6500], ['Extracción', 1500], ['Implante', 18000],
    ['Blanqueamiento', 3500], ['Ortodoncia (valoración)', 1000],
    ['Prótesis', 9000], ['Selladores', 600]];
  for (const [name, price] of catalog) {
    await pool.query(
      'INSERT INTO treatment_catalog (name, price) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING',
      [name, price]);
  }
}

async function audit(email, ip, action, details) {
  try {
    await pool.query('INSERT INTO audit_log (email, ip, action, details) VALUES ($1,$2,$3,$4)',
      [email || null, ip || null, action, details || null]);
  } catch (e) { console.error('audit failed', e.message); }
}

module.exports = { pool, migrate, audit, DB_SCHEMA, parseDbSchema, resetDecision, resetSchemaIfRequested };
