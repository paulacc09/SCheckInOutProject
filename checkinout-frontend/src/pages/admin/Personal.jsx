import { useEffect, useMemo, useState } from "react";
import { Plus, Search, Loader2, Pencil, AlertCircle, Eye, Download, Upload, FileSpreadsheet, Trash2 } from "lucide-react";
import api from "../../api/axios";
import TopBar from "../../components/TopBar";
import Modal from "../../components/Modal";
import ConfirmDeleteModal from "../../components/ConfirmDeleteModal";
import CredencialesModal from "../../components/CredencialesModal";
import FlashBanner from "../../components/FlashBanner";
import EmptyState from "../../components/EmptyState";
import CamaraFacial from "../../components/CamaraFacial";
import { BIOMETRIA_HABILITADA } from "../../config/features";
import PaginationBar from "../../components/PaginationBar";
import SortTh from "../../components/SortTh";
import { useSortable } from "../../hooks/useSortable";
import { paginate } from "../../services/pagination";
import {
  descargarPlantilla,
  exportarExcel,
  eliminarTrabajador,
  extraerMensajeErrorBlob,
  extraerNombreArchivo,
  fechaHoyIso,
} from "../../services/trabajadoresService";
import { normalizarTitleCase, normalizarEmail } from "../../utils/texto";

const DEFAULT_PAGE_SIZE = 20;

const ROLES_SISTEMA = [
  { value: "trabajador", label: "Trabajador / Operario (sin acceso al sistema)" },
  { value: "encargado", label: "Encargado (acceso al sistema)" },
  { value: "inspector_sst", label: "Inspector SST (acceso al sistema)" },
  { value: "administrador", label: "Administrador (acceso al sistema)" },
];

const etiquetaRolSistema = (rol) => {
  if (rol === "administrador") return "Administrador";
  if (rol === "inspector_sst") return "Inspector SST";
  if (rol === "encargado") return "Encargado";
  return "Trabajador";
};

const badgeRolSistema = (rol) => {
  if (rol === "administrador") return "badge bg-blue-100 text-blue-800";
  if (rol === "inspector_sst") return "badge bg-emerald-100 text-emerald-800";
  if (rol === "encargado") return "badge bg-amber-100 text-amber-800";
  return "badge badge-muted";
};

const obtenerEstadoLaboral = (t, hoyIso) => {
  if (
    t?.estado_laboral === "retirado" ||
    t?.estado_visual === "retirado" ||
    t?.es_retirado === true
  ) {
    return "retirado";
  }
  const fechaRetiro = t?.fecha_retiro ? String(t.fecha_retiro).slice(0, 10) : "";
  if (fechaRetiro && fechaRetiro <= hoyIso) {
    return "retirado";
  }
  return String(t?.estado || "activo").toLowerCase() === "inactivo" ? "inactivo" : "activo";
};

const badgeEstadoLaboral = (estadoLab) => {
  if (estadoLab === "retirado") {
    return {
      label: "Retirado",
      className: "badge bg-amber-100 text-amber-800 border border-amber-200",
    };
  }
  if (estadoLab === "inactivo") {
    return { label: "Inactivo", className: "badge badge-muted" };
  }
  return { label: "Activo", className: "badge badge-success" };
};

