import { useRef, useState, type ReactNode } from "react";
import type { NarrativeComponent } from "@shared/narrative";
import { languageForPath } from "@shared/languages";
import { isMarkdownPath, isTestPath } from "@shared/paths";
import { DiffSide, type CallEdge, type ChangedFile, type CodeSymbol, type Delta, type FileStatus, type LanguageId, type SymbolKind } from "@shared/types";
import { useTokenLines } from "../lib/SyntaxHighlighter";
import { useWorkspace } from "../lib/WorkspaceContext";
import { CodeBlock, CodeDiff, HunkDiff, LineText, wordMarks } from "./CodeDiff";
import { DiffStat } from "./Home";
import { Markdown } from "./Markdown";
import { MarkdownFileView } from "./MarkdownPreview";
import { severityOrder } from "./Panels";
import { bubbleIcon, CommentsProvider, ReviewBar, UnplacedConversations, useComments } from "./PrComments";

interface Props {
  id: string;
  width: number;
  onClose: () => void;
  /** Steps to the previous or next changed function, as j / k do; without it the header has no step buttons. */
  onStep?: (direction: 1 | -1) => void;
  hideTests?: boolean;
  isolateId?: string | null;
}

const deltaLabel: Record<Delta, string> = { added: "Added", modified: "Modified", removed: "Removed", unchanged: "Unchanged" };
const kindGlyph: Record<SymbolKind, string> = { function: "ƒ", method: "{}", class: "◇" };
const languageLabel: Record<LanguageId, string> = { python: "Python", typescript: "TypeScript", tsx: "TSX", javascript: "JavaScript" };
const fileDelta: Record<FileStatus, Delta> = { added: "added", modified: "modified", removed: "removed", renamed: "modified" };
const wholeFile = Number.MAX_SAFE_INTEGER;

export function Inspector({ id, width, onClose, onStep, hideTests = false, isolateId = null }: Props) {
  const { model } = useWorkspace();
  const entity = model.resolve(id);
  return (
    <aside className="inspector" style={{ width }}>
      <CommentsProvider>
        {entity?.kind === "symbol" && <SymbolDetails key={id} symbol={entity.symbol} onClose={onClose} onStep={onStep} hideTests={hideTests} isolated={isolateId === id} />}
        {entity?.kind === "component" && <ComponentDetails key={id} component={entity.component} onClose={onClose} isolated={isolateId === id} />}
        {entity?.kind === "file" && <FileDetails key={id} path={entity.path} onClose={onClose} />}
        {entity?.kind === "dir" && <DirDetails key={id} path={entity.path} onClose={onClose} />}
        {entity?.kind === "step" && <EmptyDetails text="Step selected in the flow view." onClose={onClose} />}
        {!entity && <EmptyDetails text="Nothing selected." onClose={onClose} />}
      </CommentsProvider>
    </aside>
  );
}

interface SectionLink {
  id: string;
  label: ReactNode;
  count?: number;
}

interface FrameProps {
  onClose: () => void;
  crumbs: ReactNode;
  nav?: ReactNode;
  glyph: string;
  delta: Delta;
  title: ReactNode;
  titleClass?: string;
  viewed?: boolean;
  pills: ReactNode;
  actions: ReactNode;
  sections: SectionLink[] | null;
  callouts?: ReactNode;
  children: ReactNode;
}

/** The scrolling inspector: a sticky header with the section bar, callouts, then the sections. */
function InspectorFrame({ onClose, crumbs, nav, glyph, delta, title, titleClass = "", viewed, pills, actions, sections, callouts, children }: FrameProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState(sections?.[0]?.id ?? null);

  const sectionTop = (sectionId: string) => scroller.current?.querySelector<HTMLElement>(`[data-section="${sectionId}"]`)?.offsetTop ?? null;
  const onScroll = () => {
    const element = scroller.current;
    if (!element || !head.current) return;
    setScrolled(element.scrollTop > 4);
    if (!sections?.length) return;
    const offset = head.current.offsetHeight + 12;
    let current = sections[0].id;
    for (const section of sections) {
      const top = sectionTop(section.id);
      if (top !== null && top - offset <= element.scrollTop) current = section.id;
    }
    if (element.scrollTop + element.clientHeight >= element.scrollHeight - 4) current = sections[sections.length - 1].id;
    setActive(current);
  };
  const jump = (sectionId: string) => {
    const top = sectionTop(sectionId);
    if (top === null || !head.current) return;
    scroller.current?.scrollTo({ top: Math.max(0, top - head.current.offsetHeight - 4), behavior: "smooth" });
  };

  return (
    <div className="insp-scroll" ref={scroller} onScroll={onScroll}>
      <div className={`insp-head ${scrolled ? "scrolled" : ""}`} ref={head}>
        <div className="insp-row1">
          {crumbs}
          {nav}
          <button className="icon-btn" onClick={onClose} title="Close (Esc)">
            ×
          </button>
        </div>
        <div className="insp-title-row">
          <span className={`kind-badge delta-${delta}`}>{glyph}</span>
          <h2 className={`insp-title ${titleClass}`}>{title}</h2>
          {viewed && <span className="viewed-flag">✓ Viewed</span>}
        </div>
        <div className="insp-pills">{pills}</div>
        <div className="insp-actions">{actions}</div>
        <ReviewBar />
        {sections ? (
          <nav className="insp-jump">
            {sections.map((section) => (
              <button key={section.id} className={active === section.id ? "active" : ""} onClick={() => jump(section.id)}>
                {section.label}
                {section.count !== undefined && <span className="n">{section.count}</span>}
              </button>
            ))}
          </nav>
        ) : (
          <div className="insp-head-gap" />
        )}
      </div>
      {callouts}
      <div className="insp-body">{children}</div>
    </div>
  );
}

