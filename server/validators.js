// Validaciones puras (sin acceso a BD), reutilizables y probables por separado.
// Todos los mensajes están en español y son seguros para mostrar al usuario.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Contraseñas: mínimo 10 caracteres, al menos una letra y un número o símbolo.
function passwordError(password) {
  const p = String(password || '');
  if (p.length < 10) return 'La contraseña debe tener al menos 10 caracteres';
  if (p.length > 128) return 'La contraseña no puede superar 128 caracteres';
  if (!/[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(p)) return 'La contraseña debe incluir al menos una letra';
  if (!/[^A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(p)) return 'La contraseña debe incluir al menos un número o símbolo';
  return null;
}

// Teléfono: 8 a 15 dígitos; se permiten espacios, guiones, paréntesis y "+".
function normalizePhone(v) {
  const t = String(v ?? '').trim();
  if (!t) return { value: null };
  if (!/^[+()\d\s-]+$/.test(t)) return { error: 'Teléfono no válido: usa solo números, espacios, guiones o +' };
  const digits = t.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return { error: 'Teléfono no válido: debe tener entre 8 y 15 dígitos' };
  return { value: t.slice(0, 30) };
}

function normalizeEmail(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (!t) return { value: null };
  if (t.length > 160 || !EMAIL_RE.test(t)) return { error: 'Correo electrónico no válido' };
  return { value: t };
}

// Fecha de nacimiento: AAAA-MM-DD, real, no futura y no anterior a 120 años.
function normalizeBirthDate(v, now = new Date()) {
  const t = String(v ?? '').trim();
  if (!t) return { value: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return { error: 'Fecha de nacimiento no válida (usa AAAA-MM-DD)' };
  const d = new Date(`${t}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) {
    return { error: 'Fecha de nacimiento no válida' };
  }
  if (d > now) return { error: 'La fecha de nacimiento no puede ser futura' };
  if (now.getUTCFullYear() - d.getUTCFullYear() > 120) return { error: 'Fecha de nacimiento fuera de rango' };
  return { value: t };
}

// Importe monetario positivo con máximo 2 decimales.
function moneyAmount(v, { allowZero = false, max = 10_000_000 } = {}) {
  const n = Number(v);
  if (!Number.isFinite(n)) return { error: 'Importe no válido' };
  if (allowZero ? n < 0 : n <= 0) return { error: allowZero ? 'El importe no puede ser negativo' : 'El importe debe ser mayor a cero' };
  if (n > max) return { error: 'Importe fuera de rango' };
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) return { error: 'El importe admite máximo 2 decimales' };
  return { value: Math.round(n * 100) / 100 };
}

// Cantidad entera no negativa (inventario).
function wholeQty(v, label = 'Cantidad') {
  const n = Number(v === '' || v === undefined || v === null ? 0 : v);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000) return { error: `${label} no válida: usa un entero de 0 en adelante` };
  return { value: n };
}

function isoDateOnly(v, label = 'Fecha') {
  const t = String(v ?? '').trim();
  if (!t) return { value: null };
  const d = new Date(`${t}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) {
    return { error: `${label} no válida (usa AAAA-MM-DD)` };
  }
  return { value: t };
}

function validDateTime(v) {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const APPOINTMENT_STATUSES = ['Confirmada', 'Pendiente', 'En sala', 'Atendida', 'Cancelada', 'No asistió', 'Solicitó reagendar'];
const TREATMENT_STATUSES = ['En curso', 'Completado', 'Pausado', 'Cancelado'];

// Imágenes clínicas: solo el nombre de archivo se registra (no hay subida
// binaria todavía). Se valida extensión permitida y se rechaza ruta/caracteres
// peligrosos para evitar path traversal y XSS almacenado.
const ALLOWED_IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'dcm', 'pdf'];
const IMAGE_KINDS = ['Foto', 'Radiografía', 'Panorámica', 'Escaneo', 'Documento'];
function imageFilenameError(name) {
  const t = String(name ?? '').trim();
  if (!t) return 'Nombre de archivo obligatorio';
  if (t.length > 120) return 'El nombre de archivo es demasiado largo';
  if (/[\\/\0<>:"|?*]/.test(t) || t.includes('..')) return 'El nombre de archivo contiene caracteres no permitidos';
  const ext = t.includes('.') ? t.split('.').pop().toLowerCase() : '';
  if (!ALLOWED_IMAGE_EXT.includes(ext)) {
    return `Tipo de archivo no permitido. Formatos válidos: ${ALLOWED_IMAGE_EXT.join(', ')}`;
  }
  return null;
}

// Cuenta cuántos caracteres de una cadena pueden iniciar una fórmula en hojas
// de cálculo (inyección CSV): se neutraliza anteponiendo una comilla simple.
function csvSafe(value) {
  const s = String(value ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

module.exports = {
  EMAIL_RE, passwordError, normalizePhone, normalizeEmail, normalizeBirthDate,
  moneyAmount, wholeQty, isoDateOnly, validDateTime, imageFilenameError, csvSafe,
  APPOINTMENT_STATUSES, TREATMENT_STATUSES, ALLOWED_IMAGE_EXT, IMAGE_KINDS,
};
