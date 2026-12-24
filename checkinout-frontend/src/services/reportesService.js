import api from "../api/axios";

/** Estado inicial del resumen (sin datos del servidor). */
export function getResumenGlobal() {
  return {
    totalRegistros: 0,
    diasConAsistencia: 0,
    ausenciasTotales: 0,
    promedioDiario: 0,
  };
}

export async function generar(filtros = {}) {
  try {
    const params = {
      fecha_inicio: filtros.fechaInicio || "",
      fecha_fin: filtros.fechaFin || "",
      obra_id: filtros.obra || "",
    };
    if (filtros.estado) {
      params.estado = String(filtros.estado).trim().toLowerCase();
    }
    const res = await api.get("/reportes/resumen", { params });
    return { ok: true, data: res.data.data };
  } catch (err) {
    const message =
      err.response?.data?.message ||
      err.response?.data?.mensaje ||
      err.message ||
      "Error al generar el resumen";
    return { ok: false, message };
  }
}

export async function obtenerVigenciasSST(params = {}) {
  try {
    const res = await api.get("/reportes/vigencias-sst", { params });
    return { ok: true, data: res.data.data };
  } catch (err) {
    const message =
      err.response?.data?.message ||
      err.response?.data?.mensaje ||
      err.message ||
      "No se pudo cargar el reporte de vigencias SST";
    return { ok: false, message };
  }
}

export function exportarVigenciasSSTExcel(params = {}) {
  return api.get("/reportes/vigencias-sst/exportar", {
    params,
    responseType: "blob",
  });
}
