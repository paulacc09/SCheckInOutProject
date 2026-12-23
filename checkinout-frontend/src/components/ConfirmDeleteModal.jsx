import { AlertTriangle, Loader2 } from "lucide-react";
import Modal from "./Modal";

export default function ConfirmDeleteModal({
  open,
  onClose,
  onConfirm,
  title = "Confirmar eliminación",
  itemTitle,
  description,
  highlightWarning,
  secondaryNote,
  confirmLabel = "Eliminar",
  loadingLabel = "Eliminando...",
  cancelLabel = "Cancelar",
  loading = false,
  size = "sm",
}) {
  const handleClose = () => {
    if (!loading && typeof onClose === "function") {
      onClose();
    }
  };

  return (
    <Modal
      open={Boolean(open)}
      onClose={handleClose}
      title={title}
      size={size}
      footer={
        <>
          <button
            type="button"
            className="btn btn-outline"
            disabled={loading}
            onClick={handleClose}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className="btn text-white bg-red-600 hover:bg-red-700"
            disabled={loading}
            onClick={onConfirm}
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading ? loadingLabel : confirmLabel}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-slate-700">
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 flex items-start gap-2.5 text-red-700">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
          <div className="min-w-0">
            {itemTitle && <p className="font-semibold text-red-800 break-words">{itemTitle}</p>}
            {description && <p className="text-xs mt-1 leading-relaxed">{description}</p>}
          </div>
        </div>

        {highlightWarning && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {highlightWarning}
          </div>
        )}

        {secondaryNote && <p className="text-xs text-slate-600 leading-relaxed">{secondaryNote}</p>}
      </div>
    </Modal>
  );
}
