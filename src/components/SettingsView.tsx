import { open } from "@tauri-apps/plugin-dialog";
import { AlertCircle, Download, RefreshCw, RotateCcw, Sparkles } from "lucide-react";
import type { AppEnv, AppSettings, UpdateState } from "../types";
import { DEFAULT_SETTINGS } from "../store";
import { SegmentedControl } from "./SegmentedControl";
import { ToggleSwitch } from "./ToggleSwitch";

interface Props {
  settings: AppSettings;
  onChangeSettings: (next: AppSettings) => void;
  appEnv: AppEnv | null;
  theme: "light" | "dark";
  onChangeTheme: (theme: "light" | "dark") => void;
  updateState: UpdateState;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
  onNotify: (text: string, tone?: "info" | "success" | "error") => void;
}

const isTauriEnv = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
}

function formatCheckTime(ts: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `上次检查 ${hh}:${mm}`;
}

export function SettingsView({
  settings,
  onChangeSettings,
  appEnv,
  theme,
  onChangeTheme,
  updateState,
  onCheckUpdate,
  onInstallUpdate,
  onNotify,
}: Props) {
  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    onChangeSettings({ ...settings, [key]: value });
  };

  const handlePickDefaultDir = async () => {
    if (!isTauriEnv()) {
      onNotify("浏览器预览模式下无法打开系统目录选择器", "info");
      return;
    }
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: settings.defaultOutputDir || appEnv?.default_download_dir || undefined,
        title: "选择默认保存目录",
      });
      if (typeof selected === "string" && selected) {
        update("defaultOutputDir", selected);
        onNotify("已更新默认保存目录", "success");
      }
    } catch (e) {
      onNotify(`选择目录失败: ${String(e)}`, "error");
    }
  };

  const handleReset = () => {
    onChangeSettings({
      ...DEFAULT_SETTINGS,
      defaultOutputDir: appEnv?.default_download_dir ?? "",
    });
    onNotify("已恢复默认设置", "info");
  };

  return (
    <div className="stage-full view-enter">
      <div className="settings-scroll">
        <div className="settings-container">
          <div className="settings-header-row">
            <h2 className="stage-title">设置</h2>
            <button type="button" className="btn btn-ghost" onClick={handleReset}>
              <RotateCcw size={13} />
              恢复默认
            </button>
          </div>

          <section className="settings-group">
            <h3 className="settings-group-title">外观</h3>
            <div className="settings-card">
              <div className="settings-row">
                <div className="switch-text">
                  <span className="switch-label">界面主题</span>
                  <span className="switch-desc">选择适合当前光线的浅色或深色外观</span>
                </div>
                <SegmentedControl<"light" | "dark">
                  compact
                  value={theme}
                  onChange={onChangeTheme}
                  ariaLabel="界面主题切换"
                  options={[
                    { value: "light", label: "浅色" },
                    { value: "dark", label: "深色" },
                  ]}
                />
              </div>
            </div>
          </section>

          <section className="settings-group">
            <h3 className="settings-group-title">下载与封装</h3>
            <div className="settings-card">
              <div className="settings-row settings-row-stack">
                <span className="switch-label">默认保存目录</span>
                <div className="input-row">
                  <input
                    type="text"
                    className="mono"
                    value={settings.defaultOutputDir || appEnv?.default_download_dir || ""}
                    placeholder="留空时自动使用系统下载目录"
                    onChange={(e) => update("defaultOutputDir", e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void handlePickDefaultDir()}
                  >
                    浏览
                  </button>
                </div>
              </div>

              <div className="settings-row">
                <div className="switch-text">
                  <span className="switch-label">FFmpeg 组件</span>
                  <span className="switch-desc mono">
                    {appEnv?.ffmpeg_path || (appEnv?.ffmpeg_available === false ? "未检测到 FFmpeg，将回退为 TS 拼接" : "运行桌面端时自动探测")}
                  </span>
                </div>
                <span className={`env-indicator ${appEnv?.ffmpeg_available === false ? "warn" : "ok"}`}>
                  <span className="env-dot" />
                  {appEnv?.ffmpeg_available === false ? "未就绪" : "已就绪"}
                </span>
              </div>

              <ToggleSwitch
                checked={settings.useFfmpeg}
                onChange={(v) => update("useFfmpeg", v)}
                label="FFmpeg 无损封装 MP4"
                description="自动将 TS 分片无损重封装为带 faststart 的 MP4 文件"
              />
              <ToggleSwitch
                checked={settings.downloadAudioTrack}
                onChange={(v) => update("downloadAudioTrack", v)}
                label="自动混流独立音轨"
                description="解析到 #EXT-X-MEDIA 音轨时自动下载并与视频合并"
              />
              <ToggleSwitch
                checked={settings.resume}
                onChange={(v) => update("resume", v)}
                label="默认启用断点续传"
                description="取消或失败后保留已完成分片，重试时自动跳过"
              />
            </div>
          </section>

          <section className="settings-group">
            <h3 className="settings-group-title">网络与并发</h3>
            <div className="settings-card">
              <div className="field-grid-3">
                <div className="field">
                  <span className="field-label">默认并发数</span>
                  <input
                    type="number"
                    className="tabular"
                    min={1}
                    max={64}
                    value={settings.workers}
                    onChange={(e) => update("workers", Number(e.target.value) || 8)}
                  />
                </div>
                <div className="field">
                  <span className="field-label">失败重试次数</span>
                  <input
                    type="number"
                    className="tabular"
                    min={0}
                    max={20}
                    value={settings.retries}
                    onChange={(e) => update("retries", Number(e.target.value) || 0)}
                  />
                </div>
                <div className="field">
                  <span className="field-label">请求超时 (秒)</span>
                  <input
                    type="number"
                    className="tabular"
                    min={5}
                    max={180}
                    value={settings.timeoutSecs}
                    onChange={(e) => update("timeoutSecs", Number(e.target.value) || 25)}
                  />
                </div>
              </div>

              <div className="field">
                <span className="field-label">全局代理地址 (可选)</span>
                <input
                  type="text"
                  className="mono"
                  placeholder="http://127.0.0.1:7890"
                  value={settings.proxy}
                  onChange={(e) => update("proxy", e.target.value)}
                />
              </div>

              <ToggleSwitch
                checked={settings.includeDefaultUa}
                onChange={(v) => update("includeDefaultUa", v)}
                label="默认附带桌面浏览器 UA"
                description="未手动指定 User-Agent 时自动使用 Chrome 桌面端标识"
              />
              <ToggleSwitch
                checked={settings.insecure}
                onChange={(v) => update("insecure", v)}
                label="忽略 TLS 证书校验"
                description="仅建议在自签名测试环境中使用"
              />
            </div>
          </section>

          <section className="settings-group">
            <h3 className="settings-group-title">软件更新</h3>
            <div className="settings-card">
              <div className="settings-row">
                <div className="switch-text">
                  <span className="switch-label">
                    当前版本{" "}
                    <span className="mono tabular">v{updateState.currentVersion}</span>
                  </span>
                  <span className="switch-desc">
                    {updateState.status === "checking" && "正在检查新版本..."}
                    {updateState.status === "up-to-date" &&
                      `当前已是最新版本${updateState.lastCheckedAt ? ` · ${formatCheckTime(updateState.lastCheckedAt)}` : ""}`}
                    {updateState.status === "available" &&
                      `发现新版本 v${updateState.latestVersion ?? ""}`}
                    {updateState.status === "downloading" && "正在下载更新包..."}
                    {updateState.status === "ready" && "更新已就绪，即将重启应用"}
                    {updateState.status === "error" && "检查或下载更新时出现错误"}
                    {updateState.status === "idle" &&
                      (isTauriEnv()
                        ? "通过 GitHub Releases 自动检查签名更新"
                        : "桌面端支持通过 GitHub Releases 自动检查签名更新")}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={
                    updateState.status === "checking" ||
                    updateState.status === "downloading"
                  }
                  onClick={onCheckUpdate}
                >
                  <RefreshCw
                    size={13}
                    className={updateState.status === "checking" ? "spin" : undefined}
                  />
                  {updateState.status === "checking" ? "检查中..." : "检查更新"}
                </button>
              </div>

              {(updateState.status === "available" ||
                updateState.status === "downloading" ||
                updateState.status === "ready") && (
                <div className="update-banner">
                  <div className="update-banner-head">
                    <div className="update-version-badge">
                      <Sparkles size={14} />
                      <span>
                        新版本{" "}
                        <strong className="mono tabular">
                          v{updateState.latestVersion}
                        </strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn-primary-inline"
                      disabled={
                        updateState.status === "downloading" ||
                        updateState.status === "ready"
                      }
                      onClick={onInstallUpdate}
                    >
                      <Download size={13} />
                      <span>
                        {updateState.status === "downloading"
                          ? "下载中..."
                          : updateState.status === "ready"
                            ? "即将重启..."
                            : "立即更新并重启"}
                      </span>
                    </button>
                  </div>

                  {updateState.releaseNotes && (
                    <div className="update-notes">{updateState.releaseNotes}</div>
                  )}

                  {(updateState.status === "downloading" ||
                    updateState.status === "ready") && (
                    <div className="update-progress">
                      <div className="progress-track">
                        <div
                          className="progress-fill downloading"
                          style={{
                            width: `${Math.max(
                              updateState.status === "ready" ? 100 : 4,
                              Math.round(updateState.progress)
                            )}%`,
                          }}
                        />
                      </div>
                      <div className="update-progress-meta tabular">
                        <span>
                          {formatBytesShort(updateState.downloadedBytes)}
                          {updateState.totalBytes
                            ? ` / ${formatBytesShort(updateState.totalBytes)}`
                            : ""}
                        </span>
                        <span>{Math.round(updateState.progress)}%</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {updateState.status === "error" && updateState.error && (
                <div className="alert error">
                  <AlertCircle size={14} />
                  <span>{updateState.error}</span>
                </div>
              )}

              <ToggleSwitch
                checked={settings.autoCheckUpdate}
                onChange={(v) => update("autoCheckUpdate", v)}
                label="启动时自动检查更新"
                description="打开应用后在后台静默检查是否有新版本发布"
              />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
