import { useEffect, useState } from "react";
import { Sun, Moon } from "lucide-react";
import type { AppView } from "../types";
import { SegmentedControl } from "./SegmentedControl";

interface Props {
  platform: string;
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  activeDownloadCount: number;
  hasUpdate?: boolean;
  ffmpegAvailable: boolean;
  ffmpegPath: string | null;
  theme: "light" | "dark";
  onToggleTheme: () => void;
}

const isTauriEnv = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function M3U8Mark() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="brand-mark-svg"
    >
      <defs>
        <linearGradient id="m3u8MarkGrad" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1A73E8" />
          <stop offset="100%" stopColor="#06B6D4" />
        </linearGradient>
        <linearGradient id="m3u8Glass" x1="16" y1="0" x2="32" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8.5" fill="url(#m3u8MarkGrad)" />
      <path d="M13 0H23.5C28.194 0 32 3.806 32 8.5V19L13 0Z" fill="url(#m3u8Glass)" />
      <path d="M8.5 9.2L13.2 11.75L8.5 14.3V9.2Z" fill="#FFFFFF" />
      <rect x="15.5" y="10.2" width="8.5" height="3.1" rx="1.55" fill="#FFFFFF" />
      <rect x="8.5" y="16.2" width="15.5" height="3.1" rx="1.55" fill="#FFFFFF" fillOpacity="0.92" />
      <rect x="8.5" y="21.9" width="11.2" height="3.1" rx="1.55" fill="#FFFFFF" fillOpacity="0.78" />
    </svg>
  );
}

export function WindowTitlebar({
  platform,
  activeView,
  onChangeView,
  activeDownloadCount,
  hasUpdate = false,
  ffmpegAvailable,
  ffmpegPath,
  theme,
  onToggleTheme,
}: Props) {
  const isMac = platform === "macos";
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (isMac || !isTauriEnv()) return;

    let unlisten: (() => void) | undefined;
    let active = true;

    (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const win = getCurrentWindow();
        const initial = await win.isMaximized();
        if (active) setIsMaximized(initial);
        const fn = await win.onResized(async () => {
          const max = await win.isMaximized();
          if (active) setIsMaximized(max);
        });
        if (active) unlisten = fn;
        else fn();
      } catch {
        // Ignore in non-Tauri preview
      }
    })();

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [isMac]);

  const handleMinimize = async () => {
    if (!isTauriEnv()) return;
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().minimize();
    } catch {
      // ignore
    }
  };

  const handleToggleMaximize = async () => {
    if (!isTauriEnv()) {
      setIsMaximized((prev) => !prev);
      return;
    }
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      await win.toggleMaximize();
      setIsMaximized(await win.isMaximized());
    } catch {
      // ignore
    }
  };

  const handleClose = async () => {
    if (!isTauriEnv()) return;
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().close();
    } catch {
      // ignore
    }
  };

  return (
    <header
      className={`titlebar ${isMac ? "titlebar-mac" : "titlebar-win"}`}
      data-tauri-drag-region
    >
      <div className="titlebar-brand" data-tauri-drag-region>
        <M3U8Mark />
        <span className="titlebar-wordmark" data-tauri-drag-region>
          M3U8
        </span>
      </div>

      <nav className="titlebar-nav" aria-label="主导航">
        <SegmentedControl<AppView>
          compact
          value={activeView}
          onChange={onChangeView}
          ariaLabel="应用视图切换"
          options={[
            {
              value: "downloads",
              label: "下载",
              count: activeDownloadCount > 0 ? activeDownloadCount : undefined,
            },
            { value: "presets", label: "请求头预设" },
            { value: "settings", label: "设置", dot: hasUpdate },
          ]}
        />
      </nav>

      <div className="titlebar-actions">
        <div className="titlebar-controls-meta">
          <span
            className={`env-indicator ${ffmpegAvailable ? "ok" : "warn"}`}
            title={ffmpegPath || "未检测到 FFmpeg，将直接拼接 TS 分片"}
          >
            <span className="env-dot" />
            <span>{ffmpegAvailable ? "FFmpeg 就绪" : "无 FFmpeg"}</span>
          </span>

          <button
            type="button"
            className="titlebar-icon-btn"
            onClick={onToggleTheme}
            title={theme === "light" ? "切换到深色外观" : "切换到浅色外观"}
            aria-label={theme === "light" ? "切换到深色外观" : "切换到浅色外观"}
          >
            {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
          </button>
        </div>

        {!isMac && (
          <div className="win-controls">
            <button
              type="button"
              className="win-ctrl-btn"
              onClick={() => void handleMinimize()}
              title="最小化"
              aria-label="最小化"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M0 5H10" stroke="currentColor" strokeWidth="1" />
              </svg>
            </button>
            <button
              type="button"
              className="win-ctrl-btn"
              onClick={() => void handleToggleMaximize()}
              title={isMaximized ? "还原" : "最大化"}
              aria-label={isMaximized ? "还原" : "最大化"}
            >
              {isMaximized ? (
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <path d="M2.5 2.5V0.5H9.5V7.5H7.5" stroke="currentColor" strokeWidth="1" />
                  <rect x="0.5" y="2.5" width="7" height="7" stroke="currentColor" strokeWidth="1" />
                </svg>
              ) : (
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <rect x="0.5" y="0.5" width="9" height="9" stroke="currentColor" strokeWidth="1" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className="win-ctrl-btn win-ctrl-close"
              onClick={() => void handleClose()}
              title="关闭"
              aria-label="关闭"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M1 1L9 9M9 1L1 9" stroke="currentColor" strokeWidth="1.1" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
