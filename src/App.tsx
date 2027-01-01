import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppEnv,
  AppSettings,
  AppView,
  CurlParseResult,
  HeaderEntry,
  HeaderProfile,
  ProgressVisualMode,
  TaskDraft,
  TaskSnapshot,
  ToastMessage,
} from "./types";
import {
  createId,
  loadProfiles,
  loadSettings,
  loadTaskHistory,
  saveProfiles,
  saveSettings,
  saveTaskHistory,
} from "./store";
import { WindowTitlebar } from "./components/WindowTitlebar";
import { TaskDrawer } from "./components/TaskDrawer";
import { TaskList } from "./components/TaskList";
import { PresetsView } from "./components/PresetsView";
import { SettingsView } from "./components/SettingsView";
import { CurlImportModal } from "./components/CurlImportModal";
import { ToastStack } from "./components/Toast";
import { useUpdater } from "./hooks/useUpdater";

const isTauriEnv = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function detectInitialTheme(): "light" | "dark" {
  if (!isTauriEnv()) {
    const param = new URLSearchParams(window.location.search).get("previewTheme");
    if (param === "dark" || param === "light") return param;
  }
  try {
    const saved = window.localStorage.getItem("m3u8-theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // ignore storage errors
  }
  return "light";
}

function detectBrowserPlatform(): string {
  const param = new URLSearchParams(window.location.search).get("previewOs");
  if (param === "windows" || param === "macos" || param === "linux") {
    return param;
  }
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("win")) return "windows";
  return "macos";
}

function buildPreviewDemoTasks(): TaskSnapshot[] {
  const demoBuckets = [
    4, 4, 3, 4, 3, 2, 4, 4, 3, 3, 4, 4, 3, 2, 4, 3, 4, 4, 3, 4,
    3, 4, 4, 2, 3, 4, 4, 3, 3, 4, 2, 4, 3, 4, 1, 1, 1, 1, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ];
  const now = Date.now();
  return [
    {
      id: "demo-active-1",
      url: "https://cdn.example.com/live/4k-keynote/master.m3u8?token=demo9876",
      output_path: "/Users/ding/Downloads/apple-keynote-2027-4k.mp4",
      filename: "apple-keynote-2027-4k.mp4",
      status: "downloading",
      message: "正在下载分片 34/56",
      error: null,
      completed_segments: 34,
      total_segments: 56,
      downloaded_bytes: 182 * 1024 * 1024,
      speed_bps: 14.8 * 1024 * 1024,
      eta_secs: 18,
      progress: 60.7,
      header_count: 3,
      headers: [
        { key: "Referer", value: "https://events.example.com/", enabled: true },
        { key: "Origin", value: "https://events.example.com", enabled: true },
        { key: "X-Auth-Token", value: "Bearer eyJ...demo", enabled: true },
      ],
      concurrency: 8,
      active_workers: 4,
      failed_segments: 0,
      segment_buckets: demoBuckets,
      speed_history: [
        4.2e6, 6.8e6, 9.1e6, 11.4e6, 10.2e6, 13.5e6, 16.1e6, 14.3e6,
        15.8e6, 17.4e6, 13.9e6, 14.7e6, 16.9e6, 15.2e6, 14.8e6,
      ],
      created_at_ms: now - 1000,
      is_encrypted: true,
    },
    {
      id: "demo-done-2",
      url: "https://media.example.com/courses/rust-async/index.m3u8",
      output_path: "/Users/ding/Downloads/rust-async-ep03.mp4",
      filename: "rust-async-ep03.mp4",
      status: "completed",
      message: "下载完成",
      error: null,
      completed_segments: 48,
      total_segments: 48,
      downloaded_bytes: 94.6 * 1024 * 1024,
      speed_bps: 0,
      eta_secs: null,
      progress: 100,
      header_count: 2,
      headers: [
        { key: "Referer", value: "https://courses.example.com/", enabled: true },
        { key: "Cookie", value: "session=xyz123", enabled: true },
      ],
      concurrency: 8,
      active_workers: 0,
      failed_segments: 0,
      segment_buckets: Array.from({ length: 48 }, (_, i) =>
        i % 5 === 0 ? 2 : i % 3 === 0 ? 3 : 4
      ),
      speed_history: [5.1e6, 8.9e6, 12.2e6, 11.0e6, 13.8e6, 12.4e6, 9.8e6],
      created_at_ms: now - 60000,
      is_encrypted: false,
    },
    {
      id: "demo-fail-3",
      url: "https://secure.example.com/protected/stream.m3u8",
      output_path: "/Users/ding/Downloads/protected-lecture.mp4",
      filename: "protected-lecture.mp4",
      status: "failed",
      message: "下载失败",
      error: "HTTP 403 访问密钥被拒绝 — 请检查自定义请求头（Referer / Cookie / 密钥请求头）",
      completed_segments: 12,
      total_segments: 40,
      downloaded_bytes: 28.4 * 1024 * 1024,
      speed_bps: 0,
      eta_secs: null,
      progress: 30.0,
      header_count: 1,
      headers: [{ key: "Referer", value: "https://secure.example.com/", enabled: true }],
      concurrency: 8,
      active_workers: 0,
      failed_segments: 2,
      segment_buckets: [
        ...Array.from({ length: 12 }, () => 3),
        5,
        5,
        ...Array.from({ length: 26 }, () => 0),
      ],
      speed_history: [3.2e6, 5.4e6, 4.9e6, 2.1e6, 0],
      created_at_ms: now - 120000,
      is_encrypted: true,
    },
  ];
}

