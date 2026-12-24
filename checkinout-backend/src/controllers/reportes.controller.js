const db = require('../config/db');
const { success, error } = require('../utils/response');
const { crearNotificacion } = require('../utils/notificaciones');
const { obtenerNombreCompleto } = require('../utils/usuario');
const {
  ROLES_CON_OBRA,
  obtenerObrasAsignadasUsuario,
  usuarioTieneAccesoAObra
} = require('../utils/obrasUsuario');
const {
  DEFAULT_VIGENCIA_EXAMEN_MESES,
  DEFAULT_VIGENCIA_ALTURAS_MESES,
  DEFAULT_DIAS_AVISO_SST,
  normalizarFechaIso,
  fechaHoyColombiaIso,
  evaluarDocumentoSST
} = require('../services/vencimientosSst.service');
const { generarExcelVigenciasSST } = require('../utils/vigenciasSstExcel');

const resolverObraReporte = async (req, obraIdRaw) => {
  const obraStr = obraIdRaw != null && String(obraIdRaw).trim() !== '' ? String(obraIdRaw).trim() : null;
  if (!ROLES_CON_OBRA.has(req.usuario?.rol)) {
    return { autorizado: true, obraId: obraStr };
  }
  if (obraStr) {
    const tieneAcceso = await usuarioTieneAccesoAObra(db, {
      usuarioId: req.usuario.id,
      empresaId: req.usuario.empresa_id,
      rol: req.usuario.rol,
      obraId: obraStr
    });
    if (!tieneAcceso) return { autorizado: false, obraId: null };
    return { autorizado: true, obraId: obraStr };
  }
  const obras = await obtenerObrasAsignadasUsuario(db, {
    usuarioId: req.usuario.id,
    empresaId: req.usuario.empresa_id,
    rol: req.usuario.rol
  });
  if (!obras.length) return { autorizado: true, obraId: null, sinObras: true };
  return { autorizado: true, obraId: String(obras[0].id) };
};

const obtenerRowsAsistenciaDiaria = async ({ fecha_inicio, fecha_fin, obra_id, empresa_id }) => {
  let query = `
    SELECT
      t.id AS trabajador_id,
      CONCAT(t.nombre, ' ', t.apellido) AS trabajador,
      t.cedula,
      DATE(r.timestamp) AS fecha,
      MIN(CASE WHEN r.tipo = 'ingreso' THEN r.timestamp END) AS hora_entrada,
      MAX(CASE WHEN r.tipo = 'salida' THEN r.timestamp END) AS hora_salida,
      o.nombre AS obra
    FROM registros_asistencia r
    JOIN trabajadores t ON t.id = r.trabajador_id
    JOIN obras o ON o.id = r.obra_id
    WHERE t.empresa_id = ?
      AND DATE(r.timestamp) BETWEEN ? AND ?
      AND r.estado = 'valido'
  `;
  const params = [empresa_id, fecha_inicio, fecha_fin];
  if (obra_id) {
    query += ' AND r.obra_id = ?';
    params.push(obra_id);
  }
  query +=
    ' GROUP BY t.id, t.nombre, t.apellido, t.cedula, DATE(r.timestamp), o.id, o.nombre ORDER BY DATE(r.timestamp), t.nombre, t.apellido';
  const [rows] = await db.query(query, params);
  return rows;
};

const obtenerRowsAusencias = async ({ fecha, obra_id, empresa_id }) => {
  let query = `
      SELECT
        t.id,
        CONCAT(t.nombre, ' ', t.apellido) AS trabajador,
        t.cedula,
        COALESCE(MAX(o.nombre), 'Sin asignar') AS obra
      FROM trabajadores t
      ${
        obra_id
          ? "JOIN asignaciones a ON a.trabajador_id = t.id AND a.estado = 'activo' AND a.obra_id = ?"
          : "LEFT JOIN asignaciones a ON a.trabajador_id = t.id AND a.estado = 'activo'"
      }
      LEFT JOIN obras o ON o.id = a.obra_id AND o.empresa_id = t.empresa_id
      WHERE t.empresa_id = ?
        AND t.estado = 'activo'
        AND (t.fecha_retiro IS NULL OR t.fecha_retiro > ?)
        AND NOT EXISTS (
          SELECT 1 FROM registros_asistencia r
          WHERE r.trabajador_id = t.id
            AND DATE(r.timestamp) = ?
            AND r.tipo = 'ingreso'
            AND r.estado = 'valido'
            ${obra_id ? 'AND r.obra_id = ?' : ''}
        )
      GROUP BY t.id, t.nombre, t.apellido, t.cedula
      ORDER BY t.apellido ASC, t.nombre ASC
    `;
  const params = obra_id
    ? [obra_id, empresa_id, fecha, fecha, obra_id]
    : [empresa_id, fecha, fecha];
  const [rows] = await db.query(query, params);
  return rows;
};

