const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { success, error } = require('../utils/response');
const { crearNotificacion } = require('../utils/notificaciones');
const { registrarAuditoria } = require('../utils/audit');
const { obtenerNombreCompleto } = require('../utils/usuario');
const { enviarCorreoBienvenida } = require('../utils/emails');
const {
  construirPlantillaWorkbook,
  generarExcelTrabajadores,
  parsearYValidarPlantilla
} = require('../utils/trabajadoresExcel');
const { verificarVencimientosSST } = require('../services/vencimientosSst.service');
const { normalizarTitleCase, normalizarEmail } = require('../utils/texto');
const {
  ROLES_CON_OBRA,
  usuarioTieneAccesoAObra,
  sincronizarResponsableEnObraSiVacio
} = require('../utils/obrasUsuario');

const sanitizeOptional = (value) => (value ? value : null);
const cedulaRegex = /^\d{5,15}$/;
const telefonoRegex = /^\d{7,15}$/;
const nombreApellidoRegex = /^[A-Za-zÁÉÍÓÚáéíóúÑñÜü\s]{2,50}$/;
const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const tiposDocumentoValidos = ['CC', 'CE', 'Pasaporte', 'TI', 'PEP'];
const sexosValidos = ['M', 'F', 'Otro'];
const ROLES_SISTEMA = ['trabajador', 'encargado', 'inspector_sst', 'administrador'];
const ROLES_PLATAFORMA = ['encargado', 'inspector_sst', 'administrador'];
const fechaIsoRegex = /^\d{4}-\d{2}-\d{2}$/;

