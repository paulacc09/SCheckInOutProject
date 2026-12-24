import api from "../api/axios";

export function descargarPlantilla() {
  return api.get("/trabajadores/plantilla", { responseType: "blob" });
}

export function exportarExcel(params = {}) {
  return api.get("/trabajadores/exportar", {
    params,
    responseType: "blob",
  });
}

export function eliminarTrabajador(id) {
  return api.delete(`/trabajadores/${encodeURIComponent(Number(id))}`);
}

export function actualizarFechasSST(id, payload) {
  return api.patch(`/trabajadores/${encodeURIComponent(Number(id))}/fechas-sst`, payload);
}

export function fechaHoyIso() {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bogota",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function extraerNombreArchivo(headers, fallback) {
  const disposition =
    headers?.["content-disposition"] || headers?.get?.("content-disposition");
  if (typeof disposition === "string") {
    const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";\r\n]+)"?/i);
    if (match?.[1]) {
      return decodeURIComponent(match[1].trim());
    }
  }
  return fallback;
}

export async function extraerMensajeErrorBlob(err, fallback) {
  const data = err?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text);
      if (parsed?.message || parsed?.mensaje) {
        return parsed.message || parsed.mensaje;
      }
    } catch {
      // Respuesta blob no es JSON; usar mensaje de error estándar
    }
  } else if (data && typeof data === "object") {
    if (data.message || data.mensaje) {
      return data.message || data.mensaje;
    }
  }
  return err?.message || fallback;
}