const obtenerRowsAusenciasRango = async ({ fecha_inicio, fecha_fin, obra_id, empresa_id }) => {
  const hoy = fechaHoyColombiaIso();
  const fechaDesde = fecha_inicio || hoy;
  // Acotar fechaHasta para nunca computar días futuros más allá de hoy
  const fechaHasta = (fecha_fin && fecha_fin < hoy) ? fecha_fin : hoy;

  // Si el inicio es futuro respecto a hoy, no hay ausencias transcurridas
  if (fechaDesde > fechaHasta) {
    return [];
  }

  let query = `
      WITH RECURSIVE fechas_rango (fecha) AS (
        SELECT CAST(? AS DATE) AS fecha
        UNION ALL
        SELECT fecha + INTERVAL 1 DAY
        FROM fechas_rango
        WHERE fecha < CAST(? AS DATE)
      )
      SELECT
        t.id,
        CONCAT(t.nombre, ' ', t.apellido) AS trabajador,
        t.cedula,
        COALESCE(MAX(o.nombre), 'Sin asignar') AS obra,
        COUNT(DISTINCT fr.fecha) AS total_ausencias
      FROM trabajadores t
      ${obra_id 
        ? "JOIN asignaciones a ON a.trabajador_id = t.id AND a.estado = 'activo' AND a.obra_id = ?" 
        : "LEFT JOIN asignaciones a ON a.trabajador_id = t.id AND a.estado = 'activo'"}
      LEFT JOIN obras o ON o.id = a.obra_id AND o.empresa_id = t.empresa_id
      CROSS JOIN fechas_rango fr
      WHERE t.empresa_id = ?
        AND t.estado = 'activo'
        AND (t.fecha_retiro IS NULL OR t.fecha_retiro > fr.fecha)
        -- Excluir fines de semana (1 = Domingo, 7 = Sábado en MySQL)
        AND DAYOFWEEK(fr.fecha) NOT IN (1, 7)
        -- No imputar ausencias previas a la asignación o vinculación del trabajador
        AND fr.fecha >= COALESCE(DATE(a.fecha_asignacion), DATE(t.fecha_ingreso), DATE(t.created_at))
        AND NOT EXISTS (
          SELECT 1 FROM registros_asistencia r
          WHERE r.trabajador_id = t.id
            AND DATE(r.timestamp) = fr.fecha
            AND r.tipo = 'ingreso'
            AND r.estado = 'valido'
            ${obra_id ? 'AND r.obra_id = ?' : ''}
        )
      GROUP BY t.id, t.nombre, t.apellido, t.cedula
      HAVING total_ausencias > 0
      ORDER BY total_ausencias DESC, t.apellido ASC, t.nombre ASC
    `;
  const params = [fechaDesde, fechaHasta];
  if (obra_id) params.push(obra_id);
  params.push(empresa_id);
  if (obra_id) params.push(obra_id);
  const [rows] = await db.query(query, params);
  return rows;
};

const obtenerRowsHorasTrabajadas = async ({ fecha_inicio, fecha_fin, obra_id, empresa_id }) => {
  let query = `
      SELECT
        d.trabajador_id,
        d.trabajador,
        d.cedula,
        GROUP_CONCAT(DISTINCT d.obra ORDER BY d.obra SEPARATOR ', ') AS obra,
        ROUND(SUM(d.minutos_dia) / 60, 2) AS total_horas,
        COUNT(DISTINCT d.fecha) AS dias_trabajados
      FROM (
        SELECT
          t.id AS trabajador_id,
          CONCAT(t.nombre, ' ', t.apellido) AS trabajador,
          t.cedula,
          o.nombre AS obra,
          DATE(r.timestamp) AS fecha,
          CASE
            WHEN MIN(CASE WHEN r.tipo = 'ingreso' THEN r.timestamp END) IS NOT NULL
             AND MAX(CASE WHEN r.tipo = 'salida' THEN r.timestamp END) IS NOT NULL
            THEN GREATEST(0, TIMESTAMPDIFF(
              MINUTE,
              MIN(CASE WHEN r.tipo = 'ingreso' THEN r.timestamp END),
              MAX(CASE WHEN r.tipo = 'salida' THEN r.timestamp END)
            ))
            ELSE 0
          END AS minutos_dia
        FROM registros_asistencia r
        JOIN trabajadores t ON t.id = r.trabajador_id
        JOIN obras o ON o.id = r.obra_id
        WHERE t.empresa_id = ?
          AND DATE(r.timestamp) BETWEEN ? AND ?
          AND r.estado = 'valido'
          ${obra_id ? 'AND r.obra_id = ?' : ''}
        GROUP BY t.id, t.nombre, t.apellido, t.cedula, o.id, o.nombre, DATE(r.timestamp)
        HAVING MIN(CASE WHEN r.tipo = 'ingreso' THEN r.timestamp END) IS NOT NULL
      ) d
      GROUP BY d.trabajador_id, d.trabajador, d.cedula
      ORDER BY d.trabajador ASC
    `;
  const params = [empresa_id, fecha_inicio, fecha_fin];
  if (obra_id) params.push(obra_id);
  const [rows] = await db.query(query, params);
  return rows;
};