const normalizarFechaInput = (valor) => {
  if (valor == null) return '';
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return '';
    const y = valor.getUTCFullYear();
    const m = String(valor.getUTCMonth() + 1).padStart(2, '0');
    const d = String(valor.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(valor).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) {
    return str.slice(0, 10);
  }
  return str;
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

const esRetiradoEfectivo = (fechaRetiro, hoyIso = fechaActualColombiaIso()) => {
  const f = normalizarFechaInput(fechaRetiro);
  return Boolean(f && fechaIsoRegex.test(f) && f <= hoyIso);
};

const enriquecerEstadoLaboral = (row, hoyIso = fechaActualColombiaIso()) => {
  const esRetirado = esRetiradoEfectivo(row?.fecha_retiro, hoyIso);
  const estadoBase = String(row?.estado || 'activo').toLowerCase();
  const estadoLaboral = esRetirado ? 'retirado' : estadoBase === 'inactivo' ? 'inactivo' : 'activo';
  return {
    ...row,
    es_retirado: esRetirado,
    estado_laboral: estadoLaboral,
    estado_visual: estadoLaboral
  };
};

const esFechaValidaIso = (valor) => {
  if (!fechaIsoRegex.test(valor)) return false;
  const [y, m, d] = valor.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    !Number.isNaN(dt.getTime()) &&
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
};

const validarCamposTrabajador = ({
  nombre,
  apellido,
  cedula,
  telefono,
  email,
  tipo_documento,
  sexo,
  fecha_nacimiento,
  fecha_ingreso,
  fecha_retiro,
  fecha_examen_ingreso,
  fecha_curso_alturas,
  requiereFechaIngreso = false,
  contacto_emergencia_nombre,
  contacto_emergencia_celular,
  rol_sistema,
  password,
  requierePasswordAlCrear
}) => {
  const nombreLimpio = String(nombre || '').trim();
  const apellidoLimpio = String(apellido || '').trim();
  const cedulaLimpia = String(cedula || '').trim();
  const telefonoLimpio = telefono ? String(telefono).trim() : '';
  const emailLimpio = email ? String(email).trim() : '';
  const tipoDocumentoFinal = tipo_documento || 'CC';
  const sexoLimpio = sexo ? String(sexo).trim() : '';
  const contactoNombreLimpio = contacto_emergencia_nombre ? String(contacto_emergencia_nombre).trim() : '';
  const contactoCelularLimpio = contacto_emergencia_celular ? String(contacto_emergencia_celular).trim() : '';
  const rolFinal = rol_sistema ? String(rol_sistema).trim() : 'trabajador';
  const passwordLimpia = password ? String(password).trim() : '';

  if (!ROLES_SISTEMA.includes(rolFinal)) {
    return 'El rol asignado es inválido. Debe ser trabajador, encargado, inspector_sst o administrador.';
  }
  if (ROLES_PLATAFORMA.includes(rolFinal)) {
    if (!emailLimpio || !emailRegex.test(emailLimpio)) {
      return 'El correo electrónico es obligatorio para roles con acceso al sistema.';
    }
    if ((requierePasswordAlCrear || passwordLimpia) && passwordLimpia.length > 0 && passwordLimpia.length < 8) {
      return 'La contraseña debe tener mínimo 8 caracteres.';
    }
  }
  if (!nombreApellidoRegex.test(nombreLimpio)) {
    return 'El nombre debe tener entre 2 y 50 caracteres y solo contener letras y espacios.';
  }
  if (!nombreApellidoRegex.test(apellidoLimpio)) {
    return 'El apellido debe tener entre 2 y 50 caracteres y solo contener letras y espacios.';
  }
  if (!cedulaRegex.test(cedulaLimpia)) {
    return 'La cédula debe contener solo números y tener entre 5 y 15 dígitos.';
  }
  if (telefonoLimpio && !telefonoRegex.test(telefonoLimpio)) {
    return 'El teléfono debe contener solo números y tener entre 7 y 15 dígitos.';
  }
  if (emailLimpio && !emailRegex.test(emailLimpio)) {
    return 'El email debe tener un formato válido (usuario@dominio).';
  }
  if (!tiposDocumentoValidos.includes(tipoDocumentoFinal)) {
    return 'El tipo de documento es inválido. Debe ser CC, CE, Pasaporte, TI o PEP.';
  }
  if (sexoLimpio && !sexosValidos.includes(sexoLimpio)) {
    return 'El sexo es inválido. Debe ser M, F u Otro.';
  }
  if (fecha_nacimiento) {
    const fechaLimpia = String(fecha_nacimiento).trim();
    const fechaNac = new Date(fechaLimpia.includes('T') ? fechaLimpia : `${fechaLimpia}T00:00:00`);
    if (isNaN(fechaNac.getTime())) {
      return 'La fecha de nacimiento no es válida';
    }
    const hoy = new Date();
    let edad = hoy.getFullYear() - fechaNac.getFullYear();
    const mesDiff = hoy.getMonth() - fechaNac.getMonth();
    if (mesDiff < 0 || (mesDiff === 0 && hoy.getDate() < fechaNac.getDate())) {
      edad--;
    }
    if (edad < 18) {
      return 'El trabajador debe ser mayor de 18 años';
    }
  }
  const fechaIngresoLimpia = fecha_ingreso ? String(fecha_ingreso).trim().slice(0, 10) : '';
  const fechaRetiroLimpia = fecha_retiro ? String(fecha_retiro).trim().slice(0, 10) : '';
  if (requiereFechaIngreso && !fechaIngresoLimpia) {
    return 'La fecha de ingreso es obligatoria.';
  }
  if (fechaIngresoLimpia && !esFechaValidaIso(fechaIngresoLimpia)) {
    return 'La fecha de ingreso debe tener formato válido YYYY-MM-DD.';
  }
  if (fechaRetiroLimpia) {
    if (!esFechaValidaIso(fechaRetiroLimpia)) {
      return 'La fecha de retiro debe tener formato válido YYYY-MM-DD.';
    }
    if (fechaIngresoLimpia && fechaRetiroLimpia < fechaIngresoLimpia) {
      return 'La fecha de retiro debe ser igual o posterior a la fecha de ingreso.';
    }
  }
  const fechaExamenLimpia = normalizarFechaInput(fecha_examen_ingreso);
  if (fechaExamenLimpia && !esFechaValidaIso(fechaExamenLimpia)) {
    return 'La fecha de examen de ingreso debe tener formato válido YYYY-MM-DD.';
  }
  const fechaAlturasLimpia = normalizarFechaInput(fecha_curso_alturas);
  if (fechaAlturasLimpia && !esFechaValidaIso(fechaAlturasLimpia)) {
    return 'La fecha de curso de alturas debe tener formato válido YYYY-MM-DD.';
  }
  if (contactoNombreLimpio && (contactoNombreLimpio.length < 2 || contactoNombreLimpio.length > 150)) {
    return 'El nombre del contacto de emergencia debe tener entre 2 y 150 caracteres.';
  }
  if (contactoCelularLimpio && !telefonoRegex.test(contactoCelularLimpio)) {
    return 'El celular del contacto de emergencia debe contener solo números y tener entre 7 y 15 dígitos.';
  }
  return null;
};

const validarDatosTrabajador = (datos, res) => {
  const errMsg = validarCamposTrabajador(datos);
  if (errMsg) {
    error(res, errMsg, 400);
    return false;
  }
  return true;
};

const asignarObraSiCorresponde = async ({
  trabajadorId,
  obraId,
  retirado = false,
  fechaRetiro = null,
  executor = db
}) => {
  const obraIdSanitized = sanitizeOptional(obraId);

  if (retirado) {
    const fechaRetiroFinal = normalizarFechaInput(fechaRetiro) || fechaActualColombiaIso();
    await executor.query(
      `UPDATE asignaciones
       SET estado = 'retirado', fecha_retiro = ?
       WHERE trabajador_id = ? AND estado = 'activo'`,
      [fechaRetiroFinal, trabajadorId]
    );
    if (obraIdSanitized) {
      const [existeRetiro] = await executor.query(
        `SELECT id
         FROM asignaciones
         WHERE trabajador_id = ? AND obra_id = ? AND estado = 'retirado'
         LIMIT 1`,
        [trabajadorId, obraIdSanitized]
      );
      if (!existeRetiro.length) {
        await executor.query(
          `INSERT INTO asignaciones (trabajador_id, obra_id, fecha_asignacion, fecha_retiro, estado)
           VALUES (?, ?, CURDATE(), ?, 'retirado')`,
          [trabajadorId, obraIdSanitized, fechaRetiroFinal]
        );
      }
    }
    return;
  }

  if (!obraIdSanitized) return;

  const [existeAsignacion] = await executor.query(
    `SELECT id
     FROM asignaciones
     WHERE trabajador_id = ? AND obra_id = ? AND estado = 'activo'
     LIMIT 1`,
    [trabajadorId, obraIdSanitized]
  );

  if (existeAsignacion.length) return;

  await executor.query(
    `UPDATE asignaciones
     SET estado = 'retirado', fecha_retiro = CURDATE()
     WHERE trabajador_id = ? AND estado = 'activo'`,
    [trabajadorId]
  );

  await executor.query(
    `INSERT INTO asignaciones (trabajador_id, obra_id, fecha_asignacion, estado)
     VALUES (?, ?, CURDATE(), 'activo')`,
    [trabajadorId, obraIdSanitized]
  );
};

const listar = async (req, res) => {
  try {
    const empresaId = req.usuario.empresa_id;
    const { q = "", estado, obra_id, page = "1", limit = "15" } = req.query;
    const hoyIso = fechaActualColombiaIso();

    let pageNum = parseInt(page, 10);
    let limitNum = parseInt(limit, 10);
    if (Number.isNaN(pageNum) || pageNum < 1) pageNum = 1;
    if (Number.isNaN(limitNum)) limitNum = 15;
    limitNum = Math.min(Math.max(limitNum, 1), 5000);
    const offset = (pageNum - 1) * limitNum;

    let whereClause = `WHERE t.empresa_id = ?`;
    const paramsBase = [empresaId];

    if (estado === 'activo') {
      whereClause += ` AND t.estado = 'activo' AND (t.fecha_retiro IS NULL OR t.fecha_retiro > ?)`;
      paramsBase.push(hoyIso);
    } else if (estado === 'retirado') {
      whereClause += ` AND t.fecha_retiro IS NOT NULL AND t.fecha_retiro <= ?`;
      paramsBase.push(hoyIso);
    } else if (estado === 'inactivo') {
      whereClause += ` AND t.estado = 'inactivo' AND (t.fecha_retiro IS NULL OR t.fecha_retiro > ?)`;
      paramsBase.push(hoyIso);
    }

    if (obra_id) {
      if (ROLES_CON_OBRA.has(req.usuario?.rol)) {
        const tieneAcceso = await usuarioTieneAccesoAObra(db, {
          usuarioId: req.usuario.id,
          empresaId,
          rol: req.usuario.rol,
          obraId: obra_id
        });
        if (!tieneAcceso) {
          return error(res, 'No tienes acceso a esta obra', 403);
        }
      }
      whereClause += ` AND ob.id = ?`;
      paramsBase.push(String(obra_id).trim());
    }

    const qTrim = String(q || '').trim();
    if (qTrim) {
      const likeNombre = `%${qTrim.toLowerCase()}%`;
      const likeCedula = `%${qTrim.replace(/\s+/g, '')}%`;
      whereClause += ` AND (
        LOWER(t.nombre) LIKE ?
        OR LOWER(t.apellido) LIKE ?
        OR LOWER(CONCAT(t.nombre,' ',t.apellido)) LIKE ?
        OR CAST(t.cedula AS CHAR) LIKE ?
      )`;
      paramsBase.push(likeNombre, likeNombre, likeNombre, likeCedula);
    }

    const fromJoin = `
      FROM trabajadores t
      LEFT JOIN subcargos s ON s.id = t.subcargo_id
      LEFT JOIN empresas e ON e.id = t.empresa_id
      LEFT JOIN usuarios u ON u.id = t.usuario_id
      LEFT JOIN asignaciones a ON a.trabajador_id = t.id
        AND a.estado = 'activo'
      LEFT JOIN obras ob ON ob.id = a.obra_id
    `;

    const selectFields = `
      SELECT t.id, t.empresa_id, t.usuario_id, t.nombre, t.apellido, t.tipo_documento, t.cedula,
             t.fecha_nacimiento, t.fecha_ingreso, t.fecha_retiro, t.fecha_examen_ingreso, t.fecha_curso_alturas, t.sexo,
             t.telefono, t.email, t.contacto_emergencia_nombre, t.contacto_emergencia_celular,
             t.subcargo_id, COALESCE(u.rol, t.rol_sistema, 'trabajador') AS rol_sistema,
             t.estado, t.created_at, t.updated_at,
             s.nombre AS subcargo, e.nombre AS empresa, ob.id AS obra_id, ob.nombre AS obra_nombre
    `;

    const countSql = `SELECT COUNT(DISTINCT t.id) AS total ${fromJoin} ${whereClause}`;
    const [[countRow]] = await db.query(countSql, paramsBase);
    const total = Number(countRow?.total) || 0;

    const listSql = `${selectFields}
      ${fromJoin}
      ${whereClause}
      ORDER BY t.nombre ASC, t.apellido ASC
      LIMIT ? OFFSET ?
    `;
    const listParams = [...paramsBase, limitNum, offset];
    const [rows] = await db.query(listSql, listParams);
    const trabajadoresEnriquecidos = rows.map((r) => enriquecerEstadoLaboral(r, hoyIso));

    return success(res, {
      trabajadores: trabajadoresEnriquecidos,
      total,
      page: pageNum,
      limit: limitNum,
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const obtener = async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT t.id, t.empresa_id, t.usuario_id, t.nombre, t.apellido, t.tipo_documento, t.cedula,
             t.fecha_nacimiento, t.fecha_ingreso, t.fecha_retiro, t.fecha_examen_ingreso, t.fecha_curso_alturas, t.sexo,
             t.telefono, t.email, t.contacto_emergencia_nombre, t.contacto_emergencia_celular,
             t.subcargo_id, COALESCE(u.rol, t.rol_sistema, 'trabajador') AS rol_sistema,
             t.estado, t.created_at, t.updated_at,
             s.nombre AS subcargo
      FROM trabajadores t
      LEFT JOIN subcargos s ON s.id = t.subcargo_id
      LEFT JOIN usuarios u ON u.id = t.usuario_id
      WHERE t.id = ? AND t.empresa_id = ?
    `, [req.params.id, req.usuario.empresa_id]);
    if (!rows.length) return error(res, 'Trabajador no encontrado', 404);
    return success(res, enriquecerEstadoLaboral(rows[0]));
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const obtenerNombreEmpresa = async (empresaId, executor = db) => {
  try {
    const [rows] = await executor.query(
      'SELECT nombre FROM empresas WHERE id = ? LIMIT 1',
      [empresaId]
    );
    return rows?.[0]?.nombre || '';
  } catch {
    return '';
  }
};

const crear = async (req, res) => {
  const {
    nombre,
    apellido,
    tipo_documento,
    cedula,
    fecha_nacimiento,
    fecha_ingreso,
    fecha_retiro,
    fecha_examen_ingreso,
    fecha_curso_alturas,
    sexo,
    telefono,
    email,
    contacto_emergencia_nombre,
    contacto_emergencia_celular,
    subcargo_id,
    obra_id,
    rol_sistema,
    password
  } = req.body;
  if (!nombre || !apellido || !cedula) {
    return error(res, 'nombre, apellido y cedula son requeridos');
  }
  const rolFinal = rol_sistema ? String(rol_sistema).trim() : 'trabajador';
  if (!validarDatosTrabajador({
    nombre,
    apellido,
    cedula,
    telefono,
    email,
    tipo_documento,
    sexo,
    fecha_nacimiento,
    fecha_ingreso,
    fecha_retiro,
    fecha_examen_ingreso,
    fecha_curso_alturas,
    requiereFechaIngreso: true,
    contacto_emergencia_nombre,
    contacto_emergencia_celular,
    rol_sistema: rolFinal,
    password,
    requierePasswordAlCrear: false
  }, res)) return;

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const nombreNormalizado = normalizarTitleCase(nombre);
    const apellidoNormalizado = normalizarTitleCase(apellido);
    const tipoDocumentoFinal = tipo_documento || 'CC';
    const fechaNacimientoSanitized = sanitizeOptional(fecha_nacimiento);
    const fechaIngresoSanitized = String(fecha_ingreso).trim().slice(0, 10);
    const fechaRetiroSanitized = sanitizeOptional(
      fecha_retiro ? String(fecha_retiro).trim().slice(0, 10) : ''
    );
    const fechaExamenSanitized = sanitizeOptional(normalizarFechaInput(fecha_examen_ingreso));
    const fechaAlturasSanitized = sanitizeOptional(normalizarFechaInput(fecha_curso_alturas));
    const sexoSanitized = sanitizeOptional(sexo);
    const telefonoSanitized = sanitizeOptional(telefono ? String(telefono).trim() : '');
    const emailSanitized = sanitizeOptional(email ? normalizarEmail(email) : '');
    const contactoNombreSanitized = sanitizeOptional(
      contacto_emergencia_nombre ? normalizarTitleCase(contacto_emergencia_nombre) : ''
    );
    const contactoCelularSanitized = sanitizeOptional(
      contacto_emergencia_celular ? String(contacto_emergencia_celular).trim() : ''
    );
    const subcargoIdSanitized = sanitizeOptional(subcargo_id);
    const obraIdSanitized = sanitizeOptional(obra_id);
    const retirado = esRetiradoEfectivo(fechaRetiroSanitized);
    const estadoFinal = retirado ? 'inactivo' : 'activo';

    let usuarioId = null;
    let passwordTemporalNuevaCuenta = null;

    if (ROLES_PLATAFORMA.includes(rolFinal)) {
      const [existeEmail] = await conn.query(
        'SELECT id FROM usuarios WHERE email = ? LIMIT 1',
        [emailSanitized]
      );
      if (existeEmail.length) {
        await conn.rollback();
        return error(res, 'El email ya está registrado en usuarios', 400);
      }

      const pwdLimpia = password ? String(password).trim() : '';
      const rawPwd = pwdLimpia || crypto.randomBytes(6).toString('hex');
      passwordTemporalNuevaCuenta = rawPwd;
      const passwordHash = await bcrypt.hash(rawPwd, 10);

      const [userRes] = await conn.query(
        `INSERT INTO usuarios (empresa_id, nombre, apellido, email, password_hash, rol, obra_id, cedula, tipo_documento, telefono, estado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.usuario.empresa_id,
          nombreNormalizado,
          apellidoNormalizado,
          emailSanitized,
          passwordHash,
          rolFinal,
          retirado || rolFinal === 'administrador' ? null : obraIdSanitized,
          String(cedula).trim(),
          tipoDocumentoFinal,
          telefonoSanitized,
          estadoFinal
        ]
      );
      usuarioId = userRes.insertId;
      if (!retirado && obraIdSanitized && ROLES_CON_OBRA.has(rolFinal)) {
        await sincronizarResponsableEnObraSiVacio(conn, {
          obraId: obraIdSanitized,
          empresaId: req.usuario.empresa_id,
          usuarioId,
          rol: rolFinal
        });
      }
    }

    const [result] = await conn.query(
      `INSERT INTO trabajadores (empresa_id, usuario_id, nombre, apellido, tipo_documento, cedula, fecha_nacimiento, fecha_ingreso, fecha_retiro, fecha_examen_ingreso, fecha_curso_alturas, sexo, telefono, email, contacto_emergencia_nombre, contacto_emergencia_celular, subcargo_id, rol_sistema, estado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.usuario.empresa_id,
        usuarioId,
        nombreNormalizado,
        apellidoNormalizado,
        tipoDocumentoFinal,
        String(cedula).trim(),
        fechaNacimientoSanitized,
        fechaIngresoSanitized,
        fechaRetiroSanitized,
        fechaExamenSanitized,
        fechaAlturasSanitized,
        sexoSanitized,
        telefonoSanitized,
        emailSanitized,
        contactoNombreSanitized,
        contactoCelularSanitized,
        subcargoIdSanitized,
        rolFinal,
        estadoFinal
      ]
    );

    await asignarObraSiCorresponde({
      trabajadorId: result.insertId,
      obraId: obraIdSanitized,
      retirado,
      fechaRetiro: fechaRetiroSanitized,
      executor: conn
    });
    await conn.commit();

    let mailRes = null;
    if (passwordTemporalNuevaCuenta && emailSanitized && !retirado) {
      const empresaNombre = await obtenerNombreEmpresa(req.usuario.empresa_id);
      mailRes = await enviarCorreoBienvenida({
        email: emailSanitized,
        nombre: nombreNormalizado,
        apellido: apellidoNormalizado,
        empresaNombre,
        rol: rolFinal,
        passwordTemporal: passwordTemporalNuevaCuenta
      });
    }

    if (
      process.env.SKIP_DB_INIT_CHECK !== 'true' &&
      !retirado &&
      (fechaExamenSanitized || fechaAlturasSanitized)
    ) {
      verificarVencimientosSST(req.usuario.empresa_id, {
        trabajadorId: result.insertId
      }).catch((sstErr) => console.error('⚠️ Error evaluando vencimientos SST:', sstErr.message));
    }

    const respuestaCrear = {
      id: result.insertId,
      usuario_id: usuarioId,
      rol_sistema: rolFinal,
      estado: estadoFinal,
      estado_laboral: retirado ? 'retirado' : estadoFinal,
      es_retirado: retirado
    };
    if (mailRes) {
      respuestaCrear.email = emailSanitized;
      respuestaCrear.nombre = nombreNormalizado;
      respuestaCrear.apellido = apellidoNormalizado;
      respuestaCrear.email_enviado = Boolean(mailRes.enviado);
      respuestaCrear.email_error = mailRes.enviado ? null : (mailRes.error || 'No se pudo enviar el correo.');
      respuestaCrear.password_temporal = passwordTemporalNuevaCuenta;
    }

    return success(res, respuestaCrear, 201);
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') return error(res, 'La cédula ya está registrada');
    return error(res, err.message, 500);
  } finally {
    conn.release();
  }
};

const actualizar = async (req, res) => {
  const {
    nombre,
    apellido,
    tipo_documento,
    cedula,
    fecha_nacimiento,
    fecha_ingreso,
    fecha_retiro,
    fecha_examen_ingreso,
    fecha_curso_alturas,
    sexo,
    telefono,
    email,
    contacto_emergencia_nombre,
    contacto_emergencia_celular,
    subcargo_id,
    estado,
    obra_id,
    rol_sistema,
    password
  } = req.body;
  const rolSolicitado = rol_sistema ? String(rol_sistema).trim() : undefined;
  if (!validarDatosTrabajador({
    nombre,
    apellido,
    cedula,
    telefono,
    email,
    tipo_documento,
    sexo,
    fecha_nacimiento,
    fecha_ingreso,
    fecha_retiro,
    fecha_examen_ingreso,
    fecha_curso_alturas,
    requiereFechaIngreso: fecha_ingreso !== undefined,
    contacto_emergencia_nombre,
    contacto_emergencia_celular,
    rol_sistema: rolSolicitado || 'trabajador',
    password,
    requierePasswordAlCrear: false
  }, res)) return;

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const nombreNormalizado = normalizarTitleCase(nombre);
    const apellidoNormalizado = normalizarTitleCase(apellido);
    const tipoDocumentoFinal = tipo_documento || 'CC';
    const fechaNacimientoSanitized = sanitizeOptional(fecha_nacimiento);
    const fechaIngresoSanitized = fecha_ingreso !== undefined
      ? sanitizeOptional(String(fecha_ingreso).trim().slice(0, 10))
      : undefined;
    const fechaRetiroSanitized = fecha_retiro !== undefined
      ? sanitizeOptional(fecha_retiro ? String(fecha_retiro).trim().slice(0, 10) : '')
      : undefined;
    const fechaExamenSanitized = fecha_examen_ingreso !== undefined
      ? sanitizeOptional(normalizarFechaInput(fecha_examen_ingreso))
      : undefined;
    const fechaAlturasSanitized = fecha_curso_alturas !== undefined
      ? sanitizeOptional(normalizarFechaInput(fecha_curso_alturas))
      : undefined;
    const sexoSanitized = sanitizeOptional(sexo);
    const telefonoSanitized = sanitizeOptional(telefono ? String(telefono).trim() : '');
    const emailSanitized = sanitizeOptional(email ? normalizarEmail(email) : '');
    const contactoNombreSanitized = sanitizeOptional(
      contacto_emergencia_nombre ? normalizarTitleCase(contacto_emergencia_nombre) : ''
    );
    const contactoCelularSanitized = sanitizeOptional(
      contacto_emergencia_celular ? String(contacto_emergencia_celular).trim() : ''
    );
    const subcargoIdSanitized = sanitizeOptional(subcargo_id);
    const obraIdSanitized = sanitizeOptional(obra_id);
    const estadoSanitized = (estado || 'activo').toLowerCase();

    const [rows] = await conn.query(
      `SELECT id, estado, usuario_id, rol_sistema, fecha_ingreso, fecha_retiro, fecha_examen_ingreso, fecha_curso_alturas FROM trabajadores WHERE id=? AND empresa_id=? FOR UPDATE`,
      [req.params.id, req.usuario.empresa_id]
    );
    if (!rows.length) {
      await conn.rollback();
      return error(res, 'Trabajador no encontrado', 404);
    }

    const actual = rows[0];
    const fechaIngresoFinal = fechaIngresoSanitized !== undefined ? fechaIngresoSanitized : actual.fecha_ingreso;
    const fechaRetiroFinal = fechaRetiroSanitized !== undefined ? fechaRetiroSanitized : actual.fecha_retiro;
    const fechaExamenFinal = fechaExamenSanitized !== undefined ? fechaExamenSanitized : actual.fecha_examen_ingreso;
    const fechaAlturasFinal = fechaAlturasSanitized !== undefined ? fechaAlturasSanitized : actual.fecha_curso_alturas;
    const retirado = esRetiradoEfectivo(fechaRetiroFinal);
    const eraRetirado = esRetiradoEfectivo(actual.fecha_retiro);

    let estadoFinal;
    if (retirado) {
      estadoFinal = 'inactivo';
    } else if (estado !== undefined && ['activo', 'inactivo'].includes(estadoSanitized)) {
      estadoFinal = estadoSanitized;
    } else if (eraRetirado) {
      estadoFinal = 'activo';
    } else {
      estadoFinal = actual.estado;
    }

    const rolFinal = rolSolicitado || actual.rol_sistema || 'trabajador';
    let usuarioId = actual.usuario_id || null;
    let passwordTemporalParaCorreo = null;
    const esAdminEnSesion = usuarioId != null && Number(usuarioId) === Number(req.usuario.id);
    const estadoUsuarioFinal = retirado && !esAdminEnSesion ? 'inactivo' : estadoFinal;
    const obraUsuarioFinal = retirado || rolFinal === 'administrador' ? null : obraIdSanitized;

    if (ROLES_PLATAFORMA.includes(rolFinal)) {
      const pwdLimpia = password ? String(password).trim() : '';
      if (usuarioId) {
        const [dupEmail] = await conn.query(
          'SELECT id FROM usuarios WHERE email = ? AND id <> ? LIMIT 1',
          [emailSanitized, usuarioId]
        );
        if (dupEmail.length) {
          await conn.rollback();
          return error(res, 'El email ya está registrado en otro usuario', 400);
        }

        if (pwdLimpia) {
          const passwordHash = await bcrypt.hash(pwdLimpia, 10);
          await conn.query(
            `UPDATE usuarios
             SET nombre=?, apellido=?, email=?, rol=?, obra_id=?, estado=?, cedula=?, tipo_documento=?, telefono=?, password_hash=?
             WHERE id=? AND empresa_id=?`,
            [
              nombreNormalizado,
              apellidoNormalizado,
              emailSanitized,
              rolFinal,
              obraUsuarioFinal,
              estadoUsuarioFinal,
              String(cedula).trim(),
              tipoDocumentoFinal,
              telefonoSanitized,
              passwordHash,
              usuarioId,
              req.usuario.empresa_id
            ]
          );
        } else {
          await conn.query(
            `UPDATE usuarios
             SET nombre=?, apellido=?, email=?, rol=?, obra_id=?, estado=?, cedula=?, tipo_documento=?, telefono=?
             WHERE id=? AND empresa_id=?`,
            [
              nombreNormalizado,
              apellidoNormalizado,
              emailSanitized,
              rolFinal,
              obraUsuarioFinal,
              estadoUsuarioFinal,
              String(cedula).trim(),
              tipoDocumentoFinal,
              telefonoSanitized,
              usuarioId,
              req.usuario.empresa_id
            ]
          );
        }
      } else {
        const [existeEmail] = await conn.query(
          'SELECT id FROM usuarios WHERE email = ? LIMIT 1',
          [emailSanitized]
        );
        if (existeEmail.length) {
          await conn.rollback();
          return error(res, 'El email ya está registrado en usuarios', 400);
        }
        const rawPwd = pwdLimpia || crypto.randomBytes(6).toString('hex');
        passwordTemporalParaCorreo = rawPwd;
        const passwordHash = await bcrypt.hash(rawPwd, 10);
        const [userRes] = await conn.query(
          `INSERT INTO usuarios (empresa_id, nombre, apellido, email, password_hash, rol, obra_id, cedula, tipo_documento, telefono, estado)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            req.usuario.empresa_id,
            nombreNormalizado,
            apellidoNormalizado,
            emailSanitized,
            passwordHash,
            rolFinal,
            obraUsuarioFinal,
            String(cedula).trim(),
            tipoDocumentoFinal,
            telefonoSanitized,
            estadoUsuarioFinal
          ]
        );
        usuarioId = userRes.insertId;
      }
      if (!retirado && obraUsuarioFinal && usuarioId && ROLES_CON_OBRA.has(rolFinal)) {
        await sincronizarResponsableEnObraSiVacio(conn, {
          obraId: obraUsuarioFinal,
          empresaId: req.usuario.empresa_id,
          usuarioId,
          rol: rolFinal
        });
      }
    } else if (usuarioId) {
      // Si pasa a 'trabajador' sin acceso al sistema, desvincular y remover/desactivar usuario
      const oldUserId = usuarioId;
      usuarioId = null;
      await conn.query(
        `UPDATE trabajadores SET usuario_id = NULL, rol_sistema = 'trabajador' WHERE id = ? AND empresa_id = ?`,
        [req.params.id, req.usuario.empresa_id]
      );
      try {
        await conn.query(
          `DELETE FROM usuarios WHERE id = ? AND empresa_id = ?`,
          [oldUserId, req.usuario.empresa_id]
        );
      } catch (delErr) {
        if (delErr.code === 'ER_ROW_IS_REFERENCED_2') {
          await conn.query(
            `UPDATE usuarios SET estado = 'inactivo', obra_id = NULL WHERE id = ? AND empresa_id = ?`,
            [oldUserId, req.usuario.empresa_id]
          );
        } else {
          throw delErr;
        }
      }
    }

    const [result] = await conn.query(
      `UPDATE trabajadores SET usuario_id=?, nombre=?, apellido=?, tipo_documento=?, cedula=?, fecha_nacimiento=?, fecha_ingreso=?, fecha_retiro=?, fecha_examen_ingreso=?, fecha_curso_alturas=?, sexo=?, telefono=?, email=?, contacto_emergencia_nombre=?, contacto_emergencia_celular=?, subcargo_id=?, rol_sistema=?, estado=?
       WHERE id=? AND empresa_id=?`,
      [
        usuarioId,
        nombreNormalizado,
        apellidoNormalizado,
        tipoDocumentoFinal,
        String(cedula).trim(),
        fechaNacimientoSanitized,
        fechaIngresoFinal,
        fechaRetiroFinal,
        fechaExamenFinal,
        fechaAlturasFinal,
        sexoSanitized,
        telefonoSanitized,
        emailSanitized,
        contactoNombreSanitized,
        contactoCelularSanitized,
        subcargoIdSanitized,
        rolFinal,
        estadoFinal,
        req.params.id,
        req.usuario.empresa_id
      ]
    );
    if (!result.affectedRows) {
      await conn.rollback();
      return error(res, 'Trabajador no encontrado', 404);
    }
    await asignarObraSiCorresponde({
      trabajadorId: req.params.id,
      obraId: obraIdSanitized,
      retirado,
      fechaRetiro: fechaRetiroFinal,
      executor: conn
    });
    await conn.commit();

    let mailRes = null;
    if (passwordTemporalParaCorreo && emailSanitized && !retirado) {
      const empresaNombre = await obtenerNombreEmpresa(req.usuario.empresa_id);
      mailRes = await enviarCorreoBienvenida({
        email: emailSanitized,
        nombre: nombreNormalizado,
        apellido: apellidoNormalizado,
        empresaNombre,
        rol: rolFinal,
        passwordTemporal: passwordTemporalParaCorreo
      });
    }

    if (
      process.env.SKIP_DB_INIT_CHECK !== 'true' &&
      (fechaExamenFinal || fechaAlturasFinal)
    ) {
      verificarVencimientosSST(req.usuario.empresa_id, {
        trabajadorId: Number(req.params.id)
      }).catch((sstErr) => console.error('⚠️ Error evaluando vencimientos SST:', sstErr.message));
    }

    try {
      const nombreEditor = await obtenerNombreCompleto(req.usuario, 'Inspector');
      const [admins] = await db.query(
        `SELECT id FROM usuarios WHERE rol = 'administrador' AND empresa_id = ?`,
        [req.usuario.empresa_id]
      );

      for (const admin of admins) {
        await crearNotificacion({
          empresa_id: req.usuario.empresa_id,
          usuario_destino_id: admin.id,
          usuario_origen_id: req.usuario.id,
          tipo: 'trabajador_editado',
          titulo: 'Trabajador editado',
          mensaje: `El inspector ${nombreEditor} editó al trabajador ${nombre} ${apellido}`,
          referencia_id: parseInt(req.params.id),
          referencia_tabla: 'trabajadores'
        });
      }
    } catch (notifErr) {
      console.error(notifErr);
    }

    const respuestaActualizar = { mensaje: 'Actualizado correctamente' };
    if (mailRes) {
      respuestaActualizar.email = emailSanitized;
      respuestaActualizar.nombre = nombreNormalizado;
      respuestaActualizar.apellido = apellidoNormalizado;
      respuestaActualizar.rol_sistema = rolFinal;
      respuestaActualizar.email_enviado = Boolean(mailRes.enviado);
      respuestaActualizar.email_error = mailRes.enviado ? null : (mailRes.error || 'No se pudo enviar el correo.');
      respuestaActualizar.password_temporal = passwordTemporalParaCorreo;
    }

    return success(res, respuestaActualizar);
  } catch (err) {
    await conn.rollback();
    return error(res, err.message, 500);
  } finally {
    conn.release();
  }
};

