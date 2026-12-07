import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { languageForPath } from "@shared/languages";
import {
  atlasFooter,
  DiffSide,
  ReviewCommentState,
  ThreadState,
  type ChangedFile,
  type DraftComment,
  type LineComment,
  type PrConversation,
  type PrReviewComment,
  type PrReviewThread,
} from "@shared/types";
import { useTokenLines } from "../lib/SyntaxHighlighter";
import { useWorkspace } from "../lib/WorkspaceContext";
import { Avatar } from "./Home";
import { Markdown } from "./Markdown";
import { timeAgo } from "./Panels";

export interface LineAnchor {
  path: string;
  side: DiffSide;
  line: number;
}

export interface LineRange {
  path: string;
  side: DiffSide;
  start: number;
  end: number;
}

/** A diff line GitHub accepts comments on: which PR hunk it sits in, and its text. */
interface LineInfo {
  hunk: number;
  text: string;
}

enum EditorKind {
  New = "new",
  Reply = "reply",
}

/** Values double as the diff row class names. */
enum SuggestionLine {
  Add = "add",
  Del = "del",
}

enum ComposerTab {
  Write = "write",
  Preview = "preview",
}

type Editor = { id: number; text: string } & ({ kind: EditorKind.New; range: LineRange } | { kind: EditorKind.Reply; threadId: string });

interface CommentsApi {
  conversation: PrConversation | null;
  loadError: string | null;
  reload: () => void;
  drafts: DraftComment[];
  prAuthor: string;
  editor: Editor | null;
  lineInfo: (path: string, side: DiffSide, line: number) => LineInfo | undefined;
  threadsAt: (path: string, side: DiffSide, line: number) => PrReviewThread[];
  draftsAt: (path: string, side: DiffSide, line: number) => DraftComment[];
  unplacedThreads: (path: string) => PrReviewThread[];
  countIn: (path: string, ranges: { side: DiffSide; start: number; end: number }[]) => number;
  startSelection: (anchor: LineAnchor, extend: boolean) => void;
  extendSelection: (anchor: LineAnchor) => void;
  isSelected: (anchor: LineAnchor) => boolean;
  openReply: (threadId: string) => void;
  closeEditor: () => void;
  keepText: (editorId: number, text: string) => void;
  postSingle: (range: LineRange, text: string) => Promise<string | null>;
  addToReview: (range: LineRange, text: string) => Promise<string | null>;
  reply: (thread: PrReviewThread, text: string) => Promise<string | null>;
  setResolved: (thread: PrReviewThread, resolved: boolean) => Promise<string | null>;
  removeDraft: (id: string) => void;
  submitReview: (body: string) => Promise<string | null>;
  isShown: (threadId: string) => boolean;
  toggleShown: (threadId: string) => void;
}

const CommentsContext = createContext<CommentsApi | null>(null);

/** Null outside an inspector, where diffs show no comments. */
export function useComments(): CommentsApi | null {
  return useContext(CommentsContext);
}

// Kept across inspector open/close so reopening shows the last threads at once while they refresh.
const conversationCache = new Map<string, PrConversation>();

const anchorKey = (path: string, side: DiffSide, line: number) => `${path}\n${side}:${line}`;

function ipcMessage(caught: unknown): string {
  return caught instanceof Error ? caught.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(caught);
}

function lineIndex(file: ChangedFile | undefined): Map<string, LineInfo> {
  const index = new Map<string, LineInfo>();
  file?.hunks.forEach((hunk, hunkIndex) => {
    for (const line of hunk.lines) {
      if (line.kind !== "del" && line.newNo !== null) index.set(`${DiffSide.Right}:${line.newNo}`, { hunk: hunkIndex, text: line.text });
      if (line.kind !== "add" && line.oldNo !== null) index.set(`${DiffSide.Left}:${line.oldNo}`, { hunk: hunkIndex, text: line.text });
    }
  });
  return index;
}

function normalized(range: LineRange): LineRange {
  return { ...range, start: Math.min(range.start, range.end), end: Math.max(range.start, range.end) };
}

