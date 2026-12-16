// Expediente clínico unificado (demo) — Fase 2 aprobada por Luis.
// 6 pasos guardados por separado: privacidad, identificación/historia,
// odontograma Dx/Tx, plan/presupuesto, consentimiento y cobros.
// Textos y precios de DEMOSTRACIÓN: revisar con la clínica (y un abogado)
// antes de usarlos con pacientes reales.
'use strict';

const PRIVACY_TEXT = 'En CONFIANZA con tu DENTISTA protege tus datos personales y de salud. ' +
  'Los usamos solo para tu atención odontológica, agendar tus citas, enviarte recordatorios ' +
  'y llevar tu expediente. No los compartimos con terceros sin tu autorización, salvo ' +
  'obligación legal. Puedes pedir acceso, corrección o cancelación de tus datos en recepción.';
const CONSENT_TEXT = 'Autorizo al equipo de En CONFIANZA con tu DENTISTA a realizar los ' +
  'tratamientos del plan aceptado. Me explicaron beneficios, riesgos, alternativas y costos. ' +
  'Entiendo que puedo hacer preguntas y retirar mi autorización antes de cada procedimiento.';
const TEXT_VERSION = 'demo-2026-12';
const SECTIONS = ['privacidad', 'historia', 'dxtx', 'consentimiento'];
const PLAN_STATUSES = ['propuesto', 'aceptado', 'en_tratamiento', 'terminado'];
const CLINICAL = ['admin', 'director', 'dentist'];
// Quién puede LEER cada sección (propuesta aprobada):
// director/admin todo; odontólogo clínico completo; recepción identificación,
// citas y privacidad (sin historia clínica); finanzas presupuesto/cobros;
// paciente su cita, presupuesto, pagos y documentos firmados.
const READ_ROLES = {
  privacidad: [...CLINICAL, 'reception', 'assistant', 'patient'],
  historia: [...CLINICAL],
  identificacion: [...CLINICAL, 'reception', 'assistant'],
  dxtx: [...CLINICAL],
  consentimiento: [...CLINICAL, 'patient'],
  plan: [...CLINICAL, 'reception', 'finance', 'patient'],
  cobros: [...CLINICAL, 'reception', 'finance', 'patient'],
};
const WRITE_ROLES = {
  privacidad: [...CLINICAL, 'reception', 'patient'],
  historia: [...CLINICAL, 'reception'],
  dxtx: [...CLINICAL],
  consentimiento: [...CLINICAL],
};
const MEDICAL_KEYS = ['medical', 'dental_history', 'alerts'];

const txt = (v, max = 300) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const boolMap = (obj, keys) => Object.fromEntries(keys.map(k => {
  const v = (obj || {})[k] || {};
  return [k, { yes: !!v.yes, detail: txt(v.detail, 300) }];
}));
const MEDICAL_CONDITIONS = ['diabetes', 'hipertension', 'corazon', 'asma', 'hepatitis',
  'vih', 'coagulacion', 'alergias', 'medicamentos', 'cirugias', 'embarazo'];
const DENTAL_HISTORY = ['ultima_visita', 'tratamientos_previos', 'sangrado_encias',
  'dolor_actual', 'sensibilidad', 'bruxismo', 'fumar'];
const FDI = /^(1[1-8]|2[1-8]|3[1-8]|4[1-8]|5[1-5]|6[1-5]|7[1-5]|8[1-5])$/;

function validSignature(v) {
  return typeof v === 'string' && v.startsWith('data:image/png;base64,') && v.length < 400000;
}
function ageFrom(birthDate) {
  if (!birthDate) return null;
  const b = new Date(birthDate), now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  if (now < new Date(now.getFullYear(), b.getMonth(), b.getDate())) age--;
  return age >= 0 && age < 130 ? age : null;
}

