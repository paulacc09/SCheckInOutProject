-- Migración 004: Vínculo trabajadores <-> usuarios y rol_sistema (idempotente en MySQL 8/9)

SET @col_uid = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'trabajadores'
    AND COLUMN_NAME = 'usuario_id'
);
SET @sql_uid = IF(
  @col_uid = 0,
  'ALTER TABLE trabajadores ADD COLUMN usuario_id INT NULL AFTER empresa_id, ADD CONSTRAINT fk_trabajadores_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1'
);
PREPARE stmt_uid FROM @sql_uid;
EXECUTE stmt_uid;
DEALLOCATE PREPARE stmt_uid;

SET @col_rol = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'trabajadores'
    AND COLUMN_NAME = 'rol_sistema'
);
SET @sql_rol = IF(
  @col_rol = 0,
  "ALTER TABLE trabajadores ADD COLUMN rol_sistema ENUM('trabajador','encargado','inspector_sst','administrador') NOT NULL DEFAULT 'trabajador' AFTER subcargo_id",
  'SELECT 1'
);
PREPARE stmt_rol FROM @sql_rol;
EXECUTE stmt_rol;
DEALLOCATE PREPARE stmt_rol;
