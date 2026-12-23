import { useEffect, useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import TopBar from "../../components/TopBar";
import FlashBanner from "../../components/FlashBanner";
import * as configService from "../../services/configService";
import { normalizarTitleCase, normalizarEmail } from "../../utils/texto";

const TOGGLES = [
  ["ausencias", "Notificar ausencias", "Alerta al admin si un trabajador no asiste"],
  ["dispositivos", "Notificar nuevos dispositivos", "Alerta cuando se conecta un dispositivo nuevo"],
  ["reportes", "Reportes automáticos", "Generar reporte semanal al correo"],
  ["novedades", "Novedades pendientes", "Recordar novedades sin revisar"],
  ["biometria", "Autenticación biométrica", "Habilitar registro por biometría"],
];

function formatearEquivalenciaMeses(valor) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 1) return "Ingresa un entero entre 1 y 120";
  const anios = Math.floor(n / 12);
  const resto = n % 12;
  if (anios === 0) return `${n} ${n === 1 ? "mes" : "meses"}`;
  const txtAnios = `${anios} ${anios === 1 ? "año" : "años"}`;
  if (resto === 0) return `${n} meses (${txtAnios})`;
  return `${n} meses (${txtAnios} y ${resto} ${resto === 1 ? "mes" : "meses"})`;
}

