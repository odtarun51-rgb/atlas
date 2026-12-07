import type { ChatAnswer } from "./narrative";
import type {
  Analysis,
  AppUpdate,
  ChatTurn,
  DraftComment,
  LineComment,
  PrConversation,
  ProgressEvent,
  PrUpdate,
  RecentPr,
  RecentPrStatuses,
  ReviewState,
  Settings,
  SettingsPatch,
  ToolStatus,
} from "./types";

export const IpcChannels = {
  analyze: "atlas:analyze",
  regenerateNarrative: "atlas:regenerate-narrative",
  loadAnalysis: "atlas:load-analysis",
  listRecent: "atlas:list-recent",
  recentStatuses: "atlas:recent-statuses",
  ask: "atlas:ask",
  getSettings: "atlas:get-settings",
  saveSettings: "atlas:save-settings",
  getReviewState: "atlas:get-review-state",
  setViewed: "atlas:set-viewed",
  syncReview: "atlas:sync-review",
  checkForUpdates: "atlas:check-for-updates",
  readFile: "atlas:read-file",
  findUsages: "atlas:find-usages",
  exportFile: "atlas:export-file",
  openExternal: "atlas:open-external",
  checkTools: "atlas:check-tools",
  progress: "atlas:progress",
  analysisUpdated: "atlas:analysis-updated",
  getAppUpdate: "atlas:get-app-update",
  appUpdateAvailable: "atlas:app-update-available",
  installAppUpdate: "atlas:install-app-update",
  prConversation: "atlas:pr-conversation",
  postComment: "atlas:post-comment",
  replyToComment: "atlas:reply-to-comment",
  setThreadResolved: "atlas:set-thread-resolved",
  submitReview: "atlas:submit-review",
  getDraftComments: "atlas:get-draft-comments",
  saveDraftComments: "atlas:save-draft-comments",
} as const;

export type ExportKind = "png" | "svg";

export interface AtlasApi {
  analyze(url: string, force: boolean): Promise<Analysis>;
  regenerateNarrative(key: string): Promise<void>;
  loadAnalysis(key: string): Promise<Analysis | null>;
  listRecent(): Promise<RecentPr[]>;
  /** State, reviewers and new commits of the recent PRs, in one GitHub call. */
  recentStatuses(): Promise<RecentPrStatuses>;
  ask(key: string, question: string, focusIds: string[], history: ChatTurn[]): Promise<ChatAnswer>;
  getSettings(): Promise<Settings>;
  saveSettings(patch: SettingsPatch): Promise<Settings>;
  getReviewState(key: string): Promise<ReviewState>;
  setViewed(key: string, ids: string[], viewed: boolean): Promise<ReviewState>;
  /** Re-checks viewed items against the latest code and syncs them with GitHub's "Viewed" boxes. */
  syncReview(key: string): Promise<ReviewState>;
  checkForUpdates(key: string): Promise<PrUpdate>;
  /** A file's full text at the PR head (or merge base), read from the local clone; null when it doesn't exist there. */
  readFile(key: string, path: string, side: "head" | "base"): Promise<string | null>;
  /** Searches the whole repo for code that calls or uses a class and adds it to the saved analysis. */
  findUsages(key: string, symbolId: string): Promise<Analysis>;
  exportFile(defaultName: string, kind: ExportKind, content: string): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  checkTools(): Promise<ToolStatus>;
  onProgress(listener: (event: ProgressEvent) => void): () => void;
  onAnalysisUpdated(listener: (analysis: Analysis) => void): () => void;
  /** A newer Atlas release on GitHub, if one was found since launch. */
  getAppUpdate(): Promise<AppUpdate | null>;
  onAppUpdateAvailable(listener: (update: AppUpdate) => void): () => void;
  /** Downloads the update, quits, swaps the app bundle and relaunches. */
  installAppUpdate(): Promise<void>;
  /** The PR's review threads from GitHub. The write calls below post with the user's gh login and return the refreshed threads. */
  prConversation(key: string): Promise<PrConversation>;
  postComment(key: string, comment: LineComment): Promise<PrConversation>;
  replyToComment(key: string, commentId: number, body: string): Promise<PrConversation>;
  setThreadResolved(key: string, threadId: string, resolved: boolean): Promise<PrConversation>;
  /** Submits one review with the drafts as its line comments, then clears the saved drafts. */
  submitReview(key: string, body: string, drafts: DraftComment[]): Promise<PrConversation>;
  getDraftComments(key: string): Promise<DraftComment[]>;
  saveDraftComments(key: string, drafts: DraftComment[]): Promise<void>;
}
