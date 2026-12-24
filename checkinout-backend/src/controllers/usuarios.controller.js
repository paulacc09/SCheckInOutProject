const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { success, error } = require('../utils/response');
const { enviarCorreoBienvenida } = require('../utils/emails');
const { normalizarTitleCase, normalizarEmail } = require('../utils/texto');
const { sincronizarResponsableEnObraSiVacio } = require('../utils/obrasUsuario');
const {
  construirPlantillaUsuariosWorkbook,
  generarExcelUsuarios,
  parsearYValidarPlantillaUsuarios
} = require('../utils/usuariosExcel');

const ROLES_PLATAFORMA = ['administrador', 'inspector_sst', 'encargado'];
const TIPOS_DOCUMENTO_VALIDOS = ['CC', 'CE', 'Pasaporte', 'TI', 'PEP'];
const ESTADOS_USUARIO_VALIDOS = ['activo', 'inactivo', 'bloqueado'];
const nombreApellidoRegex = /^[A-Za-zÁÉÍÓÚáéíóúÑñÜü\s]{2,50}$/;
const cedulaRegex = /^\d{5,15}$/;
const telefonoRegex = /^\d{7,15}$/;
const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede crear usuarios.', 403);
  }
  const { nombre, apellido, email, rol, obra_id, cedula, tipo_documento, telefono } = req.body;
  const nombreNorm = normalizarTitleCase(nombre);
  const apellidoNorm = normalizarTitleCase(apellido);
  const emailNorm = normalizarEmail(email);
  if (!nombreNorm || !apellidoNorm || !emailNorm || !rol) {
    return error(res, 'nombre, apellido, email y rol son obligatorios', 400);
  }
  if (!ROLES_PLATAFORMA.includes(rol)) {
    return error(res, 'El rol debe ser administrador, inspector_sst o encargado', 400);
  }
  try {
    const [existe] = await db.query('SELECT id FROM usuarios WHERE email = ? LIMIT 1', [emailNorm]);
    if (existe.length) {
      return error(res, 'El email ya está registrado', 400);
    }

    const empresaId = req.usuario.empresa_id;
    let obraIdSanitized =
      rol === 'administrador'
        ? null
        : obra_id != null && String(obra_id).trim() !== ''
          ? obra_id
          : null;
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

    if (obraIdSanitized && (rol === 'inspector_sst' || rol === 'encargado')) {
      await sincronizarResponsableEnObraSiVacio(db, {
        obraId: obraIdSanitized,
        empresaId,
        usuarioId: result.insertId,
        rol
      });
    }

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

    const empresaNombre = await obtenerNombreEmpresa(empresaId);
    const mailRes = await enviarCorreoBienvenida({
      email: emailNorm,
      nombre: nombreNorm,
      apellido: apellidoNorm,
      empresaNombre,
      rol,
      passwordTemporal
    });

    return success(res, {
      id: result.insertId,
      nombre: nombreNorm,
      apellido: apellidoNorm,
      email: emailNorm,
      rol,
      obra_id: obraIdSanitized,
      estado: 'activo',
      cedula: cedula || null,
      tipo_documento: tipo_documento || 'CC',
      telefono: telefono || null,
      email_enviado: Boolean(mailRes?.enviado),
      email_error: mailRes?.enviado ? null : (mailRes?.error || 'No se pudo enviar el correo.'),
      password_temporal: passwordTemporal
    }, 201);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const reenviarCredenciales = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede reenviar credenciales.', 403);
  }
  const empresaId = req.usuario.empresa_id;
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    return error(res, 'ID de usuario inválido.', 400);
  }
  if (Number(userId) === Number(req.usuario.id)) {
    return error(
      res,
      'No puedes reenviar credenciales sobre tu propia cuenta; cambia tu contraseña desde tu perfil.',
      400
    );
  }

  try {
    const [rows] = await db.query(
      `SELECT id, nombre, apellido, email, rol, estado
       FROM usuarios
       WHERE id = ? AND empresa_id = ?
       LIMIT 1`,
      [userId, empresaId]
    );
    if (!rows.length) {
      return error(res, 'Usuario no encontrado', 404);
    }

    const user = rows[0];
    if (user.estado !== 'activo') {
      return error(res, 'El usuario está inactivo; actívalo antes de reenviar credenciales.', 400);
    }

    const passwordTemporal = crypto.randomBytes(6).toString('hex');
    const passwordHash = await bcrypt.hash(passwordTemporal, 10);

    await db.query(
      `UPDATE usuarios
       SET password_hash = ?, intentos_fallidos = 0
       WHERE id = ? AND empresa_id = ?`,
      [passwordHash, userId, empresaId]
    );

    const empresaNombre = await obtenerNombreEmpresa(empresaId);
    const mailRes = await enviarCorreoBienvenida({
      email: user.email,
      nombre: user.nombre,
      apellido: user.apellido,
      empresaNombre,
      rol: user.rol,
      passwordTemporal
    });

    return success(res, {
      id: user.id,
      nombre: user.nombre,
      apellido: user.apellido,
      email: user.email,
      rol: user.rol,
      email_enviado: Boolean(mailRes?.enviado),
      email_error: mailRes?.enviado ? null : (mailRes?.error || 'No se pudo enviar el correo.'),
      password_temporal: passwordTemporal
    });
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

    if (obraIdSanitized && estado !== 'inactivo' && (rol === 'inspector_sst' || rol === 'encargado')) {
      await sincronizarResponsableEnObraSiVacio(db, {
        obraId: obraIdSanitized,
        empresaId,
        usuarioId: id,
        rol
      });
    }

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

const descargarPlantilla = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede descargar la plantilla de usuarios.', 403);
  }
  try {
    const workbook = await construirPlantillaUsuariosWorkbook();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="plantilla_usuarios.xlsx"'
    );
    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const exportarExcel = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede exportar la base de datos de usuarios.', 403);
  }
  try {
    const empresaId = req.usuario.empresa_id;
    let rows;
    try {
      [rows] = await db.query(
        `SELECT u.nombre,
                u.apellido,
                u.tipo_documento,
                u.cedula,
                u.email,
                u.rol,
                u.telefono,
                u.estado,
                u.puede_registrar_asistencia,
                o.nombre AS obra_nombre,
                o.codigo AS obra_codigo
         FROM usuarios u
         LEFT JOIN obras o ON o.id = u.obra_id
         WHERE u.empresa_id = ?
           AND u.rol IN ('administrador', 'inspector_sst', 'encargado')
         ORDER BY u.nombre ASC, u.apellido ASC, u.id ASC`,
        [empresaId]
      );
    } catch (colErr) {
      if (colErr.code === 'ER_BAD_FIELD_ERROR') {
        [rows] = await db.query(
          `SELECT u.nombre,
                  u.apellido,
                  u.tipo_documento,
                  u.cedula,
                  u.email,
                  u.rol,
                  u.telefono,
                  u.estado,
                  o.nombre AS obra_nombre,
                  o.codigo AS obra_codigo
           FROM usuarios u
           LEFT JOIN obras o ON o.id = u.obra_id
           WHERE u.empresa_id = ?
             AND u.rol IN ('administrador', 'inspector_sst', 'encargado')
           ORDER BY u.nombre ASC, u.apellido ASC, u.id ASC`,
          [empresaId]
        );
      } else {
        throw colErr;
      }
    }

    const workbook = await generarExcelUsuarios(rows);
    const fechaArchivo = fechaActualColombiaIso();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="base-datos-usuarios-${fechaArchivo}.xlsx"`
    );
    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const importarExcel = async (req, res) => {
  if (req.usuario?.rol !== 'administrador') {
    return error(res, 'Solo el administrador puede importar usuarios desde Excel.', 403);
  }
  if (!req.file || !req.file.buffer) {
    return error(res, 'Debes adjuntar un archivo Excel (.xlsx).', 400);
  }

  const parsed = await parsearYValidarPlantillaUsuarios(req.file.buffer);
  if (!parsed.ok) {
    return error(res, parsed.message, 400);
  }

  const empresaId = req.usuario.empresa_id;
  const errores = [];
  const correosPendientes = [];
  let importados = 0;

  let conn;
  try {
    conn = await db.getConnection();

    const [emailsRows] = await conn.query(
      'SELECT LOWER(TRIM(email)) AS email FROM usuarios WHERE email IS NOT NULL'
    );
    const emailsExistentes = new Set(emailsRows.map((r) => r.email).filter(Boolean));

    const [cedulasUserRows] = await conn.query(
      'SELECT cedula FROM usuarios WHERE empresa_id = ? AND cedula IS NOT NULL',
      [empresaId]
    );
    const cedulasExistentes = new Set(
      cedulasUserRows.map((r) => String(r.cedula || '').trim()).filter(Boolean)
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

    let tieneColPuedeRegistrar = false;
    try {
      const [colCheck] = await conn.query(
        `SELECT COUNT(*) AS total
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'usuarios'
           AND COLUMN_NAME = 'puede_registrar_asistencia'`
      );
      tieneColPuedeRegistrar = Number(colCheck?.[0]?.total || 0) > 0;
    } catch {
      tieneColPuedeRegistrar = false;
    }

    for (const fila of parsed.filas) {
      const nFila = fila._fila;
      const nombreNorm = normalizarTitleCase(fila.nombre || '');
      const apellidoNorm = normalizarTitleCase(fila.apellido || '');
      const tipoDocFinal = fila.tipo_documento ? String(fila.tipo_documento).trim() : 'CC';
      const cedulaLimpia = fila.cedula ? String(fila.cedula).trim() : '';
      const emailNorm = normalizarEmail(fila.email || '');
      const rolFinal = fila.rol ? String(fila.rol).trim().toLowerCase() : '';
      const telefonoLimpio = fila.telefono ? String(fila.telefono).trim() : '';
      const obraRaw = fila.obra ? String(fila.obra).trim() : '';
      const estadoFinal = fila.estado ? String(fila.estado).trim().toLowerCase() : 'activo';
      const puedeRegRaw = fila.puede_registrar_asistencia
        ? String(fila.puede_registrar_asistencia).trim().toUpperCase()
        : 'NO';
      const pwdTemporalRaw = fila.password_temporal ? String(fila.password_temporal).trim() : '';

      if (!nombreApellidoRegex.test(nombreNorm)) {
        errores.push({
          fila: nFila,
          email: emailNorm || '—',
          motivo: 'El nombre debe tener entre 2 y 50 caracteres y solo contener letras y espacios.'
        });
        continue;
      }
      if (!nombreApellidoRegex.test(apellidoNorm)) {
        errores.push({
          fila: nFila,
          email: emailNorm || '—',
          motivo: 'El apellido debe tener entre 2 y 50 caracteres y solo contener letras y espacios.'
        });
        continue;
      }
      if (!TIPOS_DOCUMENTO_VALIDOS.includes(tipoDocFinal)) {
        errores.push({
          fila: nFila,
          email: emailNorm || '—',
          motivo: 'El tipo de documento debe ser CC, CE, Pasaporte, TI o PEP.'
        });
        continue;
      }
      if (cedulaLimpia && !cedulaRegex.test(cedulaLimpia)) {
        errores.push({
          fila: nFila,
          email: emailNorm || '—',
          motivo: 'La cédula debe contener solo números y tener entre 5 y 15 dígitos.'
        });
        continue;
      }
      if (!emailNorm || !emailRegex.test(emailNorm)) {
        errores.push({
          fila: nFila,
          email: emailNorm || '—',
          motivo: 'El email es obligatorio y debe tener un formato válido.'
        });
        continue;
      }
      if (!ROLES_PLATAFORMA.includes(rolFinal)) {
        errores.push({
          fila: nFila,
          email: emailNorm,
          motivo: 'El rol debe ser administrador, inspector_sst o encargado.'
        });
        continue;
      }
      if (telefonoLimpio && !telefonoRegex.test(telefonoLimpio)) {
        errores.push({
          fila: nFila,
          email: emailNorm,
          motivo: 'El teléfono debe contener solo números y tener entre 7 y 15 dígitos.'
        });
        continue;
      }
      if (!ESTADOS_USUARIO_VALIDOS.includes(estadoFinal)) {
        errores.push({
          fila: nFila,
          email: emailNorm,
          motivo: 'El estado debe ser activo, inactivo o bloqueado.'
        });
        continue;
      }
      if (!['SI', 'SÍ', 'NO'].includes(puedeRegRaw)) {
        errores.push({
          fila: nFila,
          email: emailNorm,
          motivo: 'puede_registrar_asistencia debe ser SI o NO.'
        });
        continue;
      }
      if (pwdTemporalRaw && pwdTemporalRaw.length < 8) {
        errores.push({
          fila: nFila,
          email: emailNorm,
          motivo: 'La contraseña temporal debe tener mínimo 8 caracteres.'
        });
        continue;
      }
      if (emailsExistentes.has(emailNorm)) {
        errores.push({
          fila: nFila,
          email: emailNorm,
          motivo: `El email "${emailNorm}" ya está registrado o duplicado.`
        });
        continue;
      }
      if (cedulaLimpia && cedulasExistentes.has(cedulaLimpia)) {
        errores.push({
          fila: nFila,
          email: emailNorm,
          motivo: `La cédula "${cedulaLimpia}" ya está registrada en usuarios de la empresa.`
        });
        continue;
      }

      let obraId = null;
      if (obraRaw && rolFinal !== 'administrador') {
        const foundObra = obraMap.get(obraRaw.toLowerCase());
        if (!foundObra) {
          errores.push({
            fila: nFila,
            email: emailNorm,
            motivo: `La obra "${obraRaw}" no existe en tu empresa.`
          });
          continue;
        }
        obraId = foundObra;
      }

      const rawPwd = pwdTemporalRaw || crypto.randomBytes(6).toString('hex');
      const debeEnviarCorreo = !pwdTemporalRaw;
      const puedeRegistrarVal = ['SI', 'SÍ'].includes(puedeRegRaw) ? 1 : 0;

      try {
        const passwordHash = await bcrypt.hash(rawPwd, 10);
        await conn.beginTransaction();

        let userRes;
        if (tieneColPuedeRegistrar) {
          [userRes] = await conn.query(
            `INSERT INTO usuarios (empresa_id, nombre, apellido, email, password_hash, rol, obra_id, cedula, tipo_documento, telefono, estado, puede_registrar_asistencia)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              empresaId,
              nombreNorm,
              apellidoNorm,
              emailNorm,
              passwordHash,
              rolFinal,
              obraId,
              cedulaLimpia || null,
              tipoDocFinal,
              telefonoLimpio || null,
              estadoFinal,
              puedeRegistrarVal
            ]
          );
        } else {
          [userRes] = await conn.query(
            `INSERT INTO usuarios (empresa_id, nombre, apellido, email, password_hash, rol, obra_id, cedula, tipo_documento, telefono, estado)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              empresaId,
              nombreNorm,
              apellidoNorm,
              emailNorm,
              passwordHash,
              rolFinal,
              obraId,
              cedulaLimpia || null,
              tipoDocFinal,
              telefonoLimpio || null,
              estadoFinal
            ]
          );
        }

        const estadoTrab = estadoFinal === 'activo' ? 'activo' : 'inactivo';
        const [trabExiste] = await conn.query(
          `SELECT id FROM trabajadores WHERE empresa_id = ? AND (email = ? OR (? IS NOT NULL AND cedula = ?)) LIMIT 1`,
          [empresaId, emailNorm, cedulaLimpia || null, cedulaLimpia || null]
        );
        if (trabExiste.length) {
          await conn.query(
            `UPDATE trabajadores
             SET usuario_id = ?, rol_sistema = ?, nombre = ?, apellido = ?, tipo_documento = ?, telefono = ?, email = ?, estado = ?
             WHERE id = ?`,
            [
              userRes.insertId,
              rolFinal,
              nombreNorm,
              apellidoNorm,
              tipoDocFinal,
              telefonoLimpio || null,
              emailNorm,
              estadoTrab,
              trabExiste[0].id
            ]
          );
        } else {
          await conn.query(
            `INSERT INTO trabajadores (empresa_id, usuario_id, nombre, apellido, tipo_documento, cedula, telefono, email, rol_sistema, estado)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              empresaId,
              userRes.insertId,
              nombreNorm,
              apellidoNorm,
              tipoDocFinal,
              cedulaLimpia || `USR-${userRes.insertId}`,
              telefonoLimpio || null,
              emailNorm,
              rolFinal,
              estadoTrab
            ]
          );
        }

        if (obraId && estadoFinal === 'activo' && (rolFinal === 'inspector_sst' || rolFinal === 'encargado')) {
          await sincronizarResponsableEnObraSiVacio(conn, {
            obraId,
            empresaId,
            usuarioId: userRes.insertId,
            rol: rolFinal
          });
        }

        await conn.commit();
        importados++;
        emailsExistentes.add(emailNorm);
        if (cedulaLimpia) cedulasExistentes.add(cedulaLimpia);
        if (debeEnviarCorreo && estadoFinal === 'activo') {
          correosPendientes.push({
            email: emailNorm,
            nombre: nombreNorm,
            apellido: apellidoNorm,
            rol: rolFinal,
            passwordTemporal: rawPwd
          });
        }
      } catch (rowErr) {
        await conn.rollback();
        errores.push({
          fila: nFila,
          email: emailNorm,
          motivo:
            rowErr.code === 'ER_DUP_ENTRY'
              ? 'Usuario o cédula duplicada en base de datos.'
              : rowErr.message
        });
      }
    }

    const empresaNombre = correosPendientes.length ? await obtenerNombreEmpresa(empresaId, conn) : '';
    let emailsEnviados = 0;
    let emailsFallidos = 0;
    for (const mail of correosPendientes) {
      const rMail = await enviarCorreoBienvenida({ ...mail, empresaNombre });
      if (rMail?.enviado) emailsEnviados++;
      else emailsFallidos++;
    }

    return success(res, {
      total_filas: parsed.filas.length,
      importados,
      creados: importados,
      fallidos: errores.length,
      emails_enviados: emailsEnviados,
      emails_fallidos: emailsFallidos,
      errores
    });
  } catch (err) {
    return error(res, err.message, 500);
  } finally {
    if (conn) conn.release();
  }
};

module.exports = {
  listar,
  crear,
  actualizar,
  eliminar,
  reenviarCredenciales,
  descargarPlantilla,
  exportarExcel,
  importarExcel
};
