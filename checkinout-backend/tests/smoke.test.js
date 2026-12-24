process.env.SKIP_DB_INIT_CHECK = 'true';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-smoke';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');

const app = require('../app');
const { success, error } = require('../src/utils/response');
const {
  runMigrations,
  normalizarTextosExistentes,
  sincronizarTrabajadoresRetirados
} = require('../src/config/migrate');
const {
  normalizarTitleCase,
  normalizarOracion,
  normalizarEmail,
  normalizarCodigo
} = require('../src/utils/texto');
const ExcelJS = require('exceljs');
const {
  PLANTILLA_COLUMNAS,
  PLANTILLA_COLUMNAS_LEGACY,
  construirPlantillaWorkbook,
  generarExcelTrabajadores,
  parsearYValidarPlantilla
} = require('../src/utils/trabajadoresExcel');
const {
  OBRAS_PLANTILLA_COLUMNAS,
  construirPlantillaObrasWorkbook,
  generarExcelObras,
  parsearYValidarPlantillaObras
} = require('../src/utils/obrasExcel');
const {
  USUARIOS_PLANTILLA_COLUMNAS,
  construirPlantillaUsuariosWorkbook,
  generarExcelUsuarios,
  parsearYValidarPlantillaUsuarios
} = require('../src/utils/usuariosExcel');
const {
  evaluarDocumentoSST,
  filtrarDestinatariosSST,
  verificarVencimientosSST
} = require('../src/services/vencimientosSst.service');
const { sendMail } = require('../src/utils/mailer');

let server;
let baseUrl;