function Section({ id, title, count, meta, collapsible = true, children }: { id: string; title: ReactNode; count?: number; meta?: ReactNode; collapsible?: boolean; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <section className={`insp-sec ${collapsed ? "collapsed" : ""}`} data-section={id}>
      <div className={`sec-head ${collapsible ? "toggleable" : ""}`} onClick={collapsible ? () => setCollapsed(!collapsed) : undefined}>
        {collapsible && <span className="chev">›</span>}
        <span className="sec-title">{title}</span>
        {count !== undefined && <span className="sec-count">{count}</span>}
        <span className="sec-meta">{meta}</span>
      </div>
      {!collapsed && <div className="sec-content">{children}</div>}
    </section>
  );
}

function PathCrumbs({ path, fileLink }: { path: string; fileLink: boolean }) {
  const { reveal } = useWorkspace();
  const parts = path.split("/");
  const file = parts.pop() ?? path;
  return (
    <div className="insp-crumbs" title={path}>
      <span>
        {parts.map((part, index) => (
          <span key={index}>
            {part}
            <span className="sep">/</span>
          </span>
        ))}
        {fileLink ? (
          <button className="crumb-link" onClick={() => reveal(path)} title="Open the file">
            {file}
          </button>
        ) : (
          file
        )}
      </span>
    </div>
  );
}

function DeltaPill({ delta }: { delta: Delta }) {
  return (
    <span className={`pill delta-${delta}`}>
      <span className="dot" />
      {deltaLabel[delta]}
    </span>
  );
}

function CountsPill({ additions, deletions }: { additions: number; deletions: number }) {
  if (!additions && !deletions) return null;
  return (
    <span className="pill plain mono">
      <Counts additions={additions} deletions={deletions} />
      <DiffStat additions={additions} deletions={deletions} />
    </span>
  );
}

function Counts({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="counts">
      <span className="plus">+{additions}</span> <span className="minus">−{deletions}</span>
    </span>
  );
}

function ViewedButton({ viewed, label, shortcut, onToggle }: { viewed: boolean; label: string; shortcut?: string; onToggle: () => void }) {
  return (
    <button className={`btn small ${viewed ? "viewed" : "primary"}`} onClick={onToggle}>
      {viewed ? (
        <>
          <span className="label">✓ Viewed</span>
          <span className="undo">Mark unviewed</span>
        </>
      ) : (
        label
      )}
      {shortcut && <span className={`kbd ${viewed ? "" : "on-accent"}`}>{shortcut}</span>}
    </button>
  );
}

function ProgressMeter({ viewed, total, label = "viewed" }: { viewed: number; total: number; label?: string }) {
  if (total === 0) return null;
  return (
    <span className="insp-meter" title={`${viewed} of ${total} ${label}`}>
      <span>
        {viewed} / {total} {label}
      </span>
      <span className={`meter ${viewed === total ? "done" : ""}`}>
        <span style={{ width: `${(viewed / total) * 100}%` }} />
      </span>
    </span>
  );
}

function CommentCount({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className="meta-chip cm-count" title={`${count} conversation${count === 1 ? "" : "s"} from GitHub and your review`}>
      {bubbleIcon} {count}
    </span>
  );
}

function splitName(qualified: string): { owner: string; name: string } {
  const dot = qualified.lastIndexOf(".");
  return dot < 0 ? { owner: "", name: qualified } : { owner: qualified.slice(0, dot + 1), name: qualified.slice(dot + 1) };
}

