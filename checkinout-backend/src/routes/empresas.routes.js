const express = require('express');
const router = express.Router();
const { registrar, obtenerNotificaciones, actualizarNotificaciones } = require('../controllers/empresas.controller');
const { verificarToken } = require('../utils/middlewares/auth.middleware');

router.post('/', registrar);
router.get('/notificaciones', verificarToken, obtenerNotificaciones);
router.patch('/notificaciones', verificarToken, actualizarNotificaciones);

module.exports = router;
