import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, Loader2, Pencil, Search, ShieldCheck } from "lucide-react";
import TopBar from "../../components/TopBar";
import Modal from "../../components/Modal";
import PaginationBar from "../../components/PaginationBar";
import FlashBanner from "../../components/FlashBanner";
import SortTh from "../../components/SortTh";
import ReporteVigenciasSST from "../../components/ReporteVigenciasSST";
import { paginate } from "../../services/pagination";
import * as documentosService from "../../services/documentosService";
import { actualizarFechasSST } from "../../services/trabajadoresService";
import { useSortable } from "../../hooks/useSortable";
import { useAuth } from "../../context/AuthContext";
import { normalizarListaObras } from "../../utils/obraAsignada";
import api from "../../api/axios";

const PAGE_SIZE = 8;
const TABS = [
  { key: "Todos", label: "Todos" },
  { key: "Vigentes", label: "Vigentes" },
  { key: "Por vencer", label: "Por Vencer" },
  { key: "Vencidos", label: "Vencidos" },
];

function fmtFecha(iso) {
  if (!iso) return "—";
  try {
    return new Date(`${iso}T12:00:00`).toLocaleDateString("es-CO");
  } catch {
    return iso;
  }
}

function badgeEstado(estado) {
  if (estado === "Vigente") return { bg: "#dcfce7", color: "#15803d" };
  if (estado === "Por vencer") return { bg: "#fef9c3", color: "#854d0e" };
  return { bg: "#fee2e2", color: "#991b1b" };
}