describe('SCheckInOut Backend Smoke Tests', () => {
  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('GET /api/ping responde 200 con mensaje de estado', async () => {
    const res = await fetch(`${baseUrl}/api/ping`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.message, 'CheckInOut API funcionando ✅');
  });

  test('CORS permite origen configurado y bloquea orígenes no autorizados', async () => {
    const allowedRes = await fetch(`${baseUrl}/api/ping`, {
      headers: { Origin: 'http://localhost:5173' }
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(
      allowedRes.headers.get('access-control-allow-origin'),
      'http://localhost:5173'
    );

    const blockedRes = await fetch(`${baseUrl}/api/ping`, {
      headers: { Origin: 'https://evil.example.com' }
    });
    assert.equal(blockedRes.headers.get('access-control-allow-origin'), null);
  });

  test('utils/response.js respeta el envelope { ok, data / message }', () => {
    const makeRes = () => {
      const out = { statusCode: null, payload: null };
      return {
        out,
        status(code) {
          out.statusCode = code;
          return this;
        },
        json(body) {
          out.payload = body;
          return this;
        }
      };
    };

    const okMock = makeRes();
    success(okMock, { id: 1 }, 201);
    assert.equal(okMock.out.statusCode, 201);
    assert.deepEqual(okMock.out.payload, { ok: true, data: { id: 1 } });

    const errMock = makeRes();
    error(errMock, 'Fallo de prueba', 400);
    assert.equal(errMock.out.statusCode, 400);
    assert.deepEqual(errMock.out.payload, { ok: false, message: 'Fallo de prueba' });
  });

  test('POST /api/empresas valida campos obligatorios antes de consultar BD', async () => {
    const res = await fetch(`${baseUrl}/api/empresas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        empresa: { nombre: 'AB', nit: '123' },
        admin: { nombre: 'Ana', apellido: 'Lopez', email: 'ana@test.com', password: 'Password1' }
      })
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.match(body.message, /nombre de la empresa/i);
  });

  test('POST /api/trabajadores rechaza trabajadores menores de 18 años', async () => {
    const token = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const hoy = new Date();
    const fechaMenor = `${hoy.getFullYear() - 16}-05-10`;

    const res = await fetch(`${baseUrl}/api/trabajadores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        nombre: 'Carlos',
        apellido: 'Perez',
        cedula: '1000200300',
        fecha_nacimiento: fechaMenor,
        fecha_ingreso: '2025-01-15'
      })
    });

    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.message, 'El trabajador debe ser mayor de 18 años');
  });

  test('POST /api/trabajadores valida formato de contacto de emergencia', async () => {
    const token = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const badNameRes = await fetch(`${baseUrl}/api/trabajadores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        nombre: 'Carlos',
        apellido: 'Perez',
        cedula: '1000200300',
        fecha_ingreso: '2025-01-15',
        contacto_emergencia_nombre: 'A'
      })
    });
    assert.equal(badNameRes.status, 400);
    const badNameBody = await badNameRes.json();
    assert.equal(badNameBody.ok, false);
    assert.match(badNameBody.message, /contacto de emergencia/i);

    const badPhoneRes = await fetch(`${baseUrl}/api/trabajadores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        nombre: 'Carlos',
        apellido: 'Perez',
        cedula: '1000200300',
        fecha_ingreso: '2025-01-15',
        contacto_emergencia_nombre: 'Maria Perez',
        contacto_emergencia_celular: '123-abc'
      })
    });
    assert.equal(badPhoneRes.status, 400);
    const badPhoneBody = await badPhoneRes.json();
    assert.equal(badPhoneBody.ok, false);
    assert.match(badPhoneBody.message, /celular del contacto de emergencia/i);
  });

  test('runMigrations aplica 001, 002 y 003 solo cuando faltan columnas', async () => {
    const executed = [];
    const mockMissing = {
      async query(sql) {
        executed.push(sql);
        if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) {
          return [[{ total: 0 }]];
        }
        return [[]];
      }
    };
    await runMigrations(mockMissing);
    assert.ok(executed.some((s) => s.includes('ADD COLUMN encargado_id')));
    assert.ok(executed.some((s) => s.includes('CREATE TABLE IF NOT EXISTS traspasos')));
    assert.ok(executed.some((s) => s.includes('ADD COLUMN contacto_emergencia_nombre')));
    assert.ok(executed.some((s) => s.includes('ADD COLUMN contacto_emergencia_celular')));
    assert.ok(executed.some((s) => s.includes('ADD COLUMN fecha_examen_ingreso')));
    assert.ok(executed.some((s) => s.includes('ADD COLUMN fecha_curso_alturas')));
    assert.ok(executed.some((s) => s.includes('ADD COLUMN vigencia_examen_ingreso_meses')));
    assert.ok(executed.some((s) => s.includes('ADD COLUMN vigencia_curso_alturas_meses')));
    assert.ok(executed.some((s) => s.includes('ADD COLUMN dias_aviso_vencimiento_sst')));
    assert.ok(executed.some((s) => s.includes('CREATE TABLE IF NOT EXISTS alertas_vencimiento_sst')));

    const executedPresent = [];
    const mockPresent = {
      async query(sql) {
        executedPresent.push(sql);
        if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) {
          return [[{ total: 1 }]];
        }
        return [[]];
      }
    };
    await runMigrations(mockPresent);
    assert.equal(executedPresent.some((s) => s.includes('ALTER TABLE')), false);
  });

  test('POST /api/trabajadores valida rol_sistema y correo requerido para acceso', async () => {
    const token = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const badRolRes = await fetch(`${baseUrl}/api/trabajadores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        nombre: 'Carlos',
        apellido: 'Perez',
        cedula: '1000200300',
        fecha_ingreso: '2025-01-15',
        rol_sistema: 'superadmin'
      })
    });
    assert.equal(badRolRes.status, 400);
    const badRolBody = await badRolRes.json();
    assert.equal(badRolBody.ok, false);
    assert.match(badRolBody.message, /rol asignado es inválido/i);

    const missingEmailRes = await fetch(`${baseUrl}/api/trabajadores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        nombre: 'Carlos',
        apellido: 'Perez',
        cedula: '1000200300',
        fecha_ingreso: '2025-01-15',
        rol_sistema: 'encargado'
      })
    });
    assert.equal(missingEmailRes.status, 400);
    const missingEmailBody = await missingEmailRes.json();
    assert.equal(missingEmailBody.ok, false);
    assert.match(missingEmailBody.message, /correo electrónico es obligatorio/i);
  });

  test('trabajadoresExcel genera plantilla oficial (17 cols), soporta legacy (15 cols) y rechaza columnas inválidas', async () => {
    assert.equal(PLANTILLA_COLUMNAS.length, 17);
    assert.equal(PLANTILLA_COLUMNAS_LEGACY.length, 15);

    const wb = await construirPlantillaWorkbook();
    const buf = await wb.xlsx.writeBuffer();
    const parsedOk = await parsearYValidarPlantilla(buf);
    assert.equal(parsedOk.ok, true);
    assert.equal(parsedOk.filas.length, 1);
    assert.equal(parsedOk.filas[0].nombre, 'Juan');
    assert.equal(parsedOk.filas[0].fecha_nacimiento, '1992-05-14');
    assert.equal(parsedOk.filas[0].fecha_ingreso, '2025-02-01');
    assert.equal(parsedOk.filas[0].fecha_retiro, '');
    assert.equal(parsedOk.filas[0].fecha_examen_ingreso, '2025-01-25');
    assert.equal(parsedOk.filas[0].fecha_curso_alturas, '2024-11-10');

    // Compatibilidad hacia atrás: archivo anterior de 15 columnas debe aceptarse con nuevas fechas vacías
    const legacyWb = new ExcelJS.Workbook();
    const legacySheet = legacyWb.addWorksheet('Trabajadores');
    legacySheet.addRow(PLANTILLA_COLUMNAS_LEGACY);
    legacySheet.addRow([
      'Ana', 'Lopez', 'CC', '1000200300', '1990-04-10', '2025-02-01', '',
      'F', '3001112233', 'ana@test.com', '', '', 'trabajador', '', ''
    ]);
    const legacyBuf = await legacyWb.xlsx.writeBuffer();
    const parsedLegacy = await parsearYValidarPlantilla(legacyBuf);
    assert.equal(parsedLegacy.ok, true);
    assert.equal(parsedLegacy.filas.length, 1);
    assert.equal(parsedLegacy.filas[0].nombre, 'Ana');
    assert.equal(parsedLegacy.filas[0].fecha_examen_ingreso, '');
    assert.equal(parsedLegacy.filas[0].fecha_curso_alturas, '');

    // Plantilla con columna extra debe ser rechazada
    const badWb = new ExcelJS.Workbook();
    const badSheet = badWb.addWorksheet('Trabajadores');
    badSheet.addRow([...PLANTILLA_COLUMNAS, 'columna_extra']);
    badSheet.addRow(['Ana', 'Lopez', 'CC', '1000200300']);
    const badBuf = await badWb.xlsx.writeBuffer();
    const parsedBad = await parsearYValidarPlantilla(badBuf);
    assert.equal(parsedBad.ok, false);
    assert.match(parsedBad.message, /Estructura de plantilla inválida/i);

    // Endpoint HTTP GET /api/trabajadores/plantilla responde .xlsx válido
    const token = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const dlRes = await fetch(`${baseUrl}/api/trabajadores/plantilla`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(dlRes.status, 200);
    assert.match(dlRes.headers.get('content-type'), /spreadsheetml\.sheet/);

    // Endpoint HTTP POST /api/trabajadores/importar rechaza archivo con columnas inválidas
    const fd = new FormData();
    fd.append(
      'archivo',
      new Blob([badBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      'invalido.xlsx'
    );
    const impRes = await fetch(`${baseUrl}/api/trabajadores/importar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd
    });
    assert.equal(impRes.status, 400);
    const impBody = await impRes.json();
    assert.equal(impBody.ok, false);
    assert.match(impBody.message, /Estructura de plantilla inválida/i);
  });

  test('POST /api/asistencia/registrar acepta documento sin exigir biometría', async () => {
    const token = jwt.sign(
      { id: 1, rol: 'encargado', empresa_id: 1, email: 'encargado@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const missingRes = await fetch(`${baseUrl}/api/asistencia/registrar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ tipo: 'ingreso', obra_id: 1 })
    });
    assert.equal(missingRes.status, 400);
    const missingBody = await missingRes.json();
    assert.equal(missingBody.ok, false);
    assert.match(missingBody.message, /requeridos/i);

    // Con documento (alias de cedula) pasa la validación de campos requeridos y evalúa tipo
    const docRes = await fetch(`${baseUrl}/api/asistencia/registrar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ documento: '1020304050', tipo: 'invalido', obra_id: 1 })
    });
    assert.equal(docRes.status, 400);
    const docBody = await docRes.json();
    assert.equal(docBody.ok, false);
    assert.match(docBody.message, /tipo debe ser ingreso o salida/i);
  });

  test('POST /api/trabajadores exige fecha_ingreso y valida fecha_retiro >= fecha_ingreso', async () => {
    const token = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const sinIngresoRes = await fetch(`${baseUrl}/api/trabajadores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        nombre: 'Carlos',
        apellido: 'Perez',
        cedula: '1000200300'
      })
    });
    assert.equal(sinIngresoRes.status, 400);
    const sinIngresoBody = await sinIngresoRes.json();
    assert.equal(sinIngresoBody.ok, false);
    assert.match(sinIngresoBody.message, /fecha de ingreso es obligatoria/i);

    const retiroMenorRes = await fetch(`${baseUrl}/api/trabajadores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        nombre: 'Carlos',
        apellido: 'Perez',
        cedula: '1000200300',
        fecha_ingreso: '2025-05-10',
        fecha_retiro: '2025-05-01'
      })
    });
    assert.equal(retiroMenorRes.status, 400);
    const retiroMenorBody = await retiroMenorRes.json();
    assert.equal(retiroMenorBody.ok, false);
    assert.match(retiroMenorBody.message, /fecha de retiro debe ser igual o posterior/i);
  });

  test('POST /api/subcargos restringe a administrador y valida nombre', async () => {
    const encToken = jwt.sign(
      { id: 2, rol: 'encargado', empresa_id: 1, email: 'enc@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const forbiddenRes = await fetch(`${baseUrl}/api/subcargos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${encToken}` },
      body: JSON.stringify({ nombre: 'Oficial' })
    });
    assert.equal(forbiddenRes.status, 403);

    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const shortRes = await fetch(`${baseUrl}/api/subcargos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ nombre: 'A' })
    });
    assert.equal(shortRes.status, 400);
    const shortBody = await shortRes.json();
    assert.equal(shortBody.ok, false);
    assert.match(shortBody.message, /entre 2 y 80 caracteres/i);
  });

  test('GET /api/trabajadores?limit=5000 responde 200 sin ReferenceError con db mockeada', async () => {
    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);
    db.query = async (sql) => {
      if (String(sql).includes('COUNT(DISTINCT t.id)')) {
        return [[{ total: 2 }]];
      }
      return [[
        { id: 1, nombre: 'Ana', apellido: 'Gomez', cedula: '1001', estado: 'activo', rol_sistema: 'trabajador' },
        { id: 2, nombre: 'Luis', apellido: 'Diaz', cedula: '1002', estado: 'activo', rol_sistema: 'encargado' }
      ]];
    };
    try {
      const token = jwt.sign(
        { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
      const res = await fetch(`${baseUrl}/api/trabajadores?limit=5000`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.data.total, 2);
      assert.equal(body.data.limit, 5000);
      assert.equal(body.data.trabajadores.length, 2);
    } finally {
      db.query = origQuery;
    }
  });

  test('GET /api/obras/stats global cuenta trabajadores activos sin exigir asignaciones', async () => {
    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);
    let capturedTrabSql = '';
    db.query = async (sql) => {
      const s = String(sql);
      if (s.includes('trabajadoresActivos')) {
        capturedTrabSql = s;
        return [[{ trabajadoresActivos: 357 }]];
      }
      if (s.includes('asistenciaHoy')) return [[{ asistenciaHoy: 0 }]];
      if (s.includes('pendientes')) return [[{ pendientes: 0 }]];
      return [[]];
    };
    try {
      const token = jwt.sign(
        { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
      const res = await fetch(`${baseUrl}/api/obras/stats`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.data.trabajadoresActivos, 357);
      assert.equal(capturedTrabSql.includes('JOIN asignaciones'), false);
    } finally {
      db.query = origQuery;
    }
  });

  test('generarExcelTrabajadores y GET /api/trabajadores/exportar generan .xlsx con 17 columnas oficiales y manejan lista vacía', async () => {
    const trabajadoresMock = [
      {
        nombre: 'Laura',
        apellido: 'Martinez',
        tipo_documento: 'CC',
        cedula: '1030405060',
        fecha_nacimiento: new Date('1991-08-22T00:00:00.000Z'),
        fecha_ingreso: new Date('2024-03-10T00:00:00.000Z'),
        fecha_retiro: null,
        fecha_examen_ingreso: new Date('2024-03-01T00:00:00.000Z'),
        fecha_curso_alturas: new Date('2024-01-20T00:00:00.000Z'),
        sexo: 'F',
        telefono: '3105551234',
        email: 'laura@empresa.com',
        contacto_emergencia_nombre: 'Carlos Martinez',
        contacto_emergencia_celular: '3115559876',
        rol_sistema: 'inspector_sst',
        subcargo: 'Inspectora SST',
        obra_nombre: 'Torre Norte',
        password_hash: '$2a$10$secretoNoExportable',
        descriptor_facial: '[0.1, 0.2, 0.3]'
      },
      {
        nombre: 'Pedro',
        apellido: 'Gomez',
        tipo_documento: 'CE',
        cedula: '90807060',
        fecha_nacimiento: '1988-11-05',
        fecha_ingreso: '2023-01-15',
        fecha_retiro: '2025-06-30',
        fecha_examen_ingreso: null,
        fecha_curso_alturas: '2023-02-10',
        sexo: 'M',
        telefono: null,
        email: null,
        contacto_emergencia_nombre: null,
        contacto_emergencia_celular: null,
        rol_sistema: 'trabajador',
        subcargo: 'Oficial',
        obra_nombre: null
      }
    ];

    // 1. Validación directa del helper con datos reales y campos sensibles filtrados
    const wbDatos = await generarExcelTrabajadores(trabajadoresMock);
    const bufDatos = await wbDatos.xlsx.writeBuffer();
    const parsedDatos = await parsearYValidarPlantilla(bufDatos);
    assert.equal(parsedDatos.ok, true);
    assert.equal(parsedDatos.filas.length, 2);
    assert.equal(parsedDatos.filas[0].nombre, 'Laura');
    assert.equal(parsedDatos.filas[0].fecha_nacimiento, '1991-08-22');
    assert.equal(parsedDatos.filas[0].fecha_ingreso, '2024-03-10');
    assert.equal(parsedDatos.filas[0].fecha_retiro, '');
    assert.equal(parsedDatos.filas[0].fecha_examen_ingreso, '2024-03-01');
    assert.equal(parsedDatos.filas[0].fecha_curso_alturas, '2024-01-20');
    assert.equal(parsedDatos.filas[0].rol, 'inspector_sst');
    assert.equal(parsedDatos.filas[0].cargo, 'Inspectora SST');
    assert.equal(parsedDatos.filas[0].obra, 'Torre Norte');
    assert.equal(parsedDatos.filas[1].fecha_retiro, '2025-06-30');
    assert.equal(parsedDatos.filas[1].fecha_examen_ingreso, '');
    assert.equal(parsedDatos.filas[1].fecha_curso_alturas, '2023-02-10');
    assert.equal(parsedDatos.filas[1].obra, '');

    const checkWb = new ExcelJS.Workbook();
    await checkWb.xlsx.load(bufDatos);
    const checkSheet = checkWb.getWorksheet('Trabajadores');
    assert.ok(checkSheet);
    assert.equal(checkSheet.views?.[0]?.state, 'frozen');
    assert.equal(checkSheet.views?.[0]?.ySplit, 1);
    assert.ok(checkSheet.autoFilter);
    const headersDatos = [];
    for (let i = 1; i <= PLANTILLA_COLUMNAS.length; i++) {
      headersDatos.push(String(checkSheet.getRow(1).getCell(i).value || ''));
    }
    assert.deepEqual(headersDatos, PLANTILLA_COLUMNAS);
    let textoCompleto = '';
    checkSheet.eachRow((row) => {
      row.eachCell((cell) => {
        textoCompleto += ` ${cell.value}`;
      });
    });
    assert.equal(textoCompleto.includes('secretoNoExportable'), false);
    assert.equal(textoCompleto.includes('[0.1, 0.2, 0.3]'), false);

    // 2. Caso lista vacía: debe producir .xlsx válido con los 15 encabezados
    const wbVacio = await generarExcelTrabajadores([]);
    const bufVacio = await wbVacio.xlsx.writeBuffer();
    const emptyCheckWb = new ExcelJS.Workbook();
    await emptyCheckWb.xlsx.load(bufVacio);
    const emptySheet = emptyCheckWb.getWorksheet('Trabajadores');
    assert.ok(emptySheet);
    assert.equal(emptySheet.actualRowCount, 1);
    const headersVacios = [];
    for (let i = 1; i <= PLANTILLA_COLUMNAS.length; i++) {
      headersVacios.push(String(emptySheet.getRow(1).getCell(i).value || ''));
    }
    assert.deepEqual(headersVacios, PLANTILLA_COLUMNAS);

    // 3. Registro de ruta GET /api/trabajadores/exportar (antes de /:id), auth y CORS
    const encToken = jwt.sign(
      { id: 2, rol: 'encargado', empresa_id: 1, email: 'enc@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const forbiddenRes = await fetch(`${baseUrl}/api/trabajadores/exportar`, {
      headers: { Authorization: `Bearer ${encToken}` }
    });
    assert.equal(forbiddenRes.status, 403);

    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);
    let queryCount = 0;
    let capturedSql = '';
    let capturedParams = [];
    db.query = async (sql, params) => {
      queryCount++;
      capturedSql = String(sql);
      capturedParams = params;
      return [trabajadoresMock];
    };
    try {
      const adminToken = jwt.sign(
        { id: 1, rol: 'administrador', empresa_id: 7, email: 'admin@test.com' },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
      const res = await fetch(`${baseUrl}/api/trabajadores/exportar`, {
        headers: {
          Authorization: `Bearer ${adminToken}`,
          Origin: 'http://localhost:5173'
        }
      });
      assert.equal(res.status, 200);
      assert.equal(queryCount, 1);
      assert.equal(capturedParams[0], 7);
      assert.equal(/\bLIMIT\b/i.test(capturedSql), false);
      assert.match(res.headers.get('content-type') || '', /spreadsheetml\.sheet/);
      assert.match(
        res.headers.get('content-disposition') || '',
        /^attachment; filename="base-datos-personal-\d{4}-\d{2}-\d{2}\.xlsx"$/
      );
      assert.match(
        res.headers.get('access-control-expose-headers') || '',
        /Content-Disposition/i
      );

      const arrayBuf = await res.arrayBuffer();
      const parsedHttp = await parsearYValidarPlantilla(Buffer.from(arrayBuf));
      assert.equal(parsedHttp.ok, true);
      assert.equal(parsedHttp.filas.length, 2);
    } finally {
      db.query = origQuery;
    }
  });

  test('POST /api/trabajadores valida fecha_examen_ingreso y fecha_curso_alturas (opcionales, YYYY-MM-DD, sin orden con fecha_ingreso)', async () => {
    const token = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    // 1. Rechaza formato inválido en fecha_examen_ingreso
    const badExamenRes = await fetch(`${baseUrl}/api/trabajadores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        nombre: 'Carlos',
        apellido: 'Perez',
        cedula: '1000200300',
        fecha_ingreso: '2025-02-01',
        fecha_examen_ingreso: '25/01/2025'
      })
    });
    assert.equal(badExamenRes.status, 400);
    const badExamenBody = await badExamenRes.json();
    assert.equal(badExamenBody.ok, false);
    assert.match(badExamenBody.message, /fecha de examen de ingreso/i);

    // 2. Rechaza fecha calendario inexistente en fecha_curso_alturas
    const badAlturasRes = await fetch(`${baseUrl}/api/trabajadores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        nombre: 'Carlos',
        apellido: 'Perez',
        cedula: '1000200300',
        fecha_ingreso: '2025-02-01',
        fecha_curso_alturas: '2025-02-30'
      })
    });
    assert.equal(badAlturasRes.status, 400);
    const badAlturasBody = await badAlturasRes.json();
    assert.equal(badAlturasBody.ok, false);
    assert.match(badAlturasBody.message, /fecha de curso de alturas/i);

    // 3. Acepta fecha_examen_ingreso anterior a fecha_ingreso y fecha_curso_alturas válida o vacía/null
    const db = require('../src/config/db');
    const origGetConn = db.getConnection.bind(db);
    const capturedInserts = [];
    db.getConnection = async () => ({
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {},
      async query(sql, params) {
        if (String(sql).includes('INSERT INTO trabajadores')) {
          capturedInserts.push({ sql: String(sql), params });
          return [{ insertId: 99 }];
        }
        return [[]];
      }
    });

    try {
      const okAnteriorRes = await fetch(`${baseUrl}/api/trabajadores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          nombre: 'Carlos',
          apellido: 'Perez',
          cedula: '1000200300',
          fecha_ingreso: '2025-02-01',
          fecha_examen_ingreso: '2025-01-20',
          fecha_curso_alturas: '2024-11-10'
        })
      });
      assert.equal(okAnteriorRes.status, 201);
      assert.equal(capturedInserts.length, 1);
      assert.ok(capturedInserts[0].params.includes('2025-01-20'));
      assert.ok(capturedInserts[0].params.includes('2024-11-10'));

      const okVaciasRes = await fetch(`${baseUrl}/api/trabajadores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          nombre: 'Maria',
          apellido: 'Ruiz',
          cedula: '1000200301',
          fecha_ingreso: '2025-02-01',
          fecha_examen_ingreso: '',
          fecha_curso_alturas: null
        })
      });
      assert.equal(okVaciasRes.status, 201);
      assert.equal(capturedInserts.length, 2);
      // En INSERT INTO trabajadores, índices 9 y 10 son fecha_examen_ingreso y fecha_curso_alturas
      assert.equal(capturedInserts[1].params[9], null);
      assert.equal(capturedInserts[1].params[10], null);
    } finally {
      db.getConnection = origGetConn;
    }
  });

  test('evaluarDocumentoSST clasifica vigente, proximo y vencido al variar meses de vigencia y días de anticipación', () => {
    const hoyIso = '2026-06-01';

    // 12 meses desde 2025-07-15 -> vence 2026-07-15 (44 días)
    const vigente = evaluarDocumentoSST({
      fechaRealizacion: '2025-07-15',
      vigenciaMeses: 12,
      diasAviso: 30,
      hoyIso
    });
    assert.equal(vigente.fechaVencimiento, '2026-07-15');
    assert.equal(vigente.diasRestantes, 44);
    assert.equal(vigente.estado, 'vigente');

    // Al aumentar días de aviso a 60, el mismo documento pasa a 'proximo'
    const proximoPorAviso = evaluarDocumentoSST({
      fechaRealizacion: '2025-07-15',
      vigenciaMeses: 12,
      diasAviso: 60,
      hoyIso
    });
    assert.equal(proximoPorAviso.estado, 'proximo');

    // Exactamente hoy -> proximo (0 días)
    const venceHoy = evaluarDocumentoSST({
      fechaRealizacion: '2025-06-01',
      vigenciaMeses: 12,
      diasAviso: 30,
      hoyIso
    });
    assert.equal(venceHoy.fechaVencimiento, '2026-06-01');
    assert.equal(venceHoy.diasRestantes, 0);
    assert.equal(venceHoy.estado, 'proximo');

    // Al reducir vigencia a 6 meses -> venció 2025-12-01 -> 'vencido'
    const vencidoPorVigencia = evaluarDocumentoSST({
      fechaRealizacion: '2025-06-01',
      vigenciaMeses: 6,
      diasAviso: 30,
      hoyIso
    });
    assert.equal(vencidoPorVigencia.fechaVencimiento, '2025-12-01');
    assert.equal(vencidoPorVigencia.estado, 'vencido');
    assert.ok(vencidoPorVigencia.diasRestantes < 0);

    // Fin de mes en año bisiesto: 2024-02-29 + 12 meses -> 2025-02-28
    const bisiesto = evaluarDocumentoSST({
      fechaRealizacion: '2024-02-29',
      vigenciaMeses: 12,
      diasAviso: 30,
      hoyIso: '2025-02-10'
    });
    assert.equal(bisiesto.fechaVencimiento, '2025-02-28');
    assert.equal(bisiesto.estado, 'proximo');
  });

  test('GET/PATCH /api/empresas/vigencias-sst restringe a administrador, valida rangos y guarda correctamente', async () => {
    const sstToken = jwt.sign(
      { id: 3, rol: 'inspector_sst', empresa_id: 1, email: 'sst@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const forbiddenGet = await fetch(`${baseUrl}/api/empresas/vigencias-sst`, {
      headers: { Authorization: `Bearer ${sstToken}` }
    });
    assert.equal(forbiddenGet.status, 403);

    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const invalidPayloads = [
      { vigencia_examen_ingreso_meses: 0, vigencia_curso_alturas_meses: 12, dias_aviso_vencimiento_sst: 30 },
      { vigencia_examen_ingreso_meses: -5, vigencia_curso_alturas_meses: 12, dias_aviso_vencimiento_sst: 30 },
      { vigencia_examen_ingreso_meses: 121, vigencia_curso_alturas_meses: 12, dias_aviso_vencimiento_sst: 30 },
      { vigencia_examen_ingreso_meses: 12, vigencia_curso_alturas_meses: 12.5, dias_aviso_vencimiento_sst: 30 },
      { vigencia_examen_ingreso_meses: 12, vigencia_curso_alturas_meses: 12, dias_aviso_vencimiento_sst: 181 },
      { vigencia_examen_ingreso_meses: 12, vigencia_curso_alturas_meses: 12, dias_aviso_vencimiento_sst: 0 },
      {}
    ];

    for (const payload of invalidPayloads) {
      const res = await fetch(`${baseUrl}/api/empresas/vigencias-sst`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify(payload)
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.ok, false);
    }

    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);
    let updatedParams = null;
    db.query = async (sql, params) => {
      const s = String(sql);
      if (s.includes('UPDATE empresas SET')) {
        updatedParams = params;
        return [{ affectedRows: 1 }];
      }
      if (s.includes('FROM empresas')) {
        return [[{
          id: 1,
          vigencia_examen_ingreso_meses: 24,
          vigencia_curso_alturas_meses: 18,
          dias_aviso_vencimiento_sst: 45
        }]];
      }
      return [[]];
    };
    try {
      const okPatch = await fetch(`${baseUrl}/api/empresas/vigencias-sst`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          vigencia_examen_ingreso_meses: 24,
          vigencia_curso_alturas_meses: 18,
          dias_aviso_vencimiento_sst: 45
        })
      });
      assert.equal(okPatch.status, 200);
      const okBody = await okPatch.json();
      assert.equal(okBody.ok, true);
      assert.deepEqual(okBody.data, {
        vigencia_examen_ingreso_meses: 24,
        vigencia_curso_alturas_meses: 18,
        dias_aviso_vencimiento_sst: 45
      });
      assert.deepEqual(updatedParams, [24, 18, 45, 1]);
    } finally {
      db.query = origQuery;
    }
  });

  test('verificarVencimientosSST notifica únicamente a administrador e inspector_sst activos (excluyendo encargado) y deduplica alertas', async () => {
    const filtrados = filtrarDestinatariosSST([
      { id: 10, rol: 'administrador', estado: 'activo' },
      { id: 11, rol: 'inspector_sst', estado: 'activo' },
      { id: 12, rol: 'encargado', estado: 'activo' },
      { id: 13, rol: 'administrador', estado: 'inactivo' },
      { id: 14, rol: 'trabajador', estado: 'activo' }
    ]);
    assert.deepEqual(filtrados.map((u) => u.id), [10, 11]);

    const dedupStore = new Set();
    let nextAlertId = 1;
    let nextNotifId = 100;
    const notificacionesEnviadas = [];

    const mockExecutor = {
      async query(sql, params) {
        const s = String(sql);
        if (s.includes('FROM empresas')) {
          return [[{
            id: 1,
            vigencia_examen_ingreso_meses: 12,
            vigencia_curso_alturas_meses: 12,
            dias_aviso_vencimiento_sst: 30
          }]];
        }
        if (s.includes('FROM usuarios')) {
          return [[
            { id: 10, rol: 'administrador', estado: 'activo' },
            { id: 11, rol: 'inspector_sst', estado: 'activo' },
            { id: 12, rol: 'encargado', estado: 'activo' },
            { id: 13, rol: 'inspector_sst', estado: 'inactivo' }
          ]];
        }
        if (s.includes('FROM trabajadores')) {
          return [[{
            id: 50,
            nombre: 'Luis',
            apellido: 'Ramirez',
            cedula: '10102020',
            fecha_examen_ingreso: '2025-06-15', // vence 2026-06-15 -> proximo el 2026-06-01
            fecha_curso_alturas: '2025-01-10'   // vence 2026-01-10 -> vencido el 2026-06-01
          }]];
        }
        if (s.includes('SELECT usuario_id, trabajador_id') && s.includes('FROM alertas_vencimiento_sst')) {
          return [[]];
        }
        if (s.includes('INSERT IGNORE INTO alertas_vencimiento_sst')) {
          const key = params.join('|');
          if (dedupStore.has(key)) {
            return [{ affectedRows: 0, insertId: 0 }];
          }
          dedupStore.add(key);
          return [{ affectedRows: 1, insertId: nextAlertId++ }];
        }
        return [{ affectedRows: 1 }];
      }
    };

    const mockNotificador = async (payload) => {
      notificacionesEnviadas.push(payload);
      return nextNotifId++;
    };

    // Primera corrida: 2 documentos (1 proximo + 1 vencido) × 2 destinatarios (admin + inspector_sst) = 4 notificaciones
    const r1 = await verificarVencimientosSST(1, {
      executor: mockExecutor,
      notificador: mockNotificador,
      hoyIso: '2026-06-01'
    });
    assert.equal(r1.evaluados, 1);
    assert.equal(r1.notificacionesCreadas, 4);
    assert.equal(notificacionesEnviadas.length, 4);
    assert.deepEqual(
      [...new Set(notificacionesEnviadas.map((n) => n.usuario_destino_id))].sort(),
      [10, 11]
    );
    assert.ok(notificacionesEnviadas.some((n) => n.tipo === 'documento_por_vencer' && n.mensaje.includes('Luis Ramirez')));
    assert.ok(notificacionesEnviadas.some((n) => n.tipo === 'documento_vencido' && n.mensaje.includes('2026-01-10')));

    // Segunda corrida el mismo día: deduplicación impide duplicados (0 nuevas)
    const r2 = await verificarVencimientosSST(1, {
      executor: mockExecutor,
      notificador: mockNotificador,
      hoyIso: '2026-06-01'
    });
    assert.equal(r2.notificacionesCreadas, 0);

    // Transición de estado: el 2026-06-20 el examen de ingreso pasó de 'proximo' a 'vencido' -> 2 nuevas alertas (admin + sst)
    const r3 = await verificarVencimientosSST(1, {
      executor: mockExecutor,
      notificador: mockNotificador,
      hoyIso: '2026-06-20'
    });
    assert.equal(r3.notificacionesCreadas, 2);
  });

  test('texto.js normaliza Title Case en español (tildes, ñ, guiones, conectores, acrónimos) y Oracion sin deformar emails ni códigos', () => {
    assert.equal(normalizarTitleCase('  rosa   violeta  '), 'Rosa Violeta');
    assert.equal(normalizarTitleCase('VALTO'), 'Valto');
    assert.equal(normalizarTitleCase('calle x'), 'Calle X');
    assert.equal(normalizarTitleCase('bogota-pomelo'), 'Bogota-Pomelo');
    assert.equal(normalizarTitleCase('JUAN DE LA CRUZ'), 'Juan de la Cruz');
    assert.equal(normalizarTitleCase('de la rosa'), 'De la Rosa');
    assert.equal(normalizarTitleCase('ñandú ÁLVAREZ del río'), 'Ñandú Álvarez del Río');
    assert.equal(normalizarTitleCase('coordinador sst'), 'Coordinador SST');
    assert.equal(normalizarTitleCase('constructora valto s.a.s.'), 'Constructora Valto S.A.S.');
    assert.equal(normalizarTitleCase('afiliación eps y arl ltda'), 'Afiliación EPS y ARL LTDA');
    assert.equal(normalizarTitleCase(null), null);
    assert.equal(normalizarTitleCase(undefined), undefined);
    assert.equal(normalizarTitleCase('   '), '');

    assert.equal(
      normalizarOracion('  trabajador llegó tarde.   entregó incapacidad de la EPS. '),
      'Trabajador llegó tarde. Entregó incapacidad de la EPS.'
    );
    assert.equal(
      normalizarOracion('revisión SST en Torre Norte. todo ok'),
      'Revisión SST en Torre Norte. Todo ok'
    );
    assert.equal(normalizarOracion(null), null);
    assert.equal(normalizarOracion(''), '');

    assert.equal(normalizarEmail('  Admin.SST@Empresa.COM  '), 'admin.sst@empresa.com');
    assert.equal(normalizarCodigo('  obra-001  '), 'OBRA-001');
  });

  test('normalizarTextosExistentes es idempotente y endpoints aplican Title Case, email en minúsculas y código en mayúsculas', async () => {
    // 1. Saneamiento idempotente en migrate.js: solo ejecuta UPDATE cuando el texto cambia
    const updatesEjecutados = [];
    const mockDb = {
      async query(sql, params) {
        const s = String(sql);
        if (s.startsWith('SELECT id,') && s.includes('FROM obras')) {
          return [[
            { id: 1, nombre: 'VALTO', ciudad: 'bogota-pomelo', direccion: 'calle x' },
            { id: 2, nombre: 'Torre Norte', ciudad: 'Bogotá', direccion: 'Calle 100' }
          ]];
        }
        if (s.startsWith('SELECT id,') && s.includes('FROM trabajadores')) {
          return [[
            { id: 5, nombre: 'JUAN', apellido: 'DE LA CRUZ', contacto_emergencia_nombre: 'maria de los angeles' }
          ]];
        }
        if (s.startsWith('UPDATE ')) {
          updatesEjecutados.push({ sql: s, params });
          return [{ affectedRows: 1 }];
        }
        return [[]];
      }
    };
    await normalizarTextosExistentes(mockDb);
    assert.equal(updatesEjecutados.length, 2);
    assert.deepEqual(updatesEjecutados[0].params, ['Valto', 'Bogota-Pomelo', 'Calle X', 1]);
    assert.deepEqual(updatesEjecutados[1].params, ['Juan', 'De la Cruz', 'Maria de los Angeles', 5]);

    // 2. POST /api/obras guarda código en MAYÚSCULAS y nombre/ciudad/dirección en Title Case
    const token = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);
    let capturedObraParams = null;
    db.query = async (sql, params) => {
      if (String(sql).includes('INSERT INTO obras')) {
        capturedObraParams = params;
        return [{ insertId: 42 }];
      }
      return [[]];
    };
    try {
      const obraRes = await fetch(`${baseUrl}/api/obras`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          codigo: 'obra-009',
          nombre: 'torre de la paz',
          ciudad: 'bogota',
          direccion: 'calle 10 sur'
        })
      });
      assert.equal(obraRes.status, 201);
      assert.equal(capturedObraParams[1], 'OBRA-009');
      assert.equal(capturedObraParams[2], 'Torre de la Paz');
      assert.equal(capturedObraParams[3], 'Bogota');
      assert.equal(capturedObraParams[4], 'Calle 10 Sur');
    } finally {
      db.query = origQuery;
    }

    // 3. POST /api/trabajadores guarda nombres en Title Case y email en minúsculas
    const origGetConn = db.getConnection.bind(db);
    let capturedTrabParams = null;
    db.getConnection = async () => ({
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {},
      async query(sql, params) {
        if (String(sql).includes('INSERT INTO trabajadores')) {
          capturedTrabParams = params;
          return [{ insertId: 77 }];
        }
        return [[]];
      }
    });
    try {
      const trabRes = await fetch(`${baseUrl}/api/trabajadores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          nombre: '  rosa   violeta ',
          apellido: 'de la cruz',
          cedula: '1020304099',
          fecha_ingreso: '2025-02-01',
          email: '  ROSA.Violeta@Empresa.COM ',
          contacto_emergencia_nombre: 'JUAN DEL RIO'
        })
      });
      assert.equal(trabRes.status, 201);
      assert.equal(capturedTrabParams[2], 'Rosa Violeta');
      assert.equal(capturedTrabParams[3], 'De la Cruz');
      assert.equal(capturedTrabParams[13], 'rosa.violeta@empresa.com');
      assert.equal(capturedTrabParams[14], 'Juan del Rio');
    } finally {
      db.getConnection = origGetConn;
    }
  });

  test('obrasExcel (plantilla, parseo, exportación, lista vacía) y endpoints /api/obras/plantilla, /exportar, /importar', async () => {
    assert.equal(OBRAS_PLANTILLA_COLUMNAS.length, 9);

    // 1. Plantilla oficial y parseo
    const wbPlantilla = await construirPlantillaObrasWorkbook();
    const bufPlantilla = await wbPlantilla.xlsx.writeBuffer();
    const parsedPlantilla = await parsearYValidarPlantillaObras(bufPlantilla);
    assert.equal(parsedPlantilla.ok, true);
    assert.equal(parsedPlantilla.filas.length, 1);
    assert.equal(parsedPlantilla.filas[0].nombre, 'Torre Norte Residencial');
    assert.equal(parsedPlantilla.filas[0].fecha_inicio, '2025-03-01');

    // 2. Exportación con datos reales y lista vacía
    const obrasMock = [
      {
        codigo: 'OBRA-001',
        nombre: 'Torre de la Paz',
        ciudad: 'Bogotá',
        direccion: 'Calle 100 # 10-20',
        fecha_inicio: new Date('2025-04-01T00:00:00.000Z'),
        fecha_fin: null,
        estado: 'activa',
        responsable_sst_email: 'sst@empresa.com',
        encargado_email: 'enc@empresa.com'
      }
    ];
    const wbExp = await generarExcelObras(obrasMock);
    const bufExp = await wbExp.xlsx.writeBuffer();
    const parsedExp = await parsearYValidarPlantillaObras(bufExp);
    assert.equal(parsedExp.ok, true);
    assert.equal(parsedExp.filas[0].codigo, 'OBRA-001');
    assert.equal(parsedExp.filas[0].fecha_inicio, '2025-04-01');
    assert.equal(parsedExp.filas[0].fecha_fin, '');
    assert.equal(parsedExp.filas[0].responsable_sst_email, 'sst@empresa.com');

    const wbVacio = await generarExcelObras([]);
    const bufVacio = await wbVacio.xlsx.writeBuffer();
    const checkVacio = new ExcelJS.Workbook();
    await checkVacio.xlsx.load(bufVacio);
    const sheetVacio = checkVacio.getWorksheet('Obras');
    assert.ok(sheetVacio);
    assert.equal(sheetVacio.actualRowCount, 1);

    // 3. Endpoints protegidos para administrador
    const encToken = jwt.sign(
      { id: 2, rol: 'encargado', empresa_id: 1, email: 'enc@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const forbRes = await fetch(`${baseUrl}/api/obras/plantilla`, {
      headers: { Authorization: `Bearer ${encToken}` }
    });
    assert.equal(forbRes.status, 403);

    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const dlRes = await fetch(`${baseUrl}/api/obras/plantilla`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(dlRes.status, 200);
    assert.match(dlRes.headers.get('content-disposition') || '', /plantilla_obras\.xlsx/);

    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);
    db.query = async () => [obrasMock];
    try {
      const expRes = await fetch(`${baseUrl}/api/obras/exportar`, {
        headers: { Authorization: `Bearer ${adminToken}`, Origin: 'http://localhost:5173' }
      });
      assert.equal(expRes.status, 200);
      assert.match(
        expRes.headers.get('content-disposition') || '',
        /^attachment; filename="base-datos-obras-\d{4}-\d{2}-\d{2}\.xlsx"$/
      );
      assert.match(expRes.headers.get('access-control-expose-headers') || '', /Content-Disposition/i);
    } finally {
      db.query = origQuery;
    }

    // Importación con estructura inválida debe responder 400
    const badWb = new ExcelJS.Workbook();
    const badSheet = badWb.addWorksheet('Obras');
    badSheet.addRow(['codigo', 'nombre', 'extra_col']);
    badSheet.addRow(['OBRA-999', 'Prueba', 'x']);
    const badBuf = await badWb.xlsx.writeBuffer();
    const fd = new FormData();
    fd.append(
      'archivo',
      new Blob([badBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      'obras_mal.xlsx'
    );
    const impBad = await fetch(`${baseUrl}/api/obras/importar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: fd
    });
    assert.equal(impBad.status, 400);
    const impBadBody = await impBad.json();
    assert.equal(impBadBody.ok, false);
    assert.match(impBadBody.message, /Estructura de plantilla inválida/i);
  });

  test('usuariosExcel (plantilla, parseo, exportación sin password_hash/tokens, lista vacía) y endpoints /api/usuarios/plantilla, /exportar, /importar', async () => {
    assert.equal(USUARIOS_PLANTILLA_COLUMNAS.length, 11);

    // 1. Plantilla oficial y parseo
    const wbPlantilla = await construirPlantillaUsuariosWorkbook();
    const bufPlantilla = await wbPlantilla.xlsx.writeBuffer();
    const parsedPlantilla = await parsearYValidarPlantillaUsuarios(bufPlantilla);
    assert.equal(parsedPlantilla.ok, true);
    assert.equal(parsedPlantilla.filas.length, 1);
    assert.equal(parsedPlantilla.filas[0].email, 'ana.gomez@empresa.com');

    // 2. Exportación con datos reales: jamás incluye password_hash ni reset_token
    const usuariosMock = [
      {
        nombre: 'Ana',
        apellido: 'Gómez',
        tipo_documento: 'CC',
        cedula: '1020304090',
        email: 'ana.gomez@empresa.com',
        rol: 'inspector_sst',
        telefono: '3001234567',
        obra_nombre: 'Torre Norte',
        estado: 'activo',
        puede_registrar_asistencia: 1,
        password_hash: '$2a$10$hashSuperSecreto',
        reset_token: 'tokenSecretoReset999',
        password_temporal: 'NoDebeExportarse123'
      }
    ];
    const wbExp = await generarExcelUsuarios(usuariosMock);
    const bufExp = await wbExp.xlsx.writeBuffer();
    const parsedExp = await parsearYValidarPlantillaUsuarios(bufExp);
    assert.equal(parsedExp.ok, true);
    assert.equal(parsedExp.filas[0].puede_registrar_asistencia, 'SI');
    assert.equal(parsedExp.filas[0].password_temporal, '');

    const checkWb = new ExcelJS.Workbook();
    await checkWb.xlsx.load(bufExp);
    const checkSheet = checkWb.getWorksheet('Usuarios');
    assert.ok(checkSheet);
    let textoCompleto = '';
    checkSheet.eachRow((row) => {
      row.eachCell((cell) => {
        textoCompleto += ` ${cell.value}`;
      });
    });
    assert.equal(textoCompleto.includes('hashSuperSecreto'), false);
    assert.equal(textoCompleto.includes('tokenSecretoReset999'), false);
    assert.equal(textoCompleto.includes('NoDebeExportarse123'), false);

    // Lista vacía -> .xlsx válido con encabezados
    const wbVacio = await generarExcelUsuarios([]);
    const bufVacio = await wbVacio.xlsx.writeBuffer();
    const checkVacio = new ExcelJS.Workbook();
    await checkVacio.xlsx.load(bufVacio);
    const sheetVacio = checkVacio.getWorksheet('Usuarios');
    assert.ok(sheetVacio);
    assert.equal(sheetVacio.actualRowCount, 1);

    // 3. Endpoints protegidos para administrador
    const sstToken = jwt.sign(
      { id: 3, rol: 'inspector_sst', empresa_id: 1, email: 'sst@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const forbRes = await fetch(`${baseUrl}/api/usuarios/exportar`, {
      headers: { Authorization: `Bearer ${sstToken}` }
    });
    assert.equal(forbRes.status, 403);

    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const dlRes = await fetch(`${baseUrl}/api/usuarios/plantilla`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(dlRes.status, 200);
    assert.match(dlRes.headers.get('content-disposition') || '', /plantilla_usuarios\.xlsx/);

    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);
    db.query = async () => [usuariosMock];
    try {
      const expRes = await fetch(`${baseUrl}/api/usuarios/exportar`, {
        headers: { Authorization: `Bearer ${adminToken}`, Origin: 'http://localhost:5173' }
      });
      assert.equal(expRes.status, 200);
      assert.match(
        expRes.headers.get('content-disposition') || '',
        /^attachment; filename="base-datos-usuarios-\d{4}-\d{2}-\d{2}\.xlsx"$/
      );
      assert.match(expRes.headers.get('access-control-expose-headers') || '', /Content-Disposition/i);
    } finally {
      db.query = origQuery;
    }

    // Importación con estructura inválida debe responder 400
    const badWb = new ExcelJS.Workbook();
    const badSheet = badWb.addWorksheet('Usuarios');
    badSheet.addRow(['nombre', 'email']);
    badSheet.addRow(['Ana', 'ana@test.com']);
    const badBuf = await badWb.xlsx.writeBuffer();
    const fd = new FormData();
    fd.append(
      'archivo',
      new Blob([badBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      'usuarios_mal.xlsx'
    );
    const impBad = await fetch(`${baseUrl}/api/usuarios/importar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: fd
    });
    assert.equal(impBad.status, 400);
    const impBadBody = await impBad.json();
    assert.equal(impBadBody.ok, false);
    assert.match(impBadBody.message, /Estructura de plantilla inválida/i);
  });

  test('DELETE /api/obras/:id restringe a administrador, valida 404, desvincula usuarios/dispositivos en transacción y hace rollback ante error', async () => {
    const sstToken = jwt.sign(
      { id: 3, rol: 'inspector_sst', empresa_id: 1, email: 'sst@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const forbRes = await fetch(`${baseUrl}/api/obras/10`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sstToken}` }
    });
    assert.equal(forbRes.status, 403);

    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 5, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const invalidIdRes = await fetch(`${baseUrl}/api/obras/no-numerico`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(invalidIdRes.status, 400);
    const invalidIdBody = await invalidIdRes.json();
    assert.equal(invalidIdBody.ok, false);
    assert.match(invalidIdBody.message, /ID de obra inválido/i);

    const db = require('../src/config/db');
    const origGetConn = db.getConnection.bind(db);

    // 1. Caso 404: obra no existe o pertenece a otra empresa
    let rolledBack404 = false;
    let released404 = false;
    db.getConnection = async () => ({
      async beginTransaction() {},
      async commit() {},
      async rollback() { rolledBack404 = true; },
      release() { released404 = true; },
      async query() { return [[]]; }
    });
    try {
      const notFoundRes = await fetch(`${baseUrl}/api/obras/999`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(notFoundRes.status, 404);
      const body404 = await notFoundRes.json();
      assert.equal(body404.ok, false);
      assert.equal(rolledBack404, true);
      assert.equal(released404, true);
    } finally {
      db.getConnection = origGetConn;
    }

    // 2. Caso exitoso: transacción desvincula usuarios y dispositivos, limpia tablas hijas y borra obra (sin borrar usuarios ni trabajadores)
    const sqlLog = [];
    let committed = false;
    let releasedOk = false;
    db.getConnection = async () => ({
      async beginTransaction() { sqlLog.push('BEGIN'); },
      async commit() { committed = true; sqlLog.push('COMMIT'); },
      async rollback() { sqlLog.push('ROLLBACK'); },
      release() { releasedOk = true; },
      async query(sql, params) {
        const s = String(sql).replace(/\s+/g, ' ').trim();
        sqlLog.push({ sql: s, params });
        if (s.startsWith('SELECT id, codigo, nombre FROM obras')) {
          return [[{ id: 10, codigo: 'OBRA-010', nombre: 'Torre Central' }]];
        }
        return [{ affectedRows: 1 }];
      }
    });
    try {
      const okRes = await fetch(`${baseUrl}/api/obras/10`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.equal(okBody.ok, true);
      assert.equal(okBody.data.codigo, 'OBRA-010');
      assert.equal(committed, true);
      assert.equal(releasedOk, true);

      const statements = sqlLog.filter((x) => typeof x === 'object').map((x) => x.sql);
      const idxUsuarios = statements.findIndex((s) => s.includes('UPDATE usuarios SET obra_id = NULL'));
      const idxDispositivos = statements.findIndex((s) => s.includes('UPDATE dispositivos SET obra_id = NULL'));
      const idxRegistros = statements.findIndex((s) => s.includes('DELETE FROM registros_asistencia'));
      const idxJornadas = statements.findIndex((s) => s.includes('DELETE FROM jornadas_asistencia'));
      const idxDeleteObra = statements.findIndex((s) => s.includes('DELETE FROM obras WHERE'));

      assert.ok(idxUsuarios >= 0);
      assert.ok(idxDispositivos >= 0);
      assert.ok(idxRegistros >= 0 && idxJornadas > idxRegistros);
      assert.ok(idxDeleteObra > idxUsuarios && idxDeleteObra > idxDispositivos && idxDeleteObra > idxJornadas);
      assert.equal(statements.some((s) => /DELETE FROM usuarios/i.test(s)), false);
      assert.equal(statements.some((s) => /DELETE FROM trabajadores/i.test(s)), false);
    } finally {
      db.getConnection = origGetConn;
    }

    // 3. Caso error SQL: debe hacer rollback y liberar conexión
    let rolledBackErr = false;
    let releasedErr = false;
    db.getConnection = async () => ({
      async beginTransaction() {},
      async commit() {},
      async rollback() { rolledBackErr = true; },
      release() { releasedErr = true; },
      async query(sql) {
        const s = String(sql);
        if (s.includes('SELECT id, codigo, nombre')) {
          return [[{ id: 10, codigo: 'OBRA-010', nombre: 'Torre Central' }]];
        }
        if (s.includes('DELETE FROM obras')) {
          throw new Error('Fallo simulado de BD');
        }
        return [{ affectedRows: 1 }];
      }
    });
    try {
      const errRes = await fetch(`${baseUrl}/api/obras/10`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(errRes.status, 500);
      const errBody = await errRes.json();
      assert.equal(errBody.ok, false);
      assert.match(errBody.message, /Fallo simulado de BD/);
      assert.equal(rolledBackErr, true);
      assert.equal(releasedErr, true);
    } finally {
      db.getConnection = origGetConn;
    }
  });

  test('DELETE /api/trabajadores/:id restringe a administrador, valida ID/404, impide autoeliminación, limpia tablas hijas y hace rollback ante error', async () => {
    const encToken = jwt.sign(
      { id: 2, rol: 'encargado', empresa_id: 1, email: 'enc@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const forbRes = await fetch(`${baseUrl}/api/trabajadores/15`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${encToken}` }
    });
    assert.equal(forbRes.status, 403);

    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 5, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const badIdRes = await fetch(`${baseUrl}/api/trabajadores/abc`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(badIdRes.status, 400);

    const db = require('../src/config/db');
    const origGetConn = db.getConnection.bind(db);

    // 1. Impide eliminar propio registro del admin autenticado
    let rolledBackSelf = false;
    db.getConnection = async () => ({
      async beginTransaction() {},
      async commit() {},
      async rollback() { rolledBackSelf = true; },
      release() {},
      async query() {
        return [[{ id: 9, nombre: 'Ney', apellido: 'Admin', cedula: '1000', usuario_id: 1 }]];
      }
    });
    try {
      const selfRes = await fetch(`${baseUrl}/api/trabajadores/9`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(selfRes.status, 400);
      const selfBody = await selfRes.json();
      assert.equal(selfBody.ok, false);
      assert.match(selfBody.message, /propio registro/i);
      assert.equal(rolledBackSelf, true);
    } finally {
      db.getConnection = origGetConn;
    }

    // 2. Eliminación exitosa transaccional limpiando tablas hijas
    const sqlLog = [];
    let committed = false;
    db.getConnection = async () => ({
      async beginTransaction() {},
      async commit() { committed = true; },
      async rollback() {},
      release() {},
      async query(sql) {
        const s = String(sql).replace(/\s+/g, ' ').trim();
        sqlLog.push(s);
        if (s.startsWith('SELECT id, nombre, apellido')) {
          return [[{ id: 15, nombre: 'Claudia', apellido: 'Alvarado', cedula: '1057185054', usuario_id: null }]];
        }
        return [{ affectedRows: 1 }];
      }
    });
    try {
      const okRes = await fetch(`${baseUrl}/api/trabajadores/15`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.equal(okBody.ok, true);
      assert.equal(okBody.data.cedula, '1057185054');
      assert.equal(committed, true);
      assert.ok(sqlLog.some((s) => s.includes('DELETE FROM registros_asistencia')));
      assert.ok(sqlLog.some((s) => s.includes('DELETE FROM documentos_trabajador')));
      assert.ok(sqlLog.some((s) => s.includes('DELETE FROM asignaciones')));
      assert.ok(sqlLog.some((s) => s.includes('DELETE FROM trabajadores WHERE')));
    } finally {
      db.getConnection = origGetConn;
    }

    // 3. Rollback ante error SQL
    let rolledBackErr = false;
    let releasedErr = false;
    db.getConnection = async () => ({
      async beginTransaction() {},
      async commit() {},
      async rollback() { rolledBackErr = true; },
      release() { releasedErr = true; },
      async query(sql) {
        if (String(sql).includes('SELECT id, nombre')) {
          return [[{ id: 15, nombre: 'Claudia', apellido: 'Alvarado', cedula: '1057185054', usuario_id: null }]];
        }
        if (String(sql).includes('DELETE FROM trabajadores')) {
          throw new Error('Error simulado al eliminar trabajador');
        }
        return [{ affectedRows: 1 }];
      }
    });
    try {
      const errRes = await fetch(`${baseUrl}/api/trabajadores/15`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(errRes.status, 500);
      assert.equal(rolledBackErr, true);
      assert.equal(releasedErr, true);
    } finally {
      db.getConnection = origGetConn;
    }
  });

  test('Trabajadores retirados (fecha_retiro <= hoy): crear/importar persisten inactivo + asignación retirada, migrate.js sanea y asistencia rechaza con 400', async () => {
    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const db = require('../src/config/db');
    const origGetConn = db.getConnection.bind(db);
    const origQuery = db.query.bind(db);

    // 1. POST /api/trabajadores con fecha_retiro <= hoy -> estado='inactivo' y asignaciones.estado='retirado'
    const crearQueries = [];
    db.getConnection = async () => ({
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {},
      async query(sql, params) {
        const s = String(sql).replace(/\s+/g, ' ').trim();
        crearQueries.push({ sql: s, params });
        if (s.startsWith('INSERT INTO trabajadores')) return [{ insertId: 88 }];
        return [[]];
      }
    });
    try {
      const crearRes = await fetch(`${baseUrl}/api/trabajadores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          nombre: 'Carlos',
          apellido: 'Retirado',
          cedula: '1099887766',
          fecha_ingreso: '2024-01-10',
          fecha_retiro: '2025-05-01',
          obra_id: 3
        })
      });
      assert.equal(crearRes.status, 201);
      const crearBody = await crearRes.json();
      assert.equal(crearBody.ok, true);
      assert.equal(crearBody.data.estado, 'inactivo');
      assert.equal(crearBody.data.estado_laboral, 'retirado');
      assert.equal(crearBody.data.es_retirado, true);

      const insTrab = crearQueries.find((q) => q.sql.startsWith('INSERT INTO trabajadores'));
      assert.ok(insTrab);
      assert.equal(insTrab.params[insTrab.params.length - 1], 'inactivo');

      const insAsig = crearQueries.find((q) => q.sql.startsWith('INSERT INTO asignaciones'));
      assert.ok(insAsig);
      assert.match(insAsig.sql, /'retirado'/);
      assert.equal(insAsig.sql.includes("'activo'"), false);
    } finally {
      db.getConnection = origGetConn;
    }

    // 2. POST /api/trabajadores/importar con fecha_retiro <= hoy -> estado='inactivo' y asignaciones.estado='retirado'
    const impWb = new ExcelJS.Workbook();
    const impSheet = impWb.addWorksheet('Trabajadores');
    impSheet.addRow(PLANTILLA_COLUMNAS);
    impSheet.addRow([
      'Elena', 'Salazar', 'CC', '1055667788', '1990-02-10', '2024-02-01', '2025-03-15',
      '', '', 'F', '3001112233', '', '', '', 'trabajador', '', 'Obra Norte'
    ]);
    const impBuf = await impWb.xlsx.writeBuffer();
    const impQueries = [];
    db.getConnection = async () => ({
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {},
      async query(sql, params) {
        const s = String(sql).replace(/\s+/g, ' ').trim();
        impQueries.push({ sql: s, params });
        if (s.includes('FROM subcargos')) return [[]];
        if (s.includes('FROM obras')) return [[{ id: 7, codigo: 'OBRA-007', nombre: 'Obra Norte' }]];
        if (s.includes('FROM trabajadores')) return [[]];
        if (s.includes('FROM usuarios')) return [[]];
        if (s.startsWith('INSERT INTO trabajadores')) return [{ insertId: 91 }];
        return [{ affectedRows: 1 }];
      }
    });
    try {
      const fd = new FormData();
      fd.append(
        'archivo',
        new Blob([impBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        'retirados.xlsx'
      );
      const impRes = await fetch(`${baseUrl}/api/trabajadores/importar`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: fd
      });
      assert.equal(impRes.status, 200);
      const impBody = await impRes.json();
      assert.equal(impBody.ok, true);
      assert.equal(impBody.data.importados, 1);

      const insTrabImp = impQueries.find((q) => q.sql.startsWith('INSERT INTO trabajadores'));
      assert.ok(insTrabImp);
      assert.equal(insTrabImp.params[insTrabImp.params.length - 1], 'inactivo');

      const insAsigImp = impQueries.find((q) => q.sql.startsWith('INSERT INTO asignaciones'));
      assert.ok(insAsigImp);
      assert.match(insAsigImp.sql, /'retirado'/);
    } finally {
      db.getConnection = origGetConn;
    }

    // 3. Saneamiento idempotente en migrate.js corrige trabajadores y asignaciones retiradas
    const migSqls = [];
    await sincronizarTrabajadoresRetirados({
      async query(sql) {
        migSqls.push(String(sql).replace(/\s+/g, ' ').trim());
        return [{ affectedRows: 1 }];
      }
    });
    assert.ok(migSqls.some((s) => s.includes("UPDATE trabajadores SET estado = 'inactivo'") && s.includes('fecha_retiro <= CURDATE()')));
    assert.ok(migSqls.some((s) => s.includes("UPDATE asignaciones a") && s.includes("a.estado = 'retirado'")));

    // 4. POST /api/asistencia/registrar rechaza con 400 a trabajador con fecha_retiro <= hoy
    db.query = async () => [[{ id: 88, estado: 'inactivo', fecha_retiro: '2025-05-01' }]];
    try {
      const asisRes = await fetch(`${baseUrl}/api/asistencia/registrar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ cedula: '1099887766', tipo: 'ingreso', obra_id: 3 })
      });
      assert.equal(asisRes.status, 400);
      const asisBody = await asisRes.json();
      assert.equal(asisBody.ok, false);
      assert.equal(
        asisBody.message,
        'El trabajador se encuentra retirado desde 2025-05-01 y no puede registrar asistencia.'
      );
    } finally {
      db.query = origQuery;
    }
  });

  test('mailer.js maneja modo sin configuración sin lanzar error, Resend HTTPS y fallo SMTP controlado', async () => {
    // 1. Sin configuración: devuelve enviado=false sin lanzar excepción
    const resNone = await sendMail(
      { to: 'sst@empresa.com', subject: 'Prueba', html: '<p>Hola</p>' },
      { env: {} }
    );
    assert.equal(resNone.enviado, false);
    assert.equal(resNone.proveedor, 'ninguno');
    assert.match(resNone.error, /no configurado/i);

    // 2. Prioridad 1: Resend HTTPS arma el payload correcto y no falla
    let capturedUrl = '';
    let capturedOpts = null;
    const resResend = await sendMail(
      { to: 'sst@empresa.com', subject: 'Bienvenida', html: '<p>Clave <b>abc12345</b></p>' },
      {
        env: { RESEND_API_KEY: 're_test_key_123', EMAIL_FROM: 'CheckInOut <no-reply@empresa.com>' },
        fetchImpl: async (url, opts) => {
          capturedUrl = url;
          capturedOpts = opts;
          return { ok: true, status: 200, async json() { return { id: 'email_123' }; } };
        }
      }
    );
    assert.equal(resResend.enviado, true);
    assert.equal(resResend.proveedor, 'resend');
    assert.equal(resResend.error, null);
    assert.equal(capturedUrl, 'https://api.resend.com/emails');
    assert.equal(capturedOpts.headers.Authorization, 'Bearer re_test_key_123');
    const resendBody = JSON.parse(capturedOpts.body);
    assert.equal(resendBody.from, 'CheckInOut <no-reply@empresa.com>');
    assert.deepEqual(resendBody.to, ['sst@empresa.com']);
    assert.ok(resendBody.text.includes('Clave abc12345'));

    // 3. Modo SMTP: timeouts cortos y manejo controlado de error
    let capturedSmtpCfg = null;
    const resSmtpErr = await sendMail(
      { to: 'enc@empresa.com', subject: 'Bienvenida', html: '<p>Hola</p>' },
      {
        env: {
          SMTP_HOST: 'smtp.gmail.com',
          SMTP_PORT: '587',
          SMTP_USER: 'demo@gmail.com',
          SMTP_PASS: 'app-password-demo',
          EMAIL_FROM: 'demo@gmail.com'
        },
        createTransport: (cfg) => {
          capturedSmtpCfg = cfg;
          return {
            async sendMail() {
              throw new Error('Connection timeout');
            }
          };
        }
      }
    );
    assert.equal(resSmtpErr.enviado, false);
    assert.equal(resSmtpErr.proveedor, 'smtp');
    assert.match(resSmtpErr.error, /Connection timeout/);
    assert.equal(capturedSmtpCfg.connectionTimeout, 8000);
    assert.equal(capturedSmtpCfg.greetingTimeout, 8000);
    assert.equal(capturedSmtpCfg.socketTimeout, 10000);
  });

  test('POST /api/usuarios y POST /api/usuarios/:id/reenviar-credenciales restringen a admin y devuelven email_enviado, email_error y password_temporal sin password_hash', async () => {
    const sstToken = jwt.sign(
      { id: 3, rol: 'inspector_sst', empresa_id: 1, email: 'sst@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const forbCreate = await fetch(`${baseUrl}/api/usuarios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sstToken}` },
      body: JSON.stringify({ nombre: 'Ana', apellido: 'Lopez', email: 'ana@test.com', rol: 'encargado' })
    });
    assert.equal(forbCreate.status, 403);

    const forbResend = await fetch(`${baseUrl}/api/usuarios/20/reenviar-credenciales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sstToken}` }
    });
    assert.equal(forbResend.status, 403);

    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@test.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    // Impide reenviar sobre la propia cuenta del admin
    const selfResend = await fetch(`${baseUrl}/api/usuarios/1/reenviar-credenciales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(selfResend.status, 400);

    // Backup de env de correo para que en el smoke test no salga tráfico externo
    const savedEnv = {
      GOOGLE_MAIL_WEBHOOK_URL: process.env.GOOGLE_MAIL_WEBHOOK_URL,
      GOOGLE_MAIL_WEBHOOK_TOKEN: process.env.GOOGLE_MAIL_WEBHOOK_TOKEN,
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      BREVO_API_KEY: process.env.BREVO_API_KEY,
      SMTP_HOST: process.env.SMTP_HOST,
      SMTP_USER: process.env.SMTP_USER,
      SMTP_PASS: process.env.SMTP_PASS,
      EMAIL_USER: process.env.EMAIL_USER,
      EMAIL_PASS: process.env.EMAIL_PASS,
      MAIL_USER: process.env.MAIL_USER,
      MAIL_PASS: process.env.MAIL_PASS
    };
    for (const k of Object.keys(savedEnv)) delete process.env[k];

    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);
    db.query = async (sql) => {
      const s = String(sql);
      if (s.includes('SELECT id FROM usuarios WHERE email')) return [[]];
      if (s.includes('INSERT INTO usuarios')) return [{ insertId: 44 }];
      if (s.includes('SELECT id FROM trabajadores')) return [[]];
      if (s.includes('INSERT INTO trabajadores')) return [{ insertId: 55 }];
      if (s.includes('SELECT nombre FROM empresas')) return [[{ nombre: 'Constructora Valto' }]];
      if (s.includes('SELECT id, nombre, apellido, email, rol, estado')) {
        return [[{
          id: 44,
          nombre: 'Ana',
          apellido: 'Lopez',
          email: 'ana@test.com',
          rol: 'inspector_sst',
          estado: 'activo'
        }]];
      }
      return [{ affectedRows: 1 }];
    };

    try {
      const createRes = await fetch(`${baseUrl}/api/usuarios`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          nombre: 'ana',
          apellido: 'lopez',
          email: 'ANA@Test.com',
          rol: 'inspector_sst'
        })
      });
      assert.equal(createRes.status, 201);
      const createBody = await createRes.json();
      assert.equal(createBody.ok, true);
      assert.equal(createBody.data.email, 'ana@test.com');
      assert.equal(createBody.data.email_enviado, false);
      assert.match(createBody.data.email_error, /no configurado/i);
      assert.equal(typeof createBody.data.password_temporal, 'string');
      assert.ok(createBody.data.password_temporal.length >= 8);
      assert.equal('password_hash' in createBody.data, false);

      const resendRes = await fetch(`${baseUrl}/api/usuarios/44/reenviar-credenciales`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(resendRes.status, 200);
      const resendBody = await resendRes.json();
      assert.equal(resendBody.ok, true);
      assert.equal(resendBody.data.email, 'ana@test.com');
      assert.equal(resendBody.data.email_enviado, false);
      assert.equal(typeof resendBody.data.password_temporal, 'string');
      assert.ok(resendBody.data.password_temporal.length >= 8);
      assert.equal('password_hash' in resendBody.data, false);
    } finally {
      db.query = origQuery;
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v !== undefined) process.env[k] = v;
      }
    }
  });

  test('mailer.js soporta Google Apps Script HTTPS como prioridad 1 (éxito, error controlado y HTML sin filtrar token)', async () => {
    const webhookUrl = 'https://script.google.com/macros/s/AKfycbx-demo-deploy-id/exec';
    const secretToken = 'gs_super_secret_token_987654';

    // 1. Envío exitoso: verifica prioridad sobre Resend, redirect:'follow' y payload completo
    let capturedUrl = '';
    let capturedOpts = null;
    const resOk = await sendMail(
      {
        to: 'paula.acosta1@estudiantesunibague.edu.co',
        subject: 'Tus credenciales de acceso',
        html: '<p>Bienvenido, tu clave es <b>Temp1234</b></p>'
      },
      {
        env: {
          GOOGLE_MAIL_WEBHOOK_URL: webhookUrl,
          GOOGLE_MAIL_WEBHOOK_TOKEN: secretToken,
          EMAIL_FROM_NAME: 'SCheckInOut',
          RESEND_API_KEY: 're_should_not_be_used'
        },
        fetchImpl: async (url, opts) => {
          capturedUrl = url;
          capturedOpts = opts;
          return {
            ok: true,
            status: 200,
            async text() {
              return JSON.stringify({ ok: true, id: 'gs_msg_001' });
            }
          };
        }
      }
    );
    assert.equal(resOk.enviado, true);
    assert.equal(resOk.proveedor, 'google_script');
    assert.equal(resOk.error, null);
    assert.equal(capturedUrl, webhookUrl);
    assert.equal(capturedOpts.method, 'POST');
    assert.equal(capturedOpts.redirect, 'follow');
    assert.equal(capturedOpts.headers['Content-Type'], 'application/json');
    const payload = JSON.parse(capturedOpts.body);
    assert.equal(payload.token, secretToken);
    assert.equal(payload.to, 'paula.acosta1@estudiantesunibague.edu.co');
    assert.equal(payload.subject, 'Tus credenciales de acceso');
    assert.equal(payload.html, '<p>Bienvenido, tu clave es <b>Temp1234</b></p>');
    assert.ok(payload.text.includes('Temp1234'));
    assert.equal(payload.fromName, 'SCheckInOut');

    // 2. Respuesta JSON con error controlado ({ ok: false, error: 'Token inválido' })
    const resCtrlErr = await sendMail(
      { to: 'sst@empresa.com', subject: 'Prueba', html: '<p>Hola</p>' },
      {
        env: {
          GOOGLE_MAIL_WEBHOOK_URL: webhookUrl,
          GOOGLE_MAIL_WEBHOOK_TOKEN: secretToken
        },
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({ ok: false, error: 'Token inválido' });
          }
        })
      }
    );
    assert.equal(resCtrlErr.enviado, false);
    assert.equal(resCtrlErr.proveedor, 'google_script');
    assert.equal(resCtrlErr.error, 'Token inválido');

    // 3. Respuesta HTML inesperada (ej. acceso no público): no lanza error ni filtra token/URL
    const resHtml = await sendMail(
      { to: 'sst@empresa.com', subject: 'Prueba', html: '<p>Hola</p>' },
      {
        env: {
          GOOGLE_MAIL_WEBHOOK_URL: webhookUrl,
          GOOGLE_MAIL_WEBHOOK_TOKEN: secretToken
        },
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          async text() {
            return `<!DOCTYPE html><html><body>Iniciar sesión ${secretToken}</body></html>`;
          }
        })
      }
    );
    assert.equal(resHtml.enviado, false);
    assert.equal(resHtml.proveedor, 'google_script');
    assert.match(resHtml.error, /no devolvió JSON/i);
    assert.equal(resHtml.error.includes(secretToken), false);
    assert.equal(resHtml.error.includes(webhookUrl), false);
  });

  test('Obras asignadas unificadas (usuarios.obra_id OR responsable_sst_id/encargado_id): inspector_sst y encargado acceden a obras y asistencia, y sin obra devuelve vacío', async () => {
    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);

    const sstToken = jwt.sign(
      { id: 15, rol: 'inspector_sst', empresa_id: 1, email: 'mega@valto.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const encToken = jwt.sign(
      { id: 25, rol: 'encargado', empresa_id: 1, email: 'enc@valto.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const sinObraToken = jwt.sign(
      { id: 35, rol: 'inspector_sst', empresa_id: 1, email: 'sinobra@valto.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const queriesEjecutadas = [];
    db.query = async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      queriesEjecutadas.push({ sql: s, params });

      // Query principal unificada de obtenerObrasAsignadasUsuario
      if (s.includes('LEFT JOIN usuarios u_self') && s.includes('o.id = u_self.obra_id')) {
        const uid = Number(params[0]);
        if (uid === 15) {
          // Inspector SST asignado vía usuarios.obra_id = 10 aunque responsable_sst_id apunte a otro inspector (99)
          return [[{
            id: 10,
            empresa_id: 1,
            codigo: 'OBRA-010',
            nombre: 'Valto Ibague',
            estado: 'activa',
            responsable_sst_id: 99,
            encargado_id: null,
            personal: 12
          }]];
        }
        if (uid === 25) {
          // Encargado asignado vía usuarios.obra_id = 20 con obras.encargado_id = NULL
          return [[{
            id: 20,
            empresa_id: 1,
            codigo: 'OBRA-020',
            nombre: 'Torre Norte',
            estado: 'activa',
            responsable_sst_id: null,
            encargado_id: null,
            personal: 8
          }]];
        }
        // Usuario 35 sin obra en fuentes directas
        return [[]];
      }

      // Query de respaldo en asignaciones
      if (s.includes('FROM asignaciones a_u') && s.includes('t_u.usuario_id = ?')) {
        return [[]];
      }

      // GET /api/obras/:id
      if (s.includes('FROM obras o') && s.includes('WHERE o.id = ? AND o.empresa_id = ?')) {
        const oid = Number(params[0]);
        if (oid === 10) return [[{ id: 10, nombre: 'Valto Ibague', responsable_sst_id: 99 }]];
        if (oid === 20) return [[{ id: 20, nombre: 'Torre Norte', encargado_id: null }]];
        return [[]];
      }

      // Jornadas asistencia
      if (s.includes('SELECT id FROM jornadas_asistencia WHERE obra_id=?')) return [[]];
      if (s.includes('INSERT INTO jornadas_asistencia')) return [{ insertId: 77 }];
      if (s.includes('SELECT nombre, empresa_id FROM obras WHERE id = ?')) return [[]];
      if (s.includes('FROM jornadas_asistencia j')) {
        return [[{ id: 77, obra_id: Number(params[1] || 10), estado: 'abierta', obra: 'Valto Ibague' }]];
      }

      return [[]];
    };

    try {
      // 1. Inspector SST con usuarios.obra_id = 10 y responsable_sst_id = 99 (otro inspector)
      const sstObrasRes = await fetch(`${baseUrl}/api/obras`, {
        headers: { Authorization: `Bearer ${sstToken}` }
      });
      assert.equal(sstObrasRes.status, 200);
      const sstObrasBody = await sstObrasRes.json();
      assert.equal(sstObrasBody.ok, true);
      assert.equal(sstObrasBody.data.length, 1);
      assert.equal(sstObrasBody.data[0].id, 10);
      assert.equal(sstObrasBody.data[0].nombre, 'Valto Ibague');
      assert.ok(
        queriesEjecutadas.some(
          (q) => q.sql.includes('o.id = u_self.obra_id OR o.responsable_sst_id = ?')
        )
      );

      const sstMiObraRes = await fetch(`${baseUrl}/api/obras/mi-obra`, {
        headers: { Authorization: `Bearer ${sstToken}` }
      });
      assert.equal(sstMiObraRes.status, 200);
      const sstMiObraBody = await sstMiObraRes.json();
      assert.equal(sstMiObraBody.data.obra.id, 10);
      assert.equal(sstMiObraBody.data.obras.length, 1);

      const sstGetObraRes = await fetch(`${baseUrl}/api/obras/10`, {
        headers: { Authorization: `Bearer ${sstToken}` }
      });
      assert.equal(sstGetObraRes.status, 200);

      const sstJornRes = await fetch(`${baseUrl}/api/asistencia/jornadas?obra_id=10`, {
        headers: { Authorization: `Bearer ${sstToken}` }
      });
      assert.equal(sstJornRes.status, 200);

      const sstAbrirRes = await fetch(`${baseUrl}/api/asistencia/jornada/abrir`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sstToken}` },
        body: JSON.stringify({ obra_id: 10 })
      });
      assert.equal(sstAbrirRes.status, 201);

      const sstAjenaRes = await fetch(`${baseUrl}/api/asistencia/jornadas?obra_id=999`, {
        headers: { Authorization: `Bearer ${sstToken}` }
      });
      assert.equal(sstAjenaRes.status, 403);

      // 2. Encargado con usuarios.obra_id = 20 y obras.encargado_id = NULL
      const encObrasRes = await fetch(`${baseUrl}/api/obras`, {
        headers: { Authorization: `Bearer ${encToken}` }
      });
      assert.equal(encObrasRes.status, 200);
      const encObrasBody = await encObrasRes.json();
      assert.equal(encObrasBody.ok, true);
      assert.equal(encObrasBody.data.length, 1);
      assert.equal(encObrasBody.data[0].id, 20);
      assert.ok(
        queriesEjecutadas.some(
          (q) => q.sql.includes('o.id = u_self.obra_id OR o.encargado_id = ?')
        )
      );

      const encJornRes = await fetch(`${baseUrl}/api/asistencia/jornadas?obra_id=20`, {
        headers: { Authorization: `Bearer ${encToken}` }
      });
      assert.equal(encJornRes.status, 200);

      const encGetObraRes = await fetch(`${baseUrl}/api/obras/20`, {
        headers: { Authorization: `Bearer ${encToken}` }
      });
      assert.equal(encGetObraRes.status, 200);

      // 3. Usuario sin obra en ninguna fuente recibe lista vacía limpiamente y 403 en obra ajena
      const sinObrasRes = await fetch(`${baseUrl}/api/obras`, {
        headers: { Authorization: `Bearer ${sinObraToken}` }
      });
      assert.equal(sinObrasRes.status, 200);
      const sinObrasBody = await sinObrasRes.json();
      assert.equal(sinObrasBody.ok, true);
      assert.deepEqual(sinObrasBody.data, []);
      assert.ok(queriesEjecutadas.some((q) => q.sql.includes('FROM asignaciones a_u')));

      const sinMiObraRes = await fetch(`${baseUrl}/api/obras/mi-obra`, {
        headers: { Authorization: `Bearer ${sinObraToken}` }
      });
      assert.equal(sinMiObraRes.status, 200);
      const sinMiObraBody = await sinMiObraRes.json();
      assert.equal(sinMiObraBody.data.obra, null);
      assert.deepEqual(sinMiObraBody.data.obras, []);

      const sinJornRes = await fetch(`${baseUrl}/api/asistencia/jornadas`, {
        headers: { Authorization: `Bearer ${sinObraToken}` }
      });
      assert.equal(sinJornRes.status, 200);
      const sinJornBody = await sinJornRes.json();
      assert.deepEqual(sinJornBody.data, []);

      const sinAbrirRes = await fetch(`${baseUrl}/api/asistencia/jornada/abrir`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sinObraToken}` },
        body: JSON.stringify({ obra_id: 10 })
      });
      assert.equal(sinAbrirRes.status, 403);
    } finally {
      db.query = origQuery;
    }
  });

  test('GET /api/reportes/vigencias-sst y /exportar validan autorización por rol/obra, clasificación SST, filtros, resumen y generación .xlsx', async () => {
    const ExcelJS = require('exceljs');
    const db = require('../src/config/db');
    const { fechaHoyColombiaIso, sumarMesesIso } = require('../src/services/vencimientosSst.service');
    const origQuery = db.query.bind(db);

    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@valto.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const sstToken = jwt.sign(
      { id: 15, rol: 'inspector_sst', empresa_id: 1, email: 'sst@valto.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const encToken = jwt.sign(
      { id: 25, rol: 'encargado', empresa_id: 1, email: 'enc@valto.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    // Fechas relativas a hoy para vigencia de 12 meses y aviso de 30 días
    const hoyIso = fechaHoyColombiaIso();
    const sumarDias = (iso, delta) => {
      const [y, m, d] = iso.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d + delta));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    };
    const fechaVencida = sumarDias(sumarMesesIso(hoyIso, -12), -20); // venció hace ~20 días
    const fechaProxima = sumarDias(sumarMesesIso(hoyIso, -12), 10);  // vence en ~10 días
    const fechaVigente = sumarMesesIso(hoyIso, -2);                   // vence en ~10 meses

    const workersMock = [
      {
        id: 101,
        nombre: 'Ana',
        apellido: 'Vigente',
        cedula: '1001',
        fecha_examen_ingreso: fechaVigente,
        fecha_curso_alturas: fechaVigente,
        obra_id: 10,
        obra_nombre: 'Valto Ibague'
      },
      {
        id: 102,
        nombre: 'Beto',
        apellido: 'Sinfecha',
        cedula: '1002',
        fecha_examen_ingreso: null,
        fecha_curso_alturas: null,
        obra_id: 10,
        obra_nombre: 'Valto Ibague'
      },
      {
        id: 103,
        nombre: 'Carlos',
        apellido: 'Proximo',
        cedula: '1003',
        fecha_examen_ingreso: fechaProxima,
        fecha_curso_alturas: fechaVigente,
        obra_id: 10,
        obra_nombre: 'Valto Ibague'
      },
      {
        id: 104,
        nombre: 'Diana',
        apellido: 'Vencida',
        cedula: '1004',
        fecha_examen_ingreso: fechaVigente,
        fecha_curso_alturas: fechaVencida,
        obra_id: 10,
        obra_nombre: 'Valto Ibague'
      }
    ];

    const sqlLog = [];
    db.query = async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      sqlLog.push({ sql: s, params });

      if (s.includes('LEFT JOIN usuarios u_self') && s.includes('o.id = u_self.obra_id')) {
        if (Number(params[0]) === 15) {
          return [[{ id: 10, empresa_id: 1, nombre: 'Valto Ibague', estado: 'activa' }]];
        }
        return [[]];
      }
      if (s.includes('FROM asignaciones a_u') && s.includes('t_u.usuario_id = ?')) {
        return [[]];
      }
      if (s.includes('vigencia_examen_ingreso_meses') && s.includes('FROM empresas')) {
        return [[{
          vigencia_examen_ingreso_meses: 12,
          vigencia_curso_alturas_meses: 12,
          dias_aviso_vencimiento_sst: 30
        }]];
      }
      if (s.includes('FROM trabajadores t') && s.includes('fecha_examen_ingreso')) {
        return [workersMock];
      }
      return [[]];
    };

    try {
      // 1. Encargado recibe 403 en ambos endpoints
      const encRepRes = await fetch(`${baseUrl}/api/reportes/vigencias-sst`, {
        headers: { Authorization: `Bearer ${encToken}` }
      });
      assert.equal(encRepRes.status, 403);

      const encExpRes = await fetch(`${baseUrl}/api/reportes/vigencias-sst/exportar`, {
        headers: { Authorization: `Bearer ${encToken}` }
      });
      assert.equal(encExpRes.status, 403);

      // 2. Inspector SST recibe 403 si consulta obra ajena y 200 en su obra asignada
      const sstAjenaRes = await fetch(`${baseUrl}/api/reportes/vigencias-sst?obra_id=999`, {
        headers: { Authorization: `Bearer ${sstToken}` }
      });
      assert.equal(sstAjenaRes.status, 403);

      const sstOkRes = await fetch(`${baseUrl}/api/reportes/vigencias-sst?obra_id=10`, {
        headers: { Authorization: `Bearer ${sstToken}` }
      });
      assert.equal(sstOkRes.status, 200);

      // 3. Administrador obtiene clasificación exacta, exclusión de retirados en SQL, resumen y orden de prioridad
      const adminRes = await fetch(`${baseUrl}/api/reportes/vigencias-sst`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(adminRes.status, 200);
      const adminBody = await adminRes.json();
      assert.equal(adminBody.ok, true);
      assert.deepEqual(adminBody.data.configuracion, {
        vigencia_examen_ingreso_meses: 12,
        vigencia_curso_alturas_meses: 12,
        dias_aviso_vencimiento_sst: 30
      });
      assert.equal(adminBody.data.resumen.total_activos, 4);
      assert.equal(adminBody.data.resumen.con_vencidos, 1);
      assert.equal(adminBody.data.resumen.con_proximos, 1);
      assert.equal(adminBody.data.resumen.al_dia, 1);
      assert.equal(adminBody.data.resumen.sin_fecha, 1);
      assert.deepEqual(adminBody.data.resumen.examen, {
        vencidos: 0,
        proximos: 1,
        vigentes: 2,
        sin_fecha: 1
      });
      assert.deepEqual(adminBody.data.resumen.alturas, {
        vencidos: 1,
        proximos: 0,
        vigentes: 2,
        sin_fecha: 1
      });
      // Orden por prioridad SST: vencido -> proximo -> sin_fecha -> vigente
      assert.deepEqual(
        adminBody.data.trabajadores.map((t) => t.estado_general),
        ['vencido', 'proximo', 'sin_fecha', 'vigente']
      );
      assert.ok(
        sqlLog.some(
          (q) =>
            q.sql.includes("t.estado = 'activo'") &&
            q.sql.includes('t.fecha_retiro IS NULL OR t.fecha_retiro > ?')
        )
      );

      // 4. Filtro estado=atencion devuelve vencido + proximo; tipo_documento=curso_alturas&estado=vencido devuelve solo Diana
      const atencionRes = await fetch(`${baseUrl}/api/reportes/vigencias-sst?estado=atencion`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(atencionRes.status, 200);
      const atencionBody = await atencionRes.json();
      assert.equal(atencionBody.data.trabajadores.length, 2);
      assert.deepEqual(
        atencionBody.data.trabajadores.map((t) => t.estado_general),
        ['vencido', 'proximo']
      );

      const alturasVencRes = await fetch(
        `${baseUrl}/api/reportes/vigencias-sst?tipo_documento=curso_alturas&estado=vencido`,
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      assert.equal(alturasVencRes.status, 200);
      const alturasVencBody = await alturasVencRes.json();
      assert.equal(alturasVencBody.data.trabajadores.length, 1);
      assert.equal(alturasVencBody.data.trabajadores[0].cedula, '1004');

      // 5. Exportación Excel .xlsx válida con encabezados, datos y hoja Regla Vigente
      const expRes = await fetch(`${baseUrl}/api/reportes/vigencias-sst/exportar?estado=atencion`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(expRes.status, 200);
      assert.match(
        expRes.headers.get('content-type') || '',
        /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/
      );
      assert.match(
        expRes.headers.get('content-disposition') || '',
        /attachment; filename="reporte-vigencias-sst-\d{4}-\d{2}-\d{2}\.xlsx"/
      );

      const arrayBuf = await expRes.arrayBuffer();
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(Buffer.from(arrayBuf));
      const sheet = wb.getWorksheet('Vigencias SST');
      assert.ok(sheet);
      assert.equal(sheet.views?.[0]?.state, 'frozen');
      assert.equal(sheet.views?.[0]?.ySplit, 1);
      assert.ok(sheet.autoFilter);
      // 1 fila encabezado + 2 trabajadores filtrados (atencion)
      assert.equal(sheet.rowCount, 3);
      assert.equal(sheet.getRow(1).getCell(1).value, 'Trabajador');
      assert.equal(sheet.getRow(2).getCell(1).value, 'Diana Vencida');
      assert.equal(sheet.getRow(2).getCell(11).value, 'Vencido');
      assert.ok(wb.getWorksheet('Regla Vigente'));
    } finally {
      db.query = origQuery;
    }
  });

  test('PATCH /api/trabajadores/:id/fechas-sst restringe a admin, valida fechas YYYY-MM-DD y actualiza solo las 2 columnas SST', async () => {
    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);

    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@valto.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const sstToken = jwt.sign(
      { id: 15, rol: 'inspector_sst', empresa_id: 1, email: 'sst@valto.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    // 1. No-admin recibe 403
    const forbRes = await fetch(`${baseUrl}/api/trabajadores/10/fechas-sst`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sstToken}` },
      body: JSON.stringify({ fecha_examen_ingreso: '2025-06-01', fecha_curso_alturas: '2025-07-01' })
    });
    assert.equal(forbRes.status, 403);

    // 2. Fechas inválidas reciben 400
    const badExamenRes = await fetch(`${baseUrl}/api/trabajadores/10/fechas-sst`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ fecha_examen_ingreso: '2025-02-30', fecha_curso_alturas: '' })
    });
    assert.equal(badExamenRes.status, 400);

    const badAlturasRes = await fetch(`${baseUrl}/api/trabajadores/10/fechas-sst`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ fecha_examen_ingreso: '2025-06-01', fecha_curso_alturas: '01/06/2025' })
    });
    assert.equal(badAlturasRes.status, 400);

    // 3. Actualización válida actualiza solo fecha_examen_ingreso y fecha_curso_alturas
    const updates = [];
    db.query = async (sql, params) => {
      updates.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
      if (Number(params[2]) === 999) return [{ affectedRows: 0 }];
      return [{ affectedRows: 1 }];
    };

    try {
      const notFoundRes = await fetch(`${baseUrl}/api/trabajadores/999/fechas-sst`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ fecha_examen_ingreso: '2025-06-01', fecha_curso_alturas: null })
      });
      assert.equal(notFoundRes.status, 404);

      const okRes = await fetch(`${baseUrl}/api/trabajadores/10/fechas-sst`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ fecha_examen_ingreso: '2025-06-01', fecha_curso_alturas: '' })
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.equal(okBody.ok, true);
      assert.equal(okBody.data.id, 10);
      assert.equal(okBody.data.fecha_examen_ingreso, '2025-06-01');
      assert.equal(okBody.data.fecha_curso_alturas, null);

      const upd = updates.find((u) => u.params[2] === 10);
      assert.ok(upd);
      assert.match(upd.sql, /^UPDATE trabajadores SET fecha_examen_ingreso = \?, fecha_curso_alturas = \? WHERE id = \? AND empresa_id = \?$/);
      assert.deepEqual(upd.params, ['2025-06-01', null, 10, 1]);
    } finally {
      db.query = origQuery;
    }
  });

  test('GET /api/reportes/resumen cumple MySQL 8 ONLY_FULL_GROUP_BY, filtra por obra_id y estado (presente/ausente), puebla obra y calcula promedioDiario coherente', async () => {
    const fs = require('fs');
    const path = require('path');
    const db = require('../src/config/db');
    const origQuery = db.query.bind(db);

    // 1. Auditoría estática: ninguna query en reportes.controller.js usa SELECT DISTINCT con ORDER BY incompatible
    const reportesSrc = fs.readFileSync(
      path.join(__dirname, '../src/controllers/reportes.controller.js'),
      'utf8'
    );
    assert.equal(
      /SELECT\s+DISTINCT[\s\S]{0,400}ORDER\s+BY\s+t\.apellido/i.test(reportesSrc),
      false,
      'reportes.controller.js no debe tener SELECT DISTINCT con ORDER BY t.apellido fuera del SELECT'
    );

    const adminToken = jwt.sign(
      { id: 1, rol: 'administrador', empresa_id: 1, email: 'admin@valto.com' },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const sqlLog = [];
    db.query = async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      sqlLog.push({ sql: s, params });

      if (s.includes('FROM registros_asistencia r')) {
        // Solo Juan (id 10) asistió el lunes 2025-05-05 en Valto Ibague (obra_id 10)
        return [[{
          trabajador_id: 10,
          nombre: 'Juan Presente',
          obra_nombre: 'Valto Ibague',
          obra_codigo: 'OBRA-010',
          fecha: '2025-05-05',
          hora_entrada: '2025-05-05T12:00:00Z',
          hora_salida: '2025-05-05T20:00:00Z',
          horas_dia: 8
        }]];
      }

      if (s.includes('FROM trabajadores t') && s.includes('JOIN asignaciones a')) {
        // Dos trabajadores activos asignados a Valto Ibague (obra_id 10)
        return [[
          {
            id: 10,
            nombre: 'Juan',
            apellido: 'Presente',
            nombre_completo: 'Juan Presente',
            fecha_inicio_laboral: '2025-01-10',
            fecha_retiro: null,
            obra_nombre: 'Valto Ibague',
            obra_codigo: 'OBRA-010'
          },
          {
            id: 11,
            nombre: 'Pedro',
            apellido: 'Ausente',
            nombre_completo: 'Pedro Ausente',
            fecha_inicio_laboral: '2025-01-10',
            fecha_retiro: null,
            obra_nombre: 'Valto Ibague',
            obra_codigo: 'OBRA-010'
          }
        ]];
      }

      return [[]];
    };

    try {
      // 2. Filtro por obra_id (Todos): ambos trabajadores de Valto Ibague con obra poblada y promedioDiario = 1
      const todosRes = await fetch(
        `${baseUrl}/api/reportes/resumen?obra_id=10&fecha_inicio=2025-05-05&fecha_fin=2025-05-05`,
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      assert.equal(todosRes.status, 200);
      const todosBody = await todosRes.json();
      assert.equal(todosBody.ok, true);
      assert.equal(todosBody.data.trabajadores.length, 2);
      assert.equal(todosBody.data.trabajadores[0].obra, 'Valto Ibague');
      assert.equal(todosBody.data.trabajadores[1].obra, 'Valto Ibague');
      assert.equal(todosBody.data.trabajadores[1].obra_nombre, 'Valto Ibague');
      assert.deepEqual(todosBody.data.resumen, {
        totalRegistros: 1,
        diasConAsistencia: 1,
        ausenciasTotales: 1,
        promedioDiario: 1
      });
      assert.ok(
        sqlLog.some(
          (q) =>
            q.sql.includes('GROUP BY t.id, t.nombre, t.apellido') &&
            q.sql.includes('t.fecha_retiro IS NULL OR t.fecha_retiro > ?')
        )
      );

      // 3. Filtro estado=presente: solo filas con diasAsistidos > 0 y promedioDiario = 1 (nunca 0)
      const presRes = await fetch(
        `${baseUrl}/api/reportes/resumen?obra_id=10&estado=presente&fecha_inicio=2025-05-05&fecha_fin=2025-05-05`,
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      assert.equal(presRes.status, 200);
      const presBody = await presRes.json();
      assert.equal(presBody.ok, true);
      assert.equal(presBody.data.trabajadores.length, 1);
      assert.equal(presBody.data.trabajadores[0].id, 10);
      assert.equal(presBody.data.trabajadores[0].diasAsistidos, 1);
      assert.equal(presBody.data.trabajadores[0].obra, 'Valto Ibague');
      assert.deepEqual(presBody.data.resumen, {
        totalRegistros: 1,
        diasConAsistencia: 1,
        ausenciasTotales: 0,
        promedioDiario: 1
      });

      // 4. Filtro estado=ausente: solo filas con ausencias > 0 y vacio=false
      const ausRes = await fetch(
        `${baseUrl}/api/reportes/resumen?obra_id=10&estado=ausente&fecha_inicio=2025-05-05&fecha_fin=2025-05-05`,
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      assert.equal(ausRes.status, 200);
      const ausBody = await ausRes.json();
      assert.equal(ausBody.ok, true);
      assert.equal(ausBody.data.vacio, false);
      assert.equal(ausBody.data.trabajadores.length, 1);
      assert.equal(ausBody.data.trabajadores[0].id, 11);
      assert.equal(ausBody.data.trabajadores[0].ausencias, 1);
      assert.equal(ausBody.data.trabajadores[0].obra, 'Valto Ibague');
      assert.deepEqual(ausBody.data.resumen, {
        totalRegistros: 0,
        diasConAsistencia: 0,
        ausenciasTotales: 1,
        promedioDiario: 0
      });
    } finally {
      db.query = origQuery;
    }
  });
});