export default function Configuracion() {
  const [flash, setFlash] = useState(null);
  const [form, setForm] = useState({
    empresa: { nombre: "", nit: "", correo: "", telefono: "", direccion: "", representante_legal: "" },
    horario: { inicio: "", cierre: "" },
    notificaciones: {
      ausencias: true,
      dispositivos: true,
      reportes: false,
      novedades: true,
      biometria: true,
    },
  });
  const [vigencias, setVigencias] = useState({
    vigencia_examen_ingreso_meses: 12,
    vigencia_curso_alturas_meses: 12,
    dias_aviso_vencimiento_sst: 30,
  });

  const [loading, setLoading] = useState(true);
  const [savingVigencias, setSavingVigencias] = useState(false);

  useEffect(() => {
    (async () => {
      setLoading(true);
      const [cfgRes, vigRes] = await Promise.all([
        configService.getConfig(),
        configService.obtenerVigenciasSST(),
      ]);
      if (cfgRes.ok && cfgRes.data) {
        setForm({
          ...cfgRes.data,
          empresa: {
            nombre: "",
            nit: "",
            correo: "",
            telefono: "",
            direccion: "",
            representante_legal: "",
            ...(cfgRes.data.empresa || {}),
          },
        });
      }
      if (vigRes.ok && vigRes.data) {
        setVigencias({
          vigencia_examen_ingreso_meses: vigRes.data.vigencia_examen_ingreso_meses ?? 12,
          vigencia_curso_alturas_meses: vigRes.data.vigencia_curso_alturas_meses ?? 12,
          dias_aviso_vencimiento_sst: vigRes.data.dias_aviso_vencimiento_sst ?? 30,
        });
      }
      setLoading(false);
    })();
  }, []);

  const toggleNotificacion = async (key) => {
    const nextVal = !form.notificaciones[key];
    setForm((f) => ({
      ...f,
      notificaciones: { ...f.notificaciones, [key]: nextVal },
    }));
    const r = await configService.updateNotificaciones({ [key]: nextVal });
    if (r.ok) {
      setFlash({ type: "ok", message: "Preferencia de notificación actualizada" });
    } else {
      setForm((f) => ({
        ...f,
        notificaciones: { ...f.notificaciones, [key]: !nextVal },
      }));
      setFlash({ type: "error", message: r.message || "Error al actualizar notificación" });
    }
  };

  const guardar = async () => {
    const payload = {
      ...form,
      empresa: {
        ...form.empresa,
        nombre: normalizarTitleCase(form.empresa.nombre),
        correo: normalizarEmail(form.empresa.correo),
        direccion: normalizarTitleCase(form.empresa.direccion || ""),
        representante_legal: normalizarTitleCase(form.empresa.representante_legal || ""),
      },
    };
    const r = await configService.saveConfig(payload);
    if (r.ok) {
      setForm({
        ...r.data,
        empresa: {
          nombre: "",
          nit: "",
          correo: "",
          telefono: "",
          direccion: "",
          representante_legal: "",
          ...(r.data?.empresa || {}),
        },
      });
      setFlash({ type: "ok", message: "Cambios guardados" });
    } else {
      setFlash({ type: "error", message: r.message || "Error al guardar cambios" });
    }
  };

  const guardarVigencias = async (e) => {
    e.preventDefault();
    const examen = Number(vigencias.vigencia_examen_ingreso_meses);
    const alturas = Number(vigencias.vigencia_curso_alturas_meses);
    const diasAviso = Number(vigencias.dias_aviso_vencimiento_sst);

    if (!Number.isInteger(examen) || examen < 1 || examen > 120) {
      setFlash({ type: "error", message: "La duración del examen de ingreso debe ser un entero entre 1 y 120 meses." });
      return;
    }
    if (!Number.isInteger(alturas) || alturas < 1 || alturas > 120) {
      setFlash({ type: "error", message: "La duración del curso de alturas debe ser un entero entre 1 y 120 meses." });
      return;
    }
    if (!Number.isInteger(diasAviso) || diasAviso < 1 || diasAviso > 180) {
      setFlash({ type: "error", message: "Los días de anticipación deben ser un entero entre 1 y 180 días." });
      return;
    }

    setSavingVigencias(true);
    const r = await configService.actualizarVigenciasSST({
      vigencia_examen_ingreso_meses: examen,
      vigencia_curso_alturas_meses: alturas,
      dias_aviso_vencimiento_sst: diasAviso,
    });
    setSavingVigencias(false);

    if (r.ok && r.data) {
      setVigencias({
        vigencia_examen_ingreso_meses: r.data.vigencia_examen_ingreso_meses,
        vigencia_curso_alturas_meses: r.data.vigencia_curso_alturas_meses,
        dias_aviso_vencimiento_sst: r.data.dias_aviso_vencimiento_sst,
      });
      setFlash({
        type: "ok",
        message: "Vigencias SST guardadas y alertas de vencimiento actualizadas.",
      });
    } else {
      setFlash({ type: "error", message: r.message || "No se pudieron guardar las vigencias SST" });
    }
  };

  return (
    <>
      <TopBar title="Configuración del Sistema" />
      <div className="p-6 space-y-4">
        {flash && <FlashBanner type={flash.type} message={flash.message} onClose={() => setFlash(null)} />}
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <h3 className="font-semibold text-slate-800">Información de la empresa</h3>
              <div>
                <label className="label">Nombre de la empresa</label>
                <input
                  className="input w-full bg-slate-100"
                  value={form.empresa.nombre}
                  onChange={(e) => setForm((f) => ({ ...f, empresa: { ...f.empresa, nombre: e.target.value } }))}
                  onBlur={(e) => setForm((f) => ({ ...f, empresa: { ...f.empresa, nombre: normalizarTitleCase(e.target.value) } }))}
                />
              </div>
              <div>
                <label className="label">NIT</label>
                <input className="input w-full bg-slate-100" value={form.empresa.nit} onChange={(e) => setForm((f) => ({ ...f, empresa: { ...f.empresa, nit: e.target.value } }))} />
              </div>
              <div>
                <label className="label">Representante legal</label>
                <input
                  className="input w-full bg-slate-100"
                  value={form.empresa.representante_legal || ""}
                  onChange={(e) => setForm((f) => ({ ...f, empresa: { ...f.empresa, representante_legal: e.target.value } }))}
                  onBlur={(e) => setForm((f) => ({ ...f, empresa: { ...f.empresa, representante_legal: normalizarTitleCase(e.target.value) } }))}
                />
              </div>
              <div>
                <label className="label">Dirección</label>
                <input
                  className="input w-full bg-slate-100"
                  value={form.empresa.direccion || ""}
                  onChange={(e) => setForm((f) => ({ ...f, empresa: { ...f.empresa, direccion: e.target.value } }))}
                  onBlur={(e) => setForm((f) => ({ ...f, empresa: { ...f.empresa, direccion: normalizarTitleCase(e.target.value) } }))}
                />
              </div>
              <div>
                <label className="label">Correo</label>
                <input
                  className="input w-full bg-slate-100"
                  value={form.empresa.correo}
                  onChange={(e) => setForm((f) => ({ ...f, empresa: { ...f.empresa, correo: e.target.value } }))}
                  onBlur={(e) => setForm((f) => ({ ...f, empresa: { ...f.empresa, correo: normalizarEmail(e.target.value) } }))}
                />
              </div>
              <div>
                <label className="label">Teléfono</label>
                <input className="input w-full bg-slate-100" value={form.empresa.telefono} onChange={(e) => setForm((f) => ({ ...f, empresa: { ...f.empresa, telefono: e.target.value } }))} />
              </div>
              <button className="btn text-white self-end" style={{ background: "#f472b6" }} onClick={guardar}>Guardar Cambios</button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="font-semibold text-slate-800 mb-3">Horario jornada laboral</h3>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="label">Hora inicio</label>
                  <input type="time" className="input w-full bg-slate-100" value={form.horario.inicio} onChange={(e) => setForm((f) => ({ ...f, horario: { ...f.horario, inicio: e.target.value } }))} />
                </div>
                <div>
                  <label className="label">Hora cierre</label>
                  <input type="time" className="input w-full bg-slate-100" value={form.horario.cierre} onChange={(e) => setForm((f) => ({ ...f, horario: { ...f.horario, cierre: e.target.value } }))} />
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <h3 className="font-semibold text-slate-800">Notificaciones y alertas</h3>
              {TOGGLES.map(([key, label, sub]) => {
                const on = !!form.notificaciones[key];
                return (
                  <div key={key} className="flex items-center justify-between border border-slate-200 rounded-lg px-3 py-2">
                    <div>
                      <div className="font-semibold text-sm text-slate-800">{label}</div>
                      <div className="text-xs text-slate-500">{sub}</div>
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      className={`w-11 h-6 rounded-full ${on ? "bg-blue-600" : "bg-slate-300"} relative transition-colors ${loading ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
                      onClick={() => toggleNotificacion(key)}
                    >
                      <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${on ? "right-0.5" : "left-0.5"}`} />
                    </button>
                  </div>
                );
              })}
            </div>

            <form
              onSubmit={guardarVigencias}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
            >
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-primary shrink-0" />
                <h3 className="font-semibold text-slate-800">Vigencia de Exámenes y Cursos (SST)</h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Ajusta los plazos según la normativa vigente. Las notificaciones automáticas de{" "}
                <strong>próximo vencimiento</strong> y <strong>vencido</strong> llegarán tanto a{" "}
                <strong>Administradores</strong> como a <strong>Inspectores SST</strong> activos de la empresa.
              </p>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="vigencia_examen_ingreso_meses">
                    Duración examen de ingreso (meses)
                  </label>
                  <input
                    id="vigencia_examen_ingreso_meses"
                    type="number"
                    min={1}
                    max={120}
                    step={1}
                    required
                    disabled={loading || savingVigencias}
                    className="input w-full"
                    value={vigencias.vigencia_examen_ingreso_meses}
                    onChange={(e) =>
                      setVigencias((v) => ({
                        ...v,
                        vigencia_examen_ingreso_meses: e.target.value,
                      }))
                    }
                  />
                  <p className="text-xs text-slate-500 mt-1">
                    Equivalencia: {formatearEquivalenciaMeses(vigencias.vigencia_examen_ingreso_meses)}
                  </p>
                </div>

                <div>
                  <label className="label" htmlFor="vigencia_curso_alturas_meses">
                    Duración curso de alturas (meses)
                  </label>
                  <input
                    id="vigencia_curso_alturas_meses"
                    type="number"
                    min={1}
                    max={120}
                    step={1}
                    required
                    disabled={loading || savingVigencias}
                    className="input w-full"
                    value={vigencias.vigencia_curso_alturas_meses}
                    onChange={(e) =>
                      setVigencias((v) => ({
                        ...v,
                        vigencia_curso_alturas_meses: e.target.value,
                      }))
                    }
                  />
                  <p className="text-xs text-slate-500 mt-1">
                    Equivalencia: {formatearEquivalenciaMeses(vigencias.vigencia_curso_alturas_meses)}
                  </p>
                </div>
              </div>

              <div>
                <label className="label" htmlFor="dias_aviso_vencimiento_sst">
                  Anticipación de notificación (días antes de vencer)
                </label>
                <input
                  id="dias_aviso_vencimiento_sst"
                  type="number"
                  min={1}
                  max={180}
                  step={1}
                  required
                  disabled={loading || savingVigencias}
                  className="input w-full sm:max-w-xs"
                  value={vigencias.dias_aviso_vencimiento_sst}
                  onChange={(e) =>
                    setVigencias((v) => ({
                      ...v,
                      dias_aviso_vencimiento_sst: e.target.value,
                    }))
                  }
                />
                <p className="text-xs text-slate-500 mt-1">
                  Se emitirá aviso cuando falten {vigencias.dias_aviso_vencimiento_sst || "—"} días o menos para el vencimiento (rango: 1 a 180 días).
                </p>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={loading || savingVigencias}
                  className="btn btn-primary"
                >
                  {savingVigencias && <Loader2 className="w-4 h-4 animate-spin" />}
                  {savingVigencias ? "Guardando..." : "Guardar vigencias"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </>
  );
}
