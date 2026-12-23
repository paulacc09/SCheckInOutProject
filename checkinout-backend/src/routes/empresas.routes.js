const express = require('express');
const router = express.Router();
const {
  registrar,
  obtenerNotificaciones,
  actualizarNotificaciones,
  obtenerVigenciasSST,
  actualizarVigenciasSST
} = require('../controllers/empresas.controller');
const { verificarToken } = require('../utils/middlewares/auth.middleware');

router.post('/', registrar);
router.get('/notificaciones', verificarToken, obtenerNotificaciones);
router.patch('/notificaciones', verificarToken, actualizarNotificaciones);
router.get('/vigencias-sst', verificarToken, obtenerVigenciasSST);
router.patch('/vigencias-sst', verificarToken, actualizarVigenciasSST);

module.exports = router;
