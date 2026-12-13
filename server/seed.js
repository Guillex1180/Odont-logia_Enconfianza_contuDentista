// Siembra de datos 100% ficticios. Cuentas demo solo si DEMO_PASSWORD está definida.
//
// SEED_DEMO=false: modo limpio y vacío. NO se siembran pacientes, citas,
// presupuestos, inventario ni las 14 cuentas demo; solo se crea la cuenta
// administradora inicial (Valeria Montes, contraseña desde DEMO_PASSWORD)
// y la configuración básica del centro, para entrar y empezar de cero.
// Ojo: SEED_DEMO=false por sí solo no borra datos ya existentes; para
// limpiar una base con datos hay que combinarlo una vez con
// RESET_DENTAL_DB=true + DB_SCHEMA=dental (ver db.js) y luego quitar el reset.
// Si SEED_DEMO no es "false", comportamiento demo de siempre.
const crypto = require('crypto');
const { pool } = require('./db');

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 120000, 32, 'sha256').toString('hex');
}

const USERS = [
  ['valeria@centro.example', 'Valeria Montes', 'admin', 'Administradora del centro'],
  ['director@centro.example', 'Dr. Andrés Robles', 'director', 'Director médico'],
  ['general@centro.example', 'Dra. Camila Fuentes', 'dentist', 'Odontología general'],
  ['ortodoncia@centro.example', 'Dr. Diego Herrera', 'dentist', 'Ortodoncia'],
  ['endodoncia@centro.example', 'Dra. Fernanda Ríos', 'dentist', 'Endodoncia'],
  ['periodoncia@centro.example', 'Dr. Jorge Salas', 'dentist', 'Periodoncia'],
  ['implantes@centro.example', 'Dra. Mariana Cordero', 'dentist', 'Implantología'],
  ['recepcion1@centro.example', 'Paola Núñez', 'reception', 'Recepción'],
  ['recepcion2@centro.example', 'Sofía León', 'reception', 'Recepción'],
  ['asistente1@centro.example', 'Lucía Prado', 'assistant', 'Asistente dental'],
  ['asistente2@centro.example', 'Marco Vega', 'assistant', 'Asistente dental'],
  ['finanzas@centro.example', 'Renata Gil', 'finance', 'Finanzas'],
  ['inventario@centro.example', 'Tomás Aguilar', 'inventory', 'Inventario'],
  ['paciente@centro.example', 'Renata González Méndez', 'patient', 'Paciente'],
];

const FIRST = ['Renata','Mateo','Valentina','Santiago','Isabella','Sebastián','Camila','Leonardo','Fernanda','Diego','Lucía','Emiliano','Sofía','Alejandro','Mariana','Gabriel','Ximena','Rodrigo','Natalia','Andrés','Paola','Jorge','Daniela','Miguel','Alejandra'];
const LAST = ['González Méndez','Hernández Ruiz','Martínez López','García Torres','Pérez Sánchez','Rodríguez Díaz','Flores Morales','Vázquez Cruz','Reyes Ortiz','Jiménez Navarro'];

const ADMIN_USER = USERS[0]; // Valeria Montes, administradora inicial

// Solo el valor exacto "false" (sin importar mayúsculas/espacios) apaga la demo.
function seedDemoEnabled(raw) {
  return String(raw ?? '').trim().toLowerCase() !== 'false';
}

async function upsertUser([email, name, role, specialty], patientId, password) {
  const salt = crypto.randomBytes(16).toString('hex');
  await pool.query(
    `INSERT INTO users (email, name, role, specialty, patient_id, password_hash, password_salt)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name, role=EXCLUDED.role,
       specialty=EXCLUDED.specialty, patient_id=EXCLUDED.patient_id,
       password_hash=EXCLUDED.password_hash, password_salt=EXCLUDED.password_salt, active=TRUE`,
    [email, name, role, specialty, patientId, hashPassword(password, salt), salt]);
}

