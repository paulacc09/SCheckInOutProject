const db = require('../config/db');
const { success, error } = require('../utils/response');
const { registrarAuditoria } = require('../utils/audit');
const { normalizarTitleCase, normalizarCodigo, normalizarEmail } = require('../utils/texto');
const {
  obtenerObrasAsignadasUsuario,
  usuarioTieneAccesoAObra,
  sincronizarObraEnUsuarioSiVacio
} = require('../utils/obrasUsuario');
const {
  construirPlantillaObrasWorkbook,
  generarExcelObras,
  parsearYValidarPlantillaObras
} = require('../utils/obrasExcel');

const sanitizeOptional = (value) => (value ? value : null);
const codigoRegex = /^[A-Z0-9-]{3,20}$/;
const nombreRegex = /^[A-Za-zÁÉÍÓÚáéíóúÑñÜü0-9\s-]{3,100}$/;
const ciudadRegex = /^[A-Za-zÁÉÍÓÚáéíóúÑñÜü\s]{2,60}$/;
const fechaRegex = /^\d{4}-\d{2}-\d{2}$/;
const ESTADOS_OBRA_VALIDOS = ['activa', 'finalizada', 'suspendida'];

const esFechaValidaIso = (valor) => {
  if (!fechaRegex.test(valor)) return false;
  const [y, m, d] = valor.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    !Number.isNaN(dt.getTime()) &&
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
};

const fechaActualColombiaIso = () => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

const validarCamposObra = ({ codigo, nombre, ciudad, direccion, fecha_inicio, fecha_fin, estado }) => {
  const codigoLimpio = String(codigo || '').trim();
  const nombreLimpio = String(nombre || '').trim();
  const ciudadLimpia = ciudad ? String(ciudad).trim() : '';
  const direccionLimpia = direccion ? String(direccion).trim() : '';
  const fechaInicioLimpia = fecha_inicio ? String(fecha_inicio).trim() : '';
  const fechaFinLimpia = fecha_fin ? String(fecha_fin).trim() : '';

  if (!codigoLimpio || !nombreLimpio) {
    return 'codigo y nombre son requeridos';
  }
  if (!codigoRegex.test(codigoLimpio)) {
    return 'El código debe tener entre 3 y 20 caracteres, en mayúsculas, sin espacios y solo con números o guiones.';
  }
  if (!nombreRegex.test(nombreLimpio)) {
    return 'El nombre debe tener entre 3 y 100 caracteres y solo contener letras, números, espacios y guiones.';
  }
  if (ciudadLimpia && !ciudadRegex.test(ciudadLimpia)) {
    return 'La ciudad debe tener entre 2 y 60 caracteres y solo contener letras y espacios.';
  }
  if (direccionLimpia && (direccionLimpia.length < 5 || direccionLimpia.length > 150)) {
    return 'La dirección debe tener entre 5 y 150 caracteres.';
  }
  if (fechaInicioLimpia && !esFechaValidaIso(fechaInicioLimpia)) {
    return 'La fecha de inicio debe tener formato válido YYYY-MM-DD.';
  }
  if (fechaFinLimpia && !esFechaValidaIso(fechaFinLimpia)) {
    return 'La fecha de fin debe tener formato válido YYYY-MM-DD.';
  }
  if (fechaInicioLimpia && fechaFinLimpia && fechaFinLimpia < fechaInicioLimpia) {
    return 'La fecha de fin debe ser igual o posterior a la fecha de inicio.';
  }
  if (estado !== undefined && estado !== '' && !ESTADOS_OBRA_VALIDOS.includes(estado)) {
    return 'El estado debe ser activa, finalizada o suspendida.';
  }
  return null;
};

const validarDatosObra = (datos, res) => {
  const errMsg = validarCamposObra(datos);
  if (errMsg) {
    error(res, errMsg, 400);
    return false;
  }
  return true;
};

