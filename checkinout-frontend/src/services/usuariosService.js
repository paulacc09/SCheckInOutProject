import api from "../api/axios";
export {
  extraerMensajeErrorBlob,
  extraerNombreArchivo,
  fechaHoyIso,
} from "./trabajadoresService";

export function descargarPlantilla() {
  return api.get("/usuarios/plantilla", { responseType: "blob" });
}

export function exportarExcel() {
  return api.get("/usuarios/exportar", { responseType: "blob" });
}

export function importarExcel(archivo) {
  const formData = new FormData();
  formData.append("archivo", archivo);
  return api.post("/usuarios/importar", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
}

export function eliminarUsuario(id) {
  return api.delete(`/usuarios/${encodeURIComponent(Number(id))}`);
}

export function reenviarCredenciales(id) {
  return api.post(`/usuarios/${encodeURIComponent(Number(id))}/reenviar-credenciales`);
}
