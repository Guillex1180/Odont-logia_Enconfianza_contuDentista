// Integración real con WhatsApp Cloud API (Meta). Sin envíos simulados:
// si falta configuración o Meta responde con error, el error real se propaga.
// Configuración solo por variables de entorno del backend. El token de acceso
// nunca se devuelve al frontend ni se escribe en logs.
const crypto = require('crypto');

const REQUIRED_ENV = ['WHATSAPP_API_VERSION', 'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_TEMPLATE_REMINDER'];

function missingEnv(env = process.env) {
  return REQUIRED_ENV.filter(k => !String(env[k] ?? '').trim());
}

class WhatsAppError extends Error {
  constructor(message, { httpStatus = 502, code = null, detail = null, missing = null } = {}) {
    super(message);
    this.httpStatus = httpStatus; this.code = code; this.detail = detail; this.missing = missing;
  }
}

// E.164 sin "+". México: 10 dígitos → 521 + número (formato móvil); 52 + 10 → 521 + 10;
// 521 + 10 se conserva. Otros países: 11–15 dígitos con código de país.
function normalizePhoneE164(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10) return `521${d}`;
  if (d.length === 12 && d.startsWith('52')) return `521${d.slice(2)}`;
  if (d.length >= 11 && d.length <= 15) return d;
  return null;
}

function buildTemplatePayload({ to, template, params }) {
  return {
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: {
      name: template,
      language: { code: 'es_MX' },
      components: [{ type: 'body', parameters: params.map(t => ({ type: 'text', text: String(t) })) }],
    },
  };
}

// Envía la plantilla de recordatorio. Devuelve { messageId, raw }.
async function sendReminderTemplate({ to, patientName, dateLabel, timeLabel, doctorName },
  { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const missing = missingEnv(env);
  if (missing.length) {
    throw new WhatsAppError(
      `WhatsApp no está configurado: faltan las variables de entorno ${missing.join(', ')}`,
      { httpStatus: 503, code: 'config_missing', missing });
  }
  const version = String(env.WHATSAPP_API_VERSION).trim();
  const url = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(String(env.WHATSAPP_PHONE_NUMBER_ID).trim())}/messages`;
  const payload = buildTemplatePayload({
    to, template: String(env.WHATSAPP_TEMPLATE_REMINDER).trim(),
    params: [patientName, dateLabel, timeLabel, doctorName] });
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${String(env.WHATSAPP_ACCESS_TOKEN).trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    throw new WhatsAppError(`No se pudo contactar a la API de WhatsApp: ${e.message}`, { httpStatus: 502, code: 'network' });
  }
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
  if (!res.ok) {
    const e = data.error || {};
    throw new WhatsAppError(
      e.message ? `Meta rechazó el envío (HTTP ${res.status}): ${e.message}` : `Meta rechazó el envío (HTTP ${res.status})`,
      { httpStatus: 502, code: e.code ?? res.status,
        detail: { http_status: res.status, type: e.type, code: e.code, error_subcode: e.error_subcode,
          error_data: e.error_data, fbtrace_id: e.fbtrace_id } });
  }
  const messageId = data.messages && data.messages[0] && data.messages[0].id;
  if (!messageId) {
    throw new WhatsAppError('Meta respondió sin identificador de mensaje (wamid)', { httpStatus: 502, code: 'no_wamid', detail: data });
  }
  return { messageId, raw: data };
}

// Verifica X-Hub-Signature-256 (HMAC-SHA256 del cuerpo crudo con el App Secret).
function verifySignature(rawBody, header, appSecret) {
  if (!header || !rawBody) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(String(header));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Rango para que un estado de entrega nunca retroceda (llegan desordenados).
const DELIVERY_RANK = { sent: 1, delivered: 2, read: 3 };
function nextDeliveryStatus(current, incoming) {
  if (incoming === 'failed') return current === 'read' ? current : 'failed';
  if (!(incoming in DELIVERY_RANK)) return current;
  if (current === 'failed') return incoming;
  return (DELIVERY_RANK[incoming] > (DELIVERY_RANK[current] || 0)) ? incoming : current;
}

// Clasifica botón de plantilla, botón interactivo o texto breve del paciente.
function classifyButton(message) {
  const b = message.button || {};
  const i = (message.interactive && message.interactive.button_reply) || {};
  const t = `${b.payload || ''} ${b.text || ''} ${i.id || ''} ${i.title || ''} ${(message.text && message.text.body) || ''}`.toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (/reagend|reprogram|cambiar|otra fecha|reschedule/.test(t)) return 'reagendar_solicitado';
  if (/confirm|asistire/.test(t)) return 'confirmada';
  return null;
}

// Etiqueta de estado para la interfaz. La respuesta del paciente manda sobre
// el estado de entrega: si tocó un botón, el mensaje fue entregado y leído.
function statusLabel(row) {
  if (row.wa_response === 'confirmada') return 'Confirmada por WhatsApp';
  if (row.wa_response === 'reagendar_solicitado') return 'Solicitó reagendar por WhatsApp';
  return { sent: 'Enviado', delivered: 'Entregado', read: 'Leído', failed: 'Falló' }[row.wa_status] || null;
}

module.exports = { REQUIRED_ENV, missingEnv, WhatsAppError, normalizePhoneE164, buildTemplatePayload,
  sendReminderTemplate, verifySignature, nextDeliveryStatus, classifyButton, statusLabel };
