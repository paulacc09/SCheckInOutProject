const ExcelJS = require('exceljs');

const OBRAS_PLANTILLA_COLUMNAS = [
  'codigo',
  'nombre',
  'ciudad',
  'direccion',
  'fecha_inicio',
  'fecha_fin',
  'estado',
  'responsable_sst_email',
  'encargado_email'
];

const OBRAS_FILA_EJEMPLO = [
  '',
  'Torre Norte Residencial',
  'Bogotá',
  'Calle 100 # 15-20',
  '2025-03-01',
  '2026-03-01',
  'activa',
  '',
  ''
];

const OBRAS_INSTRUCCIONES_FILAS = [
  ['codigo', 'No (se autogenera OBRA-XXX si está vacío)', 'Mayúsculas, números y guiones (3 a 20 caracteres), único por empresa', 'OBRA-001'],
  ['nombre', 'Sí', 'Texto (3 a 100 caracteres; se normaliza a Title Case)', 'Torre Norte Residencial'],
  ['ciudad', 'No', 'Solo letras y espacios (2 a 60 caracteres; se normaliza a Title Case)', 'Bogotá'],
  ['direccion', 'No', 'Texto (5 a 150 caracteres; se normaliza a Title Case)', 'Calle 100 # 15-20'],
  ['fecha_inicio', 'No', 'Formato YYYY-MM-DD', '2025-03-01'],
  ['fecha_fin', 'No', 'Formato YYYY-MM-DD (>= fecha_inicio si ambas existen)', '2026-03-01'],
  ['estado', 'No (por defecto activa)', 'activa, finalizada o suspendida', 'activa'],
  ['responsable_sst_email', 'No', 'Correo de un usuario inspector_sst activo de la empresa', 'sst@empresa.com'],
  ['encargado_email', 'No', 'Correo de un usuario encargado activo de la empresa', 'encargado@empresa.com']
];

const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' } };
const HEADER_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1E3A6E' }
};

function normalizarCelda(val) {
  if (val == null) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'object') {
    if (val.text != null) return String(val.text).trim();
    if (Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text || '').join('').trim();
    }
    if (val.result != null) return normalizarCelda(val.result);
  }
  return String(val).trim();
}

function formatearFechaIso(val) {
  if (val == null || val === '') return '';
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return '';
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  if (!str) return '';
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const dt = new Date(str);
  if (Number.isNaN(dt.getTime())) return '';
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function valorTexto(val) {
  if (val == null) return '';
  return String(val).trim();
}

function aplicarEstiloEncabezado(sheet) {
  const headerRow = sheet.getRow(1);
  headerRow.font = HEADER_FONT;
  headerRow.fill = HEADER_FILL;
}

function mapearFilaObra(o) {
  return [
    valorTexto(o?.codigo),
    valorTexto(o?.nombre),
    valorTexto(o?.ciudad),
    valorTexto(o?.direccion),
    formatearFechaIso(o?.fecha_inicio),
    formatearFechaIso(o?.fecha_fin),
    valorTexto(o?.estado) || 'activa',
    valorTexto(o?.responsable_sst_email),
    valorTexto(o?.encargado_email)
  ];
}

async function construirPlantillaObrasWorkbook() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CheckInOut';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Obras', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });
  sheet.addRow(OBRAS_PLANTILLA_COLUMNAS);
  sheet.addRow(OBRAS_FILA_EJEMPLO);
  aplicarEstiloEncabezado(sheet);

  sheet.columns = OBRAS_PLANTILLA_COLUMNAS.map((col) => ({
    key: col,
    width: Math.max(col.length + 4, 20)
  }));
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: OBRAS_PLANTILLA_COLUMNAS.length }
  };

  const info = workbook.addWorksheet('Instrucciones');
  info.addRow(['Columna', 'Obligatorio', 'Formato / Valores válidos', 'Ejemplo']);
  aplicarEstiloEncabezado(info);
  for (const fila of OBRAS_INSTRUCCIONES_FILAS) {
    info.addRow(fila);
  }
  info.columns = [
    { width: 26 },
    { width: 42 },
    { width: 58 },
    { width: 28 }
  ];

  return workbook;
}

async function generarExcelObras(obras = []) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CheckInOut';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Obras', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  sheet.addRow(OBRAS_PLANTILLA_COLUMNAS);
  aplicarEstiloEncabezado(sheet);

  const lista = Array.isArray(obras) ? obras : [];
  const anchos = OBRAS_PLANTILLA_COLUMNAS.map((col) => Math.max(col.length + 4, 20));

  for (const obra of lista) {
    const fila = mapearFilaObra(obra);
    sheet.addRow(fila);
    fila.forEach((val, idx) => {
      const len = String(val || '').length + 4;
      if (len > anchos[idx]) {
        anchos[idx] = Math.min(len, 42);
      }
    });
  }

  sheet.columns = OBRAS_PLANTILLA_COLUMNAS.map((col, idx) => ({
    key: col,
    width: anchos[idx]
  }));

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: OBRAS_PLANTILLA_COLUMNAS.length }
  };

  return workbook;
}

async function parsearYValidarPlantillaObras(buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return {
      ok: false,
      message: 'No se pudo leer el archivo Excel (.xlsx). Verifica que no esté dañado.'
    };
  }

  const sheet = workbook.getWorksheet('Obras') || workbook.worksheets[0];
  if (!sheet) {
    return { ok: false, message: 'El archivo Excel no contiene hojas válidas.' };
  }

  const headerRow = sheet.getRow(1);
  const headers = [];
  const maxCol = Math.max(headerRow.cellCount, OBRAS_PLANTILLA_COLUMNAS.length);
  for (let i = 1; i <= maxCol; i++) {
    headers.push(normalizarCelda(headerRow.getCell(i).value));
  }
  while (headers.length > 0 && headers[headers.length - 1] === '') {
    headers.pop();
  }

  const coincide =
    headers.length === OBRAS_PLANTILLA_COLUMNAS.length &&
    OBRAS_PLANTILLA_COLUMNAS.every((col, idx) => headers[idx] === col);

  if (!coincide) {
    return {
      ok: false,
      message: `Estructura de plantilla inválida. Se requieren exactamente las ${OBRAS_PLANTILLA_COLUMNAS.length} columnas oficiales en orden: ${OBRAS_PLANTILLA_COLUMNAS.join(', ')}.`
    };
  }

  const filas = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj = { _fila: rowNumber };
    let tieneDatos = false;
    OBRAS_PLANTILLA_COLUMNAS.forEach((col, idx) => {
      const val = normalizarCelda(row.getCell(idx + 1).value);
      if (val !== '') tieneDatos = true;
      obj[col] = val;
    });
    if (tieneDatos) {
      filas.push(obj);
    }
  });

  if (filas.length === 0) {
    return {
      ok: false,
      message: 'La plantilla no contiene filas de obras para importar.'
    };
  }

  return { ok: true, filas };
}

module.exports = {
  OBRAS_PLANTILLA_COLUMNAS,
  construirPlantillaObrasWorkbook,
  generarExcelObras,
  parsearYValidarPlantillaObras
};
