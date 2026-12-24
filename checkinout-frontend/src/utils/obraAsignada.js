export function normalizarListaObras(body) {
  const raw = body?.data?.obras ?? body?.data ?? body?.obras ?? body;
  return Array.isArray(raw) ? raw : [];
}

export function obraCorrespondeAlUsuario(obra, usuario) {
  if (!obra || usuario?.id == null) return false;
  const uid = Number(usuario.id);
  const userObraId = usuario.obra_id != null && usuario.obra_id !== "" ? Number(usuario.obra_id) : null;
  if (userObraId != null && Number(obra.id) === userObraId) {
    return true;
  }
  if (usuario.rol === "inspector_sst") {
    return Number(obra.responsable_sst_id) === uid;
  }
  if (usuario.rol === "encargado") {
    return Number(obra.encargado_id) === uid;
  }
  return true;
}

/**
 * Resuelve la obra activa para Inspector SST / Encargado a partir de la lista
 * devuelta por GET /api/obras (que ya aplica la regla unificada del backend:
 * usuarios.obra_id OR obras.responsable_sst_id/encargado_id OR asignaciones).
 * Nunca descarta obras válidas devueltas por el backend aunque el localStorage esté desfasado.
 */
export function obtenerObraAsignada(obrasList, usuario, obraIdPreferida = null) {
  if (!Array.isArray(obrasList) || !obrasList.length) return null;

  if (obraIdPreferida != null && String(obraIdPreferida).trim() !== "") {
    const elegida = obrasList.find((o) => String(o.id) === String(obraIdPreferida));
    if (elegida) return elegida;
  }

  const userObraId = usuario?.obra_id != null && usuario?.obra_id !== "" ? Number(usuario.obra_id) : null;
  if (userObraId != null) {
    const porUsuario = obrasList.find((o) => Number(o.id) === userObraId);
    if (porUsuario) return porUsuario;
  }

  const activa = obrasList.find((o) => String(o.estado || "").toLowerCase() === "activa");
  return activa ?? obrasList[0];
}
