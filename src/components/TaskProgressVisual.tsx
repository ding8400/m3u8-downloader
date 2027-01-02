import { useState } from "react";
import {
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  Lock,
} from "lucide-react";
import type { HeaderEntry, ProgressVisualMode, TaskSnapshot } from "../types";

interface VisualProps {
  task: TaskSnapshot;
  mode: ProgressVisualMode;
}

interface TelemetryDetailProps {
  task: TaskSnapshot;
  onCopyText: (text: string, label: string) => void;
  onRevealPath: (path: string) => void;
  onCloneTask: (task: TaskSnapshot) => void;
}

const BUCKET_LABEL: Record<number, string> = {
  0: "待下载",
  1: "下载中",
  2: "已完成（轻用量）",
  3: "已完成（中用量）",
  4: "已完成（高用量）",
  5: "失败",
};

const SENSITIVE_HEADER_RE = /(authorization|cookie|token|key|secret|sig|auth)/i;

function formatRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(secs: number | null | undefined): string {
  if (secs == null || !Number.isFinite(secs) || secs <= 0) return "--";
  const total = Math.round(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatEta(secs: number | null): string {
  if (secs == null || !Number.isFinite(secs) || secs < 0) return "--";
  const total = Math.round(secs);
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}m ${s}s`;
}

function formatTimestamp(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return "--";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatElapsed(startMs: number, endMs: number | null | undefined): string | null {
  if (!startMs || !endMs || endMs < startMs) return null;
  const secs = Math.max(1, Math.round((endMs - startMs) / 1000));
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}m ${s}s`;
}

function maskValue(value: string): string {
  if (value.length <= 10) return "••••••••";
  return `${value.slice(0, 6)}••••${value.slice(-4)}`;
}

/** Resolve authentic segment buckets or synthesize matching total_segments count for legacy tasks. */
export function resolveBuckets(task: TaskSnapshot, fallbackCount = 32): number[] {
  if (task.segment_buckets && task.segment_buckets.length > 0) {
    return task.segment_buckets;
  }
  const count = task.total_segments > 0 ? task.total_segments : fallbackCount;
  if (task.status === "completed") {
    return Array.from({ length: count }, (_, i) => (i % 3 === 0 ? 4 : 3));
  }
  const filled = Math.round((Math.max(0, Math.min(100, task.progress)) / 100) * count);
  return Array.from({ length: count }, (_, i) => {
    if (i < filled) return 3;
    if (task.status === "failed" && i === filled) return 5;
    if (task.status === "downloading" && i === filled) return 1;
    return 0;
  });
}

function resampleBuckets(buckets: number[], target: number): number[] {
  if (buckets.length === target) return buckets;
  if (buckets.length === 0) return Array.from({ length: target }, () => 0);

  const out: number[] = [];
  for (let i = 0; i < target; i++) {
    const start = Math.floor((i * buckets.length) / target);
    const end = Math.max(
      start + 1,
      Math.min(buckets.length, Math.floor(((i + 1) * buckets.length) / target))
    );
    let hasFailed = false;
    let hasActive = false;
    let maxDone = 0;
    for (let j = start; j < end; j++) {
      const code = buckets[j];
      if (code === 5) hasFailed = true;
      else if (code === 1) hasActive = true;
      else if (code >= 2 && code <= 4 && code > maxDone) maxDone = code;
    }
    if (hasFailed) out.push(5);
    else if (hasActive) out.push(1);
    else out.push(maxDone);
  }
  return out;
}

function bucketClass(code: number, status: TaskSnapshot["status"]): string {
  if (code === 5) return "b-fail";
  if (code === 1) return "b-active";
  if (status === "completed" && code >= 2) return "b-done-ok";
  if (status === "cancelled" && code >= 2) return "b-done-cancel";
  if (code === 2) return "b-done-1";
  if (code === 3) return "b-done-2";
  if (code === 4) return "b-done-3";
  return "b-pending";
}

function SegmentedBar({ task }: { task: TaskSnapshot }) {
  const cells = resampleBuckets(resolveBuckets(task, 32), 32);
  return (
    <div className="vis-segments" aria-label={`分段进度 ${task.progress.toFixed(1)}%`}>
      {cells.map((code, idx) => (
        <span
          key={idx}
          className={`vis-seg-block ${bucketClass(code, task.status)}`}
          title={`分段 ${idx + 1}/32 · ${BUCKET_LABEL[code] ?? "未知"}`}
        />
      ))}
    </div>
  );
}

function HeatmapGrid({ task, compact = false }: { task: TaskSnapshot; compact?: boolean }) {
  const cells = resolveBuckets(task, compact ? 48 : 64);
  const totalSegments = task.total_segments > 0 ? task.total_segments : cells.length;
  const isAggregated = task.total_segments > 0 && task.total_segments > cells.length;
  const densityClass =
    cells.length > 240
      ? "vis-heatmap-ultra"
      : cells.length > 80
        ? "vis-heatmap-dense"
        : "";

  return (
    <div className="vis-heatmap-wrap">
      <div
        className={`vis-heatmap ${densityClass}`}
        aria-label={`分片热力图，共 ${totalSegments} 个分段，进度 ${task.progress.toFixed(1)}%`}
      >
        {cells.map((code, idx) => (
          <span
            key={idx}
            className={`vis-heat-cell ${bucketClass(code, task.status)}`}
            title={
              isAggregated
                ? `分段组 #${idx + 1}/${cells.length} · ${BUCKET_LABEL[code] ?? "未知"}`
                : `分段 #${idx + 1}/${totalSegments} · ${BUCKET_LABEL[code] ?? "未知"}`
            }
          />
        ))}
      </div>
      <div className="vis-heat-legend">
        <div className="vis-heat-legend-items">
          <span>
            <i className="vis-legend-dot b-pending" />
            待下
          </span>
          <span>
            <i className="vis-legend-dot b-active" />
            下载中
          </span>
          <span>
            <i className="vis-legend-dot b-done-1" />
            <i className="vis-legend-dot b-done-2" />
            <i className="vis-legend-dot b-done-3" />
            用量
          </span>
          <span>
            <i className="vis-legend-dot b-fail" />
            失败
          </span>
        </div>
        <span className="vis-heat-count tabular">
          {isAggregated
            ? `共 ${totalSegments} 个分段 · ${cells.length} 组`
            : `共 ${totalSegments} 个分段`}
        </span>
      </div>
    </div>
  );
}

function SpeedSparklineChart({
  task,
  showAvg = false,
}: {
  task: TaskSnapshot;
  showAvg?: boolean;
}) {
  const history = task.speed_history && task.speed_history.length > 0 ? task.speed_history : [];
  const peak = history.length > 0 ? Math.max(...history, task.speed_bps) : task.speed_bps;
  const nonZero = history.filter((v) => v > 0);
  const avg =
    nonZero.length > 0
      ? nonZero.reduce((sum, v) => sum + v, 0) / nonZero.length
      : task.speed_bps;
  const maxVal = Math.max(peak, 1);
  const gradId = `spark-${task.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const points =
    history.length >= 2
      ? history
      : history.length === 1
        ? [history[0], history[0]]
        : [0, task.speed_bps];

  const width = 220;
  const height = 38;
  const padY = 4;
  const stepX = width / Math.max(1, points.length - 1);
  const coords = points.map((v, i) => {
    const x = i * stepX;
    const y = height - padY - (v / maxVal) * (height - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const linePath = `M ${coords.join(" L ")}`;
  const areaPath = `${linePath} L ${width},${height} L 0,${height} Z`;

  return (
    <div className="vis-spark-chart">
      <div className="vis-spark-meta tabular">
        <span>当前 {formatRate(task.speed_bps)}</span>
        <span className="vis-spark-meta-right">
          {showAvg && <span>均值 {formatRate(avg)}</span>}
          <span className="vis-spark-peak">峰值 {formatRate(peak)}</span>
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="vis-spark-svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--accent-cyan)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={
            task.status === "completed"
              ? "var(--success)"
              : task.status === "failed"
                ? "var(--danger)"
                : "var(--accent)"
          }
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

function RadialSparkView({ task }: { task: TaskSnapshot }) {
  const clamped = Math.max(0, Math.min(100, task.progress));
  const r = 17;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  const ringGradId = `ring-${task.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <div className="vis-sparkline">
      <div className="vis-ring-wrap">
        <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
          <defs>
            <linearGradient
              id={ringGradId}
              x1="0"
              y1="0"
              x2="44"
              y2="44"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="var(--accent)" />
              <stop offset="100%" stopColor="var(--accent-cyan)" />
            </linearGradient>
          </defs>
          <circle
            cx="22"
            cy="22"
            r={r}
            fill="none"
            stroke="var(--surface-subtle)"
            strokeWidth="3.5"
          />
          <circle
            cx="22"
            cy="22"
            r={r}
            fill="none"
            stroke={
              task.status === "completed"
                ? "var(--success)"
                : task.status === "failed"
                  ? "var(--danger)"
                  : task.status === "cancelled"
                    ? "var(--warning)"
                    : `url(#${ringGradId})`
            }
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
            transform="rotate(-90 22 22)"
            className="vis-ring-progress"
          />
        </svg>
        <span className="vis-ring-label tabular">{Math.round(clamped)}%</span>
      </div>
      <SpeedSparklineChart task={task} />
    </div>
  );
}

function ClassicBar({ task }: { task: TaskSnapshot }) {
  return (
    <div className="progress-track">
      <div
        className={`progress-fill ${task.status}`}
        style={{ width: `${Math.max(0, Math.min(100, task.progress))}%` }}
      />
    </div>
  );
}

export function TaskProgressVisual({ task, mode }: VisualProps) {
  switch (mode) {
    case "heatmap":
      return <HeatmapGrid task={task} compact />;
    case "sparkline":
      return <RadialSparkView task={task} />;
    case "bar":
      return <ClassicBar task={task} />;
    case "segments":
    default:
      return <SegmentedBar task={task} />;
  }
}

export function TaskTelemetryDetail({
  task,
  onCopyText,
  onRevealPath,
  onCloneTask,
}: TelemetryDetailProps) {
  const [maskSecrets, setMaskSecrets] = useState(true);

  const total = task.total_segments;
  const done = task.completed_segments;
  const failed = task.failed_segments ?? 0;
  const active = task.active_workers ?? 0;
  const pending = Math.max(0, total - done - failed - active);

  const history = task.speed_history && task.speed_history.length > 0 ? task.speed_history : [];
  const peak = history.length > 0 ? Math.max(...history, task.speed_bps) : task.speed_bps;
  const nonZero = history.filter((v) => v > 0);
  const avg =
    nonZero.length > 0
      ? nonZero.reduce((sum, v) => sum + v, 0) / nonZero.length
      : task.speed_bps;

  const encryptionLabel = task.encryption_method
    ? task.encryption_method
    : task.is_encrypted
      ? "AES-128"
      : "未加密";

  const mediaTags: string[] = [];
  if (task.duration_secs && task.duration_secs > 0) {
    mediaTags.push(`时长 ${formatDuration(task.duration_secs)}`);
  }
  if (task.has_init_map) mediaTags.push("fMP4 Init");
  if (task.has_audio_track) mediaTags.push("独立音轨");
  if (task.use_ffmpeg !== undefined) {
    mediaTags.push(task.use_ffmpeg ? "FFmpeg 封装" : "TS 拼接");
  }

  const runtimeParts: string[] = [];
  if (task.retries != null) runtimeParts.push(`重试 ${task.retries} 次`);
  if (task.timeout_secs != null && task.timeout_secs > 0) {
    runtimeParts.push(`超时 ${task.timeout_secs}s`);
  }
  if (task.proxy) runtimeParts.push(`代理 ${task.proxy}`);

  const elapsedLabel = formatElapsed(task.created_at_ms, task.finished_at_ms);

  const mainHeaders = task.headers ?? [];
  const keyHeaders = task.key_headers ?? [];
  const totalHeaders = mainHeaders.length + keyHeaders.length;

  const renderHeaderRow = (h: HeaderEntry, idx: number, isKey: boolean) => {
    const isSensitive = isKey || SENSITIVE_HEADER_RE.test(h.key);
    const displayVal = isSensitive && maskSecrets ? maskValue(h.value) : h.value;

    return (
      <div key={`${isKey ? "k" : "m"}-${h.key}-${idx}`} className="detail-header-row">
        <div className="detail-header-key-wrap">
          <span className="kv-key">{h.key}</span>
          {isKey && (
            <span className="detail-header-tag">
              <KeyRound size={10} />
              密钥头
            </span>
          )}
        </div>
        <span className="kv-val" title={isSensitive && maskSecrets ? "已脱敏，点击右侧可复制明文" : h.value}>
          {displayVal}
        </span>
        <button
          type="button"
          className="btn btn-icon btn-ghost detail-mini-btn"
          onClick={() => onCopyText(`${h.key}: ${h.value}`, `已复制 ${h.key}`)}
          title={`复制 ${h.key}`}
          aria-label={`复制请求头 ${h.key}`}
        >
          <Copy size={12} />
        </button>
      </div>
    );
  };

  const handleCopyAllHeaders = () => {
    const lines = [
      ...mainHeaders.map((h) => `${h.key}: ${h.value}`),
      ...keyHeaders.map((h) => `${h.key}: ${h.value}`),
    ];
    onCopyText(lines.join("\n"), `已复制 ${lines.length} 条请求头`);
  };

  return (
    <div className="telemetry-detail">
      {/* 1. 4-Column Metric Strip */}
      <div className="detail-metrics">
        <div className="detail-metric-card">
          <span className="detail-metric-label">分片进度</span>
          <span className="detail-metric-value tabular">
            {total > 0 ? `${done}/${total}` : `${task.progress.toFixed(1)}%`}
          </span>
          <span className="detail-metric-sub tabular">
            进行 {active} · 失败 {failed} · 待下 {pending}
          </span>
        </div>

        <div className="detail-metric-card">
          <span className="detail-metric-label">数据与速率</span>
          <span className="detail-metric-value tabular">
            {formatBytes(task.downloaded_bytes)}
          </span>
          <span className="detail-metric-sub tabular">
            峰值 {formatRate(peak)} · 均值 {formatRate(avg)}
            {task.status === "downloading" && task.eta_secs != null
              ? ` · 剩余 ${formatEta(task.eta_secs)}`
              : ""}
          </span>
        </div>

        <div className="detail-metric-card">
          <span className="detail-metric-label">媒体属性</span>
          <span className="detail-metric-value">
            {task.is_encrypted && <Lock size={12} className="detail-inline-lock" />}
            {encryptionLabel}
          </span>
          <span className="detail-metric-sub tabular">
            {mediaTags.length > 0 ? mediaTags.join(" · ") : "标准 HLS 媒体流"}
          </span>
        </div>

        <div className="detail-metric-card">
          <span className="detail-metric-label">运行配置</span>
          <span className="detail-metric-value tabular">
            {task.concurrency ?? 8} 并发
          </span>
          <span className="detail-metric-sub tabular">
            {runtimeParts.length > 0
              ? runtimeParts.join(" · ")
              : `创建于 ${formatTimestamp(task.created_at_ms)}`}
          </span>
        </div>
      </div>

      {/* 2. 2-Column Telemetry Grid */}
      <div className="telemetry-grid">
        <div className="telemetry-panel">
          <div className="telemetry-panel-head">
            <span>分片用量热力图</span>
            <span className="tabular">
              共 {total} 个分段 · 完成 {done}
            </span>
          </div>
          <HeatmapGrid task={task} />
        </div>
        <div className="telemetry-panel">
          <div className="telemetry-panel-head">
            <span>吞吐速率曲线</span>
            <span className="tabular">
              并发 {active}/{task.concurrency ?? 8}
            </span>
          </div>
          <SpeedSparklineChart task={task} showAvg />
        </div>
      </div>

      {/* 3. Source & Output Info Panel */}
      <div className="detail-info-panel">
        <div className="detail-info-row">
          <span className="field-label">任务状态</span>
          <span className="detail-info-value tabular">
            {task.message || "已就绪"} · 创建 {formatTimestamp(task.created_at_ms)}
            {elapsedLabel ? ` · 耗时 ${elapsedLabel}` : ""}
          </span>
        </div>

        <div className="detail-info-row">
          <span className="field-label">播放列表</span>
          <div className="detail-info-main">
            <span className="mono detail-path-text">{task.url}</span>
            <button
              type="button"
              className="btn btn-sm btn-ghost detail-action-btn"
              onClick={() => onCopyText(task.url, "已复制播放列表链接")}
            >
              <Copy size={12} />
              复制链接
            </button>
          </div>
        </div>

        <div className="detail-info-row">
          <span className="field-label">输出路径</span>
          <div className="detail-info-main">
            <span className="mono detail-path-text">{task.output_path}</span>
            <div className="detail-info-actions">
              <button
                type="button"
                className="btn btn-sm btn-ghost detail-action-btn"
                onClick={() => onCopyText(task.output_path, "已复制输出路径")}
              >
                <Copy size={12} />
                复制路径
              </button>
              {task.status === "completed" && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost detail-action-btn"
                  onClick={() => onRevealPath(task.output_path)}
                >
                  <FolderOpen size={12} />
                  定位文件
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 4. Headers Inspector Panel */}
      <div className="detail-headers-panel">
        <div className="detail-headers-head">
          <div className="detail-headers-title">
            <span className="field-label">请求头与鉴权配置</span>
            {totalHeaders > 0 && (
              <span className="detail-count-pill tabular">
                {mainHeaders.length} 请求头
                {keyHeaders.length > 0 ? ` · ${keyHeaders.length} 密钥头` : ""}
              </span>
            )}
          </div>
          <div className="detail-headers-actions">
            {totalHeaders > 0 && (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost detail-action-btn"
                  onClick={() => setMaskSecrets((prev) => !prev)}
                >
                  {maskSecrets ? <Eye size={12} /> : <EyeOff size={12} />}
                  {maskSecrets ? "明文" : "脱敏"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost detail-action-btn"
                  onClick={handleCopyAllHeaders}
                >
                  <Copy size={12} />
                  复制全部
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-sm btn-ghost detail-action-btn"
              onClick={() => onCloneTask(task)}
            >
              <Edit3 size={12} />
              以此配置新建
            </button>
          </div>
        </div>

        {totalHeaders === 0 ? (
          <div className="hint">未配置自定义请求头，使用默认桌面浏览器标识。</div>
        ) : (
          <div className="detail-headers-list">
            {mainHeaders.map((h, i) => renderHeaderRow(h, i, false))}
            {keyHeaders.map((h, i) => renderHeaderRow(h, i, true))}
          </div>
        )}
      </div>
    </div>
  );
}