// Modo limpio (SEED_DEMO=false): sin datos demo, solo administradora inicial
// y configuración básica del centro (la fila settings con valores por defecto).
async function seedClean() {
  await pool.query('INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING');
  const password = process.env.DEMO_PASSWORD;
  if (!password) {
    console.warn('[SEED] SEED_DEMO=false pero DEMO_PASSWORD no definida: base vacía y SIN cuenta ' +
      'administradora, nadie podrá entrar. Define DEMO_PASSWORD y reinicia.');
    return;
  }
  // Solo crearla si no existe: en modo limpio la administradora ya es una
  // cuenta real gestionada desde la app (Personal / Odontólogos); reiniciar
  // NO debe revertir su nombre, rol ni una contraseña restablecida.
  const [email, name, role, specialty] = ADMIN_USER;
  const salt = crypto.randomBytes(16).toString('hex');
  await pool.query(
    `INSERT INTO users (email, name, role, specialty, patient_id, password_hash, password_salt)
     VALUES ($1,$2,$3,$4,NULL,$5,$6) ON CONFLICT (email) DO NOTHING`,
    [email, name, role, specialty, hashPassword(password, salt), salt]);
  console.log(`[SEED] Modo limpio (SEED_DEMO=false): sin datos de demostración; ` +
    `solo la administradora inicial ${ADMIN_USER[0]} (contraseña desde DEMO_PASSWORD).`);
}