// Valida y normaliza cada sección. Devuelve { value } o { error }.
function validateSection(section, body, role) {
  const d = body || {};
  if (section === 'privacidad') {
    if (d.accepted !== true) return { error: 'Debe aceptarse el aviso de privacidad' };
    if (!validSignature(d.signature)) return { error: 'Falta la firma dibujada del paciente o responsable' };
    return { value: { accepted: true, signer: txt(d.signer, 120), signature: d.signature,
      text: PRIVACY_TEXT, version: TEXT_VERSION, demo: true,
      signed_at: new Date().toISOString(), timezone: 'America/Mexico_City' } };
  }
  if (section === 'consentimiento') {
    if (d.accepted !== true) return { error: 'Debe aceptarse el consentimiento' };
    if (!validSignature(d.signature)) return { error: 'Falta la firma dibujada del paciente o responsable' };
    if (!txt(d.dentist, 120)) return { error: 'Falta el nombre del odontólogo' };
    return { value: { accepted: true, signer: txt(d.signer, 120), signature: d.signature,
      dentist: txt(d.dentist, 120),
      dentist_signature: validSignature(d.dentist_signature) ? d.dentist_signature : null,
      budget_id: Number(d.budget_id) || null, text: CONSENT_TEXT, version: TEXT_VERSION,
      demo: true, signed_at: new Date().toISOString(), timezone: 'America/Mexico_City' } };
  }
  if (section === 'historia') {
    const id = d.identification || {};
    const value = { identification: {
      name: txt(id.name, 120), birth_date: txt(id.birth_date, 10), sex: txt(id.sex, 30),
      phone: txt(id.phone, 40), email: txt(id.email, 160), address: txt(id.address, 300),
      occupation: txt(id.occupation, 120), marital_status: txt(id.marital_status, 60),
      emergency: { name: txt(id.emergency?.name, 120), relation: txt(id.emergency?.relation, 60),
        phone: txt(id.emergency?.phone, 40) },
      guardian: { name: txt(id.guardian?.name, 120), relation: txt(id.guardian?.relation, 60),
        phone: txt(id.guardian?.phone, 40) },
    }, reason: txt(d.reason, 500) };
    const age = ageFrom(value.identification.birth_date);
    if (age !== null && age < 18 && !value.identification.guardian.name) {
      return { error: 'Paciente menor de edad: el responsable legal es obligatorio' };
    }
    // Recepción solo captura identificación; la historia clínica es del equipo clínico.
    if (CLINICAL.includes(role)) {
      value.medical = boolMap(d.medical, MEDICAL_CONDITIONS);
      value.dental_history = boolMap(d.dental_history, DENTAL_HISTORY);
      const alerts = [];
      if (value.medical.alergias.yes) alerts.push('Alergias: ' + (value.medical.alergias.detail || 'registradas'));
      if (value.medical.embarazo.yes) alerts.push('Embarazo: valorar radiografía/anestesia');
      if (value.medical.coagulacion.yes || /anticoagul/i.test(value.medical.medicamentos.detail || '')) {
        alerts.push('Anticoagulantes / coagulación');
      }
      value.alerts = alerts;
    }
    return { value };
  }
  if (section === 'dxtx') {
    const rows = Array.isArray(d.rows) ? d.rows.slice(0, 52) : [];
    const clean = [];
    for (const r of rows) {
      if (!FDI.test(String(r.tooth || ''))) return { error: `Pieza dental no válida: ${r.tooth}` };
      clean.push({ tooth: String(r.tooth), dx: txt(r.dx, 120),
        tx: [txt(r.tx?.[0], 120), txt(r.tx?.[1], 120), txt(r.tx?.[2], 120)] });
    }
    return { value: { rows: clean } };
  }
  return { error: 'Sección no válida' };
}

