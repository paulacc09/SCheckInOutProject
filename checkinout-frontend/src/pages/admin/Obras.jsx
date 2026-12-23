import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, AlertTriangle, Download, FileSpreadsheet, Loader2, Pencil, Plus, Search, Trash2, Upload } from "lucide-react";
import api from "../../api/axios";
import TopBar from "../../components/TopBar";
import Modal from "../../components/Modal";
import PaginationBar from "../../components/PaginationBar";
import FlashBanner from "../../components/FlashBanner";
import SortTh from "../../components/SortTh";
import { useSortable } from "../../hooks/useSortable";
import { paginate } from "../../services/pagination";
import {
  descargarPlantilla,
  exportarExcel,
  importarExcel,
  eliminarObra,
  extraerMensajeErrorBlob,
  extraerNombreArchivo,
  fechaHoyIso,
} from "../../services/obrasService";
import { normalizarTitleCase } from "../../utils/texto";

const PAGE_SIZE = 8;

function badgeObra(estado) {
  if (estado === "activa") return "bg-[#dcfce7] text-[#16a34a]";
  if (estado === "suspendida") return "bg-[#fef3c7] text-[#b45309]";
  return "bg-[#f3f4f6] text-[#6b7280]";
}

export default function Obras() {
  const [q, setQ] = useState("");
  const [estado, setEstado] = useState("");
  const [ciudad, setCiudad] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [flash, setFlash] = useState(null);
  const [inspectores, setInspectores] = useState([]);
  const [encargados, setEncargados] = useState([]);
  const [stats, setStats] = useState({ trabajadoresActivos: 0, asistenciaHoy: 0, pendientes: 0 });

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState({});
  const [descargandoPlantilla, setDescargandoPlantilla] = useState(false);
  const [exportandoExcel, setExportandoExcel] = useState(false);
  const [openImportModal, setOpenImportModal] = useState(false);
  const [archivoExcel, setArchivoExcel] = useState(null);
  const [importando, setImportando] = useState(false);
  const [importError, setImportError] = useState("");
  const [importResultado, setImportResultado] = useState(null);
  const [obraAEliminar, setObraAEliminar] = useState(null);
  const [eliminando, setEliminando] = useState(false);
  const [form, setForm] = useState({
    codigo: "",
    nombre: "",
    ciudad: "",
    direccion: "",
    fecha_inicio: "",
    fecha_fin: "",
    responsable_sst_id: "",
    encargado_id: "",
    estado: "activa",
  });

  const cargar = useCallback(async () => {
    setLoading(true);
    setFlash(null);
    try {
      const { data } = await api.get("/obras");
      setRows(Array.isArray(data) ? data : data.data ?? []);
    } catch (e) {
      setFlash({ type: "error", message: e.response?.data?.message || "No se pudieron cargar las obras" });
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  const cargarStats = useCallback(async () => {
    try {
      const { data } = await api.get("/obras/stats");
      setStats(data.data ?? data);
    } catch {
      // Ignorar error al cargar estadísticas
    }
  }, []);

  const cargarEncargados = async () => {
    try {
      const { data } = await api.get("/usuarios?rol=encargado");
      setEncargados(Array.isArray(data) ? data : data.data ?? data.usuarios ?? []);
    } catch {
      setEncargados([]);
    }
  };

  const cargarInspectores = async () => {
    try {
      const { data } = await api.get("/usuarios?rol=inspector_sst");
      setInspectores(Array.isArray(data) ? data : data.data ?? data.usuarios ?? []);
    } catch {
      setInspectores([]);
    }
  };

  useEffect(() => {
    cargar();
    cargarStats();
  }, [cargar, cargarStats]);

  useEffect(() => {
    setPage(1);
  }, [q, estado, ciudad]);

  const filteredRows = useMemo(() => {
    const qt = q.trim().toLowerCase();
    const ct = ciudad.trim().toLowerCase();
    return rows.filter((o) => {
      const okQ =
        !qt ||
        (o.nombre || "").toLowerCase().includes(qt) ||
        (o.codigo || "").toLowerCase().includes(qt);
      const okEstado = !estado || o.estado === estado;
      const okCiudad = !ct || (o.ciudad || "").toLowerCase().includes(ct);
      return okQ && okEstado && okCiudad;
    });
  }, [rows, q, estado, ciudad]);

  const { sorted, sortCol, sortDir, toggle } = useSortable(filteredRows);

  const { items: pageRows, totalPages, page: safePage } = useMemo(
    () => paginate(sorted, page, PAGE_SIZE),
    [sorted, page]
  );

  const sugerirCodigo = () => {
    const existing = new Set(rows.map((r) => r.codigo));
    let max = 0;
    for (const c of existing) {
      const m = c ? String(c).match(/^OBRA-(\d+)$/) : null;
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > max) max = n;
      }
    }
    let next = Math.max(max + 1, rows.length + 1);
    let code = `OBRA-${String(next).padStart(3, "0")}`;
    while (existing.has(code)) {
      next++;
      code = `OBRA-${String(next).padStart(3, "0")}`;
    }
    return code;
  };

  const openCreate = async () => {
    setEditingId(null);
    setFormErr({});
    await cargarInspectores();
    await cargarEncargados();
    setForm({
      codigo: sugerirCodigo(),
      nombre: "",
      ciudad: "",
      direccion: "",
      fecha_inicio: "",
      fecha_fin: "",
      responsable_sst_id: "",
      encargado_id: "",
      estado: "activa",
    });
    setModalOpen(true);
  };

  const openEdit = async (row) => {
    setEditingId(row.id);
    setFormErr({});
    await cargarInspectores();
    await cargarEncargados();
    setForm({
      codigo: row.codigo || "",
      nombre: row.nombre || "",
      ciudad: row.ciudad || "",
      direccion: row.direccion || "",
      fecha_inicio: row.fecha_inicio ? String(row.fecha_inicio).slice(0, 10) : "",
      fecha_fin: row.fecha_fin ? String(row.fecha_fin).slice(0, 10) : "",
      responsable_sst_id: row.responsable_sst_id || "",
      encargado_id: row.encargado_id || "",
      estado: row.estado || "activa",
    });
    setModalOpen(true);
  };

  const validate = () => {
    const err = {};
    if (!form.codigo.trim()) err.codigo = "El código es obligatorio";
    if (!form.nombre.trim()) err.nombre = "El nombre es obligatorio";
    setFormErr(err);
    return Object.keys(err).length === 0;
  };

  const save = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    setFlash(null);
    const payload = {
      codigo: form.codigo.trim().toUpperCase(),
      nombre: normalizarTitleCase(form.nombre),
      ciudad: form.ciudad?.trim() ? normalizarTitleCase(form.ciudad) : null,
      direccion: form.direccion?.trim() ? normalizarTitleCase(form.direccion) : null,
      fecha_inicio: form.fecha_inicio?.trim() || null,
      fecha_fin: form.fecha_fin?.trim() || null,
      responsable_sst_id: form.responsable_sst_id || null,
      encargado_id: form.encargado_id || null,
    };
    try {
      let obraId = editingId;
      if (editingId) {
        await api.put(`/obras/${editingId}`, payload);
      } else {
        const { data: res } = await api.post("/obras", payload);
        obraId = res.data?.id ?? res.id;
      }
      if (obraId != null) {
        await api.patch(`/obras/${obraId}/estado`, { estado: form.estado });
      }
      setModalOpen(false);
      setFlash({ type: "ok", message: editingId ? "Obra actualizada" : "Obra creada" });
      await cargar();
    } catch (err) {
      setFlash({
        type: "error",
        message: err.response?.data?.message || "No se pudo guardar la obra",
      });
    } finally {
      setSaving(false);
    }
  };

  const descargarPlantillaExcel = async () => {
    setDescargandoPlantilla(true);
    setFlash(null);
    let url = null;
    try {
      const response = await descargarPlantilla();
      const nombreArchivo = extraerNombreArchivo(response.headers, "plantilla_obras.xlsx");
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
      const msg = await extraerMensajeErrorBlob(err, "No se pudo descargar la plantilla de obras");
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
      const fallbackNombre = `base-datos-obras-${fechaHoyIso()}.xlsx`;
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
      const msg = await extraerMensajeErrorBlob(err, "No se pudo exportar la base de datos de obras");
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

  const confirmarEliminarObra = async () => {
    if (!obraAEliminar) return;
    setEliminando(true);
    setFlash(null);
    try {
      const { data } = await eliminarObra(obraAEliminar.id);
      if (data?.ok === false) {
        setFlash({
          type: "error",
          message: data.message || data.mensaje || "No se pudo eliminar la obra",
        });
        return;
      }
      const etiqueta = `${obraAEliminar.codigo} — ${obraAEliminar.nombre}`;
      const eraUltimoEnPagina = pageRows.length === 1 && safePage > 1;
      setObraAEliminar(null);
      if (eraUltimoEnPagina) {
        setPage(safePage - 1);
      }
      await Promise.all([cargar(), cargarStats()]);
      setFlash({
        type: "ok",
        message: data?.data?.mensaje || `Obra "${etiqueta}" eliminada correctamente`,
      });
    } catch (err) {
      setFlash({
        type: "error",
        message:
          err.response?.data?.message ||
          err.response?.data?.mensaje ||
          err.message ||
          "No se pudo eliminar la obra",
      });
    } finally {
      setEliminando(false);
    }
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
        await cargarStats();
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

  return (
    <>
      <TopBar
        title="Mis Obras"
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
            <button type="button" className="btn text-white" style={{ background: "#1e3a6e" }} onClick={openCreate}>
              <Plus className="w-4 h-4" /> Crear Obra
            </button>
          </div>
        }
      />
      <div className="p-6 space-y-4 bg-[#f5f6fa] min-h-full">
        {flash && <FlashBanner type={flash.type === "error" ? "error" : "ok"} message={flash.message} onClose={() => setFlash(null)} />}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4"><div className="card card-body"><p className="text-sm text-slate-500">Trabajadores activos</p><p className="text-2xl font-bold text-[#1e3a6e]">{stats.trabajadoresActivos}</p></div><div className="card card-body"><p className="text-sm text-slate-500">Asistencia hoy</p><p className="text-2xl font-bold text-[#1e3a6e]">{stats.asistenciaHoy}</p></div><div className="card card-body"><p className="text-sm text-slate-500">Novedades pendientes</p><p className="text-2xl font-bold text-[#1e3a6e]">{stats.pendientes}</p></div></div>

        <div className="card card-body flex flex-col sm:flex-row flex-wrap gap-3">
          <div className="relative flex-1 min-w-[12rem]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              className="input pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar por nombre o código…"
            />
          </div>
          <input
            className="input sm:w-44"
            value={ciudad}
            onChange={(e) => setCiudad(e.target.value)}
            placeholder="Ciudad"
          />
          <select className="select sm:w-48" value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="">Todos los estados</option>
            <option value="activa">activa</option>
            <option value="finalizada">finalizada</option>
            <option value="suspendida">suspendida</option>
          </select>
        </div>

        {loading ? (
          <div className="card card-body flex justify-center py-16">
            <Loader2 className="w-8 h-8 animate-spin text-[#1e3a6e]" />
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <SortTh col="codigo" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                    CÓDIGO
                  </SortTh>
                  <SortTh col="nombre" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                    NOMBRE
                  </SortTh>
                  <SortTh col="ciudad" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                    CIUDAD
                  </SortTh>
                  <SortTh col="direccion" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                    DIRECCIÓN
                  </SortTh>
                  <SortTh col="estado" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                    ESTADO
                  </SortTh>
                  <SortTh col="personal" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                    PERSONAL
                  </SortTh>
                  <th>ACCIONES</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((o) => (
                  <tr key={o.id}>
                    <td className="font-mono text-sm">{o.codigo}</td>
                    <td>{o.nombre}</td>
                    <td>{o.ciudad ?? "—"}</td>
                    <td>{o.direccion ?? "—"}</td>
                    <td>
                      <span className={`badge ${badgeObra(o.estado)}`}>{o.estado}</span>
                    </td>
                    <td>{o.personal ?? 0}</td>
                    <td>
                      <div className="flex items-center gap-1">
                        <button type="button" className="p-1.5 rounded-lg hover:bg-slate-100" onClick={() => openEdit(o)} title="Editar" aria-label="Editar obra">
                          <Pencil className="w-4 h-4 text-slate-600" />
                        </button>
                        <button
                          type="button"
                          className="p-1.5 rounded-lg hover:bg-red-50 text-red-600"
                          onClick={() => setObraAEliminar(o)}
                          title="Eliminar obra"
                          aria-label={`Eliminar obra ${o.codigo} ${o.nombre}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!loading && sorted.length > 0 && (
          <PaginationBar page={safePage} totalPages={totalPages} onChange={setPage} />
        )}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? "Editar Obra" : "Crear Nueva Obra"}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)}>
              Cancelar
            </button>
            <button type="button" className="btn text-white" style={{ background: "#1e3a6e" }} disabled={saving} onClick={save}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {editingId ? "Guardar cambios" : "Crear Obra"}
            </button>
          </>
        }
      >
        <form className="space-y-3" onSubmit={save}>
          <div>
            <label className="label flex items-center justify-between">
              <span>Código de obra</span>
              <span className="text-xs text-slate-400 font-normal">Autogenerado</span>
            </label>
            <input
              className="input bg-slate-100 text-slate-600 font-mono cursor-not-allowed"
              value={form.codigo}
              readOnly
            />
            {formErr.codigo && <p className="text-xs text-red-600 mt-1">{formErr.codigo}</p>}
          </div>
          <div>
            <label className="label">Nombre de la obra</label>
            <input
              className="input"
              value={form.nombre}
              onChange={(e) => setForm((f) => ({ ...f, nombre: e.target.value }))}
              onBlur={(e) => setForm((f) => ({ ...f, nombre: normalizarTitleCase(e.target.value) }))}
            />
            {formErr.nombre && <p className="text-xs text-red-600 mt-1">{formErr.nombre}</p>}
          </div>
          <div>
            <label className="label">Dirección/Ubicación</label>
            <input
              className="input"
              value={form.direccion}
              onChange={(e) => setForm((f) => ({ ...f, direccion: e.target.value }))}
              onBlur={(e) => setForm((f) => ({ ...f, direccion: normalizarTitleCase(e.target.value) }))}
            />
          </div>
          <div>
            <label className="label">Ciudad</label>
            <input
              className="input"
              value={form.ciudad}
              onChange={(e) => setForm((f) => ({ ...f, ciudad: e.target.value }))}
              onBlur={(e) => setForm((f) => ({ ...f, ciudad: normalizarTitleCase(e.target.value) }))}
            />
          </div>
          <div>
            <label className="label">Inspector SST (opcional)</label>
            <select className="select" value={form.responsable_sst_id} onChange={(e) => setForm((f) => ({ ...f, responsable_sst_id: e.target.value }))}>
              <option value="">Sin asignar</option>
              {inspectores.map((i) => (
                <option key={i.id} value={i.id}>{i.nombre} {i.apellido}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Encargado (opcional)</label>
            <select className="select" value={form.encargado_id} onChange={(e) => setForm((f) => ({ ...f, encargado_id: e.target.value }))}>
              <option value="">Sin asignar</option>
              {encargados.map((e) => (
                <option key={e.id} value={e.id}>{e.nombre} {e.apellido}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Estado</label>
            <select className="select" value={form.estado} onChange={(e) => setForm((f) => ({ ...f, estado: e.target.value }))}>
              <option value="activa">activa</option>
              <option value="finalizada">finalizada</option>
              <option value="suspendida">suspendida</option>
            </select>
          </div>
          <div>
            <label className="label">Fecha inicio</label>
            <input type="date" className="input" value={form.fecha_inicio} onChange={(e) => setForm((f) => ({ ...f, fecha_inicio: e.target.value }))} />
          </div>
          <div>
            <label className="label">Fecha fin</label>
            <input type="date" className="input" value={form.fecha_fin} onChange={(e) => setForm((f) => ({ ...f, fecha_fin: e.target.value }))} />
          </div>
        </form>
      </Modal>

      <Modal
        open={openImportModal}
        onClose={() => setOpenImportModal(false)}
        title="Importar obras desde Excel (.xlsx)"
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
              Usa la plantilla oficial (<strong>Descargar Plantilla</strong>) con sus 9 columnas en orden. Si dejas <code>codigo</code> vacío se autogenerará <code>OBRA-XXX</code>.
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
                  <div className="text-xs text-emerald-700">Importadas</div>
                  <div className="text-xl font-bold text-emerald-700">
                    {importResultado.importados ?? importResultado.creados ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 p-3 bg-amber-50">
                  <div className="text-xs text-amber-700">Fallidas / Duplicadas</div>
                  <div className="text-xl font-bold text-amber-700">{importResultado.fallidos ?? 0}</div>
                </div>
              </div>

              {Array.isArray(importResultado.errores) && importResultado.errores.length > 0 && (
                <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg">
                  <table className="table text-xs">
                    <thead>
                      <tr>
                        <th>Fila</th>
                        <th>Código</th>
                        <th>Motivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importResultado.errores.map((er, idx) => (
                        <tr key={`${er.fila}-${idx}`}>
                          <td className="font-mono">{er.fila}</td>
                          <td className="font-mono">{er.codigo || "—"}</td>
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

      <Modal
        open={Boolean(obraAEliminar)}
        onClose={() => {
          if (!eliminando) setObraAEliminar(null);
        }}
        title="Eliminar obra"
        size="sm"
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline"
              disabled={eliminando}
              onClick={() => setObraAEliminar(null)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn text-white bg-red-600 hover:bg-red-700"
              disabled={eliminando}
              onClick={confirmarEliminarObra}
            >
              {eliminando && <Loader2 className="w-4 h-4 animate-spin" />}
              {eliminando ? "Eliminando..." : "Eliminar obra"}
            </button>
          </>
        }
      >
        {obraAEliminar && (
          <div className="space-y-3 text-sm text-slate-700">
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 flex items-start gap-2.5 text-red-800">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
              <div>
                <p className="font-semibold">
                  {obraAEliminar.codigo} — {obraAEliminar.nombre}
                </p>
                <p className="text-xs mt-1">
                  Esta acción no se puede deshacer. Se eliminará la obra junto con sus registros asociados (asignaciones, jornadas, asistencias, novedades y traspasos vinculados).
                </p>
              </div>
            </div>

            {Number(obraAEliminar.personal) > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Esta obra tiene <strong>{obraAEliminar.personal}</strong> trabajador(es) asignado(s). Sus perfiles no serán eliminados; quedarán sin esta obra asignada.
              </div>
            )}

            <p className="text-xs text-slate-600">
              Los trabajadores, usuarios y dispositivos <strong>no se eliminarán</strong> del sistema; únicamente quedarán desvinculados de esta obra.
            </p>
          </div>
        )}
      </Modal>
    </>
  );
}
