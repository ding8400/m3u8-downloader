import type { ProgressVisualMode, TaskSnapshot } from "../types";

interface VisualProps {
  task: TaskSnapshot;
  mode: ProgressVisualMode;
}

const BUCKET_LABEL: Record<number, string> = {
  0: "待下载",
  1: "下载中",
  2: "已完成（轻用量）",
  3: "已完成（中用量）",
  4: "已完成（高用量）",
  5: "失败",
};

function formatRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
}

/** Resolve authentic segment buckets or gracefully synthesize for legacy historical tasks. */
export function resolveBuckets(task: TaskSnapshot, fallbackCount = 32): number[] {
  if (task.segment_buckets && task.segment_buckets.length > 0) {
    return task.segment_buckets;
  }
  const count = fallbackCount;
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
    const end = Math.max(start + 1, Math.min(buckets.length, Math.floor(((i + 1) * buckets.length) / target)));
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
  const rawBuckets = resolveBuckets(task, compact ? 48 : 64);
  const cells = compact && rawBuckets.length > 60 ? resampleBuckets(rawBuckets, 60) : rawBuckets;

  return (
    <div className="vis-heatmap-wrap">
      <div
        className={`vis-heatmap ${compact ? "vis-heatmap-compact" : ""}`}
        aria-label={`分片热力图 ${task.progress.toFixed(1)}%`}
      >
        {cells.map((code, idx) => (
          <span
            key={idx}
            className={`vis-heat-cell ${bucketClass(code, task.status)}`}
            title={`#${idx + 1} · ${BUCKET_LABEL[code] ?? "未知"}`}
          />
        ))}
      </div>
      <div className="vis-heat-legend">
        <span><i className="vis-legend-dot b-pending" />待下</span>
        <span><i className="vis-legend-dot b-active" />下载中</span>
        <span><i className="vis-legend-dot b-done-1" /><i className="vis-legend-dot b-done-2" /><i className="vis-legend-dot b-done-3" />用量</span>
        <span><i className="vis-legend-dot b-fail" />失败</span>
      </div>
    </div>
  );
}

function SpeedSparklineChart({ task }: { task: TaskSnapshot }) {
  const history = task.speed_history && task.speed_history.length > 0 ? task.speed_history : [];
  const peak = history.length > 0 ? Math.max(...history, task.speed_bps) : task.speed_bps;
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
        <span className="vis-spark-peak">峰值 {formatRate(peak)}</span>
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
            <linearGradient id={ringGradId} x1="0" y1="0" x2="44" y2="44" gradientUnits="userSpaceOnUse">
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

export function TaskTelemetryDetail({ task }: { task: TaskSnapshot }) {
  const total = task.total_segments;
  const done = task.completed_segments;
  const failed = task.failed_segments ?? 0;
  const active = task.active_workers ?? 0;
  const pending = Math.max(0, total - done - failed - active);

  return (
    <div className="telemetry-detail">
      <div className="telemetry-grid">
        <div className="telemetry-panel">
          <div className="telemetry-panel-head">
            <span>分片用量热力图</span>
            <span className="tabular">
              完成 {done} · 进行 {active} · 失败 {failed} · 待下 {pending}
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
          <SpeedSparklineChart task={task} />
        </div>
      </div>

      <div className="telemetry-path">
        <span className="field-label">输出路径</span>
        <span className="mono">{task.output_path}</span>
      </div>
    </div>
  );
}
