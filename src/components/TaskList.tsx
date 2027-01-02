import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Plus,
  Terminal,
  FolderOpen,
  RotateCcw,
  Square,
  Trash2,
  Copy,
  Edit3,
  Lock,
  AlertCircle,
  ChevronDown,
  DownloadCloud,
  Search,
  CheckSquare,
  PauseCircle,
  PlayCircle,
  SlidersHorizontal,
} from "lucide-react";
import type { ProgressVisualMode, TaskSnapshot, TaskStatus } from "../types";
import { SegmentedControl } from "./SegmentedControl";
import { TaskProgressVisual, TaskTelemetryDetail } from "./TaskProgressVisual";

interface Props {
  tasks: TaskSnapshot[];
  visualMode: ProgressVisualMode;
  onChangeVisualMode: (mode: ProgressVisualMode) => void;
  onNewTask: () => void;
  onImportCurl: () => void;
  onCloneTask: (task: TaskSnapshot) => void;
  onRemoveTask: (id: string) => void;
  onBatchDelete: (ids: string[]) => void;
  onCancelAll: () => void;
  onRetryAll: () => void;
  onClearCompleted: () => void;
  onNotify: (text: string, tone?: "info" | "success" | "error") => void;
}

type Filter = "all" | "active" | "completed" | "stopped";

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
  visualMode,
  onChangeVisualMode,
  onNewTask,
  onImportCurl,
  onCloneTask,
  onRemoveTask,
  onBatchDelete,
  onCancelAll,
  onRetryAll,
  onClearCompleted,
  onNotify,
}: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [expandedDetails, setExpandedDetails] = useState<Record<string, boolean>>({});
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const normalizedQuery = query.trim().toLowerCase();

  const filtered = tasks.filter((t) => {
    if (filter === "active") {
      if (!["pending", "parsing", "downloading", "merging"].includes(t.status)) return false;
    } else if (filter === "completed") {
      if (t.status !== "completed") return false;
    } else if (filter === "stopped") {
      if (!["failed", "cancelled"].includes(t.status)) return false;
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
  const stoppedCount = tasks.filter((t) =>
    ["failed", "cancelled"].includes(t.status)
  ).length;
  const totalSpeed = activeTasks.reduce((sum, t) => sum + (t.speed_bps || 0), 0);

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    const filteredIds = filtered.map((t) => t.id);
    const allSelected =
      filteredIds.length > 0 && filteredIds.every((id) => selectedIds.has(id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredIds));
    }
  };

  const handleConfirmBatchDelete = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    onBatchDelete(ids);
    setSelectedIds(new Set());
    setSelectMode(false);
  };

  const handleCancel = async (id: string) => {
    if (!isTauriEnv()) {
      onNotify("预览模式下已模拟暂停", "info");
      return;
    }
    try {
      await invoke("cancel_download", { id });
      onNotify("已发送暂停指令", "info");
    } catch {
      // updates via event
    }
  };

  const handleRetry = async (id: string) => {
    if (!isTauriEnv()) {
      onNotify("预览模式下已模拟重试", "info");
      return;
    }
    try {
      await invoke("retry_download", { id });
      onNotify("正在断点续传重试", "info");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleReveal = async (path: string) => {
    if (!isTauriEnv()) {
      onNotify("浏览器预览模式下无法打开系统目录", "info");
      return;
    }
    try {
      await invoke("open_path_in_folder", { path });
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(label, "success");
    } catch {
      onNotify("复制失败，请手动复制", "error");
    }
  };

  const handleCopyUrl = async (url: string) => {
    await handleCopyText(url, "已复制播放列表链接");
  };

  const handleRemove = async (id: string) => {
    if (isTauriEnv()) {
      try {
        await invoke("remove_task", { id, deleteTemp: false });
      } catch {
        // ignore if historical task not in backend memory
      }
    }
    onRemoveTask(id);
    onNotify("已删除任务", "info");
  };

  return (
    <div className="stage-full view-enter">
      {/* Top Task-Driven Workbench Header */}
      <div className="workbench-header">
        <div className="workbench-title-group">
          <h2 className="stage-title">下载任务</h2>
          {activeCount > 0 ? (
            <span className="queue-live-summary tabular">
              {activeCount} 进行中{totalSpeed > 0 ? ` · ${formatBytes(totalSpeed)}/s` : ""}
            </span>
          ) : (
            tasks.length > 0 && (
              <span className="hint tabular">共 {tasks.length} 个任务</span>
            )
          )}
        </div>

        <div className="workbench-actions">
          <button type="button" className="btn" onClick={onImportCurl}>
            <Terminal size={13} />
            导入 cURL
          </button>
          <button
            type="button"
            className="btn-primary-inline workbench-cta"
            onClick={onNewTask}
          >
            <Plus size={14} />
            <span>新建任务</span>
          </button>
        </div>
      </div>

      {/* Controls & Visualization Mode Toolbar */}
      {tasks.length > 0 && (
        <div className="workbench-controls">
          <div className="workbench-controls-left">
            <SegmentedControl<Filter>
              compact
              value={filter}
              onChange={setFilter}
              ariaLabel="任务状态筛选"
              options={[
                { value: "all", label: "全部", count: tasks.length },
                { value: "active", label: "进行中", count: activeCount },
                { value: "completed", label: "已完成", count: completedCount },
                { value: "stopped", label: "异常", count: stoppedCount },
              ]}
            />
            <div className="queue-search">
              <Search size={13} className="queue-search-icon" />
              <input
                type="text"
                placeholder="筛选任务"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          <div className="workbench-controls-right">
            <SegmentedControl<ProgressVisualMode>
              compact
              value={visualMode}
              onChange={onChangeVisualMode}
              ariaLabel="进度可视化模式"
              options={[
                { value: "segments", label: "分段格" },
                { value: "heatmap", label: "热力图" },
                { value: "sparkline", label: "速率图" },
                { value: "bar", label: "进度条" },
              ]}
            />

            {activeCount > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={onCancelAll}
                title="暂停全部进行中任务"
              >
                <PauseCircle size={13} />
                全部暂停
              </button>
            )}
            {stoppedCount > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={onRetryAll}
                title="重试全部失败或取消的任务"
              >
                <PlayCircle size={13} />
                全部重试
              </button>
            )}
            {completedCount > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={onClearCompleted}
              >
                清空已完成
              </button>
            )}
            <button
              type="button"
              className={`btn btn-sm ${selectMode ? "btn-active-toggle" : "btn-ghost"}`}
              onClick={() => {
                setSelectMode((prev) => !prev);
                setSelectedIds(new Set());
              }}
            >
              <CheckSquare size={13} />
              {selectMode ? "退出选择" : "批量"}
            </button>
          </div>
        </div>
      )}

      {/* Batch Action Bar */}
      {selectMode && tasks.length > 0 && (
        <div className="batch-bar item-enter">
          <div className="batch-bar-left tabular">
            <button type="button" className="btn-link" onClick={toggleSelectAllFiltered}>
              {filtered.length > 0 && filtered.every((t) => selectedIds.has(t.id))
                ? "取消全选"
                : `全选当前 (${filtered.length})`}
            </button>
            <span className="hint">已选 {selectedIds.size} 项</span>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-danger-soft"
            disabled={selectedIds.size === 0}
            onClick={handleConfirmBatchDelete}
          >
            <Trash2 size={13} />
            删除所选 ({selectedIds.size})
          </button>
        </div>
      )}

      {/* Task Queue Body */}
      <div className="queue-body">
        {filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-halo">
              <div className="empty-mark">
                <DownloadCloud size={26} strokeWidth={1.75} />
              </div>
            </div>
            <h3 className="empty-title">
              {tasks.length === 0 ? "暂无下载任务" : "没有匹配的任务"}
            </h3>
            <p className="empty-desc">
              {tasks.length === 0
                ? "点击新建任务或直接导入 cURL 命令，自动提取播放列表与请求头并开始并发下载。"
                : "尝试切换状态筛选或清空搜索关键词。"}
            </p>
            {tasks.length === 0 && (
              <div className="empty-cta-row">
                <button
                  type="button"
                  className="btn-primary-inline workbench-cta"
                  onClick={onNewTask}
                >
                  <Plus size={14} />
                  新建任务
                </button>
                <button type="button" className="btn" onClick={onImportCurl}>
                  <Terminal size={13} />
                  从 cURL 导入
                </button>
              </div>
            )}
          </div>
        ) : (
          filtered.map((task) => {
            const isActive = ["pending", "parsing", "downloading", "merging"].includes(
              task.status
            );
            const showDetails = !!expandedDetails[task.id];
            const isSelected = selectedIds.has(task.id);
            const totalHeaderCount = task.header_count + (task.key_headers?.length ?? 0);

            return (
              <div
                key={task.id}
                className={`task-row item-enter ${task.status} ${isSelected ? "selected" : ""}`}
              >
                <div className="task-top">
                  {selectMode && (
                    <input
                      type="checkbox"
                      className="task-select-check"
                      checked={isSelected}
                      onChange={() => toggleSelectId(task.id)}
                      aria-label={`选择任务 ${task.filename}`}
                    />
                  )}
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
                      onClick={() => onCloneTask(task)}
                      title="编辑 / 基于此任务新建"
                      aria-label="编辑重下"
                    >
                      <Edit3 size={13} />
                    </button>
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
                        title="暂停任务（保留已完成分片）"
                        aria-label="暂停任务"
                      >
                        <Square size={13} />
                      </button>
                    )}
                    {(task.status === "failed" || task.status === "cancelled") && (
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        onClick={() => void handleRetry(task.id)}
                        title="继续 / 重试"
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
                      title="删除任务"
                      aria-label="删除任务"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {/* Multi-mode Progress Visualization */}
                <TaskProgressVisual task={task} mode={visualMode} />

                <div className="task-stats tabular">
                  <div className="task-stat-group">
                    <span>{task.progress.toFixed(1)}%</span>
                    {task.total_segments > 0 && (
                      <span>
                        分片 {task.completed_segments}/{task.total_segments}
                      </span>
                    )}
                    <span>{formatBytes(task.downloaded_bytes)}</span>
                    {isActive && (task.active_workers ?? 0) > 0 && (
                      <span>
                        并发 {task.active_workers}/{task.concurrency ?? 8}
                      </span>
                    )}
                    {task.status === "downloading" && task.speed_bps > 0 && visualMode !== "sparkline" && (
                      <span className="stat-accent">{formatBytes(task.speed_bps)}/s</span>
                    )}
                    {task.status === "downloading" && task.eta_secs != null && (
                      <span>剩余 {formatEta(task.eta_secs)}</span>
                    )}
                    {task.is_encrypted && (
                      <span className="stat-warning">
                        <Lock size={11} />
                        {task.encryption_method || "AES-128"}
                      </span>
                    )}
                    {totalHeaderCount > 0 && (
                      <span className="stat-chip">
                        <SlidersHorizontal size={11} />
                        请求头 {totalHeaderCount}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    className="btn-link"
                    style={{ display: "inline-flex", alignItems: "center", gap: 3 }}
                    onClick={() =>
                      setExpandedDetails((prev) => ({
                        ...prev,
                        [task.id]: !prev[task.id],
                      }))
                    }
                  >
                    {showDetails ? "收起详情" : "展开详情"}
                    <ChevronDown
                      size={12}
                      className={`accordion-chevron ${showDetails ? "open" : ""}`}
                    />
                  </button>
                </div>

                {task.error && (
                  <div className="alert error">
                    <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{task.error}</span>
                  </div>
                )}

                <div className={`accordion-panel ${showDetails ? "open" : ""}`}>
                  <div className="accordion-inner">
                    <TaskTelemetryDetail
                      task={task}
                      onCopyText={(text, label) => void handleCopyText(text, label)}
                      onRevealPath={(path) => void handleReveal(path)}
                      onCloneTask={onCloneTask}
                    />
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
