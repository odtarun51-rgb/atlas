import { app } from "electron";
import electronUpdater, { type UpdateInfo } from "electron-updater";
import type { AppUpdate } from "@shared/types";

const { autoUpdater } = electronUpdater;

/**
 * Checks GitHub Releases for a newer Atlas and reports it. Builds are not signed with an
 * Apple Developer ID, so macOS won't let the app replace itself; users download the new DMG instead.
 */
export class AppUpdater {
  private static readonly RELEASES_URL = "https://github.com/tarunxhttps/atlas/releases/latest";
  private static readonly CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

  private available: AppUpdate | null = null;

  constructor(private readonly onAvailable: (update: AppUpdate) => void) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.on("update-available", (info: UpdateInfo) => {
      this.available = { version: info.version, downloadUrl: AppUpdater.RELEASES_URL };
      this.onAvailable(this.available);
    });
    // Without a listener, an "error" event (e.g. offline) would crash the main process.
    autoUpdater.on("error", (error) => console.warn("Atlas update check failed:", error.message));
  }

  start(): void {
    if (!app.isPackaged) return;
    void this.check();
    setInterval(() => void this.check(), AppUpdater.CHECK_INTERVAL_MS);
  }

  current(): AppUpdate | null {
    return this.available;
  }

  private async check(): Promise<void> {
    try {
      await autoUpdater.checkForUpdates();
    } catch {
      // Already reported through the "error" listener.
    }
  }
}
