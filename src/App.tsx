import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppEnv,
  AppSettings,
  AppView,
  HeaderEntry,
  HeaderProfile,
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
import { TaskComposer } from "./components/TaskComposer";
import { TaskList } from "./components/TaskList";
import { PresetsView } from "./components/PresetsView";
import { SettingsView } from "./components/SettingsView";
import { ToastStack } from "./components/Toast";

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

export default function App() {
  const [appEnv, setAppEnv] = useState<AppEnv | null>(null);
  const [activeView, setActiveView] = useState<AppView>("downloads");
  const [theme, setTheme] = useState<"light" | "dark">(detectInitialTheme);
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [profiles, setProfiles] = useState<HeaderProfile[]>(loadProfiles);
  const [tasks, setTasks] = useState<TaskSnapshot[]>(loadTaskHistory);
  const [pendingPreset, setPendingPreset] = useState<HeaderProfile | null>(null);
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
    saveTaskHistory(tasks);
  }, [tasks]);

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

  const activeDownloadCount = tasks.filter((t) =>
    ["pending", "parsing", "downloading", "merging"].includes(t.status)
  ).length;

  const handleTaskCreated = useCallback((task: TaskSnapshot) => {
    setTasks((prev) => {
      if (prev.some((t) => t.id === task.id)) return prev;
      return [task, ...prev];
    });
  }, []);

  const handleRemoveTask = useCallback((id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleClearCompleted = useCallback(async () => {
    const completed = tasks.filter((t) => t.status === "completed");
    if (isTauriEnv()) {
      for (const t of completed) {
        await invoke("remove_task", { id: t.id }).catch(() => {});
      }
    }
    setTasks((prev) => prev.filter((t) => t.status !== "completed"));
    notify(`已清理 ${completed.length} 条已完成任务`, "info");
  }, [tasks, notify]);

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
      setPendingPreset(profile);
      setActiveView("downloads");
      notify(`已套用预设「${profile.name}」`, "success");
    },
    [notify]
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

  const handleConsumePendingPreset = useCallback(() => {
    setPendingPreset(null);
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
        ffmpegAvailable={appEnv?.ffmpeg_available ?? true}
        ffmpegPath={appEnv?.ffmpeg_path ?? null}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {activeView === "downloads" && (
        <main className="workspace view-enter">
          <TaskComposer
            appEnv={appEnv}
            settings={settings}
            profiles={profiles}
            pendingPreset={pendingPreset}
            onConsumePendingPreset={handleConsumePendingPreset}
            onSaveAsPreset={handleSaveAsPreset}
            onTaskCreated={handleTaskCreated}
            onNotify={notify}
          />
          <TaskList
            tasks={tasks}
            onRemoveTask={handleRemoveTask}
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
            onNotify={notify}
          />
        </main>
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
