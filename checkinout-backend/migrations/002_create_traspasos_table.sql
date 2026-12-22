-- Migración 002: Creación de tabla traspasos para movimientos de personal entre obras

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
  
  CONSTRAINT fk_traspasos_empresa 
    FOREIGN KEY (empresa_id) REFERENCES empresas(id) 
    ON DELETE CASCADE,
  CONSTRAINT fk_traspasos_trabajador 
    FOREIGN KEY (trabajador_id) REFERENCES trabajadores(id) 
    ON DELETE CASCADE,
  CONSTRAINT fk_traspasos_obra_origen 
    FOREIGN KEY (obra_origen_id) REFERENCES obras(id) 
    ON DELETE CASCADE,
  CONSTRAINT fk_traspasos_obra_destino 
    FOREIGN KEY (obra_destino_id) REFERENCES obras(id) 
    ON DELETE CASCADE,
  CONSTRAINT fk_traspasos_solicitado 
    FOREIGN KEY (solicitado_por) REFERENCES usuarios(id) 
    ON DELETE RESTRICT,
  CONSTRAINT fk_traspasos_aprobado 
    FOREIGN KEY (aprobado_por) REFERENCES usuarios(id) 
    ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_traspasos_empresa_estado ON traspasos(empresa_id, estado);
CREATE INDEX idx_traspasos_trabajador ON traspasos(trabajador_id);