const asistenciaDiaria = async (req, res) => {
  const { fecha_inicio, fecha_fin, obra_id } = req.query;
  if (!fecha_inicio || !fecha_fin) return error(res, 'fecha_inicio y fecha_fin son requeridos');
  try {
    const scope = await resolverObraReporte(req, obra_id);
    if (!scope.autorizado) return error(res, 'No tienes acceso a esta obra', 403);
    if (scope.sinObras) return success(res, []);
    const rows = await obtenerRowsAsistenciaDiaria({
      fecha_inicio, fecha_fin, obra_id: scope.obraId,
      empresa_id: req.usuario.empresa_id
    });
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const ausencias = async (req, res) => {
  const { fecha, fecha_inicio, fecha_fin, obra_id } = req.query;
  try {
    const scope = await resolverObraReporte(req, obra_id);
    if (!scope.autorizado) return error(res, 'No tienes acceso a esta obra', 403);
    if (scope.sinObras) return success(res, []);
    if (fecha_inicio || fecha_fin) {
      const rows = await obtenerRowsAusenciasRango({
        fecha_inicio,
        fecha_fin,
        obra_id: scope.obraId,
        empresa_id: req.usuario.empresa_id,
      });
      return success(res, rows);
    }
    const fechaUsada = fecha || new Date().toISOString().split('T')[0];
    const rows = await obtenerRowsAusencias({
      fecha: fechaUsada,
      obra_id: scope.obraId,
      empresa_id: req.usuario.empresa_id,
    });
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const horasTrabajadas = async (req, res) => {
  const { fecha_inicio, fecha_fin, obra_id } = req.query;
  if (!fecha_inicio || !fecha_fin) return error(res, 'fecha_inicio y fecha_fin son requeridos');
  try {
    const scope = await resolverObraReporte(req, obra_id);
    if (!scope.autorizado) return error(res, 'No tienes acceso a esta obra', 403);
    if (scope.sinObras) return success(res, []);
    const rows = await obtenerRowsHorasTrabajadas({
      fecha_inicio,
      fecha_fin,
      obra_id: scope.obraId,
      empresa_id: req.usuario.empresa_id,
    });
    return success(res, rows);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const esFinDeSemana = (fechaStr) => {
  const d = new Date(`${fechaStr}T12:00:00`);
  const day = d.getDay();
  return day === 0 || day === 6; // 0 = Domingo, 6 = Sábado
};

const enumerarFechas = (fecha_inicio, fecha_fin) => {
  const fechas = [];
  const start = new Date(`${fecha_inicio}T12:00:00`);
  const end = new Date(`${fecha_fin}T12:00:00`);
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    fechas.push(new Date(d).toISOString().split('T')[0]);
  }
  return fechas;
};

const rangoMesActual = () => {
  const hoy = fechaHoyColombiaIso();
  const [yStr, mStr] = hoy.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    fecha_inicio: `${yStr}-${mStr}-01`,
    fecha_fin: `${yStr}-${mStr}-${String(last).padStart(2, '0')}`,
  };
};

const generarResumen = async (req, res) => {
  let { fecha_inicio, fecha_fin, obra_id, estado } = req.query;
  const hoy = fechaHoyColombiaIso();
  if (!fecha_inicio && !fecha_fin) {
    const r = rangoMesActual();
    fecha_inicio = r.fecha_inicio;
    fecha_fin = r.fecha_fin;
  } else if (fecha_inicio && !fecha_fin) {
    fecha_fin = hoy;
  } else if (!fecha_inicio && fecha_fin) {
    fecha_inicio = `${String(fecha_fin).slice(0, 7)}-01`;
  }

  if (fecha_inicio > fecha_fin) {
    return error(res, 'La fecha de inicio no puede ser posterior a la fecha de fin.', 400);
  }

  const estadoNorm = String(estado || '').trim().toLowerCase();
  const empresa_id = req.usuario.empresa_id;

  try {
    const scope = await resolverObraReporte(req, obra_id);
    if (!scope.autorizado) return error(res, 'No tienes acceso a esta obra', 403);
    if (scope.sinObras) {
      return success(res, {
        resumen: {
          totalRegistros: 0,
          diasConAsistencia: 0,
          ausenciasTotales: 0,
          promedioDiario: 0,
        },
        trabajadores: [],
        vacio: true,
      });
    }
    const obraParam =
      scope.obraId != null && scope.obraId !== '' && Number.isFinite(Number(scope.obraId))
        ? Number(scope.obraId)
        : null;

    // Acotar el límite superior para el cómputo de ausencias a hoy:
    // no se pueden imputar ausencias a días futuros
    const fechaFinAusencias = fecha_fin < hoy ? fecha_fin : hoy;
    const fechasEvaluables = (fecha_inicio <= fechaFinAusencias)
      ? enumerarFechas(fecha_inicio, fechaFinAusencias)
      : [];

    // Días laborables transcurridos en el rango (excluye sábados y domingos)
    const fechasLaborablesTranscurridas = fechasEvaluables.filter((f) => !esFinDeSemana(f));

    let queryDaily = `
      SELECT
        t.id AS trabajador_id,
        CONCAT(t.nombre, ' ', t.apellido) AS nombre,
        o.nombre AS obra_nombre,
        o.codigo AS obra_codigo,
        DATE(r.timestamp) AS fecha,
        MIN(CASE WHEN r.tipo = 'ingreso' THEN r.timestamp END) AS hora_entrada,
        MAX(CASE WHEN r.tipo = 'salida' THEN r.timestamp END) AS hora_salida,
        CASE
          WHEN MIN(CASE WHEN r.tipo = 'ingreso' THEN r.timestamp END) IS NOT NULL
           AND MAX(CASE WHEN r.tipo = 'salida' THEN r.timestamp END) IS NOT NULL
          THEN GREATEST(0, TIMESTAMPDIFF(
            MINUTE,
            MIN(CASE WHEN r.tipo = 'ingreso' THEN r.timestamp END),
            MAX(CASE WHEN r.tipo = 'salida' THEN r.timestamp END)
          )) / 60
          ELSE 0
        END AS horas_dia
      FROM registros_asistencia r
      JOIN trabajadores t ON t.id = r.trabajador_id
      JOIN obras o ON o.id = r.obra_id
      WHERE t.empresa_id = ?
        AND DATE(r.timestamp) BETWEEN ? AND ?
        AND r.estado = 'valido'
    `;
    const paramsDaily = [empresa_id, fecha_inicio, fecha_fin];
    if (obraParam != null) {
      queryDaily += ' AND r.obra_id = ?';
      paramsDaily.push(obraParam);
    }
    queryDaily +=
      ' GROUP BY t.id, t.nombre, t.apellido, DATE(r.timestamp), o.id, o.nombre, o.codigo ORDER BY t.id, DATE(r.timestamp)';

    const [dailyRows] = await db.query(queryDaily, paramsDaily);

    // Consulta compatible estrictamente con MySQL 8 ONLY_FULL_GROUP_BY (sin DISTINCT + ORDER BY ajeno)
    let activosQuery;
    let activosParams;
    if (obraParam != null) {
      activosQuery = `
       SELECT
         t.id,
         t.nombre,
         t.apellido,
         CONCAT(t.nombre, ' ', t.apellido) AS nombre_completo,
         COALESCE(MIN(DATE(a.fecha_asignacion)), DATE(t.fecha_ingreso), DATE(t.created_at)) AS fecha_inicio_laboral,
         t.fecha_retiro,
         MAX(o.nombre) AS obra_nombre,
         MAX(o.codigo) AS obra_codigo
       FROM trabajadores t
       JOIN asignaciones a ON a.trabajador_id = t.id AND a.estado = 'activo' AND a.obra_id = ?
       LEFT JOIN obras o ON o.id = a.obra_id AND o.empresa_id = t.empresa_id
       WHERE t.empresa_id = ?
         AND t.estado = 'activo'
         AND (t.fecha_retiro IS NULL OR t.fecha_retiro > ?)
       GROUP BY t.id, t.nombre, t.apellido, t.fecha_ingreso, t.fecha_retiro, t.created_at
       ORDER BY t.apellido ASC, t.nombre ASC, t.id ASC`;
      activosParams = [obraParam, empresa_id, hoy];
    } else {
      activosQuery = `
       SELECT
         t.id,
         t.nombre,
         t.apellido,
         CONCAT(t.nombre, ' ', t.apellido) AS nombre_completo,
         COALESCE(MIN(DATE(a.fecha_asignacion)), DATE(t.fecha_ingreso), DATE(t.created_at)) AS fecha_inicio_laboral,
         t.fecha_retiro,
         MAX(o.nombre) AS obra_nombre,
         MAX(o.codigo) AS obra_codigo
       FROM trabajadores t
       LEFT JOIN asignaciones a ON a.trabajador_id = t.id AND a.estado = 'activo'
       LEFT JOIN obras o ON o.id = a.obra_id AND o.empresa_id = t.empresa_id
       WHERE t.empresa_id = ?
         AND t.estado = 'activo'
         AND (t.fecha_retiro IS NULL OR t.fecha_retiro > ?)
       GROUP BY t.id, t.nombre, t.apellido, t.fecha_ingreso, t.fecha_retiro, t.created_at
       ORDER BY t.apellido ASC, t.nombre ASC, t.id ASC`;
      activosParams = [empresa_id, hoy];
    }
    const [activos] = await db.query(activosQuery, activosParams);

    const porTrabajador = new Map();
    for (const row of dailyRows) {
      const id = row.trabajador_id;
      if (!porTrabajador.has(id)) {
        porTrabajador.set(id, {
          nombre: row.nombre,
          fechasConIngreso: new Set(),
          fechasConSalida: new Set(),
          obras: new Set(),
          obraCodigo: row.obra_codigo || null,
          horasTotales: 0,
        });
      }
      const agg = porTrabajador.get(id);
      const fechaDia = normalizarFechaIso(row.fecha) || String(row.fecha || '').slice(0, 10);
      if (row.obra_nombre) agg.obras.add(row.obra_nombre);
      if (!agg.obraCodigo && row.obra_codigo) agg.obraCodigo = row.obra_codigo;
      if (row.hora_entrada) {
        agg.fechasConIngreso.add(fechaDia);
      }
      if (row.hora_salida) {
        agg.fechasConSalida.add(fechaDia);
      }
      agg.horasTotales += Number(row.horas_dia) || 0;
    }

    // Unir trabajadores activos de la obra/empresa + cualquier trabajador con asistencia válida en la obra durante el rango
    const baseTrabajadoresMap = new Map();
    for (const t of activos) {
      baseTrabajadoresMap.set(t.id, {
        id: t.id,
        nombre: t.nombre_completo || t.nombre || '',
        fecha_inicio_laboral: t.fecha_inicio_laboral || t.fecha_ingreso || null,
        fecha_retiro: t.fecha_retiro || null,
        obra_nombre: t.obra_nombre || null,
        obra_codigo: t.obra_codigo || null,
      });
    }
    for (const [tid, agg] of porTrabajador.entries()) {
      if (!baseTrabajadoresMap.has(tid)) {
        baseTrabajadoresMap.set(tid, {
          id: tid,
          nombre: agg.nombre || '',
          fecha_inicio_laboral: null,
          fecha_retiro: null,
          obra_nombre: agg.obras.size ? [...agg.obras].sort((a, b) => a.localeCompare(b))[0] : null,
          obra_codigo: agg.obraCodigo || null,
          soloHistorico: true,
        });
      }
    }

    const trabajadoresEvaluados = [...baseTrabajadoresMap.values()].map((t) => {
      const agg = porTrabajador.get(t.id);
      const diasAsistidos = agg ? agg.fechasConIngreso.size : 0;
      const diasConSalida = agg ? agg.fechasConSalida.size : 0;

      // Días laborales esperados para este trabajador (acotados por fecha de ingreso/asignación y eventual retiro)
      const fechaIngresoStr = normalizarFechaIso(t.fecha_inicio_laboral);
      const fechaRetiroStr = normalizarFechaIso(t.fecha_retiro);
      const diasEsperados = t.soloHistorico
        ? diasAsistidos
        : fechasLaborablesTranscurridas.filter(
            (f) =>
              (!fechaIngresoStr || f >= fechaIngresoStr) &&
              (!fechaRetiroStr || f < fechaRetiroStr)
          ).length;

      const ausencias = Math.max(0, diasEsperados - diasAsistidos);
      const horasTotales = agg ? Math.round(agg.horasTotales * 100) / 100 : 0;
      const obraDesdeRegistros =
        agg && agg.obras.size
          ? [...agg.obras].sort((a, b) => a.localeCompare(b)).join(', ')
          : '';
      const obraFinal = obraDesdeRegistros || t.obra_nombre || 'Sin asignar';

      return {
        id: t.id,
        nombre: t.nombre,
        obra: obraFinal,
        obra_nombre: obraFinal,
        obra_codigo: t.obra_codigo || null,
        diasAsistidos,
        ausencias,
        horasTotales,
        _fechasConIngreso: agg ? agg.fechasConIngreso : new Set(),
        _diasConSalida: diasConSalida,
      };
    });

    // Aplicar filtro de estado (Presente / Ausente / Salida / Todos)
    const trabajadoresFiltrados = trabajadoresEvaluados.filter((row) => {
      if (!estadoNorm || estadoNorm === 'todos') return true;
      if (estadoNorm === 'presente') return row.diasAsistidos > 0;
      if (estadoNorm === 'ausente') {
        return row.ausencias > 0 || (fechasLaborablesTranscurridas.length > 0 && row.diasAsistidos === 0);
      }
      if (estadoNorm === 'salida') return row._diasConSalida > 0;
      return true;
    });

    // Calcular Resumen del periodo coherentemente sobre el subconjunto filtrado
    const diasCalendarioConAsistencia = new Set();
    let totalAsistenciasTrabajadorDia = 0;
    let ausenciasTotales = 0;

    for (const row of trabajadoresFiltrados) {
      totalAsistenciasTrabajadorDia += row.diasAsistidos;
      ausenciasTotales += row.ausencias;
      for (const fechaDia of row._fechasConIngreso) {
        diasCalendarioConAsistencia.add(fechaDia);
      }
    }

    const diasConAsistencia = diasCalendarioConAsistencia.size;
    const promedioDiario =
      diasConAsistencia > 0
        ? Number((totalAsistenciasTrabajadorDia / diasConAsistencia).toFixed(1))
        : 0;

    const trabajadores = trabajadoresFiltrados.map(
      ({ _fechasConIngreso, _diasConSalida, ...cleanRow }) => cleanRow
    );

    const vacio = trabajadores.length === 0;

    return success(res, {
      resumen: {
        totalRegistros: totalAsistenciasTrabajadorDia,
        diasConAsistencia,
        ausenciasTotales,
        promedioDiario,
      },
      trabajadores,
      vacio,
    });
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const rowsToCsv = (rows) => {
  if (!rows.length) return '';
  const headers = Object.keys(rows[0]);
  const lineas = [headers.join(',')];
  for (const row of rows) {
    const valores = headers.map((h) => {
      const v = row[h];
      return v === null || v === undefined ? '' : String(v);
    });
    lineas.push(valores.join(','));
  }
  return lineas.join('\n');
};

const exportarReporte = async (req, res) => {
  const { tipo, fecha_inicio, fecha_fin, formato, obra_id } = req.body;

  if (!tipo || !fecha_inicio || !fecha_fin || !formato) {
    return error(res, 'tipo, fecha_inicio, fecha_fin y formato son requeridos', 400);
  }

  const formatoUpper = String(formato).toUpperCase();
  if (formatoUpper === 'PDF') {
    return error(res, 'PDF en desarrollo', 501);
  }
  if (formatoUpper !== 'CSV') {
    return error(res, 'formato debe ser CSV o PDF', 400);
  }

  try {
    const scope = await resolverObraReporte(req, obra_id);
    if (!scope.autorizado) return error(res, 'No tienes acceso a esta obra', 403);
    const obraIdEfectiva = scope.obraId;
    let rows = [];

    if (scope.sinObras) {
      rows = [];
    } else if (tipo === 'asistencia_diaria' || tipo === 'asistencia') {
      rows = await obtenerRowsAsistenciaDiaria({
        fecha_inicio,
        fecha_fin,
        obra_id: obraIdEfectiva,
        empresa_id: req.usuario.empresa_id,
      });
    } else if (tipo === 'ausencias') {
      const fechas = enumerarFechas(fecha_inicio, fecha_fin);
      for (const fecha of fechas) {
        const diaRows = await obtenerRowsAusencias({
          fecha,
          obra_id: obraIdEfectiva,
          empresa_id: req.usuario.empresa_id,
        });
        for (const r of diaRows) {
          rows.push({ fecha, ...r });
        }
      }
    } else if (tipo === 'horas_trabajadas' || tipo === 'horas') {
      rows = await obtenerRowsHorasTrabajadas({
        fecha_inicio,
        fecha_fin,
        obra_id: obraIdEfectiva,
        empresa_id: req.usuario.empresa_id,
      });
    } else {
      return error(res, 'tipo de reporte no válido', 400);
    }

    const [insertResult] = await db.query(
      `INSERT INTO reportes (empresa_id, generado_por, tipo, fecha_inicio, fecha_fin, formato)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        req.usuario.empresa_id,
        req.usuario.id,
        tipo,
        fecha_inicio,
        fecha_fin,
        formatoUpper,
      ]
    );

    try {
      const nombreDescargador = await obtenerNombreCompleto(req.usuario.id);
      const [admins] = await db.query(
        `SELECT id FROM usuarios WHERE rol = 'administrador' AND empresa_id = ?`,
        [req.usuario.empresa_id]
      );
      for (const admin of admins) {
        try {
          await crearNotificacion({
            empresa_id: req.usuario.empresa_id,
            usuario_destino_id: admin.id,
            usuario_origen_id: req.usuario.id,
            tipo: 'reporte_descargado',
            titulo: 'Reporte descargado',
            mensaje: `${nombreDescargador} descargó un reporte de ${tipo} (${formato})`,
            referencia_tabla: 'reportes',
            referencia_id: insertResult.insertId,
          });
        } catch (notifErr) {
          console.error(notifErr);
        }
      }
    } catch (notifBlockErr) {
      console.error(notifBlockErr);
    }

    const csvString = rowsToCsv(rows);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="reporte_${tipo}_${fecha_inicio}_${fecha_fin}.csv"`
    );
    return res.send(csvString);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const ROLES_REPORTE_VIGENCIAS_SST = new Set(['administrador', 'inspector_sst']);
const PRIORIDAD_ESTADO_SST = {
  vencido: 0,
  proximo: 1,
  sin_fecha: 2,
  vigente: 3
};

const evaluarCampoDocumentoSST = (fechaRaw, vigenciaMeses, diasAviso, hoyIso) => {
  const fecha = normalizarFechaIso(fechaRaw);
  if (!fecha) {
    return {
      fecha: null,
      fecha_vencimiento: null,
      dias_restantes: null,
      estado: 'sin_fecha'
    };
  }
  const ev = evaluarDocumentoSST({
    fechaRealizacion: fecha,
    vigenciaMeses,
    diasAviso,
    hoyIso
  });
  if (!ev) {
    return {
      fecha: null,
      fecha_vencimiento: null,
      dias_restantes: null,
      estado: 'sin_fecha'
    };
  }
  return {
    fecha,
    fecha_vencimiento: ev.fechaVencimiento,
    dias_restantes: ev.diasRestantes,
    estado: ev.estado
  };
};

const peorEstadoSST = (estadoA, estadoB) => {
  const pA = PRIORIDAD_ESTADO_SST[estadoA] ?? 3;
  const pB = PRIORIDAD_ESTADO_SST[estadoB] ?? 3;
  return pA <= pB ? estadoA : estadoB;
};

const diasOrdenSST = (item, tipoDocumento) => {
  if (tipoDocumento === 'examen_ingreso') {
    return typeof item.examen_ingreso.dias_restantes === 'number'
      ? item.examen_ingreso.dias_restantes
      : Number.POSITIVE_INFINITY;
  }
  if (tipoDocumento === 'curso_alturas') {
    return typeof item.curso_alturas.dias_restantes === 'number'
      ? item.curso_alturas.dias_restantes
      : Number.POSITIVE_INFINITY;
  }
  const d1 = typeof item.examen_ingreso.dias_restantes === 'number'
    ? item.examen_ingreso.dias_restantes
    : Number.POSITIVE_INFINITY;
  const d2 = typeof item.curso_alturas.dias_restantes === 'number'
    ? item.curso_alturas.dias_restantes
    : Number.POSITIVE_INFINITY;
  return Math.min(d1, d2);
};

const crearResumenVacioSST = () => ({
  total_activos: 0,
  con_vencidos: 0,
  con_proximos: 0,
  al_dia: 0,
  sin_fecha: 0,
  examen: { vencidos: 0, proximos: 0, vigentes: 0, sin_fecha: 0 },
  alturas: { vencidos: 0, proximos: 0, vigentes: 0, sin_fecha: 0 }
});

const obtenerDatosVigenciasSST = async (req) => {
  const rol = req.usuario?.rol;
  const empresaId = req.usuario?.empresa_id;
  if (!ROLES_REPORTE_VIGENCIAS_SST.has(rol)) {
    return { status: 403, message: 'Solo administrador e inspector SST pueden consultar este reporte.' };
  }

  const obraIdRaw = req.query.obra_id != null && String(req.query.obra_id).trim() !== ''
    ? String(req.query.obra_id).trim()
    : null;
  const estadoFiltro = String(req.query.estado || 'todos').trim().toLowerCase();
  const tipoDocumento = String(req.query.tipo_documento || 'ambos').trim().toLowerCase();
  const busqueda = String(req.query.busqueda || req.query.q || '').trim().toLowerCase();
  const hoyIso = fechaHoyColombiaIso();

  let obrasPermitidasIds = null;
  if (rol === 'inspector_sst') {
    if (obraIdRaw) {
      const tieneAcceso = await usuarioTieneAccesoAObra(db, {
        usuarioId: req.usuario.id,
        empresaId,
        rol,
        obraId: obraIdRaw
      });
      if (!tieneAcceso) {
        return { status: 403, message: 'No tienes acceso a esta obra.' };
      }
    } else {
      const obras = await obtenerObrasAsignadasUsuario(db, {
        usuarioId: req.usuario.id,
        empresaId,
        rol
      });
      obrasPermitidasIds = obras.map((o) => Number(o.id)).filter((n) => Number.isInteger(n) && n > 0);
    }
  }

  const [empRows] = await db.query(
    `SELECT vigencia_examen_ingreso_meses,
            vigencia_curso_alturas_meses,
            dias_aviso_vencimiento_sst
     FROM empresas
     WHERE id = ?
     LIMIT 1`,
    [empresaId]
  );
  const emp = empRows?.[0] || {};
  const configuracion = {
    vigencia_examen_ingreso_meses: Number(emp.vigencia_examen_ingreso_meses || DEFAULT_VIGENCIA_EXAMEN_MESES),
    vigencia_curso_alturas_meses: Number(emp.vigencia_curso_alturas_meses || DEFAULT_VIGENCIA_ALTURAS_MESES),
    dias_aviso_vencimiento_sst: Number(emp.dias_aviso_vencimiento_sst || DEFAULT_DIAS_AVISO_SST)
  };

  if (rol === 'inspector_sst' && !obraIdRaw && (!obrasPermitidasIds || obrasPermitidasIds.length === 0)) {
    return {
      status: 200,
      data: {
        fecha_corte: hoyIso,
        configuracion,
        resumen: crearResumenVacioSST(),
        trabajadores: []
      }
    };
  }

  let sql = `
    SELECT t.id,
           t.nombre,
           t.apellido,
           t.cedula,
           t.fecha_examen_ingreso,
           t.fecha_curso_alturas,
           a.obra_id,
           o.nombre AS obra_nombre
    FROM trabajadores t
    LEFT JOIN (
      SELECT a1.trabajador_id, a1.obra_id
      FROM asignaciones a1
      INNER JOIN (
        SELECT trabajador_id, MAX(id) AS max_id
        FROM asignaciones
        WHERE estado = 'activo'
        GROUP BY trabajador_id
      ) a2 ON a2.max_id = a1.id
    ) a ON a.trabajador_id = t.id
    LEFT JOIN obras o ON o.id = a.obra_id AND o.empresa_id = t.empresa_id
    WHERE t.empresa_id = ?
      AND t.estado = 'activo'
      AND (t.fecha_retiro IS NULL OR t.fecha_retiro > ?)
  `;
  const params = [empresaId, hoyIso];

  if (obraIdRaw) {
    sql += ' AND a.obra_id = ?';
    params.push(Number(obraIdRaw));
  } else if (obrasPermitidasIds && obrasPermitidasIds.length > 0) {
    sql += ` AND a.obra_id IN (${obrasPermitidasIds.map(() => '?').join(',')})`;
    params.push(...obrasPermitidasIds);
  }

  sql += ' ORDER BY t.nombre ASC, t.apellido ASC, t.id ASC';

  const [rows] = await db.query(sql, params);

  const resumen = crearResumenVacioSST();
  const evaluados = (Array.isArray(rows) ? rows : []).map((row) => {
    const examen_ingreso = evaluarCampoDocumentoSST(
      row.fecha_examen_ingreso,
      configuracion.vigencia_examen_ingreso_meses,
      configuracion.dias_aviso_vencimiento_sst,
      hoyIso
    );
    const curso_alturas = evaluarCampoDocumentoSST(
      row.fecha_curso_alturas,
      configuracion.vigencia_curso_alturas_meses,
      configuracion.dias_aviso_vencimiento_sst,
      hoyIso
    );
    const estado_general = peorEstadoSST(examen_ingreso.estado, curso_alturas.estado);
    const nombre_completo = `${row.nombre || ''} ${row.apellido || ''}`.trim();

    resumen.total_activos++;
    if (estado_general === 'vencido') resumen.con_vencidos++;
    else if (estado_general === 'proximo') resumen.con_proximos++;
    else if (estado_general === 'sin_fecha') resumen.sin_fecha++;
    else resumen.al_dia++;

    if (examen_ingreso.estado === 'vencido') resumen.examen.vencidos++;
    else if (examen_ingreso.estado === 'proximo') resumen.examen.proximos++;
    else if (examen_ingreso.estado === 'vigente') resumen.examen.vigentes++;
    else resumen.examen.sin_fecha++;

    if (curso_alturas.estado === 'vencido') resumen.alturas.vencidos++;
    else if (curso_alturas.estado === 'proximo') resumen.alturas.proximos++;
    else if (curso_alturas.estado === 'vigente') resumen.alturas.vigentes++;
    else resumen.alturas.sin_fecha++;

    return {
      id: row.id,
      nombre: row.nombre || '',
      apellido: row.apellido || '',
      nombre_completo,
      cedula: row.cedula || '',
      obra_id: row.obra_id ?? null,
      obra_nombre: row.obra_nombre || null,
      examen_ingreso,
      curso_alturas,
      estado_general
    };
  });

  const tipoDocValido = ['ambos', 'examen_ingreso', 'curso_alturas'].includes(tipoDocumento)
    ? tipoDocumento
    : 'ambos';

  const filtrados = evaluados.filter((item) => {
    if (busqueda) {
      const texto = `${item.nombre_completo} ${item.cedula} ${item.obra_nombre || ''}`.toLowerCase();
      if (!texto.includes(busqueda)) return false;
    }

    const estadoObjetivo =
      tipoDocValido === 'examen_ingreso'
        ? item.examen_ingreso.estado
        : tipoDocValido === 'curso_alturas'
          ? item.curso_alturas.estado
          : item.estado_general;

    if (!estadoFiltro || estadoFiltro === 'todos') return true;
    if (estadoFiltro === 'atencion') {
      return estadoObjetivo === 'vencido' || estadoObjetivo === 'proximo';
    }
    return estadoObjetivo === estadoFiltro;
  });

  filtrados.sort((a, b) => {
    const estA =
      tipoDocValido === 'examen_ingreso'
        ? a.examen_ingreso.estado
        : tipoDocValido === 'curso_alturas'
          ? a.curso_alturas.estado
          : a.estado_general;
    const estB =
      tipoDocValido === 'examen_ingreso'
        ? b.examen_ingreso.estado
        : tipoDocValido === 'curso_alturas'
          ? b.curso_alturas.estado
          : b.estado_general;

    const pA = PRIORIDAD_ESTADO_SST[estA] ?? 3;
    const pB = PRIORIDAD_ESTADO_SST[estB] ?? 3;
    if (pA !== pB) return pA - pB;

    const dA = diasOrdenSST(a, tipoDocValido);
    const dB = diasOrdenSST(b, tipoDocValido);
    if (dA !== dB) return dA - dB;

    return a.nombre_completo.localeCompare(b.nombre_completo, 'es');
  });

  return {
    status: 200,
    data: {
      fecha_corte: hoyIso,
      configuracion,
      resumen,
      trabajadores: filtrados
    }
  };
};

const reporteVigenciasSST = async (req, res) => {
  try {
    const resultado = await obtenerDatosVigenciasSST(req);
    if (resultado.status !== 200) {
      return error(res, resultado.message, resultado.status);
    }
    return success(res, resultado.data);
  } catch (err) {
    return error(res, err.message, 500);
  }
};

const exportarVigenciasSST = async (req, res) => {
  try {
    const resultado = await obtenerDatosVigenciasSST(req);
    if (resultado.status !== 200) {
      return error(res, resultado.message, resultado.status);
    }

    const workbook = await generarExcelVigenciasSST(
      resultado.data.trabajadores,
      resultado.data.configuracion
    );
    const fechaArchivo = resultado.data.fecha_corte || fechaHoyColombiaIso();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="reporte-vigencias-sst-${fechaArchivo}.xlsx"`
    );
    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    return error(res, err.message, 500);
  }
};

module.exports = {
  asistenciaDiaria,
  ausencias,
  horasTrabajadas,
  exportarReporte,
  generarResumen,
  reporteVigenciasSST,
  exportarVigenciasSST,
};
