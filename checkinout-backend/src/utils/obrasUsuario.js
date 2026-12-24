const db = require('../config/db');

const ROLES_CON_OBRA = new Set(['inspector_sst', 'encargado']);

const SELECT_OBRA_BASE = `
  SELECT o.*,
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
`;

const obtenerObrasAsignadasUsuario = async (executor, { usuarioId, empresaId, rol }) => {
  const exec = executor || db;
  const uid = Number(usuarioId);
  const eid = Number(empresaId);
  if (!Number.isInteger(eid) || eid <= 0) return [];

  if (rol === 'administrador') {
    const [rows] = await exec.query(
      `${SELECT_OBRA_BASE}
       WHERE o.empresa_id = ?
       ORDER BY
         CASE WHEN o.estado = 'activa' THEN 0 ELSE 1 END ASC,
         o.created_at DESC,
         o.id DESC`,
      [eid]
    );
    return Array.isArray(rows) ? rows : [];
  }

  if (!ROLES_CON_OBRA.has(rol) || !Number.isInteger(uid) || uid <= 0) {
    return [];
  }

  const campoRol = rol === 'inspector_sst' ? 'responsable_sst_id' : 'encargado_id';

  // Regla principal unificada: usuarios.obra_id OR obras.responsable_sst_id / obras.encargado_id
  const [directRows] = await exec.query(
    `${SELECT_OBRA_BASE}
     LEFT JOIN usuarios u_self ON u_self.id = ? AND u_self.empresa_id = o.empresa_id
     WHERE o.empresa_id = ?
       AND (o.id = u_self.obra_id OR o.${campoRol} = ?)
     ORDER BY
       CASE WHEN o.estado = 'activa' THEN 0 ELSE 1 END ASC,
       CASE WHEN u_self.obra_id = o.id THEN 0 ELSE 1 END ASC,
       o.created_at DESC,
       o.id DESC`,
    [uid, eid, uid]
  );

  if (Array.isArray(directRows) && directRows.length > 0) {
    return directRows;
  }

  // Respaldo: si ambas fuentes directas son NULL, buscar asignación activa vía trabajadores.usuario_id
  const [fallbackRows] = await exec.query(
    `${SELECT_OBRA_BASE}
     WHERE o.empresa_id = ?
       AND EXISTS (
         SELECT 1
         FROM asignaciones a_u
         INNER JOIN trabajadores t_u ON t_u.id = a_u.trabajador_id
         WHERE a_u.obra_id = o.id
           AND a_u.estado = 'activo'
           AND t_u.usuario_id = ?
           AND t_u.empresa_id = o.empresa_id
       )
     ORDER BY
       CASE WHEN o.estado = 'activa' THEN 0 ELSE 1 END ASC,
       o.created_at DESC,
       o.id DESC`,
    [eid, uid]
  );

  return Array.isArray(fallbackRows) ? fallbackRows : [];
};

const obtenerObraPrincipalUsuario = async (executor, { usuarioId, empresaId, rol }) => {
  if (!ROLES_CON_OBRA.has(rol)) return null;
  const obras = await obtenerObrasAsignadasUsuario(executor, { usuarioId, empresaId, rol });
  return obras.length > 0 ? obras[0] : null;
};

const usuarioTieneAccesoAObra = async (executor, { usuarioId, empresaId, rol, obraId }) => {
  const exec = executor || db;
  const oid = Number(obraId);
  const eid = Number(empresaId);
  if (!Number.isInteger(oid) || oid <= 0 || !Number.isInteger(eid) || eid <= 0) {
    return false;
  }

  if (rol === 'administrador') {
    const [rows] = await exec.query(
      'SELECT id FROM obras WHERE id = ? AND empresa_id = ? LIMIT 1',
      [oid, eid]
    );
    return Array.isArray(rows) && rows.length > 0;
  }

  if (!ROLES_CON_OBRA.has(rol)) return false;

  const obras = await obtenerObrasAsignadasUsuario(exec, { usuarioId, empresaId: eid, rol });
  return obras.some((o) => Number(o.id) === oid);
};

const sincronizarObraEnUsuarioSiVacio = async (executor, { usuarioId, empresaId, obraId }) => {
  const exec = executor || db;
  const uid = Number(usuarioId);
  const eid = Number(empresaId);
  const oid = Number(obraId);
  if (!Number.isInteger(uid) || uid <= 0 || !Number.isInteger(eid) || eid <= 0 || !Number.isInteger(oid) || oid <= 0) {
    return;
  }
  await exec.query(
    `UPDATE usuarios
     SET obra_id = ?
     WHERE id = ? AND empresa_id = ? AND obra_id IS NULL`,
    [oid, uid, eid]
  );
};

const sincronizarResponsableEnObraSiVacio = async (executor, { obraId, empresaId, usuarioId, rol }) => {
  const exec = executor || db;
  if (!ROLES_CON_OBRA.has(rol)) return;
  const uid = Number(usuarioId);
  const eid = Number(empresaId);
  const oid = Number(obraId);
  if (!Number.isInteger(uid) || uid <= 0 || !Number.isInteger(eid) || eid <= 0 || !Number.isInteger(oid) || oid <= 0) {
    return;
  }
  const campoRol = rol === 'inspector_sst' ? 'responsable_sst_id' : 'encargado_id';
  await exec.query(
    `UPDATE obras
     SET ${campoRol} = ?
     WHERE id = ? AND empresa_id = ? AND ${campoRol} IS NULL`,
    [uid, oid, eid]
  );
};

module.exports = {
  ROLES_CON_OBRA,
  obtenerObrasAsignadasUsuario,
  obtenerObraPrincipalUsuario,
  usuarioTieneAccesoAObra,
  sincronizarObraEnUsuarioSiVacio,
  sincronizarResponsableEnObraSiVacio
};
