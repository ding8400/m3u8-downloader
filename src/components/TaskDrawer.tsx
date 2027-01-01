import { useEffect } from "react";
import { X } from "lucide-react";
import type {
  AppEnv,
  AppSettings,
  HeaderEntry,
  HeaderProfile,
  TaskDraft,
  TaskSnapshot,
} from "../types";
import { TaskComposer } from "./TaskComposer";

interface Props {
  open: boolean;
  appEnv: AppEnv | null;
  settings: AppSettings;
  profiles: HeaderProfile[];
  initialDraft: TaskDraft | null;
  onClose: () => void;
  onSaveAsPreset: (headers: HeaderEntry[], keyHeaders: HeaderEntry[]) => void;
  onTaskCreated: (task: TaskSnapshot) => void;
  onNotify: (text: string, tone?: "info" | "success" | "error") => void;
}

export function TaskDrawer({
  open,
  appEnv,
  settings,
  profiles,
  initialDraft,
  onClose,
  onSaveAsPreset,
  onTaskCreated,
  onNotify,
}: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={initialDraft?.label || "新建下载任务"}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <h2 className="stage-title">{initialDraft?.label || "新建下载任务"}</h2>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            aria-label="关闭面板"
          >
            <X size={16} />
          </button>
        </div>

        <TaskComposer
          appEnv={appEnv}
          settings={settings}
          profiles={profiles}
          initialDraft={initialDraft}
          onSaveAsPreset={onSaveAsPreset}
          onTaskCreated={(task) => {
            onTaskCreated(task);
            onClose();
          }}
          onCancel={onClose}
          onNotify={onNotify}
        />
      </aside>
    </div>
  );
}
