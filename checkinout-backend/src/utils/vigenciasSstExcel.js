const ExcelJS = require('exceljs');

const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' } };
const HEADER_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1E3A6E' }
};

const VIGENCIAS_SST_COLUMNAS = [
  { header: 'Trabajador', width: 28 },
  { header: 'Cédula', width: 16 },
  { header: 'Obra', width: 24 },
  { header: 'Examen ingreso (Fecha)', width: 22 },
  { header: 'Examen ingreso (Vence)', width: 22 },
  { header: 'Examen ingreso (Días)', width: 20 },
  { header: 'Examen ingreso (Estado)', width: 22 },
  { header: 'Curso alturas (Fecha)', width: 22 },
  { header: 'Curso alturas (Vence)', width: 22 },
  { header: 'Curso alturas (Días)', width: 20 },
  { header: 'Curso alturas (Estado)', width: 22 },
  { header: 'Estado general', width: 18 }
];

const ETIQUETA_ESTADO = {
  vencido: 'Vencido',
  proximo: 'Próximo a vencer',
  vigente: 'Vigente',
  sin_fecha: 'Sin fecha'
};

function etiquetaEstado(estado) {
  return ETIQUETA_ESTADO[estado] || 'Sin fecha';
}

function valorDias(dias) {
  return typeof dias === 'number' && Number.isFinite(dias) ? dias : '';
}

async function generarExcelVigenciasSST(trabajadores = [], configuracion = null) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CheckInOut';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Vigencias SST', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  sheet.addRow(VIGENCIAS_SST_COLUMNAS.map((c) => c.header));
  const headerRow = sheet.getRow(1);
  headerRow.font = HEADER_FONT;
  headerRow.fill = HEADER_FILL;
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };

  const lista = Array.isArray(trabajadores) ? trabajadores : [];
  for (const t of lista) {
    const ex = t?.examen_ingreso || {};
    const al = t?.curso_alturas || {};
    sheet.addRow([
      t?.nombre_completo || `${t?.nombre || ''} ${t?.apellido || ''}`.trim() || '',
      t?.cedula || '',
      t?.obra_nombre || 'Sin obra',
      ex.fecha || '',
      ex.fecha_vencimiento || '',
      valorDias(ex.dias_restantes),
      etiquetaEstado(ex.estado),
      al.fecha || '',
      al.fecha_vencimiento || '',
      valorDias(al.dias_restantes),
      etiquetaEstado(al.estado),
      etiquetaEstado(t?.estado_general)
    ]);
  }

  VIGENCIAS_SST_COLUMNAS.forEach((col, idx) => {
    sheet.getColumn(idx + 1).width = col.width;
  });

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, lista.length + 1), column: VIGENCIAS_SST_COLUMNAS.length }
  };

  if (configuracion) {
    const infoSheet = workbook.addWorksheet('Regla Vigente');
    infoSheet.addRow(['Parámetro SST', 'Valor configurado']);
    const infoHeader = infoSheet.getRow(1);
    infoHeader.font = HEADER_FONT;
    infoHeader.fill = HEADER_FILL;
    infoSheet.addRow([
      'Vigencia examen médico de ingreso (meses)',
      Number(configuracion.vigencia_examen_ingreso_meses || 12)
    ]);
    infoSheet.addRow([
      'Vigencia curso de trabajo en alturas (meses)',
      Number(configuracion.vigencia_curso_alturas_meses || 12)
    ]);
    infoSheet.addRow([
      'Anticipación de alerta (días antes de vencer)',
      Number(configuracion.dias_aviso_vencimiento_sst || 30)
    ]);
    infoSheet.getColumn(1).width = 44;
    infoSheet.getColumn(2).width = 22;
  }

  return workbook;
}

module.exports = {
  VIGENCIAS_SST_COLUMNAS,
  generarExcelVigenciasSST
};
