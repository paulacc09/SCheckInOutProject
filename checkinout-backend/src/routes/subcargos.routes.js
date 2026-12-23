const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { success, error } = require('../utils/response');
const { verificarToken } = require('../utils/middlewares/auth.middleware');
const { normalizarTitleCase, normalizarOracion } = require('../utils/texto');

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
  const nombreLimpio = normalizarTitleCase(req.body?.nombre || '');
  const descripcionLimpia =
    req.body?.descripcion !== undefined && String(req.body.descripcion || '').trim() !== ''
      ? normalizarOracion(req.body.descripcion)
      : undefined;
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
      if (descripcionLimpia !== undefined) {
        try {
          await db.query(
            `UPDATE subcargos SET estado = 1, nombre = ?, descripcion = ? WHERE id = ?`,
            [nombreLimpio, descripcionLimpia, actual.id]
          );
        } catch (colErr) {
          if (colErr.code === 'ER_BAD_FIELD_ERROR') {
            await db.query(`UPDATE subcargos SET estado = 1, nombre = ? WHERE id = ?`, [nombreLimpio, actual.id]);
          } else {
            throw colErr;
          }
        }
      } else {
        await db.query(`UPDATE subcargos SET estado = 1, nombre = ? WHERE id = ?`, [nombreLimpio, actual.id]);
      }
      return success(res, { id: actual.id, nombre: nombreLimpio, estado: 1 });
    }
    let result;
    if (descripcionLimpia !== undefined) {
      try {
        [result] = await db.query(
          `INSERT INTO subcargos (nombre, descripcion, estado) VALUES (?, ?, 1)`,
          [nombreLimpio, descripcionLimpia]
        );
      } catch (colErr) {
        if (colErr.code === 'ER_BAD_FIELD_ERROR') {
          [result] = await db.query(
            `INSERT INTO subcargos (nombre, estado) VALUES (?, 1)`,
            [nombreLimpio]
          );
        } else {
          throw colErr;
        }
      }
    } else {
      [result] = await db.query(
        `INSERT INTO subcargos (nombre, estado) VALUES (?, 1)`,
        [nombreLimpio]
      );
    }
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