function registerRecordRoutes(app, { pool, audit, auth, requireRoles, wrap, esc, money, V, cleanText, patientExists }) {
  const canRead = (role, section) => (READ_ROLES[section] || []).includes(role);

  async function loadRecord(patientId, role) {
    const [sections, catalog, budgets, consultations] = await Promise.all([
      pool.query('SELECT section, data, updated_by, updated_at FROM record_sections WHERE patient_id=$1', [patientId]),
      pool.query('SELECT * FROM treatment_catalog WHERE active=TRUE ORDER BY id'),
      pool.query('SELECT * FROM budgets WHERE patient_id=$1 ORDER BY id DESC', [patientId]),
      pool.query('SELECT * FROM consultations WHERE patient_id=$1 ORDER BY id DESC LIMIT 20', [patientId]),
    ]);
    const bySection = Object.fromEntries(sections.rows.map(r => [r.section, r]));
    const out = { demo: true, text_version: TEXT_VERSION,
      privacy_text: PRIVACY_TEXT, consent_text: CONSENT_TEXT, sections: {}, catalog: catalog.rows };
    for (const s of SECTIONS) {
      const row = bySection[s];
      if (!row) { out.sections[s] = null; continue; }
      if (s === 'historia') {
        if (canRead(role, 'historia')) out.sections[s] = row;
        else if (canRead(role, 'identificacion')) {
          const data = { ...row.data };
          MEDICAL_KEYS.forEach(k => delete data[k]);
          out.sections[s] = { ...row, data, restricted: true };
        } else out.sections[s] = null;
      } else {
        out.sections[s] = canRead(role, s) ? row : null;
      }
    }
    out.alerts = canRead(role, 'historia') ? (bySection.historia?.data?.alerts || []) : [];
    // Plan y cobros con renglones, abonos y saldo corrido.
    out.budgets = [];
    if (canRead(role, 'plan') || canRead(role, 'cobros')) {
      for (const b of budgets.rows) {
        const [items, payments] = await Promise.all([
          pool.query('SELECT * FROM budget_items WHERE budget_id=$1 ORDER BY id', [b.id]),
          pool.query('SELECT * FROM payments WHERE budget_id=$1 ORDER BY id', [b.id]),
        ]);
        const total = Number(b.amount) - Number(b.discount);
        let running = total;
        const pays = payments.rows.map(p => {
          running -= Number(p.amount);
          return { ...p, amount: Number(p.amount), balance_after: Math.round(running * 100) / 100 };
        });
        out.budgets.push({ ...b, amount: Number(b.amount), discount: Number(b.discount),
          advance: Number(b.advance || 0), total,
          paid: pays.reduce((s, p) => s + p.amount, 0),
          balance: Math.round(running * 100) / 100, items: items.rows, payments: pays });
      }
    }
    out.consultations = CLINICAL.includes(role) || role === 'reception' ? consultations.rows : [];
    out.completion = {
      privacidad: !!bySection.privacidad, historia: !!bySection.historia,
      dxtx: !!(bySection.dxtx?.data?.rows?.length), plan: out.budgets.length > 0,
      consentimiento: !!bySection.consentimiento,
      cobros: out.budgets.some(b => b.payments.length > 0),
    };
    return out;
  }

  function guardPatient(req, res) {
    const id = Number(req.params.id);
    if (req.user.role === 'patient' && req.user.patient_id !== id) {
      res.status(403).json({ error: 'Solo puedes ver tu propio expediente' });
      return null;
    }
    return id;
  }

  app.get('/api/patients/:id/record', auth, wrap(async (req, res) => {
    const id = guardPatient(req, res);
    if (!id) return;
    if (!(await patientExists(id))) return res.status(404).json({ error: 'El paciente no existe' });
    if (!['admin', 'director', 'dentist', 'reception', 'assistant', 'finance', 'patient'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para esta acción' });
    }
    await audit(req.user.email, req.ip, 'expediente_unificado_consultado', `paciente ${id}`);
    res.json(await loadRecord(id, req.user.role));
  }));

  app.put('/api/patients/:id/record/:section', auth, wrap(async (req, res) => {
    const id = guardPatient(req, res);
    if (!id) return;
    const section = req.params.section;
    if (!SECTIONS.includes(section)) return res.status(404).json({ error: 'Sección no válida' });
    if (!(WRITE_ROLES[section] || []).includes(req.user.role)) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para esta acción' });
    }
    if (!(await patientExists(id))) return res.status(404).json({ error: 'El paciente no existe' });
    const v = validateSection(section, req.body, req.user.role);
    if (v.error) return res.status(400).json({ error: v.error });
    // Recepción no borra la historia clínica ya capturada por el equipo clínico.
    if (section === 'historia' && !CLINICAL.includes(req.user.role)) {
      const prev = await pool.query(
        "SELECT data FROM record_sections WHERE patient_id=$1 AND section='historia'", [id]);
      const old = prev.rows[0]?.data || {};
      MEDICAL_KEYS.forEach(k => { if (old[k] !== undefined) v.value[k] = old[k]; });
    }
    const r = await pool.query(
      `INSERT INTO record_sections (patient_id, section, data, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,NOW())
       ON CONFLICT (patient_id, section) DO UPDATE
         SET data=EXCLUDED.data, updated_by=EXCLUDED.updated_by, updated_at=NOW()
       RETURNING section, data, updated_by, updated_at`,
      [id, section, JSON.stringify(v.value), req.user.name]);
    await audit(req.user.email, req.ip, 'expediente_seccion_guardada', `paciente ${id} ${section}`);
    res.json(r.rows[0]);
  }));

  // Plan y presupuesto generado desde los Tx del odontograma (o renglones dados).
  app.post('/api/patients/:id/record/plan', auth,
    requireRoles('admin', 'director', 'dentist', 'finance'), wrap(async (req, res) => {
      const id = Number(req.params.id);
      if (!(await patientExists(id))) return res.status(404).json({ error: 'El paciente no existe' });
      const body = req.body || {};
      let items = Array.isArray(body.items) ? body.items : null;
      if (!items) {
        const dx = await pool.query(
          "SELECT data FROM record_sections WHERE patient_id=$1 AND section='dxtx'", [id]);
        const catalog = await pool.query('SELECT name, price FROM treatment_catalog WHERE active=TRUE');
        const prices = Object.fromEntries(catalog.rows.map(c => [c.name, Number(c.price)]));
        items = [];
        for (const row of dx.rows[0]?.data?.rows || []) {
          const chosen = (row.tx || []).find(Boolean);
          if (chosen) items.push({ tooth: row.tooth, procedure: chosen, qty: 1, unit_price: prices[chosen] || 0 });
        }
      }
      if (!items.length) return res.status(400).json({ error: 'No hay tratamientos Tx para generar el plan' });
      const clean = [];
      for (const it of items.slice(0, 60)) {
        const procedure = cleanText(it.procedure, 160);
        const qty = Math.min(20, Math.max(1, parseInt(it.qty, 10) || 1));
        const price = V.moneyAmount(it.unit_price ?? 0, { allowZero: true });
        if (!procedure || price.error) return res.status(400).json({ error: 'Renglón del plan no válido' });
        if (it.tooth && !FDI.test(String(it.tooth))) return res.status(400).json({ error: 'Pieza dental no válida' });
        clean.push({ tooth: it.tooth ? String(it.tooth) : null, procedure, qty, unit_price: price.value });
      }
      const amount = clean.reduce((s, i) => s + i.qty * i.unit_price, 0);
      const disc = V.moneyAmount(body.discount ?? 0, { allowZero: true });
      const adv = V.moneyAmount(body.advance ?? 0, { allowZero: true });
      if (disc.error || adv.error || disc.value > amount) {
        return res.status(400).json({ error: 'Descuento o anticipo no válido' });
      }
      const count = await pool.query('SELECT COUNT(*)::int AS n FROM budgets');
      const folio = `PRES-${String(count.rows[0].n + 1).padStart(4, '0')}`;
      const concept = clean.map(i => `${i.procedure}${i.tooth ? ' pieza ' + i.tooth : ''}`).join('; ').slice(0, 500);
      const b = await pool.query(
        `INSERT INTO budgets (folio, patient_id, dentist, concept, amount, discount, plan_status, advance)
         VALUES ($1,$2,$3,$4,$5,$6,'propuesto',$7) RETURNING *`,
        [folio, id, cleanText(body.dentist, 120) || req.user.name, concept, amount, disc.value, adv.value]);
      for (const i of clean) {
        await pool.query(
          'INSERT INTO budget_items (budget_id, tooth, procedure, qty, unit_price) VALUES ($1,$2,$3,$4,$5)',
          [b.rows[0].id, i.tooth, i.procedure, i.qty, i.unit_price]);
      }
      await audit(req.user.email, req.ip, 'plan_generado', `${folio} paciente ${id}`);
      res.status(201).json({ ...b.rows[0], items: clean, total: amount - disc.value });
    }));

  app.patch('/api/budgets/:id/plan-status', auth,
    requireRoles('admin', 'director', 'dentist', 'finance'), wrap(async (req, res) => {
      const status = (req.body || {}).plan_status;
      if (!PLAN_STATUSES.includes(status)) {
        return res.status(400).json({ error: `Estatus del plan no válido. Opciones: ${PLAN_STATUSES.join(', ')}` });
      }
      const r = await pool.query('UPDATE budgets SET plan_status=$1 WHERE id=$2 RETURNING *',
        [status, Number(req.params.id)]);
      if (!r.rows[0]) return res.status(404).json({ error: 'Presupuesto no encontrado' });
      await audit(req.user.email, req.ip, 'plan_estatus', `${r.rows[0].folio} → ${status}`);
      res.json(r.rows[0]);
    }));

  app.get('/api/treatment-catalog', auth, wrap(async (req, res) => {
    res.json((await pool.query('SELECT * FROM treatment_catalog WHERE active=TRUE ORDER BY id')).rows);
  }));
  app.put('/api/treatment-catalog/:id', auth,
    requireRoles('admin', 'director', 'dentist'), wrap(async (req, res) => {
      const price = V.moneyAmount((req.body || {}).price ?? 0, { allowZero: true });
      if (price.error) return res.status(400).json({ error: price.error });
      const r = await pool.query('UPDATE treatment_catalog SET price=$1 WHERE id=$2 RETURNING *',
        [price.value, Number(req.params.id)]);
      if (!r.rows[0]) return res.status(404).json({ error: 'Tratamiento no encontrado' });
      await audit(req.user.email, req.ip, 'catalogo_precio_editado', r.rows[0].name);
      res.json(r.rows[0]);
    }));

  app.post('/api/patients/:id/consultations', auth,
    requireRoles('admin', 'director', 'dentist', 'reception'), wrap(async (req, res) => {
      const id = Number(req.params.id);
      if (!(await patientExists(id))) return res.status(404).json({ error: 'El paciente no existe' });
      const body = req.body || {};
      let appointmentId = Number(body.appointment_id) || null;
      if (appointmentId) {
        const a = await pool.query('SELECT 1 FROM appointments WHERE id=$1 AND patient_id=$2', [appointmentId, id]);
        if (!a.rows[0]) return res.status(400).json({ error: 'La cita no pertenece a este paciente' });
      }
      const r = await pool.query(
        `INSERT INTO consultations (patient_id, appointment_id, reason, notes, created_by)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [id, appointmentId, cleanText(body.reason, 500),
         String(body.notes || '').slice(0, 10000) || null, req.user.name]);
      await audit(req.user.email, req.ip, 'consulta_registrada', `paciente ${id}`);
      res.status(201).json(r.rows[0]);
    }));

  // Recibo imprimible por abono.
  app.get('/api/payments/:id/receipt', auth, wrap(async (req, res) => {
    const r = await pool.query(
      `SELECT pay.*, b.folio, b.patient_id, b.amount AS budget_amount, b.discount,
              p.name AS patient_name
       FROM payments pay JOIN budgets b ON b.id=pay.budget_id
       JOIN patients p ON p.id=b.patient_id WHERE pay.id=$1`, [Number(req.params.id)]);
    const pay = r.rows[0];
    if (!pay) return res.status(404).json({ error: 'Abono no encontrado' });
    if (req.user.role === 'patient' && req.user.patient_id !== pay.patient_id) {
      return res.status(403).json({ error: 'Solo puedes ver tus propios recibos' });
    }
    if (!canRead(req.user.role, 'cobros')) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para esta acción' });
    }
    const paid = await pool.query(
      'SELECT COALESCE(SUM(amount),0)::float AS paid FROM payments WHERE budget_id=$1 AND id<=$2',
      [pay.budget_id, pay.id]);
    const balance = Number(pay.budget_amount) - Number(pay.discount) - Number(paid.rows[0].paid);
    const s = (await pool.query('SELECT * FROM settings WHERE id=1')).rows[0];
    await audit(req.user.email, req.ip, 'recibo_impreso', pay.folio);
    res.type('html').send(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Recibo ${esc(pay.folio)}</title><style>body{font-family:Arial,sans-serif;color:#1C1C1C;max-width:640px;margin:32px auto;padding:0 20px}
h1{color:#243D36}table{width:100%;border-collapse:collapse}td{border:1px solid #E8DFD3;padding:10px}
@media print{button{display:none}}</style></head><body>
<h1>${esc(s.center_name)}</h1><h2>Recibo de abono · ${esc(pay.folio)}</h2>
<table><tr><td>Paciente</td><td>${esc(pay.patient_name)}</td></tr>
<tr><td>Fecha</td><td>${new Date(pay.created_at).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}</td></tr>
<tr><td>Concepto</td><td>${esc(pay.concept || 'Abono a presupuesto')}</td></tr>
<tr><td>Método</td><td>${esc(pay.method)}${pay.reference ? ' · Ref. ' + esc(pay.reference) : ''}</td></tr>
<tr><td>Recibió</td><td>${esc(pay.received_by || '')}</td></tr>
<tr><td><strong>Abono</strong></td><td><strong>${money(pay.amount)}</strong></td></tr>
<tr><td><strong>Saldo restante</strong></td><td><strong>${money(balance)}</strong>${balance < 0 ? ' (saldo a favor)' : ''}</td></tr></table>
<p>Documento de demostración con datos ficticios.</p>
<p><button onclick="window.print()">Imprimir / Guardar como PDF</button></p></body></html>`);
  }));

  // Documento unificado imprimible/PDF con los 6 pasos (según rol).
  app.get('/api/patients/:id/record/print', auth, wrap(async (req, res) => {
    const id = guardPatient(req, res);
    if (!id) return;
    const p = await pool.query('SELECT * FROM patients WHERE id=$1', [id]);
    if (!p.rows[0]) return res.status(404).json({ error: 'El paciente no existe' });
    const rec = await loadRecord(id, req.user.role);
    const s = (await pool.query('SELECT * FROM settings WHERE id=1')).rows[0];
    const sec = name => rec.sections[name]?.data || null;
    const priv = sec('privacidad'), hist = sec('historia'), dx = sec('dxtx'), cons = sec('consentimiento');
    const sig = v => validSignature(v) ? `<img src="${v}" alt="Firma" style="max-width:260px;max-height:90px">` : '<em>Sin firma</em>';
    const yn = m => Object.entries(m || {}).filter(([, v]) => v.yes)
      .map(([k, v]) => `${esc(k)}${v.detail ? ': ' + esc(v.detail) : ''}`).join('<br>') || 'Sin antecedentes registrados';
    await audit(req.user.email, req.ip, 'expediente_unificado_impreso', `paciente ${id}`);
    res.type('html').send(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Expediente ${esc(p.rows[0].name)}</title>
<style>body{font-family:Georgia,serif;color:#1C1C1C;max-width:800px;margin:32px auto;padding:0 20px}
h1,h2{color:#243D36}table{width:100%;border-collapse:collapse;margin:12px 0}
td,th{border:1px solid #E8DFD3;padding:8px;text-align:left}.demo{background:#F5F2ED;padding:10px;border:1px solid #B89B72}
@media print{button{display:none}}</style></head><body>
<h1>${esc(s.center_name)}</h1>
<p class="demo"><strong>Expediente clínico unificado — DEMOSTRACIÓN.</strong> Textos y datos ficticios; revisar antes de uso real.</p>
<h2>${esc(p.rows[0].name)}</h2>
${rec.alerts.length ? `<p><strong>Alertas:</strong> ${rec.alerts.map(esc).join(' · ')}</p>` : ''}
<h2>1. Privacidad</h2>${priv ? `<p>${esc(priv.text)}</p><p>Aceptado por ${esc(priv.signer || '')} · ${esc(priv.signed_at)} · versión ${esc(priv.version)}</p>${sig(priv.signature)}` : '<p>Pendiente</p>'}
<h2>2. Identificación e historia</h2>${hist ? `<p>${esc(hist.identification?.name || '')} · ${esc(hist.identification?.birth_date || '')} · ${esc(hist.identification?.phone || '')}<br>
Motivo: ${esc(hist.reason || '—')}</p>${hist.medical ? `<p><strong>Historia médica:</strong><br>${yn(hist.medical)}</p>
<p><strong>Historia dental:</strong><br>${yn(hist.dental_history)}</p>` : '<p>Historia clínica restringida para tu rol.</p>'}` : '<p>Pendiente</p>'}
<h2>3. Odontograma Dx/Tx</h2>${dx?.rows?.length ? `<table><tr><th>Pieza</th><th>Dx</th><th>Tx1</th><th>Tx2</th><th>Tx3</th></tr>
${dx.rows.map(r => `<tr><td>${esc(r.tooth)}</td><td>${esc(r.dx || '')}</td>${r.tx.map(t => `<td>${esc(t || '')}</td>`).join('')}</tr>`).join('')}</table>` : '<p>Pendiente</p>'}
<h2>4. Plan y presupuesto</h2>${rec.budgets.map(b => `<p><strong>${esc(b.folio)}</strong> · ${esc(b.plan_status)} · Total ${money(b.total)} · Pagado ${money(b.paid)} · Saldo ${money(b.balance)}</p>
<table><tr><th>Pieza</th><th>Procedimiento</th><th>Cant.</th><th>Precio</th></tr>
${b.items.map(i => `<tr><td>${esc(i.tooth || '')}</td><td>${esc(i.procedure)}</td><td>${i.qty}</td><td>${money(i.unit_price)}</td></tr>`).join('')}</table>`).join('') || '<p>Pendiente</p>'}
<h2>5. Consentimiento</h2>${cons ? `<p>${esc(cons.text)}</p><p>Paciente/responsable: ${esc(cons.signer || '')} · Odontólogo: ${esc(cons.dentist)} · ${esc(cons.signed_at)}</p>${sig(cons.signature)} ${sig(cons.dentist_signature)}` : '<p>Pendiente</p>'}
<h2>6. Cobros</h2>${rec.budgets.map(b => `<p><strong>${esc(b.folio)}</strong></p><table><tr><th>Fecha</th><th>Concepto</th><th>Método</th><th>Abono</th><th>Saldo</th></tr>
${b.payments.map(pay => `<tr><td>${new Date(pay.created_at).toLocaleDateString('es-MX')}</td><td>${esc(pay.concept || 'Abono')}</td><td>${esc(pay.method)}</td><td>${money(pay.amount)}</td><td>${money(pay.balance_after)}</td></tr>`).join('')}</table>`).join('') || '<p>Sin cobros</p>'}
<p><button onclick="window.print()">Imprimir / Guardar como PDF</button></p></body></html>`);
  }));
}

module.exports = { registerRecordRoutes, validateSection, PRIVACY_TEXT, CONSENT_TEXT, PLAN_STATUSES };
