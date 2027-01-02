import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Search,
  Terminal,
  Download,
  ChevronDown,
  Lock,
  Loader2,
  AlertCircle,
} from "lucide-react";
import type {
  AppEnv,
  AppSettings,
  CurlParseResult,
  DownloadRequest,
  HeaderEntry,
  HeaderProfile,
  ProbeResult,
  TaskDraft,
  TaskSnapshot,
} from "../types";
import { HeaderEditor } from "./HeaderEditor";
import { CurlImportModal } from "./CurlImportModal";
import { ToggleSwitch } from "./ToggleSwitch";

interface Props {
  appEnv: AppEnv | null;
  settings: AppSettings;
  profiles: HeaderProfile[];
  initialDraft?: TaskDraft | null;
  onSaveAsPreset: (headers: HeaderEntry[], keyHeaders: HeaderEntry[]) => void;
  onTaskCreated: (task: TaskSnapshot) => void;
  onCancel?: () => void;
  onNotify: (text: string, tone?: "info" | "success" | "error") => void;
}

const isTauriEnv = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function formatDuration(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return "--";
  const total = Math.round(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatBitrate(bps: number): string {
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  if (bps >= 1_000) return `${Math.round(bps / 1_000)} kbps`;
  return `${bps} bps`;
}

export function TaskComposer({
  appEnv,
  settings,
  profiles,
  initialDraft,
  onSaveAsPreset,
  onTaskCreated,
  onCancel,
  onNotify,
}: Props) {
  const [url, setUrl] = useState(initialDraft?.url ?? "");
  const [headers, setHeaders] = useState<HeaderEntry[]>(
    initialDraft?.headers ? initialDraft.headers.map((h) => ({ ...h })) : []
  );
  const [keyHeaders, setKeyHeaders] = useState<HeaderEntry[]>(
    initialDraft?.keyHeaders ? initialDraft.keyHeaders.map((h) => ({ ...h })) : []
  );
  const [outputDir, setOutputDir] = useState(
    initialDraft?.outputDir || settings.defaultOutputDir || appEnv?.default_download_dir || ""
  );
  const [filename, setFilename] = useState(initialDraft?.filename ?? "");

  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<number | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [workers, setWorkers] = useState(settings.workers);
  const [retries, setRetries] = useState(settings.retries);
  const [timeoutSecs, setTimeoutSecs] = useState(settings.timeoutSecs);
  const [proxy, setProxy] = useState(settings.proxy);
  const [baseUrl, setBaseUrl] = useState("");
  const [insecure, setInsecure] = useState(settings.insecure);
  const [useFfmpeg, setUseFfmpeg] = useState(settings.useFfmpeg);
  const [resume, setResume] = useState(settings.resume);
  const [downloadAudioTrack, setDownloadAudioTrack] = useState(settings.downloadAudioTrack);
  const [includeDefaultUa, setIncludeDefaultUa] = useState(settings.includeDefaultUa);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [curlModalOpen, setCurlModalOpen] = useState(false);
  const [curlInitialText, setCurlInitialText] = useState("");

  useEffect(() => {
    setUrl(initialDraft?.url ?? "");
    setFilename(initialDraft?.filename ?? "");
    setHeaders(initialDraft?.headers ? initialDraft.headers.map((h) => ({ ...h })) : []);
    setKeyHeaders(initialDraft?.keyHeaders ? initialDraft.keyHeaders.map((h) => ({ ...h })) : []);
    setOutputDir(
      initialDraft?.outputDir || settings.defaultOutputDir || appEnv?.default_download_dir || ""
    );
    setProbe(null);
    setSelectedVariant(null);
    setProbeError(null);
    setSubmitError(null);
  }, [initialDraft, settings.defaultOutputDir, appEnv?.default_download_dir]);

  const applyCurlResult = (res: CurlParseResult) => {
    setUrl(res.url);
    setHeaders(res.headers);
    setProbe(null);
    setSelectedVariant(null);
    setProbeError(null);
    setSubmitError(null);
    onNotify(`已从 cURL 提取 ${res.headers.length} 条请求头`, "success");
  };

  const applyProfileInline = (profile: HeaderProfile) => {
    setHeaders(profile.headers.map((h) => ({ ...h })));
    setKeyHeaders(profile.keyHeaders.map((h) => ({ ...h })));
    onNotify(`已套用预设「${profile.name}」`, "success");
  };

  const handleUrlChange = async (value: string) => {
    const trimmed = value.trimStart();
    if (/^curl(\.exe)?\s+/i.test(trimmed)) {
      if (!isTauriEnv()) {
        setCurlInitialText(value);
        setCurlModalOpen(true);
        return;
      }
      try {
        const res = await invoke<CurlParseResult>("parse_curl_command", {
          raw: value,
        });
        applyCurlResult(res);
        return;
      } catch {
        setCurlInitialText(value);
        setCurlModalOpen(true);
        return;
      }
    }
    setUrl(value);
    setProbeError(null);
    setSubmitError(null);
  };

  const handleProbe = async () => {
    if (!url.trim()) {
      setProbeError("请先输入 M3U8 链接");
      return;
    }
    if (!isTauriEnv()) {
      onNotify("浏览器预览模式下无法发起后端解析，请在桌面端使用", "info");
      return;
    }
    setProbing(true);
    setProbeError(null);
    try {
      const res = await invoke<ProbeResult>("probe_m3u8", {
        url: url.trim(),
        headers,
        proxy: proxy.trim() || null,
        timeoutSecs,
        insecure,
        includeDefaultUa,
        baseUrl: baseUrl.trim() || null,
      });
      setProbe(res);
      if (res.is_master && res.variants.length > 0) {
        const best = res.variants.reduce((a, b) => (b.bandwidth > a.bandwidth ? b : a));
        setSelectedVariant(best.index);
      } else {
        setSelectedVariant(null);
      }
      if (!filename.trim()) {
        setFilename(res.suggested_filename);
      }
      onNotify("播放列表解析完成", "success");
    } catch (e) {
      setProbe(null);
      setProbeError(String(e));
    } finally {
      setProbing(false);
    }
  };

  const handleChooseDir = async () => {
    if (!isTauriEnv()) {
      onNotify("浏览器预览模式下无法打开系统目录选择器", "info");
      return;
    }
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: outputDir || undefined,
        title: "选择视频保存目录",
      });
      if (typeof selected === "string" && selected) {
        setOutputDir(selected);
      }
    } catch (e) {
      setSubmitError(`选择目录失败: ${String(e)}`);
    }
  };

  const handleStart = async () => {
    setSubmitError(null);
    if (!url.trim()) {
      setSubmitError("请输入 M3U8 链接");
      return;
    }
    if (!outputDir.trim()) {
      setSubmitError("请选择保存目录");
      return;
    }
    if (!isTauriEnv()) {
      onNotify("浏览器预览模式下无法发起实际下载，请在桌面端运行", "info");
      return;
    }
    setSubmitting(true);
    try {
      const req: DownloadRequest = {
        url: url.trim(),
        output_dir: outputDir.trim(),
        filename: filename.trim(),
        headers,
        key_headers: keyHeaders,
        workers: Math.max(1, Math.min(64, Number(workers) || 8)),
        retries: Math.max(0, Math.min(20, Number(retries) || 3)),
        timeout_secs: Math.max(5, Math.min(180, Number(timeoutSecs) || 25)),
        proxy: proxy.trim() || null,
        insecure,
        variant_index: selectedVariant,
        use_ffmpeg: useFfmpeg,
        resume,
        download_audio_track: downloadAudioTrack,
        include_default_ua: includeDefaultUa,
        base_url: baseUrl.trim() || null,
      };
      const task = await invoke<TaskSnapshot>("start_download", { request: req });
      onTaskCreated(task);
      onNotify(`已创建任务: ${task.filename}`, "success");
    } catch (e) {
      setSubmitError(String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const probeParts: string[] = [];
  if (probe) {
    if (probe.is_master) {
      probeParts.push(`Master 播放列表 (${probe.variants.length} 档清晰度)`);
    } else {
      probeParts.push(`${probe.segment_count} 个分片`);
      if (probe.total_duration_secs > 0) {
        probeParts.push(`时长 ${formatDuration(probe.total_duration_secs)}`);
      }
    }
    if (probe.has_init_map) probeParts.push("fMP4 Init");
    if (!probe.is_master && !probe.is_endlist) probeParts.push("直播流");
  }

  return (
    <div className="task-modal-composer">
      <div className="task-modal-body">
        <section className="composer-section">
          <div className="section-heading-row">
            <h3 className="section-heading">播放列表地址</h3>
            <button
              type="button"
              className="btn-link"
              style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
              onClick={() => {
                setCurlInitialText("");
                setCurlModalOpen(true);
              }}
            >
              <Terminal size={13} />
              导入 cURL
            </button>
          </div>

          <div className="input-row">
            <input
              type="text"
              className="mono"
              placeholder="https://example.com/playlist.m3u8"
              value={url}
              onChange={(e) => void handleUrlChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleProbe();
              }}
              autoFocus
            />
            <button type="button" className="btn" onClick={() => void handleProbe()} disabled={probing}>
              {probing ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
              解析
            </button>
          </div>

          {probeError && (
            <div className="alert error item-enter">
              <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{probeError}</span>
            </div>
          )}

          {probe && (
            <div className="probe-summary item-enter">
              <div className="probe-meta-line tabular">
                {probeParts.map((part, idx) => (
                  <span key={part} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {idx > 0 && <span className="probe-meta-sep">·</span>}
                    <span>{part}</span>
                  </span>
                ))}
                {probe.is_encrypted && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--warning)" }}>
                    <span className="probe-meta-sep">·</span>
                    <Lock size={12} />
                    {probe.encryption_method || "已加密"}
                  </span>
                )}
              </div>

              {probe.is_master && probe.variants.length > 0 && (
                <div className="field">
                  <span className="field-label">清晰度</span>
                  <select
                    value={selectedVariant ?? ""}
                    onChange={(e) =>
                      setSelectedVariant(e.target.value === "" ? null : Number(e.target.value))
                    }
                  >
                    {probe.variants.map((v) => (
                      <option key={v.index} value={v.index}>
                        {v.resolution || `Variant #${v.index}`} · {formatBitrate(v.bandwidth)}
                        {v.audio_track ? ` · 音轨 ${v.audio_track.name}` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </section>

        <HeaderEditor
          headers={headers}
          onChangeHeaders={setHeaders}
          keyHeaders={keyHeaders}
          onChangeKeyHeaders={setKeyHeaders}
          defaultUserAgent={appEnv?.default_user_agent ?? ""}
          profiles={profiles}
          onApplyProfile={applyProfileInline}
          onSaveAsPreset={() => onSaveAsPreset(headers, keyHeaders)}
        />

        <section className="composer-section">
          <h3 className="section-heading">输出位置</h3>
          <div className="task-modal-output-grid">
            <div className="field">
              <span className="field-label">文件名</span>
              <input
                type="text"
                className="mono"
                placeholder="留空自动从链接生成 (.mp4)"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
              />
            </div>
            <div className="field">
              <span className="field-label">保存目录</span>
              <div className="input-row">
                <input
                  type="text"
                  className="mono"
                  value={outputDir}
                  placeholder="默认读取设置中的保存目录"
                  onChange={(e) => setOutputDir(e.target.value)}
                />
                <button type="button" className="btn" onClick={() => void handleChooseDir()}>
                  浏览
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="composer-section">
          <button
            type="button"
            className="accordion-trigger"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((prev) => !prev)}
          >
            <span className="section-heading">本次覆盖参数</span>
            <ChevronDown
              size={16}
              color="var(--text-subtle)"
              className={`accordion-chevron ${showAdvanced ? "open" : ""}`}
            />
          </button>

          <div className={`accordion-panel ${showAdvanced ? "open" : ""}`}>
            <div className="accordion-inner">
              <div className="field-grid-3">
                <div className="field">
                  <span className="field-label">并发数</span>
                  <input
                    type="number"
                    className="tabular"
                    min={1}
                    max={64}
                    value={workers}
                    onChange={(e) => setWorkers(Number(e.target.value))}
                  />
                </div>
                <div className="field">
                  <span className="field-label">重试次数</span>
                  <input
                    type="number"
                    className="tabular"
                    min={0}
                    max={20}
                    value={retries}
                    onChange={(e) => setRetries(Number(e.target.value))}
                  />
                </div>
                <div className="field">
                  <span className="field-label">超时 (秒)</span>
                  <input
                    type="number"
                    className="tabular"
                    min={5}
                    max={180}
                    value={timeoutSecs}
                    onChange={(e) => setTimeoutSecs(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="field-grid-2">
                <div className="field">
                  <span className="field-label">代理地址</span>
                  <input
                    type="text"
                    className="mono"
                    placeholder="http://127.0.0.1:7890"
                    value={proxy}
                    onChange={(e) => setProxy(e.target.value)}
                  />
                </div>
                <div className="field">
                  <span className="field-label">Base URL (本地列表)</span>
                  <input
                    type="text"
                    className="mono"
                    placeholder="https://cdn.example.com/"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                  />
                </div>
              </div>

              <div className="override-switches">
                <ToggleSwitch
                  checked={useFfmpeg}
                  onChange={setUseFfmpeg}
                  label="FFmpeg 无损封装 MP4"
                />
                <ToggleSwitch
                  checked={resume}
                  onChange={setResume}
                  label="启用断点续传"
                />
                <ToggleSwitch
                  checked={downloadAudioTrack}
                  onChange={setDownloadAudioTrack}
                  label="下载并混流独立音轨"
                />
                <ToggleSwitch
                  checked={includeDefaultUa}
                  onChange={setIncludeDefaultUa}
                  label="默认附带浏览器 UA"
                />
                <ToggleSwitch
                  checked={insecure}
                  onChange={setInsecure}
                  label="忽略 TLS 证书校验"
                />
              </div>
            </div>
          </div>
        </section>
      </div>

      <div className="task-modal-footer">
        {submitError && (
          <div className="alert error item-enter" style={{ width: "100%" }}>
            <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{submitError}</span>
          </div>
        )}
        <div className="task-modal-footer-actions">
          {onCancel && (
            <button type="button" className="btn" onClick={onCancel}>
              取消
            </button>
          )}
          <button
            type="button"
            className="btn-primary task-modal-submit"
            onClick={() => void handleStart()}
            disabled={submitting || !url.trim()}
          >
            {submitting ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
            创建并开始下载
          </button>
        </div>
      </div>

      {curlModalOpen && (
        <CurlImportModal
          initialText={curlInitialText}
          onClose={() => setCurlModalOpen(false)}
          onApply={applyCurlResult}
        />
      )}
    </div>
  );
}