function SymbolDetails({ symbol, onClose, onStep, hideTests, isolated }: { symbol: CodeSymbol; onClose: () => void; onStep: Props["onStep"]; hideTests: boolean; isolated: boolean }) {
  const { model, reveal, isolate, review, toggleViewed, github } = useWorkspace();
  const comments = useComments();
  const side = symbol.head ?? symbol.base!;
  const viewed = review.viewed.includes(symbol.id);
  const reviewable = model.reviewItems.some((item) => item.id === symbol.id);
  const note = model.note(symbol.id);
  const attention = [...model.attentionFor(symbol.id)].sort((a, b) => severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity));
  const callers = model.callers(symbol.id);
  const callees = model.callees(symbol.id);
  const componentId = model.componentOfSymbol.get(symbol.id);
  const component = componentId ? model.components.get(componentId) : undefined;
  const moved = symbol.movedFrom ? model.symbols.get(symbol.movedFrom) : null;
  const dangling = callers.filter((edge) => edge.dangling).map((edge) => model.symbols.get(edge.from)).filter((caller): caller is CodeSymbol => !!caller);
  const stepList = model.changedSymbols.filter((candidate) => !hideTests || !isTestPath(candidate.path));
  const position = stepList.findIndex((candidate) => candidate.id === symbol.id);
  const { owner, name } = splitName(model.label(symbol));
  const showsBase = symbol.base && symbol.delta !== "added";
  const ranges = [
    ...(symbol.head ? [{ side: DiffSide.Right, start: symbol.head.startLine, end: symbol.head.endLine }] : []),
    ...(showsBase && symbol.base ? [{ side: DiffSide.Left, start: symbol.base.startLine, end: symbol.base.endLine }] : []),
  ];
  const threads = symbol.delta === "unchanged" ? 0 : (comments?.countIn(symbol.path, ranges) ?? 0);
  const hasClaude = !!note || attention.length > 0;
  const diffLink = symbol.delta === "added" ? "New code" : symbol.delta === "removed" ? "Removed code" : symbol.delta === "unchanged" ? "Code" : "Diff";
  const diffTitle = symbol.delta === "modified" ? "Before → After" : diffLink;
  const signatureChanged = !!symbol.base && !!symbol.head && symbol.base.signature !== symbol.head.signature;

  const sections: SectionLink[] = [
    {
      id: "code",
      label: (
        <>
          {diffLink}
          {threads > 0 && (
            <span className="n cm-count">
              {bubbleIcon} {threads}
            </span>
          )}
        </>
      ),
    },
    ...(hasClaude
      ? [
          {
            id: "claude",
            label: (
              <>
                <span className="spark">✦</span> Claude{attention.some((item) => item.severity === "high") && <span className="sev" />}
              </>
            ),
            count: attention.length || undefined,
          },
        ]
      : []),
    { id: "signature", label: "Signature" },
    { id: "callers", label: "← Callers", count: callers.length },
    { id: "callees", label: "Calls →", count: callees.length },
  ];

  const callouts = (
    <>
      {moved && (
        <div className="insp-callout info">
          <span className="ico">⇢</span>
          <div>
            Moved from{" "}
            <button className="md-link code" onClick={() => reveal(moved.id)}>
              {moved.path}
            </button>{" "}
            with the same body.
          </div>
        </div>
      )}
      {symbol.delta === "removed" && dangling.length > 0 && (
        <div className="insp-callout danger">
          <span className="ico">!</span>
          <div>
            <strong>Removed, but still called.</strong>{" "}
            {dangling.map((caller, index) => (
              <span key={caller.id}>
                {index > 0 && ", "}
                <button className="md-link code" onClick={() => reveal(caller.id)}>
                  {model.label(caller)}
                </button>
              </span>
            ))}{" "}
            {dangling.length > 1 ? "call" : "calls"} it{dangling.every((caller) => !caller.inPr) ? " from outside the PR" : ""}.
          </div>
        </div>
      )}
    </>
  );

  return (
    <InspectorFrame
      onClose={onClose}
      crumbs={<PathCrumbs path={symbol.path} fileLink={!!model.resolve(symbol.path)} />}
      nav={
        onStep &&
        stepList.length > 0 && (
          <div className="step-nav" title="Previous / next changed function (k / j)">
            <button onClick={() => onStep(-1)}>‹</button>
            <span>{position >= 0 ? `${position + 1} of ${stepList.length} changed` : `${stepList.length} changed`}</span>
            <button onClick={() => onStep(1)}>›</button>
          </div>
        )
      }
      glyph={kindGlyph[symbol.kind]}
      delta={symbol.delta}
      title={
        <>
          <span className="owner">{owner}</span>
          <span className="name">{name}</span>
        </>
      }
      titleClass={symbol.delta === "removed" ? "removed" : ""}
      viewed={viewed}
      pills={
        <>
          <DeltaPill delta={symbol.delta} />
          <span className="pill plain">{symbol.kind}</span>
          <CountsPill additions={symbol.additions} deletions={symbol.deletions} />
          <span className="pill plain range">
            L{side.startLine}–{side.endLine}
            {symbol.base && symbol.head && symbol.base.startLine !== symbol.head.startLine && (
              <span className="was">
                {" "}
                (was {symbol.base.startLine}–{symbol.base.endLine})
              </span>
            )}
          </span>
          {symbol.formattingOnly && <span className="pill plain">formatting only</span>}
          {!symbol.inPr && <span className="pill neighbour">outside PR</span>}
          {review.changedSinceViewed.includes(symbol.id) && !viewed && (
            <span className="pill warn" title="You marked this viewed, then a new commit changed it">
              ↻ Changed since you viewed
            </span>
          )}
          {component && (
            <button className="pill link" onClick={() => reveal(component.id)} title="Show in Architecture">
              ▣ {component.label} ›
            </button>
          )}
        </>
      }
      actions={
        <>
          {reviewable && <ViewedButton viewed={viewed} label="Mark viewed" shortcut="V" onToggle={() => toggleViewed([symbol.id], !viewed)} />}
          <button className={`btn small ${isolated ? "on" : "ghost"}`} onClick={() => isolate(isolated ? null : symbol.id)}>
            {isolated ? "Isolated" : "Isolate"} <span className="kbd">I</span>
          </button>
          <span className="spacer" />
          <button
            className="btn ghost small"
            title={`Opens the ${symbol.head ? "head" : "base"} version, lines ${side.startLine}–${side.endLine}`}
            onClick={() => github.open(github.blob(symbol.path, symbol.head ? "head" : "base", side.startLine, side.endLine))}
          >
            GitHub{symbol.head ? "" : " (base)"} ↗
          </button>
          {symbol.inPr && (
            <button className="btn ghost small" title="Opens this file in the PR's Files changed tab" onClick={() => void github.prDiff(symbol.path).then((url) => github.open(url))}>
              PR diff ↗
            </button>
          )}
        </>
      }
      sections={sections}
      callouts={callouts}
    >
      <Section
        id="code"
        title={diffTitle}
        collapsible={false}
        meta={
          <>
            <CommentCount count={threads} />
            {(symbol.additions > 0 || symbol.deletions > 0) && <Counts additions={symbol.additions} deletions={symbol.deletions} />}
          </>
        }
      >
        {symbol.delta === "unchanged" ? (
          symbol.kind !== "class" && <CodeBlock code={side.code} startLine={side.startLine} language={languageForPath(symbol.path)} />
        ) : (
          <CodeDiff
            before={showsBase && symbol.base ? { code: symbol.base.code, startLine: symbol.base.startLine } : null}
            after={symbol.head ? { code: symbol.head.code, startLine: symbol.head.startLine } : null}
            language={languageForPath(symbol.path)}
            path={symbol.path}
            noun={symbol.kind}
          />
        )}
      </Section>
      {hasClaude && (
        <Section
          id="claude"
          title={
            <>
              <span className="spark">✦</span> Claude
            </>
          }
        >
          <div className="claude-box">
            {attention.map((item) => (
              <div key={item.id} className={`attn ${item.severity}`}>
                <span className={`sev-pill ${item.severity}`}>{item.severity}</span>
                <Markdown text={item.note} />
              </div>
            ))}
            {note && (
              <div className="claude-note">
                <div className="who">
                  <span>✦</span>Claude's note
                </div>
                <Markdown text={note} />
              </div>
            )}
          </div>
        </Section>
      )}
      <Section id="signature" title="Signature" meta={signatureChanged && <span className="meta-chip modified">changed</span>}>
        <SignatureView symbol={symbol} />
      </Section>
      <Section
        id="callers"
        title={
          <>
            <span className="arrow">←</span> Callers &amp; users
          </>
        }
        count={callers.length}
        meta={<TraceSummary edges={callers} direction="callers" />}
      >
        <TraceList edges={callers} direction="callers" />
      </Section>
      <Section
        id="callees"
        title={
          <>
            Calls <span className="arrow">→</span>
          </>
        }
        count={callees.length}
        meta={<TraceSummary edges={callees} direction="callees" />}
      >
        <TraceList edges={callees} direction="callees" />
      </Section>
    </InspectorFrame>
  );
}

