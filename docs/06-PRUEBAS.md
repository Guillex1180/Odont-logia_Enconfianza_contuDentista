# 06 · Pruebas

| Suite | Comando | Resultado (ejecución real en esta rama) |
|---|---|---|
| Unitarias (validadores, rate limit, HTTPS, cabeceras) | `npm run test:unit` | 33 OK, 0 fallos |
| Integración (API completa con pg-mem) | `npm run test:integration` | 112 OK en total, 0 fallos (incluye las nuevas de validación/seguridad) |
| Sintaxis | `npm run check` | OK |
| Auditoría de dependencias | `npm audit` | 0 vulnerabilidades |

`npm test` ejecuta unitarias + integración. CI en `.github/workflows/ci.yml` (Node 20 y 22).

## Cubierto
Login/OTP, roles, personal, agenda sin traslapes, presupuestos/pagos, portal del paciente, esquema/seed/reset, cabeceras de seguridad, validaciones de la Fase 3, paginación, duplicados, archivos, CSV.

## No hecho (bloqueos concretos)
- **Linter/formateo**: no se añadió ESLint/Prettier todavía.
- **Cobertura**: no hay reporte (las pruebas son scripts propios, no un runner; se propone migrar a `node:test` + `c8`).
- **E2E de navegador**: requiere Playwright/Chromium; no instalado.
- **PostgreSQL real**: toda la verificación usa pg-mem.
