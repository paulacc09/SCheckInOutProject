import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileDown,
  FileSpreadsheet,
  HelpCircle,
  Loader2,
  Pencil,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import FlashBanner from "./FlashBanner";
import EmptyState from "./EmptyState";
import PaginationBar from "./PaginationBar";
import { paginate } from "../services/pagination";
import {
  exportarVigenciasSSTExcel,
  obtenerVigenciasSST,
} from "../services/reportesService";
import {
  extraerMensajeErrorBlob,
  extraerNombreArchivo,
  fechaHoyIso,
} from "../services/trabajadoresService";

const PAGE_SIZES = [10, 20, 50, 100];

const ESTADO_OPTIONS = [
  { value: "todos", label: "Todos los estados" },
  { value: "atencion", label: "Requieren atención (Vencidos + Próximos)" },
  { value: "vencido", label: "Vencidos" },
  { value: "proximo", label: "Próximos a vencer" },
  { value: "vigente", label: "Vigentes / Al día" },
  { value: "sin_fecha", label: "Sin fecha registrada" },
];

const TIPO_DOC_OPTIONS = [
  { value: "ambos", label: "Ambos documentos" },
  { value: "examen_ingreso", label: "Solo examen de ingreso" },
  { value: "curso_alturas", label: "Solo curso de alturas" },
];

function descripcionBadgeDocumento(doc) {
  if (!doc || doc.estado === "sin_fecha" || !doc.fecha) {
    return {
      label: "Sin fecha",
      cls: "bg-slate-100 text-slate-600 border border-slate-200",
    };
  }
  const dias = typeof doc.dias_restantes === "number" ? doc.dias_restantes : null;
  if (doc.estado === "vencido") {
    const atraso = dias != null ? Math.abs(dias) : null;
    const texto =
      atraso === 1
        ? "Vencido hace 1 día"
        : atraso != null
          ? `Vencido hace ${atraso} días`
          : "Vencido";
    return {
      label: texto,
      cls: "bg-red-50 text-red-700 border border-red-200",
    };
  }
  if (doc.estado === "proximo") {
    const texto =
      dias === 0
        ? "Vence hoy"
        : dias === 1
          ? "Vence en 1 día"
          : dias != null
            ? `Vence en ${dias} días`
            : "Próximo a vencer";
    return {
      label: texto,
      cls: "bg-amber-50 text-amber-800 border border-amber-200",
    };
  }
  return {
    label: "Vigente",
    cls: "bg-emerald-50 text-emerald-700 border border-emerald-200",
  };
}

function textoEstadoPdf(doc) {
  if (!doc || doc.estado === "sin_fecha" || !doc.fecha) return "Sin fecha";
  const dias = typeof doc.dias_restantes === "number" ? doc.dias_restantes : null;
  if (doc.estado === "vencido") {
    return dias != null ? `Vencido (${Math.abs(dias)}d)` : "Vencido";
  }
  if (doc.estado === "proximo") {
    return dias === 0 ? "Vence hoy" : dias != null ? `En ${dias}d` : "Próximo";
  }
  return "Vigente";
}

