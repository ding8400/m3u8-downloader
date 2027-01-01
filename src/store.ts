import type {
  AppSettings,
  HeaderProfile,
  ProgressVisualMode,
  TaskSnapshot,
} from "./types";

const SETTINGS_KEY = "m3u8-app-settings-v1";
const PROFILES_KEY = "m3u8-header-profiles-v1";
const HISTORY_KEY = "m3u8-task-history-v1";

const VALID_VISUAL_MODES: ProgressVisualMode[] = [
  "segments",
  "heatmap",
  "sparkline",
  "bar",
];

export const DEFAULT_SETTINGS: AppSettings = {
  defaultOutputDir: "",
  workers: 8,
  retries: 3,
  timeoutSecs: 25,
  proxy: "",
  useFfmpeg: true,
  resume: true,
  downloadAudioTrack: true,
  includeDefaultUa: true,
  insecure: false,
  autoCheckUpdate: true,
  progressVisualMode: "segments",
};

export const STARTER_PROFILES: HeaderProfile[] = [
  {
    id: "preset-anti-hotlink",
    name: "通用防盗链",
    headers: [
      { key: "Referer", value: "https://example.com/", enabled: true },
      { key: "Origin", value: "https://example.com", enabled: true },
    ],
    keyHeaders: [],
    updatedAt: 1700000000000,
  },
  {
    id: "preset-auth-api",
    name: "鉴权接口",
    headers: [
      { key: "Authorization", value: "Bearer YOUR_TOKEN", enabled: true },
      { key: "Cookie", value: "sid=YOUR_SESSION", enabled: true },
    ],
    keyHeaders: [{ key: "X-Key-Auth", value: "KEY_TOKEN", enabled: true }],
    updatedAt: 1700000000001,
  },
];

export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const mode =
      parsed.progressVisualMode && VALID_VISUAL_MODES.includes(parsed.progressVisualMode)
        ? parsed.progressVisualMode
        : DEFAULT_SETTINGS.progressVisualMode;

    return {
      defaultOutputDir:
        typeof parsed.defaultOutputDir === "string"
          ? parsed.defaultOutputDir
          : DEFAULT_SETTINGS.defaultOutputDir,
      workers: clampInt(parsed.workers, 1, 64, DEFAULT_SETTINGS.workers),
      retries: clampInt(parsed.retries, 0, 20, DEFAULT_SETTINGS.retries),
      timeoutSecs: clampInt(parsed.timeoutSecs, 5, 180, DEFAULT_SETTINGS.timeoutSecs),
      proxy: typeof parsed.proxy === "string" ? parsed.proxy : "",
      useFfmpeg:
        typeof parsed.useFfmpeg === "boolean"
          ? parsed.useFfmpeg
          : DEFAULT_SETTINGS.useFfmpeg,
      resume:
        typeof parsed.resume === "boolean" ? parsed.resume : DEFAULT_SETTINGS.resume,
      downloadAudioTrack:
        typeof parsed.downloadAudioTrack === "boolean"
          ? parsed.downloadAudioTrack
          : DEFAULT_SETTINGS.downloadAudioTrack,
      includeDefaultUa:
        typeof parsed.includeDefaultUa === "boolean"
          ? parsed.includeDefaultUa
          : DEFAULT_SETTINGS.includeDefaultUa,
      insecure:
        typeof parsed.insecure === "boolean"
          ? parsed.insecure
          : DEFAULT_SETTINGS.insecure,
      autoCheckUpdate:
        typeof parsed.autoCheckUpdate === "boolean"
          ? parsed.autoCheckUpdate
          : DEFAULT_SETTINGS.autoCheckUpdate,
      progressVisualMode: mode,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota or privacy mode errors
  }
}

export function loadProfiles(): HeaderProfile[] {
  try {
    const raw = window.localStorage.getItem(PROFILES_KEY);
    if (!raw) return STARTER_PROFILES.map((p) => ({ ...p }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return STARTER_PROFILES.map((p) => ({ ...p }));
    return parsed;
  } catch {
    return STARTER_PROFILES.map((p) => ({ ...p }));
  }
}

export function saveProfiles(profiles: HeaderProfile[]): void {
  try {
    window.localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    // ignore storage errors
  }
}

export function loadTaskHistory(): TaskSnapshot[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t): t is TaskSnapshot =>
        t &&
        typeof t.id === "string" &&
        typeof t.url === "string" &&
        (t.status === "completed" || t.status === "failed" || t.status === "cancelled")
    );
  } catch {
    return [];
  }
}

export function saveTaskHistory(tasks: TaskSnapshot[]): void {
  try {
    const persisted = tasks
      .filter(
        (t) => t.status === "completed" || t.status === "failed" || t.status === "cancelled"
      )
      .slice(0, 60);
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(persisted));
  } catch {
    // ignore storage errors
  }
}

export function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}
