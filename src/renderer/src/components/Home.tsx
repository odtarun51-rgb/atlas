import { useEffect, useMemo, useState } from "react";
import {
  CLAUDE_CLI_MISSING,
  PrState,
  ReviewerStatus,
  type NarrativeStatus,
  type AiProviderId,
  type PrLiveStatus,
  type PrReviewer,
  type ProgressEvent,
  type RecentPr,
  type RecentPrStatuses,
  type RequestedPr,
  type ToolStatus,
} from "@shared/types";
import logoUrl from "../../../../resources/icon.svg";
import { timeAgo } from "./Panels";

interface Props {
  loadingUrl: string | null;
  progress: ProgressEvent[];
  error: string | null;
  aiProvider: AiProviderId;
  onOpen: (url: string) => void;
  onOpenSettings: () => void;
}

const stages: { stage: ProgressEvent["stage"]; label: string }[] = [
  { stage: "fetch", label: "Read the PR" },
  { stage: "clone", label: "Sync the repo" },
  { stage: "diff", label: "Diff against the merge base" },
  { stage: "parse", label: "Parse functions and classes" },
  { stage: "graph", label: "Find callers and callees" },
];

enum HomeFilter {
  All = "all",
  NeedsMe = "needs-me",
  InProgress = "in-progress",
  Mine = "mine",
  Done = "done",
}

enum HomeSort {
  LastOpened = "last-opened",
  MostLines = "most-lines",
  LeastReviewed = "least-reviewed",
}

const filterLabels: Record<HomeFilter, string> = {
  [HomeFilter.All]: "All",
  [HomeFilter.NeedsMe]: "Needs my review",
  [HomeFilter.InProgress]: "In progress",
  [HomeFilter.Mine]: "My PRs",
  [HomeFilter.Done]: "Merged / closed",
};

const sortLabels: Record<HomeSort, string> = {
  [HomeSort.LastOpened]: "Last opened",
  [HomeSort.MostLines]: "Most lines changed",
  [HomeSort.LeastReviewed]: "Least reviewed",
};

const stateLabels: Record<PrState, string> = {
  [PrState.Open]: "Open",
  [PrState.Draft]: "Draft",
  [PrState.Merged]: "Merged",
  [PrState.Closed]: "Closed",
};

const reviewerLabels: Record<ReviewerStatus, string> = {
  [ReviewerStatus.Requested]: "◷ Requested",
  [ReviewerStatus.Approved]: "✓ Approved",
  [ReviewerStatus.ChangesRequested]: "✕ Changes requested",
  [ReviewerStatus.Commented]: "💬 Commented",
};

const narrativeLabels: Record<NarrativeStatus, string> = {
  ready: "✦ Explained",
  pending: "✦ Explaining…",
  failed: "✦ Explanation failed",
  disabled: "No AI explanation",
};

/** A card on the home page: a PR mapped in Atlas, or one asking for your review that you haven't opened yet (no `openedAt`). */
interface HomePr extends Omit<RecentPr, "openedAt"> {
  openedAt: string | null;
}

function requestedCard(pr: RequestedPr): HomePr {
  return { ...pr, headSha: "", openedAt: null, summary: null, reviewed: 0 };
}

const avatarColors = ["var(--accent)", "var(--added)", "var(--modified)", "var(--removed)", "var(--neighbour)", "var(--class-frame)"];

/** Your review is requested by name on an open PR that nobody has approved yet. */
function needsMyReview(pr: HomePr, live: PrLiveStatus | undefined, viewer: string | null): boolean {
  if (!live || !viewer || live.state !== PrState.Open || pr.author === viewer) return false;
  if (live.reviewers.some((reviewer) => reviewer.status === ReviewerStatus.Approved)) return false;
  return live.reviewers.some((reviewer) => !reviewer.team && reviewer.login === viewer && reviewer.status === ReviewerStatus.Requested);
}

