const router = require('express').Router();
const multer = require('multer');
const {
  listar,
  crear,
  actualizar,
  eliminar,
  reenviarCredenciales,
  descargarPlantilla,
  exportarExcel,
  importarExcel
} = require('../controllers/usuarios.controller');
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
router.get('/plantilla', descargarPlantilla);
router.get('/exportar', exportarExcel);
router.post('/importar', manejarUploadExcel, importarExcel);
router.post('/', crear);
router.post('/:id/reenviar-credenciales', reenviarCredenciales);
router.put('/:id', actualizar);
router.delete('/:id', eliminar);

module.exports = router;
