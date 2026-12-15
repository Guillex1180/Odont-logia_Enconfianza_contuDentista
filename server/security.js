// Middlewares de seguridad sin dependencias externas.

// Cabeceras de seguridad HTTP (equivalente básico a helmet).
function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  // Las respuestas de la API contienen datos clínicos: nunca se almacenan en caché.
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
}

// Redirige HTTP a HTTPS detrás del proxy de Render (solo si FORCE_HTTPS=true
// o NODE_ENV=production; /api/health queda exento para las comprobaciones).
function forceHttps(env = process.env) {
  const enabled = env.FORCE_HTTPS === 'true' || (env.NODE_ENV === 'production' && env.FORCE_HTTPS !== 'false');
  return (req, res, next) => {
    if (!enabled || req.secure || req.path === '/api/health') return next();
    return res.redirect(308, `https://${req.headers.host}${req.originalUrl}`);
  };
}

// Limitador de peticiones en memoria por IP (ventana fija).
function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, Math.min(windowMs, 60_000));
  timer.unref();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip;
    let h = hits.get(key);
    if (!h || h.reset <= now) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
    h.n += 1;
    if (h.n > max) {
      res.set('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      return res.status(429).json({ error: message || 'Demasiadas solicitudes. Intenta de nuevo más tarde.' });
    }
    next();
  };
}

// Express 4 no captura rechazos de handlers async. Envuelve todos los
// handlers registrados con app.get/post/put/patch/delete.
function wrapAsyncHandlers(app) {
  for (const verb of ['get', 'post', 'put', 'patch', 'delete']) {
    const original = app[verb].bind(app);
    app[verb] = (path, ...handlers) => {
      if (verb === 'get' && handlers.length === 0) return original(path); // app.get('setting')
      return original(path, ...handlers.map(h =>
        (typeof h === 'function' && h.length < 4)
          ? (req, res, next) => Promise.resolve(h(req, res, next)).catch(next) : h));
    };
  }
}

module.exports = { securityHeaders, forceHttps, rateLimit, wrapAsyncHandlers };
