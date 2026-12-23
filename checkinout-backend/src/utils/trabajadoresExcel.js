const ExcelJS = require('exceljs');

const PLANTILLA_COLUMNAS_LEGACY = [
  'nombre',
  'apellido',
  'tipo_documento',
  'cedula',
  'fecha_nacimiento',
  'fecha_ingreso',
  'fecha_retiro',
  'sexo',
  'telefono',
  'email',
  'contacto_emergencia_nombre',
  'contacto_emergencia_celular',
  'rol',
  'cargo',
  'obra'
];

const PLANTILLA_COLUMNAS = [
  'nombre',
  'apellido',
  'tipo_documento',
  'cedula',
  'fecha_nacimiento',
  'fecha_ingreso',
  'fecha_retiro',
  'fecha_examen_ingreso',
  'fecha_curso_alturas',
  'sexo',
  'telefono',
  'email',
  'contacto_emergencia_nombre',
  'contacto_emergencia_celular',
  'rol',
  'cargo',
  'obra'
];

const FILA_EJEMPLO = [
  'Juan',
  'Pérez',
  'CC',
  '1020304050',
  '1992-05-14',
  '2025-02-01',
  '',
  '2025-01-25',
  '2024-11-10',
  'M',
  '3001234567',
  'juan.perez@empresa.com',
  'María Pérez',
  '3009876543',
  'trabajador',
  '',
  ''
];

const INSTRUCCIONES_FILAS = [
  ['nombre', 'Sí', 'Texto (2 a 50 letras y espacios)', 'Juan'],
  ['apellido', 'Sí', 'Texto (2 a 50 letras y espacios)', 'Pérez'],
  ['tipo_documento', 'No (por defecto CC)', 'CC, CE, Pasaporte, TI o PEP', 'CC'],
  ['cedula', 'Sí', 'Solo números (5 a 15 dígitos), única en la empresa', '1020304050'],
  ['fecha_nacimiento', 'No', 'Formato YYYY-MM-DD (mayor de 18 años)', '1992-05-14'],
  ['fecha_ingreso', 'Sí', 'Formato YYYY-MM-DD', '2025-02-01'],
  ['fecha_retiro', 'No', 'Formato YYYY-MM-DD (opcional; >= fecha_ingreso)', ''],
  ['fecha_examen_ingreso', 'No', 'Formato YYYY-MM-DD (opcional)', '2025-01-25'],
  ['fecha_curso_alturas', 'No', 'Formato YYYY-MM-DD (opcional)', '2024-11-10'],
  ['sexo', 'No', 'M, F u Otro', 'M'],
  ['telefono', 'No', 'Solo números (7 a 15 dígitos)', '3001234567'],
  ['email', 'Sí para encargado/inspector_sst/administrador', 'Correo electrónico válido', 'juan.perez@empresa.com'],
  ['contacto_emergencia_nombre', 'No', 'Texto (2 a 150 caracteres)', 'María Pérez'],
  ['contacto_emergencia_celular', 'No', 'Solo números (7 a 15 dígitos)', '3009876543'],
  ['rol', 'No (por defecto trabajador)', 'trabajador, encargado, inspector_sst o administrador', 'trabajador'],
  ['cargo', 'No', 'Nombre exacto del cargo/subcargo registrado (opcional)', ''],
  ['obra', 'No', 'Código o nombre exacto de la obra registrada (opcional)', '']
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

function mapearFilaExportacion(t) {
  return [
    valorTexto(t?.nombre),
    valorTexto(t?.apellido),
    valorTexto(t?.tipo_documento) || 'CC',
    valorTexto(t?.cedula),
    formatearFechaIso(t?.fecha_nacimiento),
    formatearFechaIso(t?.fecha_ingreso),
    formatearFechaIso(t?.fecha_retiro),
    formatearFechaIso(t?.fecha_examen_ingreso),
    formatearFechaIso(t?.fecha_curso_alturas),
    valorTexto(t?.sexo),
    valorTexto(t?.telefono),
    valorTexto(t?.email),
    valorTexto(t?.contacto_emergencia_nombre),
    valorTexto(t?.contacto_emergencia_celular),
    valorTexto(t?.rol_sistema || t?.rol) || 'trabajador',
    valorTexto(t?.cargo || t?.subcargo || t?.subcargo_nombre),
    valorTexto(t?.obra || t?.obra_nombre || t?.obra_codigo)
  ];
}

function aplicarEstiloEncabezado(sheet) {
  const headerRow = sheet.getRow(1);
  headerRow.font = HEADER_FONT;
  headerRow.fill = HEADER_FILL;
}

async function construirPlantillaWorkbook() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CheckInOut';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Trabajadores');
  sheet.addRow(PLANTILLA_COLUMNAS);
  sheet.addRow(FILA_EJEMPLO);

  aplicarEstiloEncabezado(sheet);

  sheet.columns = PLANTILLA_COLUMNAS.map((col) => ({
    key: col,
    width: Math.max(col.length + 4, 18)
  }));

  const info = workbook.addWorksheet('Instrucciones');
  info.addRow(['Columna', 'Obligatorio', 'Formato / Valores válidos', 'Ejemplo']);
  aplicarEstiloEncabezado(info);
  for (const fila of INSTRUCCIONES_FILAS) {
    info.addRow(fila);
  }
  info.columns = [
    { width: 28 },
    { width: 38 },
    { width: 48 },
    { width: 26 }
  ];

  return workbook;
}

