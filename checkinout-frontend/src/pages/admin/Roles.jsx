import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Download, FileSpreadsheet, KeyRound, Loader2, Pencil, Plus, Search, Trash2, Upload } from "lucide-react";
import api from "../../api/axios";
import TopBar from "../../components/TopBar";
import Modal from "../../components/Modal";
import ConfirmDeleteModal from "../../components/ConfirmDeleteModal";
import CredencialesModal from "../../components/CredencialesModal";
import PaginationBar from "../../components/PaginationBar";
import FlashBanner from "../../components/FlashBanner";
import SortTh from "../../components/SortTh";
import { useSortable } from "../../hooks/useSortable";
import { paginate } from "../../services/pagination";
import {
  descargarPlantilla,
  exportarExcel,
  importarExcel,
  eliminarUsuario,
  reenviarCredenciales,
  extraerMensajeErrorBlob,
  extraerNombreArchivo,
  fechaHoyIso,
} from "../../services/usuariosService";
import { normalizarTitleCase, normalizarEmail } from "../../utils/texto";

const PAGE_SIZE = 10;

const initialForm = () => ({
  nombre: "",
  apellido: "",
  email: "",
  cedula: "",
  tipo_documento: "CC",
  telefono: "",
  rol: "inspector_sst",
  obra_id: "",
  estado: "activo",
});

function badgeRol(rol) {
  if (rol === "inspector_sst") return "bg-[#22c55e] text-white";
  if (rol === "encargado") return "bg-[#f59e0b] text-white";
  if (rol === "administrador") return "bg-[#3b82f6] text-white";
  return "bg-[#f3f4f6] text-[#6b7280]";
}

function etiquetaRol(rol) {
  if (rol === "inspector_sst") return "Inspector SST";
  if (rol === "encargado") return "Encargado";
  if (rol === "administrador") return "Administrador";
  return rol || "—";
}

