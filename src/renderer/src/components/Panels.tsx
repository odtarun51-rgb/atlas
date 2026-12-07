import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Narrative } from "@shared/narrative";
import { isTestPath } from "@shared/paths";
import { fileReviewId } from "@shared/review";
import type { ChangedFile, CodeSymbol, Delta, FileStatus, PrUpdate, SymbolKind } from "@shared/types";
import { useWorkspace } from "../lib/WorkspaceContext";
import { Avatar } from "./Home";

export enum PanelId {
  Changes = "changes",
  Overlays = "overlays",
  Search = "search",
  Chat = "chat",
}

const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const searchIcon = (
  <svg {...iconProps}>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="m15.5 15.5 5 5" />
  </svg>
);

export const panelMeta: Record<PanelId, { label: string; key: string; icon: ReactNode }> = {
  [PanelId.Changes]: {
    label: "Changes",
    key: "g",
    icon: (
      <svg {...iconProps}>
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5" />
        <path d="M12 10.5v4M10 12.5h4M10 17h4" />
      </svg>
    ),
  },
  [PanelId.Overlays]: {
    label: "AI overlays",
    key: "d",
    icon: (
      <svg {...iconProps}>
        <path d="M12 3.5 3.5 8 12 12.5 20.5 8z" />
        <path d="m3.5 12 8.5 4.5 8.5-4.5" />
        <path d="m3.5 16 8.5 4.5 8.5-4.5" />
      </svg>
    ),
  },
  [PanelId.Search]: { label: "Search", key: "f", icon: searchIcon },
  [PanelId.Chat]: {
    label: "Ask",
    key: "k",
    icon: (
      <svg {...iconProps}>
        <path d="M20.5 15a2 2 0 0 1-2 2H8.5l-5 4V5.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z" />
        <path d="M12 6.8l.95 2.25 2.25.95-2.25.95L12 13.2l-.95-2.25L8.8 10l2.25-.95z" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
};

export function panelShortcut(panel: PanelId): string {
  return `⌃${panelMeta[panel].key.toUpperCase()}`;
}

export function PanelHead({ panel, onClose, children }: { panel: PanelId; onClose: () => void; children?: ReactNode }) {
  const shortcut = panelShortcut(panel);
  return (
    <div className="panel-head">
      <h2>{panelMeta[panel].label}</h2>
      <span className="kbd">{shortcut}</span>
      <span className="spacer" />
      {children}
      <button className="icon-btn panel-close" onClick={onClose} title={`Close panel (${shortcut})`}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M10 3.5 5.5 8l4.5 4.5" />
        </svg>
      </button>
    </div>
  );
}

export type AttentionItem = Narrative["attention"][number];
export const severityOrder: AttentionItem["severity"][] = ["high", "medium", "low"];

export function AttentionFlag({ items }: { items: AttentionItem[] }) {
  const worst = severityOrder.find((severity) => items.some((item) => item.severity === severity));
  if (!worst) return null;
  return (
    <span className={`attn-flag ${worst}`} title={`AI attention (${worst})`}>
      !
    </span>
  );
}

const kindGlyph: Record<SymbolKind, string> = { function: "ƒ", method: "{}", class: "◇" };

function symbolDeltaLabel(symbol: CodeSymbol): string {
  return symbol.formattingOnly ? "formatting only" : symbol.movedFrom ? "moved" : symbol.delta;
}

export function KindTile({ symbol }: { symbol: CodeSymbol }) {
  const delta: Delta = symbol.formattingOnly || symbol.movedFrom ? "unchanged" : symbol.delta;
  return (
    <span className={`kind-tile ${symbol.kind} delta-${delta}`} title={`${symbol.kind} · ${symbolDeltaLabel(symbol)}`}>
      {kindGlyph[symbol.kind]}
    </span>
  );
}

const fileStatusLetter: Record<FileStatus, string> = { added: "A", modified: "M", removed: "D", renamed: "R" };

export function FileStatusTile({ status }: { status: FileStatus }) {
  return (
    <span className={`file-status ${status}`} title={status}>
      {fileStatusLetter[status]}
    </span>
  );
}

/** Formatting-only and moved code is quick to skim, so it is marked apart from real edits. */
function SkimPill({ symbol }: { symbol: CodeSymbol }) {
  if (symbol.formattingOnly) return <span className="pill delta-unchanged" title="Only formatting changed">format</span>;
  if (symbol.movedFrom) return <span className="pill delta-unchanged" title={`Moved from ${symbol.movedFrom}`}>moved</span>;
  return null;
}

function DeltaPill({ symbol }: { symbol: CodeSymbol }) {
  if (symbol.delta === "unchanged") return null;
  if (symbol.formattingOnly || symbol.movedFrom) return <SkimPill symbol={symbol} />;
  return <span className={`pill delta-${symbol.delta}`}>{symbol.delta}</span>;
}

function LineCounts({ additions, deletions }: { additions: number; deletions: number }) {
  if (!additions && !deletions) return null;
  return (
    <span className="line-counts">
      {additions > 0 && <span className="plus">+{additions}</span>}
      {deletions > 0 && <span className="minus">−{deletions}</span>}
    </span>
  );
}

function Meter({ value, total, className = "" }: { value: number; total: number; className?: string }) {
  const done = total > 0 && value === total;
  return (
    <span className={`meter ${done ? "done" : ""} ${className}`}>
      <span style={{ width: `${total ? (value / total) * 100 : 0}%` }} />
    </span>
  );
}

enum ChangeFilter {
  All = "all",
  Unviewed = "unviewed",
  Changed = "changed",
  Flagged = "flagged",
}

const changeFilterLabels: Record<ChangeFilter, string> = {
  [ChangeFilter.All]: "All",
  [ChangeFilter.Unviewed]: "To review",
  [ChangeFilter.Changed]: "Changed",
  [ChangeFilter.Flagged]: "Flagged",
};

enum KindFilter {
  All = "all",
  Functions = "functions",
  Classes = "classes",
}

const kindFilterLabels: Record<KindFilter, string> = {
  [KindFilter.All]: "All",
  [KindFilter.Functions]: "Functions",
  [KindFilter.Classes]: "Classes",
};

interface ChangesProps {
  cursor: number;
  onStep: (direction: 1 | -1) => void;
  /** Set only when GitHub's head differs from the analysed one. */
  incoming: PrUpdate | null;
  refreshing: boolean;
  refreshError: string | null;
  onPull: () => void;
  /** Mirrors the canvas toggle so the list and the map agree. */
  hideTests: boolean;
  onToggleTests: () => void;
  onClose: () => void;
}

interface TreeFilter {
  symbolShown: (symbol: CodeSymbol) => boolean;
  cursorId: string | null;
}

export function ChangesPanel({ cursor, onStep, incoming, refreshing, refreshError, onPull, hideTests, onToggleTests, onClose }: ChangesProps) {
  const { model, review, toggleViewed } = useWorkspace();
  const [filter, setFilter] = useState<ChangeFilter>(ChangeFilter.All);
  const [kind, setKind] = useState<KindFilter>(KindFilter.All);
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const viewed = useMemo(() => new Set(review.viewed), [review.viewed]);
  const changedSince = useMemo(() => new Set(review.changedSinceViewed), [review.changedSinceViewed]);
  const reviewable = model.reviewableIds();
  const reviewIds = new Set(reviewable);
  const viewedCount = reviewable.filter((id) => viewed.has(id)).length;
  const percent = reviewable.length ? Math.round((viewedCount / reviewable.length) * 100) : 0;
  const allFiles = model.analysis.facts.files;
  const files = useMemo(() => (hideTests ? allFiles.filter((file) => !isTestPath(file.path)) : allFiles), [allFiles, hideTests]);
  const hiddenTests = allFiles.length - files.length;
  const hasTests = allFiles.some((file) => isTestPath(file.path));
  const hiddenTestItems = model.reviewItems.filter((item) => isTestPath(item.path)).length;
  const visibleChanges = hideTests ? model.changedSymbols.filter((symbol) => !isTestPath(symbol.path)) : model.changedSymbols;
  const position = cursor >= 0 ? visibleChanges.indexOf(model.changedSymbols[cursor]) : -1;
  const countDelta = (delta: Delta) => visibleChanges.filter((symbol) => symbol.delta === delta && !symbol.formattingOnly && !symbol.movedFrom).length;
  const formattingOnly = visibleChanges.filter((symbol) => symbol.formattingOnly).length;
  const moved = visibleChanges.filter((symbol) => symbol.movedFrom && !symbol.formattingOnly).length;
  const inScope = (path: string) => !hideTests || !isTestPath(path);
  const flaggedCount = model.narrative?.attention.length ?? 0;
  const filterCounts: Record<ChangeFilter, number> = {
    [ChangeFilter.All]: visibleChanges.length + model.reviewItems.filter((item) => !model.symbols.has(item.id) && inScope(item.path)).length,
    [ChangeFilter.Unviewed]: model.reviewItems.filter((item) => !viewed.has(item.id) && inScope(item.path)).length,
    [ChangeFilter.Changed]: changedSince.size,
    [ChangeFilter.Flagged]: flaggedCount,
  };
  const filterAvailable = (value: ChangeFilter) => (value === ChangeFilter.Changed || value === ChangeFilter.Flagged ? filterCounts[value] > 0 : true);
  const activeFilter = filterAvailable(filter) ? filter : ChangeFilter.All;

  const byDir = useMemo(() => {
    const groups = new Map<string, ChangedFile[]>();
    for (const file of files) {
      const dir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
      groups.set(dir, [...(groups.get(dir) ?? []), file]);
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [files]);

  const matchesFilter = (id: string): boolean => {
    switch (activeFilter) {
      case ChangeFilter.All:
        return true;
      case ChangeFilter.Unviewed:
        return reviewIds.has(id) && !viewed.has(id);
      case ChangeFilter.Changed:
        return changedSince.has(id);
      case ChangeFilter.Flagged:
        return model.attentionFor(id).length > 0;
    }
  };

  const symbolVisible = (symbol: CodeSymbol) =>
    (showUnchanged || symbol.delta !== "unchanged") &&
    (kind === KindFilter.All || (kind === KindFilter.Classes ? symbol.kind === "class" : symbol.kind !== "class")) &&
    (activeFilter === ChangeFilter.All || (symbol.kind !== "class" && matchesFilter(symbol.id)));
  const symbolShown = (symbol: CodeSymbol): boolean => symbolVisible(symbol) || model.children(symbol.id).some(symbolShown);

  const rootsOf = (path: string) => model.analysis.facts.symbols.filter((symbol) => symbol.path === path && symbol.inPr && !symbol.parentId);
  const fileVisible = (file: ChangedFile) => {
    const anySymbol = rootsOf(file.path).some(symbolShown);
    if (activeFilter !== ChangeFilter.All) {
      const fileItem = fileReviewId(file.path);
      const fileMatches = reviewIds.has(fileItem) && matchesFilter(fileItem);
      const pathFlagged = activeFilter === ChangeFilter.Flagged && model.attentionForPath(file.path).length > 0;
      return anySymbol || fileMatches || pathFlagged;
    }
    return kind === KindFilter.All || anySymbol;
  };

  const toggle = (key: string) => {
    const next = new Set(collapsed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setCollapsed(next);
  };

  const treeFilter: TreeFilter = { symbolShown, cursorId: model.changedSymbols[cursor]?.id ?? null };
  const dirs = byDir
    .map(([dir, dirFiles]) => ({ dir, key: `dir:${dir}`, files: dirFiles.filter(fileVisible), ids: dirFiles.flatMap((file) => model.reviewIdsForPath(file.path)) }))
    .filter((group) => group.files.length > 0);
  const notes = model.analysis.facts.notes;

  return (
    <>
      <PanelHead panel={PanelId.Changes} onClose={onClose}>
        <div className="stepper" title="Previous / next change (k / j)">
          <button onClick={() => onStep(-1)}>‹</button>
          <span>
            {position >= 0 ? position + 1 : "–"} / {visibleChanges.length}
          </span>
          <button onClick={() => onStep(1)}>›</button>
        </div>
      </PanelHead>
      <div className="panel-scroll">
        <IncomingBanner incoming={incoming} refreshing={refreshing} refreshError={refreshError} onPull={onPull} />

        <div className="panel-card">
          <span className="section-label">Reviewed in Atlas</span>
          <div className="progress-head">
            <span className="big">{viewedCount}</span>
            <span className="of">/ {reviewable.length} viewed</span>
            <span className="pct">{percent}%</span>
          </div>
          <Meter value={viewedCount} total={reviewable.length} />
          <div className="breakdown">
            {(["added", "modified", "removed"] as const).map((delta) =>
              countDelta(delta) > 0 ? (
                <span key={delta} className={`pill delta-${delta}`}>
                  {countDelta(delta)} {delta}
                </span>
              ) : null,
            )}
            <span className="muted">
              · {files.length} file{files.length === 1 ? "" : "s"}
            </span>
          </div>
          {(formattingOnly > 0 || moved > 0) && (
            <div className="hint">
              {[formattingOnly ? `${formattingOnly} formatting-only` : "", moved ? `${moved} moved` : ""].filter(Boolean).join(", ")}: quick to skim
            </div>
          )}
          {changedSince.size > 0 && (
            <div className="stale-line">
              ↻ {changedSince.size} you viewed changed since
              <button className="link" onClick={() => setFilter(ChangeFilter.Changed)}>
                Show
              </button>
            </div>
          )}
          {!review.githubSync.ok && (
            <div className="sync-err">
              ⚠ <span>{review.githubSync.message}</span>
            </div>
          )}
        </div>

        <div className="filters">
          <div className="filter-chips">
            {Object.values(ChangeFilter)
              .filter(filterAvailable)
              .map((value) => (
                <button key={value} className={`filter-chip ${activeFilter === value ? "active" : ""}`} onClick={() => setFilter(value)}>
                  {value === ChangeFilter.Flagged && <span className="warn-dot" />}
                  {changeFilterLabels[value]} <span className="count">{filterCounts[value]}</span>
                </button>
              ))}
          </div>
          <div className="filter-row">
            <div className="filter-seg">
              {Object.values(KindFilter).map((value) => (
                <button key={value} className={kind === value ? "active" : ""} onClick={() => setKind(value)}>
                  {kindFilterLabels[value]}
                </button>
              ))}
            </div>
            <span className="spacer" />
            <label className="toggle">
              <input type="checkbox" className="checkbox" checked={showUnchanged} onChange={(event) => setShowUnchanged(event.target.checked)} /> Unchanged
            </label>
          </div>
        </div>

        <div className="tree">
          {dirs.map(({ dir, key, files: dirFiles, ids }) => {
            const dirViewed = ids.filter((id) => viewed.has(id)).length;
            return (
              <div key={key} className="tree-dir">
                <button className="tree-row dir" onClick={() => toggle(key)}>
                  <span className="caret">{collapsed.has(key) ? "▸" : "▾"}</span>
                  <span className="tree-name">{dir || "(root)"}/</span>
                  {ids.length > 0 && (
                    <>
                      <span className="dir-count">
                        {dirViewed}/{ids.length}
                      </span>
                      <Meter value={dirViewed} total={ids.length} className="thin mini" />
                    </>
                  )}
                </button>
                {!collapsed.has(key) &&
                  dirFiles.map((file) => (
                    <FileRow key={file.path} file={file} roots={rootsOf(file.path)} collapsed={collapsed.has(file.path)} onToggle={() => toggle(file.path)} filter={treeFilter} />
                  ))}
              </div>
            );
          })}
          {dirs.length === 0 &&
            (activeFilter === ChangeFilter.Unviewed ? (
              <div className="panel-empty">
                <span className="glyph ok">✓</span>
                <strong>All caught up</strong>
                Everything in this PR is marked viewed.
              </div>
            ) : (
              <div className="panel-empty">
                <span className="glyph">∅</span>
                <strong>Nothing matches</strong>
                <button
                  className="link"
                  onClick={() => {
                    setFilter(ChangeFilter.All);
                    setKind(KindFilter.All);
                  }}
                >
                  Show all changes
                </button>
              </div>
            ))}
        </div>

        {hasTests && (
          <div className="tree-foot">
            {hiddenTests > 0 ? (
              <>
                {hiddenTests} test file{hiddenTests === 1 ? "" : "s"} hidden
                {hiddenTestItems > 0 && <span title="Progress still counts them">({hiddenTestItems} in progress)</span>}
              </>
            ) : (
              "Showing test files"
            )}
            <span className="spacer" />
            <button className="link" onClick={onToggleTests}>
              {hiddenTests > 0 ? "Show" : "Hide"}
            </button>
          </div>
        )}
        {showNotes && (
          <div className="parser-notes">
            {notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </div>
        )}
      </div>
      <div className="panel-foot">
        {notes.length > 0 && (
          <button className="link muted-link" onClick={() => setShowNotes(!showNotes)}>
            {showNotes ? "Hide" : "ⓘ"} {notes.length} parser note{notes.length === 1 ? "" : "s"}
          </button>
        )}
        <span className="spacer" />
        <button className="btn small" onClick={() => toggleViewed(reviewable, viewedCount < reviewable.length)}>
          {viewedCount < reviewable.length ? "Mark all viewed" : "Clear viewed"}
        </button>
      </div>
    </>
  );
}

function FileRow({ file, roots, collapsed, onToggle, filter }: { file: ChangedFile; roots: CodeSymbol[]; collapsed: boolean; onToggle: () => void; filter: TreeFilter }) {
  const { model, reveal, selectedIds, review, toggleViewed } = useWorkspace();
  const ids = model.reviewIdsForPath(file.path);
  const viewedCount = ids.filter((id) => review.viewed.includes(id)).length;
  const done = ids.length > 0 && viewedCount === ids.length;
  return (
    <>
      <div className={`tree-row file ${selectedIds.includes(file.path) ? "selected" : ""} ${file.excluded ? "excluded" : ""} ${done ? "viewed" : ""}`}>
        {ids.length > 0 ? (
          <input
            type="checkbox"
            className="checkbox"
            title="Viewed (in Atlas only)"
            checked={done}
            ref={(box) => {
              if (box) box.indeterminate = viewedCount > 0 && viewedCount < ids.length;
            }}
            onChange={(event) => toggleViewed(ids, event.target.checked)}
          />
        ) : (
          <span className="checkbox-spacer" />
        )}
        <button className="caret" onClick={onToggle}>
          {roots.length > 0 ? (collapsed ? "▸" : "▾") : ""}
        </button>
        <FileStatusTile status={file.status} />
        <button className="tree-name-btn" onClick={() => reveal(file.path)} title={file.path}>
          {model.fileLabel(file.path)}
          {file.previousPath && <span className="tree-sub">from {file.previousPath.split("/").pop()}</span>}
          {file.excluded && <span className="tree-sub">left out of the map</span>}
        </button>
        <AttentionFlag items={model.attentionForPath(file.path)} />
        <LineCounts additions={file.additions} deletions={file.deletions} />
        {ids.length > 1 && (
          <span className={`file-prog ${done ? "done" : ""}`}>
            {viewedCount}/{ids.length}
          </span>
        )}
      </div>
      {!collapsed && roots.map((symbol) => <SymbolRow key={symbol.id} symbol={symbol} depth={1} filter={filter} />)}
    </>
  );
}

function SymbolRow({ symbol, depth, filter }: { symbol: CodeSymbol; depth: number; filter: TreeFilter }) {
  const { model, reveal, selectedIds, review, toggleViewed } = useWorkspace();
  if (!filter.symbolShown(symbol)) return null;
  const viewed = review.viewed.includes(symbol.id);
  const reviewable = symbol.kind !== "class" && symbol.delta !== "unchanged";
  const classes = ["tree-row", "symbol", symbol.delta === "removed" ? "removed-symbol" : "", viewed ? "viewed" : "", selectedIds.includes(symbol.id) ? "selected" : "", filter.cursorId === symbol.id ? "cursor" : ""];
  return (
    <>
      <div className={classes.join(" ")} style={{ paddingLeft: 10 + depth * 16 }}>
        {Array.from({ length: depth }, (_, index) => (
          <span key={index} className="tree-guide" style={{ left: 20 + index * 16 }} />
        ))}
        {reviewable ? (
          <input type="checkbox" className="checkbox" checked={viewed} title="Viewed (v)" onChange={(event) => toggleViewed([symbol.id], event.target.checked)} />
        ) : (
          <span className="checkbox-spacer" />
        )}
        <KindTile symbol={symbol} />
        <button className="tree-name-btn" onClick={() => reveal(symbol.id)} title={symbol.qualifiedName}>
          {symbol.name}
        </button>
        <AttentionFlag items={model.attentionFor(symbol.id)} />
        {review.changedSinceViewed.includes(symbol.id) && (
          <span className="pill changed" title="You marked this viewed, then a new commit changed it">
            ↻ changed
          </span>
        )}
        <SkimPill symbol={symbol} />
        <LineCounts additions={symbol.additions} deletions={symbol.deletions} />
      </div>
      {model.children(symbol.id).map((child) => (
        <SymbolRow key={child.id} symbol={child} depth={depth + 1} filter={filter} />
      ))}
    </>
  );
}

/** Silent while up to date; like VS Code's sync button, it only appears once there are commits to pull. */
function IncomingBanner({ incoming, refreshing, refreshError, onPull }: Pick<ChangesProps, "incoming" | "refreshing" | "refreshError" | "onPull">) {
  const [showCommits, setShowCommits] = useState(false);
  if (refreshing) {
    return (
      <div className="incoming">
        <div className="busy-line">
          <span className="spinner" /> Pulling the latest commits and re-mapping…
        </div>
        <div className="hint">The map below stays usable until the new one is ready.</div>
      </div>
    );
  }
  if (refreshError) {
    return (
      <div className="panel-card error">
        <div className="title">Couldn't pull the new commits</div>
        <div className="hint">{refreshError}</div>
        <div>
          <button className="btn small" onClick={onPull}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!incoming) return null;
  const count = incoming.commits.length;
  const shown = showCommits ? incoming.commits : incoming.commits.slice(0, 1);
  return (
    <div className="incoming">
      <div className="incoming-top">
        <div>
          <div className="what">↓ {incoming.forcePushed ? "Force-pushed" : `${count} new commit${count === 1 ? "" : "s"}`}</div>
          <div className="sub">{incoming.forcePushed ? "The branch history was rewritten on GitHub" : "GitHub is ahead of this map"}</div>
        </div>
        <span className="spacer" />
        <button className="btn primary small" onClick={onPull} title="Pull the new commits and re-map the PR">
          Pull &amp; re-map
        </button>
      </div>
      {count > 0 && (
        <div className="incoming-commits">
          {shown.map((commit) => {
            const subject = commit.message.split("\n")[0];
            return (
              <div key={commit.sha} className="incoming-commit">
                <code>{commit.sha.slice(0, 7)}</code>
                <span className="message" title={commit.message}>
                  {subject}
                </span>
                <span className="meta">
                  <Avatar login={commit.author} />
                  {commit.author} · {timeAgo(commit.date)}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {count > 1 && (
        <button className="link" onClick={() => setShowCommits(!showCommits)}>
          {showCommits ? "Show less" : `Show all ${count} commits`}
        </button>
      )}
    </div>
  );
}

export function timeAgo(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function Highlighted({ text, query }: { text: string; query: string }) {
  const needle = query.trim().toLowerCase();
  const start = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (start < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, start + needle.length)}</mark>
      {text.slice(start + needle.length)}
    </>
  );
}

export function SearchPanel({ onClose }: { onClose: () => void }) {
  const { model, reveal, review } = useWorkspace();
  const [query, setQuery] = useState("");
  const [changedOnly, setChangedOnly] = useState(false);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return null;
    const components = [...model.components.values()].filter((component) => component.label.toLowerCase().includes(needle) && (!changedOnly || component.delta !== "unchanged"));
    const files = model.analysis.facts.files.filter((file) => file.path.toLowerCase().includes(needle));
    const symbols = model.analysis.facts.symbols
      .filter((symbol) => (symbol.qualifiedName.toLowerCase().includes(needle) || symbol.path.toLowerCase().includes(needle)) && (!changedOnly || symbol.delta !== "unchanged"))
      .slice(0, 80);
    const byPath = new Map<string, CodeSymbol[]>();
    for (const symbol of symbols) byPath.set(symbol.path, [...(byPath.get(symbol.path) ?? []), symbol]);
    const order = [...components.map((component) => component.id), ...files.map((file) => file.path), ...[...byPath.values()].flat().map((symbol) => symbol.id)];
    return { components, files, byPath, symbolCount: symbols.length, order };
  }, [query, changedOnly, model]);

  const activeId = results && results.order.length ? results.order[Math.min(active, results.order.length - 1)] : null;
  useEffect(() => {
    list.current?.querySelector(".search-result.active")?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const open = (id: string) => {
    if (results) setActive(Math.max(0, results.order.indexOf(id)));
    reveal(id);
  };
  const resultClass = (id: string) => `search-result ${activeId === id ? "active" : ""}`;
  const enter = <span className="kbd enter">↵</span>;

  return (
    <>
      <PanelHead panel={PanelId.Search} onClose={onClose} />
      <div className="panel-scroll">
        <div className="search-box">
          {searchIcon}
          <input
            autoFocus
            placeholder="Function, class, file or component"
            value={query}
            autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              const total = results?.order.length ?? 0;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setActive((current) => Math.max(0, Math.min(total - 1, current + (event.key === "ArrowDown" ? 1 : -1))));
              } else if (event.key === "Enter" && activeId) {
                reveal(activeId);
              } else if (event.key === "Escape") {
                event.currentTarget.blur();
              }
            }}
          />
          <span className="kbd">/</span>
        </div>
        <div className="search-results" ref={list}>
          {!results && (
            <>
              <div className="panel-empty">
                <span className="glyph">⌕</span>
                <strong>Find anything in this PR</strong>
                {model.analysis.facts.symbols.length} functions and classes, {model.analysis.facts.files.length} files
                {model.components.size > 0 ? `, ${model.components.size} components` : ""}
              </div>
              <div className="search-tips">
                <div>
                  <span className="kbd">/</span> opens Search from anywhere
                </div>
                <div>
                  <span className="kbd">↑</span>
                  <span className="kbd">↓</span> move · <span className="kbd">↵</span> open on the map
                </div>
              </div>
            </>
          )}
          {results && results.order.length === 0 && (
            <div className="panel-empty">
              <span className="glyph">∅</span>
              <strong>No matches for “{query}”</strong>
              Search covers function and class names, file paths and AI components.
              {changedOnly && (
                <button className="link" onClick={() => setChangedOnly(false)}>
                  Include unchanged code
                </button>
              )}
            </div>
          )}
          {results && results.order.length > 0 && (
            <>
              <div className="filter-row">
                <span className="hint">
                  {results.order.length} result{results.order.length === 1 ? "" : "s"}
                </span>
                <span className="spacer" />
                <label className="toggle">
                  <input type="checkbox" className="checkbox" checked={changedOnly} onChange={(event) => setChangedOnly(event.target.checked)} /> Changed only
                </label>
              </div>
              {results.components.length > 0 && (
                <div className="result-group">
                  <div className="result-head section-label">
                    Components <span className="count">{results.components.length}</span>
                  </div>
                  {results.components.map((component) => (
                    <button key={component.id} className={resultClass(component.id)} onClick={() => open(component.id)}>
                      <span className={`delta-dot delta-${component.delta}`} />
                      <span className="result-name plain">
                        <Highlighted text={component.label} query={query} />
                      </span>
                      <span className="result-sub">{component.kind}</span>
                      {enter}
                    </button>
                  ))}
                </div>
              )}
              {results.files.length > 0 && (
                <div className="result-group">
                  <div className="result-head section-label">
                    Files <span className="count">{results.files.length}</span>
                  </div>
                  {results.files.map((file) => {
                    const slash = file.path.lastIndexOf("/");
                    return (
                      <button key={file.path} className={resultClass(file.path)} onClick={() => open(file.path)}>
                        <FileStatusTile status={file.status} />
                        <span className="result-name" title={file.path}>
                          <Highlighted text={file.path.slice(slash + 1)} query={query} /> <span className="result-sub">{file.path.slice(0, Math.max(slash, 0))}</span>
                        </span>
                        {enter}
                      </button>
                    );
                  })}
                </div>
              )}
              {results.symbolCount > 0 && (
                <div className="result-group">
                  <div className="result-head section-label">
                    Functions &amp; classes <span className="count">{results.symbolCount}</span>
                  </div>
                  {[...results.byPath.entries()].map(([path, symbols]) => (
                    <div key={path} className="result-group">
                      <div className="result-path" title={path}>
                        {path}
                        {symbols[0].inPr ? "" : " · outside the PR"}
                      </div>
                      {symbols.map((symbol) => (
                        <button key={symbol.id} className={resultClass(symbol.id)} onClick={() => open(symbol.id)}>
                          <KindTile symbol={symbol} />
                          <span className="result-name">
                            <Highlighted text={model.label(symbol)} query={query} />
                          </span>
                          {review.viewed.includes(symbol.id) && (
                            <span className="viewed-tick" title="Viewed">
                              ✓
                            </span>
                          )}
                          <DeltaPill symbol={symbol} />
                          {enter}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
