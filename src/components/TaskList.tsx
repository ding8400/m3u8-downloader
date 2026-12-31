import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  FolderOpen,
  RotateCcw,
  Square,
  Trash2,
  Copy,
  Lock,
  AlertCircle,
  ChevronDown,
  DownloadCloud,
  Search,
} from "lucide-react";
import type { TaskSnapshot, TaskStatus } from "../types";
import { SegmentedControl } from "./SegmentedControl";

interface Props {
  tasks: TaskSnapshot[];
  onRemoveTask: (id: string) => void;
  onClearCompleted: () => void;
  onNotify: (text: string, tone?: "info" | "success" | "error") => void;
}

type Filter = "all" | "active" | "completed";

const isTauriEnv = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const STATUS_LABEL: Record<TaskStatus, string> = {
  pending: "排队中",
  parsing: "解析中",
  downloading: "下载中",
  merging: "合并中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

const STATUS_TONE: Record<TaskStatus, string> = {
  pending: "",
  parsing: "accent",
  downloading: "accent",
  merging: "accent",
  completed: "success",
  failed: "danger",
  cancelled: "warning",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatEta(secs: number | null): string {
  if (secs == null || !Number.isFinite(secs) || secs < 0) return "--";
  const total = Math.round(secs);
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}m ${s}s`;
}

export function TaskList({
  tasks,
  onRemoveTask,
  onClearCompleted,
  onNotify,
}: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [expandedHeaders, setExpandedHeaders] = useState<Record<string, boolean>>({});

  const normalizedQuery = query.trim().toLowerCase();

  const filtered = tasks.filter((t) => {
    if (filter === "active") {
      if (!["pending", "parsing", "downloading", "merging"].includes(t.status)) return false;
    } else if (filter === "completed") {
      if (t.status !== "completed") return false;
    }
    if (normalizedQuery) {
      return (
        t.filename.toLowerCase().includes(normalizedQuery) ||
        t.url.toLowerCase().includes(normalizedQuery)
      );
    }
    return true;
  });

  const activeTasks = tasks.filter((t) =>
    ["pending", "parsing", "downloading", "merging"].includes(t.status)
  );
  const activeCount = activeTasks.length;
  const completedCount = tasks.filter((t) => t.status === "completed").length;
  const totalSpeed = activeTasks.reduce((sum, t) => sum + (t.speed_bps || 0), 0);

  const handleCancel = async (id: string) => {
    if (!isTauriEnv()) return;
    try {
      await invoke("cancel_download", { id });
      onNotify("已发送取消指令", "info");
    } catch {
      // task state updates via event
    }
  };

  const handleRetry = async (id: string) => {
    if (!isTauriEnv()) return;
    try {
      await invoke("retry_download", { id });
      onNotify("正在断点续传重试", "info");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleReveal = async (path: string) => {
    if (!isTauriEnv()) return;
    try {
      await invoke("open_path_in_folder", { path });
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      onNotify("已复制播放列表链接", "success");
    } catch {
      onNotify("复制失败，请手动复制", "error");
    }
  };

  const handleRemove = async (id: string) => {
    if (isTauriEnv()) {
      try {
        await invoke("remove_task", { id });
      } catch {
        // ignore if historical task not in backend memory
      }
    }
    onRemoveTask(id);
  };

  return (
    <div className="queue-stage">
      <div className="queue-header">
        <div className="queue-header-left">
          <h2 className="stage-title">下载队列</h2>
          {activeCount > 0 && (
            <span className="queue-live-summary tabular">
              {activeCount} 个进行中{totalSpeed > 0 ? ` · ${formatBytes(totalSpeed)}/s` : ""}
            </span>
          )}
        </div>
        <div className="queue-header-right">
          {tasks.length > 0 && (
            <div className="queue-search">
              <Search size={13} className="queue-search-icon" />
              <input
                type="text"
                placeholder="筛选任务"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          )}

          <SegmentedControl<Filter>
            compact
            value={filter}
            onChange={setFilter}
            ariaLabel="任务筛选"
            options={[
              { value: "all", label: "全部", count: tasks.length },
              { value: "active", label: "进行中", count: activeCount },
              { value: "completed", label: "已完成", count: completedCount },
            ]}
          />

          {completedCount > 0 && (
            <button type="button" className="btn btn-ghost" onClick={onClearCompleted}>
              清空已完成
            </button>
          )}
        </div>
      </div>

      <div className="queue-body">
        {filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-halo">
              <div className="empty-mark">
                <DownloadCloud size={24} strokeWidth={1.75} />
              </div>
            </div>
            <h3 className="empty-title">
              {tasks.length === 0 ? "准备就绪" : "没有匹配的任务"}
            </h3>
            <p className="empty-desc">
              {tasks.length === 0
                ? "在左侧粘贴 M3U8 链接或 cURL 命令，按需套用请求头预设即可开始并发下载。"
                : "尝试切换筛选条件或清空搜索关键词。"}
            </p>
          </div>
        ) : (
          filtered.map((task) => {
            const isActive = ["pending", "parsing", "downloading", "merging"].includes(
              task.status
            );
            const showHeaders = !!expandedHeaders[task.id];

            return (
              <div key={task.id} className={`task-row item-enter ${task.status}`}>
                <div className="task-top">
                  <div className="task-title-block">
                    <div className="task-filename" title={task.output_path}>
                      {task.filename}
                    </div>
                    <div className="task-url mono" title={task.url}>
                      {task.url}
                    </div>
                  </div>
                  <div className="task-actions">
                    <span className={`task-status-text ${STATUS_TONE[task.status]}`}>
                      <span className={`status-dot ${isActive ? "pulse" : ""}`} />
                      {STATUS_LABEL[task.status]}
                    </span>
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      onClick={() => void handleCopyUrl(task.url)}
                      title="复制链接"
                      aria-label="复制链接"
                    >
                      <Copy size={13} />
                    </button>
                    {isActive && (
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => void handleCancel(task.id)}
                        title="取消下载并保留已下载分片"
                        aria-label="取消下载"
                      >
                        <Square size={13} />
                      </button>
                    )}
                    {(task.status === "failed" || task.status === "cancelled") && (
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => void handleRetry(task.id)}
                        title="重试 / 断点续传"
                        aria-label="重试"
                      >
                        <RotateCcw size={14} />
                      </button>
                    )}
                    {task.status === "completed" && (
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => void handleReveal(task.output_path)}
                        title="在文件管理器中显示"
                        aria-label="打开所在目录"
                      >
                        <FolderOpen size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-icon btn-danger-ghost"
                      onClick={() => void handleRemove(task.id)}
                      title="移除任务"
                      aria-label="移除任务"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <div className="progress-track">
                  <div
                    className={`progress-fill ${task.status}`}
                    style={{ width: `${Math.max(0, Math.min(100, task.progress))}%` }}
                  />
                </div>

                <div className="task-stats tabular">
                  <div className="task-stat-group">
                    <span>{task.progress.toFixed(1)}%</span>
                    {task.total_segments > 0 && (
                      <span>
                        分片 {task.completed_segments}/{task.total_segments}
                      </span>
                    )}
                    <span>{formatBytes(task.downloaded_bytes)}</span>
                    {task.status === "downloading" && task.speed_bps > 0 && (
                      <>
                        <span className="stat-accent">{formatBytes(task.speed_bps)}/s</span>
                        <span>剩余 {formatEta(task.eta_secs)}</span>
                      </>
                    )}
                    {task.is_encrypted && (
                      <span className="stat-warning">
                        <Lock size={11} />
                        AES-128
                      </span>
                    )}
                  </div>

                  {task.header_count > 0 ? (
                    <button
                      type="button"
                      className="btn-link"
                      style={{ display: "inline-flex", alignItems: "center", gap: 3 }}
                      onClick={() =>
                        setExpandedHeaders((prev) => ({
                          ...prev,
                          [task.id]: !prev[task.id],
                        }))
                      }
                    >
                      {task.header_count} 个请求头
                      <ChevronDown
                        size={12}
                        className={`accordion-chevron ${showHeaders ? "open" : ""}`}
                      />
                    </button>
                  ) : (
                    <span className="hint">{task.message}</span>
                  )}
                </div>

                {task.error && (
                  <div className="alert error">
                    <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{task.error}</span>
                  </div>
                )}

                {task.headers.length > 0 && (
                  <div className={`accordion-panel ${showHeaders ? "open" : ""}`}>
                    <div className="accordion-inner">
                      <div className="task-headers-drawer">
                        {task.headers.map((h, i) => (
                          <div key={`${h.key}-${i}`} className="kv-line">
                            <span className="kv-key">{h.key}</span>
                            <span className="kv-val">{h.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