function SignatureView({ symbol }: { symbol: CodeSymbol }) {
  const language = languageForPath(symbol.path);
  const flat = (signature: string) => signature.replace(/\s*\n\s*/g, " ").trim();
  const before = symbol.base ? flat(symbol.base.signature) : null;
  const after = symbol.head ? flat(symbol.head.signature) : null;
  const changed = before !== null && after !== null && before !== after;
  const beforeTokens = useTokenLines(changed ? before : null, language);
  const afterTokens = useTokenLines(after ?? before, language);
  if (!changed) {
    return (
      <div className="sig">
        <div className="sig-line">
          <span className="sg" />
          <span className="tx">
            <LineText text={after ?? before ?? ""} tokens={afterTokens?.[0] ?? null} marks={null} markClass="" skip={0} />
          </span>
        </div>
      </div>
    );
  }
  const marks = wordMarks(before, after);
  return (
    <div className="sig">
      <div className="sig-line del">
        <span className="sg">−</span>
        <span className="tx">
          <LineText text={before} tokens={beforeTokens?.[0] ?? null} marks={marks?.left ?? null} markClass="word-del" skip={0} />
        </span>
      </div>
      <div className="sig-line add">
        <span className="sg">+</span>
        <span className="tx">
          <LineText text={after} tokens={afterTokens?.[0] ?? null} marks={marks?.right ?? null} markClass="word-add" skip={0} />
        </span>
      </div>
    </div>
  );
}

