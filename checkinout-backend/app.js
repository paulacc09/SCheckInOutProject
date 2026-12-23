const express = require('express');
const cors = require('cors');
const passport = require('./src/utils/passport');
require('dotenv').config();

const novedadesRoutes = require('./src/routes/novedades.routes');
const documentosRoutes = require('./src/routes/documentos.routes');
const notificacionesRoutes = require('./src/routes/notificaciones.routes');
const dispositivosRoutes = require('./src/routes/dispositivos.routes');
const configuracionRoutes = require('./src/routes/configuracion.routes');
const perfilRoutes = require('./src/routes/perfil.routes');

const app = express();

const allowedOrigins = (
  process.env.CORS_ORIGIN ||
  process.env.FRONTEND_URL ||
  'http://localhost:5173'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

// ✅ Middlewares PRIMERO
app.use(
  cors({
    origin(origin, callback) {
      // Permitir peticiones sin cabecera Origin (health checks, curl, server-to-server)
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origen no permitido por CORS: ${origin}`));
    },
    credentials: true,
    exposedHeaders: ['Content-Disposition']
  })
);
app.use(express.json());
app.use(passport.initialize());

// ✅ Rutas DESPUÉS
app.use('/api/auth', require('./src/routes/auth.routes'));
app.use('/api/empresas', require('./src/routes/empresas.routes'));
app.use('/api/trabajadores', require('./src/routes/trabajadores.routes'));
app.use('/api/obras', require('./src/routes/obras.routes'));
app.use('/api/subcargos', require('./src/routes/subcargos.routes'));
app.use('/api/asistencia', require('./src/routes/asistencia.routes'));
app.use('/api/novedades', require('./src/routes/novedades.routes'));
app.use('/api/traspasos', require('./src/routes/traspasos.routes'));
app.use('/api/reportes', require('./src/routes/reportes.routes'));
app.use('/api/usuarios', require('./src/routes/usuarios.routes'));
app.use('/api/novedades', novedadesRoutes);
app.use('/api/documentos', documentosRoutes);
app.use('/api/notificaciones', notificacionesRoutes);
app.use('/api/dispositivos', dispositivosRoutes);
app.use('/api/configuracion', configuracionRoutes);
app.use('/api/perfil', perfilRoutes);

app.get('/api/ping', (req, res) => {
  res.json({ message: 'CheckInOut API funcionando ✅' });
});

module.exports = app;