export default function Documentos({ readOnly = false }) {
  const { usuario } = useAuth();
  const esInspector = usuario?.rol === "inspector_sst";
  const isReadOnly = Boolean(readOnly || esInspector);
  const [seccion, setSeccion] = useState("vigencias_sst");
  const [obrasOpts, setObrasOpts] = useState([]);
  const [sstRefreshKey, setSstRefreshKey] = useState(0);
  const [sstEditando, setSstEditando] = useState(null);
  const [sstForm, setSstForm] = useState({ fecha_examen_ingreso: "", fecha_curso_alturas: "" });
  const [sstSaving, setSstSaving] = useState(false);
  const [sstError, setSstError] = useState("");

  const [tab, setTab] = useState("Todos");
  const [q, setQ] = useState("");
  const [estadoFiltro, setEstadoFiltro] = useState("");
  const [tipoDoc, setTipoDoc] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [flash, setFlash] = useState(null);
  const [alerta, setAlerta] = useState({ mostrar: false, cantidad: 0, fechaLimite: null });
  const [tiposOpts, setTiposOpts] = useState([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ tipo: "", emision: "", vencimiento: "" });
  const [formErr, setFormErr] = useState({});

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [trabajadoresOpts, setTrabajadoresOpts] = useState([]);
  const [uploadForm, setUploadForm] = useState({
    trabajador_id: "",
    tipo: "",
    emision: "",
    vencimiento: "",
  });
  const [uploadFormErr, setUploadFormErr] = useState({});
  const [uploadFile, setUploadFile] = useState(null);
  const uploadFileInputRef = useRef(null);

  const [editFile, setEditFile] = useState(null);
  const editFileInputRef = useRef(null);

  const cargar = useCallback(async () => {
    setLoading(true);
    const res = await documentosService.getAll({
      tab,
      tipo: tipoDoc,
      search: q,
      estadoFiltro,
    });
    setLoading(false);
    if (!res.ok) {
      setFlash({ type: "error", message: res.message });
      setRows([]);
      return;
    }
    setRows(res.data);
    const a = await documentosService.getAlertaPorVencer();
    if (a.ok) setAlerta(a.data);
  }, [tab, tipoDoc, q, estadoFiltro]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await api.get("/obras");
        if (!alive) return;
        setObrasOpts(normalizarListaObras(res.data));
      } catch {
        if (alive) setObrasOpts([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [usuario?.id]);

  useEffect(() => {
    setTiposOpts(documentosService.getTiposOpciones());
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await api.get("/trabajadores", { params: { page: 1, limit: 500 } });
        if (res.data?.ok === false) {
          setTrabajadoresOpts([]);
          return;
        }
        const payload = res.data?.data;
        const raw = Array.isArray(payload?.trabajadores) ? payload.trabajadores : [];
        const byId = new Map();
        for (const t of raw) {
          if (t?.id != null && !byId.has(t.id)) {
            byId.set(t.id, {
              id: t.id,
              nombre: `${t.nombre ?? ""} ${t.apellido ?? ""}`.trim() || `ID ${t.id}`,
            });
          }
        }
        setTrabajadoresOpts([...byId.values()]);
      } catch {
        setTrabajadoresOpts([]);
      }
    })();
  }, []);

  useEffect(() => {
    setPage(1);
  }, [tab, q, estadoFiltro, tipoDoc]);

  const docs_filtrados = useMemo(
    () => rows.map((d) => ({ ...d, fecha_vencimiento: d.vencimiento })),
    [rows]
  );
  const { sorted, sortCol, sortDir, toggle } = useSortable(docs_filtrados);

  const { items: pageRows, totalPages, page: safePage } = useMemo(
    () => paginate(sorted, page, PAGE_SIZE),
    [sorted, page]
  );

  const abrirSubir = () => {
    setUploadModalOpen(true);
    setUploadFormErr({});
    setUploadFile(null);
    if (uploadFileInputRef.current) uploadFileInputRef.current.value = "";
    setUploadForm({ trabajador_id: "", tipo: "", emision: "", vencimiento: "" });
  };

  const validarSubir = () => {
    const e = {};
    if (!String(uploadForm.trabajador_id).trim()) e.trabajador_id = "Obligatorio";
    if (!uploadForm.tipo?.trim()) e.tipo = "Obligatorio";
    if (!uploadForm.emision) e.emision = "Obligatorio";
    if (!uploadForm.vencimiento) e.vencimiento = "Obligatorio";
    setUploadFormErr(e);
    return Object.keys(e).length === 0;
  };

  const guardarSubir = async (ev) => {
    ev.preventDefault();
    if (!validarSubir()) return;
    setSaving(true);

    let archivo_url = null;
    if (uploadFile) {
      const up = await documentosService.subirArchivoCloudinary(uploadFile);
      if (!up.ok) {
        setSaving(false);
        setFlash({ type: "error", message: up.message });
        return;
      }
      archivo_url = up.data.url;
    }

    const res = await documentosService.create({
      trabajador_id: Number(uploadForm.trabajador_id),
      tipo: uploadForm.tipo.trim(),
      fecha_expedicion: uploadForm.emision,
      fecha_vencimiento: uploadForm.vencimiento,
      archivo_url,
    });
    setSaving(false);
    if (!res.ok) {
      setFlash({ type: "error", message: res.message });
      return;
    }
    setFlash({ type: "ok", message: "Documento creado" });
    setUploadModalOpen(false);
    const a = await documentosService.getAlertaPorVencer();
    if (a.ok) setAlerta(a.data);
    await cargar();
  };

  const abrirEditar = async (row) => {
    setEditing(row);
    setEditFile(null);
    if (editFileInputRef.current) editFileInputRef.current.value = "";
    setFormErr({});
    const res = await documentosService.getById(row.id);
    if (!res.ok) {
      setFlash({ type: "error", message: res.message });
      return;
    }
    const d = res.data;
    setEditing((prev) => ({ ...prev, ...d }));
    setForm({
      tipo: d.tipo,
      emision: d.emision,
      vencimiento: d.vencimiento,
    });
    setModalOpen(true);
  };

  const validar = () => {
    const e = {};
    if (!form.tipo.trim()) e.tipo = "Obligatorio";
    if (!form.emision) e.emision = "Obligatorio";
    if (!form.vencimiento) e.vencimiento = "Obligatorio";
    setFormErr(e);
    return Object.keys(e).length === 0;
  };

  const guardar = async (ev) => {
    ev.preventDefault();
    if (!validar()) return;
    setSaving(true);

    const payload = {
      tipo: form.tipo.trim(),
      emision: form.emision,
      vencimiento: form.vencimiento,
    };
    if (editFile) {
      const up = await documentosService.subirArchivoCloudinary(editFile);
      if (!up.ok) {
        setSaving(false);
        setFlash({ type: "error", message: up.message });
        return;
      }
      payload.archivo_url = up.data.url;
    }

    const res = await documentosService.update(editing.id, payload);
    setSaving(false);
    if (!res.ok) {
      setFlash({ type: "error", message: res.message });
      return;
    }
    setFlash({ type: "ok", message: "Cambios guardados" });
    setModalOpen(false);
    setEditFile(null);
    if (editFileInputRef.current) editFileInputRef.current.value = "";
    const a = await documentosService.getAlertaPorVencer();
    if (a.ok) setAlerta(a.data);
    await cargar();
  };

  const abrirEditarFechasSST = (trabajador) => {
    if (isReadOnly || !trabajador?.id) return;
    setSstEditando(trabajador);
    setSstError("");
    setSstForm({
      fecha_examen_ingreso: trabajador?.examen_ingreso?.fecha || "",
      fecha_curso_alturas: trabajador?.curso_alturas?.fecha || "",
    });
  };

  const cerrarEditarFechasSST = () => {
    if (sstSaving) return;
    setSstEditando(null);
    setSstError("");
  };

  const guardarFechasSST = async (ev) => {
    ev.preventDefault();
    if (!sstEditando?.id) return;
    setSstSaving(true);
    setSstError("");
    try {
      await actualizarFechasSST(sstEditando.id, {
        fecha_examen_ingreso: sstForm.fecha_examen_ingreso || null,
        fecha_curso_alturas: sstForm.fecha_curso_alturas || null,
      });
      const nombre = sstEditando.nombre_completo || "el trabajador";
      setSstEditando(null);
      setFlash({ type: "ok", message: `Fechas SST actualizadas para ${nombre}.` });
      setSstRefreshKey((k) => k + 1);
    } catch (err) {
      setSstError(
        err.response?.data?.message ||
          err.response?.data?.mensaje ||
          err.message ||
          "No se pudieron actualizar las fechas SST."
      );
    } finally {
      setSstSaving(false);
    }
  };

  return (
    <>
      <TopBar
        title="Gestión de documentos del personal"
        subtitle={
          isReadOnly
            ? "Consulta de vigencias SST y soportes del personal"
            : "Control de vigencias SST (examen de ingreso y curso de alturas) y soportes"
        }
        right={
          !isReadOnly && seccion === "soportes" ? (
            <button
              type="button"
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-white bg-[#1e2a4a] hover:opacity-95"
              onClick={abrirSubir}
            >
              + Subir documento
            </button>
          ) : null
        }
      />
      <div className="p-6 space-y-4">
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-1">
          <button
            type="button"
            onClick={() => setSeccion("vigencias_sst")}
            className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 -mb-1.5 transition-colors ${
              seccion === "vigencias_sst"
                ? "border-[#1e3a6e] text-[#1e3a6e]"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            Vigencias SST (Examen y Alturas)
          </button>
          <button
            type="button"
            onClick={() => setSeccion("soportes")}
            className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 -mb-1.5 transition-colors ${
              seccion === "soportes"
                ? "border-[#1e3a6e] text-[#1e3a6e]"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <FileText className="w-4 h-4" />
            Soportes y Archivos
          </button>
        </div>

        {flash && (
          <FlashBanner
            type={flash.type === "error" ? "error" : "ok"}
            message={flash.message}
            onClose={() => setFlash(null)}
          />
        )}

        {seccion === "vigencias_sst" ? (
          <ReporteVigenciasSST
            obras={obrasOpts}
            rol={esInspector ? "inspector_sst" : "administrador"}
            onEditarFechas={!isReadOnly ? abrirEditarFechasSST : null}
            refreshKey={sstRefreshKey}
          />
        ) : (
          <>
        <div className="flex gap-4 border-b border-slate-200 flex-wrap">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`pb-2 text-sm transition-colors ${
                tab === t.key ? "border-b-2 border-[#1565C0] text-[#1565C0] font-medium" : "text-slate-500 hover:text-slate-700"
              }`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {alerta.mostrar && (
          <div
            className="rounded-lg px-4 py-3 text-sm"
            style={{ background: "#fef9c3", border: "1px solid #fde047", color: "#713f12" }}
          >
            {alerta.cantidad} Documentos próximos a vencer — revisar antes del {alerta.fechaLimite}
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input className="input pl-9 w-full" placeholder="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select className="select lg:w-48" value={estadoFiltro} onChange={(e) => setEstadoFiltro(e.target.value)}>
            <option value="">Estado</option>
            <option>Vigente</option>
            <option>Por vencer</option>
            <option>Vencido</option>
          </select>
          <select className="select lg:w-56" value={tipoDoc} onChange={(e) => setTipoDoc(e.target.value)}>
            <option value="">Documento</option>
            {tiposOpts.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 flex justify-center shadow-sm">
            <Loader2 className="w-6 h-6 animate-spin text-[#1e2a4a]" />
          </div>
        ) : (
          <div className="table-wrap rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <table className="table">
              <thead>
                <tr>
                  <th>ID</th>
                  <SortTh col="trabajador" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                    Trabajador
                  </SortTh>
                  <SortTh col="tipo" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                    Tipo de documento
                  </SortTh>
                  <th>Emisión</th>
                  <SortTh col="fecha_vencimiento" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                    Fecha de vencimiento
                  </SortTh>
                  <SortTh col="estado" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                    Estado
                  </SortTh>
                  <th>Archivo</th>
                  {!isReadOnly && <th>Acciones</th>}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((d, idx) => {
                  const st = badgeEstado(d.estado);
                  return (
                    <tr key={d.id} className={idx % 2 ? "bg-slate-50/50" : ""}>
                      <td>{d.id}</td>
                      <td>{d.trabajador}</td>
                      <td>{d.tipo}</td>
                      <td>{fmtFecha(d.emision)}</td>
                      <td>{fmtFecha(d.vencimiento)}</td>
                      <td>
                        <span
                          className="inline-flex px-2 py-0.5 rounded-md text-xs font-medium"
                          style={{ background: st.bg, color: st.color }}
                        >
                          {d.estado}
                        </span>
                      </td>
                      <td>
                        {d.archivo_url ? (
                          <a
                            href={d.archivo_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#1565C0] underline text-sm font-medium"
                          >
                            Ver
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                      {!isReadOnly && (
                        <td>
                          <button type="button" className="p-1.5 rounded-lg hover:bg-slate-100" title="Editar" onClick={() => abrirEditar(d)}>
                            <Pencil className="w-4 h-4 text-slate-600" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {sorted.length > 0 && <PaginationBar page={safePage} totalPages={totalPages} onChange={setPage} />}
          </>
        )}
      </div>

      {!isReadOnly && (
        <>
          <Modal
            open={Boolean(sstEditando)}
            onClose={cerrarEditarFechasSST}
            title="Actualizar fechas SST"
            size="md"
            footer={(
              <>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={sstSaving}
                  onClick={cerrarEditarFechasSST}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn text-white inline-flex items-center gap-2"
                  style={{ background: "#1e3a6e" }}
                  disabled={sstSaving}
                  onClick={guardarFechasSST}
                >
                  {sstSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  {sstSaving ? "Guardando..." : "Guardar fechas"}
                </button>
              </>
            )}
          >
            <form className="space-y-4" onSubmit={guardarFechasSST}>
              {sstEditando && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-sm">
                  <p className="font-semibold text-slate-900">{sstEditando.nombre_completo || "—"}</p>
                  <p className="text-xs text-slate-500 font-mono">
                    CC {sstEditando.cedula || "—"}
                    {sstEditando.obra_nombre ? ` · ${sstEditando.obra_nombre}` : ""}
                  </p>
                </div>
              )}

              {sstError && (
                <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                  {sstError}
                </div>
              )}

              <div>
                <label className="label">Fecha examen de ingreso (opcional)</label>
                <input
                  type="date"
                  className="input w-full"
                  value={sstForm.fecha_examen_ingreso}
                  onChange={(e) =>
                    setSstForm((f) => ({ ...f, fecha_examen_ingreso: e.target.value }))
                  }
                />
              </div>

              <div>
                <label className="label">Fecha curso de alturas (opcional)</label>
                <input
                  type="date"
                  className="input w-full"
                  value={sstForm.fecha_curso_alturas}
                  onChange={(e) =>
                    setSstForm((f) => ({ ...f, fecha_curso_alturas: e.target.value }))
                  }
                />
              </div>

              <p className="text-xs text-slate-500">
                Puedes dejar cualquiera de las dos fechas vacía si aún no se ha realizado. El vencimiento se recalcula automáticamente con la vigencia configurada.
              </p>
            </form>
          </Modal>

          <Modal
            open={modalOpen}
            onClose={() => {
              setModalOpen(false);
              setEditFile(null);
              if (editFileInputRef.current) editFileInputRef.current.value = "";
            }}
            title="Editar documento"
            size="md"
            footer={(
              <>
                <button type="button" className="btn btn-outline" onClick={() => {
                  setModalOpen(false);
                  setEditFile(null);
                  if (editFileInputRef.current) editFileInputRef.current.value = "";
                }}>
                  Cancelar
                </button>
                <button type="button" className="btn text-white" style={{ background: "#1e2a4a" }} disabled={saving} onClick={guardar}>
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  Guardar cambios
                </button>
              </>
            )}
          >
            <form className="space-y-4" onSubmit={guardar}>
              <div>
                <label className="label">Tipo</label>
                <select className="select w-full" value={form.tipo} onChange={(e) => setForm((f) => ({ ...f, tipo: e.target.value }))}>
                  {tiposOpts.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
                {formErr.tipo && <p className="text-xs text-red-600 mt-1">{formErr.tipo}</p>}
              </div>
              <div>
                <label className="label">Emisión</label>
                <input type="date" className="input w-full" value={form.emision} onChange={(e) => setForm((f) => ({ ...f, emision: e.target.value }))} />
                {formErr.emision && <p className="text-xs text-red-600 mt-1">{formErr.emision}</p>}
              </div>
              <div>
                <label className="label">Vencimiento</label>
                <input type="date" className="input w-full" value={form.vencimiento} onChange={(e) => setForm((f) => ({ ...f, vencimiento: e.target.value }))} />
                {formErr.vencimiento && <p className="text-xs text-red-600 mt-1">{formErr.vencimiento}</p>}
              </div>
              <div className="space-y-2">
                <label className="label">Archivo actual</label>
                <input
                  ref={editFileInputRef}
                  type="file"
                  accept=".pdf,image/*"
                  className="hidden"
                  onChange={(e) => setEditFile(e.target.files?.[0] ?? null)}
                />
                {editing?.archivo_url ? (
                  <div className="flex flex-col gap-2 text-sm">
                    <a
                      href={editing.archivo_url}
                      download
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#1565C0] underline font-medium"
                    >
                      Descargar archivo actual
                    </a>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="btn btn-outline text-sm py-1.5"
                        onClick={() => editFileInputRef.current?.click()}
                      >
                        Reemplazar
                      </button>
                      {editFile ? <span className="text-slate-600">{editFile.name}</span> : null}
                    </div>
                  </div>
                ) : (
                  <div className="text-sm text-slate-600 space-y-2">
                    <p>Sin archivo</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="btn btn-outline text-sm py-1.5"
                        onClick={() => editFileInputRef.current?.click()}
                      >
                        Reemplazar
                      </button>
                      {editFile ? <span className="text-slate-600">{editFile.name}</span> : null}
                    </div>
                  </div>
                )}
              </div>
            </form>
          </Modal>

          <Modal
            open={uploadModalOpen}
            onClose={() => setUploadModalOpen(false)}
            title="Subir documento"
            size="md"
            footer={(
              <>
                <button type="button" className="btn btn-outline" onClick={() => setUploadModalOpen(false)}>
                  Cancelar
                </button>
                <button type="button" className="btn text-white" style={{ background: "#1e2a4a" }} disabled={saving} onClick={guardarSubir}>
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  Guardar
                </button>
              </>
            )}
          >
            <form className="space-y-4" onSubmit={guardarSubir}>
              <div>
                <label className="label">Trabajador</label>
                <select
                  className="select w-full"
                  value={uploadForm.trabajador_id}
                  onChange={(e) => setUploadForm((f) => ({ ...f, trabajador_id: e.target.value }))}
                >
                  <option value="">Seleccione</option>
                  {trabajadoresOpts.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nombre}
                    </option>
                  ))}
                </select>
                {uploadFormErr.trabajador_id && <p className="text-xs text-red-600 mt-1">{uploadFormErr.trabajador_id}</p>}
              </div>
              <div>
                <label className="label">Tipo</label>
                <select
                  className="select w-full"
                  value={uploadForm.tipo}
                  onChange={(e) => setUploadForm((f) => ({ ...f, tipo: e.target.value }))}
                >
                  <option value="">Seleccione</option>
                  {tiposOpts.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
                {uploadFormErr.tipo && <p className="text-xs text-red-600 mt-1">{uploadFormErr.tipo}</p>}
              </div>
              <div>
                <label className="label">Emisión</label>
                <input
                  type="date"
                  className="input w-full"
                  value={uploadForm.emision}
                  onChange={(e) => setUploadForm((f) => ({ ...f, emision: e.target.value }))}
                />
                {uploadFormErr.emision && <p className="text-xs text-red-600 mt-1">{uploadFormErr.emision}</p>}
              </div>
              <div>
                <label className="label">Vencimiento</label>
                <input
                  type="date"
                  className="input w-full"
                  value={uploadForm.vencimiento}
                  onChange={(e) => setUploadForm((f) => ({ ...f, vencimiento: e.target.value }))}
                />
                {uploadFormErr.vencimiento && <p className="text-xs text-red-600 mt-1">{uploadFormErr.vencimiento}</p>}
              </div>
              <div>
                <label className="label">Archivo (PDF o imagen)</label>
                <input
                  ref={uploadFileInputRef}
                  type="file"
                  accept=".pdf,image/*"
                  className="input w-full text-sm"
                  onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                />
              </div>
            </form>
          </Modal>
        </>
      )}
    </>
  );
}
