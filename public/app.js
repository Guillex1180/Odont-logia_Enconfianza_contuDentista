'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 });
const dt = s => s ? new Date(s).toLocaleString('es-MX') : '';
let session = JSON.parse(localStorage.getItem('dental-session') || 'null');
let currentPatient = null, selectedTooth = '46', agendaMode = 'dia', staffMsg = '';
const ROLE_LIST = [['dentist','Odontólogo'],['director','Director médico'],['reception','Recepción'],
  ['assistant','Asistente'],['finance','Finanzas'],['inventory','Inventario'],
  ['admin','Administrador'],['patient','Paciente']];
const WA_ROLES = ['admin', 'director', 'dentist', 'reception'];
const ROLE_LABELS = Object.fromEntries(ROLE_LIST);
const SPECIALTIES = ['Odontología general','Ortodoncia','Endodoncia','Periodoncia',
  'Implantología','Odontopediatría','Cirugía maxilofacial','Rehabilitación oral','Estética dental'];

// Evita registros duplicados por doble clic: una misma petición de escritura
// (método + ruta + cuerpo) no se reenvía mientras la anterior sigue en curso.
const inFlight = new Set();
async function api(path, opts = {}) {
  const method = opts.method || 'GET';
  const lockKey = method === 'GET' ? null : `${method} ${path} ${JSON.stringify(opts.body || '')}`;
  if (lockKey) {
    if (inFlight.has(lockKey)) throw new Error('La operación ya se está procesando. Espera un momento.');
    inFlight.add(lockKey);
  }
  try { return await apiRequest(path, opts); } finally { if (lockKey) inFlight.delete(lockKey); }
}
async function apiRequest(path, opts = {}) {
  const r = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json',
      ...(session ? { Authorization: 'Bearer ' + session.token } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && session) { logout(); throw new Error('Sesión expirada'); }
  if (r.status === 429) throw new Error(data.error || 'Demasiadas solicitudes. Espera un momento.');
  if (!r.ok) { const err = new Error(data.error || 'Error ' + r.status); err.whatsapp = data.whatsapp; throw err; }
  return data;
}
function logout() {
  session = null; localStorage.removeItem('dental-session');
  $('#app').hidden = true; $('#landing-view').hidden = false;
  $('#otp-form').hidden = true; $('#login-form').hidden = false;
}
$('#logout').onclick = logout;
// Cierre de sesión por inactividad (15 min sin interacción).
const IDLE_MS = 15 * 60e3;
let idleTimer = null;
function resetIdle() {
  clearTimeout(idleTimer);
  if (!session) return;
  idleTimer = setTimeout(() => {
    if (!session) return;
    logout();
    alert('Tu sesión se cerró por inactividad.');
  }, IDLE_MS);
}
['click', 'keydown', 'mousemove', 'touchstart', 'scroll'].forEach(ev =>
  document.addEventListener(ev, resetIdle, { passive: true }));
resetIdle();

// ---------- Login ----------
async function loadAccounts() {
  try {
    const accounts = await api('/api/auth/accounts');
    $('#accounts').innerHTML = accounts.map(a =>
      `<button type="button" data-email="${esc(a.email)}">${esc(a.name)}<br>
       <small>${esc(a.specialty || a.role)} · ${esc(a.email)}</small></button>`).join('');
    document.querySelectorAll('#accounts button').forEach(b =>
      b.onclick = () => { $('#email').value = b.dataset.email; $('#password').focus(); });
  } catch { $('#accounts').innerHTML = '<p class="muted">Aún no hay cuentas: define DEMO_PASSWORD y reinicia el servicio.</p>'; }
}
$('#login-form').onsubmit = async e => {
  e.preventDefault();
  $('#login-error').hidden = true;
  try {
    const d = await api('/api/auth/login', { method: 'POST',
      body: { email: $('#email').value, password: $('#password').value } });
    $('#login-form').hidden = true; $('#otp-form').hidden = false;
    if (d.test_code) {
      $('#otp-test-code').hidden = false;
      $('#otp-test-value').textContent = d.test_code;
      $('#otp').value = d.test_code;
    }
  } catch (err) { $('#login-error').textContent = err.message; $('#login-error').hidden = false; }
};
$('#otp-form').onsubmit = async e => {
  e.preventDefault();
  $('#otp-error').hidden = true;
  try {
    const d = await api('/api/auth/verify', { method: 'POST',
      body: { email: $('#email').value, code: $('#otp').value } });
    session = d; localStorage.setItem('dental-session', JSON.stringify(d));
    showApp();
  } catch (err) { $('#otp-error').textContent = err.message; $('#otp-error').hidden = false; }
};

