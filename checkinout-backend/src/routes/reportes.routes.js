const router = require('express').Router();
const {
  asistenciaDiaria,
  ausencias,
  horasTrabajadas,
  exportarReporte,
  generarResumen,
  reporteVigenciasSST,
  exportarVigenciasSST,
} = require('../controllers/reportes.controller');
const { verificarToken } = require('../utils/middlewares/auth.middleware');

router.use(verificarToken);

router.get('/resumen', generarResumen);
router.get('/asistencia', asistenciaDiaria);
router.get('/ausencias', ausencias);
router.get('/horas', horasTrabajadas);
router.get('/vigencias-sst', reporteVigenciasSST);
router.get('/vigencias-sst/exportar', exportarVigenciasSST);
router.post('/exportar', exportarReporte);

module.exports = router;