const cambiarEstado = async (req, res) => {
  const { estado } = req.body;
  if (!['activo', 'inactivo'].includes(estado)) {
    return error(res, 'Estado inválido');
  }
  try {
    await db.query(
      `UPDATE trabajadores SET estado=? WHERE id=? AND empresa_id=?`,
      [estado, req.params.id, req.usuario.empresa_id]
    );
    return success(res, { mensaje: 'Estado actualizado' });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const buscarPorCedula = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT t.*, s.nombre AS subcargo FROM trabajadores t
       LEFT JOIN subcargos s ON s.id = t.subcargo_id
       WHERE t.cedula = ? AND t.empresa_id = ?`,
      [req.params.cedula, req.usuario.empresa_id]
    );
    if (!rows.length) return error(res, 'Trabajador no encontrado', 404);
    return success(res, rows[0]);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const guardarDescriptor = async (req, res) => {
  const { descriptor } = req.body;
  if (!descriptor || !Array.isArray(descriptor)) {
    return error(res, 'Descriptor facial inválido', 400);
  }
  try {
    const [rows] = await db.query(
      `SELECT id FROM trabajadores WHERE id = ? AND empresa_id = ?`,
      [req.params.id, req.usuario.empresa_id]
    );
    if (!rows.length) return error(res, 'Trabajador no encontrado', 404);
    await db.query(
      `UPDATE trabajadores SET descriptor_facial = ? WHERE id = ?`,
      [JSON.stringify(descriptor), req.params.id]
    );
    return success(res, { mensaje: 'Descriptor facial guardado' });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const identificarPorDescriptor = async (req, res) => {
  const { descriptor } = req.body;
  if (!descriptor || !Array.isArray(descriptor)) {
    return error(res, 'Descriptor facial inválido', 400);
  }
  try {
    const [rows] = await db.query(
      `SELECT id, nombre, apellido, cedula, descriptor_facial FROM trabajadores 
       WHERE empresa_id = ? AND estado = 'activo' AND descriptor_facial IS NOT NULL`,
      [req.usuario.empresa_id]
    );
    if (!rows.length) return error(res, 'No hay trabajadores con rostro registrado', 404);

    let mejorCoincidencia = null;
    let menorDistancia = Infinity;

    for (const trabajador of rows) {
      const descriptorBD = JSON.parse(trabajador.descriptor_facial);
      const distancia = Math.sqrt(
        descriptor.reduce((sum, val, i) => sum + Math.pow(val - descriptorBD[i], 2), 0)
      );
      if (distancia < menorDistancia) {
        menorDistancia = distancia;
        mejorCoincidencia = trabajador;
      }
    }

    if (menorDistancia > 0.6) {
      return error(res, 'Rostro no reconocido', 404);
    }

    return success(res, {
      trabajador: {
        id: mejorCoincidencia.id,
        nombre: mejorCoincidencia.nombre,
        apellido: mejorCoincidencia.apellido,
        cedula: mejorCoincidencia.cedula
      },
      distancia: menorDistancia
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const descargarPlantilla = async (req, res) => {
  try {
    const workbook = await construirPlantillaWorkbook();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="plantilla_trabajadores.xlsx"'
    );
    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const exportarExcel = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede exportar la base de datos de personal.', 403);
  }

  try {
    const empresaId = req.usuario.empresa_id;
    const { estado, obra_id, busqueda, q } = req.query || {};
    const hoyIso = fechaActualColombiaIso();

    let whereClause = 'WHERE t.empresa_id = ?';
    const params = [empresaId];

    if (estado === 'activo') {
      whereClause += ` AND t.estado = 'activo' AND (t.fecha_retiro IS NULL OR t.fecha_retiro > ?)`;
      params.push(hoyIso);
    } else if (estado === 'inactivo') {
      whereClause += ` AND t.estado = 'inactivo' AND (t.fecha_retiro IS NULL OR t.fecha_retiro > ?)`;
      params.push(hoyIso);
    } else if (estado === 'retirado') {
      whereClause += ' AND t.fecha_retiro IS NOT NULL AND t.fecha_retiro <= ?';
      params.push(hoyIso);
    }

    if (obra_id) {
      whereClause += ' AND ob.id = ?';
      params.push(String(obra_id).trim());
    }

    const termino = String(busqueda ?? q ?? '').trim();
    if (termino) {
      const likeNombre = `%${termino.toLowerCase()}%`;
      const likeCedula = `%${termino.replace(/\s+/g, '')}%`;
      whereClause += ` AND (
        LOWER(t.nombre) LIKE ?
        OR LOWER(t.apellido) LIKE ?
        OR LOWER(CONCAT(t.nombre, ' ', t.apellido)) LIKE ?
        OR CAST(t.cedula AS CHAR) LIKE ?
      )`;
      params.push(likeNombre, likeNombre, likeNombre, likeCedula);
    }

    const sql = `
      SELECT t.nombre,
             t.apellido,
             t.tipo_documento,
             t.cedula,
             t.fecha_nacimiento,
             t.fecha_ingreso,
             t.fecha_retiro,
             t.fecha_examen_ingreso,
             t.fecha_curso_alturas,
             t.sexo,
             t.telefono,
             t.email,
             t.contacto_emergencia_nombre,
             t.contacto_emergencia_celular,
             COALESCE(u.rol, t.rol_sistema, 'trabajador') AS rol_sistema,
             s.nombre AS subcargo,
             ob.nombre AS obra_nombre,
             ob.codigo AS obra_codigo
      FROM trabajadores t
      LEFT JOIN subcargos s ON s.id = t.subcargo_id
      LEFT JOIN usuarios u ON u.id = t.usuario_id
      LEFT JOIN (
        SELECT a1.trabajador_id, a1.obra_id
        FROM asignaciones a1
        INNER JOIN (
          SELECT trabajador_id, MAX(id) AS max_id
          FROM asignaciones
          WHERE estado = 'activo'
          GROUP BY trabajador_id
        ) a2 ON a2.max_id = a1.id
      ) a ON a.trabajador_id = t.id
      LEFT JOIN obras ob ON ob.id = a.obra_id
      ${whereClause}
      ORDER BY t.nombre ASC, t.apellido ASC, t.id ASC
    `;

    const [rows] = await db.query(sql, params);
    const workbook = await generarExcelTrabajadores(rows);
    const fechaArchivo = fechaActualColombiaIso();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="base-datos-personal-${fechaArchivo}.xlsx"`
    );

    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const importarExcel = async (req, res) => {
  if (!req.file || !req.file.buffer) {
    return error(res, 'Debes adjuntar un archivo Excel (.xlsx).', 400);
  }

  const parsed = await parsearYValidarPlantilla(req.file.buffer);
  if (!parsed.ok) {
    return error(res, parsed.message, 400);
  }

  const empresaId = req.usuario.empresa_id;
  const errores = [];
  const cedulasVistas = new Set();
  const correosPendientes = [];
  let importados = 0;

  let conn;
  try {
    conn = await db.getConnection();

    const [subcargosRows] = await conn.query('SELECT id, nombre FROM subcargos WHERE estado = 1');
    const subcargoMap = new Map(
      subcargosRows.map((s) => [String(s.nombre || '').trim().toLowerCase(), s.id])
    );

    const [obrasRows] = await conn.query(
      'SELECT id, codigo, nombre FROM obras WHERE empresa_id = ?',
      [empresaId]
    );
    const obraMap = new Map();
    for (const o of obrasRows) {
      if (o.codigo) obraMap.set(String(o.codigo).trim().toLowerCase(), o.id);
      if (o.nombre) obraMap.set(String(o.nombre).trim().toLowerCase(), o.id);
    }

    // Consultas batch previas en una sola conexión para evitar N+1 y timeouts con 350+ filas
    const [cedulasDbRows] = await conn.query(
      'SELECT cedula FROM trabajadores WHERE empresa_id = ?',
      [empresaId]
    );
    const cedulasExistentes = new Set(
      cedulasDbRows.map((r) => String(r.cedula || '').trim()).filter(Boolean)
    );

    const [emailsDbRows] = await conn.query(
      'SELECT LOWER(TRIM(email)) AS email FROM usuarios WHERE email IS NOT NULL'
    );
    const emailsExistentes = new Set(
      emailsDbRows.map((r) => r.email).filter(Boolean)
    );

    for (const fila of parsed.filas) {
      const nFila = fila._fila;
      const rolFinal = fila.rol ? String(fila.rol).trim() : 'trabajador';
      const tipoDocFinal = fila.tipo_documento || 'CC';
      const cedulaLimpia = String(fila.cedula || '').trim();

      const errMsg = validarCamposTrabajador({
        nombre: fila.nombre,
        apellido: fila.apellido,
        cedula: cedulaLimpia,
        telefono: fila.telefono,
        email: fila.email,
        tipo_documento: tipoDocFinal,
        sexo: fila.sexo,
        fecha_nacimiento: fila.fecha_nacimiento,
        fecha_ingreso: fila.fecha_ingreso,
        fecha_retiro: fila.fecha_retiro,
        fecha_examen_ingreso: fila.fecha_examen_ingreso,
        fecha_curso_alturas: fila.fecha_curso_alturas,
        requiereFechaIngreso: true,
        contacto_emergencia_nombre: fila.contacto_emergencia_nombre,
        contacto_emergencia_celular: fila.contacto_emergencia_celular,
        rol_sistema: rolFinal,
        password: '',
        requierePasswordAlCrear: false
      });

      if (errMsg) {
        errores.push({ fila: nFila, cedula: cedulaLimpia || '—', motivo: errMsg });
        continue;
      }

      if (cedulasVistas.has(cedulaLimpia)) {
        errores.push({
          fila: nFila,
          cedula: cedulaLimpia,
          motivo: 'Cédula duplicada dentro del mismo archivo Excel.'
        });
        continue;
      }
      cedulasVistas.add(cedulaLimpia);

      if (cedulasExistentes.has(cedulaLimpia)) {
        errores.push({
          fila: nFila,
          cedula: cedulaLimpia,
          motivo: 'La cédula ya está registrada en la empresa.'
        });
        continue;
      }

      let subcargoId = null;
      if (fila.cargo) {
        const foundSubcargo = subcargoMap.get(fila.cargo.toLowerCase());
        if (!foundSubcargo) {
          errores.push({
            fila: nFila,
            cedula: cedulaLimpia,
            motivo: `El cargo "${fila.cargo}" no existe en el catálogo.`
          });
          continue;
        }
        subcargoId = foundSubcargo;
      }

      let obraId = null;
      if (fila.obra) {
        const foundObra = obraMap.get(fila.obra.toLowerCase());
        if (!foundObra) {
          errores.push({
            fila: nFila,
            cedula: cedulaLimpia,
            motivo: `La obra "${fila.obra}" no existe en tu empresa.`
          });
          continue;
        }
        obraId = foundObra;
      }

      const nombreNormalizado = normalizarTitleCase(fila.nombre);
      const apellidoNormalizado = normalizarTitleCase(fila.apellido);
      const contactoNombreNormalizado = sanitizeOptional(
        fila.contacto_emergencia_nombre ? normalizarTitleCase(fila.contacto_emergencia_nombre) : ''
      );
      const emailSanitized = sanitizeOptional(fila.email ? normalizarEmail(fila.email) : '');
      const emailLower = emailSanitized || '';
      if (ROLES_PLATAFORMA.includes(rolFinal) && emailsExistentes.has(emailLower)) {
        errores.push({
          fila: nFila,
          cedula: cedulaLimpia,
          motivo: `El correo ${emailSanitized} ya está registrado en usuarios.`
        });
        continue;
      }

      const telefonoSanitized = sanitizeOptional(fila.telefono);
      const fechaRetiroSanitized = sanitizeOptional(
        fila.fecha_retiro ? String(fila.fecha_retiro).trim().slice(0, 10) : ''
      );
      const retirado = esRetiradoEfectivo(fechaRetiroSanitized);
      const estadoFinal = retirado ? 'inactivo' : 'activo';
      let usuarioId = null;
      let passwordTemporalParaCorreo = null;

      try {
        await conn.beginTransaction();

        if (ROLES_PLATAFORMA.includes(rolFinal)) {
          passwordTemporalParaCorreo = crypto.randomBytes(6).toString('hex');
          const passwordHash = await bcrypt.hash(passwordTemporalParaCorreo, 10);
          const [userRes] = await conn.query(
            `INSERT INTO usuarios (empresa_id, nombre, apellido, email, password_hash, rol, obra_id, cedula, tipo_documento, telefono, estado)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              empresaId,
              nombreNormalizado,
              apellidoNormalizado,
              emailSanitized,
              passwordHash,
              rolFinal,
              retirado || rolFinal === 'administrador' ? null : obraId,
              cedulaLimpia,
              tipoDocFinal,
              telefonoSanitized,
              estadoFinal
            ]
          );
          usuarioId = userRes.insertId;
          if (!retirado && obraId && ROLES_CON_OBRA.has(rolFinal)) {
            await sincronizarResponsableEnObraSiVacio(conn, {
              obraId,
              empresaId,
              usuarioId,
              rol: rolFinal
            });
          }
        }

        const [trabRes] = await conn.query(
          `INSERT INTO trabajadores (empresa_id, usuario_id, nombre, apellido, tipo_documento, cedula, fecha_nacimiento, fecha_ingreso, fecha_retiro, fecha_examen_ingreso, fecha_curso_alturas, sexo, telefono, email, contacto_emergencia_nombre, contacto_emergencia_celular, subcargo_id, rol_sistema, estado)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            empresaId,
            usuarioId,
            nombreNormalizado,
            apellidoNormalizado,
            tipoDocFinal,
            cedulaLimpia,
            sanitizeOptional(fila.fecha_nacimiento),
            String(fila.fecha_ingreso).trim().slice(0, 10),
            fechaRetiroSanitized,
            sanitizeOptional(normalizarFechaInput(fila.fecha_examen_ingreso)),
            sanitizeOptional(normalizarFechaInput(fila.fecha_curso_alturas)),
            sanitizeOptional(fila.sexo),
            telefonoSanitized,
            emailSanitized,
            contactoNombreNormalizado,
            sanitizeOptional(fila.contacto_emergencia_celular),
            subcargoId,
            rolFinal,
            estadoFinal
          ]
        );

        if (obraId) {
          if (retirado) {
            await conn.query(
              `INSERT INTO asignaciones (trabajador_id, obra_id, fecha_asignacion, fecha_retiro, estado)
               VALUES (?, ?, CURDATE(), ?, 'retirado')`,
              [trabRes.insertId, obraId, fechaRetiroSanitized]
            );
          } else {
            await conn.query(
              `INSERT INTO asignaciones (trabajador_id, obra_id, fecha_asignacion, estado)
               VALUES (?, ?, CURDATE(), 'activo')`,
              [trabRes.insertId, obraId]
            );
          }
        }

        await conn.commit();
        importados++;
        cedulasExistentes.add(cedulaLimpia);
        if (emailLower && ROLES_PLATAFORMA.includes(rolFinal)) {
          emailsExistentes.add(emailLower);
        }
        if (passwordTemporalParaCorreo && emailSanitized && !retirado) {
          correosPendientes.push({
            email: emailSanitized,
            nombre: nombreNormalizado,
            apellido: apellidoNormalizado,
            passwordTemporal: passwordTemporalParaCorreo
          });
        }
      } catch (rowErr) {
        await conn.rollback();
        errores.push({
          fila: nFila,
          cedula: cedulaLimpia,
          motivo: rowErr.code === 'ER_DUP_ENTRY' ? 'Registro duplicado en base de datos.' : rowErr.message
        });
      }
    }

    for (const mail of correosPendientes) {
      enviarCorreoBienvenida(mail).catch(console.error);
    }

    if (process.env.SKIP_DB_INIT_CHECK !== 'true' && importados > 0) {
      verificarVencimientosSST(empresaId).catch((sstErr) =>
        console.error('⚠️ Error evaluando vencimientos SST tras importación:', sstErr.message)
      );
    }

    return success(res, {
      total_filas: parsed.filas.length,
      importados,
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
    return error(res, 'Solo el administrador puede eliminar trabajadores.', 403);
  }

  const empresaId = req.usuario.empresa_id;
  const trabajadorId = Number(req.params.id);
  if (!Number.isInteger(trabajadorId) || trabajadorId <= 0) {
    return error(res, 'ID de trabajador inválido.', 400);
  }

  let conn;
  try {
    conn = await db.getConnection();
    await conn.beginTransaction();

    const [rows] = await conn.query(
      `SELECT id, nombre, apellido, cedula, usuario_id
       FROM trabajadores
       WHERE id = ? AND empresa_id = ?
       FOR UPDATE`,
      [trabajadorId, empresaId]
    );
    if (!rows.length) {
      await conn.rollback();
      return error(res, 'Trabajador no encontrado', 404);
    }

    const trab = rows[0];
    if (trab.usuario_id && Number(trab.usuario_id) === Number(req.usuario.id)) {
      await conn.rollback();
      return error(res, 'No puedes eliminar tu propio registro de administrador.', 400);
    }

    // 1. Limpiar tablas hijas referenciando al trabajador en orden seguro
    try {
      await conn.query(
        `DELETE FROM alertas_vencimiento_sst WHERE trabajador_id = ? AND empresa_id = ?`,
        [trabajadorId, empresaId]
      );
    } catch (alertaErr) {
      if (alertaErr.code !== 'ER_NO_SUCH_TABLE') throw alertaErr;
    }

    await conn.query(
      `DELETE FROM registros_asistencia WHERE trabajador_id = ?`,
      [trabajadorId]
    );
    await conn.query(
      `DELETE FROM documentos_trabajador WHERE trabajador_id = ? AND empresa_id = ?`,
      [trabajadorId, empresaId]
    );
    await conn.query(
      `DELETE FROM novedades WHERE trabajador_id = ? AND empresa_id = ?`,
      [trabajadorId, empresaId]
    );
    await conn.query(
      `DELETE FROM traspasos WHERE trabajador_id = ? AND empresa_id = ?`,
      [trabajadorId, empresaId]
    );
    await conn.query(
      `DELETE FROM asignaciones WHERE trabajador_id = ?`,
      [trabajadorId]
    );

    // 2. Eliminar registro del trabajador
    const [delRes] = await conn.query(
      `DELETE FROM trabajadores WHERE id = ? AND empresa_id = ?`,
      [trabajadorId, empresaId]
    );
    if (!delRes.affectedRows) {
      await conn.rollback();
      return error(res, 'Trabajador no encontrado', 404);
    }

    // 3. Si tenía cuenta de usuario vinculada, eliminarla o desactivarla si tiene historial referenciado
    if (trab.usuario_id) {
      try {
        await conn.query(
          `DELETE FROM usuarios WHERE id = ? AND empresa_id = ?`,
          [trab.usuario_id, empresaId]
        );
      } catch (delUserErr) {
        if (delUserErr.code === 'ER_ROW_IS_REFERENCED_2') {
          await conn.query(
            `UPDATE usuarios SET estado = 'inactivo', obra_id = NULL WHERE id = ? AND empresa_id = ?`,
            [trab.usuario_id, empresaId]
          );
        } else {
          throw delUserErr;
        }
      }
    }

    await conn.commit();

    if (process.env.SKIP_DB_INIT_CHECK !== 'true') {
      registrarAuditoria({
        usuario_id: req.usuario.id,
        entidad: 'trabajadores',
        accion: 'ELIMINAR',
        descripcion: `Trabajador eliminado: ${trab.nombre} ${trab.apellido} (CC ${trab.cedula})`,
        ip: req.ip
      }).catch(() => {});
    }

    return success(res, {
      id: trab.id,
      cedula: trab.cedula,
      mensaje: `Trabajador "${trab.nombre} ${trab.apellido}" eliminado correctamente`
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

const actualizarFechasSST = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede actualizar las fechas SST.', 403);
  }

  const empresaId = req.usuario.empresa_id;
  const trabajadorId = Number(req.params.id);
  if (!Number.isInteger(trabajadorId) || trabajadorId <= 0) {
    return error(res, 'ID de trabajador inválido.', 400);
  }

  const rawExamen = req.body?.fecha_examen_ingreso;
  const rawAlturas = req.body?.fecha_curso_alturas;

  const examenStr = rawExamen == null ? '' : String(rawExamen).trim();
  const alturasStr = rawAlturas == null ? '' : String(rawAlturas).trim();

  if (examenStr && !esFechaValidaIso(examenStr)) {
    return error(res, 'La fecha de examen de ingreso debe tener formato válido YYYY-MM-DD.', 400);
  }
  if (alturasStr && !esFechaValidaIso(alturasStr)) {
    return error(res, 'La fecha de curso de alturas debe tener formato válido YYYY-MM-DD.', 400);
  }

  const fechaExamenFinal = examenStr || null;
  const fechaAlturasFinal = alturasStr || null;

  try {
    const [result] = await db.query(
      `UPDATE trabajadores
       SET fecha_examen_ingreso = ?, fecha_curso_alturas = ?
       WHERE id = ? AND empresa_id = ?`,
      [fechaExamenFinal, fechaAlturasFinal, trabajadorId, empresaId]
    );
    if (!result.affectedRows) {
      return error(res, 'Trabajador no encontrado', 404);
    }

    if (process.env.SKIP_DB_INIT_CHECK !== 'true') {
      verificarVencimientosSST(empresaId, { trabajadorId }).catch((sstErr) => {
        console.error('⚠️ Error evaluando vencimientos SST al actualizar fechas:', sstErr.message);
      });
    }

    return success(res, {
      id: trabajadorId,
      fecha_examen_ingreso: fechaExamenFinal,
      fecha_curso_alturas: fechaAlturasFinal,
      mensaje: 'Fechas SST actualizadas correctamente'
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

module.exports = {
  listar,
  obtener,
  crear,
  actualizar,
  actualizarFechasSST,
  cambiarEstado,
  eliminar,
  buscarPorCedula,
  guardarDescriptor,
  identificarPorDescriptor,
  descargarPlantilla,
  exportarExcel,
  importarExcel
};
