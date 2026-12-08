import { app, net } from "electron";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { access, constants, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import electronUpdater, { type UpdateInfo } from "electron-updater";
import type { AppUpdate } from "@shared/types";
import type { CommandRunner } from "./CommandRunner";

const { autoUpdater } = electronUpdater;

/**
 * Checks GitHub Releases for a newer Atlas and installs it on request. Builds are ad-hoc signed, so
 * electron-updater's Squirrel installer rejects them; instead Atlas downloads the zip, swaps its own
 * bundle after quitting and relaunches.
 */
export class AppUpdater {
  private static readonly REPO_URL = "https://github.com/odtarun51-rgb/atlas";
  private static readonly CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

  private available: AppUpdate | null = null;
  private info: UpdateInfo | null = null;

  constructor(
    private readonly runner: CommandRunner,
    private readonly onAvailable: (update: AppUpdate) => void,
  ) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.on("update-available", (info: UpdateInfo) => {
      this.info = info;
      this.available = { version: info.version, downloadUrl: `${AppUpdater.REPO_URL}/releases/latest` };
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

  /** Checks GitHub again, so a release published while Atlas is open shows up without a restart. */
  async latest(): Promise<AppUpdate | null> {
    if (app.isPackaged) await this.check();
    return this.available;
  }

  /** Downloads and unpacks the update, then quits; a detached script swaps the bundle and relaunches. */
  async install(): Promise<void> {
    const info = this.info;
    if (!info) throw new Error("No Atlas update is available.");

    const bundle = resolve(app.getPath("exe"), "../../..");
    if (bundle.includes("/AppTranslocation/")) {
      throw new Error("Move Atlas to the Applications folder, open it from there, then update.");
    }
    try {
      await access(dirname(bundle), constants.W_OK);
    } catch {
      throw new Error(`Atlas can't replace itself in ${dirname(bundle)}.`);
    }

    const file = this.zipForThisMac(info);
    const response = await net.fetch(`${AppUpdater.REPO_URL}/releases/download/v${info.version}/${file.url}`);
    if (!response.ok) throw new Error(`Downloading Atlas ${info.version} failed (HTTP ${response.status}).`);
    const zip = Buffer.from(await response.arrayBuffer());
    if (createHash("sha512").update(zip).digest("base64") !== file.sha512) {
      throw new Error(`The Atlas ${info.version} download is corrupt. Try again.`);
    }

    const workDir = await mkdtemp(join(tmpdir(), "atlas-update-"));
    const zipPath = join(workDir, file.url);
    await writeFile(zipPath, zip);
    await this.runner.run("ditto", ["-x", "-k", zipPath, workDir]);
    const newBundle = join(workDir, "Atlas.app");
    if (!existsSync(newBundle)) throw new Error(`The Atlas ${info.version} download has no Atlas.app inside.`);

    this.swapAfterExit(bundle, newBundle);
    app.quit();
  }

  private zipForThisMac(info: UpdateInfo): UpdateInfo["files"][number] {
    const arm = process.arch === "arm64";
    const file = info.files.find((f) => f.url.endsWith("-mac.zip") && f.url.includes("-arm64-") === arm);
    if (!file) throw new Error(`Atlas ${info.version} has no build for this Mac (${process.arch}).`);
    return file;
  }

  // Paths go in as positional arguments so they are never parsed as shell code.
  private swapAfterExit(bundle: string, newBundle: string): void {
    const script = [
      'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done',
      'mv "$2" "$2.old" || exit 1',
      'if mv "$3" "$2"; then rm -rf "$2.old"; else mv "$2.old" "$2"; fi',
      'open "$2"',
    ].join("\n");
    spawn("/bin/sh", ["-c", script, "atlas-update", String(process.pid), bundle, newBundle], {
      detached: true,
      stdio: "ignore",
    }).unref();
  }

  private async check(): Promise<void> {
    try {
      await autoUpdater.checkForUpdates();
    } catch {
      // Already reported through the "error" listener.
    }
  }
}
