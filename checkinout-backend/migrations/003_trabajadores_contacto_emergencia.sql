-- Migración 003: Agregar contacto de emergencia a trabajadores (idempotente en MySQL 8/9)

SET @col_nombre = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'trabajadores'
    AND COLUMN_NAME = 'contacto_emergencia_nombre'
);
SET @sql_nombre = IF(
  @col_nombre = 0,
  'ALTER TABLE trabajadores ADD COLUMN contacto_emergencia_nombre VARCHAR(150) NULL AFTER email',
  'SELECT 1'
);
PREPARE stmt_nombre FROM @sql_nombre;
EXECUTE stmt_nombre;
DEALLOCATE PREPARE stmt_nombre;

SET @col_celular = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'trabajadores'
    AND COLUMN_NAME = 'contacto_emergencia_celular'
);
SET @sql_celular = IF(
  @col_celular = 0,
  'ALTER TABLE trabajadores ADD COLUMN contacto_emergencia_celular VARCHAR(30) NULL AFTER contacto_emergencia_nombre',
  'SELECT 1'
);
PREPARE stmt_celular FROM @sql_celular;
EXECUTE stmt_celular;
DEALLOCATE PREPARE stmt_celular;
