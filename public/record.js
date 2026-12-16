'use strict';
/* Expediente clínico unificado (demo) — 6 pasos guardados por separado.
   Usa helpers de app.js (api, esc, money, dt, session, selectedTooth). */
(function () {
  const CLINICAL = ['admin', 'director', 'dentist'];
  const MEDICAL = [['diabetes','Diabetes'],['hipertension','Hipertensión'],['corazon','Enfermedades del corazón'],
    ['asma','Asma'],['hepatitis','Hepatitis'],['vih','VIH'],['coagulacion','Trastornos de coagulación'],
    ['alergias','Alergias (medicamentos, látex, anestesia)'],['medicamentos','Medicamentos actuales'],
    ['cirugias','Cirugías previas'],['embarazo','Embarazo']];
  const DENTAL = [['ultima_visita','Última visita al dentista'],['tratamientos_previos','Tratamientos previos'],
    ['sangrado_encias','Sangrado de encías'],['dolor_actual','Dolor actual'],['sensibilidad','Sensibilidad'],
    ['bruxismo','Bruxismo'],['fumar','Hábito de fumar']];
  const DX = ['Caries','Fractura','Ausencia','Enfermedad periodontal','Restauración defectuosa','Sano','Otro'];
  const PLAN_LABELS = { propuesto: 'Propuesto', aceptado: 'Aceptado', en_tratamiento: 'En tratamiento', terminado: 'Terminado' };

  function signaturePad(id, existing) {
    return `<div class="sig-wrap"><canvas id="${id}" class="sig-pad" width="520" height="150"
      aria-label="Firma dibujada"></canvas>
      <div><button type="button" class="ghost" data-clear-sig="${id}">Borrar firma</button>
      ${existing ? '<span class="badge">Firma guardada</span>' : ''}</div></div>`;
  }
  function initPad(id, existing) {
    const cv = document.getElementById(id);
    if (!cv) return null;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.strokeStyle = '#243D36'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    let drawn = false;
    if (existing) {
      const img = new Image();
      img.onload = () => { ctx.drawImage(img, 0, 0, cv.width, cv.height); drawn = true; };
      img.src = existing;
    }
    let drawing = false, last = null;
    const pos = e => {
      const r = cv.getBoundingClientRect();
      const t = e.touches ? e.touches[0] : e;
      return { x: (t.clientX - r.left) * cv.width / r.width, y: (t.clientY - r.top) * cv.height / r.height };
    };
    const start = e => { drawing = true; last = pos(e); e.preventDefault(); };
    const move = e => {
      if (!drawing) return;
      const p = pos(e);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p; drawn = true; e.preventDefault();
    };
    const end = () => { drawing = false; };
    cv.addEventListener('mousedown', start); cv.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    cv.addEventListener('touchstart', start, { passive: false });
    cv.addEventListener('touchmove', move, { passive: false });
    cv.addEventListener('touchend', end);
    const clear = document.querySelector(`[data-clear-sig="${id}"]`);
    if (clear) clear.onclick = () => {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); drawn = false;
    };
    return () => drawn ? cv.toDataURL('image/png') : null;
  }
  const field = (label, id, value, type = 'text') =>
    `<label>${label}<input id="${id}" type="${type}" value="${esc(value || '')}"></label>`;
  const checkRows = (prefix, defs, data) => defs.map(([k, label]) => {
    const v = (data || {})[k] || {};
    return `<div class="check-row"><label class="check"><input type="checkbox" id="${prefix}-${k}" ${v.yes ? 'checked' : ''}> ${label}</label>
      <input id="${prefix}-${k}-detail" placeholder="Detalle" value="${esc(v.detail || '')}"></div>`;
  }).join('');
  const readChecks = (prefix, defs) => Object.fromEntries(defs.map(([k]) => [k, {
    yes: document.getElementById(`${prefix}-${k}`)?.checked || false,
    detail: document.getElementById(`${prefix}-${k}-detail`)?.value || '',
  }]));
  const stepBadge = done => done ? '<span class="badge">Guardado</span>' : '<span class="badge warn">Pendiente</span>';

  window.renderUnifiedRecord = async function (container, patientId, patient) {
    const role = session.role;
    const rec = await api(`/api/patients/${patientId}/record`);
    const S = name => rec.sections[name]?.data || null;
    const priv = S('privacidad'), hist = S('historia'), dxtx = S('dxtx'), cons = S('consentimiento');
    const idn = hist?.identification || {};
    const canClinical = CLINICAL.includes(role);
    const canReception = canClinical || role === 'reception';
    const canFinance = canClinical || role === 'finance' || role === 'reception';
    const catalogOptions = sel => `<option value="">—</option>` + rec.catalog.map(c =>
      `<option value="${esc(c.name)}" ${c.name === sel ? 'selected' : ''}>${esc(c.name)} · ${money(c.price)}</option>`).join('');
    let dxRows = (dxtx?.rows || []).slice();

    container.innerHTML = `
    <div class="card record-card" style="margin-top:16px">
      <h2>Expediente clínico unificado <span class="badge warn">Demo</span></h2>
      <p class="muted">6 pasos que se guardan por separado. Textos y precios de demostración;
      revisar antes de uso real.</p>
      ${rec.alerts.length ? `<p class="alerts"><strong>Alertas:</strong> ${rec.alerts.map(esc).join(' · ')}</p>` : ''}
      <p>${Object.entries(rec.completion).map(([k, v]) =>
        `<span class="badge ${v ? '' : 'warn'}">${k}: ${v ? 'listo' : 'pendiente'}</span>`).join(' ')}</p>
      <p><button id="rec-print">Documento unificado imprimible / PDF</button></p>
      <p id="rec-msg" class="muted" role="status" aria-live="polite"></p>
    </div>

    <div class="card record-card"><h2>1. Privacidad ${stepBadge(rec.completion.privacidad)}</h2>
      <p>${esc(rec.privacy_text)}</p><p class="muted">Versión ${esc(rec.text_version)} · texto de demostración</p>
      ${canReception || role === 'patient' ? `<form id="rec-priv-form">
        <label class="check"><input type="checkbox" id="priv-accepted" ${priv?.accepted ? 'checked' : ''}>
        Leí y acepto el aviso de privacidad</label>
        ${field('Nombre de quien firma (paciente o responsable legal)', 'priv-signer', priv?.signer || patient.name)}
        ${signaturePad('priv-sig', priv?.signature)}
        <button>Guardar privacidad</button></form>`
      : '<p class="muted">Tu rol solo consulta este paso.</p>'}
      ${priv ? `<p class="muted">Firmado: ${esc(priv.signed_at)} (America/Mexico_City)</p>` : ''}
    </div>

    <div class="card record-card"><h2>2. Identificación e historia ${stepBadge(rec.completion.historia)}</h2>
      ${canReception ? `<form id="rec-hist-form"><div class="form-grid">
        ${field('Nombre completo', 'h-name', idn.name || patient.name)}
        ${field('Fecha de nacimiento', 'h-birth', idn.birth_date || String(patient.birth_date || '').slice(0, 10), 'date')}
        ${field('Sexo', 'h-sex', idn.sex || patient.sex)}
        ${field('Teléfono / WhatsApp', 'h-phone', idn.phone || patient.phone)}
        ${field('Correo', 'h-email', idn.email || patient.email, 'email')}
        ${field('Domicilio', 'h-address', idn.address)}
        ${field('Ocupación', 'h-occupation', idn.occupation)}
        ${field('Estado civil', 'h-marital', idn.marital_status)}
        ${field('Contacto de emergencia', 'h-em-name', idn.emergency?.name)}
        ${field('Parentesco (emergencia)', 'h-em-relation', idn.emergency?.relation)}
        ${field('Teléfono emergencia', 'h-em-phone', idn.emergency?.phone)}
        ${field('Responsable legal (menores)', 'h-gu-name', idn.guardian?.name)}
        ${field('Parentesco (responsable)', 'h-gu-relation', idn.guardian?.relation)}
        ${field('Teléfono responsable', 'h-gu-phone', idn.guardian?.phone)}
        </div>
        ${field('Motivo de consulta', 'h-reason', hist?.reason)}
        ${canClinical ? `<h3>Historia médica</h3>${checkRows('med', MEDICAL, hist?.medical)}
        <h3>Historia dental</h3>${checkRows('den', DENTAL, hist?.dental_history)}`
        : '<p class="muted">La historia clínica completa la captura el equipo clínico.</p>'}
        <button>Guardar identificación e historia</button></form>`
      : '<p class="muted">Historia clínica restringida para tu rol.</p>'}
    </div>

    <div class="card record-card"><h2>3. Odontograma Dx/Tx ${stepBadge(rec.completion.dxtx)}</h2>
      ${canClinical ? `<p class="muted">Pieza seleccionada en el odontograma: <strong>${esc(selectedTooth)}</strong>.
      Catálogo demo con precios editables en Finanzas/administración.</p>
      <form id="rec-dx-form"><div class="form-grid">
        <label>Pieza (FDI)<input id="dx-tooth" value="${esc(selectedTooth)}"></label>
        <label>Dx<select id="dx-dx">${DX.map(d => `<option>${d}</option>`).join('')}</select></label>
        <label>Tx1 (prioridad)<select id="dx-tx1">${catalogOptions('')}</select></label>
        <label>Tx2<select id="dx-tx2">${catalogOptions('')}</select></label>
        <label>Tx3<select id="dx-tx3">${catalogOptions('')}</select></label>
        </div><button>Agregar / actualizar pieza</button></form>
      <div id="dx-rows"></div>
      <p><button id="dx-save">Guardar Dx/Tx</button>
      <button id="dx-plan" class="ghost">Generar plan y presupuesto desde Tx</button></p>`
      : `<div id="dx-rows"></div><p class="muted">Dx/Tx restringido para tu rol.</p>`}
    </div>

    <div class="card record-card"><h2>4. Plan y presupuesto ${stepBadge(rec.completion.plan)}</h2>
      <div id="rec-plan">${rec.budgets.map(b => `
        <p><strong>${esc(b.folio)}</strong> · ${esc(PLAN_LABELS[b.plan_status] || b.plan_status || '')}
        · Total ${money(b.total)} · Anticipo sugerido ${money(b.advance)} · Saldo ${money(b.balance)}</p>
        ${b.items.length ? `<table><tr><th>Pieza</th><th>Procedimiento</th><th>Cant.</th><th>Precio</th><th>Subtotal</th></tr>
          ${b.items.map(i => `<tr><td>${esc(i.tooth || '')}</td><td>${esc(i.procedure)}</td><td>${i.qty}</td>
          <td>${money(i.unit_price)}</td><td>${money(i.qty * i.unit_price)}</td></tr>`).join('')}</table>` : ''}
        ${canFinance ? `<label>Estatus del plan<select data-plan-status="${b.id}">
          ${Object.entries(PLAN_LABELS).map(([v, l]) =>
            `<option value="${v}" ${b.plan_status === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></label>` : ''}`).join('') || '<p>Sin plan todavía. Genera uno desde el Dx/Tx.</p>'}</div>
    </div>

    <div class="card record-card"><h2>5. Consentimiento ${stepBadge(rec.completion.consentimiento)}</h2>
      <p>${esc(rec.consent_text)}</p><p class="muted">Versión ${esc(rec.text_version)} · texto de demostración</p>
      ${canClinical ? `<form id="rec-cons-form">
        <label class="check"><input type="checkbox" id="cons-accepted" ${cons?.accepted ? 'checked' : ''}>
        Acepto el consentimiento del plan</label>
        ${field('Nombre de quien firma', 'cons-signer', cons?.signer || patient.name)}
        ${signaturePad('cons-sig', cons?.signature)}
        ${field('Odontólogo', 'cons-dentist', cons?.dentist || session.name)}
        ${signaturePad('cons-dsig', cons?.dentist_signature)}
        <button>Guardar consentimiento</button></form>`
      : cons ? '<p><span class="badge">Consentimiento firmado</span></p>' : '<p class="muted">Pendiente de firma con el equipo clínico.</p>'}
    </div>

    <div class="card record-card"><h2>6. Cobros ${stepBadge(rec.completion.cobros)}</h2>
      ${rec.budgets.map(b => `<p><strong>${esc(b.folio)}</strong> · Total ${money(b.total)}
        · Pagado ${money(b.paid)} · <strong>Saldo ${money(b.balance)}</strong>
        ${b.balance < 0 ? '<span class="badge">Saldo a favor</span>' : ''}</p>
        ${b.payments.length ? `<table><tr><th>Fecha</th><th>Concepto</th><th>Método</th><th>Referencia</th>
          <th>Recibió</th><th>Abono</th><th>Saldo corrido</th><th></th></tr>
          ${b.payments.map(p => `<tr><td>${dt(p.created_at)}</td><td>${esc(p.concept || 'Abono')}</td>
            <td>${esc(p.method)}</td><td>${esc(p.reference || '')}</td><td>${esc(p.received_by || '')}</td>
            <td>${money(p.amount)}</td><td>${money(p.balance_after)}</td>
            <td><button data-receipt="${p.id}">Recibo</button></td></tr>`).join('')}</table>` : '<p>Sin abonos.</p>'}
        ${canFinance ? `<form data-pay-form="${b.id}"><div class="form-grid">
          <label>Abono<input name="amount" type="number" min="0.01" step="0.01" required></label>
          <label>Concepto<input name="concept" placeholder="Abono a tratamiento"></label>
          <label>Método<select name="method"><option>Efectivo</option><option>Tarjeta</option>
            <option>Transferencia</option><option>SPEI</option></select></label>
          <label>Referencia<input name="reference"></label>
          </div>
          <label class="check"><input type="checkbox" name="allow_credit">
          Permitir saldo a favor si paga de más</label>
          <button>Registrar abono</button></form>` : ''}`).join('') || '<p>Sin presupuesto para cobrar todavía.</p>'}
    </div>

    <div class="card record-card"><h2>Consultas por visita</h2>
      ${rec.consultations.map(cn => `<p><strong>${dt(cn.created_at)}</strong> · ${esc(cn.reason || '')}
        ${cn.appointment_id ? `· cita ${cn.appointment_id}` : ''}<br>${esc(cn.notes || '')}
        <br><small>${esc(cn.created_by || '')}</small></p>`).join('') || '<p>Sin consultas registradas.</p>'}
      ${canReception ? `<form id="rec-consult-form">
        ${field('Motivo de la visita', 'consult-reason', '')}
        <label>Notas de la consulta<textarea id="consult-notes"></textarea></label>
        <button>Registrar consulta</button></form>` : ''}
    </div>`;

    const msg = t => { const m = document.getElementById('rec-msg'); if (m) m.textContent = t; };
    const refresh = async t => { await window.renderUnifiedRecord(container, patientId, patient); msg(t); };
    const guard = fn => async e => {
      e.preventDefault();
      try { await fn(e); } catch (err) { msg(err.message); alert(err.message); }
    };
    const getPrivSig = initPad('priv-sig', priv?.signature);
    const getConsSig = initPad('cons-sig', cons?.signature);
    const getDentistSig = initPad('cons-dsig', cons?.dentist_signature);
    const val = id => document.getElementById(id)?.value || '';

    const printBtn = document.getElementById('rec-print');
    if (printBtn) printBtn.onclick = async () => {
      const r = await fetch(`/api/patients/${patientId}/record/print`,
        { headers: { Authorization: 'Bearer ' + session.token } });
      const w = window.open('', '_blank');
      w.document.write(await r.text()); w.document.close();
    };
    container.querySelectorAll('[data-receipt]').forEach(b => b.onclick = async () => {
      const r = await fetch(`/api/payments/${b.dataset.receipt}/receipt`,
        { headers: { Authorization: 'Bearer ' + session.token } });
      const w = window.open('', '_blank');
      w.document.write(await r.text()); w.document.close();
    });

    const privForm = document.getElementById('rec-priv-form');
    if (privForm) privForm.onsubmit = guard(async () => {
      await api(`/api/patients/${patientId}/record/privacidad`, { method: 'PUT', body: {
        accepted: document.getElementById('priv-accepted').checked,
        signer: val('priv-signer'), signature: getPrivSig() } });
      await refresh('Privacidad guardada.');
    });
    const histForm = document.getElementById('rec-hist-form');
    if (histForm) histForm.onsubmit = guard(async () => {
      await api(`/api/patients/${patientId}/record/historia`, { method: 'PUT', body: {
        identification: { name: val('h-name'), birth_date: val('h-birth'), sex: val('h-sex'),
          phone: val('h-phone'), email: val('h-email'), address: val('h-address'),
          occupation: val('h-occupation'), marital_status: val('h-marital'),
          emergency: { name: val('h-em-name'), relation: val('h-em-relation'), phone: val('h-em-phone') },
          guardian: { name: val('h-gu-name'), relation: val('h-gu-relation'), phone: val('h-gu-phone') } },
        reason: val('h-reason'),
        ...(canClinical ? { medical: readChecks('med', MEDICAL), dental_history: readChecks('den', DENTAL) } : {}) } });
      await refresh('Identificación e historia guardadas.');
    });

    const drawDx = () => {
      const el = document.getElementById('dx-rows');
      if (!el) return;
      el.innerHTML = dxRows.length ? `<table><tr><th>Pieza</th><th>Dx</th><th>Tx1</th><th>Tx2</th><th>Tx3</th><th></th></tr>
        ${dxRows.map((r, i) => `<tr><td>${esc(r.tooth)}</td><td>${esc(r.dx || '')}</td>
          ${r.tx.map(t => `<td>${esc(t || '')}</td>`).join('')}
          <td>${canClinical ? `<button type="button" data-dx-del="${i}">Quitar</button>` : ''}</td></tr>`).join('')}</table>`
        : '<p>Sin piezas Dx/Tx registradas.</p>';
      el.querySelectorAll('[data-dx-del]').forEach(b => b.onclick = () => {
        dxRows.splice(Number(b.dataset.dxDel), 1); drawDx();
      });
    };
    drawDx();
    const dxForm = document.getElementById('rec-dx-form');
    if (dxForm) dxForm.onsubmit = guard(async () => {
      const row = { tooth: val('dx-tooth'), dx: val('dx-dx'),
        tx: [val('dx-tx1') || null, val('dx-tx2') || null, val('dx-tx3') || null] };
      const i = dxRows.findIndex(r => r.tooth === row.tooth);
      if (i >= 0) dxRows[i] = row; else dxRows.push(row);
      drawDx(); msg(`Pieza ${row.tooth} lista; guarda el Dx/Tx para conservarla.`);
    });
    const dxSave = document.getElementById('dx-save');
    if (dxSave) dxSave.onclick = guard(async () => {
      await api(`/api/patients/${patientId}/record/dxtx`, { method: 'PUT', body: { rows: dxRows } });
      await refresh('Odontograma Dx/Tx guardado.');
    });
    const dxPlan = document.getElementById('dx-plan');
    if (dxPlan) dxPlan.onclick = guard(async () => {
      await api(`/api/patients/${patientId}/record/dxtx`, { method: 'PUT', body: { rows: dxRows } });
      const discount = Number(prompt('Descuento del plan (0 si no aplica):', '0')) || 0;
      const advance = Number(prompt('Anticipo sugerido (0 si no aplica):', '0')) || 0;
      const plan = await api(`/api/patients/${patientId}/record/plan`,
        { method: 'POST', body: { discount, advance } });
      await refresh(`Plan ${plan.folio} generado desde Tx por ${money(plan.total)}.`);
    });

    container.querySelectorAll('[data-plan-status]').forEach(sel => sel.onchange = guard(async () => {
      await api(`/api/budgets/${sel.dataset.planStatus}/plan-status`,
        { method: 'PATCH', body: { plan_status: sel.value } });
      await refresh('Estatus del plan actualizado.');
    }));
    const consForm = document.getElementById('rec-cons-form');
    if (consForm) consForm.onsubmit = guard(async () => {
      await api(`/api/patients/${patientId}/record/consentimiento`, { method: 'PUT', body: {
        accepted: document.getElementById('cons-accepted').checked, signer: val('cons-signer'),
        signature: getConsSig(), dentist: val('cons-dentist'), dentist_signature: getDentistSig(),
        budget_id: rec.budgets[0]?.id || null } });
      await refresh('Consentimiento guardado.');
    });
    container.querySelectorAll('[data-pay-form]').forEach(form => form.onsubmit = guard(async () => {
      const fd = new FormData(form);
      await api(`/api/budgets/${form.dataset.payForm}/payments`, { method: 'POST', body: {
        amount: Number(fd.get('amount')), concept: fd.get('concept'), method: fd.get('method'),
        reference: fd.get('reference'), allow_credit: fd.get('allow_credit') === 'on' } });
      await refresh('Abono registrado con saldo corrido.');
    }));
    const consultForm = document.getElementById('rec-consult-form');
    if (consultForm) consultForm.onsubmit = guard(async () => {
      await api(`/api/patients/${patientId}/consultations`, { method: 'POST', body: {
        reason: val('consult-reason'), notes: val('consult-notes') } });
      await refresh('Consulta registrada.');
    });
  };
})();
