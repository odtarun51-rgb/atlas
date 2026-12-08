import {
  PrState,
  prKey,
  ReviewEvent,
  ReviewerStatus,
  ThreadState,
  withAtlasFooter,
  type CommitInfo,
  type DiffSide,
  type GitHubFileViewState,
  type LineComment,
  type PrConversation,
  type PrLiveStatus,
  type PrMeta,
  type PrRef,
  type PrReviewer,
  type PrReviewThread,
  type PrUpdate,
  type RecentPrStatuses,
  type RequestedPr,
  type ReviewCommentState,
} from "@shared/types";
import { CommandError, type CommandRunner } from "./CommandRunner";

interface GhReviewThread {
  id: string;
  isResolved: boolean;
  isOutdated: boolean;
  path: string;
  line: number | null;
  startLine: number | null;
  originalLine: number | null;
  diffSide: DiffSide;
  viewerCanResolve: boolean;
  viewerCanUnresolve: boolean;
  viewerCanReply: boolean;
  comments: {
    nodes: { databaseId: number; author: { login: string } | null; body: string; createdAt: string; url: string; state: ReviewCommentState; diffHunk: string }[];
  };
}

interface GhConversationPage {
  viewer: { login: string };
  repository: {
    pullRequest: {
      reviews: { nodes: { comments: { totalCount: number } }[] };
      reviewThreads: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: GhReviewThread[] };
    };
  };
}

/** The error body `gh api` prints when GitHub answers with a 4xx. */
interface GhApiError {
  message?: string;
  status?: string;
  errors?: (string | { message?: string; code?: string; field?: string })[];
}

enum GhPrState {
  Open = "OPEN",
  Closed = "CLOSED",
  Merged = "MERGED",
}

enum GhReviewState {
  Approved = "APPROVED",
  ChangesRequested = "CHANGES_REQUESTED",
  Commented = "COMMENTED",
  Dismissed = "DISMISSED",
  Pending = "PENDING",
}

enum GhReviewerType {
  Team = "Team",
}

interface GhPrCard {
  state: GhPrState;
  isDraft: boolean;
  headRefOid: string;
  author: { login: string } | null;
  commits: { nodes: { commit: { oid: string } }[] };
  reviewRequests: { nodes: { requestedReviewer: { __typename: string; login?: string; slug?: string } | null }[] };
  latestReviews: { nodes: { state: GhReviewState; author: { login: string } | null }[] };
}

interface GhRequestedCard extends GhPrCard {
  number: number;
  url: string;
  title: string;
  repository: { name: string; owner: { login: string } };
}

interface GhPrView {
  number: number;
  title: string;
  body: string;
  url: string;
  state: string;
  isDraft: boolean;
  author: { login: string } | null;
  baseRefName: string;
  headRefName: string;
  baseRefOid: string;
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  createdAt: string;
  updatedAt: string;
}

export type PrMetaWithoutMergeBase = Omit<PrMeta, "mergeBaseSha">;

export class GitHubPrClient {
  private static readonly urlPattern = /github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i;
  private static readonly shortPattern = /^([\w.-]+)\/([\w.-]+)#(\d+)$/;

  constructor(private readonly runner: CommandRunner) {}

  parseRef(input: string): PrRef {
    const trimmed = input.trim();
    const match = GitHubPrClient.urlPattern.exec(trimmed) ?? GitHubPrClient.shortPattern.exec(trimmed);
    if (!match) throw new Error("That doesn't look like a PR link. Use https://github.com/owner/repo/pull/123 or owner/repo#123.");
    return { owner: match[1], repo: match[2].replace(/\.git$/, ""), number: Number(match[3]) };
  }

  private static readonly metaFields = [
    "number",
    "title",
    "body",
    "url",
    "state",
    "isDraft",
    "author",
    "baseRefName",
    "headRefName",
    "baseRefOid",
    "headRefOid",
    "additions",
    "deletions",
    "changedFiles",
    "createdAt",
    "updatedAt",
  ];