async function generarExcelTrabajadores(trabajadores = []) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CheckInOut';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Trabajadores', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  sheet.addRow(PLANTILLA_COLUMNAS);
  aplicarEstiloEncabezado(sheet);

  const lista = Array.isArray(trabajadores) ? trabajadores : [];
  const anchos = PLANTILLA_COLUMNAS.map((col) => Math.max(col.length + 4, 18));

  for (const trabajador of lista) {
    const fila = mapearFilaExportacion(trabajador);
    sheet.addRow(fila);
    fila.forEach((val, idx) => {
      const len = String(val || '').length + 4;
      if (len > anchos[idx]) {
        anchos[idx] = Math.min(len, 40);
      }
    });
  }

  sheet.columns = PLANTILLA_COLUMNAS.map((col, idx) => ({
    key: col,
    width: anchos[idx]
  }));

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: PLANTILLA_COLUMNAS.length }
  };

  return workbook;
}

async function parsearYValidarPlantilla(buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return { ok: false, message: 'No se pudo leer el archivo Excel (.xlsx). Verifica que no esté dañado.' };
  }

  const sheet = workbook.getWorksheet('Trabajadores') || workbook.worksheets[0];
  if (!sheet) {
    return { ok: false, message: 'El archivo Excel no contiene hojas válidas.' };
  }

  const headerRow = sheet.getRow(1);
  const headers = [];
  const maxCol = Math.max(headerRow.cellCount, PLANTILLA_COLUMNAS_LEGACY.length);
  for (let i = 1; i <= maxCol; i++) {
    headers.push(normalizarCelda(headerRow.getCell(i).value));
  }
  while (headers.length > 0 && headers[headers.length - 1] === '') {
    headers.pop();
  }

  const coincideOficial =
    headers.length === PLANTILLA_COLUMNAS.length &&
    PLANTILLA_COLUMNAS.every((col, idx) => headers[idx] === col);

  const coincideLegacy =
    headers.length === PLANTILLA_COLUMNAS_LEGACY.length &&
    PLANTILLA_COLUMNAS_LEGACY.every((col, idx) => headers[idx] === col);

  if (!coincideOficial && !coincideLegacy) {
    return {
      ok: false,
      message: `Estructura de plantilla inválida. Se requieren exactamente las ${PLANTILLA_COLUMNAS.length} columnas oficiales en orden: ${PLANTILLA_COLUMNAS.join(', ')}.`
    };
  }

  const columnasActivas = coincideOficial ? PLANTILLA_COLUMNAS : PLANTILLA_COLUMNAS_LEGACY;

  const filas = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj = {
      _fila: rowNumber,
      fecha_examen_ingreso: '',
      fecha_curso_alturas: ''
    };
    let tieneDatos = false;
    columnasActivas.forEach((col, idx) => {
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
      message: 'La plantilla no contiene filas de trabajadores para importar.'
    };
  }

  return { ok: true, filas };
}

module.exports = {
  PLANTILLA_COLUMNAS,
  PLANTILLA_COLUMNAS_LEGACY,
  construirPlantillaWorkbook,
  generarExcelTrabajadores,
  parsearYValidarPlantilla
};
