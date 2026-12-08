import type { Narrative } from "./narrative";

export type Delta = "added" | "modified" | "removed" | "unchanged";
export type LanguageId = "python" | "typescript" | "tsx" | "javascript";
export type SymbolKind = "function" | "method" | "class";

export interface PrRef {
  owner: string;
  repo: string;
  number: number;
}

export interface PrMeta extends PrRef {
  url: string;
  title: string;
  body: string;
  author: string;
  state: string;
  isDraft: boolean;
  baseRef: string;
  headRef: string;
  baseSha: string;
  headSha: string;
  mergeBaseSha: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  createdAt: string;
  updatedAt: string;
}

export interface DiffLine {
  kind: "context" | "add" | "del";
  text: string;
  oldNo: number | null;
  newNo: number | null;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export type FileStatus = "added" | "modified" | "removed" | "renamed";

export interface ChangedFile {
  path: string;
  previousPath: string | null;
  status: FileStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  language: LanguageId | null;
  excluded: boolean;
  hunks: DiffHunk[];
}

export interface SymbolSide {
  startLine: number;
  endLine: number;
  signature: string;
  code: string;
}

export interface CodeSymbol {
  id: string;
  name: string;
  qualifiedName: string;
  kind: SymbolKind;
  path: string;
  language: LanguageId;
  parentId: string | null;
  delta: Delta;
  formattingOnly: boolean;
  movedFrom: string | null;
  /** False for neighbours found outside the PR's files (the blast radius). */
  inPr: boolean;
  head: SymbolSide | null;
  base: SymbolSide | null;
  additions: number;
  deletions: number;
}

export interface CallEdge {
  id: string;
  from: string;
  to: string;
  /** "reference": the code names a class (type hint, isinstance, attribute) without calling it. Missing means "call". */
  kind?: "call" | "reference";
  delta: Delta;
  /** The head still calls a symbol this PR removed. */
  dangling: boolean;
  /** File line numbers of the calls in the caller, on each side; references have none. */
  lines?: { head: number[]; base: number[] };
}

export interface AnalysisFacts {
  files: ChangedFile[];
  symbols: CodeSymbol[];
  calls: CallEdge[];
  notes: string[];
}

export type NarrativeStatus = "pending" | "ready" | "failed" | "disabled";

export interface Analysis {
  key: string;
  pr: PrMeta;
  facts: AnalysisFacts;
  narrative: Narrative | null;
  narrativeStatus: NarrativeStatus;
  narrativeError: string | null;
  narrativeModel: string | null;
  createdAt: string;
  /** How the facts were parsed; a saved analysis from an older parser is re-parsed rather than loaded. */
  factsVersion?: number;
  /** Classes whose usages were searched for across the whole repo (when isolated). */
  expandedUsages?: string[];
}

export type ProgressStage = "fetch" | "clone" | "diff" | "parse" | "graph" | "ai" | "done" | "error";

export interface ProgressEvent {
  key: string;
  stage: ProgressStage;
  message: string;
}

export interface RecentEntry {
  key: string;
  url: string;
  title: string;
  /** Missing on entries saved before authors were recorded; filled from the saved analysis when listed. */
  author?: string;
  headSha: string;
  openedAt: string;
  /** Missing on entries saved before summaries were recorded; filled from the saved analysis when listed. */
  summary?: PrSummary;
}

/** The PR at its last mapped commit, kept in the recent list so the home page needn't load every analysis. */
export interface PrSummary {
  additions: number;
  deletions: number;
  changedFiles: number;
  headRef: string;
  baseRef: string;
  reviewTotal: number;
  narrativeStatus: NarrativeStatus;
}

/** One home-page card before GitHub has answered: everything here is read from disk. */
export interface RecentPr extends Omit<RecentEntry, "summary"> {
  summary: PrSummary | null;
  reviewed: number;
}

export enum PrState {
  Open = "open",
  Draft = "draft",
  Merged = "merged",
  Closed = "closed",
}

export enum ReviewerStatus {
  Requested = "requested",
  Approved = "approved",
  ChangesRequested = "changes_requested",
  Commented = "commented",
}

export interface PrReviewer {
  /** A user's login, or a team's slug. */
  login: string;
  team: boolean;
  status: ReviewerStatus;
}

export interface PrLiveStatus {
  key: string;
  state: PrState;
  /** Commits pushed after the one last mapped in Atlas; null when that commit is gone (force-push) or too far back. */
  newCommits: number | null;
  reviewers: PrReviewer[];
}

/** An open PR that asks for the viewer's review by name and hasn't been mapped in Atlas yet. */
export interface RequestedPr {
  key: string;
  url: string;
  title: string;
  author?: string;
}

export interface RecentPrStatuses {
  viewer: string;
  prs: PrLiveStatus[];
  requested: RequestedPr[];
}

export interface RepoCorrections {
  exclude: string[];
  rename: Record<string, string>;
  lanePins: Record<string, string>;
}

export type AiProviderId = "claude-cli" | "anthropic-api";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type ThemePreference = "system" | "light" | "dark";

export interface Settings {
  aiProvider: AiProviderId;
  model: string;
  effort: Effort;
  autoNarrative: boolean;
  maxNeighbourFiles: number;
  theme: ThemePreference;
  corrections: Record<string, RepoCorrections>;
  hasApiKey: boolean;
}

export interface SettingsPatch extends Partial<Omit<Settings, "hasApiKey">> {
  /** Empty string clears the stored key. */
  anthropicApiKey?: string;
}

export interface ReviewState {
  viewed: string[];
  /** Viewed before, but the code changed in a newer commit. */
  changedSinceViewed: string[];
  githubSync: { ok: boolean; message: string | null; syncedAt: string | null };
}

export interface CommitInfo {
  sha: string;
  message: string;
  author: string;
  date: string;
}

export interface PrUpdate {
  headSha: string;
  state: string;
  /** The head Atlas has analysed is no longer in the branch history. */
  forcePushed: boolean;
  commits: CommitInfo[];
  checkedAt: string;
}

export type GitHubFileViewState = "VIEWED" | "UNVIEWED" | "DISMISSED";

export interface ToolStatus {
  gh: string | null;
  git: string | null;
  claude: string | null;
  ghAuthenticated: boolean;
}

export const CLAUDE_CLI_MISSING =
  "Atlas couldn't find Claude Code on this Mac, so it can't explain PRs or answer questions. Install it with `curl -fsSL https://claude.ai/install.sh | bash`, then run `claude` once in a terminal to sign in.";

export interface ChatTurn {
  question: string;
  answer: string;
  highlightIds: string[];
}

export function prKey(ref: PrRef): string {
  return `${ref.owner}/${ref.repo}#${ref.number}`;
}

export function repoKey(ref: PrRef): string {
  return `${ref.owner}/${ref.repo}`;
}

export interface AppUpdate {
  version: string;
  downloadUrl: string;
}

/** Appended to every comment, reply and review summary Atlas posts on GitHub. */
export const atlasFooter = "— added via Atlas";

export function withAtlasFooter(body: string): string {
  const text = body.trimEnd();
  return text ? `${text}\n\n${atlasFooter}` : atlasFooter;
}

/** GitHub's diff sides: LEFT is the merge base (old line numbers), RIGHT the PR head (new line numbers). */
export enum DiffSide {
  Left = "LEFT",
  Right = "RIGHT",
}

/** Atlas only comments; approving or requesting changes is left to github.com. */
export enum ReviewEvent {
  Comment = "COMMENT",
}

export enum ThreadState {
  Open = "open",
  Resolved = "resolved",
}

export enum ReviewCommentState {
  Pending = "PENDING",
  Submitted = "SUBMITTED",
}

export interface PrReviewComment {
  id: number;
  author: string;
  body: string;
  createdAt: string;
  url: string;
  state: ReviewCommentState;
}

export interface PrReviewThread {
  id: string;
  path: string;
  side: DiffSide;
  /** The thread's last line at the PR head; null when GitHub can no longer place it, or for a file-level comment. */
  line: number | null;
  startLine: number | null;
  originalLine: number | null;
  state: ThreadState;
  outdated: boolean;
  /** The commented line as it read when the thread started, for outdated threads. */
  originalText: string | null;
  canReply: boolean;
  canResolve: boolean;
  canUnresolve: boolean;
  comments: PrReviewComment[];
}

export interface PrConversation {
  viewer: string;
  threads: PrReviewThread[];
  /** Comments in a review the viewer started on github.com and hasn't submitted; GitHub allows one pending review per person. */
  pendingOnGitHub: number | null;
}

/** A line comment; `startLine` is set for a range, on the same side as `line`. */
export interface LineComment {
  path: string;
  side: DiffSide;
  line: number;
  startLine: number | null;
  body: string;
}

/** A review comment kept in Atlas until the review is submitted. */
export interface DraftComment extends LineComment {
  id: string;
  createdAt: string;
}