  async fetchMeta(ref: PrRef): Promise<PrMetaWithoutMergeBase> {
    const view = await this.fetchPrView(ref);
    return {
      ...ref,
      url: view.url,
      title: view.title,
      body: view.body ?? "",
      author: view.author?.login ?? "unknown",
      state: view.state,
      isDraft: view.isDraft,
      baseRef: view.baseRefName,
      headRef: view.headRefName,
      baseSha: view.baseRefOid,
      headSha: view.headRefOid,
      additions: view.additions,
      deletions: view.deletions,
      changedFiles: view.changedFiles,
      createdAt: view.createdAt,
      updatedAt: view.updatedAt,
    };
  }

  private async fetchPrView(ref: PrRef): Promise<GhPrView> {
    const fields = GitHubPrClient.metaFields;
    try {
      const { stdout } = await this.runner.run(
        "gh",
        ["pr", "view", String(ref.number), "--repo", `${ref.owner}/${ref.repo}`, "--json", fields.join(",")],
        { timeoutMs: 60_000 },
      );
      return JSON.parse(stdout) as GhPrView;
    } catch (error) {
      // Older gh versions reject newer --json fields such as baseRefOid; GraphQL has them all.
      if (!(error instanceof CommandError && error.stderr.includes("Unknown JSON field"))) throw error;
      console.warn("gh is too old for every PR field, fetching them through GraphQL:", error.stderr.split("\n")[0]);
    }
    const selection = fields.map((field) => (field === "author" ? "author { login }" : field)).join(" ");
    const query = `query($owner: String!, $repo: String!, $number: Int!) {
      repository(owner: $owner, name: $repo) { pullRequest(number: $number) { ${selection} } }
    }`;
    const { stdout } = await this.runner.run(
      "gh",
      ["api", "graphql", "-f", `query=${query}`, "-f", `owner=${ref.owner}`, "-f", `repo=${ref.repo}`, "-F", `number=${ref.number}`],
      { timeoutMs: 60_000 },
    );
    return (JSON.parse(stdout) as { data: { repository: { pullRequest: GhPrView } } }).data.repository.pullRequest;
  }

  /** New commits since `knownHeadSha`, or a force-push when that commit left the branch history. */
  async checkForUpdates(ref: PrRef, knownHeadSha: string): Promise<PrUpdate> {
    const { stdout } = await this.runner.run(
      "gh",
      ["pr", "view", String(ref.number), "--repo", `${ref.owner}/${ref.repo}`, "--json", "headRefOid,state"],
      { timeoutMs: 30_000 },
    );
    const head = JSON.parse(stdout) as { headRefOid: string; state: string };
    const update: PrUpdate = { headSha: head.headRefOid, state: head.state, forcePushed: false, commits: [], checkedAt: new Date().toISOString() };
    if (head.headRefOid === knownHeadSha) return update;

    try {
      const compare = await this.runner.run(
        "gh",
        ["api", `repos/${ref.owner}/${ref.repo}/compare/${knownHeadSha}...${head.headRefOid}`, "--jq", "{status, commits: [.commits[] | {sha, message: .commit.message, author: (.author.login // .commit.author.name), date: .commit.author.date}]}"],
        { timeoutMs: 30_000 },
      );
      const result = JSON.parse(compare.stdout) as { status: string; commits: CommitInfo[] };
      update.forcePushed = result.status !== "ahead";
      update.commits = result.commits.map((commit) => ({ ...commit, message: commit.message.split("\n")[0] })).reverse();
    } catch {
      // GitHub can't compare against a commit a force-push removed.
      update.forcePushed = true;
    }
    return update;
  }