// ---------- Navegación ----------
const VIEWS = [
  ['panel', 'Panel', ['admin','director','dentist','reception','assistant','finance','inventory']],
  ['agenda', 'Agenda', ['admin','director','dentist','reception','assistant']],
  ['pacientes', 'Pacientes', ['admin','director','dentist','reception','assistant','finance']],
  ['tratamientos', 'Tratamientos', ['admin','director','dentist','assistant']],
  ['cirugias', 'Cirugías', ['admin','director','dentist','assistant']],
  ['finanzas', 'Finanzas', ['admin','director','dentist','finance','reception']],
  ['inventario', 'Inventario', ['admin','director','inventory','assistant']],
  ['laboratorios', 'Laboratorios', ['admin','director','dentist','assistant','reception']],
  ['seguimientos', 'Seguimientos', ['admin','director','dentist','reception','assistant']],
  ['portal', 'Mi portal', ['patient']],
  ['reportes', 'Reportes', ['admin','director','finance']],
  ['personal', 'Personal / Odontólogos', ['admin','director']],
  ['config', 'Configuración', ['admin','director']],
  ['auditoria', 'Auditoría', ['admin','director']],
  ['integraciones', 'Integraciones futuras', ['admin','director','dentist','reception','assistant','finance','inventory','patient']],
];
function showApp() {
  $('#landing-view').hidden = true; $('#app').hidden = false;
  $('#who').textContent = `${session.name} · ${session.specialty || session.role}`;
  const views = VIEWS.filter(v => v[2].includes(session.role));
  $('#nav').innerHTML = views.map(v =>
    `<button data-view="${v[0]}">${v[1]}</button>`).join('');
  document.querySelectorAll('#nav button').forEach(b =>
    b.onclick = () => go(b.dataset.view));
  go(session.role === 'patient' ? 'portal' : 'panel');
}
async function go(view) {
  if (view !== 'personal') staffMsg = '';
  document.querySelectorAll('#nav button').forEach(b =>
    b.classList.toggle('active', b.dataset.view === view));
  const c = $('#content');
  c.innerHTML = '<p class="muted">Cargando…</p>';
  try { await RENDER[view](c); }
  catch (e) { c.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
}
const table = (heads, rows) => `<table><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr>${rows}</table>`;

// ---------- Vistas ----------
const RENDER = {
  async panel(c) {
    const d = await api('/api/dashboard');
    const max = Math.max(1, ...d.citas_por_dia.map(x => x.n));
    c.innerHTML = `<h1>Panel del centro</h1>
    <div class="cards">
      <div class="card"><div class="num">${d.pacientes}</div>Pacientes</div>
      <div class="card"><div class="num">${d.citas_hoy}</div>Citas de hoy</div>
      <div class="card"><div class="num">${money(d.cobrado)}</div>Cobrado</div>
      <div class="card"><div class="num">${money(d.saldo)}</div>Saldo por cobrar</div>
      <div class="card"><div class="num">${d.inventario_bajo}</div>Productos en nivel bajo</div>
      <div class="card"><div class="num">${d.seguimientos_pendientes}</div>Seguimientos pendientes</div>
    </div>
    <div class="grid2">
      <div class="card"><h2>Citas por día</h2>${d.citas_por_dia.map(x =>
        `<p>${esc(x.day)} · ${x.n}</p><div class="bar"><i style="width:${x.n / max * 100}%"></i></div>`).join('')}</div>
      <div class="card"><h2>Citas por estatus</h2>${d.citas_por_estatus.map(x =>
        `<p><span class="badge">${esc(x.status)}</span> ${x.n}</p>`).join('')}</div>
    </div>`;
  },
  async agenda(c) {
    const rows = await api('/api/appointments');
    const patients = await api('/api/patients');
    const dentists = await api('/api/dentists');
    const now = new Date();
    const inRange = r => {
      const d = new Date(r.starts_at);
      if (agendaMode === 'dia') return d.toDateString() === now.toDateString();
      if (agendaMode === 'semana') return d >= new Date(now.toDateString()) && d < new Date(now.getTime() + 7 * 86400e3);
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    };
    const shown = rows.filter(inRange);
    c.innerHTML = `<h1>Agenda</h1>
    <p>${['dia','semana','mes'].map(m =>
      `<button data-mode="${m}" class="seg ${agendaMode === m ? 'active' : ''}">${m}</button>`).join(' ')}</p>
    ${WA_ROLES.includes(session.role) ? `<p><button id="wa-due" class="ghost">Enviar recordatorios WhatsApp (citas en las próximas 24 h)</button></p>
    <div id="wa-result" class="muted" role="status" aria-live="polite"></div>` : ''}
    ${table(['Paciente','Odontólogo','Consultorio','Inicio','Fin','Motivo','Estatus','WhatsApp'],
      shown.map(r => `<tr><td>${esc(r.patient_name)}</td><td>${esc(r.dentist)}</td><td>${esc(r.office)}</td>
        <td>${dt(r.starts_at)}</td><td>${dt(r.ends_at)}</td><td>${esc(r.reason)}</td>
        <td><span class="badge">${esc(r.status)}</span></td>
        <td><span class="badge ${r.wa_status === 'failed' ? 'warn' : ''}" id="wa-st-${r.id}">${esc(r.wa_label || 'Sin enviar')}</span>
          ${r.wa_status === 'failed' && r.wa_error ? `<br><small class="error">${esc(r.wa_error)}</small>` : ''}
          ${WA_ROLES.includes(session.role) && r.status !== 'Cancelada' ? `<br><button class="ghost" data-wa="${r.id}">Enviar recordatorio WhatsApp</button>` : ''}</td></tr>`).join('') ||
        '<tr><td colspan="8">Sin citas en este periodo</td></tr>')}
    <div class="card" style="margin-top:16px"><h2>Nueva cita (rechaza traslapes)</h2>
    <form id="appt-form">
      <label>Paciente<select id="a-patient">${patients.map(p =>
        `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
      <label>Odontólogo<select id="a-dentist" ${dentists.length ? '' : 'disabled'}>${dentists.length
        ? dentists.map(d => `<option value="${esc(d.name)}">${esc(d.name)}${d.specialty ? ' — ' + esc(d.specialty) : ''}</option>`).join('')
        : '<option value="">Sin odontólogos activos</option>'}</select></label>
      ${dentists.length ? '' : '<p class="muted">Agrega odontólogos en <strong>Personal / Odontólogos</strong> para poder agendar.</p>'}
      <label>Consultorio<select id="a-office"><option>Consultorio 1</option><option>Consultorio 2</option><option>Consultorio 3</option></select></label>
      <label>Inicio<input id="a-start" type="datetime-local" required></label>
      <label>Fin<input id="a-end" type="datetime-local" required></label>
      <label>Motivo<input id="a-reason"></label>
      <button ${dentists.length ? '' : 'disabled'}>Agendar</button><p id="a-error" class="error" hidden></p>
    </form></div>`;
    c.querySelectorAll('[data-wa]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try {
        await api('/api/whatsapp/send-reminder', { method: 'POST', body: { appointmentId: Number(b.dataset.wa) } });
        go('agenda');
      } catch (e) {
        alert('WhatsApp: ' + e.message + (e.whatsapp && e.whatsapp.detail ? '\n' + JSON.stringify(e.whatsapp.detail) : ''));
        go('agenda');
      }
    });
    if ($('#wa-due')) $('#wa-due').onclick = async () => {
      $('#wa-due').disabled = true;
      $('#wa-result').textContent = 'Enviando…';
      try {
        const r = await api('/api/whatsapp/send-due-reminders', { method: 'POST' });
        $('#wa-result').innerHTML = `Citas en 24 h sin recordatorio: ${r.total}. Enviadas: ${r.sent}. Con error: ${r.failed}.` +
          r.results.filter(x => !x.ok).map(x => `<br><span class="error">Cita ${x.appointmentId}: ${esc(x.error)}</span>`).join('');
      } catch (e) { $('#wa-result').innerHTML = `<span class="error">${esc(e.message)}</span>`; }
      $('#wa-due').disabled = false;
    };
    c.querySelectorAll('[data-mode]').forEach(b =>
      b.onclick = () => { agendaMode = b.dataset.mode; go('agenda'); });
    $('#appt-form').onsubmit = async e => {
      e.preventDefault();
      try {
        await api('/api/appointments', { method: 'POST', body: {
          patient_id: Number($('#a-patient').value), dentist: $('#a-dentist').value,
          office: $('#a-office').value, starts_at: new Date($('#a-start').value).toISOString(),
          ends_at: new Date($('#a-end').value).toISOString(), reason: $('#a-reason').value } });
        go('agenda');
      } catch (err) { $('#a-error').textContent = err.message; $('#a-error').hidden = false; }
    };
  },
  async pacientes(c) {
    const rows = await api('/api/patients');
    c.innerHTML = `<h1>Pacientes (${rows.length})</h1>
    <input id="q" placeholder="Buscar paciente…">
    <div id="plist">${patientTable(rows)}</div>
    <div class="card" style="margin-top:16px"><h2>Registrar paciente</h2>
    <form id="p-form">
      <label>Nombre<input id="p-name" required></label>
      <label>Correo<input id="p-email" type="email"></label>
      <label>Teléfono<input id="p-phone" type="tel" maxlength="30" placeholder="55 1234 5678"></label>
      <label>Fecha de nacimiento<input id="p-birth" type="date" max="${new Date().toISOString().slice(0, 10)}"></label>
      <label>Alergias<input id="p-allergies"></label>
      <button>Registrar</button><p id="p-error" class="error" hidden></p>
    </form></div>`;
    const bind = () => c.querySelectorAll('[data-patient]').forEach(b =>
      b.onclick = () => openPatient(Number(b.dataset.patient)));
    bind();
    $('#q').oninput = async e => {
      $('#plist').innerHTML = patientTable(await api('/api/patients?q=' + encodeURIComponent(e.target.value)));
      bind();
    };
    $('#p-form').onsubmit = async e => {
      e.preventDefault();
      const body = { name: $('#p-name').value, email: $('#p-email').value,
        phone: $('#p-phone').value, birth_date: $('#p-birth').value, allergies: $('#p-allergies').value };
      const btn = e.submitter || $('#p-form button'); if (btn) btn.disabled = true;
      try {
        try { await api('/api/patients', { method: 'POST', body }); }
        catch (err) {
          if (/Ya existe un paciente/.test(err.message) && confirm(err.message + '.\n¿Registrar de todos modos?')) {
            await api('/api/patients', { method: 'POST', body: { ...body, confirm_duplicate: true } });
          } else throw err;
        }
        go('pacientes');
      } catch (err) { $('#p-error').textContent = err.message; $('#p-error').hidden = false; }
      finally { if (btn) btn.disabled = false; }
    };
  },
  async tratamientos(c) {
    const rows = await api('/api/treatments');
    c.innerHTML = `<h1>Tratamientos</h1>${table(['Paciente','Tratamiento','Pieza','Odontólogo','Avance','Estatus'],
      rows.map(r => `<tr><td>${esc(r.patient_name)}</td><td>${esc(r.name)}</td><td>${esc(r.tooth)}</td>
        <td>${esc(r.dentist)}</td><td><div class="bar"><i style="width:${r.progress}%"></i></div>${r.progress}%</td>
        <td><span class="badge">${esc(r.status)}</span></td></tr>`).join(''))}`;
  },
  async cirugias(c) {
    const rows = await api('/api/surgeries');
    c.innerHTML = `<h1>Cirugías</h1>` + rows.map(s => `
      <div class="card" style="margin-bottom:14px"><h2>${esc(s.name)}</h2>
      <p>${esc(s.patient_name)} · ${esc(s.dentist)} · ${dt(s.scheduled_at)} ·
      <span class="badge">${esc(s.status)}</span></p>
      ${(s.checklist || []).map((item, i) =>
        `<label style="display:block"><input type="checkbox" data-surgery="${s.id}" data-i="${i}"
          ${item.done ? 'checked' : ''} style="width:auto"> ${esc(item.item)}</label>`).join('')}
      </div>`).join('');
    c.querySelectorAll('[data-surgery]').forEach(box => box.onchange = async () => {
      const s = rows.find(x => x.id === Number(box.dataset.surgery));
      s.checklist[Number(box.dataset.i)].done = box.checked;
      await api(`/api/surgeries/${s.id}/checklist`, { method: 'PATCH', body: { checklist: s.checklist } });
    });
  },
  async finanzas(c) { c.innerHTML = await budgetsHtml(); bindBudgets(c); },
  async inventario(c) {
    const rows = await api('/api/inventory');
    c.innerHTML = `<h1>Inventario</h1>${table(['Producto','Categoría','Existencia','Mínimo','Estado'],
      rows.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.category)}</td><td>${r.stock}</td><td>${r.min_stock}</td>
        <td>${r.stock <= r.min_stock ? '<span class="badge warn">Reponer</span>' : '<span class="badge">OK</span>'}</td></tr>`).join(''))}
    <div class="card" style="margin-top:16px"><h2>Agregar producto</h2><form id="inv-form">
      <label>Nombre<input id="i-name" required></label>
      <label>Categoría<input id="i-cat"></label>
      <label>Existencia<input id="i-stock" type="number" value="0"></label>
      <label>Mínimo<input id="i-min" type="number" value="0"></label>
      <button>Agregar</button><p id="i-error" class="error" hidden></p></form></div>`;
    $('#inv-form').onsubmit = async e => {
      e.preventDefault();
      try {
        await api('/api/inventory', { method: 'POST', body: { name: $('#i-name').value,
          category: $('#i-cat').value, stock: Number($('#i-stock').value), min_stock: Number($('#i-min').value) } });
        go('inventario');
      } catch (err) { $('#i-error').textContent = err.message; $('#i-error').hidden = false; }
    };
  },
  async laboratorios(c) {
    const rows = await api('/api/lab-orders');
    c.innerHTML = `<h1>Laboratorios</h1>${table(['Paciente','Laboratorio','Trabajo','Entrega','Estatus'],
      rows.map(r => `<tr><td>${esc(r.patient_name)}</td><td>${esc(r.lab)}</td><td>${esc(r.work)}</td>
        <td>${esc(String(r.due_date || '').slice(0, 10))}</td><td><span class="badge">${esc(r.status)}</span></td></tr>`).join(''))}`;
  },
  async seguimientos(c) {
    const rows = await api('/api/followups');
    c.innerHTML = `<h1>Seguimientos</h1>${table(['Paciente','Seguimiento','Fecha','Estatus'],
      rows.map(r => `<tr><td>${esc(r.patient_name)}</td><td>${esc(r.title)}</td>
        <td>${esc(String(r.due_date || '').slice(0, 10))}</td><td><span class="badge">${esc(r.status)}</span></td></tr>`).join(''))}`;
  },
  async portal(c) {
    const d = await api('/api/portal');
    c.innerHTML = `<h1>Hola, ${esc(d.patient.name)}</h1>
    <div class="grid2">
      <div class="card"><h2>Próxima cita</h2>${d.nextAppointment ?
        `<p>${dt(d.nextAppointment.starts_at)} · ${esc(d.nextAppointment.dentist)} · <span class="badge">${esc(d.nextAppointment.status)}</span></p>
         <p><button data-respond="confirmada" data-id="${d.nextAppointment.id}">Confirmar cita</button>
         <button class="ghost" data-respond="reagendar_solicitado" data-id="${d.nextAppointment.id}">Solicitar reagendar</button></p>` :
        '<p>Sin citas próximas</p>'}
        <p class="muted">Saldo total: <strong>${money(d.balance || 0)}</strong></p><p id="portal-msg"></p></div>
      <div class="card"><h2>Mis citas</h2>${d.appointments.map(a =>
        `<p>${dt(a.starts_at)} · ${esc(a.dentist)} · <span class="badge">${esc(a.status)}</span></p>`).join('') || '<p>Sin citas</p>'}</div>
      <div class="card"><h2>Mis tratamientos</h2>${d.treatments.map(t =>
        `<p>${esc(t.name)} — ${t.progress}%</p><div class="bar"><i style="width:${t.progress}%"></i></div>`).join('') || '<p>Sin tratamientos</p>'}</div>
    </div>
    <h2>Mis presupuestos</h2>
    ${table(['Folio','Concepto','Total','Pagado','Saldo',''],
      d.budgets.map(b => { const total = Number(b.amount) - Number(b.discount);
        return `<tr><td>${esc(b.folio)}</td><td>${esc(b.concept)}</td><td>${money(total)}</td>
        <td>${money(b.paid)}</td><td>${money(total - b.paid)}</td>
        <td><button data-print="${b.id}">Imprimir</button></td></tr>`; }).join(''))}
    <h2>Mis documentos y expediente</h2>
    <div id="unified-record"><p class="muted">Cargando…</p></div>`;
    bindPrint(c);
    c.querySelectorAll('[data-respond]').forEach(b => b.onclick = async () => {
      await api(`/api/portal/appointments/${b.dataset.id}/respond`, { method: 'POST', body: { decision: b.dataset.respond } });
      views.portal(c);
    });
    const recEl = $('#unified-record');
    if (recEl && window.renderUnifiedRecord) {
      window.renderUnifiedRecord(recEl, d.patient.id, d.patient).catch(e => {
        recEl.innerHTML = `<p class="error">${esc(e.message)}</p>`;
      });
    }
  },
  async reportes(c) {
    const s = await api('/api/reports/summary');
    c.innerHTML = `<h1>Reportes del dueño</h1>
    <div class="grid2">
      <div class="card"><h2>Operación</h2><p>Pacientes: <strong>${s.patients}</strong></p>
      ${s.appointmentsByStatus.map(x => `<p>${esc(x.status)}: ${x.total}</p>`).join('')}
      <p>Inventario bajo: <strong>${s.lowInventory}</strong></p></div>
      <div class="card"><h2>Cobros y saldos</h2><p>Presupuestado: ${money(s.billed)}</p>
      <p>Cobrado: ${money(s.paid)}</p><p>Saldo por cobrar: <strong>${money(s.balance)}</strong></p></div>
      <div class="card"><h2>WhatsApp</h2><p>Recordatorios automáticos 24 h: <strong>${s.autoReminders ? 'activados' : 'desactivados'}</strong></p>
      ${s.whatsapp.map(x => `<p>${esc(x.estado)}: ${x.total}</p>`).join('')}</div>
      <div class="card"><h2>Solicitudes de reagendar</h2>
      ${s.rescheduleRequests.map(x => `<p>${esc(x.paciente)} · ${dt(x.starts_at)} · ${esc(x.dentist)}</p>`).join('') || '<p>Sin solicitudes</p>'}</div>
    </div><h2>Exportación CSV</h2>
    ${['pacientes','citas','presupuestos','inventario'].map(k =>
      `<p><button data-csv="${k}">Descargar ${k}.csv</button></p>`).join('')}`;
    c.querySelectorAll('[data-csv]').forEach(b => b.onclick = async () => {
      const r = await fetch(`/api/reports/${b.dataset.csv}.csv`,
        { headers: { Authorization: 'Bearer ' + session.token } });
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = b.dataset.csv + '.csv'; a.click();
    });
  },

  async personal(c) {
    const [staff, patients] = await Promise.all([
      api('/api/staff'), api('/api/patients').catch(() => [])]);
    const isAdmin = session.role === 'admin';
    const roleOptions = sel => ROLE_LIST.map(([v, label]) =>
      `<option value="${v}" ${v === sel ? 'selected' : ''}>${label}</option>`).join('');
    const patientOptions = sel => patients.map(p =>
      `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    const staffFields = (prefix, u = {}) => `
      <div class="form-grid">
      <label>Nombre completo<input id="${prefix}-name" required value="${esc(u.name || '')}"></label>
      <label>Rol<select id="${prefix}-role">${roleOptions(u.role || 'dentist')}</select></label>
      <label data-clinical="${prefix}">Especialidad<input id="${prefix}-specialty" list="specialties"
        value="${esc(u.specialty || '')}" placeholder="Odontología general"></label>
      <label data-clinical="${prefix}">Cédula profesional<input id="${prefix}-license"
        value="${esc(u.license || '')}" placeholder="Opcional"></label>
      <label data-patient="${prefix}" hidden>Paciente vinculado<select id="${prefix}-patient">
        ${patientOptions(u.patient_id)}</select></label>
      </div>`;
    c.innerHTML = `<h1>Personal / Odontólogos (${staff.length})</h1>
    <p class="muted">Cuentas del centro: odontólogos, recepción, asistentes y demás roles.
    Los odontólogos activos aparecen en Agenda y en presupuestos; el director médico
    también puede atender. Las cuentas desactivadas no pueden iniciar sesión.</p>
    <p id="staff-msg" class="notice" ${staffMsg ? '' : 'hidden'}>${esc(staffMsg)}</p>
    <p id="staff-error" class="error" hidden></p>
    <datalist id="specialties">${SPECIALTIES.map(x => `<option value="${x}">`).join('')}</datalist>
    <div class="card" style="margin-bottom:16px"><h2>Agregar odontólogo o personal</h2>
    <form id="staff-form">${staffFields('st')}
      <div class="form-grid">
      <label>Correo<input id="st-email" type="email" required placeholder="nombre@centro.mx"></label>
      <label>Contraseña inicial<input id="st-password" type="password" required minlength="10"
        autocomplete="new-password" placeholder="Mínimo 10 caracteres, con letra y número o símbolo"></label>
      </div>
      <button>Crear cuenta</button></form></div>
    <div class="staff-grid">${staff.map(u => `
      <div class="card staff-card">
        <h2>${esc(u.name)}</h2>
        <p><span class="badge role">${esc(ROLE_LABELS[u.role] || u.role)}</span>
        ${u.specialty ? `<span class="badge">${esc(u.specialty)}</span>` : ''}
        <span class="badge ${u.active === false ? 'off' : ''}">${u.active === false ? 'Inactivo' : 'Activo'}</span></p>
        <p class="muted">${esc(u.email)}${u.license ? `<br>Cédula: ${esc(u.license)}` : ''}</p>
        <div class="staff-actions">
          <button class="ghost" data-edit="${u.id}">Editar</button>
          ${u.active === false
            ? `<button class="ghost" data-reactivate="${u.id}">Reactivar</button>`
            : `<button class="ghost" data-deactivate="${u.id}">Desactivar</button>`}
          ${isAdmin ? `<button class="ghost" data-reset="${u.id}">Restablecer contraseña</button>` : ''}
        </div>
        <form id="edit-${u.id}" hidden>${staffFields('ed' + u.id, u)}
          <label>Estatus<select id="ed${u.id}-active">
            <option value="true" ${u.active === false ? '' : 'selected'}>Activo</option>
            <option value="false" ${u.active === false ? 'selected' : ''}>Inactivo</option></select></label>
          <button>Guardar cambios</button></form>
        ${isAdmin ? `<form id="reset-${u.id}" hidden>
          <label>Nueva contraseña<input id="rs${u.id}-password" type="password" required
            minlength="10" autocomplete="new-password" placeholder="Mínimo 10 caracteres, con letra y número o símbolo"></label>
          <button>Restablecer contraseña</button></form>` : ''}
      </div>`).join('')}</div>`;
    const showError = e => { const el = $('#staff-error'); el.textContent = e.message; el.hidden = false; };
    const refresh = msg => { staffMsg = msg; go('personal'); };
    const toggleFields = prefix => {
      const role = $('#' + prefix + '-role').value;
      const clinical = role === 'dentist' || role === 'director';
      c.querySelectorAll(`[data-clinical="${prefix}"]`).forEach(el => { el.hidden = !clinical; });
      c.querySelectorAll(`[data-patient="${prefix}"]`).forEach(el => { el.hidden = role !== 'patient'; });
    };
    const readFields = prefix => ({
      name: $('#' + prefix + '-name').value,
      role: $('#' + prefix + '-role').value,
      specialty: $('#' + prefix + '-specialty').value,
      license: $('#' + prefix + '-license').value,
      patient_id: Number($('#' + prefix + '-patient').value) || undefined,
    });
    toggleFields('st');
    $('#st-role').onchange = () => toggleFields('st');
    $('#staff-form').onsubmit = async e => {
      e.preventDefault();
      try {
        const created = await api('/api/staff', { method: 'POST', body: {
          ...readFields('st'), email: $('#st-email').value,
          password: $('#st-password').value } });
        refresh(`Cuenta creada: ${created.name} (${ROLE_LABELS[created.role] || created.role}). Ya puede iniciar sesión.`);
      } catch (err) { showError(err); }
    };
    staff.forEach(u => {
      toggleFields('ed' + u.id);
      $('#ed' + u.id + '-role').onchange = () => toggleFields('ed' + u.id);
      $('#edit-' + u.id).onsubmit = async e => {
        e.preventDefault();
        try {
          await api('/api/staff/' + u.id, { method: 'PATCH', body: {
            ...readFields('ed' + u.id),
            active: $('#ed' + u.id + '-active').value === 'true' } });
          refresh(`Cambios guardados para ${u.name}.`);
        } catch (err) { showError(err); }
      };
      const resetForm = $('#reset-' + u.id);
      if (resetForm) resetForm.onsubmit = async e => {
        e.preventDefault();
        try {
          await api(`/api/staff/${u.id}/reset-password`, { method: 'POST',
            body: { password: $('#rs' + u.id + '-password').value } });
          refresh(`Contraseña restablecida para ${u.name}.`);
        } catch (err) { showError(err); }
      };
    });
    c.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
      const f = $('#edit-' + b.dataset.edit); f.hidden = !f.hidden;
    });
    c.querySelectorAll('[data-reset]').forEach(b => b.onclick = () => {
      const f = $('#reset-' + b.dataset.reset); f.hidden = !f.hidden;
    });
    c.querySelectorAll('[data-deactivate]').forEach(b => b.onclick = async () => {
      try {
        await api(`/api/staff/${b.dataset.deactivate}/deactivate`, { method: 'POST', body: {} });
        refresh('Cuenta desactivada: ya no puede iniciar sesión.');
      } catch (err) { showError(err); }
    });
    c.querySelectorAll('[data-reactivate]').forEach(b => b.onclick = async () => {
      try {
        await api(`/api/staff/${b.dataset.reactivate}/reactivate`, { method: 'POST', body: {} });
        refresh('Cuenta reactivada.');
      } catch (err) { showError(err); }
    });
  },
  async config(c) {
    const s = await api('/api/settings');
    c.innerHTML = `<h1>Configuración del centro</h1><div class="card"><form id="s-form">
      <label>Nombre del centro<input id="s-name" value="${esc(s.center_name)}"></label>
      <label>Dirección<input id="s-address" value="${esc(s.address)}"></label>
      <label>Teléfono<input id="s-phone" value="${esc(s.phone)}"></label>
      <label>Correo<input id="s-email" value="${esc(s.email)}"></label>
      <label>Horarios<input id="s-hours" value="${esc(s.hours)}"></label>
      <button>Guardar</button><p id="s-msg"></p></form></div>`;
    $('#s-form').onsubmit = async e => {
      e.preventDefault();
      await api('/api/settings', { method: 'PUT', body: {
        center_name: $('#s-name').value, address: $('#s-address').value,
        phone: $('#s-phone').value, email: $('#s-email').value, hours: $('#s-hours').value } });
      $('#s-msg').textContent = 'Guardado.';
    };
  },
  async auditoria(c) {
    const rows = await api('/api/audit');
    c.innerHTML = `<h1>Auditoría</h1>${table(['Fecha','Usuario','Acción','Detalle'],
      rows.map(r => `<tr><td>${dt(r.created_at)}</td><td>${esc(r.email)}</td>
        <td>${esc(r.action)}</td><td>${esc(r.details)}</td></tr>`).join(''))}`;
  },
  async integraciones(c) {
    c.innerHTML = `<h1>Integraciones futuras</h1>
    <div class="grid2">${[
      ['WhatsApp real', 'Recordatorios y confirmaciones con WhatsApp Cloud API. Requiere cuenta y plantillas aprobadas; no se simulan envíos.'],
      ['DICOM', 'Visor de radiografías DICOM con Cornerstone3D. Hoy solo se registran nombres de archivo.'],
      ['CFDI', 'Facturación electrónica con un PAC autorizado. No se emiten facturas en esta versión.'],
      ['Agentes de IA', 'Copiloto clínico y agentes especializados con permisos y supervisión profesional. No diagnostican ni prescriben de forma autónoma.'],
      ['Odontograma 3D', 'Modelo 3D demostrativo e importación STL/OBJ/GLB en una fase posterior.'],
    ].map(([t, d]) => `<div class="card"><h2>${t}</h2><p>${d}</p>
      <span class="badge warn">Integración futura</span></div>`).join('')}</div>`;
  },
};

function patientTable(rows) {
  return table(['Paciente','Correo','Teléfono','Estatus',''],
    rows.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.email)}</td><td>${esc(p.phone)}</td>
      <td><span class="badge">${esc(p.status)}</span></td>
      <td><button data-patient="${p.id}">Expediente</button></td></tr>`).join(''));
}

// ---------- Expediente y odontograma ----------
const PERMANENT = [18,17,16,15,14,13,12,11,21,22,23,24,25,26,27,28,48,47,46,45,44,43,42,41,31,32,33,34,35,36,37,38];
const TEMPORARY = [55,54,53,52,51,61,62,63,64,65,85,84,83,82,81,71,72,73,74,75];
function toothSvg(condition) {
  const fill = { Caries: '#C08552', Restauración: '#929B89', Ausente: '#CFC6B8', Sano: '#FFFFFF' }[condition] || '#FFFFFF';
  return `<svg viewBox="0 0 40 40" aria-hidden="true">
    <path d="M8 6 Q20 0 32 6 Q36 16 31 24 L28 38 Q24 38 22 28 Q20 24 18 28 Q16 38 12 38 L9 24 Q4 16 8 6Z"
      fill="${fill}" stroke="#B89B72" stroke-width="1.4"/></svg>`;
}
async function openPatient(id) {
  currentPatient = id;
  const c = $('#content');
  const d = await api('/api/patients/' + id);
  const p = d.patient;
  const latest = {};
  [...d.findings].reverse().forEach(f => { latest[f.tooth] = f; });
  const odo = teeth => `<div class="odo">${teeth.map(t =>
    `<button type="button" class="tooth ${String(t) === selectedTooth ? 'sel' : ''}" data-tooth="${t}">
       ${toothSvg(latest[t] && latest[t].condition)}${t}</button>`).join('')}</div>`;
  const history = d.findings.filter(f => f.tooth === selectedTooth);
  c.innerHTML = `<button id="back">← Pacientes</button>
  <h1>${esc(p.name)}</h1>
  <p><span class="badge">${esc(p.status)}</span> ${esc(p.email || '')} · ${esc(p.phone || '')}</p>
  <div class="grid2">
    <div class="card"><h2>Historia clínica</h2>
      <p><strong>Alergias:</strong> ${esc(p.allergies || '—')}</p>
      <p><strong>Antecedentes:</strong> ${esc(p.conditions || '—')}</p>
      <p><strong>Medicamentos:</strong> ${esc(p.medications || '—')}</p></div>
    <div class="card"><h2>Notas firmadas y adendas</h2>
      ${d.notes.map(n => `<p><strong>${esc(n.title)}</strong> ${n.signed ? '<span class="badge">Firmada</span>' : ''}
        ${n.addendum_of ? '<span class="badge warn">Adenda</span>' : ''}<br>${esc(n.body)}
        <br><small>${esc(n.author)} · ${dt(n.created_at)}</small></p>`).join('') || '<p>Sin notas</p>'}
      <form id="note-form"><label>Título<input id="n-title" required></label>
      <label>Nota<textarea id="n-body"></textarea></label>
      <label><input id="n-signed" type="checkbox" style="width:auto"> Firmar nota</label>
      <button>Agregar nota</button><p id="n-error" class="error" hidden></p></form></div>
  </div>
  <div class="card" style="margin-top:16px"><h2>Odontograma FDI — permanentes (32)</h2>${odo(PERMANENT)}
    <h3>Temporales (20)</h3>${odo(TEMPORARY)}
    <p class="muted">Leyenda: terracota caries · oliva restauración · arena ausente · porcelana sano.</p>
    <h3>Pieza ${esc(selectedTooth)} — historial</h3>
    ${history.map(f => `<p>${esc(f.condition)} · ${esc(f.surface || '')} · ${esc(f.observation)}
      <small>${esc(f.author)} · ${dt(f.created_at)}</small></p>`).join('') || '<p>Sin hallazgos en esta pieza</p>'}
    <form id="finding-form">
      <label>Superficie<select id="f-surface"><option>Oclusal</option><option>Mesial</option>
      <option>Distal</option><option>Vestibular</option><option>Lingual</option></select></label>
      <label>Condición<select id="f-condition"><option>Caries</option><option>Sano</option>
      <option>Restauración</option><option>Ausente</option></select></label>
      <label>Observación<input id="f-obs"></label>
      <button>Registrar en pieza ${esc(selectedTooth)}</button>
      <p id="f-error" class="error" hidden></p></form></div>
  <div class="grid2" style="margin-top:16px">
    <div class="card"><h2>Tratamientos</h2>${d.treatments.map(t =>
      `<p>${esc(t.name)} · pieza ${esc(t.tooth)} — ${t.progress}%</p>
       <div class="bar"><i style="width:${t.progress}%"></i></div>`).join('') || '<p>Sin tratamientos</p>'}</div>
    <div class="card"><h2>Fotos y radiografías</h2>
      ${d.images.map(i => `<p>${esc(i.kind)} · ${esc(i.filename)} <small>${dt(i.created_at)}</small></p>`).join('') ||
        '<p>Sin archivos registrados. DICOM: integración futura.</p>'}
      <form id="img-form"><label>Tipo<select id="img-kind"><option>Foto</option><option>Radiografía</option><option>Panorámica</option><option>Escaneo</option><option>Documento</option></select></label>
      <label>Nombre de archivo<input id="img-name" required placeholder="radiografia-46.jpg" accept=".jpg,.jpeg,.png,.webp,.dcm,.pdf"></label>
      <button>Registrar archivo</button><p id="img-error" class="error" hidden></p></form></div>
  </div>
  <h2>Presupuestos del paciente</h2>
  ${table(['Folio','Concepto','Total','Pagado','Saldo',''],
    d.budgets.map(b => { const total = Number(b.amount) - Number(b.discount);
      return `<tr><td>${esc(b.folio)}</td><td>${esc(b.concept)}</td><td>${money(total)}</td>
      <td>${money(b.paid)}</td><td>${money(total - b.paid)}</td>
      <td><button data-print="${b.id}">Imprimir</button></td></tr>`; }).join(''))}
  <div id="unified-record"><p class="muted">Cargando expediente unificado…</p></div>`;
  $('#back').onclick = () => go('pacientes');
  c.querySelectorAll('[data-tooth]').forEach(b =>
    b.onclick = () => { selectedTooth = b.dataset.tooth; openPatient(id); });
  const wire = (formId, errId, fn) => {
    const form = $(formId);
    if (form) form.onsubmit = async e => {
      e.preventDefault();
      try { await fn(); openPatient(id); }
      catch (err) { $(errId).textContent = err.message; $(errId).hidden = false; }
    };
  };
  wire('#note-form', '#n-error', () => api(`/api/patients/${id}/notes`, { method: 'POST', body: {
    title: $('#n-title').value, body: $('#n-body').value, signed: $('#n-signed').checked } }));
  wire('#finding-form', '#f-error', () => api(`/api/patients/${id}/findings`, { method: 'POST', body: {
    tooth: selectedTooth, surface: $('#f-surface').value,
    condition: $('#f-condition').value, observation: $('#f-obs').value } }));
  wire('#img-form', '#img-error', () => api(`/api/patients/${id}/images`, { method: 'POST', body: {
    kind: $('#img-kind').value, filename: $('#img-name').value } }));
  bindPrint(c);
  const recEl = $('#unified-record');
  if (recEl && window.renderUnifiedRecord) {
    window.renderUnifiedRecord(recEl, id, p).catch(e => {
      recEl.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    });
  }
}

// ---------- Presupuestos ----------
async function budgetsHtml() {
  const rows = await api('/api/budgets');
  const patients = await api('/api/patients');
  const dentists = await api('/api/dentists').catch(() => []);
  return `<h1>Finanzas — presupuestos</h1>
  ${table(['Folio','Paciente','Concepto','Total','Pagado','Saldo','Estatus','Acciones'],
    rows.map(b => { const total = Number(b.amount) - Number(b.discount);
      return `<tr><td>${esc(b.folio)}</td><td>${esc(b.patient_name)}</td><td>${esc(b.concept)}</td>
      <td>${money(total)}</td><td>${money(b.paid)}</td><td>${money(total - b.paid)}</td>
      <td><span class="badge">${esc(b.status)}</span></td>
      <td><button data-print="${b.id}">Imprimir</button>
      <button data-pay="${b.id}">Registrar pago</button></td></tr>`; }).join(''))}
  <div class="card" style="margin-top:16px"><h2>Nuevo presupuesto</h2><form id="b-form">
    <label>Paciente<select id="b-patient">${patients.map(p =>
      `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
    <label>Odontólogo<select id="b-dentist" ${dentists.length ? '' : 'disabled'}>${dentists.length
      ? dentists.map(d => `<option value="${esc(d.name)}">${esc(d.name)}${d.specialty ? ' — ' + esc(d.specialty) : ''}</option>`).join('')
      : '<option value="">Sin odontólogos activos</option>'}</select></label>
    ${dentists.length ? '' : '<p class="muted">Agrega odontólogos en <strong>Personal / Odontólogos</strong>.</p>'}
    <label>Concepto<input id="b-concept" required></label>
    <label>Monto<input id="b-amount" type="number" min="1" step="0.01" required></label>
    <label>Descuento<input id="b-discount" type="number" min="0" step="0.01" value="0"></label>
    <button>Crear presupuesto</button><p id="b-error" class="error" hidden></p></form></div>`;
}
function bindBudgets(c) {
  bindPrint(c);
  c.querySelectorAll('[data-pay]').forEach(b => b.onclick = async () => {
    const amount = prompt('Monto del pago:');
    if (!amount) return;
    if (!(Number(amount) > 0)) { alert('Ingresa un importe válido mayor a cero'); return; }
    if (!confirm(`¿Confirmas registrar un pago de ${money(Number(amount))}?`)) return;
    try {
      await api(`/api/budgets/${b.dataset.pay}/payments`,
        { method: 'POST', body: { amount: Number(amount), method: 'Tarjeta' } });
      go('finanzas');
    } catch (e) { alert(e.message); }
  });
  const form = $('#b-form');
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    try {
      await api('/api/budgets', { method: 'POST', body: {
        patient_id: Number($('#b-patient').value), dentist: $('#b-dentist').value || undefined,
        concept: $('#b-concept').value,
        amount: Number($('#b-amount').value), discount: Number($('#b-discount').value) } });
      go('finanzas');
    } catch (err) { $('#b-error').textContent = err.message; $('#b-error').hidden = false; }
  };
}
function bindPrint(c) {
  c.querySelectorAll('[data-print]').forEach(b => b.onclick = async () => {
    const r = await fetch(`/api/budgets/${b.dataset.print}/print`,
      { headers: { Authorization: 'Bearer ' + session.token } });
    const html = await r.text();
    const w = window.open('', '_blank');
    w.document.write(html); w.document.close();
  });
}

loadAccounts();
(async function loadWhatsappStatus() {
  try {
    const r = await fetch('/api/whatsapp/status');
    const d = await r.json();
    $('#wa-badge').textContent = d.configured ? 'WhatsApp conectado' : 'WhatsApp no configurado';
    $('#wa-badge').className = 'badge' + (d.configured ? '' : ' warn');
    $('#wa-text').textContent = d.configured
      ? 'Enviamos recordatorios y confirmaciones de citas por WhatsApp.'
      : 'Los recordatorios por WhatsApp se activarán cuando el centro complete la configuración.';
    if (d.link) { $('#wa-link').href = d.link; $('#wa-link').hidden = false; }
  } catch { $('#wa-text').textContent = 'No se pudo consultar el estado de WhatsApp.'; $('#wa-badge').textContent = 'Sin datos'; }
})();
if (session) showApp();

// ---------- Landing editorial (solo presentación, sin rutas nuevas) ----------
(function landing() {
  const nav = $('#site-nav');
  if (!nav) return;
  const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 24);
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

  const toggle = $('#menu-toggle'), links = $('#menu-links');
  toggle.onclick = () => {
    const open = links.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
  };
  links.querySelectorAll('a').forEach(a => a.onclick = () => {
    links.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false');
  });

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('visible'); io.unobserve(e.target); }
    }), { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach(el => io.observe(el));
  } else {
    document.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
  }

  const TREATMENTS = [
    ['Diseño de sonrisa', 'Armonía de forma, proporción y luz, diseñada a tu rostro.', 'Valoración integral y plan por etapas.'],
    ['Ortodoncia invisible', 'Alineadores discretos para corregir la posición dental.', 'Comodidad, estética y controles digitales.'],
    ['Implantología', 'Reposición de piezas ausentes con raíces artificiales.', 'Función y estética de aspecto natural.'],
    ['Carillas dentales', 'Láminas de porcelana que refinan forma y color.', 'Resultado luminoso y conservador.'],
    ['Blanqueamiento dental', 'Luminosidad cuidada, sin dañar el esmalte.', 'Tono más claro con protocolo profesional.'],
    ['Odontología general', 'Prevención, diagnóstico y cuidado integral.', 'Revisiones, limpieza y restauraciones.'],
    ['Endodoncia', 'Tratamiento de conductos para conservar tu pieza.', 'Alivio del dolor con precisión microscópica.'],
    ['Periodoncia', 'Salud de encías y soporte del diente.', 'Base firme para una sonrisa duradera.'],
    ['Odontopediatría', 'Atención amable para las sonrisas más jóvenes.', 'Prevención y hábitos desde temprano.'],
    ['Rehabilitación oral', 'Reconstrucción funcional y estética completa.', 'Plan integral coordinado por especialistas.'],
  ];
  $('#treat-grid').innerHTML = TREATMENTS.map(([t, d, b], i) => `
    <article class="treat-card">
      <span class="treat-num">${String(i + 1).padStart(2, '0')}</span>
      <h3>${t}</h3><p>${d}</p><p class="muted">${b}</p>
      <a class="btn btn-outline btn-small" href="#acceso">Solicitar valoración</a>
    </article>`).join('');

  const SPECIALISTS = [
    ['Dra. Camila Fuentes', 'Odontología general'],
    ['Dr. Diego Herrera', 'Ortodoncia'],
    ['Dra. Fernanda Ríos', 'Endodoncia'],
    ['Dr. Jorge Salas', 'Periodoncia'],
    ['Dra. Mariana Cordero', 'Implantología'],
  ];
  $('#spec-grid').innerHTML = SPECIALISTS.map(([name, spec]) => `
    <article class="spec-card">
      <div class="spec-avatar" aria-hidden="true">${name.replace(/^(Dra\.|Dr\.)\s*/, '').split(' ').map(w => w[0]).slice(0, 2).join('')}</div>
      <h3>${name}</h3><p class="muted">${spec}</p>
      <p class="fineprint">Perfil de demostración · Disponibilidad al agendar</p>
      <a class="btn btn-outline btn-small" href="#acceso">Reservar cita</a>
    </article>`).join('');

  // Modelo dental demostrativo (ilustrativo, sin diagnósticos)
  const ARCH = [16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26];
  const NAMES = { 11: 'Incisivo central', 21: 'Incisivo central', 12: 'Incisivo lateral', 22: 'Incisivo lateral',
    13: 'Canino', 23: 'Canino', 14: 'Primer premolar', 24: 'Primer premolar',
    15: 'Segundo premolar', 25: 'Segundo premolar', 16: 'Primer molar', 26: 'Primer molar' };
  const MODES = {
    natural: ['Aspecto natural', 'Porcelana y luz de estudio, de forma ilustrativa.'],
    implante: ['Implante (ilustrativo)', 'Así se vería, en esquema, una raíz artificial bajo la corona.'],
    carilla: ['Carilla (ilustrativa)', 'Lámina estética sobre la cara visible de la pieza.'],
    alineador: ['Alineador invisible (ilustrativo)', 'Férula transparente que guía la posición dental.'],
  };
  let angle = 0, zoom = 1, mode = 'natural', tooth = '11';
  const stage = $('#model-stage');
  const paint = () => {
    stage.innerHTML = `<div class="model-arch" style="transform:rotateY(${angle}deg) scale(${zoom})">` +
      ARCH.map(t => `<button type="button" class="model-tooth ${String(t) === tooth ? 'sel' : ''}"
        data-model-tooth="${t}" aria-label="Pieza ${t}, ${NAMES[t]}">
        ${toothSvg(mode === 'natural' ? 'Sano' : 'Restauración')}${t}</button>`).join('') + '</div>';
    stage.querySelectorAll('[data-model-tooth]').forEach(b =>
      b.onclick = () => { tooth = b.dataset.modelTooth; paint(); describe(); });
  };
  const describe = () => {
    $('#model-title').textContent = `Pieza ${tooth} · ${NAMES[tooth]}`;
    $('#model-desc').textContent = MODES[mode][1] +
      ' Selecciona un modo para explorar tratamientos que el equipo podría valorar en consulta.';
    $('#model-list').innerHTML = ['Valoración clínica y estudios', 'Plan de tratamiento personalizado',
      'Presupuesto claro antes de comenzar'].map(x => `<li>${x}</li>`).join('');
  };
  document.querySelectorAll('[data-model]').forEach(b => b.onclick = () => {
    const a = b.dataset.model;
    if (a === 'left') angle = Math.max(-42, angle - 14);
    if (a === 'right') angle = Math.min(42, angle + 14);
    if (a === 'zoom-in') zoom = Math.min(1.35, +(zoom + 0.12).toFixed(2));
    if (a === 'zoom-out') zoom = Math.max(0.75, +(zoom - 0.12).toFixed(2));
    paint();
  });
  document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
    mode = b.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('active', x === b));
    paint(); describe();
  });
  paint(); describe();

  const compare = $('#compare'), range = $('#compare-range');
  const setSplit = () => compare.style.setProperty('--split', range.value + '%');
  range.addEventListener('input', setSplit); setSplit();

  const GOALS = {
    alineacion: 'Para alinear con discreción, el equipo suele valorar ortodoncia invisible con alineadores y controles digitales.',
    blancura: 'Para una sonrisa más luminosa, suele valorarse blanqueamiento profesional y, si aplica, carillas de porcelana.',
    forma: 'Para mejorar forma y proporción, suele valorarse diseño de sonrisa con carillas y planificación estética.',
    ausencia: 'Para reponer una pieza ausente, suele valorarse implantología con estudio de hueso y corona a medida.',
    salud: 'Para salud integral, suele valorarse revisión completa, periodoncia y un plan de mantenimiento personalizado.',
  };
  $('#smile-form').onsubmit = e => {
    e.preventDefault();
    const err = $('#smile-error');
    if (!$('#smile-consent').checked) {
      err.textContent = 'Confirma que entiendes que es una orientación ilustrativa.';
      err.hidden = false; return;
    }
    err.hidden = true;
    $('#smile-result').textContent = GOALS[$('#smile-goal').value] +
      ` Buscas sentir ${$('#smile-feel').value.toLowerCase()} al sonreír: coméntalo en tu valoración para afinar el plan.`;
  };

  // DÍANA: respuestas frecuentes locales, sin IA conectada
  const fab = $('#diana-fab'), panel = $('#diana-panel'), log = $('#diana-log');
  const say = (who, text) => {
    const p = document.createElement('p');
    p.innerHTML = `<strong>${who}:</strong> ${esc(text)}`;
    log.appendChild(p); log.scrollTop = log.scrollHeight;
  };
  const ANSWERS = [
    [/agend|cita|reserv/i, 'Para agendar, entra en “Agendar cita” con tu cuenta: ahí eliges especialista, fecha y horario sin traslapes. Si aún no tienes cuenta, el equipo te la crea en recepción.'],
    [/tratamient|carilla|implante|ortodoncia|blanquea/i, 'Ofrecemos diseño de sonrisa, ortodoncia invisible, implantología, carillas, blanqueamiento, endodoncia, periodoncia, odontopediatría y rehabilitación. En la sección Tratamientos puedes solicitar valoración.'],
    [/especialista|doctor|odontólog/i, 'Somos cinco especialistas: odontología general, ortodoncia, endodoncia, periodoncia e implantología. Sus perfiles están en la sección Especialistas.'],
    [/portal|presupuesto|saldo|pago/i, 'En tu portal del paciente consultas próxima cita, plan de tratamiento, odontograma, presupuestos, pagos y saldos. Entra desde “Portal del paciente”.'],
    [/precio|costo|cuánto/i, 'Cada plan se cotiza tras valoración, con presupuesto claro e imprimible antes de comenzar. Agenda tu valoración para una cifra a tu medida.'],
    [/humano|persona|equipo|whatsapp|teléfono|contacto/i, 'Te derivo con el equipo: usa “Agendar cita” o la sección Contacto. Para WhatsApp usa el enlace de la sección Contacto cuando esté disponible.'],
    [/dolor|urgencia|emergencia/i, 'Si tienes dolor o una urgencia, contacta de inmediato al equipo por los canales de la clínica o acude a urgencias. Yo no puedo diagnosticar.'],
  ];
  const answer = q => {
    const hit = ANSWERS.find(([re]) => re.test(q));
    say('DÍANA', hit ? hit[1] :
      'Puedo orientarte sobre tratamientos, especialistas, portal y cómo agendar. Para tu caso personal, el equipo te atiende en valoración.');
  };
  fab.onclick = () => {
    panel.hidden = !panel.hidden;
    fab.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) $('#diana-input').focus();
  };
  $('#diana-close').onclick = () => { panel.hidden = true; fab.setAttribute('aria-expanded', 'false'); };
  panel.querySelectorAll('[data-q]').forEach(b => b.onclick = () => {
    say('Tú', b.textContent); answer(b.textContent);
  });
  $('#diana-form').onsubmit = e => {
    e.preventDefault();
    const q = $('#diana-input').value.trim();
    if (!q) return;
    say('Tú', q); $('#diana-input').value = ''; answer(q);
  };
})();
