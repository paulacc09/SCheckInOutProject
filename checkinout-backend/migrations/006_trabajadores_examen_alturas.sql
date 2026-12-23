-- Migración 006: Agregar fecha_examen_ingreso y fecha_curso_alturas a trabajadores (idempotente en MySQL 8/9)

SET @col_examen = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'trabajadores'
    AND COLUMN_NAME = 'fecha_examen_ingreso'
);
SET @sql_examen = IF(
  @col_examen = 0,
  'ALTER TABLE trabajadores ADD COLUMN fecha_examen_ingreso DATE NULL AFTER fecha_retiro',
  'SELECT 1'
);
PREPARE stmt_examen FROM @sql_examen;
EXECUTE stmt_examen;
DEALLOCATE PREPARE stmt_examen;

SET @col_alturas = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'trabajadores'
    AND COLUMN_NAME = 'fecha_curso_alturas'
);
SET @sql_alturas = IF(
  @col_alturas = 0,
  'ALTER TABLE trabajadores ADD COLUMN fecha_curso_alturas DATE NULL AFTER fecha_examen_ingreso',
  'SELECT 1'
);
PREPARE stmt_alturas FROM @sql_alturas;
EXECUTE stmt_alturas;
DEALLOCATE PREPARE stmt_alturas;
