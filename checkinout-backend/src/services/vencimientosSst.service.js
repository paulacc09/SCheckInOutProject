const db = require('../config/db');
const { crearNotificacion } = require('../utils/notificaciones');

const ROLES_DESTINATARIOS_SST = ['administrador', 'inspector_sst'];
const DEFAULT_VIGENCIA_EXAMEN_MESES = 12;
const DEFAULT_VIGENCIA_ALTURAS_MESES = 12;
const DEFAULT_DIAS_AVISO_SST = 30;
const THROTTLE_MS = 30 * 60 * 1000; // 30 minutos por empresa
const SCHEDULER_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 horas

const ETIQUETA_DOCUMENTO = {
  examen_ingreso: 'Examen médico de ingreso',
  curso_alturas: 'Curso de trabajo en alturas'
};

const ultimaEjecucionPorEmpresa = new Map();
let schedulerTimer = null;

function normalizarFechaIso(val) {
  if (val == null || val === '') return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function fechaHoyColombiaIso(referencia = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(referencia);
  } catch {
    return referencia.toISOString().slice(0, 10);
  }
}

function sumarMesesIso(fechaIso, meses) {
  const iso = normalizarFechaIso(fechaIso);
  const nMeses = Number(meses);
  if (!iso || !Number.isFinite(nMeses)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const totalMeses = y * 12 + (m - 1) + Math.trunc(nMeses);
  const nuevoY = Math.floor(totalMeses / 12);
  const nuevoM = ((totalMeses % 12) + 12) % 12;
  const ultimoDiaMes = new Date(Date.UTC(nuevoY, nuevoM + 1, 0)).getUTCDate();
  const nuevoD = Math.min(d, ultimoDiaMes);
  return `${String(nuevoY).padStart(4, '0')}-${String(nuevoM + 1).padStart(2, '0')}-${String(nuevoD).padStart(2, '0')}`;
}

function diferenciaDiasIso(fechaDestinoIso, fechaBaseIso) {
  const [y1, m1, d1] = fechaDestinoIso.split('-').map(Number);
  const [y2, m2, d2] = fechaBaseIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t1 - t2) / (1000 * 60 * 60 * 24));
}

function evaluarDocumentoSST({ fechaRealizacion, vigenciaMeses, diasAviso, hoyIso = fechaHoyColombiaIso() }) {
  const iso = normalizarFechaIso(fechaRealizacion);
  if (!iso) return null;
  const fechaVencimiento = sumarMesesIso(iso, vigenciaMeses);
  if (!fechaVencimiento) return null;
  const diasRestantes = diferenciaDiasIso(fechaVencimiento, hoyIso);

  let estado = 'vigente';
  if (diasRestantes < 0) {
    estado = 'vencido';
  } else if (diasRestantes <= Number(diasAviso)) {
    estado = 'proximo';
  }

  return {
    estado,
    fechaVencimiento,
    diasRestantes
  };
}

function filtrarDestinatariosSST(usuarios = []) {
  return (Array.isArray(usuarios) ? usuarios : []).filter(
    (u) =>
      u &&
      ROLES_DESTINATARIOS_SST.includes(u.rol) &&
      (u.estado == null || u.estado === 'activo')
  );
}

function construirContenidoNotificacion({ trabajador, tipoDocumento, evaluacion }) {
  const nombreCompleto = `${trabajador.nombre || ''} ${trabajador.apellido || ''}`.trim() || 'Trabajador';
  const cedula = trabajador.cedula ? ` (CC ${trabajador.cedula})` : '';
  const etiqueta = ETIQUETA_DOCUMENTO[tipoDocumento] || tipoDocumento;
  const fechaVenc = evaluacion.fechaVencimiento;

  if (evaluacion.estado === 'vencido') {
    return {
      tipo: 'documento_vencido',
      titulo: `${etiqueta} vencido`,
      mensaje: `El ${etiqueta.toLowerCase()} de ${nombreCompleto}${cedula} venció el ${fechaVenc}.`
    };
  }

  const detalleDias =
    evaluacion.diasRestantes === 0
      ? 'vence hoy'
      : evaluacion.diasRestantes === 1
        ? 'vence en 1 día'
        : `vence en ${evaluacion.diasRestantes} días`;

  return {
    tipo: 'documento_por_vencer',
    titulo: `${etiqueta} próximo a vencer`,
    mensaje: `El ${etiqueta.toLowerCase()} de ${nombreCompleto}${cedula} ${detalleDias} (${fechaVenc}).`
  };
}

