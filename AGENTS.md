# AGENTS.md

## Estructura

Monorepo con dos paquetes Node independientes (sin workspaces, sin `package.json` en la raíz — el `package-lock.json` de la raíz es un residuo vacío, ignorarlo):

- `checkinout-backend/` — API Express 5 (CommonJS), MySQL vía `mysql2/promise`. Entrada: `server.js` → `app.js` (monta rutas bajo `/api`) → `src/routes/*.routes.js` → `src/controllers/*.controller.js`.
- `checkinout-frontend/` — SPA React 18 + Vite 5 + Tailwind 3 (ESM). Entrada: `src/main.jsx` → `src/App.jsx` (rutas por rol).

## Comandos (ejecutar desde cada paquete)

```bash
# Backend (puerto 3000)
cd checkinout-backend && npm install && npm run dev   # nodemon
npm start                                              # producción
# Health check: GET http://localhost:3000/api/ping

# Frontend (puerto 5173, strict)
cd checkinout-frontend && npm install && npm run dev
npm run lint && npm run build
```

- No hay tests en ningún paquete (`npm test` en backend falla a propósito).
- `npm run lint` en frontend falla tras un install limpio: `eslint.config.js` importa `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh` y `globals` que no están en `package.json`. Instalarlos como devDependencies antes de confiar en el lint.

## Variables de entorno

- Backend: `checkinout-backend/.env` — ver README (DB_*, JWT_*, FRONTEND_URL, Google, BREVO_API_KEY, Cloudinary). Sin credenciales de Google, las rutas OAuth responden 503.
- Frontend: `checkinout-frontend/.env.local` — solo `VITE_API_URL` **incluyendo** el sufijo `/api` (p. ej. `http://localhost:3000/api`). No hay proxy en Vite; el frontend habla directo con la API.

## Convenciones del backend

- **Envelope de respuesta obligatorio:** usar `src/utils/response.js` → `success(res, data)` = `{ ok: true, data }`, `error(res, msg)` = `{ ok: false, message }`. El frontend (`AuthContext`) lee `res.data.data`; no devolver JSON crudo.
- **Auth:** `verificarToken` (`src/utils/middlewares/auth.middleware.js`) se aplica con `router.use(verificarToken)` al inicio de cada archivo de rutas; setea `req.usuario` y `req.user`. El chequeo de roles se hace **inline en controllers** (`req.usuario.rol === 'administrador' | ...`). `roles.middleware.js` (`permitirRoles`) es código muerto con require roto — no usarlo como patrón.
- **Timezone (crítico):** el pool MySQL fuerza UTC (`timezone: 'Z'` en `src/config/db.js`, fix deliberado del commit `54c30d2`). La conversión a hora local de Colombia se hace en el frontend (`src/utils/formatHora.js`). No reintroducir offsets de servidor.
- **SQL:** `pool.query` y `pool.execute` son intercambiables; placeholders `?` en template literals. Fechas se pasan como objetos JS (`new Date()`), queries usan `DATE(...)`, `NOW()`.
- **Migraciones:** `checkinout-backend/migrations/*.sql` aplicadas a mano (no hay runner). Agregar nuevas con ese patrón.
- **Correo:** la integración real es la REST API de Brevo en `src/utils/mailer.js` (`nodemailer` está instalado pero no se usa ahí).
- Nombres en español: `*.controller.js`, `*.routes.js`, funciones como `verificarToken`, `abrirJornada`.

## Convenciones del frontend

- Cliente HTTP: `src/api/axios.js` — token en `localStorage["checkinout_token"]`, interceptor 401 limpia sesión y redirige a `/login` (excepción: URLs `/perfil/password`).
- Enrutamiento por rol con `ProtectedRoute roles={[...]}` en `App.jsx`; el rol del usuario debe coincidir con el destino o redirige a la home de su rol (`/admin/obras`, `/sst/asistencia`, `/encargado/asistencia`).
- Páginas separadas por rol: `src/pages/admin/`, `src/pages/inspector/`, `src/pages/encargado/`. Perfil y notificaciones se reutilizan desde `admin/`.

## Trampas conocidas

- Nombres de rutas: el recurso es `/api/trabajadores` (no `/personal`) y `/api/asistencia` (singular).
- `app.js` monta `/api/novedades` dos veces (líneas 27 y 31) — mismo router, inofensivo.
- `auth.controller.js:35` tiene un `console.log("PASSWORD RECIBIDA:", ...)` de debug — no replicar.
- CORS está abierto en código; en producción restringir `origin`.
