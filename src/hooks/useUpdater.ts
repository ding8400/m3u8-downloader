import { useCallback, useEffect, useRef, useState } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import type { UpdateState } from "../types";

const isTauriEnv = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

interface UseUpdaterOptions {
  currentVersion: string;
  autoCheckUpdate: boolean;
  onNotify: (text: string, tone?: "info" | "success" | "error") => void;
}

export function useUpdater({
  currentVersion,
  autoCheckUpdate,
  onNotify,
}: UseUpdaterOptions) {
  const updateRef = useRef<Update | null>(null);
  const autoCheckedRef = useRef(false);

  const [updateState, setUpdateState] = useState<UpdateState>({
    status: "idle",
    currentVersion,
    latestVersion: null,
    releaseDate: null,
    releaseNotes: null,
    downloadedBytes: 0,
    totalBytes: null,
    progress: 0,
    error: null,
    lastCheckedAt: null,
  });

  useEffect(() => {
    setUpdateState((prev) =>
      prev.currentVersion === currentVersion ? prev : { ...prev, currentVersion }
    );
  }, [currentVersion]);

  const checkForUpdate = useCallback(
    async (silent = false) => {
      if (!isTauriEnv()) {
        if (!silent) {
          onNotify("浏览器预览模式下无法检查桌面端更新", "info");
        }
        return;
      }

      setUpdateState((prev) => ({
        ...prev,
        status: "checking",
        error: null,
      }));

      try {
        const { check } = await import("@tauri-apps/plugin-updater");
        const update = await check();
        const checkedAt = Date.now();

        if (update) {
          updateRef.current = update;
          setUpdateState((prev) => ({
            ...prev,
            status: "available",
            latestVersion: update.version,
            releaseDate: update.date ?? null,
            releaseNotes: update.body ?? null,
            downloadedBytes: 0,
            totalBytes: null,
            progress: 0,
            error: null,
            lastCheckedAt: checkedAt,
          }));
          onNotify(`发现新版本 v${update.version}`, "info");
        } else {
          updateRef.current = null;
          setUpdateState((prev) => ({
            ...prev,
            status: "up-to-date",
            latestVersion: null,
            releaseDate: null,
            releaseNotes: null,
            downloadedBytes: 0,
            totalBytes: null,
            progress: 0,
            error: null,
            lastCheckedAt: checkedAt,
          }));
          if (!silent) {
            onNotify("当前已是最新版本", "success");
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setUpdateState((prev) => ({
          ...prev,
          status: "error",
          error: message,
          lastCheckedAt: Date.now(),
        }));
        if (!silent) {
          onNotify(`检查更新失败: ${message}`, "error");
        }
      }
    },
    [onNotify]
  );

  const installUpdate = useCallback(async () => {
    if (!isTauriEnv()) {
      onNotify("浏览器预览模式下无法安装更新", "info");
      return;
    }

    const update = updateRef.current;
    if (!update) {
      await checkForUpdate(false);
      return;
    }

    let downloaded = 0;
    let total: number | null = null;

    setUpdateState((prev) => ({
      ...prev,
      status: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      progress: 0,
      error: null,
    }));

    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? null;
          setUpdateState((prev) => ({
            ...prev,
            status: "downloading",
            totalBytes: total,
            downloadedBytes: 0,
            progress: 0,
          }));
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          const pct =
            total && total > 0 ? Math.min(100, (downloaded / total) * 100) : 0;
          setUpdateState((prev) => ({
            ...prev,
            status: "downloading",
            downloadedBytes: downloaded,
            totalBytes: total,
            progress: pct,
          }));
        } else if (event.event === "Finished") {
          setUpdateState((prev) => ({
            ...prev,
            status: "ready",
            progress: 100,
          }));
        }
      });

      setUpdateState((prev) => ({
        ...prev,
        status: "ready",
        progress: 100,
      }));
      onNotify("更新已下载，正在重启应用...", "success");

      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setUpdateState((prev) => ({
        ...prev,
        status: "error",
        error: message,
      }));
      onNotify(`下载或安装更新失败: ${message}`, "error");
    }
  }, [checkForUpdate, onNotify]);

  useEffect(() => {
    if (!isTauriEnv() || !autoCheckUpdate || autoCheckedRef.current) return;
    autoCheckedRef.current = true;
    const timer = window.setTimeout(() => {
      void checkForUpdate(true);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [autoCheckUpdate, checkForUpdate]);

  return { updateState, checkForUpdate, installUpdate };
}
