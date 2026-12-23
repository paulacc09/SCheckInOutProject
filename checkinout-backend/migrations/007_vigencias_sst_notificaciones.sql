-- Migración 007: Vigencias configurables SST en empresas y deduplicación de alertas (idempotente en MySQL 8/9)

SET @col_vig_examen = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'empresas'
    AND COLUMN_NAME = 'vigencia_examen_ingreso_meses'
);
SET @sql_vig_examen = IF(
  @col_vig_examen = 0,
  'ALTER TABLE empresas ADD COLUMN vigencia_examen_ingreso_meses INT NOT NULL DEFAULT 12',
  'SELECT 1'
);
PREPARE stmt_vig_examen FROM @sql_vig_examen;
EXECUTE stmt_vig_examen;
DEALLOCATE PREPARE stmt_vig_examen;

SET @col_vig_alturas = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'empresas'
    AND COLUMN_NAME = 'vigencia_curso_alturas_meses'
);
SET @sql_vig_alturas = IF(
  @col_vig_alturas = 0,
  'ALTER TABLE empresas ADD COLUMN vigencia_curso_alturas_meses INT NOT NULL DEFAULT 12',
  'SELECT 1'
);
PREPARE stmt_vig_alturas FROM @sql_vig_alturas;
EXECUTE stmt_vig_alturas;
DEALLOCATE PREPARE stmt_vig_alturas;

SET @col_dias_aviso = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'empresas'
    AND COLUMN_NAME = 'dias_aviso_vencimiento_sst'
);
SET @sql_dias_aviso = IF(
  @col_dias_aviso = 0,
  'ALTER TABLE empresas ADD COLUMN dias_aviso_vencimiento_sst INT NOT NULL DEFAULT 30',
  'SELECT 1'
);
PREPARE stmt_dias_aviso FROM @sql_dias_aviso;
EXECUTE stmt_dias_aviso;
DEALLOCATE PREPARE stmt_dias_aviso;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