export default function Roles() {
  const [q, setQ] = useState("");
  const [rolFiltro, setRolFiltro] = useState("");
  const [page, setPage] = useState(1);
  const [lista, setLista] = useState([]);
  const [obras, setObras] = useState([]);
  const [loading, setLoading] = useState(true);
  const [flash, setFlash] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [formErr, setFormErr] = useState({});
  const [descargandoPlantilla, setDescargandoPlantilla] = useState(false);
  const [exportandoExcel, setExportandoExcel] = useState(false);
  const [openImportModal, setOpenImportModal] = useState(false);
  const [archivoExcel, setArchivoExcel] = useState(null);
  const [importando, setImportando] = useState(false);
  const [importError, setImportError] = useState("");
  const [importResultado, setImportResultado] = useState(null);
  const [usuarioAEliminar, setUsuarioAEliminar] = useState(null);
  const [eliminando, setEliminando] = useState(false);
  const [usuarioAReenviar, setUsuarioAReenviar] = useState(null);
  const [reenviando, setReenviando] = useState(false);
  const [credencialesModal, setCredencialesModal] = useState(null);

  const cargar = useCallback(async () => {
    setLoading(true);
    setFlash(null);
    try {
      const params = {};
      if (rolFiltro) params.rol = rolFiltro;
      const { data } = await api.get("/usuarios", { params });
      let rows = Array.isArray(data) ? data : data.data ?? [];
      const qt = q.trim().toLowerCase();
      if (qt) {
        rows = rows.filter((u) => {
          const n = `${u.nombre || ""} ${u.apellido || ""} ${u.email || ""}`.toLowerCase();
          return n.includes(qt);
        });
      }
      setLista(rows);
    } catch (e) {
      setFlash({
        type: "error",
        message: e.response?.data?.message || "No se pudieron cargar los usuarios",
      });
      setLista([]);
    } finally {
      setLoading(false);
    }
  }, [q, rolFiltro]);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get("/obras");
        setObras(Array.isArray(data) ? data : data.data ?? []);
      } catch {
        setObras([]);
      }
    })();
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  useEffect(() => {
    setPage(1);
  }, [q, rolFiltro]);

  const { sorted, sortCol, sortDir, toggle } = useSortable(lista);

  const { items: rows, totalPages, page: safePage } = useMemo(
    () => paginate(sorted, page, PAGE_SIZE),
    [sorted, page]
  );

  const abrirCrear = () => {
    setEditingId(null);
    setFormErr({});
    setForm(initialForm());
    setModalOpen(true);
  };

  const abrirEditar = (u) => {
    setEditingId(u.id);
    setFormErr({});
    setForm({
      nombre: u.nombre || "",
      apellido: u.apellido || "",
      email: u.email || "",
      cedula: u.cedula || "",
      tipo_documento: u.tipo_documento || "CC",
      telefono: u.telefono || "",
      rol: u.rol || "inspector_sst",
      obra_id: u.obra_id != null ? String(u.obra_id) : "",
      estado: u.estado || "activo",
    });
    setModalOpen(true);
  };

  const validar = () => {
    const e = {};
    if (!form.nombre.trim()) e.nombre = "Obligatorio";
    if (!form.apellido.trim()) e.apellido = "Obligatorio";
    if (!editingId) {
      if (!form.email.trim()) e.email = "Obligatorio";
    }
    if (!form.rol) e.rol = "Obligatorio";
    if (form.rol !== "administrador" && !String(form.obra_id || "").trim()) {
      e.obra_id = "Obligatorio";
    }
    setFormErr(e);
    return Object.keys(e).length === 0;
  };

  const guardar = async (e) => {
    if (e && typeof e.preventDefault === "function") e.preventDefault();
    if (!validar()) return;
    setSaving(true);
    setFlash(null);
    const obraPayload =
      form.rol === "administrador" ? null : form.obra_id ? Number(form.obra_id) : null;
    try {
      if (!editingId) {
        const { data: resp } = await api.post("/usuarios", {
          nombre: normalizarTitleCase(form.nombre),
          apellido: normalizarTitleCase(form.apellido),
          email: normalizarEmail(form.email),
          cedula: form.cedula.trim(),
          tipo_documento: form.tipo_documento,
          telefono: form.telefono.trim(),
          rol: form.rol,
          obra_id: obraPayload,
        });
        const creado = resp?.data ?? resp;
        setModalOpen(false);
        await cargar();
        if (creado?.password_temporal || creado?.email_enviado !== undefined) {
          setCredencialesModal({
            ...creado,
            es_reenvio: false,
          });
        } else {
          setFlash({ type: "ok", message: "Usuario creado" });
        }
        return;
      } else {
        const body = {
          nombre: normalizarTitleCase(form.nombre),
          apellido: normalizarTitleCase(form.apellido),
          cedula: form.cedula.trim(),
          tipo_documento: form.tipo_documento,
          telefono: form.telefono.trim(),
          rol: form.rol,
          obra_id: obraPayload,
          estado: form.estado,
        };
        await api.put(`/usuarios/${editingId}`, body);
        setFlash({ type: "ok", message: "Usuario actualizado" });
      }
      setModalOpen(false);
      await cargar();
    } catch (err) {
      setFlash({
        type: "error",
        message: err.response?.data?.message || "No se pudo guardar",
      });
    } finally {
      setSaving(false);
    }
  };

  const confirmarEliminarUsuario = async () => {
    if (!usuarioAEliminar) return;
    setEliminando(true);
    setFlash(null);
    try {
      const { data } = await eliminarUsuario(usuarioAEliminar.id);
      if (data?.ok === false) {
        setFlash({
          type: "error",
          message: data.message || data.mensaje || "No se pudo eliminar el usuario",
        });
        return;
      }
      const nombreCompleto = `${usuarioAEliminar.nombre || ""} ${usuarioAEliminar.apellido || ""}`.trim();
      const eraUltimoEnPagina = rows.length === 1 && safePage > 1;
      setUsuarioAEliminar(null);
      if (eraUltimoEnPagina) {
        setPage(safePage - 1);
      }
      await cargar();
      setFlash({
        type: "ok",
        message: `Usuario "${nombreCompleto || usuarioAEliminar.email}" eliminado correctamente`,
      });
    } catch (err) {
      setFlash({
        type: "error",
        message:
          err.response?.data?.message ||
          err.response?.data?.mensaje ||
          err.message ||
          "No se pudo eliminar el usuario",
      });
    } finally {
      setEliminando(false);
    }
  };

  const confirmarReenviarCredenciales = async () => {
    if (!usuarioAReenviar) return;
    setReenviando(true);
    setFlash(null);
    try {
      const { data } = await reenviarCredenciales(usuarioAReenviar.id);
      if (data?.ok === false) {
        setFlash({
          type: "error",
          message: data.message || data.mensaje || "No se pudieron reenviar las credenciales",
        });
        return;
      }
      const res = data?.data ?? data;
      setUsuarioAReenviar(null);
      setCredencialesModal({
        ...res,
        es_reenvio: true,
      });
    } catch (err) {
      setFlash({
        type: "error",
        message:
          err.response?.data?.message ||
          err.response?.data?.mensaje ||
          err.message ||
          "No se pudieron reenviar las credenciales",
      });
    } finally {
      setReenviando(false);
    }
  };

  const descargarPlantillaExcel = async () => {
    setDescargandoPlantilla(true);
    setFlash(null);
    let url = null;
    try {
      const response = await descargarPlantilla();
      const nombreArchivo = extraerNombreArchivo(response.headers, "plantilla_usuarios.xlsx");
      url = window.URL.createObjectURL(
        new Blob([response.data], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        })
      );
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", nombreArchivo);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      const msg = await extraerMensajeErrorBlob(err, "No se pudo descargar la plantilla de usuarios");
      setFlash({ type: "error", message: msg });
    } finally {
      if (url) window.URL.revokeObjectURL(url);
      setDescargandoPlantilla(false);
    }
  };

  const exportarBaseDatosExcel = async () => {
    setExportandoExcel(true);
    setFlash(null);
    let url = null;
    try {
      const response = await exportarExcel();
      const fallbackNombre = `base-datos-usuarios-${fechaHoyIso()}.xlsx`;
      const nombreArchivo = extraerNombreArchivo(response.headers, fallbackNombre);
      url = window.URL.createObjectURL(
        new Blob([response.data], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        })
      );
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", nombreArchivo);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      const msg = await extraerMensajeErrorBlob(err, "No se pudo exportar la base de datos de usuarios");
      setFlash({ type: "error", message: msg });
    } finally {
      if (url) window.URL.revokeObjectURL(url);
      setExportandoExcel(false);
    }
  };

  const abrirImportarExcel = () => {
    setArchivoExcel(null);
    setImportError("");
    setImportResultado(null);
    setOpenImportModal(true);
  };

  const onImportarExcel = async (ev) => {
    ev.preventDefault();
    if (!archivoExcel) {
      setImportError("Selecciona un archivo .xlsx antes de importar.");
      return;
    }
    setImportando(true);
    setImportError("");
    setImportResultado(null);
    try {
      const { data } = await importarExcel(archivoExcel);
      if (data?.ok === false) {
        setImportError(data.message || "Error al importar el archivo.");
        return;
      }
      const res = data?.data ?? data;
      setImportResultado(res);
      if ((res?.importados ?? res?.creados ?? 0) > 0) {
        await cargar();
      }
    } catch (err) {
      setImportError(
        err.response?.data?.message ||
          err.response?.data?.mensaje ||
          err.message ||
          "No se pudo procesar el archivo Excel."
      );
    } finally {
      setImportando(false);
    }
  };

  const obrasParaSelect = form.rol !== "administrador" ? obras : [];

  return (
    <>
      <TopBar
        title="Roles y usuarios"
        right={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={descargarPlantillaExcel}
              disabled={descargandoPlantilla}
              className="btn btn-outline"
            >
              {descargandoPlantilla ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              Descargar Plantilla
            </button>
            <button
              type="button"
              onClick={exportarBaseDatosExcel}
              disabled={exportandoExcel}
              className="btn btn-outline"
            >
              {exportandoExcel ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-4 h-4" />
              )}
              {exportandoExcel ? "Exportando..." : "Descargar BD"}
            </button>
            <button
              type="button"
              onClick={abrirImportarExcel}
              className="btn btn-outline"
            >
              <Upload className="w-4 h-4" /> Importar Excel
            </button>
            <button type="button" className="btn text-white" style={{ background: "#1e3a6e" }} onClick={abrirCrear}>
              <Plus className="w-4 h-4" /> Crear Usuario
            </button>
          </div>
        }
      />
      <div className="p-6 space-y-4 bg-[#f5f6fa] min-h-full">
        {flash && (
          <FlashBanner
            type={flash.type === "error" ? "error" : "ok"}
            message={flash.message}
            onClose={() => setFlash(null)}
          />
        )}

        <div className="card card-body flex flex-col sm:flex-row flex-wrap gap-3">
          <div className="relative flex-1 min-w-[12rem]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              className="input pl-9"
              value={q}
              onChange={(ev) => setQ(ev.target.value)}
              placeholder="Buscar por nombre, apellido o email…"
            />
          </div>
          <select className="select sm:w-56" value={rolFiltro} onChange={(ev) => setRolFiltro(ev.target.value)}>
            <option value="">Todos los roles</option>
            <option value="inspector_sst">Inspector SST</option>
            <option value="encargado">Encargado</option>
            <option value="administrador">Administrador</option>
          </select>
        </div>

        {loading ? (
          <div className="card card-body flex justify-center py-16">
            <Loader2 className="w-8 h-8 animate-spin text-[#1e3a6e]" />
          </div>
        ) : lista.length === 0 ? (
          <div className="card card-body text-center text-slate-500">No hay usuarios que coincidan.</div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <SortTh col="id" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      ID
                    </SortTh>
                    <SortTh col="nombre" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      Nombre
                    </SortTh>
                    <SortTh col="email" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      Correo
                    </SortTh>
                    <SortTh col="rol" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      Rol
                    </SortTh>
                    <SortTh col="obra_id" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      Obra
                    </SortTh>
                    <SortTh col="estado" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      Estado
                    </SortTh>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>{r.id}</td>
                      <td>
                        {r.nombre ?? ""} {r.apellido ?? ""}
                      </td>
                      <td>{r.email ?? "—"}</td>
                      <td>
                        <span className={`badge ${badgeRol(r.rol)}`}>{etiquetaRol(r.rol)}</span>
                      </td>
                      <td>{obras.find((o) => String(o.id) === String(r.obra_id))?.nombre ?? "—"}</td>
                      <td>
                        <span
                          className={`badge ${r.estado === "activo" ? "bg-[#dcfce7] text-[#16a34a]" : "bg-[#fee2e2] text-[#dc2626]"}`}
                        >
                          {r.estado ?? "—"}
                        </span>
                      </td>
                      <td className="flex gap-1">
                        <button
                          type="button"
                          className="p-1.5 rounded-lg hover:bg-slate-100"
                          onClick={() => abrirEditar(r)}
                          title="Editar"
                        >
                          <Pencil className="w-4 h-4 text-slate-600" />
                        </button>
                        <button
                          type="button"
                          className="p-1.5 rounded-lg hover:bg-blue-50 text-blue-700"
                          onClick={() => setUsuarioAReenviar(r)}
                          title="Reenviar clave temporal"
                          aria-label={`Reenviar clave temporal a ${r.nombre ?? ""} ${r.apellido ?? ""}`}
                        >
                          <KeyRound className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          className="p-1.5 rounded-lg hover:bg-red-50 text-red-600"
                          onClick={() => setUsuarioAEliminar(r)}
                          title="Eliminar usuario"
                          aria-label={`Eliminar usuario ${r.nombre ?? ""} ${r.apellido ?? ""}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar page={safePage} totalPages={totalPages} onChange={setPage} />
          </>
        )}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? "Editar usuario" : "Crear usuario"}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn text-white"
              style={{ background: "#1e3a6e" }}
              disabled={saving}
              onClick={guardar}
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {editingId ? "Guardar" : "Crear"}
            </button>
          </>
        }
      >
        <form className="space-y-3" onSubmit={guardar}>
          <div>
            <label className="label">Nombre</label>
            <input
              className="input"
              value={form.nombre}
              onChange={(ev) => setForm((f) => ({ ...f, nombre: ev.target.value }))}
              onBlur={(ev) => setForm((f) => ({ ...f, nombre: normalizarTitleCase(ev.target.value) }))}
            />
            {formErr.nombre && <p className="text-xs text-red-600 mt-1">{formErr.nombre}</p>}
          </div>
          <div>
            <label className="label">Apellido</label>
            <input
              className="input"
              value={form.apellido}
              onChange={(ev) => setForm((f) => ({ ...f, apellido: ev.target.value }))}
              onBlur={(ev) => setForm((f) => ({ ...f, apellido: normalizarTitleCase(ev.target.value) }))}
            />
            {formErr.apellido && <p className="text-xs text-red-600 mt-1">{formErr.apellido}</p>}
          </div>
          <div>
            <label className="label">Email</label>
            <input
              type="email"
              className="input"
              value={form.email}
              disabled={Boolean(editingId)}
              onChange={(ev) => setForm((f) => ({ ...f, email: ev.target.value }))}
              onBlur={(ev) => setForm((f) => ({ ...f, email: normalizarEmail(ev.target.value) }))}
            />
            {formErr.email && <p className="text-xs text-red-600 mt-1">{formErr.email}</p>}
          </div>
          <div>
            <label className="label">Tipo documento</label>
            <select
              className="select"
              value={form.tipo_documento}
              onChange={(ev) => setForm((f) => ({ ...f, tipo_documento: ev.target.value }))}
            >
              <option value="CC">CC</option>
              <option value="CE">CE</option>
              <option value="TI">TI</option>
              <option value="PP">PP (pasaporte)</option>
            </select>
          </div>
          <div>
            <label className="label">Cédula / N° documento</label>
            <input
              className="input"
              value={form.cedula}
              onChange={(ev) => setForm((f) => ({ ...f, cedula: ev.target.value }))}
            />
          </div>
          <div>
            <label className="label">Teléfono</label>
            <input
              className="input"
              value={form.telefono}
              onChange={(ev) => setForm((f) => ({ ...f, telefono: ev.target.value }))}
            />
          </div>
          <div>
            <label className="label">Rol</label>
            <select
              className="select"
              value={form.rol}
              onChange={(ev) => {
                const rol = ev.target.value;
                setForm((f) => ({
                  ...f,
                  rol,
                  obra_id: rol === "administrador" ? "" : f.obra_id,
                }));
              }}
            >
              <option value="inspector_sst">Inspector SST</option>
              <option value="encargado">Encargado</option>
              <option value="administrador">Administrador</option>
            </select>
            {formErr.rol && <p className="text-xs text-red-600 mt-1">{formErr.rol}</p>}
          </div>
          {editingId ? (
            <div>
              <label className="label">Estado</label>
              <select
                className="select"
                value={form.estado || "activo"}
                onChange={(ev) => setForm((f) => ({ ...f, estado: ev.target.value }))}
              >
                <option value="activo">Activo</option>
                <option value="inactivo">Inactivo</option>
              </select>
            </div>
          ) : null}
          {form.rol !== "administrador" && (
            <div>
              <label className="label">Obra</label>
              <select
                className="select"
                value={form.obra_id}
                onChange={(ev) => setForm((f) => ({ ...f, obra_id: ev.target.value }))}
              >
                <option value="">Seleccionar obra</option>
                {obrasParaSelect.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.nombre}
                  </option>
                ))}
              </select>
              {formErr.obra_id && <p className="text-xs text-red-600 mt-1">{formErr.obra_id}</p>}
            </div>
          )}
        </form>
      </Modal>

      <Modal
        open={openImportModal}
        onClose={() => setOpenImportModal(false)}
        title="Importar usuarios desde Excel (.xlsx)"
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setOpenImportModal(false)}
              className="btn btn-outline"
            >
              Cerrar
            </button>
            <button
              type="button"
              onClick={onImportarExcel}
              disabled={importando || !archivoExcel}
              className="btn btn-primary"
            >
              {importando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              Subir e importar
            </button>
          </>
        }
      >
        <form onSubmit={onImportarExcel} className="space-y-4">
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 flex items-start gap-2">
            <FileSpreadsheet className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <div>
              Usa la plantilla oficial (<strong>Descargar Plantilla</strong>) con sus 11 columnas. Si dejas <code>password_temporal</code> vacía se genera una clave temporal segura y se envía por correo.
            </div>
          </div>

          <div>
            <label className="label">Archivo Excel (.xlsx)</label>
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="input py-2"
              onChange={(e) => {
                setArchivoExcel(e.target.files?.[0] || null);
                setImportError("");
              }}
            />
          </div>

          {importError && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{importError}</span>
            </div>
          )}

          {importResultado && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-lg border border-slate-200 p-3 bg-white">
                  <div className="text-xs text-slate-500">Filas leídas</div>
                  <div className="text-xl font-bold text-slate-800">{importResultado.total_filas ?? 0}</div>
                </div>
                <div className="rounded-lg border border-emerald-200 p-3 bg-emerald-50">
                  <div className="text-xs text-emerald-700">Importados</div>
                  <div className="text-xl font-bold text-emerald-700">
                    {importResultado.importados ?? importResultado.creados ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 p-3 bg-amber-50">
                  <div className="text-xs text-amber-700">Fallidos / Duplicados</div>
                  <div className="text-xl font-bold text-amber-700">{importResultado.fallidos ?? 0}</div>
                </div>
              </div>

              {(importResultado.emails_enviados > 0 || importResultado.emails_fallidos > 0) && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 flex flex-wrap gap-4">
                  <span>
                    Correos enviados: <strong className="text-emerald-700">{importResultado.emails_enviados ?? 0}</strong>
                  </span>
                  <span>
                    Correos fallidos: <strong className="text-amber-700">{importResultado.emails_fallidos ?? 0}</strong>
                  </span>
                </div>
              )}

              {Array.isArray(importResultado.errores) && importResultado.errores.length > 0 && (
                <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg">
                  <table className="table text-xs">
                    <thead>
                      <tr>
                        <th>Fila</th>
                        <th>Email</th>
                        <th>Motivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importResultado.errores.map((er, idx) => (
                        <tr key={`${er.fila}-${idx}`}>
                          <td className="font-mono">{er.fila}</td>
                          <td className="font-mono">{er.email || "—"}</td>
                          <td className="text-red-700">{er.motivo}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </form>
      </Modal>

      <ConfirmDeleteModal
        open={Boolean(usuarioAEliminar)}
        onClose={() => setUsuarioAEliminar(null)}
        onConfirm={confirmarEliminarUsuario}
        loading={eliminando}
        title="Eliminar usuario"
        itemTitle={
          usuarioAEliminar
            ? `${`${usuarioAEliminar.nombre || ""} ${usuarioAEliminar.apellido || ""}`.trim()} — ${usuarioAEliminar.email || ""}`
            : ""
        }
        description="Esta acción no se puede deshacer. Se revocará definitivamente el acceso de esta cuenta al sistema."
        secondaryNote={
          <>
            Si este usuario estaba vinculado a una ficha en <strong>Gestión Personal</strong>, el trabajador <strong>no se eliminará</strong>; únicamente quedará desvinculado del acceso al sistema.
          </>
        }
        confirmLabel="Eliminar usuario"
        loadingLabel="Eliminando..."
      />

      <Modal
        open={Boolean(usuarioAReenviar)}
        onClose={() => {
          if (!reenviando) setUsuarioAReenviar(null);
        }}
        title="Reenviar clave temporal"
        size="sm"
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline"
              disabled={reenviando}
              onClick={() => setUsuarioAReenviar(null)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={reenviando}
              onClick={confirmarReenviarCredenciales}
            >
              {reenviando && <Loader2 className="w-4 h-4 animate-spin" />}
              {reenviando ? "Enviando..." : "Generar y reenviar"}
            </button>
          </>
        }
      >
        {usuarioAReenviar && (
          <div className="space-y-3 text-sm text-slate-700">
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 flex items-start gap-2.5 text-blue-900">
              <KeyRound className="w-5 h-5 shrink-0 mt-0.5 text-blue-600" />
              <div className="min-w-0">
                <p className="font-semibold break-words">
                  {`${usuarioAReenviar.nombre || ""} ${usuarioAReenviar.apellido || ""}`.trim()} — {usuarioAReenviar.email}
                </p>
                <p className="text-xs mt-1 text-blue-800">
                  Se generará una nueva clave temporal (reemplazando la anterior) y se intentará enviar al correo registrado.
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-600">
              Si el envío de correo falla, podrás copiar la clave temporal directamente en pantalla para entregarla al usuario.
            </p>
          </div>
        )}
      </Modal>

      <CredencialesModal
        open={Boolean(credencialesModal)}
        onClose={() => setCredencialesModal(null)}
        datos={credencialesModal}
      />
    </>
  );
}