function toLineComment(range: LineRange, body: string): LineComment {
  return { path: range.path, side: range.side, line: range.end, startLine: range.start !== range.end ? range.start : null, body };
}

export function CommentsProvider({ children }: { children: ReactNode }) {
  const { model } = useWorkspace();
  const key = model.analysis.key;
  const [conversation, setConversation] = useState<PrConversation | null>(conversationCache.get(key) ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<DraftComment[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [selection, setSelection] = useState<LineRange | null>(null);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const lastAnchor = useRef<LineAnchor | null>(null);
  const editorIds = useRef(0);

  const accept = useCallback(
    (next: PrConversation) => {
      conversationCache.set(key, next);
      setConversation(next);
      setLoadError(null);
    },
    [key],
  );

  // Started inside a promise so a preload without these calls (an app not restarted since) shows an error instead of crashing.
  const reload = useCallback(() => {
    Promise.resolve()
      .then(() => window.atlas.prConversation(key))
      .then(accept)
      .catch((caught: unknown) => setLoadError(ipcMessage(caught)));
  }, [key, accept]);

  useEffect(() => {
    setConversation(conversationCache.get(key) ?? null);
    reload();
    let current = true;
    Promise.resolve()
      .then(() => window.atlas.getDraftComments(key))
      .then((saved) => current && setDrafts(saved))
      .catch((caught: unknown) => setLoadError(`Saved review comments didn't load: ${ipcMessage(caught)}`));
    return () => {
      current = false;
    };
  }, [key, reload]);

  const indexes = useMemo(() => new Map<string, Map<string, LineInfo>>(), [model]);
  const lineInfo = useCallback(
    (path: string, side: DiffSide, line: number) => {
      let index = indexes.get(path);
      if (!index) {
        index = lineIndex(model.files.get(path));
        indexes.set(path, index);
      }
      return index.get(`${side}:${line}`);
    },
    [indexes, model],
  );

  const threadIndex = useMemo(() => {
    const placed = new Map<string, PrReviewThread[]>();
    const unplaced = new Map<string, PrReviewThread[]>();
    for (const thread of conversation?.threads ?? []) {
      if (thread.line === null) unplaced.set(thread.path, [...(unplaced.get(thread.path) ?? []), thread]);
      else {
        const at = anchorKey(thread.path, thread.side, thread.line);
        placed.set(at, [...(placed.get(at) ?? []), thread]);
      }
    }
    return { placed, unplaced };
  }, [conversation]);

  const draftIndex = useMemo(() => {
    const placed = new Map<string, DraftComment[]>();
    for (const draft of drafts) {
      const at = anchorKey(draft.path, draft.side, draft.line);
      placed.set(at, [...(placed.get(at) ?? []), draft]);
    }
    return placed;
  }, [drafts]);

  const saveDrafts = useCallback(
    (next: DraftComment[]) => {
      setDrafts(next);
      void window.atlas.saveDraftComments(key, next);
    },
    [key],
  );

  // A drag that started on a line number ends wherever the mouse is released.
  useEffect(() => {
    if (!selection) return;
    const onUp = () => {
      setEditor({ id: ++editorIds.current, kind: EditorKind.New, range: normalized(selection), text: "" });
      setSelection(null);
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, [selection]);

  const api = useMemo<CommentsApi>(() => {
    const sameHunk = (a: LineAnchor, b: LineAnchor) =>
      a.path === b.path && a.side === b.side && lineInfo(a.path, a.side, a.line)?.hunk === lineInfo(b.path, b.side, b.line)?.hunk;
    return {
      conversation,
      loadError,
      reload,
      drafts,
      prAuthor: model.analysis.pr.author,
      editor,
      lineInfo,
      threadsAt: (path, side, line) => threadIndex.placed.get(anchorKey(path, side, line)) ?? [],
      draftsAt: (path, side, line) => draftIndex.get(anchorKey(path, side, line)) ?? [],
      unplacedThreads: (path) => threadIndex.unplaced.get(path) ?? [],
      countIn: (path, ranges) => {
        const inside = (side: DiffSide, line: number) => ranges.some((range) => range.side === side && line >= range.start && line <= range.end);
        const threads = (conversation?.threads ?? []).filter((thread) => thread.path === path && thread.line !== null && inside(thread.side, thread.line));
        return threads.length + drafts.filter((draft) => draft.path === path && inside(draft.side, draft.line)).length;
      },
      // GitHub needs a range's lines in one hunk, so shift-click and drag only extend within it.
      startSelection: (anchor, extend) => {
        const last = lastAnchor.current;
        if (extend && last && sameHunk(last, anchor)) {
          setSelection({ path: anchor.path, side: anchor.side, start: last.line, end: anchor.line });
          return;
        }
        lastAnchor.current = anchor;
        setSelection({ path: anchor.path, side: anchor.side, start: anchor.line, end: anchor.line });
      },
      extendSelection: (anchor) => {
        if (!selection || selection.end === anchor.line) return;
        if (!sameHunk({ path: selection.path, side: selection.side, line: selection.start }, anchor)) return;
        setSelection({ ...selection, end: anchor.line });
      },
      isSelected: (anchor) => {
        const range = selection ? normalized(selection) : editor?.kind === EditorKind.New ? editor.range : null;
        return !!range && range.path === anchor.path && range.side === anchor.side && anchor.line >= range.start && anchor.line <= range.end;
      },
      openReply: (threadId) => setEditor({ id: ++editorIds.current, kind: EditorKind.Reply, threadId, text: "" }),
      closeEditor: () => setEditor(null),
      keepText: (editorId, text) => setEditor((current) => (current && current.id === editorId ? { ...current, text } : current)),
      postSingle: async (range, text) => {
        try {
          accept(await window.atlas.postComment(key, toLineComment(range, text)));
          setEditor(null);
          return null;
        } catch (caught) {
          return ipcMessage(caught);
        }
      },
      addToReview: async (range, text) => {
        saveDrafts([...drafts, { ...toLineComment(range, text), id: crypto.randomUUID(), createdAt: new Date().toISOString() }]);
        setEditor(null);
        return null;
      },
      reply: async (thread, text) => {
        const first = thread.comments[0];
        if (!first) return "This conversation has no comment to reply to.";
        try {
          accept(await window.atlas.replyToComment(key, first.id, text));
          setEditor(null);
          return null;
        } catch (caught) {
          return ipcMessage(caught);
        }
      },
      setResolved: async (thread, resolved) => {
        try {
          accept(await window.atlas.setThreadResolved(key, thread.id, resolved));
          setShown((current) => new Set([...current].filter((id) => id !== thread.id)));
          return null;
        } catch (caught) {
          return ipcMessage(caught);
        }
      },
      removeDraft: (id) => saveDrafts(drafts.filter((draft) => draft.id !== id)),
      submitReview: async (body) => {
        try {
          accept(await window.atlas.submitReview(key, body, drafts));
          setDrafts([]);
          return null;
        } catch (caught) {
          return ipcMessage(caught);
        }
      },
      isShown: (threadId) => shown.has(threadId),
      toggleShown: (threadId) =>
        setShown((current) => {
          const next = new Set(current);
          if (next.has(threadId)) next.delete(threadId);
          else next.add(threadId);
          return next;
        }),
    };
  }, [conversation, loadError, reload, drafts, model, editor, lineInfo, threadIndex, draftIndex, selection, accept, key, saveDrafts, shown]);

  return <CommentsContext.Provider value={api}>{children}</CommentsContext.Provider>;
}

/** Gutter behaviour for one diff line: whether it takes comments, and the handlers for "+", shift-click and drag. */
export function useLineComment(anchor: LineAnchor | null) {
  const api = useComments();
  const commentable = !!api && !!anchor && !!api.lineInfo(anchor.path, anchor.side, anchor.line);
  return {
    commentable,
    selected: commentable && api!.isSelected(anchor!),
    onMouseDown: (event: MouseEvent) => {
      if (!commentable) return;
      event.preventDefault();
      api!.startSelection(anchor!, event.shiftKey);
    },
    onMouseEnter: () => {
      if (commentable) api!.extendSelection(anchor!);
    },
  };
}

export const bubbleIcon = (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    <path
      fill="currentColor"
      d="M1.75 1h12.5c.97 0 1.75.78 1.75 1.75v8.5c0 .97-.78 1.75-1.75 1.75H8.06l-2.57 2.57A1.46 1.46 0 0 1 3 14.54V13H1.75C.78 13 0 12.22 0 11.25v-8.5C0 1.78.78 1 1.75 1Z"
    />
  </svg>
);

const lineLabel = (start: number, end: number) => (start === end ? `line ${end}` : `lines ${start}–${end}`);

function threadRange(thread: PrReviewThread): LineRange | null {
  if (thread.line === null) return null;
  return { path: thread.path, side: thread.side, start: thread.startLine ?? thread.line, end: thread.line };
}

/** Threads, review drafts and an open composer that end on any of these lines, shown under them. */
export function InlineConversation({ path, anchors }: { path: string; anchors: { side: DiffSide; line: number }[] }) {
  const api = useComments();
  if (!api) return null;
  const threads = anchors.flatMap((anchor) => api.threadsAt(path, anchor.side, anchor.line));
  const drafts = anchors.flatMap((anchor) => api.draftsAt(path, anchor.side, anchor.line));
  const editor = api.editor;
  const composing =
    editor?.kind === EditorKind.New && editor.range.path === path && anchors.some((anchor) => anchor.side === editor.range.side && anchor.line === editor.range.end);
  if (threads.length === 0 && drafts.length === 0 && !composing) return null;
  return (
    <div className="cm-inline">
      {threads.map((thread) => (
        <ThreadView key={thread.id} thread={thread} />
      ))}
      {drafts.map((draft) => (
        <DraftView key={draft.id} draft={draft} />
      ))}
      {composing && editor && <Composer key={editor.id} editor={editor} />}
    </div>
  );
}

/** Threads GitHub can no longer place on a line of the current diff (outdated), or left on the whole file. */
export function UnplacedConversations({ path }: { path: string }) {
  const api = useComments();
  const threads = api?.unplacedThreads(path) ?? [];
  if (threads.length === 0) return null;
  return (
    <div className="cm-unplaced">
      <div className="cm-unplaced-label">
        {bubbleIcon} Not on a line of the current diff · {threads.length}
      </div>
      <div className="cm-inline">
        {threads.map((thread) => (
          <ThreadView key={thread.id} thread={thread} />
        ))}
      </div>
    </div>
  );
}

function ThreadView({ thread }: { thread: PrReviewThread }) {
  const api = useComments()!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resolved = thread.state === ThreadState.Resolved;
  const range = threadRange(thread);
  const label = range ? `Conversation on ${lineLabel(range.start, range.end)}` : thread.originalLine ? `Conversation on original line ${thread.originalLine}` : "Conversation on the file";
  const count = `${thread.comments.length} comment${thread.comments.length === 1 ? "" : "s"}`;

  if (resolved && !api.isShown(thread.id)) {
    return (
      <div className="cm-thread">
        <button className="cm-collapsed" onClick={() => api.toggleShown(thread.id)}>
          <span className="ok">✓</span>
          <span>
            <strong>Resolved</strong> {label.charAt(0).toLowerCase() + label.slice(1)} · {count}
          </span>
          {thread.outdated && <span className="pill outdated">Outdated</span>}
          <span className="spacer" />
          <span className="show">Show</span>
        </button>
      </div>
    );
  }

  const replying = api.editor?.kind === EditorKind.Reply && api.editor.threadId === thread.id ? api.editor : null;
  const toggleResolved = async () => {
    setBusy(true);
    setError(await api.setResolved(thread, !resolved));
    setBusy(false);
  };
  return (
    <div className="cm-thread">
      <div className="cm-top">
        {bubbleIcon}
        <span>{label}</span>
        {thread.outdated && (
          <span className="pill outdated" title="The code changed after this conversation started">
            Outdated
          </span>
        )}
        {resolved && <span className="pill resolved">Resolved</span>}
        <span className="spacer" />
        {resolved && (
          <button className="link" onClick={() => api.toggleShown(thread.id)}>
            Hide
          </button>
        )}
      </div>
      {thread.outdated && thread.originalText !== null && (
        <div className="cm-orig">
          <span className="ln">{thread.originalLine}</span>
          <span className="old">{thread.originalText}</span>
        </div>
      )}
      {thread.comments.map((comment) => (
        <CommentView key={comment.id} comment={comment} range={range} />
      ))}
      {replying ? (
        <Composer key={replying.id} editor={replying} thread={thread} />
      ) : (
        thread.canReply && (
          <div className="cm-reply-row">
            <Avatar login={api.conversation?.viewer || "you"} />
            <button className="cm-reply" onClick={() => api.openReply(thread.id)}>
              Reply…
            </button>
          </div>
        )
      )}
      {(resolved ? thread.canUnresolve : thread.canResolve) && (
        <div className="cm-foot">
          <button className="btn ghost small" disabled={busy} onClick={() => void toggleResolved()}>
            {busy ? <span className="spinner" /> : null}
            {resolved ? "Unresolve conversation" : "Resolve conversation"}
          </button>
          {error && <span className="cm-error">{error}</span>}
        </div>
      )}
    </div>
  );
}

function CommentView({ comment, range }: { comment: PrReviewComment; range: LineRange | null }) {
  const api = useComments()!;
  return (
    <div className="cm-comment">
      <Avatar login={comment.author} />
      <div className="cm-main">
        <div className="cm-head">
          <span className="login">{comment.author}</span>
          {comment.author === api.prAuthor && <span className="pill author">Author</span>}
          <button className="time link" title={new Date(comment.createdAt).toLocaleString()} onClick={() => void window.atlas.openExternal(comment.url)}>
            {timeAgo(comment.createdAt)}
          </button>
          {comment.state === ReviewCommentState.Pending && (
            <span className="pill pending" title="In a review you started on github.com and haven't submitted">
              Pending
            </span>
          )}
        </div>
        <div className="cm-body">
          <CommentBody body={comment.body} range={range} />
        </div>
      </div>
    </div>
  );
}

function DraftView({ draft }: { draft: DraftComment }) {
  const api = useComments()!;
  const range: LineRange = { path: draft.path, side: draft.side, start: draft.startLine ?? draft.line, end: draft.line };
  return (
    <div className="cm-thread">
      <div className="cm-top">
        {bubbleIcon}
        <span>Review comment on {lineLabel(range.start, range.end)}</span>
        <span className="spacer" />
        <button className="link" onClick={() => api.removeDraft(draft.id)}>
          Remove
        </button>
      </div>
      <div className="cm-comment">
        <Avatar login={api.conversation?.viewer || "you"} />
        <div className="cm-main">
          <div className="cm-head">
            <span className="login">{api.conversation?.viewer || "You"}</span>
            <span className="time">{timeAgo(draft.createdAt)}</span>
            <span className="pill pending" title="Posted when you finish your review">
              Pending
            </span>
          </div>
          <div className="cm-body">
            <CommentBody body={`${draft.body}\n\n${atlasFooter}`} range={range} />
          </div>
        </div>
      </div>
    </div>
  );
}

const suggestionFence = /```suggestion[^\n]*\n([\s\S]*?)\n?```/g;

/** A comment's markdown, with GitHub suggestion blocks shown as a small diff and the Atlas footer set apart. */
function CommentBody({ body, range }: { body: string; range: LineRange | null }) {
  let text = body.trimEnd();
  const viaAtlas = text.endsWith(atlasFooter);
  if (viaAtlas) text = text.slice(0, -atlasFooter.length).trimEnd();
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(suggestionFence)) {
    const start = match.index ?? 0;
    if (text.slice(last, start).trim()) parts.push(<Markdown key={`t${start}`} text={text.slice(last, start)} />);
    parts.push(<Suggestion key={`s${start}`} code={match[1]} range={range} />);
    last = start + match[0].length;
  }
  if (text.slice(last).trim()) parts.push(<Markdown key="end" text={text.slice(last)} />);
  return (
    <>
      {parts}
      {viaAtlas && <div className="cm-via">{atlasFooter}</div>}
    </>
  );
}

function Suggestion({ code, range }: { code: string; range: LineRange | null }) {
  const api = useComments();
  const oldLines: string[] = [];
  if (api && range && range.side === DiffSide.Right) {
    for (let line = range.start; line <= range.end; line++) {
      const info = api.lineInfo(range.path, range.side, line);
      if (info) oldLines.push(info.text);
    }
  }
  const newLines = code.split("\n");
  const language = range ? languageForPath(range.path) : null;
  const oldTokens = useTokenLines(oldLines.length ? oldLines.join("\n") : null, language);
  const newTokens = useTokenLines(code, language);
  const row = (kind: SuggestionLine, text: string, index: number, tokens: ReturnType<typeof useTokenLines>) => {
    const line = tokens?.[index];
    return (
      <div key={`${kind}${index}`} className={`diff-cell ${kind}`}>
        <span className="diff-sign">{kind === SuggestionLine.Add ? "+" : "−"}</span>
        <span className="diff-text">
          {line && line.map((token) => token.content).join("") === text
            ? line.map((token, tokenIndex) => (
                <span key={tokenIndex} className="tok" style={token.htmlStyle}>
                  {token.content}
                </span>
              ))
            : text || " "}
        </span>
      </div>
    );
  };
  return (
    <div className="cm-sugg">
      <div className="cm-sugg-head">Suggested change</div>
      <div className="diff-table">
        {oldLines.map((text, index) => row(SuggestionLine.Del, text, index, oldTokens))}
        {newLines.map((text, index) => row(SuggestionLine.Add, text, index, newTokens))}
      </div>
    </div>
  );
}

function Composer({ editor, thread }: { editor: Editor; thread?: PrReviewThread }) {
  const api = useComments()!;
  const [text, setText] = useState(editor.text);
  const [tab, setTab] = useState(ComposerTab.Write);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(text);
  latest.current = text;

  useEffect(() => {
    area.current?.focus({ preventScroll: true });
    // Keeps what was typed when the composer scrolls away with its inspector.
    return () => api.keepText(editor.id, latest.current);
  }, []);

  const range = editor.kind === EditorKind.New ? editor.range : thread ? threadRange(thread) : null;
  const suggestLines: string[] | null = (() => {
    if (!range || range.side !== DiffSide.Right) return null;
    const lines: string[] = [];
    for (let line = range.start; line <= range.end; line++) {
      const info = api.lineInfo(range.path, range.side, line);
      if (!info) return null;
      lines.push(info.text);
    }
    return lines;
  })();
  const empty = !text.trim();

  const insertSuggestion = () => {
    if (!suggestLines) return;
    const block = "```suggestion\n" + suggestLines.join("\n") + "\n```";
    const at = area.current?.selectionStart ?? text.length;
    const before = text.slice(0, at);
    setText(before + (before && !before.endsWith("\n") ? "\n" : "") + block + "\n" + text.slice(at));
    setTab(ComposerTab.Write);
    requestAnimationFrame(() => area.current?.focus({ preventScroll: true }));
  };

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const failure = await action();
    setBusy(false);
    if (failure) setError(failure);
  };

  return (
    <div className="cm-composer">
      {editor.kind === EditorKind.New && (
        <div className="cm-range">
          Commenting on {lineLabel(editor.range.start, editor.range.end)} <span className="muted">· {editor.range.side === DiffSide.Left ? "old code" : "new code"}</span>
        </div>
      )}
      <div className="cm-tabs">
        <button className={`cm-tab ${tab === ComposerTab.Write ? "active" : ""}`} onClick={() => setTab(ComposerTab.Write)}>
          Write
        </button>
        <button className={`cm-tab ${tab === ComposerTab.Preview ? "active" : ""}`} onClick={() => setTab(ComposerTab.Preview)}>
          Preview
        </button>
        <button
          className="btn ghost small"
          disabled={!suggestLines}
          onClick={insertSuggestion}
          title={suggestLines ? `Insert a suggestion block with the selected ${range && range.start !== range.end ? "lines" : "line"}` : "Suggestions apply to new code only"}
        >
          ± Suggest change
        </button>
      </div>
      {tab === ComposerTab.Write ? (
        <textarea
          ref={area}
          className="cm-text"
          value={text}
          placeholder={editor.kind === EditorKind.New ? "Leave a comment" : "Reply…"}
          onChange={(event) => setText(event.target.value)}
        />
      ) : (
        <div className="cm-preview">{empty ? <p className="muted">Nothing to preview</p> : <CommentBody body={`${text}\n\n${atlasFooter}`} range={range} />}</div>
      )}
      <div className="cm-atlas">
        Atlas adds: <span className="cm-footer-text">{atlasFooter}</span>
        <span className="spacer" />
        Markdown supported
      </div>
      {error && <div className="cm-error block">{error}</div>}
      <div className="cm-actions">
        <span className="spacer" />
        <button className="btn ghost small" disabled={busy} onClick={api.closeEditor}>
          Cancel
        </button>
        {editor.kind === EditorKind.New ? (
          <>
            <button className="btn small" disabled={empty || busy} onClick={() => void run(() => api.postSingle(editor.range, text))}>
              {busy && <span className="spinner" />} Add single comment
            </button>
            <button className="btn small primary" disabled={empty || busy} onClick={() => void run(() => api.addToReview(editor.range, text))}>
              {api.drafts.length > 0 ? "Add review comment" : "Start a review"}
            </button>
          </>
        ) : (
          <button className="btn small primary" disabled={empty || busy || !thread} onClick={() => thread && void run(() => api.reply(thread, text))}>
            {busy && <span className="spinner" />} Reply
          </button>
        )}
      </div>
    </div>
  );
}

/** The in-progress review in the inspector header, and GitHub problems that stop Atlas from posting. */
export function ReviewBar() {
  const api = useComments();
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  if (!api) return null;
  const pending = api.drafts.length;
  const pendingOnGitHub = api.conversation?.pendingOnGitHub ?? null;

  const submit = async () => {
    setBusy(true);
    setError(null);
    const failure = await api.submitReview(summary);
    setBusy(false);
    if (failure) return setError(failure);
    setOpen(false);
    setSummary("");
    setNotice(`Review submitted · ${pending} comment${pending === 1 ? "" : "s"} posted to GitHub`);
  };

  return (
    <>
      {api.loadError && (
        <div className="cm-bar warn">
          <span>GitHub comments didn't load: {api.loadError}</span>
          <span className="spacer" />
          <button className="btn ghost small" onClick={api.reload}>
            Retry
          </button>
        </div>
      )}
      {pendingOnGitHub !== null && (
        <div className="cm-bar warn" title="GitHub allows one pending review per person">
          <span>
            You have an unsubmitted review on github.com ({pendingOnGitHub} comment{pendingOnGitHub === 1 ? "" : "s"}). Submit or discard it there before Atlas can post a review.
          </span>
        </div>
      )}
      {notice && <div className="cm-bar ok">{notice}</div>}
      {pending > 0 && (
        <div className="cm-bar review">
          <span className="rv-dot" />
          <span>
            Review in progress:{" "}
            <strong>
              {pending} pending comment{pending === 1 ? "" : "s"}
            </strong>
          </span>
          <span className="spacer" />
          <button className="btn small primary" onClick={() => setOpen(!open)}>
            Finish review ▾
          </button>
          {open && (
            <div className="cm-review-pop">
              <div className="rp-title">Finish your review</div>
              <textarea className="cm-text" value={summary} placeholder="Leave a comment" onChange={(change) => setSummary(change.target.value)} autoFocus />
              <div className="cm-atlas">
                Atlas adds: <span className="cm-footer-text">{atlasFooter}</span>
              </div>
              {error && <div className="cm-error block">{error}</div>}
              <div className="rp-actions">
                <button className="btn ghost small" disabled={busy} onClick={() => setOpen(false)}>
                  Cancel
                </button>
                <button className="btn small primary" disabled={busy} onClick={() => void submit()}>
                  {busy && <span className="spinner" />} Submit review
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
