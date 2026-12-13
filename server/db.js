// Conexión PostgreSQL (DATABASE_URL inyectada por Render) + migraciones.
//
// DB_SCHEMA (opcional): esquema propio dentro de una base compartida, para
// poder usar la única base gratuita de Render (la de Almina) sin mezclar
// tablas. Con DB_SCHEMA=dental, cada conexión del pool arranca con
// search_path=dental,public (parámetro de arranque `options` de libpq/pg),
// así TODAS las consultas, migraciones y la siembra —que usan nombres de
// tabla sin calificar— operan dentro del esquema dental. Sin DB_SCHEMA se
// usa el esquema por defecto, como antes.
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

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && /render\.com/.test(process.env.DATABASE_URL)
    ? { rejectUnauthorized: false } : undefined,
  max: 10,
  ...(DB_SCHEMA ? { options: `-c search_path=${DB_SCHEMA},public` } : {}),
});

async function migrate() {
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
    role TEXT NOT NULL, specialty TEXT, patient_id INT,
    password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
    failed_attempts INT NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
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
  `);
}

async function audit(email, ip, action, details) {
  try {
    await pool.query('INSERT INTO audit_log (email, ip, action, details) VALUES ($1,$2,$3,$4)',
      [email || null, ip || null, action, details || null]);
  } catch (e) { console.error('audit failed', e.message); }
}

module.exports = { pool, migrate, audit, DB_SCHEMA, parseDbSchema };
