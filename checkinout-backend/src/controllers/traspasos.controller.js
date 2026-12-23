const db = require('../config/db');
const { success, error } = require('../utils/response');
const { normalizarOracion } = require('../utils/texto');

const listar = async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT tr.*,
        CONCAT(t.nombre,' ',t.apellido) AS trabajador,
        t.cedula,
        o1.nombre AS obra_origen,
        o2.nombre AS obra_destino,
        CONCAT(u.nombre,' ',u.apellido) AS solicitado_por_nombre,
        CONCAT(ua.nombre,' ',ua.apellido) AS aprobado_por_nombre
      FROM traspasos tr
      JOIN trabajadores t ON t.id = tr.trabajador_id
      JOIN obras o1 ON o1.id = tr.obra_origen_id
      JOIN obras o2 ON o2.id = tr.obra_destino_id
      JOIN usuarios u ON u.id = tr.solicitado_por
      LEFT JOIN usuarios ua ON ua.id = tr.aprobado_por
      WHERE tr.empresa_id = ?
      ORDER BY tr.created_at DESC
    `, [req.usuario.empresa_id]);
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const crear = async (req, res) => {
  const { trabajador_id, obra_origen_id, obra_destino_id, motivo, observaciones, fecha_traspaso } = req.body;
  if (!trabajador_id || !obra_origen_id || !obra_destino_id)
    return error(res, 'trabajador_id, obra_origen_id y obra_destino_id son requeridos');
  if (Number(obra_origen_id) === Number(obra_destino_id))
    return error(res, 'La obra origen y destino no pueden ser la misma');
  try {
    const motivoNorm = motivo ? normalizarOracion(motivo) : null;
    const observacionesNorm = observaciones ? normalizarOracion(observaciones) : null;
    const motivoFinal = motivoNorm || observacionesNorm || null;
    const [result] = await db.query(
      `INSERT INTO traspasos 
       (empresa_id, trabajador_id, obra_origen_id, obra_destino_id, solicitado_por, motivo, observaciones, fecha_traspaso)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.usuario.empresa_id,
        trabajador_id,
        obra_origen_id,
        obra_destino_id,
        req.usuario.id,
        motivoFinal,
        observacionesNorm || null,
        fecha_traspaso || null
      ]
    );
    return success(res, { id: result.insertId }, 201);
  } catch (err) {
    console.error("ERROR TRASPASOS:", err.message, err.code);
    return error(res, err.message, 500);
  }
};

const actualizarEstado = async (req, res) => {
  const { estado, observaciones } = req.body;
  const estadosValidos = ['pendiente', 'aprobado', 'rechazado'];
  if (!estadosValidos.includes(estado))
    return error(res, 'estado inválido');

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    // 1. Obtener traspaso con bloqueo pesimista FOR UPDATE
    const [rows] = await connection.query(
      `SELECT * FROM traspasos WHERE id = ? AND empresa_id = ? FOR UPDATE`,
      [req.params.id, req.usuario.empresa_id]
    );

    if (!rows.length) {
      await connection.rollback();
      connection.release();
      return error(res, 'Traspaso no encontrado', 404);
    }

    const traspaso = rows[0];

    // 2. Si ya estaba en el mismo estado, no volver a aplicar asignación
    if (traspaso.estado === estado) {
      await connection.rollback();
      connection.release();
      return success(res, { mensaje: `El traspaso ya se encuentra en estado ${estado}` });
    }

    // 3. Actualizar estado del traspaso, usuario aprobador/resolutor y fecha_resolucion
    const obsFinal = observaciones != null ? (normalizarOracion(observaciones) || null) : traspaso.observaciones;
    await connection.query(
      `UPDATE traspasos 
       SET estado = ?, 
           aprobado_por = ?, 
           fecha_resolucion = NOW(), 
           observaciones = ?
       WHERE id = ? AND empresa_id = ?`,
      [estado, req.usuario.id, obsFinal, req.params.id, req.usuario.empresa_id]
    );

    // 4. Si es 'aprobado', actualizar atómicamente la tabla asignaciones
    if (estado === 'aprobado') {
      // Desactivar / retirar asignación previa en la obra origen
      await connection.query(
        `UPDATE asignaciones 
         SET estado = 'retirado', fecha_retiro = CURDATE()
         WHERE trabajador_id = ? AND estado = 'activo'`,
        [traspaso.trabajador_id]
      );

      // Crear nueva asignación activa en la obra destino
      await connection.query(
        `INSERT INTO asignaciones (trabajador_id, obra_id, fecha_asignacion, estado)
         VALUES (?, ?, CURDATE(), 'activo')`,
        [traspaso.trabajador_id, traspaso.obra_destino_id]
      );
    }

    await connection.commit();
    connection.release();
    return success(res, { mensaje: `Estado actualizado a ${estado} correctamente` });
  } catch (err) {
    await connection.rollback();
    connection.release();
    console.error('Error al actualizar estado del traspaso:', err);
    return error(res, err.message, 500);
  }
};

module.exports = { listar, crear, actualizarEstado };

