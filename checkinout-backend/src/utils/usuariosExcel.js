const ExcelJS = require('exceljs');

const USUARIOS_PLANTILLA_COLUMNAS = [
  'nombre',
  'apellido',
  'tipo_documento',
  'cedula',
  'email',
  'rol',
  'telefono',
  'obra',
  'estado',
  'puede_registrar_asistencia',
  'password_temporal'
];

const USUARIOS_FILA_EJEMPLO = [
  'Ana',
  'Gómez',
  'CC',
  '1020304090',
  'ana.gomez@empresa.com',
  'inspector_sst',
  '3001234567',
  '',
  'activo',
  'NO',
  ''
];

const USUARIOS_INSTRUCCIONES_FILAS = [
  ['nombre', 'Sí', 'Texto (2 a 50 letras y espacios; se normaliza a Title Case)', 'Ana'],
  ['apellido', 'Sí', 'Texto (2 a 50 letras y espacios; se normaliza a Title Case)', 'Gómez'],
  ['tipo_documento', 'No (por defecto CC)', 'CC, CE, Pasaporte, TI o PEP', 'CC'],
  ['cedula', 'No (recomendado)', 'Solo números (5 a 15 dígitos), única en la empresa si se informa', '1020304090'],
  ['email', 'Sí', 'Correo electrónico válido y único (se guarda en minúsculas)', 'ana.gomez@empresa.com'],
  ['rol', 'Sí', 'administrador, inspector_sst o encargado', 'inspector_sst'],
  ['telefono', 'No', 'Solo números (7 a 15 dígitos)', '3001234567'],
  ['obra', 'No', 'Código o nombre exacto de obra registrada en la empresa (ignorado para administrador)', 'OBRA-001'],
  ['estado', 'No (por defecto activo)', 'activo, inactivo o bloqueado', 'activo'],
  ['puede_registrar_asistencia', 'No (por defecto NO)', 'SI o NO', 'NO'],
  ['password_temporal', 'No (se genera segura y se envía por correo si queda vacía)', 'Mínimo 8 caracteres al importar. Por seguridad nunca se exporta.', '']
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

function valorTexto(val) {
  if (val == null) return '';
  return String(val).trim();
}

function formatearBooleanoSiNo(val) {
  if (val === true || val === 1 || val === '1') return 'SI';
  const s = String(val || '').trim().toUpperCase();
  if (s === 'SI' || s === 'SÍ' || s === 'TRUE') return 'SI';
  return 'NO';
}

function aplicarEstiloEncabezado(sheet) {
  const headerRow = sheet.getRow(1);
  headerRow.font = HEADER_FONT;
  headerRow.fill = HEADER_FILL;
}

function mapearFilaUsuario(u) {
  // Por seguridad NUNCA se exportan password_hash, reset_token ni contraseñas reales
  return [
    valorTexto(u?.nombre),
    valorTexto(u?.apellido),
    valorTexto(u?.tipo_documento) || 'CC',
    valorTexto(u?.cedula),
    valorTexto(u?.email),
    valorTexto(u?.rol),
    valorTexto(u?.telefono),
    valorTexto(u?.obra || u?.obra_nombre || u?.obra_codigo),
    valorTexto(u?.estado) || 'activo',
    formatearBooleanoSiNo(u?.puede_registrar_asistencia),
    ''
  ];
}

async function construirPlantillaUsuariosWorkbook() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CheckInOut';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Usuarios', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });
  sheet.addRow(USUARIOS_PLANTILLA_COLUMNAS);
  sheet.addRow(USUARIOS_FILA_EJEMPLO);
  aplicarEstiloEncabezado(sheet);

  sheet.columns = USUARIOS_PLANTILLA_COLUMNAS.map((col) => ({
    key: col,
    width: Math.max(col.length + 4, 18)
  }));
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: USUARIOS_PLANTILLA_COLUMNAS.length }
  };

  const info = workbook.addWorksheet('Instrucciones');
  info.addRow(['Columna', 'Obligatorio', 'Formato / Valores válidos', 'Ejemplo']);
  aplicarEstiloEncabezado(info);
  for (const fila of USUARIOS_INSTRUCCIONES_FILAS) {
    info.addRow(fila);
  }
  info.columns = [
    { width: 28 },
    { width: 44 },
    { width: 60 },
    { width: 26 }
  ];

  return workbook;
}

async function generarExcelUsuarios(usuarios = []) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CheckInOut';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Usuarios', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  sheet.addRow(USUARIOS_PLANTILLA_COLUMNAS);
  aplicarEstiloEncabezado(sheet);

  const lista = Array.isArray(usuarios) ? usuarios : [];
  const anchos = USUARIOS_PLANTILLA_COLUMNAS.map((col) => Math.max(col.length + 4, 18));

  for (const usuario of lista) {
    const fila = mapearFilaUsuario(usuario);
    sheet.addRow(fila);
    fila.forEach((val, idx) => {
      const len = String(val || '').length + 4;
      if (len > anchos[idx]) {
        anchos[idx] = Math.min(len, 42);
      }
    });
  }

  sheet.columns = USUARIOS_PLANTILLA_COLUMNAS.map((col, idx) => ({
    key: col,
    width: anchos[idx]
  }));

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: USUARIOS_PLANTILLA_COLUMNAS.length }
  };

  return workbook;
}

async function parsearYValidarPlantillaUsuarios(buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return {
      ok: false,
      message: 'No se pudo leer el archivo Excel (.xlsx). Verifica que no esté dañado.'
    };
  }

  const sheet = workbook.getWorksheet('Usuarios') || workbook.worksheets[0];
  if (!sheet) {
    return { ok: false, message: 'El archivo Excel no contiene hojas válidas.' };
  }

  const headerRow = sheet.getRow(1);
  const headers = [];
  const maxCol = Math.max(headerRow.cellCount, USUARIOS_PLANTILLA_COLUMNAS.length);
  for (let i = 1; i <= maxCol; i++) {
    headers.push(normalizarCelda(headerRow.getCell(i).value));
  }
  while (headers.length > 0 && headers[headers.length - 1] === '') {
    headers.pop();
  }

  const coincide =
    headers.length === USUARIOS_PLANTILLA_COLUMNAS.length &&
    USUARIOS_PLANTILLA_COLUMNAS.every((col, idx) => headers[idx] === col);

  if (!coincide) {
    return {
      ok: false,
      message: `Estructura de plantilla inválida. Se requieren exactamente las ${USUARIOS_PLANTILLA_COLUMNAS.length} columnas oficiales en orden: ${USUARIOS_PLANTILLA_COLUMNAS.join(', ')}.`
    };
  }

  const filas = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj = { _fila: rowNumber };
    let tieneDatos = false;
    USUARIOS_PLANTILLA_COLUMNAS.forEach((col, idx) => {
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
      message: 'La plantilla no contiene filas de usuarios para importar.'
    };
  }

  return { ok: true, filas };
}

module.exports = {
  USUARIOS_PLANTILLA_COLUMNAS,
  construirPlantillaUsuariosWorkbook,
  generarExcelUsuarios,
  parsearYValidarPlantillaUsuarios
};
