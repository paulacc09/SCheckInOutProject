const db = require('../config/db');

async function obtenerUsuarioNombre(usuarioId) {
  if (!usuarioId) return null;
  const [rows] = await db.query(
    'SELECT nombre, apellido FROM usuarios WHERE id = ?',
    [usuarioId]
  );
  if (!rows.length) return null;
  return {
    nombre: rows[0].nombre ?? '',
    apellido: rows[0].apellido ?? '',
  };
}

async function obtenerNombreCompleto(usuarioOId, fallbackDefault = 'Usuario') {
  if (!usuarioOId) return fallbackDefault;

  // Si nos pasan directamente el objeto usuario (ej. req.usuario)
  if (typeof usuarioOId === 'object') {
    const nom = [usuarioOId.nombre, usuarioOId.apellido]
      .filter((val) => val && String(val).trim() !== '' && val !== 'undefined')
      .join(' ')
      .trim();
    if (nom) return nom;
    if (usuarioOId.id) {
      return obtenerNombreCompleto(usuarioOId.id, fallbackDefault);
    }
    return fallbackDefault;
  }

  const usuario = await obtenerUsuarioNombre(usuarioOId);
  if (!usuario) return fallbackDefault;
  const completo = [usuario.nombre, usuario.apellido]
    .filter((val) => val && String(val).trim() !== '' && val !== 'undefined')
    .join(' ')
    .trim();
  return completo || fallbackDefault;
}

module.exports = { obtenerUsuarioNombre, obtenerNombreCompleto };

