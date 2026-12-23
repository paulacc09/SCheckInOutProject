const app = require('./app');
require('./src/config/db');
const { iniciarSchedulerVencimientosSST } = require('./src/services/vencimientosSst.service');

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);
  iniciarSchedulerVencimientosSST();
});