const listar = async (req, res) => {
  try {
    const verTodas = req.query.todas === '1' || req.query.todas === 'true';

    if (!verTodas && (req.usuario.rol === 'inspector_sst' || req.usuario.rol === 'encargado')) {
      const rows = await obtenerObrasAsignadasUsuario(db, {
        usuarioId: req.usuario.id,
        empresaId: req.usuario.empresa_id,
        rol: req.usuario.rol
      });
      return success(res, rows);
    }

    if (verTodas && req.usuario.rol !== 'administrador' && req.usuario.rol !== 'encargado') {
      return error(res, 'No autorizado', 403);
    }

    const [rows] = await db.query(
      `SELECT o.*,
        u.nombre AS responsable_nombre, u.apellido AS responsable_apellido,
        ue.nombre AS encargado_nombre, ue.apellido AS encargado_apellido,
        (
          SELECT COUNT(DISTINCT a.trabajador_id)
          FROM asignaciones a
          INNER JOIN trabajadores t ON t.id = a.trabajador_id
          WHERE a.obra_id = o.id
            AND a.estado = 'activo'
            AND t.empresa_id = o.empresa_id
            AND t.estado = 'activo'
            AND (t.fecha_retiro IS NULL OR t.fecha_retiro > CURDATE())
        ) AS personal
      FROM obras o
      LEFT JOIN usuarios u ON u.id = o.responsable_sst_id
      LEFT JOIN usuarios ue ON ue.id = o.encargado_id
      WHERE o.empresa_id = ?
      ORDER BY o.created_at DESC`,
      [req.usuario.empresa_id]
    );
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const miObra = async (req, res) => {
  try {
    const obras = await obtenerObrasAsignadasUsuario(db, {
      usuarioId: req.usuario.id,
      empresaId: req.usuario.empresa_id,
      rol: req.usuario.rol
    });
    return success(res, {
      obra: obras[0] || null,
      obras
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const obtener = async (req, res) => {
  try {
    if (req.usuario.rol === 'inspector_sst' || req.usuario.rol === 'encargado') {
      const tieneAcceso = await usuarioTieneAccesoAObra(db, {
        usuarioId: req.usuario.id,
        empresaId: req.usuario.empresa_id,
        rol: req.usuario.rol,
        obraId: req.params.id
      });
      if (!tieneAcceso) return error(res, 'Obra no encontrada', 404);
    }
    const [rows] = await db.query(`
      SELECT o.*,
        u.nombre AS responsable_nombre, u.apellido AS responsable_apellido,
        ue.nombre AS encargado_nombre, ue.apellido AS encargado_apellido
      FROM obras o
      LEFT JOIN usuarios u ON u.id = o.responsable_sst_id
      LEFT JOIN usuarios ue ON ue.id = o.encargado_id
      WHERE o.id = ? AND o.empresa_id = ?
    `, [req.params.id, req.usuario.empresa_id]);
    if (!rows.length) return error(res, 'Obra no encontrada', 404);
    return success(res, rows[0]);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const generarCodigoObra = async (empresaId) => {
  const [rows] = await db.query(
    'SELECT codigo FROM obras WHERE empresa_id = ?',
    [empresaId]
  );
  const existingCodes = new Set(rows.map((r) => r.codigo));
  let maxNum = 0;
  for (const c of existingCodes) {
    const match = c ? String(c).match(/^OBRA-(\d+)$/) : null;
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  let nextNum = Math.max(maxNum + 1, rows.length + 1);
  let candidate = `OBRA-${String(nextNum).padStart(3, '0')}`;
  while (existingCodes.has(candidate)) {
    nextNum++;
    candidate = `OBRA-${String(nextNum).padStart(3, '0')}`;
  }
  return candidate;
};

const crear = async (req, res) => {
  let { codigo, nombre, ciudad, direccion, fecha_inicio, fecha_fin, responsable_sst_id, encargado_id, id_dispositivo } = req.body;
  try {
    let codigoLimpio = normalizarCodigo(codigo || '');
    if (!codigoLimpio) {
      codigoLimpio = await generarCodigoObra(req.usuario.empresa_id);
    }
    codigo = codigoLimpio;
    nombre = normalizarTitleCase(nombre || '');
    ciudad = ciudad ? normalizarTitleCase(ciudad) : '';
    direccion = direccion ? normalizarTitleCase(direccion) : '';

    if (!nombre) return error(res, 'nombre es requerido', 400);
    if (!validarDatosObra({ codigo, nombre, ciudad, direccion, fecha_inicio, fecha_fin }, res)) return;

    const ciudadSanitized = sanitizeOptional(ciudad);
    const direccionSanitized = sanitizeOptional(direccion);
    const fechaInicioSanitized = sanitizeOptional(fecha_inicio);
    const fechaFinSanitized = sanitizeOptional(fecha_fin);
    const responsableSstIdSanitized = sanitizeOptional(responsable_sst_id);
    const encargadoIdSanitized = sanitizeOptional(encargado_id);
    const idDispositivoSanitized = sanitizeOptional(id_dispositivo);

    const [result] = await db.query(
      `INSERT INTO obras (empresa_id, codigo, nombre, ciudad, direccion, fecha_inicio, fecha_fin, responsable_sst_id, encargado_id, id_dispositivo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.usuario.empresa_id,
        codigo,
        nombre,
        ciudadSanitized,
        direccionSanitized,
        fechaInicioSanitized,
        fechaFinSanitized,
        responsableSstIdSanitized,
        encargadoIdSanitized,
        idDispositivoSanitized
      ]
    );
    if (responsableSstIdSanitized) {
      await sincronizarObraEnUsuarioSiVacio(db, {
        usuarioId: responsableSstIdSanitized,
        empresaId: req.usuario.empresa_id,
        obraId: result.insertId
      });
    }
    if (encargadoIdSanitized) {
      await sincronizarObraEnUsuarioSiVacio(db, {
        usuarioId: encargadoIdSanitized,
        empresaId: req.usuario.empresa_id,
        obraId: result.insertId
      });
    }
    return success(res, { id: result.insertId, codigo }, 201);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const actualizar = async (req, res) => {
  let { codigo, nombre, ciudad, direccion, fecha_inicio, fecha_fin, responsable_sst_id, encargado_id, id_dispositivo } = req.body;
  codigo = normalizarCodigo(codigo || '');
  nombre = normalizarTitleCase(nombre || '');
  ciudad = ciudad ? normalizarTitleCase(ciudad) : '';
  direccion = direccion ? normalizarTitleCase(direccion) : '';
  if (!validarDatosObra({ codigo, nombre, ciudad, direccion, fecha_inicio, fecha_fin }, res)) return;
  try {
    const ciudadSanitized = sanitizeOptional(ciudad);
    const direccionSanitized = sanitizeOptional(direccion);
    const fechaInicioSanitized = sanitizeOptional(fecha_inicio);
    const fechaFinSanitized = sanitizeOptional(fecha_fin);
    const responsableSstIdSanitized = sanitizeOptional(responsable_sst_id);
    const encargadoIdSanitized = sanitizeOptional(encargado_id);
    const idDispositivoSanitized = sanitizeOptional(id_dispositivo);

    const [result] = await db.query(
      `UPDATE obras SET codigo=?, nombre=?, ciudad=?, direccion=?, fecha_inicio=?, fecha_fin=?, responsable_sst_id=?, encargado_id=?, id_dispositivo=?
       WHERE id=? AND empresa_id=?`,
      [
        codigo,
        nombre,
        ciudadSanitized,
        direccionSanitized,
        fechaInicioSanitized,
        fechaFinSanitized,
        responsableSstIdSanitized,
        encargadoIdSanitized,
        idDispositivoSanitized,
        req.params.id,
        req.usuario.empresa_id
      ]
    );
    if (!result.affectedRows) return error(res, 'Obra no encontrada', 404);
    if (responsableSstIdSanitized) {
      await sincronizarObraEnUsuarioSiVacio(db, {
        usuarioId: responsableSstIdSanitized,
        empresaId: req.usuario.empresa_id,
        obraId: req.params.id
      });
    }
    if (encargadoIdSanitized) {
      await sincronizarObraEnUsuarioSiVacio(db, {
        usuarioId: encargadoIdSanitized,
        empresaId: req.usuario.empresa_id,
        obraId: req.params.id
      });
    }
    return success(res, { mensaje: 'Actualizada correctamente' });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const cambiarEstado = async (req, res) => {
  const { estado } = req.body;
  if (!['activa', 'finalizada', 'suspendida'].includes(estado)) {
    return error(res, 'Estado inválido');
  }
  try {
    await db.query(
      `UPDATE obras SET estado=? WHERE id=? AND empresa_id=?`,
      [estado, req.params.id, req.usuario.empresa_id]
    );
    return success(res, { mensaje: 'Estado actualizado' });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const stats = async (req, res) => {
  try {
    const { obra_id } = req.query;
    const empresaId = req.usuario.empresa_id;
    const obraParam = obra_id && String(obra_id).trim() !== '' ? Number(obra_id) : null;

    let sqlTrabajadores;
    const paramsTrab = [empresaId];
    if (obraParam != null) {
      sqlTrabajadores = `
        SELECT COUNT(DISTINCT t.id) AS trabajadoresActivos
        FROM trabajadores t
        JOIN asignaciones a ON a.trabajador_id = t.id AND a.estado = 'activo'
        WHERE t.empresa_id = ?
          AND t.estado = 'activo'
          AND (t.fecha_retiro IS NULL OR t.fecha_retiro > CURDATE())
          AND a.obra_id = ?
      `;
      paramsTrab.push(obraParam);
    } else {
      sqlTrabajadores = `
        SELECT COUNT(DISTINCT t.id) AS trabajadoresActivos
        FROM trabajadores t
        WHERE t.empresa_id = ?
          AND t.estado = 'activo'
          AND (t.fecha_retiro IS NULL OR t.fecha_retiro > CURDATE())
      `;
    }
    const [[{ trabajadoresActivos }]] = await db.query(sqlTrabajadores, paramsTrab);

    let sqlAsistencia = `
      SELECT COUNT(DISTINCT r.trabajador_id) AS asistenciaHoy 
      FROM registros_asistencia r
      JOIN obras o ON o.id = r.obra_id
      WHERE o.empresa_id = ? 
        AND DATE(r.timestamp) = CURDATE() 
        AND r.tipo = 'ingreso' 
        AND r.estado = 'valido'
    `;
    const paramsAsis = [empresaId];
    if (obraParam != null) {
      sqlAsistencia += ' AND r.obra_id = ?';
      paramsAsis.push(obraParam);
    }
    const [[{ asistenciaHoy }]] = await db.query(sqlAsistencia, paramsAsis);

    let sqlPendientes = `
      SELECT COUNT(*) AS pendientes 
      FROM novedades 
      WHERE empresa_id = ? AND estado = 'pendiente'
    `;
    const paramsPend = [empresaId];
    if (obraParam != null) {
      sqlPendientes += ' AND obra_id = ?';
      paramsPend.push(obraParam);
    }
    const [[{ pendientes }]] = await db.query(sqlPendientes, paramsPend);

    return success(res, {
      trabajadoresActivos: Number(trabajadoresActivos) || 0,
      asistenciaHoy: Number(asistenciaHoy) || 0,
      pendientes: Number(pendientes) || 0,
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const pendientes = async (req, res) => {
  try {
    const [rows] = await db.query(
      "SELECT n.id, n.tipo, n.descripcion, n.fecha, t.nombre AS trabajador_nombre, t.apellido AS trabajador_apellido, o.nombre AS obra_nombre FROM novedades n LEFT JOIN trabajadores t ON t.id = n.trabajador_id LEFT JOIN obras o ON o.id = n.obra_id WHERE n.empresa_id = ? AND n.estado = 'pendiente' ORDER BY n.fecha DESC LIMIT 5",
      [req.usuario.empresa_id]
    );
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const descargarPlantilla = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede descargar la plantilla de obras.', 403);
  }
  try {
    const workbook = await construirPlantillaObrasWorkbook();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="plantilla_obras.xlsx"'
    );
    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const exportarExcel = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede exportar la base de datos de obras.', 403);
  }
  try {
    const empresaId = req.usuario.empresa_id;
    const [rows] = await db.query(
      `SELECT o.codigo,
              o.nombre,
              o.ciudad,
              o.direccion,
              o.fecha_inicio,
              o.fecha_fin,
              o.estado,
              u.email AS responsable_sst_email,
              ue.email AS encargado_email
       FROM obras o
       LEFT JOIN usuarios u ON u.id = o.responsable_sst_id
       LEFT JOIN usuarios ue ON ue.id = o.encargado_id
       WHERE o.empresa_id = ?
       ORDER BY o.created_at DESC, o.id DESC`,
      [empresaId]
    );

    const workbook = await generarExcelObras(rows);
    const fechaArchivo = fechaActualColombiaIso();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="base-datos-obras-${fechaArchivo}.xlsx"`
    );
    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const importarExcel = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede importar obras desde Excel.', 403);
  }
  if (!req.file || !req.file.buffer) {
    return error(res, 'Debes adjuntar un archivo Excel (.xlsx).', 400);
  }

  const parsed = await parsearYValidarPlantillaObras(req.file.buffer);
  if (!parsed.ok) {
    return error(res, parsed.message, 400);
  }

  const empresaId = req.usuario.empresa_id;
  const errores = [];
  let importados = 0;

  let conn;
  try {
    conn = await db.getConnection();

    const [codigosRows] = await conn.query(
      'SELECT codigo FROM obras WHERE empresa_id = ?',
      [empresaId]
    );
    const codigosExistentes = new Set(
      codigosRows.map((r) => normalizarCodigo(r.codigo || '')).filter(Boolean)
    );

    let maxObraNum = 0;
    for (const c of codigosExistentes) {
      const m = c.match(/^OBRA-(\d+)$/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxObraNum) maxObraNum = n;
      }
    }
    let nextObraNum = Math.max(maxObraNum + 1, codigosExistentes.size + 1);
    const siguienteCodigoDisponible = () => {
      let candidate = `OBRA-${String(nextObraNum).padStart(3, '0')}`;
      while (codigosExistentes.has(candidate)) {
        nextObraNum++;
        candidate = `OBRA-${String(nextObraNum).padStart(3, '0')}`;
      }
      nextObraNum++;
      return candidate;
    };

    const [usuariosRows] = await conn.query(
      `SELECT id, LOWER(TRIM(email)) AS email, rol
       FROM usuarios
       WHERE empresa_id = ?
         AND estado = 'activo'
         AND rol IN ('inspector_sst', 'encargado')`,
      [empresaId]
    );
    const usuariosPorEmail = new Map(
      usuariosRows.map((u) => [u.email, { id: u.id, rol: u.rol }])
    );

    for (const fila of parsed.filas) {
      const nFila = fila._fila;
      const codigoIngresado = normalizarCodigo(fila.codigo || '');
      const nombreNorm = normalizarTitleCase(fila.nombre || '');
      const ciudadNorm = fila.ciudad ? normalizarTitleCase(fila.ciudad) : '';
      const direccionNorm = fila.direccion ? normalizarTitleCase(fila.direccion) : '';
      const fechaInicioNorm = fila.fecha_inicio ? String(fila.fecha_inicio).trim() : '';
      const fechaFinNorm = fila.fecha_fin ? String(fila.fecha_fin).trim() : '';
      const estadoNorm = fila.estado ? String(fila.estado).trim().toLowerCase() : 'activa';
      const sstEmail = fila.responsable_sst_email ? normalizarEmail(fila.responsable_sst_email) : '';
      const encEmail = fila.encargado_email ? normalizarEmail(fila.encargado_email) : '';

      if (codigoIngresado && codigosExistentes.has(codigoIngresado)) {
        errores.push({
          fila: nFila,
          codigo: codigoIngresado,
          motivo: `El código "${codigoIngresado}" ya está registrado o duplicado.`
        });
        continue;
      }

      const codigoFinal = codigoIngresado || siguienteCodigoDisponible();

      const errMsg = validarCamposObra({
        codigo: codigoFinal,
        nombre: nombreNorm,
        ciudad: ciudadNorm,
        direccion: direccionNorm,
        fecha_inicio: fechaInicioNorm,
        fecha_fin: fechaFinNorm,
        estado: estadoNorm
      });
      if (errMsg) {
        errores.push({ fila: nFila, codigo: codigoIngresado || '—', motivo: errMsg });
        continue;
      }

      let responsableSstId = null;
      if (sstEmail) {
        const uSst = usuariosPorEmail.get(sstEmail);
        if (!uSst || uSst.rol !== 'inspector_sst') {
          errores.push({
            fila: nFila,
            codigo: codigoFinal,
            motivo: `El correo "${sstEmail}" no corresponde a un inspector_sst activo de la empresa.`
          });
          continue;
        }
        responsableSstId = uSst.id;
      }

      let encargadoId = null;
      if (encEmail) {
        const uEnc = usuariosPorEmail.get(encEmail);
        if (!uEnc || uEnc.rol !== 'encargado') {
          errores.push({
            fila: nFila,
            codigo: codigoFinal,
            motivo: `El correo "${encEmail}" no corresponde a un encargado activo de la empresa.`
          });
          continue;
        }
        encargadoId = uEnc.id;
      }

      try {
        const [insObra] = await conn.query(
          `INSERT INTO obras (empresa_id, codigo, nombre, ciudad, direccion, fecha_inicio, fecha_fin, estado, responsable_sst_id, encargado_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            empresaId,
            codigoFinal,
            nombreNorm,
            sanitizeOptional(ciudadNorm),
            sanitizeOptional(direccionNorm),
            sanitizeOptional(fechaInicioNorm),
            sanitizeOptional(fechaFinNorm),
            estadoNorm,
            responsableSstId,
            encargadoId
          ]
        );
        if (responsableSstId && insObra?.insertId) {
          await sincronizarObraEnUsuarioSiVacio(conn, {
            usuarioId: responsableSstId,
            empresaId,
            obraId: insObra.insertId
          });
        }
        if (encargadoId && insObra?.insertId) {
          await sincronizarObraEnUsuarioSiVacio(conn, {
            usuarioId: encargadoId,
            empresaId,
            obraId: insObra.insertId
          });
        }
        codigosExistentes.add(codigoFinal);
        importados++;
      } catch (rowErr) {
        errores.push({
          fila: nFila,
          codigo: codigoFinal,
          motivo:
            rowErr.code === 'ER_DUP_ENTRY'
              ? 'Código de obra duplicado en base de datos.'
              : rowErr.message
        });
      }
    }

    return success(res, {
      total_filas: parsed.filas.length,
      importados,
      creados: importados,
      fallidos: errores.length,
      errores
    });
  } catch (err) {
    return error(res, err.message, 500);
  } finally {
    if (conn) conn.release();
  }
};

const eliminar = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede eliminar obras.', 403);
  }

  const empresaId = req.usuario.empresa_id;
  const obraId = Number(req.params.id);
  if (!Number.isInteger(obraId) || obraId <= 0) {
    return error(res, 'ID de obra inválido.', 400);
  }
  let conn;

  try {
    conn = await db.getConnection();
    await conn.beginTransaction();

    const [obraRows] = await conn.query(
      `SELECT id, codigo, nombre
       FROM obras
       WHERE id = ? AND empresa_id = ?
       FOR UPDATE`,
      [obraId, empresaId]
    );
    if (!obraRows.length) {
      await conn.rollback();
      return error(res, 'Obra no encontrada', 404);
    }

    const obra = obraRows[0];

    // 1. Desvincular cuentas de usuario y dispositivos sin eliminarlos
    await conn.query(
      `UPDATE usuarios SET obra_id = NULL WHERE obra_id = ? AND empresa_id = ?`,
      [obraId, empresaId]
    );
    await conn.query(
      `UPDATE dispositivos SET obra_id = NULL WHERE obra_id = ? AND empresa_id = ?`,
      [obraId, empresaId]
    );

    // 2. Limpiar registros hijos ligados a la obra en orden seguro de llaves foráneas
    //    (trabajadores y usuarios NUNCA se eliminan)
    await conn.query(
      `DELETE FROM registros_asistencia
       WHERE obra_id = ?
          OR jornada_id IN (SELECT id FROM jornadas_asistencia WHERE obra_id = ?)`,
      [obraId, obraId]
    );
    await conn.query(
      `DELETE FROM jornadas_asistencia WHERE obra_id = ?`,
      [obraId]
    );
    await conn.query(
      `DELETE FROM asignaciones WHERE obra_id = ?`,
      [obraId]
    );
    await conn.query(
      `DELETE FROM novedades WHERE obra_id = ? AND empresa_id = ?`,
      [obraId, empresaId]
    );
    await conn.query(
      `DELETE FROM traspasos WHERE empresa_id = ? AND (obra_origen_id = ? OR obra_destino_id = ?)`,
      [empresaId, obraId, obraId]
    );

    // 3. Eliminar la obra
    const [delRes] = await conn.query(
      `DELETE FROM obras WHERE id = ? AND empresa_id = ?`,
      [obraId, empresaId]
    );
    if (!delRes.affectedRows) {
      await conn.rollback();
      return error(res, 'Obra no encontrada', 404);
    }

    await conn.commit();

    if (process.env.SKIP_DB_INIT_CHECK !== 'true') {
      registrarAuditoria({
        usuario_id: req.usuario.id,
        entidad: 'obras',
        accion: 'ELIMINAR',
        descripcion: `Obra eliminada: ${obra.codigo} - ${obra.nombre}`,
        ip: req.ip
      }).catch(() => {});
    }

    return success(res, {
      id: obra.id,
      codigo: obra.codigo,
      mensaje: `Obra "${obra.codigo} — ${obra.nombre}" eliminada correctamente`
    });
  } catch (err) {
    if (conn) {
      await conn.rollback().catch(() => {});
    }
    return error(res, err.message, 500);
  } finally {
    if (conn) conn.release();
  }
};

module.exports = {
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
};