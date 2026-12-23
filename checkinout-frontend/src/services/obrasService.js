import api from "../api/axios";
export {
  extraerMensajeErrorBlob,
  extraerNombreArchivo,
  fechaHoyIso,
} from "./trabajadoresService";

export function descargarPlantilla() {
  return api.get("/obras/plantilla", { responseType: "blob" });
}

export function exportarExcel() {
  return api.get("/obras/exportar", { responseType: "blob" });
}

export function importarExcel(archivo) {
  const formData = new FormData();
  formData.append("archivo", archivo);
  return api.post("/obras/importar", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
}

export function eliminarObra(id) {
  return api.delete(`/obras/${encodeURIComponent(Number(id))}`);
}