function reviewedCount(pr: HomePr): number {
  return Math.min(pr.reviewed, pr.summary?.reviewTotal ?? 0);
}

export function Home({ loadingUrl, progress, error, aiProvider, onOpen, onOpenSettings }: Props) {
  const [url, setUrl] = useState("");
  const [recent, setRecent] = useState<RecentPr[]>([]);
  const [statuses, setStatuses] = useState<RecentPrStatuses | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [tools, setTools] = useState<ToolStatus | null>(null);
  const [filter, setFilter] = useState(HomeFilter.All);
  const [sort, setSort] = useState(HomeSort.LastOpened);
  const [search, setSearch] = useState("");

  useEffect(() => {
    void window.atlas.listRecent().then(setRecent);
    void window.atlas.checkTools().then(setTools);
    setStatusError(null);
    window.atlas
      .recentStatuses()
      .then(setStatuses)
      .catch((caught: unknown) => setStatusError(caught instanceof Error ? caught.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(caught)));
  }, [loadingUrl]);

  const live = useMemo(() => new Map((statuses?.prs ?? []).map((status) => [status.key, status])), [statuses]);
  const viewer = statuses?.viewer ?? null;
  const cards: HomePr[] = useMemo(
    () => [
      ...(statuses?.requested ?? []).map(requestedCard).filter((pr) => needsMyReview(pr, live.get(pr.key), viewer)),
      ...recent,
    ],
    [recent, statuses, live, viewer],
  );

  const matches: Record<HomeFilter, (pr: HomePr) => boolean> = {
    [HomeFilter.All]: () => true,
    [HomeFilter.NeedsMe]: (pr) => needsMyReview(pr, live.get(pr.key), viewer),
    [HomeFilter.InProgress]: (pr) => reviewedCount(pr) > 0 && reviewedCount(pr) < (pr.summary?.reviewTotal ?? 0),
    [HomeFilter.Mine]: (pr) => viewer !== null && pr.author === viewer,
    [HomeFilter.Done]: (pr) => {
      const state = live.get(pr.key)?.state;
      return state === PrState.Merged || state === PrState.Closed;
    },
  };

  const query = search.trim().toLowerCase();
  const shown = cards
    .filter(matches[filter])
    .filter((pr) => !query || [pr.title, pr.key, pr.author ?? ""].some((text) => text.toLowerCase().includes(query)));
  if (sort === HomeSort.MostLines) shown.sort((a, b) => lines(b) - lines(a));
  if (sort === HomeSort.LeastReviewed) shown.sort((a, b) => share(a) - share(b));

  const reached = new Set(progress.map((event) => event.stage));
  const latest = progress.at(-1);
  const missing = tools ? [!tools.gh && "gh", !tools.git && "git"].filter(Boolean) : [];

  return (
    <div className="home">
      <div className="home-drag" />
      <div className="home-page">
        <header className="home-top">
          <div>
            <div className="home-brand">
              <img className="home-logo" src={logoUrl} alt="" />
              Atlas
            </div>
            <p className="home-tagline">See where the code flows and what changed, before you read a line.</p>
          </div>
          <form
            className="home-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (url.trim() && !loadingUrl) onOpen(url.trim());
            }}
          >
            <input
              autoFocus
              className="home-input"
              placeholder="Paste a PR link: https://github.com/owner/repo/pull/123"
              value={url}
              disabled={Boolean(loadingUrl)}
              onChange={(event) => setUrl(event.target.value)}
            />
            <button className="btn primary" disabled={!url.trim() || Boolean(loadingUrl)}>
              {loadingUrl ? "Mapping…" : "Map this PR"}
            </button>
          </form>
        </header>

        {error && <div className="home-error">{error}</div>}
        {missing.length > 0 && <div className="home-error">Atlas needs {missing.join(" and ")} installed.</div>}
        {tools && tools.gh && !tools.ghAuthenticated && <div className="home-error">Run `gh auth login` in a terminal so Atlas can read your PRs.</div>}
        {aiProvider === "claude-cli" && tools && !tools.claude && (
          <div className="home-error">
            {CLAUDE_CLI_MISSING} The map works without it, or{" "}
            <button className="md-link" onClick={onOpenSettings}>
              use an Anthropic API key
            </button>
            .
          </div>
        )}

        {loadingUrl && (
          <ol className="home-steps">
            {stages.map(({ stage, label }) => {
              const done = reached.has(stage) && latest?.stage !== stage;
              const active = latest?.stage === stage;
              return (
                <li key={stage} className={done ? "done" : active ? "active" : ""}>
                  <span className="step-dot" />
                  {label}
                  {active && <span className="step-detail">{latest?.message}</span>}
                </li>
              );
            })}
          </ol>
        )}

        {!loadingUrl && cards.length > 0 && (
          <>
            <div className="home-toolbar">
              <span className="home-section-title">Recent PRs</span>
              {Object.values(HomeFilter).map((id) => (
                <button key={id} className={`home-chip${id === filter ? " active" : ""}`} onClick={() => setFilter(id)}>
                  {filterLabels[id]} <span className="count">{cards.filter(matches[id]).length}</span>
                </button>
              ))}
              <span className="spacer" />
              {statusError && (
                <span className="home-status-error" title={statusError}>
                  Couldn't reach GitHub
                </span>
              )}
              <input className="home-search" placeholder="Search title, repo, author…" value={search} onChange={(event) => setSearch(event.target.value)} />
              <select className="home-select" value={sort} onChange={(event) => setSort(event.target.value as HomeSort)}>
                {Object.values(HomeSort).map((id) => (
                  <option key={id} value={id}>
                    {sortLabels[id]}
                  </option>
                ))}
              </select>
            </div>

            <div className="pr-grid">
              {shown.map((pr) => (
                <PrCard
                  key={pr.key}
                  pr={pr}
                  live={live.get(pr.key)}
                  viewer={viewer}
                  loadingLive={statuses === null && statusError === null}
                  onOpen={() => onOpen(pr.url)}
                />
              ))}
            </div>
            {shown.length === 0 && <div className="home-empty">No PRs match.</div>}
          </>
        )}

        <div className="home-footer">
          <button className="link" onClick={onOpenSettings}>
            Settings
          </button>
          {tools && (
            <span className="muted">
              gh {tools.gh ? "✓" : "✗"} · git {tools.git ? "✓" : "✗"} · claude {tools.claude ? "✓" : "✗"}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function lines(pr: HomePr): number {
  return (pr.summary?.additions ?? 0) + (pr.summary?.deletions ?? 0);
}

function share(pr: HomePr): number {
  const total = pr.summary?.reviewTotal ?? 0;
  return total === 0 ? 1 : reviewedCount(pr) / total;
}

interface PrCardProps {
  pr: HomePr;
  live: PrLiveStatus | undefined;
  viewer: string | null;
  loadingLive: boolean;
  onOpen: () => void;
}

function PrCard({ pr, live, viewer, loadingLive, onOpen }: PrCardProps) {
  const [owner, repoAndNumber] = pr.key.split("/");
  const [repo, number] = repoAndNumber.split("#");
  const summary = pr.summary;
  const total = summary?.reviewTotal ?? 0;
  const reviewed = reviewedCount(pr);
  const percent = total === 0 ? 0 : Math.round((reviewed / total) * 100);
  const ask = needsMyReview(pr, live, viewer);

  return (
    <button className={`pr-card${ask ? " needs-me" : ""}`} title={`Open ${pr.key} in Atlas`} onClick={onOpen}>
      <div className="pr-card-head">
        <span className="pr-card-repo">
          {owner}/<b>{repo}</b>
        </span>
        <span className="pr-card-number">#{number}</span>
        <span className="pr-card-pills">
          {ask && <span className="pr-pill ask">👀 Your review requested</span>}
          {live && live.newCommits !== 0 && (
            <span className="pr-pill new-commits">
              {live.newCommits === null ? "↓ Updated" : `↓ ${live.newCommits} new commit${live.newCommits > 1 ? "s" : ""}`}
            </span>
          )}
          {live && (
            <span className={`pr-pill state-${live.state}`}>
              <span className="dot" />
              {stateLabels[live.state]}
            </span>
          )}
        </span>
      </div>

      <p className="pr-card-title">{pr.title}</p>

      <div className="pr-card-author">
        {pr.author && <Avatar login={pr.author} />}
        <span className="name">{pr.author ?? "Unknown author"}</span>
        {summary && (
          <span className="branch" title={`${summary.headRef} → ${summary.baseRef}`}>
            {summary.headRef} → {summary.baseRef}
          </span>
        )}
      </div>

      <div className="pr-card-stats">
        <div>
          <div className="pr-card-label">Lines changed</div>
          {summary ? (
            <>
              <div className="pr-card-lines">
                <span className="plus">+{summary.additions.toLocaleString()}</span>
                <span className="minus">−{summary.deletions.toLocaleString()}</span>
                <DiffStat additions={summary.additions} deletions={summary.deletions} />
              </div>
              <div className="pr-card-files">{summary.changedFiles} files</div>
            </>
          ) : (
            <div className="muted small">Open it to map the changes</div>
          )}
        </div>
        <div>
          <div className="pr-card-label">Reviewed in Atlas</div>
          <div className="pr-card-progress">
            <span>
              {reviewed} / {total} viewed
            </span>
            <span className="muted">{percent}%</span>
          </div>
          <div className={`pr-card-bar${total > 0 && reviewed === total ? " done" : ""}`}>
            <span style={{ width: `${percent}%` }} />
          </div>
          {live && live.newCommits !== 0 && reviewed > 0 && <div className="pr-card-stale">Some viewed code may have changed</div>}
        </div>
      </div>

      <div>
        <div className="pr-card-label">Reviewers</div>
        <Reviewers live={live} viewer={viewer} loading={loadingLive} />
      </div>

      <div className="pr-card-foot">
        {summary && <span className="muted">{narrativeLabels[summary.narrativeStatus]}</span>}
        <span className="pr-card-when">{pr.openedAt ? `Last opened ${timeAgo(pr.openedAt)}` : "Not opened in Atlas yet"}</span>
      </div>
    </button>
  );
}

function Reviewers({ live, viewer, loading }: { live: PrLiveStatus | undefined; viewer: string | null; loading: boolean }) {
  if (loading) return <div className="pr-card-note">Loading reviewers…</div>;
  if (!live) return <div className="pr-card-note">Reviewers unavailable</div>;
  if (live.reviewers.length === 0) return <div className="pr-card-note">No reviewers requested yet</div>;
  return (
    <div className="pr-reviewers">
      {live.reviewers.map((reviewer: PrReviewer) => {
        const isMe = !reviewer.team && reviewer.login === viewer;
        return (
          <span key={reviewer.login} className={`pr-reviewer status-${reviewer.status}${isMe ? " me" : ""}`} title={`${reviewer.login}: ${reviewerLabels[reviewer.status]}`}>
            <Avatar login={reviewer.login} />
            {isMe ? "You" : reviewer.team ? `@${reviewer.login}` : reviewer.login} · {reviewerLabels[reviewer.status]}
          </span>
        );
      })}
    </div>
  );
}

export function Avatar({ login }: { login: string }) {
  let hash = 0;
  for (const char of login) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (
    <span className="pr-avatar" style={{ background: avatarColors[hash % avatarColors.length] }}>
      {login.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  const total = additions + deletions;
  const added = total === 0 ? 0 : Math.round((additions / total) * 5);
  return (
    <span className="pr-diffstat">
      {[0, 1, 2, 3, 4].map((index) => (
        <i key={index} className={index < added ? "a" : "d"} />
      ))}
    </span>
  );
}
