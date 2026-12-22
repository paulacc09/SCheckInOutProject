-- Migración 005: Agregar fecha_ingreso y fecha_retiro a trabajadores (idempotente en MySQL 8/9)

SET @col_ingreso = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'trabajadores'
    AND COLUMN_NAME = 'fecha_ingreso'
);
SET @sql_ingreso = IF(
  @col_ingreso = 0,
  'ALTER TABLE trabajadores ADD COLUMN fecha_ingreso DATE NULL AFTER fecha_nacimiento',
  'SELECT 1'
);
PREPARE stmt_ingreso FROM @sql_ingreso;
EXECUTE stmt_ingreso;
DEALLOCATE PREPARE stmt_ingreso;

SET @col_retiro = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'trabajadores'
    AND COLUMN_NAME = 'fecha_retiro'
);
SET @sql_retiro = IF(
  @col_retiro = 0,
  'ALTER TABLE trabajadores ADD COLUMN fecha_retiro DATE NULL AFTER fecha_ingreso',
  'SELECT 1'
);
PREPARE stmt_retiro FROM @sql_retiro;
EXECUTE stmt_retiro;
DEALLOCATE PREPARE stmt_retiro;