type TraceDirection = "callers" | "callees";

function TraceSummary({ edges, direction }: { edges: CallEdge[]; direction: TraceDirection }) {
  const { model } = useWorkspace();
  const count = (test: (edge: CallEdge) => boolean) => edges.filter(test).length;
  const added = count((edge) => edge.delta === "added");
  const changed = count((edge) => edge.delta === "modified");
  const removed = count((edge) => edge.delta === "removed");
  const dangling = count((edge) => edge.dangling);
  const outside = count((edge) => model.symbols.get(direction === "callers" ? edge.from : edge.to)?.inPr === false);
  return (
    <>
      {added > 0 && <span className="meta-chip added">{added} new</span>}
      {changed > 0 && <span className="meta-chip modified">{changed} changed</span>}
      {removed > 0 && <span className="meta-chip removed">{removed} removed</span>}
      {dangling > 0 && (
        <span className="meta-chip removed">
          {dangling} still call{dangling > 1 ? "" : "s"} it
        </span>
      )}
      {outside > 0 && <span className="meta-chip neighbour">{outside} outside PR</span>}
    </>
  );
}

/** Call-site lines of an edge, from the side where the call exists. */
function callLines(edge: CallEdge): { lines: number[]; base: boolean } {
  if (!edge.lines) return { lines: [], base: false };
  if (edge.delta === "removed" || edge.lines.head.length === 0) return { lines: edge.lines.base, base: true };
  return { lines: edge.lines.head, base: false };
}

