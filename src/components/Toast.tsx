import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import type { ToastMessage } from "../types";

interface Props {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: Props) {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item toast-${t.tone}`}>
          <span className="toast-icon">
            {t.tone === "success" && <CheckCircle2 size={15} />}
            {t.tone === "error" && <AlertCircle size={15} />}
            {t.tone === "info" && <Info size={15} />}
          </span>
          <span className="toast-text">{t.text}</span>
          <button
            type="button"
            className="toast-close"
            onClick={() => onDismiss(t.id)}
            aria-label="关闭提示"
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
