const { normalizarTitleCase } = require('../utils/texto');

const hasColumn = async (executor, tableName, columnName) => {
  const [rows] = await executor.query(
    `SELECT COUNT(*) AS total
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND COLUMN_NAME = ?`,
    [tableName, columnName]
  );
  return Number(rows[0]?.total || 0) > 0;
};

/**
 * Ejecuta de forma idempotente las migraciones 001 a 007.
 * Acepta un pool o conexión compatible con mysql2/promise (`.query()`).
 */
async function runMigrations(executor) {
  if (!(await hasColumn(executor, 'obras', 'encargado_id'))) {
    await executor.query(
      `ALTER TABLE obras
       ADD COLUMN encargado_id INT NULL AFTER responsable_sst_id,
       ADD CONSTRAINT fk_obras_encargado
         FOREIGN KEY (encargado_id) REFERENCES usuarios(id)
         ON DELETE SET NULL ON UPDATE CASCADE`
    );
  }

  await executor.query(`
    CREATE TABLE IF NOT EXISTS traspasos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      empresa_id INT NOT NULL,
      trabajador_id INT NOT NULL,
      obra_origen_id INT NOT NULL,
      obra_destino_id INT NOT NULL,
      solicitado_por INT NOT NULL,
      aprobado_por INT NULL,
      estado ENUM('pendiente', 'aprobado', 'rechazado') NOT NULL DEFAULT 'pendiente',
      motivo TEXT NULL,
      observaciones TEXT NULL,
      fecha_traspaso DATE NULL,
      fecha_resolucion TIMESTAMP NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_traspasos_empresa_estado (empresa_id, estado),
      INDEX idx_traspasos_trabajador (trabajador_id),
      CONSTRAINT fk_traspasos_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE CASCADE,
      CONSTRAINT fk_traspasos_trabajador FOREIGN KEY (trabajador_id) REFERENCES trabajadores(id) ON DELETE CASCADE,
      CONSTRAINT fk_traspasos_obra_origen FOREIGN KEY (obra_origen_id) REFERENCES obras(id) ON DELETE CASCADE,
      CONSTRAINT fk_traspasos_obra_destino FOREIGN KEY (obra_destino_id) REFERENCES obras(id) ON DELETE CASCADE,
      CONSTRAINT fk_traspasos_solicitado FOREIGN KEY (solicitado_por) REFERENCES usuarios(id) ON DELETE RESTRICT,
      CONSTRAINT fk_traspasos_aprobado FOREIGN KEY (aprobado_por) REFERENCES usuarios(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  if (!(await hasColumn(executor, 'trabajadores', 'contacto_emergencia_nombre'))) {
    await executor.query(
      `ALTER TABLE trabajadores
       ADD COLUMN contacto_emergencia_nombre VARCHAR(150) NULL AFTER email`
    );
  }

  if (!(await hasColumn(executor, 'trabajadores', 'contacto_emergencia_celular'))) {
    await executor.query(
      `ALTER TABLE trabajadores
       ADD COLUMN contacto_emergencia_celular VARCHAR(30) NULL AFTER contacto_emergencia_nombre`
    );
  }

  if (!(await hasColumn(executor, 'trabajadores', 'usuario_id'))) {
    await executor.query(
      `ALTER TABLE trabajadores
       ADD COLUMN usuario_id INT NULL AFTER empresa_id,
       ADD CONSTRAINT fk_trabajadores_usuario
         FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
         ON DELETE SET NULL ON UPDATE CASCADE`
    );
  }

  if (!(await hasColumn(executor, 'trabajadores', 'rol_sistema'))) {
    await executor.query(
      `ALTER TABLE trabajadores
       ADD COLUMN rol_sistema ENUM('trabajador','encargado','inspector_sst','administrador') NOT NULL DEFAULT 'trabajador' AFTER subcargo_id`
    );
  }

  if (!(await hasColumn(executor, 'trabajadores', 'fecha_ingreso'))) {
    await executor.query(
      `ALTER TABLE trabajadores
       ADD COLUMN fecha_ingreso DATE NULL AFTER fecha_nacimiento`
    );
  }

  if (!(await hasColumn(executor, 'trabajadores', 'fecha_retiro'))) {
    await executor.query(
      `ALTER TABLE trabajadores
       ADD COLUMN fecha_retiro DATE NULL AFTER fecha_ingreso`
    );
  }

  if (!(await hasColumn(executor, 'trabajadores', 'fecha_examen_ingreso'))) {
    await executor.query(
      `ALTER TABLE trabajadores
       ADD COLUMN fecha_examen_ingreso DATE NULL AFTER fecha_retiro`
    );
  }

  if (!(await hasColumn(executor, 'trabajadores', 'fecha_curso_alturas'))) {
    await executor.query(
      `ALTER TABLE trabajadores
       ADD COLUMN fecha_curso_alturas DATE NULL AFTER fecha_examen_ingreso`
    );
  }

  if (!(await hasColumn(executor, 'empresas', 'vigencia_examen_ingreso_meses'))) {
    await executor.query(
      `ALTER TABLE empresas
       ADD COLUMN vigencia_examen_ingreso_meses INT NOT NULL DEFAULT 12`
    );
  }

  if (!(await hasColumn(executor, 'empresas', 'vigencia_curso_alturas_meses'))) {
    await executor.query(
      `ALTER TABLE empresas
       ADD COLUMN vigencia_curso_alturas_meses INT NOT NULL DEFAULT 12`
    );
  }

  if (!(await hasColumn(executor, 'empresas', 'dias_aviso_vencimiento_sst'))) {
    await executor.query(
      `ALTER TABLE empresas
       ADD COLUMN dias_aviso_vencimiento_sst INT NOT NULL DEFAULT 30`
    );
  }

  await executor.query(`
    CREATE TABLE IF NOT EXISTS alertas_vencimiento_sst (
      id INT AUTO_INCREMENT PRIMARY KEY,
      empresa_id INT NOT NULL,
      usuario_id INT NOT NULL,
      trabajador_id INT NOT NULL,
      tipo_documento ENUM('examen_ingreso', 'curso_alturas') NOT NULL,
      fecha_vencimiento DATE NOT NULL,
      estado_alerta ENUM('proximo', 'vencido') NOT NULL,
      notificacion_id INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_alerta_sst_dedup (
        empresa_id,
        usuario_id,
        trabajador_id,
        tipo_documento,
        fecha_vencimiento,
        estado_alerta
      ),
      INDEX idx_alertas_sst_empresa_trab (empresa_id, trabajador_id),
      CONSTRAINT fk_alertas_sst_empresa FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE CASCADE,
      CONSTRAINT fk_alertas_sst_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
      CONSTRAINT fk_alertas_sst_trabajador FOREIGN KEY (trabajador_id) REFERENCES trabajadores(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Sincronizar usuarios existentes hacia trabajadores (idempotente)
  await executor.query(`
    UPDATE trabajadores t
    JOIN usuarios u ON u.empresa_id = t.empresa_id
      AND ((t.email IS NOT NULL AND t.email = u.email) OR (t.cedula IS NOT NULL AND u.cedula IS NOT NULL AND t.cedula = u.cedula))
    SET t.usuario_id = u.id,
        t.rol_sistema = u.rol
    WHERE t.usuario_id IS NULL
      AND u.rol IN ('encargado', 'inspector_sst', 'administrador')
  `);

  await executor.query(`
    INSERT INTO trabajadores (empresa_id, usuario_id, nombre, apellido, tipo_documento, cedula, telefono, email, rol_sistema, estado)
    SELECT u.empresa_id, u.id, u.nombre, u.apellido, COALESCE(NULLIF(u.tipo_documento, ''), 'CC'),
           COALESCE(NULLIF(u.cedula, ''), CONCAT('USR-', u.id)),
           u.telefono, u.email, u.rol,
           CASE WHEN u.estado = 'inactivo' THEN 'inactivo' ELSE 'activo' END
    FROM usuarios u
    LEFT JOIN trabajadores t ON t.usuario_id = u.id
    WHERE t.id IS NULL
      AND u.rol IN ('encargado', 'inspector_sst', 'administrador')
  `);

  await normalizarTextosExistentes(executor);
  await sincronizarTrabajadoresRetirados(executor);
}

async function sincronizarTrabajadoresRetirados(executor) {
  await executor.query(`
    UPDATE trabajadores
    SET estado = 'inactivo'
    WHERE fecha_retiro IS NOT NULL
      AND fecha_retiro <= CURDATE()
      AND estado = 'activo'
  `);

  await executor.query(`
    UPDATE asignaciones a
    INNER JOIN trabajadores t ON t.id = a.trabajador_id
    SET a.estado = 'retirado',
        a.fecha_retiro = COALESCE(a.fecha_retiro, t.fecha_retiro)
    WHERE a.estado = 'activo'
      AND t.fecha_retiro IS NOT NULL
      AND t.fecha_retiro <= CURDATE()
  `);

  await executor.query(`
    UPDATE usuarios u
    INNER JOIN trabajadores t ON t.usuario_id = u.id
    SET u.estado = 'inactivo',
        u.obra_id = NULL
    WHERE t.fecha_retiro IS NOT NULL
      AND t.fecha_retiro <= CURDATE()
      AND u.estado = 'activo'
      AND u.rol <> 'administrador'
  `);
}

const TABLAS_NORMALIZACION = [
  { tabla: 'obras', columnas: ['nombre', 'ciudad', 'direccion'] },
  { tabla: 'usuarios', columnas: ['nombre', 'apellido'] },
  { tabla: 'trabajadores', columnas: ['nombre', 'apellido', 'contacto_emergencia_nombre'] },
  { tabla: 'empresas', columnas: ['nombre', 'direccion', 'representante_legal'] },
  { tabla: 'subcargos', columnas: ['nombre'] },
  { tabla: 'dispositivos', columnas: ['nombre'] }
];

async function normalizarTextosExistentes(executor) {
  for (const { tabla, columnas } of TABLAS_NORMALIZACION) {
    try {
      const [rows] = await executor.query(
        `SELECT id, ${columnas.join(', ')} FROM ${tabla}`
      );
      if (!Array.isArray(rows) || rows.length === 0) continue;

      for (const row of rows) {
        const sets = [];
        const params = [];
        for (const col of columnas) {
          const actual = row[col];
          if (actual == null || String(actual).trim() === '') continue;
          const normalizado = normalizarTitleCase(actual);
          if (normalizado !== actual) {
            sets.push(`${col} = ?`);
            params.push(normalizado);
          }
        }
        if (sets.length > 0) {
          params.push(row.id);
          await executor.query(
            `UPDATE ${tabla} SET ${sets.join(', ')} WHERE id = ?`,
            params
          );
        }
      }
    } catch (err) {
      // Si alguna tabla aún no existe en entornos parciales, no detener el arranque
      console.error(`⚠️ Error normalizando textos existentes en ${tabla}:`, err.message);
    }
  }
}

async function runCli() {
  const pool = require('./db');
  await runMigrations(pool);
  console.log('✅ Migraciones 001 a 007 y normalización de textos verificadas/aplicadas');
  await pool.end();
}

module.exports = { runMigrations, normalizarTextosExistentes, sincronizarTrabajadoresRetirados, runCli };