  /** Read-only: Atlas never changes GitHub's Viewed boxes. */
  async viewedStates(ref: PrRef): Promise<Map<string, GitHubFileViewState>> {
    const query = `query($owner: String!, $repo: String!, $number: Int!, $after: String) {
      repository(owner: $owner, name: $repo) {
        pullRequest(number: $number) {
          files(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { path viewerViewedState } }
        }
      }
    }`;
    const states = new Map<string, GitHubFileViewState>();
    let after: string | null = null;
    do {
      const args = ["api", "graphql", "-f", `query=${query}`, "-f", `owner=${ref.owner}`, "-f", `repo=${ref.repo}`, "-F", `number=${ref.number}`];
      if (after) args.push("-f", `after=${after}`);
      const { stdout } = await this.runner.run("gh", args, { timeoutMs: 30_000 });
      const page = JSON.parse(stdout).data.repository.pullRequest as {
        files: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: { path: string; viewerViewedState: GitHubFileViewState }[] };
      };
      for (const file of page.files.nodes) states.set(file.path, file.viewerViewedState);
      after = page.files.pageInfo.hasNextPage ? page.files.pageInfo.endCursor : null;
    } while (after);
    return states;
  }

  private static readonly requestedSearch = "is:pr is:open draft:false archived:false user-review-requested:@me";

  /** One GraphQL call for every PR on the home page, plus open PRs asking for the viewer's review. PRs GitHub can't return (deleted, no access) are left out. */
  async recentStatuses(prs: { key: string; ref: PrRef; knownHeadSha: string }[]): Promise<RecentPrStatuses> {
    const variables = prs.flatMap((_pr, index) => [`$o${index}: String!`, `$r${index}: String!`, `$n${index}: Int!`]);
    const fields = prs.map((_pr, index) => `p${index}: repository(owner: $o${index}, name: $r${index}) { pullRequest(number: $n${index}) { ...Card } }`);
    const query = `fragment Card on PullRequest {
      state isDraft headRefOid author { login }
      commits(last: 100) { nodes { commit { oid } } }
      reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } ... on Mannequin { login } ... on Team { slug } } } }
      latestReviews(first: 20) { nodes { state author { login } } }
    }
    query${variables.length ? `(${variables.join(", ")})` : ""} {
      viewer { login }
      requested: search(query: "${GitHubPrClient.requestedSearch}", type: ISSUE, first: 30) {
        nodes { ... on PullRequest { number url title repository { name owner { login } } ...Card } }
      }
      ${fields.join(" ")}
    }`;
    const args = ["api", "graphql", "-f", `query=${query}`];
    prs.forEach((pr, index) => args.push("-f", `o${index}=${pr.ref.owner}`, "-f", `r${index}=${pr.ref.repo}`, "-F", `n${index}=${pr.ref.number}`));
    // gh exits 1 when any one PR errors but still prints the others, so read stdout either way.
    const { stdout, stderr } = await this.runner.run("gh", args, { timeoutMs: 60_000, okCodes: [0, 1] });
    let data: Record<string, { pullRequest: GhPrCard | null } | null> & {
      viewer?: { login: string };
      requested?: { nodes: Partial<GhRequestedCard>[] };
    };
    try {
      data = (JSON.parse(stdout) as { data?: typeof data }).data ?? {};
    } catch {
      throw new Error(`Couldn't read PR statuses from GitHub: ${(stderr || stdout).trim().slice(0, 300)}`);
    }
    if (!data.viewer) throw new Error(`Couldn't read PR statuses from GitHub: ${(stderr || stdout).trim().slice(0, 300)}`);

    const statuses: PrLiveStatus[] = [];
    prs.forEach((pr, index) => {
      const card = data[`p${index}`]?.pullRequest;
      if (card) statuses.push(this.toLiveStatus(pr.key, pr.knownHeadSha, card));
    });

    const known = new Set(prs.map((pr) => pr.key));
    const requested: RequestedPr[] = [];
    for (const node of data.requested?.nodes ?? []) {
      if (!node.url || !node.repository || node.number === undefined) continue;
      const card = node as GhRequestedCard;
      const key = prKey({ owner: card.repository.owner.login, repo: card.repository.name, number: card.number });
      if (known.has(key)) continue;
      requested.push({ key, url: card.url, title: card.title, author: card.author?.login });
      statuses.push(this.toLiveStatus(key, card.headRefOid, card));
    }
    return { viewer: data.viewer.login, prs: statuses, requested };
  }

  private toLiveStatus(key: string, knownHeadSha: string, card: GhPrCard): PrLiveStatus {
    const oids = card.commits.nodes.map((node) => node.commit.oid);
    const knownIndex = oids.lastIndexOf(knownHeadSha);
    const newCommits = card.headRefOid === knownHeadSha ? 0 : knownIndex >= 0 ? oids.length - 1 - knownIndex : null;

    const reviewers = new Map<string, PrReviewer>();
    for (const review of card.latestReviews.nodes) {
      const status = GitHubPrClient.reviewStates[review.state];
      const login = review.author?.login;
      if (!status || !login || login === card.author?.login) continue;
      reviewers.set(login, { login, team: false, status });
    }
    // A request made after someone reviewed means they've been asked again, so it replaces their old review.
    for (const request of card.reviewRequests.nodes) {
      const reviewer = request.requestedReviewer;
      const login = reviewer?.login ?? reviewer?.slug;
      if (!login) continue;
      reviewers.set(login, { login, team: reviewer?.__typename === GhReviewerType.Team, status: ReviewerStatus.Requested });
    }

    const state = card.state === GhPrState.Merged ? PrState.Merged : card.state === GhPrState.Closed ? PrState.Closed : card.isDraft ? PrState.Draft : PrState.Open;
    return { key, state, newCommits, reviewers: [...reviewers.values()] };
  }

  private static readonly reviewStates: Partial<Record<GhReviewState, ReviewerStatus>> = {
    [GhReviewState.Approved]: ReviewerStatus.Approved,
    [GhReviewState.ChangesRequested]: ReviewerStatus.ChangesRequested,
    [GhReviewState.Commented]: ReviewerStatus.Commented,
  };

  /** Every review thread on the PR, plus how many comments sit in the viewer's own unsubmitted review on github.com. */
  async conversation(ref: PrRef): Promise<PrConversation> {
    const query = `query($owner: String!, $repo: String!, $number: Int!, $after: String) {
      viewer { login }
      repository(owner: $owner, name: $repo) {
        pullRequest(number: $number) {
          reviews(states: PENDING, first: 1) { nodes { comments { totalCount } } }
          reviewThreads(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id isResolved isOutdated path line startLine originalLine diffSide
              viewerCanResolve viewerCanUnresolve viewerCanReply
              comments(first: 100) { nodes { databaseId author { login } body createdAt url state diffHunk } }
            }
          }
        }
      }
    }`;
    const threads: PrReviewThread[] = [];
    let viewer = "";
    let pendingOnGitHub: number | null = null;
    let after: string | null = null;
    do {
      const args = ["api", "graphql", "-f", `query=${query}`, "-f", `owner=${ref.owner}`, "-f", `repo=${ref.repo}`, "-F", `number=${ref.number}`];
      if (after) args.push("-f", `after=${after}`);
      const { stdout } = await this.runner.run("gh", args, { timeoutMs: 30_000 });
      const page = (JSON.parse(stdout) as { data: GhConversationPage }).data;
      viewer = page.viewer.login;
      const pullRequest = page.repository.pullRequest;
      pendingOnGitHub = pullRequest.reviews.nodes[0]?.comments.totalCount ?? null;
      threads.push(...pullRequest.reviewThreads.nodes.map((thread) => this.toThread(thread)));
      after = pullRequest.reviewThreads.pageInfo.hasNextPage ? pullRequest.reviewThreads.pageInfo.endCursor : null;
    } while (after);
    return { viewer, threads, pendingOnGitHub };
  }

  private toThread(thread: GhReviewThread): PrReviewThread {
    const first = thread.comments.nodes[0];
    // The last line of a comment's diff hunk is the line it was left on.
    const hunkLast = first?.diffHunk.split("\n").at(-1) ?? null;
    return {
      id: thread.id,
      path: thread.path,
      side: thread.diffSide,
      line: thread.line,
      startLine: thread.startLine !== null && thread.startLine !== thread.line ? thread.startLine : null,
      originalLine: thread.originalLine,
      state: thread.isResolved ? ThreadState.Resolved : ThreadState.Open,
      outdated: thread.isOutdated,
      originalText: thread.isOutdated && hunkLast !== null ? hunkLast.slice(1) : null,
      canReply: thread.viewerCanReply,
      canResolve: thread.viewerCanResolve,
      canUnresolve: thread.viewerCanUnresolve,
      comments: thread.comments.nodes.map((comment) => ({
        id: comment.databaseId,
        author: comment.author?.login ?? "ghost",
        body: comment.body,
        createdAt: comment.createdAt,
        url: comment.url,
        state: comment.state,
      })),
    };
  }

  /** Posts one line comment straight away, as GitHub's "Add single comment" does. */
  async postComment(ref: PrRef, commitId: string, comment: LineComment): Promise<void> {
    await this.restPost(`repos/${ref.owner}/${ref.repo}/pulls/${ref.number}/comments`, {
      commit_id: commitId,
      ...this.lineCommentPayload(comment),
    });
  }

  async replyToComment(ref: PrRef, commentId: number, body: string): Promise<void> {
    await this.restPost(`repos/${ref.owner}/${ref.repo}/pulls/${ref.number}/comments/${commentId}/replies`, { body: withAtlasFooter(body) });
  }

  /** Creates and submits a review with all its line comments in one call, so nothing is left pending on GitHub. */
  async submitReview(ref: PrRef, commitId: string, body: string, comments: LineComment[]): Promise<void> {
    await this.restPost(`repos/${ref.owner}/${ref.repo}/pulls/${ref.number}/reviews`, {
      commit_id: commitId,
      event: ReviewEvent.Comment,
      body: withAtlasFooter(body),
      comments: comments.map((comment) => this.lineCommentPayload(comment)),
    });
  }

  async setThreadResolved(threadId: string, resolved: boolean): Promise<void> {
    const mutation = resolved ? "resolveReviewThread" : "unresolveReviewThread";
    const query = `mutation($threadId: ID!) { ${mutation}(input: { threadId: $threadId }) { thread { id isResolved } } }`;
    const { stdout, stderr, code } = await this.runner.run("gh", ["api", "graphql", "-f", `query=${query}`, "-f", `threadId=${threadId}`], {
      timeoutMs: 30_000,
      okCodes: [0, 1],
    });
    const result = this.parseJson<{ errors?: { message: string }[] }>(stdout);
    if (code !== 0 || result?.errors?.length) {
      throw new Error(this.describeWriteError(result?.errors?.map((error) => error.message).join("; ") ?? (stderr || stdout)));
    }
  }

  private lineCommentPayload(comment: LineComment): Record<string, string | number> {
    return {
      path: comment.path,
      body: withAtlasFooter(comment.body),
      line: comment.line,
      side: comment.side,
      ...(comment.startLine !== null ? { start_line: comment.startLine, start_side: comment.side } : {}),
    };
  }

  private async restPost(path: string, payload: object): Promise<void> {
    // gh exits 1 on an HTTP error and prints GitHub's error body, which says more than its stderr line.
    const { stdout, stderr, code } = await this.runner.run("gh", ["api", "--method", "POST", path, "--input", "-"], {
      input: JSON.stringify(payload),
      timeoutMs: 60_000,
      okCodes: [0, 1],
    });
    if (code === 0) return;
    const error = this.parseJson<GhApiError>(stdout);
    const details = (error?.errors ?? []).map((item) => (typeof item === "string" ? item : (item.message ?? [item.field, item.code].filter(Boolean).join(" "))));
    const message = [error?.message, ...details].filter(Boolean).join(": ") || stderr || stdout;
    throw new Error(this.describeWriteError(`${message}${error?.status ? ` (HTTP ${error.status})` : ""}`));
  }

  private describeWriteError(raw: string): string {
    const text = raw.trim().slice(0, 400);
    if (/one pending review/i.test(text)) {
      return "You already have a pending review on this PR on github.com. Submit or discard it there first; GitHub allows one pending review per person.";
    }
    if (/could not be resolved|part of the diff|line must be|start_line must be/i.test(text)) {
      return `GitHub only accepts line comments inside the PR's diff, and this line isn't in it. If the PR changed since Atlas mapped it, re-analyze and try again. (${text})`;
    }
    if (/bad credentials|HTTP 401|gh auth login/i.test(text)) return "GitHub didn't accept your gh login. Run `gh auth login` in a terminal and try again.";
    if (/HTTP 403|not accessible|permission/i.test(text)) return `Your GitHub account can't comment on this repository. (${text})`;
    return `GitHub refused it: ${text}`;
  }

  private parseJson<T>(text: string): T | null {
    try {
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  }

  async isAuthenticated(): Promise<boolean> {
    try {
      await this.runner.run("gh", ["auth", "status"], { timeoutMs: 20_000 });
      return true;
    } catch {
      return false;
    }
  }
}
