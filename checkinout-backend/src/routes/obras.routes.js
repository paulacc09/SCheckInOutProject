const router = require('express').Router();
const multer = require('multer');
const {
  listar,
  miObra,
  obtener,
  crear,
  actualizar,
  cambiarEstado,
  eliminar,
  stats,
  pendientes,
  descargarPlantilla,
  exportarExcel,
  importarExcel
} = require('../controllers/obras.controller');
const { verificarToken } = require('../utils/middlewares/auth.middleware');
const { error } = require('../utils/response');

const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    const esXlsx =
      file.originalname?.toLowerCase().endsWith('.xlsx') ||
      file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (esXlsx) {
      cb(null, true);
      return;
    }
    cb(new Error('Solo se permiten archivos Excel (.xlsx).'));
  }
});

const manejarUploadExcel = (req, res, next) => {
  uploadExcel.single('archivo')(req, res, (err) => {
    if (err) return error(res, err.message || 'Error al procesar archivo Excel', 400);
    return next();
  });
};

router.use(verificarToken);

router.get('/', listar);
router.get('/mi-obra', miObra);
router.get('/stats', stats);
router.get('/pendientes', pendientes);
router.get('/plantilla', descargarPlantilla);
router.get('/exportar', exportarExcel);
router.post('/importar', manejarUploadExcel, importarExcel);
router.get('/:id', obtener);
router.post('/', crear);
router.put('/:id', actualizar);
router.patch('/:id/estado', cambiarEstado);
router.delete('/:id', eliminar);

module.exports = router;