function claveDedup({ usuarioId, trabajadorId, tipoDocumento, fechaVencimiento, estadoAlerta }) {
  return `${usuarioId}|${trabajadorId}|${tipoDocumento}|${fechaVencimiento}|${estadoAlerta}`;
}

async function verificarVencimientosSST(empresaId, options = {}) {
  const {
    executor = db,
    notificador = crearNotificacion,
    hoyIso = fechaHoyColombiaIso(),
    trabajadorId = null
  } = options;

  if (!empresaId) {
    return { evaluados: 0, notificacionesCreadas: 0 };
  }

  const [empRows] = await executor.query(
    `SELECT id,
            vigencia_examen_ingreso_meses,
            vigencia_curso_alturas_meses,
            dias_aviso_vencimiento_sst
     FROM empresas
     WHERE id = ?
     LIMIT 1`,
    [empresaId]
  );
  if (!empRows.length) {
    return { evaluados: 0, notificacionesCreadas: 0 };
  }

  const cfg = empRows[0];
  const vigenciaExamen = Number(cfg.vigencia_examen_ingreso_meses || DEFAULT_VIGENCIA_EXAMEN_MESES);
  const vigenciaAlturas = Number(cfg.vigencia_curso_alturas_meses || DEFAULT_VIGENCIA_ALTURAS_MESES);
  const diasAviso = Number(cfg.dias_aviso_vencimiento_sst || DEFAULT_DIAS_AVISO_SST);

  const [destinatariosRaw] = await executor.query(
    `SELECT id, rol, estado
     FROM usuarios
     WHERE empresa_id = ?
       AND estado = 'activo'
       AND rol IN ('administrador', 'inspector_sst')`,
    [empresaId]
  );
  const destinatarios = filtrarDestinatariosSST(destinatariosRaw);
  if (!destinatarios.length) {
    return { evaluados: 0, notificacionesCreadas: 0 };
  }

  const trabParams = [empresaId, hoyIso];
  let trabFilter = '';
  if (trabajadorId) {
    trabFilter = ' AND id = ?';
    trabParams.push(trabajadorId);
  }

  const [trabajadores] = await executor.query(
    `SELECT id, nombre, apellido, cedula, fecha_examen_ingreso, fecha_curso_alturas
     FROM trabajadores
     WHERE empresa_id = ?
       AND estado = 'activo'
       AND (fecha_retiro IS NULL OR fecha_retiro > ?)
       AND (fecha_examen_ingreso IS NOT NULL OR fecha_curso_alturas IS NOT NULL)
       ${trabFilter}`,
    trabParams
  );

  if (!trabajadores.length) {
    return { evaluados: 0, notificacionesCreadas: 0 };
  }

  const dedupParams = [empresaId];
  let dedupFilter = '';
  if (trabajadorId) {
    dedupFilter = ' AND trabajador_id = ?';
    dedupParams.push(trabajadorId);
  }

  const [existentesRows] = await executor.query(
    `SELECT usuario_id, trabajador_id, tipo_documento, fecha_vencimiento, estado_alerta
     FROM alertas_vencimiento_sst
     WHERE empresa_id = ?${dedupFilter}`,
    dedupParams
  );

  const yaNotificadas = new Set(
    (existentesRows || []).map((r) =>
      claveDedup({
        usuarioId: r.usuario_id,
        trabajadorId: r.trabajador_id,
        tipoDocumento: r.tipo_documento,
        fechaVencimiento: normalizarFechaIso(r.fecha_vencimiento),
        estadoAlerta: r.estado_alerta
      })
    )
  );

  let notificacionesCreadas = 0;

  for (const trabajador of trabajadores) {
    const evaluaciones = [
      {
        tipoDocumento: 'examen_ingreso',
        evaluacion: evaluarDocumentoSST({
          fechaRealizacion: trabajador.fecha_examen_ingreso,
          vigenciaMeses: vigenciaExamen,
          diasAviso,
          hoyIso
        })
      },
      {
        tipoDocumento: 'curso_alturas',
        evaluacion: evaluarDocumentoSST({
          fechaRealizacion: trabajador.fecha_curso_alturas,
          vigenciaMeses: vigenciaAlturas,
          diasAviso,
          hoyIso
        })
      }
    ];

    for (const item of evaluaciones) {
      if (!item.evaluacion || item.evaluacion.estado === 'vigente') continue;

      const contenido = construirContenidoNotificacion({
        trabajador,
        tipoDocumento: item.tipoDocumento,
        evaluacion: item.evaluacion
      });

      for (const dest of destinatarios) {
        const key = claveDedup({
          usuarioId: dest.id,
          trabajadorId: trabajador.id,
          tipoDocumento: item.tipoDocumento,
          fechaVencimiento: item.evaluacion.fechaVencimiento,
          estadoAlerta: item.evaluacion.estado
        });
        if (yaNotificadas.has(key)) continue;

        const [insRes] = await executor.query(
          `INSERT IGNORE INTO alertas_vencimiento_sst
            (empresa_id, usuario_id, trabajador_id, tipo_documento, fecha_vencimiento, estado_alerta)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            empresaId,
            dest.id,
            trabajador.id,
            item.tipoDocumento,
            item.evaluacion.fechaVencimiento,
            item.evaluacion.estado
          ]
        );

        yaNotificadas.add(key);

        if (Number(insRes?.affectedRows || 0) > 0) {
          try {
            const notifId = await notificador({
              empresa_id: empresaId,
              usuario_destino_id: dest.id,
              usuario_origen_id: null,
              tipo: contenido.tipo,
              titulo: contenido.titulo,
              mensaje: contenido.mensaje,
              referencia_id: trabajador.id,
              referencia_tabla: 'trabajadores'
            });
            notificacionesCreadas++;
            if (notifId && insRes.insertId) {
              await executor.query(
                `UPDATE alertas_vencimiento_sst SET notificacion_id = ? WHERE id = ?`,
                [notifId, insRes.insertId]
              );
            }
          } catch (notifErr) {
            if (insRes.insertId) {
              await executor.query(
                `DELETE FROM alertas_vencimiento_sst WHERE id = ?`,
                [insRes.insertId]
              ).catch(() => {});
            }
            console.error('Error creando notificación SST:', notifErr.message);
          }
        }
      }
    }
  }

  return { evaluados: trabajadores.length, notificacionesCreadas };
}

async function verificarVencimientosTodasLasEmpresas(options = {}) {
  const executor = options.executor || db;
  const [empresas] = await executor.query('SELECT id FROM empresas');
  let totalCreadas = 0;
  for (const emp of empresas) {
    try {
      const res = await verificarVencimientosSST(emp.id, options);
      totalCreadas += res.notificacionesCreadas;
    } catch (err) {
      console.error(`⚠️ Error evaluando vencimientos SST empresa ${emp.id}:`, err.message);
    }
  }
  return { empresasEvaluadas: empresas.length, notificacionesCreadas: totalCreadas };
}

async function verificarVencimientosSSTConThrottle(empresaId, throttleMs = THROTTLE_MS) {
  if (!empresaId) return;
  const ahora = Date.now();
  const ultima = ultimaEjecucionPorEmpresa.get(empresaId) || 0;
  if (ahora - ultima < throttleMs) return;
  ultimaEjecucionPorEmpresa.set(empresaId, ahora);
  try {
    await verificarVencimientosSST(empresaId);
  } catch (err) {
    ultimaEjecucionPorEmpresa.delete(empresaId);
    console.error(`⚠️ Error en evaluación throttled SST (empresa ${empresaId}):`, err.message);
  }
}

function iniciarSchedulerVencimientosSST() {
  if (process.env.SKIP_DB_INIT_CHECK === 'true') return null;
  if (schedulerTimer) return schedulerTimer;

  const ejecutarCiclo = () => {
    verificarVencimientosTodasLasEmpresas().catch((err) => {
      console.error('⚠️ Error en scheduler de vencimientos SST:', err.message);
    });
  };

  Promise.resolve(db.migrationsReady)
    .then(() => ejecutarCiclo())
    .catch(() => {});

  schedulerTimer = setInterval(ejecutarCiclo, SCHEDULER_INTERVAL_MS);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
  return schedulerTimer;
}

module.exports = {
  ROLES_DESTINATARIOS_SST,
  DEFAULT_VIGENCIA_EXAMEN_MESES,
  DEFAULT_VIGENCIA_ALTURAS_MESES,
  DEFAULT_DIAS_AVISO_SST,
  normalizarFechaIso,
  fechaHoyColombiaIso,
  sumarMesesIso,
  diferenciaDiasIso,
  evaluarDocumentoSST,
  filtrarDestinatariosSST,
  construirContenidoNotificacion,
  verificarVencimientosSST,
  verificarVencimientosTodasLasEmpresas,
  verificarVencimientosSSTConThrottle,
  iniciarSchedulerVencimientosSST
};
