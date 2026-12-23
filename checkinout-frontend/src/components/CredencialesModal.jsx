import { useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Copy, KeyRound } from "lucide-react";
import Modal from "./Modal";

const ETIQUETA_ROL = {
  administrador: "Administrador",
  inspector_sst: "Inspector SST",
  encargado: "Encargado",
};

export default function CredencialesModal({ open, onClose, datos }) {
  const [copiado, setCopiado] = useState(false);

  if (!datos) return null;

  const enviado = Boolean(datos.email_enviado);
  const esReenvio = Boolean(datos.es_reenvio);
  const nombreCompleto = `${datos.nombre || ""} ${datos.apellido || ""}`.trim();
  const rolLabel = ETIQUETA_ROL[datos.rol || datos.rol_sistema] || datos.rol || datos.rol_sistema || "";

  const copiarClave = async () => {
    if (!datos.password_temporal) return;
    try {
      await navigator.clipboard.writeText(datos.password_temporal);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = datos.password_temporal;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    }
  };

  return (
    <Modal
      open={Boolean(open)}
      onClose={onClose}
      title={esReenvio ? "Credenciales reenviadas" : "Credenciales de acceso generadas"}
      size="sm"
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Entendido
        </button>
      }
    >
      <div className="space-y-4 text-sm text-slate-700">
        {enviado ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 flex items-start gap-2.5 text-emerald-800">
            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
            <div className="min-w-0">
              <p className="font-semibold break-words">
                Correo con clave temporal enviado a{" "}
                <span className="inline-block break-words">{datos.email}</span>
              </p>
              <p className="text-xs mt-1 text-emerald-700">
                También puedes copiar la clave temporal abajo como respaldo por si tarda en llegar o cae en spam.
              </p>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex items-start gap-2.5 text-amber-900">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600" />
            <div className="min-w-0">
              <p className="font-semibold">
                {esReenvio
                  ? "Clave temporal actualizada, pero no se pudo enviar el correo"
                  : "Usuario creado, pero no se pudo enviar el correo"}
              </p>
              {datos.email_error && (
                <p className="text-xs mt-1 text-amber-800 break-words">
                  Motivo: {datos.email_error}
                </p>
              )}
              <p className="text-xs mt-1 text-amber-800">
                Copia la clave temporal y compártela manualmente con el usuario para que pueda ingresar de inmediato.
              </p>
            </div>
          </div>
        )}

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          {nombreCompleto && (
            <div className="flex justify-between items-baseline gap-3 text-xs">
              <span className="text-slate-500 shrink-0">Usuario</span>
              <span className="font-medium text-slate-800 text-right break-words">{nombreCompleto}</span>
            </div>
          )}
          {rolLabel && (
            <div className="flex justify-between items-baseline gap-3 text-xs">
              <span className="text-slate-500 shrink-0">Rol</span>
              <span className="font-medium text-slate-800 text-right">{rolLabel}</span>
            </div>
          )}
          <div className="space-y-0.5 text-xs">
            <span className="block text-slate-500 shrink-0">Correo de ingreso</span>
            <p className="font-mono text-xs sm:text-[13px] font-medium text-slate-800 break-words leading-snug">
              {datos.email}
            </p>
          </div>

          {datos.password_temporal && (
            <div className="pt-2 border-t border-slate-200 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <KeyRound className="w-3.5 h-3.5 text-primary" />
                <span>Clave temporal (solo visible esta vez)</span>
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-semibold tracking-wider text-slate-900 select-all">
                  {datos.password_temporal}
                </code>
                <button
                  type="button"
                  onClick={copiarClave}
                  className="btn btn-outline shrink-0 px-3"
                >
                  {copiado ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-600" /> Copiada
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" /> Copiar clave
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>

        <p className="text-xs text-slate-500">
          Por seguridad, esta clave temporal no se vuelve a mostrar en listados ni exportaciones. Recomienda al usuario cambiarla desde <strong>Perfil → Cambiar contraseña</strong>.
        </p>
      </div>
    </Modal>
  );
}
