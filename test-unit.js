// Pruebas unitarias sin base de datos ni servidor. Uso: node test-unit.js
const assert = require('assert');
const V = require('./server/validators');
const { rateLimit, securityHeaders, forceHttps } = require('./server/security');
let fails = 0;
const t = (name, fn) => {
  try { fn(); console.log('OK   ' + name); } catch (e) { fails++; console.log('FALLO ' + name + ' → ' + e.message); }
};
t('contraseña: corta', () => assert(V.passwordError('abc1!')));
t('contraseña: solo letras', () => assert(V.passwordError('abcdefghijkl')));
t('contraseña: solo números', () => assert(V.passwordError('1234567890')));
t('contraseña: válida', () => assert.strictEqual(V.passwordError('clave-segura-1'), null));
t('teléfono: válido', () => assert.strictEqual(V.normalizePhone('+52 (55) 1234-5678').error, undefined));
t('teléfono: letras', () => assert(V.normalizePhone('55abc1234').error));
t('teléfono: muy corto', () => assert(V.normalizePhone('123').error));
t('teléfono: vacío es opcional', () => assert.strictEqual(V.normalizePhone('').value, null));
t('correo: normaliza a minúsculas', () => assert.strictEqual(V.normalizeEmail(' A@B.com ').value, 'a@b.com'));
t('correo: inválido', () => assert(V.normalizeEmail('a@b').error));
t('nacimiento: válida', () => assert.strictEqual(V.normalizeBirthDate('1990-02-28').value, '1990-02-28'));
t('nacimiento: 30 de febrero', () => assert(V.normalizeBirthDate('1990-02-30').error));
t('nacimiento: futura', () => assert(V.normalizeBirthDate('2999-01-01').error));
t('nacimiento: más de 120 años', () => assert(V.normalizeBirthDate('1800-01-01').error));
t('importe: positivo con 2 decimales', () => assert.strictEqual(V.moneyAmount('10.50').value, 10.5));
t('importe: cero', () => assert(V.moneyAmount(0).error));
t('importe: 3 decimales', () => assert(V.moneyAmount(1.234).error));
t('importe: NaN', () => assert(V.moneyAmount('abc').error));
t('importe: descuento cero permitido', () => assert.strictEqual(V.moneyAmount(0, { allowZero: true }).value, 0));
t('cantidad: negativa', () => assert(V.wholeQty(-1).error));
t('cantidad: decimal', () => assert(V.wholeQty(1.5).error));
t('archivo: extensión no permitida', () => assert(V.imageFilenameError('a.exe')));
t('archivo: traversal', () => assert(V.imageFilenameError('..\\a.jpg')));
t('archivo: válido', () => assert.strictEqual(V.imageFilenameError('rx-46.JPG'), null));
t('CSV: neutraliza fórmulas', () => assert.strictEqual(V.csvSafe('=1+1'), "'=1+1"));
t('CSV: texto normal intacto', () => assert.strictEqual(V.csvSafe('Ana'), 'Ana'));
t('fecha: AAAA-MM-DD válida', () => assert.strictEqual(V.isoDateOnly('2026-01-31').value, '2026-01-31'));
t('fecha: inválida', () => assert(V.isoDateOnly('2026-13-01').error));

t('rateLimit: bloquea tras el máximo y devuelve 429', () => {
  const rl = rateLimit({ windowMs: 60000, max: 2 });
  const res = { code: 0, headers: {}, set(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json() {} };
  let passed = 0;
  for (let i = 0; i < 3; i++) rl({ ip: '1.1.1.1' }, res, () => passed++);
  assert.strictEqual(passed, 2); assert.strictEqual(res.code, 429); assert(res.headers['Retry-After']);
});
t('rateLimit: IPs distintas no se afectan', () => {
  const rl = rateLimit({ windowMs: 60000, max: 1 });
  const res = { status() { return this; }, json() {}, set() {} };
  let passed = 0;
  rl({ ip: 'a' }, res, () => passed++); rl({ ip: 'b' }, res, () => passed++);
  assert.strictEqual(passed, 2);
});
t('forceHttps: redirige HTTP en producción, exime /api/health', () => {
  const mw = forceHttps({ NODE_ENV: 'production' });
  let redirected = null, nexted = 0;
  const res = { redirect(c, u) { redirected = [c, u]; } };
  mw({ secure: false, path: '/x', headers: { host: 'h.com' }, originalUrl: '/x' }, res, () => nexted++);
  assert.deepStrictEqual(redirected, [308, 'https://h.com/x']);
  mw({ secure: false, path: '/api/health', headers: {}, originalUrl: '/api/health' }, res, () => nexted++);
  assert.strictEqual(nexted, 1);
});
t('forceHttps: desactivado en desarrollo', () => {
  let n = 0; forceHttps({})({ secure: false, path: '/' }, {}, () => n++); assert.strictEqual(n, 1);
});
t('securityHeaders: HSTS solo con HTTPS', () => {
  const h = {}; const res = { set(o, v) { typeof o === 'object' ? Object.assign(h, o) : (h[o] = v); } };
  securityHeaders({ secure: false, path: '/' }, res, () => {});
  assert(!h['Strict-Transport-Security']);
  securityHeaders({ secure: true, path: '/api/x' }, res, () => {});
  assert(h['Strict-Transport-Security']); assert.strictEqual(h['Cache-Control'], 'no-store');
});
const W = require('./server/whatsapp');
t('E.164: 10 dígitos MX → 521…', () => assert.strictEqual(W.normalizePhoneE164('55 1234 5678'), '5215512345678'));
t('E.164: 52 + 10 → 521…', () => assert.strictEqual(W.normalizePhoneE164('+52 (55) 1234-5678'), '5215512345678'));
t('E.164: 521… se conserva', () => assert.strictEqual(W.normalizePhoneE164('5215512345678'), '5215512345678'));
t('E.164: internacional se conserva', () => assert.strictEqual(W.normalizePhoneE164('+1 415 555 2671'), '14155552671'));
t('E.164: inválido → null', () => assert.strictEqual(W.normalizePhoneE164('123'), null));
t('WhatsApp: variables faltantes', () => assert.deepStrictEqual(W.missingEnv({ WHATSAPP_API_VERSION: 'v21.0' }).length, 4));
t('WhatsApp: estado no retrocede', () => { assert.strictEqual(W.nextDeliveryStatus('read', 'delivered'), 'read'); assert.strictEqual(W.nextDeliveryStatus('sent', 'delivered'), 'delivered'); });
t('WhatsApp: botones', () => { assert.strictEqual(W.classifyButton({ button: { text: 'Confirmar cita' } }), 'confirmada'); assert.strictEqual(W.classifyButton({ button: { text: 'Reagendar' } }), 'reagendar_solicitado'); assert.strictEqual(W.classifyButton({ button: { text: 'Otro' } }), null); });
t('WhatsApp: firma HMAC', () => { const c = require('crypto'); const sig = 'sha256=' + c.createHmac('sha256', 'k').update('{}').digest('hex'); assert(W.verifySignature(Buffer.from('{}'), sig, 'k')); assert(!W.verifySignature(Buffer.from('{}'), sig, 'otra')); assert(!W.verifySignature(Buffer.from('{}'), undefined, 'k')); });
console.log(fails === 0 ? '\nTODAS LAS PRUEBAS UNITARIAS PASARON' : `\n${fails} PRUEBAS UNITARIAS FALLARON`);
process.exit(fails === 0 ? 0 : 1);