async function seed() {
  if (!seedDemoEnabled(process.env.SEED_DEMO)) return seedClean();
  const existing = await pool.query('SELECT COUNT(*)::int AS n FROM patients');
  let patientIds = [];
  if (existing.rows[0].n === 0) {
    for (let i = 0; i < 50; i++) {
      const name = i === 0 ? 'Renata González Méndez'
        : `${FIRST[i % FIRST.length]} ${LAST[Math.floor(i / FIRST.length) % LAST.length]}`;
      const year = 1965 + (i * 7) % 55;
      const r = await pool.query(
        `INSERT INTO patients (name, birth_date, sex, email, phone, allergies, conditions, medications, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [name, `${year}-0${1 + i % 9}-1${i % 9}`, i % 2 ? 'Femenino' : 'Masculino',
         `paciente${i + 1}@example.com`, `55 10${String(100000 + i * 137).slice(0, 6)}`,
         i % 5 === 0 ? 'Penicilina' : 'Ninguna conocida',
         i % 4 === 0 ? 'Hipertensión controlada' : 'Sin antecedentes relevantes',
         i % 4 === 0 ? 'Losartán 50 mg' : 'Ninguno', i % 9 === 0 ? 'Nuevo' : 'Activo']);
      patientIds.push(r.rows[0].id);
    }
    const dentists = USERS.filter(u => u[2] === 'dentist').map(u => u[1]);
    const today = new Date(); today.setHours(9, 0, 0, 0);
    for (let i = 0; i < 36; i++) {
      const start = new Date(today.getTime() + (Math.floor(i / 12) * 24 + (i % 12) * 0.75) * 3600e3);
      const end = new Date(start.getTime() + 45 * 60e3);
      await pool.query(
        `INSERT INTO appointments (patient_id, dentist, office, starts_at, ends_at, reason, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [patientIds[i % 50], dentists[i % 5], `Consultorio ${1 + i % 3}`, start, end,
         ['Revisión general','Limpieza','Control de ortodoncia','Dolor molar','Blanqueamiento'][i % 5],
         i % 4 === 0 ? 'Pendiente' : 'Confirmada']);
    }
    for (let i = 0; i < 16; i++) {
      const b = await pool.query(
        `INSERT INTO budgets (folio, patient_id, dentist, concept, amount, discount, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [`PRES-${String(i + 1).padStart(4, '0')}`, patientIds[i], dentists[i % 5],
         ['Implante dental titanio','Corona de zirconia','Ortodoncia invisible','Endodoncia molar','Rehabilitación oral'][i % 5],
         8000 + i * 1250, i % 3 === 0 ? 1000 : 0, i % 3 === 0 ? 'Aceptado' : 'Pendiente']);
      if (i % 4 !== 3) {
        await pool.query('INSERT INTO payments (budget_id, amount, method) VALUES ($1,$2,$3)',
          [b.rows[0].id, Math.round((8000 + i * 1250) * 0.5), i % 2 ? 'Tarjeta' : 'Transferencia']);
      }
    }
    for (let i = 0; i < 18; i++) {
      await pool.query(
        `INSERT INTO treatments (patient_id, name, tooth, dentist, progress, status) VALUES ($1,$2,$3,$4,$5,$6)`,
        [patientIds[i], ['Resina compuesta','Ortodoncia','Implante','Endodoncia','Corona'][i % 5],
         String(11 + i), dentists[i % 5], (i * 13) % 101, i % 5 === 4 ? 'Terminado' : 'En curso']);
    }
    for (let i = 0; i < 8; i++) {
      await pool.query(
        `INSERT INTO notes (patient_id, author, title, body, signed) VALUES ($1,$2,$3,$4,$5)`,
        [patientIds[i], dentists[i % 5], 'Nota de evolución',
         'Paciente ficticio de demostración. Se revisa evolución sin datos reales.', true]);
    }
    for (let i = 0; i < 20; i++) {
      await pool.query(
        `INSERT INTO findings (patient_id, tooth, surface, condition, observation, author) VALUES ($1,$2,$3,$4,$5,$6)`,
        [patientIds[i % 10], String([16,26,36,46,11,21,31,41][i % 8]),
         ['Oclusal','Mesial','Distal','Vestibular','Lingual'][i % 5],
         ['Caries','Sano','Restauración','Ausente'][i % 4],
         'Hallazgo ficticio de demostración.', dentists[i % 5]]);
    }
    const checklist = JSON.stringify([
      { item: 'Consentimiento informado firmado', done: true },
      { item: 'Ayuno confirmado', done: true },
      { item: 'Material estéril preparado', done: false },
      { item: 'Antibiótico profiláctico valorado', done: false },
    ]);
    for (let i = 0; i < 2; i++) {
      await pool.query(
        `INSERT INTO surgeries (patient_id, name, dentist, scheduled_at, checklist) VALUES ($1,$2,$3,$4,$5)`,
        [patientIds[i], i ? 'Extracción de tercer molar' : 'Colocación de implante',
         dentists[4], new Date(today.getTime() + (i + 2) * 86400e3), checklist]);
    }
    const inv = [['Guantes de nitrilo','Consumibles',240,100],['Anestesia local','Medicamentos',38,40],
      ['Resina compuesta','Materiales',22,10],['Implante titanio 4.1','Implantes',9,5],
      ['Cubrebocas','Consumibles',500,200],['Hilo de sutura','Quirúrgico',14,20]];
    for (const [name, cat, stock, min] of inv) {
      await pool.query('INSERT INTO inventory (name, category, stock, min_stock) VALUES ($1,$2,$3,$4)',
        [name, cat, stock, min]);
    }
    for (let i = 0; i < 2; i++) {
      await pool.query(
        `INSERT INTO lab_orders (patient_id, lab, work, due_date) VALUES ($1,$2,$3,$4)`,
        [patientIds[i], 'Laboratorio Dental Ejemplo', i ? 'Guarda oclusal' : 'Corona zirconia pieza 46',
         new Date(today.getTime() + (i + 3) * 86400e3).toISOString().slice(0, 10)]);
    }
    for (let i = 0; i < 3; i++) {
      await pool.query(
        `INSERT INTO followups (patient_id, title, due_date) VALUES ($1,$2,$3)`,
        [patientIds[i], 'Control postratamiento',
         new Date(today.getTime() + (i + 1) * 86400e3).toISOString().slice(0, 10)]);
    }
    console.log('[SEED] Datos ficticios creados: 50 pacientes, agenda, presupuestos e inventario.');
  } else {
    const r = await pool.query('SELECT id FROM patients ORDER BY id LIMIT 1');
    patientIds = r.rows.map(x => x.id);
  }

  const password = process.env.DEMO_PASSWORD;
  if (!password) {
    console.warn('[SEED] DEMO_PASSWORD no definida: no se crearon cuentas demo. Defínela en las variables de entorno y reinicia.');
    return;
  }
  for (const user of USERS) {
    await upsertUser(user, user[2] === 'patient' ? (patientIds[0] || null) : null, password);
  }
  console.log(`[SEED] Cuentas demo listas: ${USERS.length} roles (contraseña desde DEMO_PASSWORD).`);
}

module.exports = { seed, seedClean, seedDemoEnabled, hashPassword, USERS, ADMIN_USER };
