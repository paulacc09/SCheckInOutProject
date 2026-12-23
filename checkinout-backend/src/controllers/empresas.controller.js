const db = require('../config/db');
const bcrypt = require('bcryptjs');
const { success, error } = require('../utils/response');
const {
  DEFAULT_VIGENCIA_EXAMEN_MESES,
  DEFAULT_VIGENCIA_ALTURAS_MESES,
  DEFAULT_DIAS_AVISO_SST,
  verificarVencimientosSST
} = require('../services/vencimientosSst.service');
const { normalizarTitleCase, normalizarEmail } = require('../utils/texto');

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const nitRegex = /^[0-9-]{5,}$/;
const passwordRegex = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;

const registrar = async (req, res) => {
  const { empresa = {}, admin = {} } = req.body;
  const {
    nombre,
    nit,
    telefono: empresaTelefono,
    email: empresaEmail,
    direccion,
    representante_legal
  } = empresa;
  const {
    nombre: adminNombre,
    apellido: adminApellido,
    email: adminEmail,
    password: adminPassword,
    cedula: adminCedula,
    telefono: adminTelefono
  } = admin;

  const nombreEmpresaLimpio = normalizarTitleCase(nombre || '');
  const nitLimpio = String(nit || '').trim();
  const empresaEmailLimpio = empresaEmail ? normalizarEmail(empresaEmail) : null;
  const direccionLimpia = direccion ? normalizarTitleCase(direccion) : null;
  const representanteLegalLimpio = representante_legal ? normalizarTitleCase(representante_legal) : null;
  const adminNombreLimpio = normalizarTitleCase(adminNombre || '');
  const adminApellidoLimpio = normalizarTitleCase(adminApellido || '');
  const adminEmailLimpio = normalizarEmail(adminEmail || '');
  const adminPasswordLimpio = String(adminPassword || '');

  if (!nombreEmpresaLimpio || nombreEmpresaLimpio.length < 3) {
    return error(res, 'El nombre de la empresa es requerido y debe tener mínimo 3 caracteres.', 400);
  }
  if (!nitLimpio || !nitRegex.test(nitLimpio)) {
    return error(res, 'El NIT es requerido, debe tener mínimo 5 caracteres y solo contener números y guiones.', 400);
  }
  if (!adminNombreLimpio || adminNombreLimpio.length < 2) {
    return error(res, 'El nombre del administrador es requerido y debe tener mínimo 2 caracteres.', 400);
  }
  if (!adminApellidoLimpio || adminApellidoLimpio.length < 2) {
    return error(res, 'El apellido del administrador es requerido y debe tener mínimo 2 caracteres.', 400);
  }
  if (!adminEmailLimpio || !emailRegex.test(adminEmailLimpio)) {
    return error(res, 'El email del administrador es requerido y debe tener un formato válido.', 400);
  }
  if (!adminPasswordLimpio || !passwordRegex.test(adminPasswordLimpio)) {
    return error(res, 'La contraseña del administrador es requerida, debe tener mínimo 8 caracteres y contener al menos una letra y un número.', 400);
  }

  let conn;
  try {
    const [empresaExiste] = await db.query(
      `SELECT id FROM empresas WHERE nit = ? LIMIT 1`,
      [nitLimpio]
    );
    if (empresaExiste.length) {
      return error(res, 'El NIT de la empresa ya está registrado.', 400);
    }

    const [adminExiste] = await db.query(
      `SELECT id FROM usuarios WHERE email = ? LIMIT 1`,
      [adminEmailLimpio]
    );
    if (adminExiste.length) {
      return error(res, 'El email del administrador ya está registrado.', 400);
    }

    conn = await db.getConnection();
    await conn.beginTransaction();

    const [empresaResult] = await conn.query(
      `INSERT INTO empresas (nombre, nit, telefono, email, direccion, representante_legal)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        nombreEmpresaLimpio,
        nitLimpio,
        empresaTelefono || null,
        empresaEmailLimpio,
        direccionLimpia,
        representanteLegalLimpio
      ]
    );

    const passwordHash = await bcrypt.hash(adminPasswordLimpio, 10);

    const [usuarioResult] = await conn.query(
      `INSERT INTO usuarios (empresa_id, nombre, apellido, email, password_hash, cedula, telefono, rol)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'administrador')`,
      [
        empresaResult.insertId,
        adminNombreLimpio,
        adminApellidoLimpio,
        adminEmailLimpio,
        passwordHash,
        adminCedula || null,
        adminTelefono || null
      ]
    );

    await conn.commit();

    return success(res, {
      empresa_id: empresaResult.insertId,
      usuario_id: usuarioResult.insertId,
      mensaje: 'Empresa y administrador registrados correctamente.'
    }, 201);
  } catch (err) {
    if (conn) await conn.rollback();
    return error(res, err.message, 500);
  } finally {
    if (conn) conn.release();
  }
};

const obtenerNotificaciones = async (req, res) => {
  const empresaId = req.usuario.empresa_id;
  if (!empresaId) return error(res, 'empresa_id no disponible', 400);

  try {
    const [rows] = await db.query(
      `SELECT notif_ausencias, notif_dispositivos, notif_reportes, notif_novedades, notif_biometria
       FROM empresas WHERE id = ? LIMIT 1`,
      [empresaId]
    );
    if (!rows.length) return error(res, 'Empresa no encontrada', 404);

    const r = rows[0];
    return success(res, {
      ausencias: !!r.notif_ausencias,
      dispositivos: !!r.notif_dispositivos,
      reportes: !!r.notif_reportes,
      novedades: !!r.notif_novedades,
      biometria: !!r.notif_biometria,
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const actualizarNotificaciones = async (req, res) => {
  const empresaId = req.usuario.empresa_id;
  if (!empresaId) return error(res, 'empresa_id no disponible', 400);

  const b = req.body || {};
  const map = {
    notif_ausencias: b.notif_ausencias !== undefined ? b.notif_ausencias : b.ausencias,
    notif_dispositivos: b.notif_dispositivos !== undefined ? b.notif_dispositivos : b.dispositivos,
    notif_reportes: b.notif_reportes !== undefined ? b.notif_reportes : b.reportes,
    notif_novedades: b.notif_novedades !== undefined ? b.notif_novedades : b.novedades,
    notif_biometria: b.notif_biometria !== undefined ? b.notif_biometria : b.biometria,
  };

  const fields = [];
  const params = [];
  for (const [col, val] of Object.entries(map)) {
    if (val !== undefined) {
      fields.push(`${col} = ?`);
      params.push(val ? 1 : 0);
    }
  }

  if (fields.length === 0) {
    return error(res, 'No se proporcionaron valores de notificación para actualizar', 400);
  }

  try {
    params.push(empresaId);
    await db.query(
      `UPDATE empresas SET ${fields.join(', ')} WHERE id = ?`,
      params
    );

    const [rows] = await db.query(
      `SELECT notif_ausencias, notif_dispositivos, notif_reportes, notif_novedades, notif_biometria
       FROM empresas WHERE id = ? LIMIT 1`,
      [empresaId]
    );

    const r = rows[0] || {};
    return success(res, {
      ausencias: !!r.notif_ausencias,
      dispositivos: !!r.notif_dispositivos,
      reportes: !!r.notif_reportes,
      novedades: !!r.notif_novedades,
      biometria: !!r.notif_biometria,
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const parseEnteroEstricto = (val) => {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  if (typeof val === 'number') {
    return Number.isInteger(val) ? val : null;
  }
  const str = String(val).trim();
  if (!/^-?\d+$/.test(str)) return null;
  const num = Number(str);
  return Number.isSafeInteger(num) ? num : null;
};

const obtenerVigenciasSST = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede consultar la configuración de vigencias SST.', 403);
  }
  const empresaId = req.usuario.empresa_id;
  if (!empresaId) return error(res, 'empresa_id no disponible', 400);

  try {
    const [rows] = await db.query(
      `SELECT vigencia_examen_ingreso_meses,
              vigencia_curso_alturas_meses,
              dias_aviso_vencimiento_sst
       FROM empresas
       WHERE id = ?
       LIMIT 1`,
      [empresaId]
    );
    if (!rows.length) return error(res, 'Empresa no encontrada', 404);

    const r = rows[0];
    return success(res, {
      vigencia_examen_ingreso_meses: Number(r.vigencia_examen_ingreso_meses ?? DEFAULT_VIGENCIA_EXAMEN_MESES),
      vigencia_curso_alturas_meses: Number(r.vigencia_curso_alturas_meses ?? DEFAULT_VIGENCIA_ALTURAS_MESES),
      dias_aviso_vencimiento_sst: Number(r.dias_aviso_vencimiento_sst ?? DEFAULT_DIAS_AVISO_SST)
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const actualizarVigenciasSST = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede actualizar la configuración de vigencias SST.', 403);
  }
  const empresaId = req.usuario.empresa_id;
  if (!empresaId) return error(res, 'empresa_id no disponible', 400);

  const body = req.body || {};
  const reglas = [
    {
      campo: 'vigencia_examen_ingreso_meses',
      etiqueta: 'La vigencia del examen de ingreso',
      min: 1,
      max: 120,
      unidad: 'meses'
    },
    {
      campo: 'vigencia_curso_alturas_meses',
      etiqueta: 'La vigencia del curso de alturas',
      min: 1,
      max: 120,
      unidad: 'meses'
    },
    {
      campo: 'dias_aviso_vencimiento_sst',
      etiqueta: 'Los días de anticipación para aviso SST',
      min: 1,
      max: 180,
      unidad: 'días'
    }
  ];

  const fields = [];
  const params = [];

  for (const regla of reglas) {
    if (Object.prototype.hasOwnProperty.call(body, regla.campo)) {
      const parsed = parseEnteroEstricto(body[regla.campo]);
      if (parsed === null || parsed < regla.min || parsed > regla.max) {
        return error(
          res,
          `${regla.etiqueta} debe ser un número entero entre ${regla.min} y ${regla.max} ${regla.unidad}.`,
          400
        );
      }
      fields.push(`${regla.campo} = ?`);
      params.push(parsed);
    }
  }

  if (fields.length === 0) {
    return error(res, 'Debes enviar al menos un parámetro de vigencia SST para actualizar.', 400);
  }

  try {
    params.push(empresaId);
    const [updRes] = await db.query(
      `UPDATE empresas SET ${fields.join(', ')} WHERE id = ?`,
      params
    );
    if (!updRes.affectedRows) {
      return error(res, 'Empresa no encontrada', 404);
    }

    const [rows] = await db.query(
      `SELECT vigencia_examen_ingreso_meses,
              vigencia_curso_alturas_meses,
              dias_aviso_vencimiento_sst
       FROM empresas
       WHERE id = ?
       LIMIT 1`,
      [empresaId]
    );
    const r = rows[0] || {};

    try {
      await verificarVencimientosSST(empresaId);
    } catch (evalErr) {
      console.error('⚠️ Error evaluando vencimientos SST tras actualizar vigencias:', evalErr.message);
    }

    return success(res, {
      vigencia_examen_ingreso_meses: Number(r.vigencia_examen_ingreso_meses ?? DEFAULT_VIGENCIA_EXAMEN_MESES),
      vigencia_curso_alturas_meses: Number(r.vigencia_curso_alturas_meses ?? DEFAULT_VIGENCIA_ALTURAS_MESES),
      dias_aviso_vencimiento_sst: Number(r.dias_aviso_vencimiento_sst ?? DEFAULT_DIAS_AVISO_SST)
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

module.exports = {
  registrar,
  obtenerNotificaciones,
  actualizarNotificaciones,
  obtenerVigenciasSST,
  actualizarVigenciasSST
};