export default function Personal() {
  const nombreApellidoRegex = /^[A-Za-zÁÉÍÓÚáéíóúÑñÜü\s]{2,50}$/;
  const cedulaRegex = /^\d{5,15}$/;
  const telefonoRegex = /^\d{7,15}$/;
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const tiposDocumentoValidos = ["CC", "CE", "Pasaporte", "TI", "PEP"];
  const sexosValidos = ["M", "F", "Otro"];

  const [trabajadores, setTrabajadores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [estado, setEstado] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [openModal, setOpenModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [errores, setErrores] = useState({});
  const [subcargos, setSubcargos] = useState([]);
  const [obras, setObras] = useState([]);
  const [form, setForm] = useState({
    nombre: "", apellido: "", cedula: "", telefono: "",
    email: "", contacto_emergencia_nombre: "", contacto_emergencia_celular: "",
    subcargo_id: "", rol_sistema: "trabajador", password: "", estado: "activo",
    tipo_documento: "CC", fecha_nacimiento: "", fecha_ingreso: "", fecha_retiro: "",
    fecha_examen_ingreso: "", fecha_curso_alturas: "", sexo: "", obra_id: "",
  });
  const [mostrarBiometrico, setMostrarBiometrico] = useState(false);
  const [trabajadorNuevoId, setTrabajadorNuevoId] = useState(null);
  const [descargandoPlantilla, setDescargandoPlantilla] = useState(false);
  const [exportandoExcel, setExportandoExcel] = useState(false);
  const [exportError, setExportError] = useState("");
  const [openImportModal, setOpenImportModal] = useState(false);
  const [archivoExcel, setArchivoExcel] = useState(null);
  const [importando, setImportando] = useState(false);
  const [importError, setImportError] = useState("");
  const [importResultado, setImportResultado] = useState(null);
  const [creandoCargo, setCreandoCargo] = useState(false);
  const [nuevoCargoNombre, setNuevoCargoNombre] = useState("");
  const [guardandoCargo, setGuardandoCargo] = useState(false);
  const [cargoError, setCargoError] = useState("");
  const [flash, setFlash] = useState(null);
  const [trabajadorAEliminar, setTrabajadorAEliminar] = useState(null);
  const [eliminando, setEliminando] = useState(false);
  const [credencialesModal, setCredencialesModal] = useState(null);

  const maxFechaNacimiento = useMemo(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 18);
    return d.toISOString().split("T")[0];
  }, []);

  const validarFormulario = () => {
    const nuevosErrores = {};
    const nombreLimpio = form.nombre.trim();
    const apellidoLimpio = form.apellido.trim();
    const cedulaLimpia = form.cedula.trim();
    const telefonoLimpio = form.telefono.trim();
    const emailLimpio = form.email.trim();
    const fechaNacimientoLimpia = form.fecha_nacimiento.trim();

    if (!nombreApellidoRegex.test(nombreLimpio)) {
      nuevosErrores.nombre = "El nombre debe tener 2 a 50 caracteres y solo letras y espacios.";
    }
    if (!nombreApellidoRegex.test(apellidoLimpio)) {
      nuevosErrores.apellido = "El apellido debe tener 2 a 50 caracteres y solo letras y espacios.";
    }
    if (!cedulaRegex.test(cedulaLimpia)) {
      nuevosErrores.cedula = "La cédula debe tener solo números y entre 5 y 15 dígitos.";
    }
    if (telefonoLimpio && !telefonoRegex.test(telefonoLimpio)) {
      nuevosErrores.telefono = "El teléfono debe tener solo números y entre 7 y 15 dígitos.";
    }
    if (emailLimpio && !emailRegex.test(emailLimpio)) {
      nuevosErrores.email = "El correo debe tener un formato válido.";
    }
    if (!tiposDocumentoValidos.includes(form.tipo_documento)) {
      nuevosErrores.tipo_documento = "El tipo de documento debe ser CC, CE, Pasaporte, TI o PEP.";
    }
    if (fechaNacimientoLimpia) {
      const fechaNacimiento = new Date(`${fechaNacimientoLimpia}T00:00:00`);
      const hoy = new Date();
      hoy.setHours(0, 0, 0, 0);
      const fechaLimite18 = new Date();
      fechaLimite18.setFullYear(fechaLimite18.getFullYear() - 18);
      fechaLimite18.setHours(23, 59, 59, 999);

      if (Number.isNaN(fechaNacimiento.getTime())) {
        nuevosErrores.fecha_nacimiento = "La fecha de nacimiento no es válida.";
      } else if (fechaNacimiento > hoy) {
        nuevosErrores.fecha_nacimiento = "La fecha de nacimiento no puede ser futura.";
      } else if (fechaNacimiento > fechaLimite18) {
        nuevosErrores.fecha_nacimiento = "El trabajador debe ser mayor de 18 años.";
      }
    }
    if (form.sexo && !sexosValidos.includes(form.sexo)) {
      nuevosErrores.sexo = "El sexo debe ser M, F u Otro.";
    }
    const contactoNombreLimpio = form.contacto_emergencia_nombre.trim();
    const contactoCelularLimpio = form.contacto_emergencia_celular.trim();
    if (contactoNombreLimpio && (contactoNombreLimpio.length < 2 || contactoNombreLimpio.length > 150)) {
      nuevosErrores.contacto_emergencia_nombre = "El nombre del contacto debe tener entre 2 y 150 caracteres.";
    }
    if (contactoCelularLimpio && !telefonoRegex.test(contactoCelularLimpio)) {
      nuevosErrores.contacto_emergencia_celular = "El celular debe tener solo números y entre 7 y 15 dígitos.";
    }
    if (form.rol_sistema && form.rol_sistema !== "trabajador") {
      if (!emailLimpio) {
        nuevosErrores.email = "El correo es obligatorio para roles con acceso al sistema.";
      }
      const pwdLimpia = (form.password || "").trim();
      if (pwdLimpia && pwdLimpia.length < 8) {
        nuevosErrores.password = "La contraseña debe tener mínimo 8 caracteres.";
      }
    }
    const fechaIngresoLimpia = (form.fecha_ingreso || "").trim();
    const fechaRetiroLimpia = (form.fecha_retiro || "").trim();
    if (!fechaIngresoLimpia) {
      nuevosErrores.fecha_ingreso = "La fecha de ingreso es obligatoria.";
    }
    if (fechaRetiroLimpia && fechaIngresoLimpia && fechaRetiroLimpia < fechaIngresoLimpia) {
      nuevosErrores.fecha_retiro = "La fecha de retiro debe ser igual o posterior a la fecha de ingreso.";
    }
    const fechaIsoRegex = /^\d{4}-\d{2}-\d{2}$/;
    const fechaExamenLimpia = (form.fecha_examen_ingreso || "").trim();
    const fechaAlturasLimpia = (form.fecha_curso_alturas || "").trim();
    if (fechaExamenLimpia && !fechaIsoRegex.test(fechaExamenLimpia)) {
      nuevosErrores.fecha_examen_ingreso = "La fecha de examen de ingreso debe tener formato YYYY-MM-DD.";
    }
    if (fechaAlturasLimpia && !fechaIsoRegex.test(fechaAlturasLimpia)) {
      nuevosErrores.fecha_curso_alturas = "La fecha de curso de alturas debe tener formato YYYY-MM-DD.";
    }

    return nuevosErrores;
  };

  const onFieldChange = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrores((prev) => {
      if (!prev[field]) return prev;
      return { ...prev, [field]: "" };
    });
  };

  const cargarOpcionesModal = async () => {
    try {
      const [{ data: subcargosData }, { data: obrasData }] = await Promise.all([
        api.get("/subcargos"),
        api.get("/obras"),
      ]);
      setSubcargos(subcargosData.subcargos || subcargosData.data || subcargosData || []);
      setObras(obrasData.obras || obrasData.data || obrasData || []);
    } catch {
      setSubcargos([]);
      setObras([]);
    }
  };

  const cargar = async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/trabajadores", { params: { limit: 5000 } });
      setTrabajadores(Array.isArray(data) ? data : data.trabajadores ?? data.data?.trabajadores ?? data.data ?? []);
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.response?.data?.mensaje ||
          err.message ||
          "No se pudo cargar el personal"
      );
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { cargar(); }, []);

  const abrirCrear = async () => {
    setEditing(null);
    setErrores({});
    setCreandoCargo(false);
    setNuevoCargoNombre("");
    setCargoError("");
    await cargarOpcionesModal();
    setForm({
      nombre: "", apellido: "", cedula: "", telefono: "", email: "",
      contacto_emergencia_nombre: "", contacto_emergencia_celular: "",
      subcargo_id: "", rol_sistema: "trabajador", password: "", estado: "activo", tipo_documento: "CC",
      fecha_nacimiento: "", fecha_ingreso: "", fecha_retiro: "",
      fecha_examen_ingreso: "", fecha_curso_alturas: "", sexo: "", obra_id: "",
    });
    setOpenModal(true);
  };
  const abrirEditar = async (t) => {
    setEditing(t);
    setErrores({});
    setCreandoCargo(false);
    setNuevoCargoNombre("");
    setCargoError("");
    await cargarOpcionesModal();
    setForm({
      nombre: t.nombre || "", apellido: t.apellido || "", cedula: t.cedula || "",
      telefono: t.telefono || "", email: t.email || "",
      contacto_emergencia_nombre: t.contacto_emergencia_nombre || "",
      contacto_emergencia_celular: t.contacto_emergencia_celular || "",
      subcargo_id: t.subcargo_id || "", rol_sistema: t.rol_sistema || "trabajador", password: "",
      estado: t.estado || "activo",
      tipo_documento: t.tipo_documento || "CC",
      fecha_nacimiento: t.fecha_nacimiento ? String(t.fecha_nacimiento).slice(0, 10) : "",
      fecha_ingreso: t.fecha_ingreso ? String(t.fecha_ingreso).slice(0, 10) : "",
      fecha_retiro: t.fecha_retiro ? String(t.fecha_retiro).slice(0, 10) : "",
      fecha_examen_ingreso: t.fecha_examen_ingreso ? String(t.fecha_examen_ingreso).slice(0, 10) : "",
      fecha_curso_alturas: t.fecha_curso_alturas ? String(t.fecha_curso_alturas).slice(0, 10) : "",
      sexo: t.sexo || "",
      obra_id: t.obra_id || "",
    });
    setOpenModal(true);
  };

  const onGuardar = async (e) => {
    e.preventDefault();
    const nuevosErrores = validarFormulario();
    setErrores(nuevosErrores);
    if (Object.keys(nuevosErrores).length > 0) return;

    setSaving(true);
    const normalizedPayload = {
      ...form,
      nombre: normalizarTitleCase(form.nombre),
      apellido: normalizarTitleCase(form.apellido),
      contacto_emergencia_nombre: form.contacto_emergencia_nombre
        ? normalizarTitleCase(form.contacto_emergencia_nombre)
        : "",
      email: form.email ? normalizarEmail(form.email) : "",
    };
    try {
      if (editing) {
        const updatePayload = {
          ...normalizedPayload,
          estado: (form.estado || "activo").toLowerCase(),
        };
        const { data: resp } = await api.put(`/trabajadores/${editing.id}`, updatePayload);
        const resData = resp?.data ?? resp;
        setOpenModal(false);
        await cargar();
        if (resData?.password_temporal) {
          setCredencialesModal({ ...resData, es_reenvio: false });
        }
      } else {
        const { data: resp } = await api.post("/trabajadores", normalizedPayload);
        const resData = resp?.data ?? resp;
        const nuevoId = resData?.id || resp.id;
        setOpenModal(false);
        if (BIOMETRIA_HABILITADA) {
          setTrabajadorNuevoId(nuevoId);
          setMostrarBiometrico(true);
        }
        await cargar();
        if (resData?.password_temporal) {
          setCredencialesModal({ ...resData, es_reenvio: false });
        }
        setSaving(false);
        return;
      }
    } catch (err) {
      alert(err.response?.data?.message || err.response?.data?.mensaje || "Error al guardar trabajador");
    } finally {
      setSaving(false);
    }
  };

  const hoyIso = useMemo(() => fechaHoyIso(), []);

  const filtrados = useMemo(
    () =>
      trabajadores
        .map((t) => ({
          ...t,
          estado_visual: obtenerEstadoLaboral(t, hoyIso),
        }))
        .filter((t) => {
          const txt = q.toLowerCase();
          const okQ =
            !txt ||
            `${t.nombre} ${t.apellido}`.toLowerCase().includes(txt) ||
            (t.cedula || "").toLowerCase().includes(txt);
          const okEstado = !estado || t.estado_visual === estado;
          return okQ && okEstado;
        }),
    [trabajadores, q, estado, hoyIso]
  );

  const { sorted, sortCol, sortDir, toggle } = useSortable(filtrados);

  useEffect(() => {
    setPage(1);
  }, [q, estado, pageSize]);

  const { items: filas, totalPages, page: safePage } = useMemo(
    () => paginate(sorted, page, pageSize),
    [sorted, page, pageSize]
  );

  const totalFiltrados = sorted.length;
  const inicioRango = totalFiltrados === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const finRango = Math.min(safePage * pageSize, totalFiltrados);

  const descargarPlantillaExcel = async () => {
    setDescargandoPlantilla(true);
    setExportError("");
    let url = null;
    try {
      const response = await descargarPlantilla();
      url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", "plantilla_trabajadores.xlsx");
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      const msg = await extraerMensajeErrorBlob(
        err,
        "No se pudo descargar la plantilla Excel"
      );
      setExportError(msg);
    } finally {
      if (url) window.URL.revokeObjectURL(url);
      setDescargandoPlantilla(false);
    }
  };

  const exportarBaseDatosExcel = async () => {
    setExportandoExcel(true);
    setExportError("");
    let url = null;
    try {
      const response = await exportarExcel();
      const fallbackNombre = `base-datos-personal-${fechaHoyIso()}.xlsx`;
      const nombreArchivo = extraerNombreArchivo(response.headers, fallbackNombre);
      const blob = new Blob([response.data], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", nombreArchivo);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      const msg = await extraerMensajeErrorBlob(
        err,
        "No se pudo exportar la base de datos de personal"
      );
      setExportError(msg);
    } finally {
      if (url) window.URL.revokeObjectURL(url);
      setExportandoExcel(false);
    }
  };

  const onCrearCargo = async () => {
    const nombreLimpio = normalizarTitleCase(nuevoCargoNombre);
    if (nombreLimpio.length < 2 || nombreLimpio.length > 80) {
      setCargoError("El nombre del cargo debe tener entre 2 y 80 caracteres.");
      return;
    }
    setGuardandoCargo(true);
    setCargoError("");
    try {
      const { data } = await api.post("/subcargos", { nombre: nombreLimpio });
      if (data?.ok === false) {
        setCargoError(data.message || "No se pudo crear el cargo.");
        return;
      }
      const creado = data?.data ?? data;
      const { data: subcargosData } = await api.get("/subcargos");
      const lista = subcargosData.subcargos || subcargosData.data || subcargosData || [];
      setSubcargos(Array.isArray(lista) ? lista : []);
      if (creado?.id) {
        onFieldChange("subcargo_id", String(creado.id));
      }
      setNuevoCargoNombre("");
      setCreandoCargo(false);
    } catch (err) {
      setCargoError(
        err.response?.data?.message ||
          err.response?.data?.mensaje ||
          "No se pudo crear el cargo."
      );
    } finally {
      setGuardandoCargo(false);
    }
  };

  const abrirImportarExcel = () => {
    setArchivoExcel(null);
    setImportError("");
    setImportResultado(null);
    setOpenImportModal(true);
  };

  const confirmarEliminarTrabajador = async () => {
    if (!trabajadorAEliminar) return;
    setEliminando(true);
    setFlash(null);
    try {
      const { data } = await eliminarTrabajador(trabajadorAEliminar.id);
      if (data?.ok === false) {
        setFlash({
          type: "error",
          message: data.message || data.mensaje || "No se pudo eliminar el trabajador",
        });
        return;
      }
      const nombreCompleto = `${trabajadorAEliminar.nombre || ""} ${trabajadorAEliminar.apellido || ""}`.trim();
      const eraUltimoEnPagina = filas.length === 1 && safePage > 1;
      setTrabajadorAEliminar(null);
      if (eraUltimoEnPagina) {
        setPage(safePage - 1);
      }
      await cargar();
      setFlash({
        type: "ok",
        message: data?.data?.mensaje || `Trabajador "${nombreCompleto}" eliminado correctamente`,
      });
    } catch (err) {
      setFlash({
        type: "error",
        message:
          err.response?.data?.message ||
          err.response?.data?.mensaje ||
          err.message ||
          "No se pudo eliminar el trabajador",
      });
    } finally {
      setEliminando(false);
    }
  };

  const onImportarExcel = async (e) => {
    e.preventDefault();
    if (!archivoExcel) {
      setImportError("Selecciona un archivo .xlsx antes de importar.");
      return;
    }
    setImportando(true);
    setImportError("");
    setImportResultado(null);
    try {
      const formData = new FormData();
      formData.append("archivo", archivoExcel);
      const { data } = await api.post("/trabajadores/importar", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      if (data?.ok === false) {
        setImportError(data.message || "Error al importar el archivo.");
        return;
      }
      const res = data?.data ?? data;
      setImportResultado(res);
      if (res?.importados > 0) {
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

  return (
    <>
      <TopBar
        title="Gestión Personal"
        subtitle="Administra los trabajadores de tu empresa"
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
            <button onClick={abrirCrear} className="btn btn-primary">
              <Plus className="w-4 h-4" /> Registrar Trabajador
            </button>
          </div>
        }
      />
      <div className="p-6 space-y-4">
        {flash && (
          <FlashBanner
            type={flash.type === "error" ? "error" : "ok"}
            message={flash.message}
            onClose={() => setFlash(null)}
          />
        )}
        <div className="card card-body flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} className="input pl-9" placeholder="Buscar por nombre o cédula…" />
          </div>
          <select className="select sm:w-40" value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="">Todos los estados</option>
            <option value="activo">Activo</option>
            <option value="inactivo">Inactivo</option>
            <option value="retirado">Retirado</option>
          </select>
          <select
            className="select sm:w-40"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
          >
            <option value={10}>10 por página</option>
            <option value={20}>20 por página</option>
            <option value={50}>50 por página</option>
            <option value={100}>100 por página</option>
          </select>
        </div>

        {exportError && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{exportError}</span>
            </div>
            <button
              type="button"
              onClick={() => setExportError("")}
              className="text-xs font-medium text-red-700 hover:underline"
            >
              Cerrar
            </button>
          </div>
        )}

        {!loading && !error && (
          <div className="text-xs text-slate-600 px-1">
            Mostrando <strong>{inicioRango}–{finRango}</strong> de <strong>{totalFiltrados}</strong> trabajadores
            {trabajadores.length !== totalFiltrados ? ` (${trabajadores.length} en total)` : ""}
          </div>
        )}

        {loading ? (
          <div className="card card-body flex items-center justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
        ) : error ? (
          <div className="card card-body flex items-center gap-2 text-red-600"><AlertCircle className="w-5 h-5" /> {error}</div>
        ) : filtrados.length === 0 ? (
          <div className="card">
            <EmptyState title="Sin trabajadores" message="Aún no has registrado personal." action={
              <button onClick={abrirCrear} className="btn btn-primary"><Plus className="w-4 h-4" /> Registrar trabajador</button>
            }/>
          </div>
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
                    <SortTh col="cedula" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      Documento
                    </SortTh>
                    <SortTh col="subcargo_nombre" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      Cargo
                    </SortTh>
                    <SortTh col="rol_sistema" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      Rol
                    </SortTh>
                    <SortTh col="obra_nombre" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      Obra
                    </SortTh>
                    <SortTh col="estado_visual" sortCol={sortCol} sortDir={sortDir} onSort={toggle}>
                      Estado
                    </SortTh>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {filas.map((t) => {
                    const estBadge = badgeEstadoLaboral(t.estado_visual);
                    return (
                    <tr key={t.id}>
                      <td className="text-slate-500">{t.id}</td>
                      <td className="font-medium text-slate-800">{t.nombre} {t.apellido}</td>
                      <td className="font-mono text-xs">{t.cedula}</td>
                      <td className="text-slate-600">{t.subcargo || t.subcargo_nombre || t.cargo || "—"}</td>
                      <td>
                        <span className={badgeRolSistema(t.rol_sistema)}>
                          {etiquetaRolSistema(t.rol_sistema)}
                        </span>
                      </td>
                      <td className="text-slate-600">{t.obra_nombre || "—"}</td>
                      <td>
                        <span className={estBadge.className}>
                          {estBadge.label}
                        </span>
                      </td>
                      <td>
                        <div className="flex items-center gap-1">
                          <button onClick={() => setViewing(t)} className="p-1.5 rounded-lg hover:bg-slate-100" title="Ver ficha" aria-label="Ver ficha">
                            <Eye className="w-4 h-4 text-slate-600" />
                          </button>
                          <button onClick={() => abrirEditar(t)} className="p-1.5 rounded-lg hover:bg-slate-100" title="Editar" aria-label="Editar trabajador">
                            <Pencil className="w-4 h-4 text-slate-600" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setTrabajadorAEliminar(t)}
                            className="p-1.5 rounded-lg hover:bg-red-50 text-red-600"
                            title="Eliminar trabajador"
                            aria-label={`Eliminar trabajador ${t.nombre} ${t.apellido}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationBar page={safePage} totalPages={totalPages} onChange={setPage} />
          </>
        )}
      </div>

      <Modal
        open={openModal}
        onClose={() => {
          setErrores({});
          setOpenModal(false);
        }}
        title={editing ? "Editar trabajador" : "Registrar trabajador"}
        size="lg"
        footer={
          <>
            <button onClick={() => {
              setErrores({});
              setOpenModal(false);
            }} className="btn btn-outline">Cancelar</button>
            <button onClick={onGuardar} disabled={saving} className="btn btn-primary">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />} {editing ? "Guardar cambios" : "Registrar"}
            </button>
          </>
        }
      >
        <form onSubmit={onGuardar} className="grid grid-cols-1 sm:grid-cols-6 gap-4">
          <div className="sm:col-span-3">
            <label className="label">Nombres</label>
            <input
              className="input"
              required
              value={form.nombre}
              onChange={(e) => onFieldChange("nombre", e.target.value)}
              onBlur={(e) => onFieldChange("nombre", normalizarTitleCase(e.target.value))}
            />
            {errores.nombre && <p className="text-xs text-red-600 mt-1">{errores.nombre}</p>}
          </div>
          <div className="sm:col-span-3">
            <label className="label">Apellidos</label>
            <input
              className="input"
              required
              value={form.apellido}
              onChange={(e) => onFieldChange("apellido", e.target.value)}
              onBlur={(e) => onFieldChange("apellido", normalizarTitleCase(e.target.value))}
            />
            {errores.apellido && <p className="text-xs text-red-600 mt-1">{errores.apellido}</p>}
          </div>
          <div className="sm:col-span-3">
            <label className="label">Tipo documento</label>
            <select className="select" value={form.tipo_documento} onChange={(e) => onFieldChange("tipo_documento", e.target.value)}>
              <option value="CC">CC</option>
              <option value="CE">CE</option>
              <option value="Pasaporte">Pasaporte</option>
              <option value="TI">TI</option>
              <option value="PEP">PEP</option>
            </select>
            {errores.tipo_documento && <p className="text-xs text-red-600 mt-1">{errores.tipo_documento}</p>}
          </div>
          <div className="sm:col-span-3">
            <label className="label">N° documento</label>
            <input className="input" required value={form.cedula} onChange={(e) => onFieldChange("cedula", e.target.value)} />
            {errores.cedula && <p className="text-xs text-red-600 mt-1">{errores.cedula}</p>}
          </div>
          <div className="sm:col-span-3">
            <label className="label">Fecha de ingreso <span className="text-red-500">*</span></label>
            <input
              type="date"
              className="input"
              required
              value={form.fecha_ingreso}
              onChange={(e) => onFieldChange("fecha_ingreso", e.target.value)}
            />
            {errores.fecha_ingreso && <p className="text-xs text-red-600 mt-1">{errores.fecha_ingreso}</p>}
          </div>
          <div className="sm:col-span-3">
            <label className="label">Fecha de retiro (opcional)</label>
            <input
              type="date"
              className="input"
              min={form.fecha_ingreso || undefined}
              value={form.fecha_retiro}
              onChange={(e) => onFieldChange("fecha_retiro", e.target.value)}
            />
            {errores.fecha_retiro && <p className="text-xs text-red-600 mt-1">{errores.fecha_retiro}</p>}
          </div>
          <div className="sm:col-span-3">
            <label className="label">Fecha examen de ingreso (opcional)</label>
            <input
              type="date"
              className="input"
              value={form.fecha_examen_ingreso}
              onChange={(e) => onFieldChange("fecha_examen_ingreso", e.target.value)}
            />
            {errores.fecha_examen_ingreso && (
              <p className="text-xs text-red-600 mt-1">{errores.fecha_examen_ingreso}</p>
            )}
          </div>
          <div className="sm:col-span-3">
            <label className="label">Fecha curso de alturas (opcional)</label>
            <input
              type="date"
              className="input"
              value={form.fecha_curso_alturas}
              onChange={(e) => onFieldChange("fecha_curso_alturas", e.target.value)}
            />
            {errores.fecha_curso_alturas && (
              <p className="text-xs text-red-600 mt-1">{errores.fecha_curso_alturas}</p>
            )}
          </div>
          <div className="sm:col-span-2">
            <label className="label">Teléfono</label>
            <input className="input" value={form.telefono} onChange={(e) => onFieldChange("telefono", e.target.value)} />
            {errores.telefono && <p className="text-xs text-red-600 mt-1">{errores.telefono}</p>}
          </div>
          <div className="sm:col-span-2">
            <label className="label">Fecha de nacimiento</label>
            <input
              type="date"
              className="input"
              max={maxFechaNacimiento}
              value={form.fecha_nacimiento}
              onChange={(e) => onFieldChange("fecha_nacimiento", e.target.value)}
            />
            {errores.fecha_nacimiento && <p className="text-xs text-red-600 mt-1">{errores.fecha_nacimiento}</p>}
          </div>
          <div className="sm:col-span-2">
            <label className="label">Sexo</label>
            <select className="select" value={form.sexo} onChange={(e) => onFieldChange("sexo", e.target.value)}>
              <option value="">Seleccionar</option>
              <option value="M">Masculino</option>
              <option value="F">Femenino</option>
              <option value="Otro">Otro</option>
            </select>
            {errores.sexo && <p className="text-xs text-red-600 mt-1">{errores.sexo}</p>}
          </div>
          <div className="sm:col-span-6">
            <label className="label">Correo</label>
            <input
              type="email"
              className="input"
              value={form.email}
              onChange={(e) => onFieldChange("email", e.target.value)}
              onBlur={(e) => onFieldChange("email", normalizarEmail(e.target.value))}
            />
            {errores.email && <p className="text-xs text-red-600 mt-1">{errores.email}</p>}
          </div>
          <div className="sm:col-span-6 pt-2 border-t border-slate-100">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Contacto de emergencia</p>
          </div>
          <div className="sm:col-span-3">
            <label className="label">Nombre contacto de emergencia</label>
            <input
              className="input"
              placeholder="Ej. María Pérez"
              value={form.contacto_emergencia_nombre}
              onChange={(e) => onFieldChange("contacto_emergencia_nombre", e.target.value)}
              onBlur={(e) =>
                onFieldChange("contacto_emergencia_nombre", normalizarTitleCase(e.target.value))
              }
            />
            {errores.contacto_emergencia_nombre && (
              <p className="text-xs text-red-600 mt-1">{errores.contacto_emergencia_nombre}</p>
            )}
          </div>
          <div className="sm:col-span-3">
            <label className="label">Celular contacto de emergencia</label>
            <input
              className="input"
              placeholder="Ej. 3001234567"
              value={form.contacto_emergencia_celular}
              onChange={(e) => onFieldChange("contacto_emergencia_celular", e.target.value)}
            />
            {errores.contacto_emergencia_celular && (
              <p className="text-xs text-red-600 mt-1">{errores.contacto_emergencia_celular}</p>
            )}
          </div>
          <div className="sm:col-span-6">
            <label className="label">Asignación, cargo y rol</label>
          </div>
          <div className="sm:col-span-3">
            <label className="label">Rol en el sistema</label>
            <select
              className="select"
              value={form.rol_sistema}
              onChange={(e) => onFieldChange("rol_sistema", e.target.value)}
            >
              {ROLES_SISTEMA.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3">
            <div className="flex items-center justify-between mb-1">
              <label className="label mb-0">Cargo</label>
              <button
                type="button"
                className="text-xs font-medium text-primary hover:underline"
                onClick={() => {
                  setCreandoCargo((v) => !v);
                  setCargoError("");
                }}
              >
                {creandoCargo ? "Cancelar" : "+ Nuevo cargo"}
              </button>
            </div>
            <select className="select" value={form.subcargo_id} onChange={(e) => onFieldChange("subcargo_id", e.target.value)}>
              <option value="">Seleccionar cargo (opcional)</option>
              {subcargos.map((s) => (
                <option key={s.id} value={s.id}>{s.nombre}</option>
              ))}
            </select>
            {creandoCargo && (
              <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2">
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    className="input text-xs flex-1"
                    placeholder="Nombre del cargo (ej. Maestro de obra)"
                    value={nuevoCargoNombre}
                    onChange={(e) => {
                      setNuevoCargoNombre(e.target.value);
                      setCargoError("");
                    }}
                    onBlur={(e) => setNuevoCargoNombre(normalizarTitleCase(e.target.value))}
                  />
                  <button
                    type="button"
                    className="btn btn-primary text-xs px-3"
                    disabled={guardandoCargo}
                    onClick={onCrearCargo}
                  >
                    {guardandoCargo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Guardar"}
                  </button>
                </div>
                {cargoError && <p className="text-xs text-red-600">{cargoError}</p>}
              </div>
            )}
          </div>
          <div className="sm:col-span-3">
            <label className="label">Obra</label>
            <select className="select" value={form.obra_id} onChange={(e) => onFieldChange("obra_id", e.target.value)}>
              <option value="">Seleccionar obra</option>
              {obras.map((o) => (
                <option key={o.id} value={o.id}>{o.nombre}</option>
              ))}
            </select>
          </div>
          {form.rol_sistema !== "trabajador" && (
            <div className="sm:col-span-3">
              <label className="label">Contraseña de acceso</label>
              <input
                type="password"
                className="input"
                placeholder={
                  editing?.usuario_id
                    ? "Dejar vacío para mantener la actual"
                    : "Opcional (si se omite, se envía por correo)"
                }
                value={form.password}
                onChange={(e) => onFieldChange("password", e.target.value)}
              />
              {errores.password && <p className="text-xs text-red-600 mt-1">{errores.password}</p>}
            </div>
          )}
          {editing && (
            <div className="sm:col-span-3">
              <label className="label">Estado</label>
              <select className="select" value={form.estado} onChange={(e) => onFieldChange("estado", e.target.value)}>
                <option value="activo">Activo</option><option value="inactivo">Inactivo</option>
              </select>
            </div>
          )}
        </form>
      </Modal>

      <Modal
        open={!!viewing}
        onClose={() => setViewing(null)}
        title={viewing ? `${viewing.nombre} ${viewing.apellido}` : "Ficha del trabajador"}
        size="md"
        footer={
          <button onClick={() => setViewing(null)} className="btn btn-outline">Cerrar</button>
        }
      >
        {viewing && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div><span className="text-slate-500 block text-xs">Documento</span><span className="font-mono">{viewing.tipo_documento || "CC"} {viewing.cedula}</span></div>
              <div>
                <span className="text-slate-500 block text-xs">Estado</span>
                {(() => {
                  const est = badgeEstadoLaboral(obtenerEstadoLaboral(viewing, hoyIso));
                  return <span className={est.className}>{est.label}</span>;
                })()}
              </div>
              <div><span className="text-slate-500 block text-xs">Teléfono</span><span>{viewing.telefono || "—"}</span></div>
              <div><span className="text-slate-500 block text-xs">Correo</span><span>{viewing.email || "—"}</span></div>
              <div><span className="text-slate-500 block text-xs">Cargo</span><span>{viewing.subcargo || viewing.subcargo_nombre || "—"}</span></div>
              <div><span className="text-slate-500 block text-xs">Rol en el sistema</span><span className="font-medium">{etiquetaRolSistema(viewing.rol_sistema)}</span></div>
              <div><span className="text-slate-500 block text-xs">Obra</span><span>{viewing.obra_nombre || "—"}</span></div>
              <div><span className="text-slate-500 block text-xs">Fecha de nacimiento</span><span>{viewing.fecha_nacimiento ? String(viewing.fecha_nacimiento).slice(0, 10) : "—"}</span></div>
              <div><span className="text-slate-500 block text-xs">Sexo</span><span>{viewing.sexo || "—"}</span></div>
              <div><span className="text-slate-500 block text-xs">Fecha de ingreso</span><span>{viewing.fecha_ingreso ? String(viewing.fecha_ingreso).slice(0, 10) : "—"}</span></div>
              <div><span className="text-slate-500 block text-xs">Fecha de retiro</span><span>{viewing.fecha_retiro ? String(viewing.fecha_retiro).slice(0, 10) : "—"}</span></div>
              <div><span className="text-slate-500 block text-xs">Fecha examen de ingreso</span><span>{viewing.fecha_examen_ingreso ? String(viewing.fecha_examen_ingreso).slice(0, 10) : "No registrada"}</span></div>
              <div><span className="text-slate-500 block text-xs">Fecha curso de alturas</span><span>{viewing.fecha_curso_alturas ? String(viewing.fecha_curso_alturas).slice(0, 10) : "No registrada"}</span></div>
            </div>
            <div className="pt-3 border-t border-slate-100">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Contacto de emergencia</p>
              <div className="grid grid-cols-2 gap-3">
                <div><span className="text-slate-500 block text-xs">Nombre</span><span className="font-medium text-slate-800">{viewing.contacto_emergencia_nombre || "—"}</span></div>
                <div><span className="text-slate-500 block text-xs">Celular</span><span className="font-mono text-slate-800">{viewing.contacto_emergencia_celular || "—"}</span></div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={openImportModal}
        onClose={() => setOpenImportModal(false)}
        title="Importar trabajadores desde Excel (.xlsx)"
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
              Usa únicamente la plantilla oficial (<strong>Descargar Plantilla</strong>). Debe conservar sus 17 columnas oficiales (también compatible con la plantilla anterior de 15 columnas); si faltan o sobran columnas, el archivo será rechazado.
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
                  <div className="text-xl font-bold text-emerald-700">{importResultado.importados ?? 0}</div>
                </div>
                <div className="rounded-lg border border-amber-200 p-3 bg-amber-50">
                  <div className="text-xs text-amber-700">Fallidos / Duplicados</div>
                  <div className="text-xl font-bold text-amber-700">{importResultado.fallidos ?? 0}</div>
                </div>
              </div>

              {Array.isArray(importResultado.errores) && importResultado.errores.length > 0 && (
                <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg">
                  <table className="table text-xs">
                    <thead>
                      <tr>
                        <th>Fila</th>
                        <th>Cédula</th>
                        <th>Motivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importResultado.errores.map((er, idx) => (
                        <tr key={`${er.fila}-${idx}`}>
                          <td className="font-mono">{er.fila}</td>
                          <td className="font-mono">{er.cedula || "—"}</td>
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
        open={Boolean(trabajadorAEliminar)}
        onClose={() => setTrabajadorAEliminar(null)}
        onConfirm={confirmarEliminarTrabajador}
        loading={eliminando}
        title="Eliminar trabajador"
        itemTitle={
          trabajadorAEliminar
            ? `${trabajadorAEliminar.nombre} ${trabajadorAEliminar.apellido} — ${trabajadorAEliminar.tipo_documento || "CC"} ${trabajadorAEliminar.cedula}`
            : ""
        }
        description="Esta acción no se puede deshacer. Se eliminará el trabajador junto con sus registros asociados (asignaciones, asistencias, documentos, novedades y traspasos)."
        highlightWarning={
          trabajadorAEliminar?.usuario_id ? (
            <>
              Este trabajador tiene acceso al sistema con rol{" "}
              <strong>{etiquetaRolSistema(trabajadorAEliminar.rol_sistema)}</strong>. Al eliminarlo también se revocará su cuenta de usuario vinculada.
            </>
          ) : null
        }
        secondaryNote="Las obras y los demás trabajadores de la empresa no se verán afectados."
        confirmLabel="Eliminar trabajador"
        loadingLabel="Eliminando..."
      />

      <CredencialesModal
        open={Boolean(credencialesModal)}
        onClose={() => setCredencialesModal(null)}
        datos={credencialesModal}
      />

      {BIOMETRIA_HABILITADA && mostrarBiometrico && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-lg space-y-4">
            <h2 className="text-lg font-semibold text-slate-800">Registrar rostro del trabajador</h2>
            <p className="text-sm text-slate-500">Capture el rostro del trabajador para habilitar el control de asistencia biométrico.</p>
            <CamaraFacial
              modo="registrar"
              onDescriptor={async (descriptor) => {
                try {
                  await api.patch(`/trabajadores/${trabajadorNuevoId}/descriptor`, { descriptor });
                  alert("Rostro registrado exitosamente ✅");
                } catch {
                  alert("Error al guardar el descriptor facial");
                } finally {
                  setMostrarBiometrico(false);
                  setTrabajadorNuevoId(null);
                }
              }}
              onCerrar={() => {
                setMostrarBiometrico(false);
                setTrabajadorNuevoId(null);
              }}
            />
            <button
              onClick={() => {
                setMostrarBiometrico(false);
                setTrabajadorNuevoId(null);
              }}
              className="btn btn-outline w-full"
            >
              Omitir por ahora
            </button>
          </div>
        </div>
      )}
    </>
  );
}
