const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { success, error } = require('../utils/response');
const { verificarToken } = require('../utils/middlewares/auth.middleware');

router.get('/', verificarToken, async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT * FROM subcargos WHERE estado = 1 ORDER BY nombre ASC`
    );
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
});

router.post('/', verificarToken, async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede crear cargos.', 403);
  }
  const nombreLimpio = String(req.body?.nombre || '').trim();
  if (nombreLimpio.length < 2 || nombreLimpio.length > 80) {
    return error(res, 'El nombre del cargo debe tener entre 2 y 80 caracteres.', 400);
  }
  try {
    const [existe] = await db.query(
      `SELECT id, nombre, estado FROM subcargos WHERE LOWER(TRIM(nombre)) = LOWER(?) LIMIT 1`,
      [nombreLimpio]
    );
    if (existe.length) {
      const actual = existe[0];
      if (Number(actual.estado) === 1) {
        return error(res, 'Ya existe un cargo con ese nombre.', 400);
      }
      await db.query(`UPDATE subcargos SET estado = 1, nombre = ? WHERE id = ?`, [nombreLimpio, actual.id]);
      return success(res, { id: actual.id, nombre: nombreLimpio, estado: 1 });
    }
    const [result] = await db.query(
      `INSERT INTO subcargos (nombre, estado) VALUES (?, 1)`,
      [nombreLimpio]
    );
    return success(res, { id: result.insertId, nombre: nombreLimpio, estado: 1 }, 201);
  } catch (err) {
    return error(res, err.message, 500);
  }
});

router.delete('/:id', verificarToken, async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede desactivar cargos.', 403);
  }
  try {
    const [result] = await db.query(`UPDATE subcargos SET estado = 0 WHERE id = ?`, [req.params.id]);
    if (!result.affectedRows) return error(res, 'Cargo no encontrado', 404);
    return success(res, { mensaje: 'Cargo desactivado' });
  } catch (err) {
    return error(res, err.message, 500);
  }
});

module.exports = router;
