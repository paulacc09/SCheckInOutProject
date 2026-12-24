const db = require('../config/db');
const { success, error } = require('../utils/response');
const { crearNotificacion } = require('../utils/notificaciones');
const { enviarCorreoJornada } = require('../utils/emails');
const { obtenerNombreCompleto } = require('../utils/usuario');
const {
  ROLES_CON_OBRA,
  obtenerObrasAsignadasUsuario,
  usuarioTieneAccesoAObra
} = require('../utils/obrasUsuario');

const abrirJornada = async (req, res) => {
  const { obra_id } = req.body;
  if (!obra_id) return error(res, 'obra_id es requerido');
  try {
    const tieneAcceso = await usuarioTieneAccesoAObra(db, {
      usuarioId: req.usuario.id,
      empresaId: req.usuario.empresa_id,
      rol: req.usuario.rol,
      obraId: obra_id
    });
    if (!tieneAcceso) {
      return error(res, 'No tienes acceso a esta obra', 403);
    }

    const [abierta] = await db.query(
      `SELECT id FROM jornadas_asistencia WHERE obra_id=? AND estado='abierta'`,
      [obra_id]
    );
    if (abierta.length) return error(res, 'Ya existe una jornada abierta para esta obra');

    const [result] = await db.query(
      `INSERT INTO jornadas_asistencia (obra_id, inspector_id, hora_apertura) VALUES (?, ?, ?)`,
      [obra_id, req.usuario.id, new Date()]
    );

    try {
      const [obraRows] = await db.query(
        `SELECT nombre, empresa_id FROM obras WHERE id = ?`,
        [obra_id]
      );

      if (obraRows.length) {
        const { nombre, empresa_id } = obraRows[0];
        const nombreInspector = await obtenerNombreCompleto(req.usuario, 'Inspector');
        const [admins] = await db.query(
          `SELECT id FROM usuarios WHERE rol = 'administrador' AND empresa_id = ?`,
          [empresa_id]
        );

        for (const admin of admins) {
          await crearNotificacion({
            empresa_id,
            usuario_destino_id: admin.id,
            usuario_origen_id: req.usuario.id,
            tipo: 'jornada_abierta',
            titulo: 'Jornada abierta',
            mensaje: `El inspector ${nombreInspector} abrió la jornada en la obra "${nombre}"`,
            referencia_id: result.insertId,
            referencia_tabla: 'jornadas_asistencia'
          });
        }

        try {
          const [adminsEmail] = await db.query(
            `SELECT id, nombre, email FROM usuarios WHERE rol = 'administrador' AND empresa_id = ?`,
            [empresa_id]
          );
          for (const admin of adminsEmail) {
            await enviarCorreoJornada({
              emailAdmin: admin.email,
              nombreAdmin: admin.nombre,
              nombreInspector,
              nombreObra: nombre,
              tipo: 'abierta',
            });
          }
        } catch (emailErr) {
          console.error(emailErr);
        }
      }
    } catch (notifErr) {
      console.error(notifErr);
    }

    return success(res, { jornada_id: result.insertId }, 201);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const cerrarJornada = async (req, res) => {
  try {
    const [jornadaPre] = await db.query(
      `SELECT j.id, j.obra_id, o.empresa_id
       FROM jornadas_asistencia j
       JOIN obras o ON o.id = j.obra_id
       WHERE j.id = ? AND j.estado = 'abierta' AND o.empresa_id = ?
       LIMIT 1`,
      [req.params.id, req.usuario.empresa_id]
    );
    if (!jornadaPre.length) return error(res, 'Jornada no encontrada o ya cerrada', 404);

    const tieneAcceso = await usuarioTieneAccesoAObra(db, {
      usuarioId: req.usuario.id,
      empresaId: req.usuario.empresa_id,
      rol: req.usuario.rol,
      obraId: jornadaPre[0].obra_id
    });
    if (!tieneAcceso) {
      return error(res, 'No tienes acceso a esta obra', 403);
    }

    const [result] = await db.query(
      `UPDATE jornadas_asistencia SET estado='cerrada', hora_cierre=?
       WHERE id=? AND estado='abierta'`,
      [new Date(), req.params.id]
    );
    if (!result.affectedRows) return error(res, 'Jornada no encontrada o ya cerrada', 404);

    try {
      const [jornadaRows] = await db.query(
        `SELECT j.obra_id, j.inspector_id, o.nombre AS obra_nombre, o.empresa_id
         FROM jornadas_asistencia j JOIN obras o ON o.id = j.obra_id WHERE j.id = ?`,
        [req.params.id]
      );

      if (jornadaRows.length) {
        const { obra_nombre, empresa_id } = jornadaRows[0];
        const nombreInspector = await obtenerNombreCompleto(req.usuario, 'Inspector');
        const [admins] = await db.query(
          `SELECT id FROM usuarios WHERE rol = 'administrador' AND empresa_id = ?`,
          [empresa_id]
        );

        for (const admin of admins) {
          await crearNotificacion({
            empresa_id,
            usuario_destino_id: admin.id,
            usuario_origen_id: req.usuario.id,
            tipo: 'jornada_cerrada',
            titulo: 'Jornada cerrada',
            mensaje: `El inspector ${nombreInspector} cerró la jornada en la obra "${obra_nombre}"`,
            referencia_id: parseInt(req.params.id),
            referencia_tabla: 'jornadas_asistencia'
          });
        }

        try {
          const [adminsEmail] = await db.query(
            `SELECT id, nombre, email FROM usuarios WHERE rol = 'administrador' AND empresa_id = ?`,
            [empresa_id]
          );
          for (const admin of adminsEmail) {
            await enviarCorreoJornada({
              emailAdmin: admin.email,
              nombreAdmin: admin.nombre,
              nombreInspector,
              nombreObra: obra_nombre,
              tipo: 'cerrada',
            });
          }
        } catch (emailErr) {
          console.error(emailErr);
        }
      }
    } catch (notifErr) {
      console.error(notifErr);
    }

    return success(res, { mensaje: 'Jornada cerrada' });
  } catch (err) {
    return error(res, err.message, 500);
  }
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

const normalizarFechaSoloDia = (valor) => {
  if (valor == null || valor === '') return '';
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return '';
    const y = valor.getUTCFullYear();
    const m = String(valor.getUTCMonth() + 1).padStart(2, '0');
    const d = String(valor.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const match = String(valor).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
};

const registrarAsistencia = async (req, res) => {
  const { cedula, documento, tipo, obra_id, metodo = 'cedula' } = req.body;
  const cedulaFinal = String(cedula ?? documento ?? '').trim();
  if (!cedulaFinal || !tipo || !obra_id) return error(res, 'cedula (o documento), tipo y obra_id son requeridos');
  if (!['ingreso', 'salida'].includes(tipo)) return error(res, 'tipo debe ser ingreso o salida');

  try {
    const empresaId = req.usuario?.empresa_id;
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

    const [trabajador] = await db.query(
      empresaId
        ? `SELECT id, estado, fecha_retiro FROM trabajadores WHERE cedula = ? AND empresa_id = ? LIMIT 1`
        : `SELECT id, estado, fecha_retiro FROM trabajadores WHERE cedula = ? LIMIT 1`,
      empresaId ? [cedulaFinal, empresaId] : [cedulaFinal]
    );
    if (!trabajador.length) return error(res, 'Trabajador no encontrado o inactivo', 404);

    const trab = trabajador[0];
    const fechaRetiroIso = normalizarFechaSoloDia(trab.fecha_retiro);
    const hoyIso = fechaActualColombiaIso();
    if (fechaRetiroIso && fechaRetiroIso <= hoyIso) {
      return error(
        res,
        `El trabajador se encuentra retirado desde ${fechaRetiroIso} y no puede registrar asistencia.`,
        400
      );
    }
    if (trab.estado !== 'activo') {
      return error(res, 'Trabajador no encontrado o inactivo', 404);
    }

    const [jornada] = await db.query(
      `SELECT id FROM jornadas_asistencia WHERE obra_id=? AND estado='abierta'`,
      [obra_id]
    );
    if (!jornada.length) return error(res, 'No hay jornada abierta para esta obra', 400);

    const trabajador_id = trab.id;
    const jornada_id = jornada[0].id;

    const ahora = new Date();
    await db.query(
      `INSERT INTO registros_asistencia 
       (jornada_id, trabajador_id, obra_id, tipo, metodo, registrado_por, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [jornada_id, trabajador_id, obra_id, tipo, metodo, req.usuario.id, ahora]
    );

    return success(res, { mensaje: `${tipo} registrado correctamente`, timestamp: ahora });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return error(res, `Ya existe un registro de ${tipo} para hoy`);
    return error(res, err.message, 500);
  }
};

const listarJornadas = async (req, res) => {
  const { obra_id } = req.query;
  try {
    let obrasPermitidasIds = null;
    if (ROLES_CON_OBRA.has(req.usuario?.rol)) {
      if (obra_id) {
        const tieneAcceso = await usuarioTieneAccesoAObra(db, {
          usuarioId: req.usuario.id,
          empresaId: req.usuario.empresa_id,
          rol: req.usuario.rol,
          obraId: obra_id
        });
        if (!tieneAcceso) return error(res, 'No tienes acceso a esta obra', 403);
      } else {
        const obras = await obtenerObrasAsignadasUsuario(db, {
          usuarioId: req.usuario.id,
          empresaId: req.usuario.empresa_id,
          rol: req.usuario.rol
        });
        obrasPermitidasIds = obras.map((o) => Number(o.id)).filter(Boolean);
        if (!obrasPermitidasIds.length) return success(res, []);
      }
    }

    let query = `
      SELECT j.*, o.nombre AS obra, u.nombre AS inspector_nombre, u.apellido AS inspector_apellido
      FROM jornadas_asistencia j
      JOIN obras o ON o.id = j.obra_id
      JOIN usuarios u ON u.id = j.inspector_id
      WHERE o.empresa_id = ?
    `;
    const params = [req.usuario.empresa_id];
    if (obra_id) {
      query += ` AND j.obra_id = ?`;
      params.push(obra_id);
    } else if (obrasPermitidasIds) {
      query += ` AND j.obra_id IN (${obrasPermitidasIds.map(() => '?').join(',')})`;
      params.push(...obrasPermitidasIds);
    }
    query += ` ORDER BY j.hora_apertura DESC`;
    const [rows] = await db.query(query, params);
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const listarRegistros = async (req, res) => {
  const { obra_id, fecha, trabajador_id, tipo, registro_estado } = req.query;
  try {
    let obrasPermitidasIds = null;
    if (ROLES_CON_OBRA.has(req.usuario?.rol)) {
      if (obra_id) {
        const tieneAcceso = await usuarioTieneAccesoAObra(db, {
          usuarioId: req.usuario.id,
          empresaId: req.usuario.empresa_id,
          rol: req.usuario.rol,
          obraId: obra_id
        });
        if (!tieneAcceso) return error(res, 'No tienes acceso a esta obra', 403);
      } else {
        const obras = await obtenerObrasAsignadasUsuario(db, {
          usuarioId: req.usuario.id,
          empresaId: req.usuario.empresa_id,
          rol: req.usuario.rol
        });
        obrasPermitidasIds = obras.map((o) => Number(o.id)).filter(Boolean);
        if (!obrasPermitidasIds.length) return success(res, []);
      }
    }

    let query = `
      SELECT r.*,
             CONCAT(t.nombre,' ',t.apellido) AS trabajador,
             t.cedula,
             o.nombre AS obra_nombre
      FROM registros_asistencia r
      JOIN trabajadores t ON t.id = r.trabajador_id
      JOIN obras o ON o.id = r.obra_id
      WHERE o.empresa_id = ?
    `;
    const params = [req.usuario.empresa_id];
    if (obra_id) {
      query += ` AND r.obra_id = ?`;
      params.push(obra_id);
    } else if (obrasPermitidasIds) {
      query += ` AND r.obra_id IN (${obrasPermitidasIds.map(() => '?').join(',')})`;
      params.push(...obrasPermitidasIds);
    }
    if (fecha) {
      query += ` AND DATE(r.timestamp) = ?`;
      params.push(fecha);
    }
    if (trabajador_id) {
      query += ` AND r.trabajador_id = ?`;
      params.push(trabajador_id);
    }
    if (tipo && ['ingreso', 'salida'].includes(tipo)) {
      query += ` AND r.tipo = ?`;
      params.push(tipo);
    }
    if (registro_estado) {
      query += ` AND r.estado = ?`;
      params.push(registro_estado);
    }
    query += ` ORDER BY r.timestamp DESC`;
    const [rows] = await db.query(query, params);
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

/**
 * Esperados / asistentes alineados a los filtros de fecha y obra:
 * esperados = activos empresa (asignados a esa obra si hay filtro obra)
 * asistentes = trabajadores con al menos un ingreso válido ese día en el mismo alcance
 */
const resumenAsistencia = async (req, res) => {
  const { fecha, obra_id } = req.query;
  if (!fecha) return error(res, 'fecha es requerida', 400);

  try {
    const empresaId = req.usuario.empresa_id;
    const obraParam = obra_id ? String(obra_id).trim() : '';
    let obrasPermitidasIds = null;

    if (ROLES_CON_OBRA.has(req.usuario?.rol)) {
      if (obraParam) {
        const tieneAcceso = await usuarioTieneAccesoAObra(db, {
          usuarioId: req.usuario.id,
          empresaId,
          rol: req.usuario.rol,
          obraId: obraParam
        });
        if (!tieneAcceso) return error(res, 'No tienes acceso a esta obra', 403);
      } else {
        const obras = await obtenerObrasAsignadasUsuario(db, {
          usuarioId: req.usuario.id,
          empresaId,
          rol: req.usuario.rol
        });
        obrasPermitidasIds = obras.map((o) => Number(o.id)).filter(Boolean);
        if (!obrasPermitidasIds.length) {
          return success(res, {
            fecha,
            obra_id: null,
            esperados: 0,
            asistentes: 0,
            porcentaje_asistencia: 0,
            trabajadores_activos: 0,
          });
        }
      }
    }

    let sqlEsperados = `
      SELECT COUNT(DISTINCT t.id) AS n
      FROM trabajadores t
      LEFT JOIN asignaciones a ON a.trabajador_id = t.id AND a.estado = 'activo'
      LEFT JOIN obras ob ON ob.id = a.obra_id
      WHERE t.empresa_id = ?
        AND t.estado = 'activo'
        AND (t.fecha_retiro IS NULL OR t.fecha_retiro > CURDATE())
    `;
    const paramsEsp = [empresaId];
    if (obraParam) {
      sqlEsperados += ` AND ob.id = ?`;
      paramsEsp.push(obraParam);
    } else if (obrasPermitidasIds) {
      sqlEsperados += ` AND ob.id IN (${obrasPermitidasIds.map(() => '?').join(',')})`;
      paramsEsp.push(...obrasPermitidasIds);
    }

    const [[{ n: esperados }]] = await db.query(sqlEsperados, paramsEsp);

    let sqlAsistentes = `
      SELECT COUNT(DISTINCT r.trabajador_id) AS n
      FROM registros_asistencia r
      JOIN obras o ON o.id = r.obra_id
      WHERE o.empresa_id = ?
        AND DATE(r.timestamp) = ?
        AND r.tipo = 'ingreso'
        AND r.estado = 'valido'
    `;
    const paramsAsis = [empresaId, fecha];
    if (obraParam) {
      sqlAsistentes += ` AND r.obra_id = ?`;
      paramsAsis.push(obraParam);
    } else if (obrasPermitidasIds) {
      sqlAsistentes += ` AND r.obra_id IN (${obrasPermitidasIds.map(() => '?').join(',')})`;
      paramsAsis.push(...obrasPermitidasIds);
    }

    const [[{ n: asistentes }]] = await db.query(sqlAsistentes, paramsAsis);

    const pct = esperados > 0
      ? Math.round((asistentes / esperados) * 1000) / 10
      : 0;

    return success(res, {
      fecha,
      obra_id: obraParam || null,
      esperados: Number(esperados) || 0,
      asistentes: Number(asistentes) || 0,
      porcentaje_asistencia: pct,
      trabajadores_activos: Number(esperados) || 0,
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const listarResumenPorTrabajador = async (req, res) => {
  const { fecha, obra_id, search } = req.query;
  try {
    let obrasPermitidasIds = null;
    if (ROLES_CON_OBRA.has(req.usuario?.rol)) {
      if (obra_id) {
        const tieneAcceso = await usuarioTieneAccesoAObra(db, {
          usuarioId: req.usuario.id,
          empresaId: req.usuario.empresa_id,
          rol: req.usuario.rol,
          obraId: obra_id
        });
        if (!tieneAcceso) return error(res, 'No tienes acceso a esta obra', 403);
      } else {
        const obras = await obtenerObrasAsignadasUsuario(db, {
          usuarioId: req.usuario.id,
          empresaId: req.usuario.empresa_id,
          rol: req.usuario.rol
        });
        obrasPermitidasIds = obras.map((o) => Number(o.id)).filter(Boolean);
        if (!obrasPermitidasIds.length) return success(res, []);
      }
    }

    let query = `
      SELECT t.id AS trabajador_id,
             CONCAT(t.nombre,' ',t.apellido) AS nombre,
             t.cedula,
             o.nombre AS obra,
             MAX(CASE WHEN r.tipo='ingreso' THEN TIME(r.timestamp) END) AS hora_ingreso,
             MAX(CASE WHEN r.tipo='salida' THEN TIME(r.timestamp) END) AS hora_salida,
             DATE(MAX(r.timestamp)) AS fecha,
             CASE WHEN MAX(CASE WHEN r.tipo='salida' THEN 1 ELSE 0 END)=1 THEN 'Salida' WHEN MAX(CASE WHEN r.tipo='ingreso' THEN 1 ELSE 0 END)=1 THEN 'Activo' ELSE 'Ausente' END AS estado
      FROM registros_asistencia r
      JOIN trabajadores t ON t.id=r.trabajador_id
      JOIN obras o ON o.id=r.obra_id
      WHERE o.empresa_id=?
    `;
    const params = [req.usuario.empresa_id];
    if (fecha) {
      query += ` AND DATE(r.timestamp)=?`;
      params.push(fecha);
    }
    if (obra_id) {
      query += ` AND r.obra_id=?`;
      params.push(obra_id);
    } else if (obrasPermitidasIds) {
      query += ` AND r.obra_id IN (${obrasPermitidasIds.map(() => '?').join(',')})`;
      params.push(...obrasPermitidasIds);
    }
    if (search) {
      const like = `%${search}%`;
      query += ` AND (CONCAT(t.nombre,' ',t.apellido) LIKE ? OR t.cedula LIKE ?)`;
      params.push(like, like);
    }
    query += ` GROUP BY t.id, r.obra_id, DATE(r.timestamp) ORDER BY fecha DESC`;
    const [rows] = await db.query(query, params);
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

module.exports = {
  abrirJornada,
  cerrarJornada,
  registrarAsistencia,
  listarJornadas,
  listarRegistros,
  resumenAsistencia,
  listarResumenPorTrabajador,
};