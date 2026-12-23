import api from "../api/axios";

export async function getConfig() {
  try {
    const { data } = await api.get("/configuracion");
    if (data?.ok === false) {
      return { ok: false, message: data.message || "Error" };
    }
    return { ok: true, data: data.data };
  } catch (err) {
    return { ok: false, message: err.response?.data?.message || "Error" };
  }
}

export async function saveConfig(form) {
  try {
    const { data } = await api.put("/configuracion", form);
    if (data?.ok === false) {
      return { ok: false, message: data.message || "Error" };
    }
    return { ok: true, data: data.data };
  } catch (err) {
    return { ok: false, message: err.response?.data?.message || "Error" };
  }
}

export async function updateNotificaciones(payload) {
  try {
    const { data } = await api.patch("/empresas/notificaciones", payload);
    if (data?.ok === false) {
      return { ok: false, message: data.message || "Error" };
    }
    return { ok: true, data: data.data };
  } catch (err) {
    return { ok: false, message: err.response?.data?.message || "Error" };
  }
}

export async function obtenerVigenciasSST() {
  try {
    const { data } = await api.get("/empresas/vigencias-sst");
    if (data?.ok === false) {
      return { ok: false, message: data.message || "Error al cargar vigencias SST" };
    }
    return { ok: true, data: data.data };
  } catch (err) {
    return {
      ok: false,
      message: err.response?.data?.message || err.message || "Error al cargar vigencias SST",
    };
  }
}

export async function actualizarVigenciasSST(payload) {
  try {
    const { data } = await api.patch("/empresas/vigencias-sst", payload);
    if (data?.ok === false) {
      return { ok: false, message: data.message || "Error al guardar vigencias SST" };
    }
    return { ok: true, data: data.data };
  } catch (err) {
    return {
      ok: false,
      message: err.response?.data?.message || err.message || "Error al guardar vigencias SST",
    };
  }
}