function CeldaDocumento({ doc }) {
  const badge = descripcionBadgeDocumento(doc);
  return (
    <div className="space-y-1">
      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${badge.cls}`}>
        {badge.label}
      </span>
      <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5">
        <span>
          Realizado:{" "}
          <strong className="font-mono font-medium text-slate-700">
            {doc?.fecha || "—"}
          </strong>
        </span>
        <span>
          Vence:{" "}
          <strong className="font-mono font-medium text-slate-700">
            {doc?.fecha_vencimiento || "—"}
          </strong>
        </span>
      </div>
    </div>
  );
}

export default function ReporteVigenciasSST({
  obras = [],
  rol = "administrador",
  onEditarFechas = null,
  refreshKey = 0,
}) {
  const esInspector = rol === "inspector_sst";
  const puedeEditar = typeof onEditarFechas === "function";
  const [obraId, setObraId] = useState("");
  const [estado, setEstado] = useState("todos");
  const [tipoDocumento, setTipoDocumento] = useState("ambos");
  const [busqueda, setBusqueda] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [loading, setLoading] = useState(true);
  const [exportandoExcel, setExportandoExcel] = useState(false);
  const [flash, setFlash] = useState(null);
  const [datos, setDatos] = useState({
    fecha_corte: fechaHoyIso(),
    configuracion: {
      vigencia_examen_ingreso_meses: 12,
      vigencia_curso_alturas_meses: 12,
      dias_aviso_vencimiento_sst: 30,
    },
    resumen: {
      total_activos: 0,
      con_vencidos: 0,
      con_proximos: 0,
      al_dia: 0,
      sin_fecha: 0,
      examen: { vencidos: 0, proximos: 0, vigentes: 0, sin_fecha: 0 },
      alturas: { vencidos: 0, proximos: 0, vigentes: 0, sin_fecha: 0 },
    },
    trabajadores: [],
  });

  // Si es inspector con una única obra asignada, preseleccionarla automáticamente
  useEffect(() => {
    if (esInspector && obras.length === 1 && !obraId) {
      setObraId(String(obras[0].id));
    }
  }, [esInspector, obras, obraId]);

  const queryParams = useMemo(() => {
    const p = {
      estado,
      tipo_documento: tipoDocumento,
    };
    if (obraId) p.obra_id = obraId;
    if (busqueda.trim()) p.busqueda = busqueda.trim();
    return p;
  }, [obraId, estado, tipoDocumento, busqueda]);

  const cargar = useCallback(async (params) => {
    setLoading(true);
    const res = await obtenerVigenciasSST(params);
    setLoading(false);
    if (!res.ok) {
      setFlash({ type: "error", message: res.message });
      return;
    }
    setDatos(res.data);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void cargar(queryParams);
    }, busqueda.trim() ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [cargar, queryParams, busqueda, refreshKey]);

  useEffect(() => {
    setPage(1);
  }, [obraId, estado, tipoDocumento, busqueda, pageSize]);

  const kpis = useMemo(() => {
    const r = datos.resumen || {};
    if (tipoDocumento === "examen_ingreso") {
      const ex = r.examen || {};
      return {
        total: r.total_activos || 0,
        vencidos: ex.vencidos || 0,
        proximos: ex.proximos || 0,
        vigentes: ex.vigentes || 0,
        sinFecha: ex.sin_fecha || 0,
      };
    }
    if (tipoDocumento === "curso_alturas") {
      const al = r.alturas || {};
      return {
        total: r.total_activos || 0,
        vencidos: al.vencidos || 0,
        proximos: al.proximos || 0,
        vigentes: al.vigentes || 0,
        sinFecha: al.sin_fecha || 0,
      };
    }
    return {
      total: r.total_activos || 0,
      vencidos: r.con_vencidos || 0,
      proximos: r.con_proximos || 0,
      vigentes: r.al_dia || 0,
      sinFecha: r.sin_fecha || 0,
    };
  }, [datos.resumen, tipoDocumento]);

  const trabajadores = useMemo(
    () => (Array.isArray(datos.trabajadores) ? datos.trabajadores : []),
    [datos.trabajadores]
  );

  const { items: pageRows, totalPages, page: safePage } = useMemo(
    () => paginate(trabajadores, page, pageSize),
    [trabajadores, page, pageSize]
  );

  const obraSeleccionadaNombre = useMemo(() => {
    if (!obraId) return esInspector ? "Mis obras asignadas" : "Todas las obras";
    const found = obras.find((o) => String(o.id) === String(obraId));
    return found?.nombre || `Obra #${obraId}`;
  }, [obraId, obras, esInspector]);

  const handleExportarExcel = async () => {
    setExportandoExcel(true);
    setFlash(null);
    try {
      const res = await exportarVigenciasSSTExcel(queryParams);
      const fallbackName = `reporte-vigencias-sst-${fechaHoyIso()}.xlsx`;
      const filename = extraerNombreArchivo(res.headers, fallbackName);
      const blob = new Blob([res.data], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setFlash({ type: "ok", message: `Excel "${filename}" descargado correctamente.` });
    } catch (err) {
      const msg = await extraerMensajeErrorBlob(
        err,
        "No se pudo exportar el reporte SST a Excel."
      );
      setFlash({ type: "error", message: msg });
    } finally {
      setExportandoExcel(false);
    }
  };

  const handleExportarPDF = () => {
    if (!trabajadores.length) {
      setFlash({ type: "error", message: "No hay registros para exportar en PDF." });
      return;
    }
    try {
      const cfg = datos.configuracion || {};
      const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
      let y = 14;
      doc.setFontSize(14);
      doc.setTextColor(30, 58, 110);
      doc.text("Reporte de Vigencias SST — Exámenes de Ingreso y Curso de Alturas", 14, y);
      y += 7;
      doc.setFontSize(9.5);
      doc.setTextColor(60, 72, 88);
      doc.text(
        `Fecha de corte: ${datos.fecha_corte || fechaHoyIso()}   |   Obra: ${obraSeleccionadaNombre}   |   Filtro: ${
          ESTADO_OPTIONS.find((o) => o.value === estado)?.label || estado
        }`,
        14,
        y
      );
      y += 5;
      doc.text(
        `Regla vigente: Examen de ingreso cada ${cfg.vigencia_examen_ingreso_meses || 12} meses · Curso de alturas cada ${cfg.vigencia_curso_alturas_meses || 12} meses · Alerta con ${cfg.dias_aviso_vencimiento_sst || 30} días de anticipación`,
        14,
        y
      );
      y += 6;
      doc.setFont(undefined, "bold");
      doc.setTextColor(15, 23, 42);
      doc.text(
        `Resumen — Activos: ${kpis.total}  |  Vencidos: ${kpis.vencidos}  |  Próximos: ${kpis.proximos}  |  Vigentes: ${kpis.vigentes}  |  Sin fecha: ${kpis.sinFecha}`,
        14,
        y
      );
      doc.setFont(undefined, "normal");
      y += 5;

      autoTable(doc, {
        startY: y,
        headStyles: { fillColor: [30, 58, 110], textColor: 255, fontSize: 8.5 },
        bodyStyles: { fontSize: 8 },
        head: [[
          "Trabajador",
          "Cédula",
          "Obra",
          "Examen (Fecha)",
          "Examen (Vence)",
          "Estado Examen",
          "Alturas (Fecha)",
          "Alturas (Vence)",
          "Estado Alturas",
        ]],
        body: trabajadores.map((t) => [
          t.nombre_completo || "—",
          t.cedula || "—",
          t.obra_nombre || "Sin obra",
          t.examen_ingreso?.fecha || "—",
          t.examen_ingreso?.fecha_vencimiento || "—",
          textoEstadoPdf(t.examen_ingreso),
          t.curso_alturas?.fecha || "—",
          t.curso_alturas?.fecha_vencimiento || "—",
          textoEstadoPdf(t.curso_alturas),
        ]),
      });

      const filename = `reporte-vigencias-sst-${datos.fecha_corte || fechaHoyIso()}.pdf`;
      doc.save(filename);
      setFlash({ type: "ok", message: `PDF "${filename}" descargado correctamente.` });
    } catch {
      setFlash({ type: "error", message: "No se pudo generar el PDF." });
    }
  };

  const cfg = datos.configuracion || {};
  const inicioItem = trabajadores.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const finItem = Math.min(safePage * pageSize, trabajadores.length);

  const cards = [
    {
      key: "todos",
      label: "Total activos",
      value: kpis.total,
      icon: Users,
      accent: "text-[#1e3a6e] bg-blue-50 border-blue-200",
      ring: "ring-[#1e3a6e]",
    },
    {
      key: "vencido",
      label: "Vencidos",
      value: kpis.vencidos,
      icon: AlertTriangle,
      accent: "text-red-700 bg-red-50 border-red-200",
      ring: "ring-red-500",
    },
    {
      key: "proximo",
      label: "Próximos a vencer",
      value: kpis.proximos,
      icon: Clock,
      accent: "text-amber-800 bg-amber-50 border-amber-200",
      ring: "ring-amber-500",
    },
    {
      key: "vigente",
      label: "Vigentes / Al día",
      value: kpis.vigentes,
      icon: CheckCircle2,
      accent: "text-emerald-700 bg-emerald-50 border-emerald-200",
      ring: "ring-emerald-500",
    },
    {
      key: "sin_fecha",
      label: "Sin fecha registrada",
      value: kpis.sinFecha,
      icon: HelpCircle,
      accent: "text-slate-700 bg-slate-100 border-slate-200",
      ring: "ring-slate-500",
    },
  ];

  return (
    <div className="space-y-4">
      {flash && (
        <FlashBanner
          type={flash.type === "error" ? "error" : "ok"}
          message={flash.message}
          onClose={() => setFlash(null)}
        />
      )}

      {/* Barra de contexto normativo + botones de exportación */}
      <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 text-sm text-[#1e3a6e]">
          <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" />
          <p className="leading-snug">
            <span className="font-semibold">Regla actual:</span> Examen de ingreso cada{" "}
            <strong>{cfg.vigencia_examen_ingreso_meses || 12} meses</strong> · Curso de alturas cada{" "}
            <strong>{cfg.vigencia_curso_alturas_meses || 12} meses</strong> · Alerta con{" "}
            <strong>{cfg.dias_aviso_vencimiento_sst || 30} días</strong> de anticipación
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportarExcel}
            disabled={exportandoExcel || loading}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg font-medium text-sm text-white bg-[#1e3a6e] hover:opacity-95 disabled:opacity-50 transition-opacity"
          >
            {exportandoExcel ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-4 h-4" />
            )}
            {exportandoExcel ? "Exportando..." : "Exportar Excel"}
          </button>
          <button
            type="button"
            onClick={handleExportarPDF}
            disabled={loading || trabajadores.length === 0}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg font-medium text-sm text-[#1e3a6e] bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 transition-colors"
          >
            <FileDown className="w-4 h-4" />
            Exportar PDF
          </button>
        </div>
      </div>

      {/* Tarjetas KPI clicables */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {cards.map((card) => {
          const Icon = card.icon;
          const active = estado === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setEstado(card.key)}
              className={`text-left rounded-xl border bg-white p-4 shadow-sm transition-all hover:shadow ${
                active ? `ring-2 ${card.ring} border-transparent` : "border-slate-200"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500">{card.label}</span>
                <span className={`p-1.5 rounded-lg border ${card.accent}`}>
                  <Icon className="w-4 h-4" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900">{card.value}</p>
            </button>
          );
        })}
      </div>

      {/* Barra de filtros */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div>
            <label className="label">Obra</label>
            <select
              className="select w-full"
              value={obraId}
              onChange={(e) => setObraId(e.target.value)}
              disabled={esInspector && obras.length <= 1}
            >
              {(!esInspector || obras.length !== 1) && (
                <option value="">{esInspector ? "Todas mis obras" : "Todas las obras"}</option>
              )}
              {obras.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.nombre || o.codigo || `Obra #${o.id}`}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Estado</label>
            <select
              className="select w-full"
              value={estado}
              onChange={(e) => setEstado(e.target.value)}
            >
              {ESTADO_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Documento</label>
            <select
              className="select w-full"
              value={tipoDocumento}
              onChange={(e) => setTipoDocumento(e.target.value)}
            >
              {TIPO_DOC_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Buscar trabajador</label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                className="input w-full pl-9"
                placeholder="Nombre o cédula…"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Info de paginación y selector de tamaño */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          Mostrando <strong>{inicioItem}–{finItem}</strong> de{" "}
          <strong>{trabajadores.length}</strong> trabajadores
        </span>
        <div className="flex items-center gap-2">
          <span>Filas por página:</span>
          <select
            className="select py-1 text-xs w-20"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tabla principal */}
      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 flex justify-center shadow-sm">
          <Loader2 className="w-6 h-6 animate-spin text-[#1e3a6e]" />
        </div>
      ) : trabajadores.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <EmptyState
            title="Sin registros para los filtros seleccionados"
            message={
              esInspector && obras.length === 0
                ? "No tienes una obra asignada. Contacta al administrador."
                : "Prueba cambiando el filtro de estado, documento, obra o búsqueda."
            }
          />
        </div>
      ) : (
        <>
          <div className="table-wrap rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <table className="table">
              <thead>
                <tr>
                  <th>Trabajador</th>
                  <th>Obra</th>
                  <th>Examen de ingreso</th>
                  <th>Curso de alturas</th>
                  {puedeEditar && <th className="text-right">Acciones</th>}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((t, idx) => (
                  <tr key={t.id} className={idx % 2 ? "bg-slate-50/50" : ""}>
                    <td>
                      <div className="font-medium text-slate-900">{t.nombre_completo || "—"}</div>
                      <div className="text-xs font-mono text-slate-500">
                        CC {t.cedula || "—"}
                      </div>
                    </td>
                    <td className="text-slate-700 whitespace-nowrap">
                      {t.obra_nombre || <span className="text-slate-400">Sin obra</span>}
                    </td>
                    <td>
                      <CeldaDocumento doc={t.examen_ingreso} />
                    </td>
                    <td>
                      <CeldaDocumento doc={t.curso_alturas} />
                    </td>
                    {puedeEditar && (
                      <td className="text-right">
                        <button
                          type="button"
                          onClick={() => onEditarFechas(t)}
                          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 hover:text-[#1e3a6e] transition-colors"
                          title="Actualizar fechas SST"
                          aria-label={`Actualizar fechas SST de ${t.nombre_completo || "trabajador"}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar page={safePage} totalPages={totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}
