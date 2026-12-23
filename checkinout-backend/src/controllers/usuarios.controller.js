const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { success, error } = require('../utils/response');
const { enviarCorreoBienvenida } = require('../utils/emails');
const { normalizarTitleCase, normalizarEmail } = require('../utils/texto');

const ROLES_PLATAFORMA = ['administrador', 'inspector_sst', 'encargado'];

const listar = async (req, res) => {
  try {
    let query = `
      SELECT id, nombre, apellido, email, rol, obra_id, estado, cedula, tipo_documento, telefono
      FROM usuarios
      WHERE empresa_id = ?
        AND rol IN ('administrador', 'inspector_sst', 'encargado')
    `;
    const params = [req.usuario.empresa_id];
    if (req.query.rol && ROLES_PLATAFORMA.includes(req.query.rol)) {
      query += ' AND rol = ?';
      params.push(req.query.rol);
    }
    const [rows] = await db.query(query, params);
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const crear = async (req, res) => {
  const { nombre, apellido, email, rol, obra_id, cedula, tipo_documento, telefono } = req.body;
  const nombreNorm = normalizarTitleCase(nombre);
  const apellidoNorm = normalizarTitleCase(apellido);
  const emailNorm = normalizarEmail(email);
  if (!nombreNorm || !apellidoNorm || !emailNorm || !rol) {
    return error(res, 'nombre, apellido, email y rol son obligatorios', 400);
  }
  try {
    const [existe] = await db.query('SELECT id FROM usuarios WHERE email = ? LIMIT 1', [emailNorm]);
    if (existe.length) {
      return error(res, 'El email ya está registrado', 400);
    }

    const empresaId = req.usuario.empresa_id;
    let obraIdSanitized = obra_id != null && String(obra_id).trim() !== '' ? obra_id : null;
    if (obraIdSanitized != null) {
      const [obras] = await db.query(
        'SELECT id FROM obras WHERE id = ? AND empresa_id = ? LIMIT 1',
        [obraIdSanitized, empresaId]
      );
      if (!obras.length) {
        return error(res, 'Obra no válida para esta empresa', 400);
      }
    }

    const passwordTemporal = crypto.randomBytes(6).toString('hex');
    const password_hash = await bcrypt.hash(passwordTemporal, 10);
    const [result] = await db.query(
      `INSERT INTO usuarios (empresa_id, nombre, apellido, email, password_hash, rol, obra_id, cedula, tipo_documento, telefono)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [empresaId, nombreNorm, apellidoNorm, emailNorm, password_hash, rol, obraIdSanitized, cedula || null, tipo_documento || 'CC', telefono || null]
    );

    // Sincronizar con Gestión de Personal (trabajadores)
    const [trabExiste] = await db.query(
      `SELECT id FROM trabajadores WHERE empresa_id = ? AND (email = ? OR (? IS NOT NULL AND cedula = ?)) LIMIT 1`,
      [empresaId, emailNorm, cedula || null, cedula || null]
    );
    if (trabExiste.length) {
      await db.query(
        `UPDATE trabajadores SET usuario_id = ?, rol_sistema = ?, nombre = ?, apellido = ?, tipo_documento = ?, telefono = ?, email = ? WHERE id = ?`,
        [result.insertId, rol, nombreNorm, apellidoNorm, tipo_documento || 'CC', telefono || null, emailNorm, trabExiste[0].id]
      );
    } else {
      await db.query(
        `INSERT INTO trabajadores (empresa_id, usuario_id, nombre, apellido, tipo_documento, cedula, telefono, email, rol_sistema, estado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'activo')`,
        [empresaId, result.insertId, nombreNorm, apellidoNorm, tipo_documento || 'CC', cedula || `USR-${result.insertId}`, telefono || null, emailNorm, rol]
      );
    }

    enviarCorreoBienvenida({ email: emailNorm, nombre: nombreNorm, apellido: apellidoNorm, passwordTemporal }).catch(console.error);
    return success(res, { id: result.insertId }, 201);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const actualizar = async (req, res) => {
  const { nombre, apellido, rol, obra_id, password, estado, cedula, tipo_documento, telefono } = req.body;
  const nombreNorm = nombre != null ? normalizarTitleCase(nombre) : nombre;
  const apellidoNorm = apellido != null ? normalizarTitleCase(apellido) : apellido;
  const empresaId = req.usuario.empresa_id;
  const id = req.params.id;
  try {
    let obraIdSanitized = obra_id != null && String(obra_id).trim() !== '' ? obra_id : null;
    if (obraIdSanitized != null) {
      const [obras] = await db.query(
        'SELECT id FROM obras WHERE id = ? AND empresa_id = ? LIMIT 1',
        [obraIdSanitized, empresaId]
      );
      if (!obras.length) {
        return error(res, 'Obra no válida para esta empresa', 400);
      }
    }

    const pwd = password != null ? String(password).trim() : '';
    if (pwd) {
      const password_hash = await bcrypt.hash(pwd, 10);
      const [result] = await db.query(
        `UPDATE usuarios
         SET nombre = ?, apellido = ?, rol = ?, obra_id = ?, estado = ?, cedula = ?, tipo_documento = ?, telefono = ?, password_hash = ?
         WHERE id = ? AND empresa_id = ?`,
        [nombreNorm, apellidoNorm, rol, obraIdSanitized, estado, cedula || null, tipo_documento || 'CC', telefono || null, password_hash, id, empresaId]
      );
      if (!result.affectedRows) return error(res, 'Usuario no encontrado', 404);
    } else {
      const [result] = await db.query(
        `UPDATE usuarios
         SET nombre = ?, apellido = ?, rol = ?, obra_id = ?, estado = ?, cedula = ?, tipo_documento = ?, telefono = ?
         WHERE id = ? AND empresa_id = ?`,
        [nombreNorm, apellidoNorm, rol, obraIdSanitized, estado, cedula || null, tipo_documento || 'CC', telefono || null, id, empresaId]
      );
      if (!result.affectedRows) return error(res, 'Usuario no encontrado', 404);
    }

    // Sincronizar cambios hacia trabajadores vinculados
    await db.query(
      `UPDATE trabajadores
       SET nombre = ?, apellido = ?, rol_sistema = ?, cedula = COALESCE(NULLIF(?, ''), cedula), tipo_documento = ?, telefono = ?, estado = ?
       WHERE usuario_id = ? AND empresa_id = ?`,
      [nombreNorm, apellidoNorm, rol, cedula || '', tipo_documento || 'CC', telefono || null, estado === 'inactivo' ? 'inactivo' : 'activo', id, empresaId]
    );

    return success(res, { mensaje: 'Usuario actualizado' });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const eliminar = async (req, res) => {
  try {
    await db.query(
      `UPDATE trabajadores SET usuario_id = NULL, rol_sistema = 'trabajador' WHERE usuario_id = ? AND empresa_id = ?`,
      [req.params.id, req.usuario.empresa_id]
    );
    const [result] = await db.query(
      'DELETE FROM usuarios WHERE id = ? AND empresa_id = ?',
      [req.params.id, req.usuario.empresa_id]
    );
    if (!result.affectedRows) return error(res, 'Usuario no encontrado', 404);
    return success(res, { mensaje: 'Usuario eliminado' });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

module.exports = { listar, crear, actualizar, eliminar };