function loadInitialTasks(): TaskSnapshot[] {
  if (!isTauriEnv()) {
    const param = new URLSearchParams(window.location.search).get("previewDemo");
    if (param === "1") return buildPreviewDemoTasks();
  }
  return loadTaskHistory();
}

export default function App() {
  const [appEnv, setAppEnv] = useState<AppEnv | null>(null);
  const [activeView, setActiveView] = useState<AppView>("downloads");
  const [theme, setTheme] = useState<"light" | "dark">(detectInitialTheme);
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [profiles, setProfiles] = useState<HeaderProfile[]>(loadProfiles);
  const [tasks, setTasks] = useState<TaskSnapshot[]>(loadInitialTasks);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerDraft, setDrawerDraft] = useState<TaskDraft | null>(null);
  const [curlQuickOpen, setCurlQuickOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback(
    (text: string, tone: "info" | "success" | "error" = "info") => {
      const id = createId("toast");
      setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 2800);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      window.localStorage.setItem("m3u8-theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveProfiles(profiles);
  }, [profiles]);

  useEffect(() => {
    if (isTauriEnv() || new URLSearchParams(window.location.search).get("previewDemo") !== "1") {
      saveTaskHistory(tasks);
    }
  }, [tasks]);

  // Global shortcut: Cmd/Ctrl + N opens New Task Drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        const tag = (document.activeElement?.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea") return;
        e.preventDefault();
        setDrawerDraft(null);
        setActiveView("downloads");
        setDrawerOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!isTauriEnv()) return;

    invoke<AppEnv>("get_app_env").then(setAppEnv).catch(() => {});
    invoke<TaskSnapshot[]>("list_tasks")
      .then((live) => {
        setTasks((prev) => {
          const byId = new Map<string, TaskSnapshot>();
          for (const item of prev) byId.set(item.id, item);
          for (const item of live) byId.set(item.id, item);
          return Array.from(byId.values()).sort(
            (a, b) => b.created_at_ms - a.created_at_ms
          );
        });
      })
      .catch(() => {});

    let unlisten: (() => void) | undefined;
    listen<TaskSnapshot>("download-progress", (event) => {
      const snap = event.payload;
      setTasks((prev) => {
        const idx = prev.findIndex((t) => t.id === snap.id);
        if (idx >= 0) {
          const next = prev.slice();
          next[idx] = snap;
          return next;
        }
        return [snap, ...prev];
      });
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const effectivePlatform = isTauriEnv()
    ? appEnv?.platform ?? "macos"
    : detectBrowserPlatform();

  const { updateState, checkForUpdate, installUpdate } = useUpdater({
    currentVersion: appEnv?.app_version ?? "0.1.0",
    autoCheckUpdate: settings.autoCheckUpdate,
    onNotify: notify,
  });

  const hasUpdate =
    updateState.status === "available" || updateState.status === "ready";

  const activeDownloadCount = tasks.filter((t) =>
    ["pending", "parsing", "downloading", "merging"].includes(t.status)
  ).length;

  const openNewTaskDrawer = useCallback((draft: TaskDraft | null = null) => {
    setDrawerDraft(draft);
    setActiveView("downloads");
    setDrawerOpen(true);
  }, []);

  const handleTaskCreated = useCallback((task: TaskSnapshot) => {
    setTasks((prev) => {
      if (prev.some((t) => t.id === task.id)) return prev;
      return [task, ...prev];
    });
  }, []);

  const handleRemoveTask = useCallback((id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleBatchDelete = useCallback(
    async (ids: string[]) => {
      if (isTauriEnv()) {
        for (const id of ids) {
          await invoke("remove_task", { id, deleteTemp: false }).catch(() => {});
        }
      }
      const idSet = new Set(ids);
      setTasks((prev) => prev.filter((t) => !idSet.has(t.id)));
      notify(`已批量删除 ${ids.length} 个任务`, "info");
    },
    [notify]
  );

  const handleCancelAll = useCallback(async () => {
    if (!isTauriEnv()) {
      notify("预览模式下已模拟暂停全部任务", "info");
      return;
    }
    try {
      const count = await invoke<number>("cancel_all_downloads");
      notify(count > 0 ? `已暂停 ${count} 个任务` : "当前没有进行中的任务", "info");
    } catch (e) {
      notify(String(e), "error");
    }
  }, [notify]);

  const handleRetryAll = useCallback(async () => {
    if (!isTauriEnv()) {
      notify("预览模式下已模拟重试全部任务", "info");
      return;
    }
    try {
      const count = await invoke<number>("retry_all_downloads");
      notify(count > 0 ? `已重试 ${count} 个任务` : "没有可重试的任务", "success");
    } catch (e) {
      notify(String(e), "error");
    }
  }, [notify]);

  const handleClearCompleted = useCallback(async () => {
    const completed = tasks.filter((t) => t.status === "completed");
    if (isTauriEnv()) {
      for (const t of completed) {
        await invoke("remove_task", { id: t.id, deleteTemp: false }).catch(() => {});
      }
    }
    setTasks((prev) => prev.filter((t) => t.status !== "completed"));
    notify(`已清理 ${completed.length} 条已完成任务`, "info");
  }, [tasks, notify]);

  const handleCloneTask = useCallback(
    (task: TaskSnapshot) => {
      openNewTaskDrawer({
        url: task.url,
        filename: task.filename,
        outputDir: settings.defaultOutputDir || appEnv?.default_download_dir || "",
        headers: task.headers,
        keyHeaders: task.key_headers ?? [],
        label: "编辑并新建任务",
      });
    },
    [openNewTaskDrawer, settings.defaultOutputDir, appEnv?.default_download_dir]
  );

  const handleCurlQuickApply = useCallback(
    (res: CurlParseResult) => {
      openNewTaskDrawer({
        url: res.url,
        headers: res.headers,
        keyHeaders: [],
        label: "从 cURL 创建任务",
      });
      notify(`已提取 ${res.headers.length} 条请求头，请确认后开始下载`, "success");
    },
    [openNewTaskDrawer, notify]
  );

  const handleSaveProfile = useCallback((profile: HeaderProfile) => {
    setProfiles((prev) => {
      const idx = prev.findIndex((p) => p.id === profile.id);
      if (idx >= 0) {
        const next = prev.slice();
        next[idx] = profile;
        return next;
      }
      return [profile, ...prev];
    });
  }, []);

  const handleDeleteProfile = useCallback((id: string) => {
    setProfiles((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handleApplyProfileFromView = useCallback(
    (profile: HeaderProfile) => {
      openNewTaskDrawer({
        url: "",
        headers: profile.headers,
        keyHeaders: profile.keyHeaders,
        label: `新建任务 · ${profile.name}`,
      });
      notify(`已套用预设「${profile.name}」`, "success");
    },
    [openNewTaskDrawer, notify]
  );

  const handleSaveAsPreset = useCallback(
    (headers: HeaderEntry[], keyHeaders: HeaderEntry[]) => {
      const fresh: HeaderProfile = {
        id: createId("preset"),
        name: `自定义预设 ${profiles.length + 1}`,
        headers: headers.filter((h) => h.key.trim()).map((h) => ({ ...h })),
        keyHeaders: keyHeaders.filter((h) => h.key.trim()).map((h) => ({ ...h })),
        updatedAt: Date.now(),
      };
      setProfiles((prev) => [fresh, ...prev]);
      notify(`已保存为预设「${fresh.name}」`, "success");
    },
    [profiles.length, notify]
  );

  const handleChangeVisualMode = useCallback((mode: ProgressVisualMode) => {
    setSettings((prev) => ({ ...prev, progressVisualMode: mode }));
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  };

  return (
    <div className={`app-shell ${effectivePlatform === "macos" ? "os-mac" : "os-win"}`}>
      <WindowTitlebar
        platform={effectivePlatform}
        activeView={activeView}
        onChangeView={setActiveView}
        activeDownloadCount={activeDownloadCount}
        hasUpdate={hasUpdate}
        ffmpegAvailable={appEnv?.ffmpeg_available ?? true}
        ffmpegPath={appEnv?.ffmpeg_path ?? null}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {activeView === "downloads" && (
        <main className="stage-shell">
          <TaskList
            tasks={tasks}
            visualMode={settings.progressVisualMode}
            onChangeVisualMode={handleChangeVisualMode}
            onNewTask={() => openNewTaskDrawer(null)}
            onImportCurl={() => setCurlQuickOpen(true)}
            onCloneTask={handleCloneTask}
            onRemoveTask={handleRemoveTask}
            onBatchDelete={(ids) => void handleBatchDelete(ids)}
            onCancelAll={() => void handleCancelAll()}
            onRetryAll={() => void handleRetryAll()}
            onClearCompleted={() => void handleClearCompleted()}
            onNotify={notify}
          />
        </main>
      )}

      {activeView === "presets" && (
        <main className="stage-shell">
          <PresetsView
            profiles={profiles}
            onSaveProfile={handleSaveProfile}
            onDeleteProfile={handleDeleteProfile}
            onApplyProfile={handleApplyProfileFromView}
            onNotify={notify}
          />
        </main>
      )}

      {activeView === "settings" && (
        <main className="stage-shell">
          <SettingsView
            settings={settings}
            onChangeSettings={setSettings}
            appEnv={appEnv}
            theme={theme}
            onChangeTheme={setTheme}
            updateState={updateState}
            onCheckUpdate={() => void checkForUpdate(false)}
            onInstallUpdate={() => void installUpdate()}
            onNotify={notify}
          />
        </main>
      )}

      <TaskDrawer
        open={drawerOpen}
        appEnv={appEnv}
        settings={settings}
        profiles={profiles}
        initialDraft={drawerDraft}
        onClose={() => setDrawerOpen(false)}
        onSaveAsPreset={handleSaveAsPreset}
        onTaskCreated={handleTaskCreated}
        onNotify={notify}
      />

      {curlQuickOpen && (
        <CurlImportModal
          onClose={() => setCurlQuickOpen(false)}
          onApply={handleCurlQuickApply}
        />
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