function TraceList({ edges, direction }: { edges: CallEdge[]; direction: TraceDirection }) {
  const { model, reveal, review } = useWorkspace();
  if (edges.length === 0) return <div className="empty-line">{direction === "callers" ? "Nothing in the map calls this." : "This doesn't call anything in the map."}</div>;
  const items = edges
    .map((edge) => ({ edge, symbol: model.symbols.get(direction === "callers" ? edge.from : edge.to) }))
    .filter((item): item is { edge: CallEdge; symbol: CodeSymbol } => !!item.symbol)
    .sort((a, b) => Number(b.symbol.inPr) - Number(a.symbol.inPr));
  const groups = new Map<string, typeof items>();
  for (const item of items) groups.set(item.symbol.path, [...(groups.get(item.symbol.path) ?? []), item]);
  return (
    <>
      {[...groups.entries()].map(([path, group]) => {
        const slash = path.lastIndexOf("/");
        return (
          <div key={path} className="trace-group">
            <div className="tfile">
              <span className="dir">{path.slice(0, slash + 1)}</span>
              <span className="fname">{path.slice(slash + 1)}</span>
              {group.every((item) => !item.symbol.inPr) && <span className="pill neighbour">outside PR</span>}
            </div>
            {group.map(({ edge, symbol }) => {
              const { owner, name } = splitName(model.label(symbol));
              const at = callLines(edge);
              const viewed = review.viewed.includes(symbol.id);
              return (
                <button key={edge.id} className="trow" onClick={() => reveal(symbol.id)} title={`Reveal ${model.label(symbol)} on the canvas`}>
                  <span className={`ddot ${symbol.inPr ? symbol.delta : "neighbour"}`} />
                  <span className={`name ${symbol.delta === "removed" ? "removed" : ""}`}>
                    <span className="owner">{owner}</span>
                    <span className="nm">{name}</span>
                  </span>
                  {at.lines.length > 0 && (
                    <span className="at" title={`${at.base ? "Call line before this PR" : "Call line"}${at.lines.length > 1 ? `s: ${at.lines.join(", ")}` : ""}`}>
                      {at.base ? "was " : ""}:{at.lines[0]}
                      {at.lines.length > 1 && ` +${at.lines.length - 1}`}
                    </span>
                  )}
                  <span className="right">
                    {edge.kind === "reference" && <span className="row-badge subtle">uses</span>}
                    {edge.delta !== "unchanged" && (
                      <span className={`row-badge ${edge.delta}`}>
                        {edge.kind === "reference" ? "use" : "call"} {edge.delta}
                      </span>
                    )}
                    {edge.dangling && <span className="row-badge removed">calls removed code</span>}
                    {viewed ? (
                      <span className="vcheck" title="Viewed">
                        ✓
                      </span>
                    ) : (
                      <span className="vslot" />
                    )}
                    <span className="go">›</span>
                  </span>
                </button>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

function SymbolRow({ symbol, line }: { symbol: CodeSymbol; line: boolean }) {
  const { model, reveal, review } = useWorkspace();
  const { owner, name } = splitName(model.label(symbol));
  const viewed = review.viewed.includes(symbol.id);
  const changedSince = review.changedSinceViewed.includes(symbol.id) && !viewed;
  return (
    <button className="trow" onClick={() => reveal(symbol.id)}>
      <span className={`ddot ${symbol.inPr ? symbol.delta : "neighbour"}`} />
      <span className={`name ${symbol.delta === "removed" ? "removed" : ""}`}>
        <span className="owner">{owner}</span>
        <span className="nm">{name}</span>
      </span>
      {line && <span className="at">:{model.line(symbol)}</span>}
      {symbol.kind === "class" && <span className="kindtag">class</span>}
      <span className="right">
        {changedSince && (
          <span className="row-badge warn" title="You marked this viewed, then a new commit changed it">
            changed
          </span>
        )}
        {symbol.additions > 0 || symbol.deletions > 0 ? <Counts additions={symbol.additions} deletions={symbol.deletions} /> : <span className="row-badge subtle">unchanged</span>}
        {viewed ? <span className="vcheck">✓</span> : <span className="vslot" />}
        <span className="go">›</span>
      </span>
    </button>
  );
}

function DeltaChips({ deltas }: { deltas: Delta[] }) {
  return (
    <>
      {(["added", "modified", "removed"] as const).map((delta) => {
        const count = deltas.filter((candidate) => candidate === delta).length;
        return count > 0 ? (
          <span key={delta} className={`meta-chip ${delta}`}>
            {count} {delta}
          </span>
        ) : null;
      })}
    </>
  );
}

function ComponentDetails({ component, onClose, isolated }: { component: NarrativeComponent; onClose: () => void; isolated: boolean }) {
  const { model, reveal, isolate, review } = useWorkspace();
  const lane = model.narrative?.lanes.find((candidate) => candidate.id === component.lane);
  const symbols = component.symbolIds.map((id) => model.symbols.get(id)).filter((symbol): symbol is CodeSymbol => !!symbol);
  const reviewIds = new Set(model.reviewableIds());
  const reviewable = symbols.filter((symbol) => reviewIds.has(symbol.id));
  const viewedCount = reviewable.filter((symbol) => review.viewed.includes(symbol.id)).length;
  const edges = model.narrative?.componentEdges.filter((edge) => edge.from === component.id || edge.to === component.id) ?? [];
  const revealPath = (path: string) => reveal(model.resolve(path) ? path : `dir:${path.replace(/\/$/, "")}`);

  const connections = (incoming: boolean) => {
    const list = edges.filter((edge) => (incoming ? edge.to : edge.from) === component.id);
    return (
      <>
        <div className="sub-label">
          {incoming ? "← Incoming" : "Outgoing →"} <span className="sec-count">{list.length}</span>
        </div>
        {list.map((edge) => {
          const otherId = incoming ? edge.from : edge.to;
          return (
            <button key={edge.id} className="trow" onClick={() => reveal(otherId)}>
              <span className={`ddot ${edge.delta}`} />
              <span className="name sans">{model.components.get(otherId)?.label ?? otherId}</span>
              {edge.label && <span className="sub">{edge.label}</span>}
              <span className="right">
                <span className="kindtag">{edge.kind}</span>
                {edge.delta !== "unchanged" && <span className={`row-badge ${edge.delta}`}>{edge.delta}</span>}
                <span className="go">›</span>
              </span>
            </button>
          );
        })}
      </>
    );
  };

  return (
    <InspectorFrame
      onClose={onClose}
      crumbs={
        <div className="insp-crumbs plain">
          <span>
            Architecture <span className="sep">›</span> {lane?.label ?? component.lane}
          </span>
        </div>
      }
      glyph="▣"
      delta={component.delta}
      title={component.label}
      titleClass="sans"
      pills={
        <>
          <DeltaPill delta={component.delta} />
          <span className="pill plain">{component.kind}</span>
        </>
      }
      actions={
        <>
          <button className={`btn small ${isolated ? "on" : "ghost"}`} onClick={() => isolate(isolated ? null : component.id)}>
            {isolated ? "Isolated" : "Isolate"} <span className="kbd">I</span>
          </button>
          <span className="spacer" />
          <ProgressMeter viewed={viewedCount} total={reviewable.length} label="functions viewed" />
        </>
      }
      sections={[
        {
          id: "summary",
          label: (
            <>
              <span className="spark">✦</span> Summary
            </>
          ),
        },
        { id: "code", label: "Code", count: symbols.length },
        { id: "paths", label: "Paths", count: component.paths.length },
        { id: "connections", label: "Connections", count: edges.length },
      ]}
    >
      <Section
        id="summary"
        title={
          <>
            <span className="spark">✦</span> Summary
          </>
        }
      >
        <div className="summary-card">
          <Markdown text={component.summary} />
        </div>
      </Section>
      <Section id="code" title="Code in this component" count={symbols.length} meta={<DeltaChips deltas={symbols.map((symbol) => symbol.delta)} />}>
        {symbols.length === 0 ? <div className="empty-line">No functions or classes mapped to this component.</div> : symbols.map((symbol) => <SymbolRow key={symbol.id} symbol={symbol} line={false} />)}
      </Section>
      <Section id="paths" title="Paths" count={component.paths.length}>
        {component.paths.length === 0 ? (
          <div className="empty-line">No paths.</div>
        ) : (
          component.paths.map((path) => (
            <button key={path} className="trow" onClick={() => revealPath(path)}>
              <span className="name path-row">{path}</span>
              <span className="right">
                <span className="go">›</span>
              </span>
            </button>
          ))
        )}
      </Section>
      <Section id="connections" title="Connections" count={edges.length}>
        {connections(true)}
        {connections(false)}
      </Section>
    </InspectorFrame>
  );
}

function FileDetails({ path, onClose }: { path: string; onClose: () => void }) {
  const { model, reveal, github, review, toggleViewed } = useWorkspace();
  const comments = useComments();
  const file = model.files.get(path);
  const reviewIds = model.reviewIdsForPath(path);
  const viewedCount = reviewIds.filter((id) => review.viewed.includes(id)).length;
  const fileViewed = reviewIds.length > 0 && viewedCount === reviewIds.length;
  const symbols = model.analysis.facts.symbols.filter((symbol) => symbol.path === path && symbol.kind !== "class").sort((a, b) => model.line(a) - model.line(b));
  const delta: Delta = file ? fileDelta[file.status] : "unchanged";
  const componentId = symbols.map((symbol) => model.componentOfSymbol.get(symbol.id)).find(Boolean) ?? model.narrative?.components.find((candidate) => candidate.paths.includes(path))?.id;
  const component = componentId ? model.components.get(componentId) : undefined;

  if (file && isMarkdownPath(path)) return <MarkdownDetails file={file} onClose={onClose} />;

  const threads = file
    ? (comments?.countIn(path, [
        { side: DiffSide.Right, start: 1, end: wholeFile },
        { side: DiffSide.Left, start: 1, end: wholeFile },
      ]) ?? 0) + (comments?.unplacedThreads(path).length ?? 0)
    : 0;
  const hasDiff = !!file && file.hunks.length > 0;
  const changedDeltas = symbols.filter((symbol) => symbol.delta !== "unchanged").map((symbol) => symbol.delta);

  return (
    <InspectorFrame
      onClose={onClose}
      crumbs={<PathCrumbs path={path} fileLink={false} />}
      glyph="▤"
      delta={delta}
      title={model.fileLabel(path)}
      viewed={fileViewed}
      pills={
        <>
          {file ? <DeltaPill delta={delta} /> : <span className="pill neighbour">outside PR</span>}
          {file?.status === "renamed" && file.previousPath && <span className="pill plain">from {file.previousPath}</span>}
          {file && <CountsPill additions={file.additions} deletions={file.deletions} />}
          {file?.language && <span className="pill plain">{languageLabel[file.language]}</span>}
          {component && (
            <button className="pill link" onClick={() => reveal(component.id)} title="Show in Architecture">
              ▣ {component.label} ›
            </button>
          )}
        </>
      }
      actions={
        <>
          {reviewIds.length > 0 && <ViewedButton viewed={fileViewed} label="Mark file viewed" onToggle={() => toggleViewed(reviewIds, !fileViewed)} />}
          {file && (
            <button className="btn ghost small" onClick={() => void github.prDiff(path).then((url) => github.open(url))}>
              PR diff ↗
            </button>
          )}
          <span className="spacer" />
          <ProgressMeter viewed={viewedCount} total={reviewIds.length} />
        </>
      }
      sections={[
        ...(hasDiff
          ? [
              {
                id: "filediff",
                label: (
                  <>
                    File diff
                    {threads > 0 && (
                      <span className="n cm-count">
                        {bubbleIcon} {threads}
                      </span>
                    )}
                  </>
                ),
              },
            ]
          : []),
        { id: "functions", label: "Functions", count: symbols.length },
      ]}
    >
      {file && hasDiff && (
        <Section
          id="filediff"
          title="File diff"
          collapsible={false}
          meta={
            <>
              <CommentCount count={threads} />
              <span className="muted tiny">
                {file.hunks.length} hunk{file.hunks.length === 1 ? "" : "s"}
              </span>
            </>
          }
        >
          <HunkDiff hunks={file.hunks} language={file.language} path={path} />
          <UnplacedConversations path={path} />
        </Section>
      )}
      <Section id="functions" title="Functions in this file" count={symbols.length} meta={<DeltaChips deltas={changedDeltas} />}>
        {symbols.length === 0 ? <div className="empty-line">No functions found in this file.</div> : symbols.map((symbol) => <SymbolRow key={symbol.id} symbol={symbol} line />)}
      </Section>
    </InspectorFrame>
  );
}

function MarkdownDetails({ file, onClose }: { file: ChangedFile; onClose: () => void }) {
  const { model, github, review, toggleViewed } = useWorkspace();
  const reviewIds = model.reviewIdsForPath(file.path);
  const viewedCount = reviewIds.filter((id) => review.viewed.includes(id)).length;
  const viewed = reviewIds.length > 0 && viewedCount === reviewIds.length;
  const delta = fileDelta[file.status];
  return (
    <InspectorFrame
      onClose={onClose}
      crumbs={<PathCrumbs path={file.path} fileLink={false} />}
      glyph="▤"
      delta={delta}
      title={model.fileLabel(file.path)}
      viewed={viewed}
      pills={
        <>
          <DeltaPill delta={delta} />
          <CountsPill additions={file.additions} deletions={file.deletions} />
          <span className="pill plain">Markdown</span>
        </>
      }
      actions={
        <>
          {reviewIds.length > 0 && <ViewedButton viewed={viewed} label="Mark file viewed" onToggle={() => toggleViewed(reviewIds, !viewed)} />}
          <button className="btn ghost small" onClick={() => void github.prDiff(file.path).then((url) => github.open(url))}>
            PR diff ↗
          </button>
          <span className="spacer" />
          <ProgressMeter viewed={viewedCount} total={reviewIds.length} />
        </>
      }
      sections={null}
    >
      <Section id="document" title="Document" collapsible={false}>
        <MarkdownFileView file={file} />
      </Section>
    </InspectorFrame>
  );
}

function DirDetails({ path, onClose }: { path: string; onClose: () => void }) {
  const { model, reveal, review } = useWorkspace();
  const files = model.analysis.facts.files.filter((file) => (file.path.lastIndexOf("/") < 0 ? "" : file.path.slice(0, file.path.lastIndexOf("/"))) === path);
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  const idsByFile = new Map(files.map((file) => [file.path, model.reviewIdsForPath(file.path)]));
  const allIds = [...idsByFile.values()].flat();
  const viewedAll = allIds.filter((id) => review.viewed.includes(id)).length;
  const delta = model.aggregateDelta(files.map((file) => fileDelta[file.status]));
  const parts = path.split("/").filter(Boolean);
  const name = parts.pop() ?? path;

  return (
    <InspectorFrame
      onClose={onClose}
      crumbs={
        <div className="insp-crumbs" title={path}>
          <span>
            {parts.map((part, index) => (
              <span key={index}>
                {part}
                <span className="sep">/</span>
              </span>
            ))}
          </span>
        </div>
      }
      glyph="▢"
      delta={delta}
      title={`${path ? name : "(root)"}/`}
      pills={
        <>
          <DeltaPill delta={delta} />
          <CountsPill additions={additions} deletions={deletions} />
          <span className="pill plain">
            {files.length} file{files.length === 1 ? "" : "s"}
          </span>
        </>
      }
      actions={
        <>
          <span className="spacer" />
          <ProgressMeter viewed={viewedAll} total={allIds.length} />
        </>
      }
      sections={null}
    >
      <Section id="files" title="Files" count={files.length} collapsible={false} meta={<DeltaChips deltas={files.map((file) => fileDelta[file.status])} />}>
        {files.map((file) => {
          const ids = idsByFile.get(file.path) ?? [];
          const viewed = ids.filter((id) => review.viewed.includes(id)).length;
          const done = ids.length > 0 && viewed === ids.length;
          return (
            <button key={file.path} className="trow" onClick={() => reveal(file.path)}>
              <span className={`ddot ${fileDelta[file.status]}`} />
              <span className="name">
                <span className="nm">{model.fileLabel(file.path)}</span>
              </span>
              {file.status === "added" && <span className="row-badge added">new file</span>}
              {file.status === "renamed" && <span className="row-badge subtle">renamed</span>}
              <span className="right">
                <Counts additions={file.additions} deletions={file.deletions} />
                {ids.length > 0 && (
                  <span className={`row-badge ${done ? "added" : ""}`} title="Review items viewed">
                    {done ? "✓ viewed" : `${viewed}/${ids.length} viewed`}
                  </span>
                )}
                <span className="go">›</span>
              </span>
            </button>
          );
        })}
      </Section>
    </InspectorFrame>
  );
}

function EmptyDetails({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div className="insp-scroll">
      <div className="insp-head">
        <div className="insp-row1">
          <span className="spacer" />
          <button className="icon-btn" onClick={onClose} title="Close (Esc)">
            ×
          </button>
        </div>
        <p className="muted">{text}</p>
      </div>
    </div>
  );
}
