import { Fragment, useMemo, useState, type ReactNode } from "react";
import { diffLines, diffWordsWithSpace } from "diff";
import { DiffSide, type DiffHunk, type LanguageId } from "@shared/types";
import { useTokenLines, type TokenLine } from "../lib/SyntaxHighlighter";
import { InlineConversation, useLineComment, type LineAnchor } from "./PrComments";

interface Props {
  before: { code: string; startLine: number } | null;
  after: { code: string; startLine: number } | null;
  language: LanguageId | null;
  /** The file the code lives in; turns on PR comments for lines inside the PR's diff. */
  path: string | null;
  /** What the code is ("function", "method", "class"), for the whole-added and whole-removed notes. */
  noun: string;
}

interface Cell {
  no: number;
  text: string;
  kind: "context" | "add" | "del";
}

interface Row {
  left: Cell | null;
  right: Cell | null;
}

type Segment = { type: "rows"; rows: Row[] } | { type: "gap"; rows: Row[] };

enum DiffMode {
  Unified = "unified",
  Split = "split",
}

/** Looks up the highlighted tokens for a line number on one side of a diff. */
type TokensFor = (cell: Cell, side: DiffSide) => TokenLine | null;

/** One side's text in pieces, marked where it differs from the paired line on the other side. */
export type WordMarks = { value: string; mark: boolean }[];

export function CodeDiff({ before, after, language, path, noun }: Props) {
  const [mode, setMode] = useState(DiffMode.Unified);
  const [withContext, setWithContext] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const rows = useMemo(() => buildRows(before, after), [before, after]);
  const segments = useMemo(() => (withContext ? [{ type: "rows" as const, rows }] : collapse(rows)), [rows, withContext]);
  const indent = useMemo(() => sharedIndent([before?.code, after?.code]), [before, after]);
  const beforeTokens = useTokenLines(before?.code ?? null, language);
  const afterTokens = useTokenLines(after?.code ?? null, language);
  const tokensFor: TokensFor = (cell, side) =>
    side === DiffSide.Left ? (beforeTokens?.[cell.no - (before?.startLine ?? 1)] ?? null) : (afterTokens?.[cell.no - (after?.startLine ?? 1)] ?? null);
  const whole = before && after ? null : (after ?? before);

  return (
    <div className="code-diff">
      <div className="diff-toolbar">
        {whole ? (
          <span className="muted small">
            Whole {noun} is {after ? "new" : "removed"} · {whole.code.split("\n").length} lines
          </span>
        ) : (
          <>
            <div className="segmented small">
              <button className={mode === DiffMode.Unified ? "active" : ""} onClick={() => setMode(DiffMode.Unified)}>
                Unified
              </button>
              <button className={mode === DiffMode.Split ? "active" : ""} onClick={() => setMode(DiffMode.Split)}>
                Before | After
              </button>
            </div>
            <div className="segmented small">
              <button className={!withContext ? "active" : ""} onClick={() => setWithContext(false)}>
                Exact
              </button>
              <button className={withContext ? "active" : ""} onClick={() => setWithContext(true)}>
                With context
              </button>
            </div>
          </>
        )}
      </div>
      <div className="diff-table">
        {segments.map((segment, index) =>
          segment.type === "gap" && !expanded.has(index) ? (
            <button key={index} className="diff-gap" onClick={() => setExpanded(new Set([...expanded, index]))}>
              ⋯ {segment.rows.length} unchanged line{segment.rows.length === 1 ? "" : "s"} <span className="muted">· show</span>
            </button>
          ) : (
            <DiffRows key={index} rows={segment.rows} mode={mode} tokensFor={tokensFor} indent={indent} path={path} />
          ),
        )}
      </div>
    </div>
  );
}

function buildRows(before: Props["before"], after: Props["after"]): Row[] {
  const changes = diffLines(before?.code ?? "", after?.code ?? "", { ignoreWhitespace: true });
  const rows: Row[] = [];
  let oldNo = before?.startLine ?? 1;
  let newNo = after?.startLine ?? 1;
  const split = (value: string) => value.replace(/\n$/, "").split("\n");

  for (let index = 0; index < changes.length; index++) {
    const change = changes[index];
    if (change.removed && changes[index + 1]?.added) {
      const removed = split(change.value);
      const added = split(changes[index + 1].value);
      for (let line = 0; line < Math.max(removed.length, added.length); line++) {
        rows.push({
          left: line < removed.length ? { no: oldNo++, text: removed[line], kind: "del" } : null,
          right: line < added.length ? { no: newNo++, text: added[line], kind: "add" } : null,
        });
      }
      index++;
    } else if (change.removed) {
      for (const text of split(change.value)) rows.push({ left: { no: oldNo++, text, kind: "del" }, right: null });
    } else if (change.added) {
      for (const text of split(change.value)) rows.push({ left: null, right: { no: newNo++, text, kind: "add" } });
    } else {
      for (const text of split(change.value)) {
        rows.push({ left: { no: oldNo++, text, kind: "context" }, right: { no: newNo++, text, kind: "context" } });
      }
    }
  }
  return rows;
}

const isContext = (row: Row) => row.left?.kind === "context" && row.right?.kind === "context";

function collapse(rows: Row[]): Segment[] {
  const segments: Segment[] = [];
  let index = 0;
  while (index < rows.length) {
    let end = index;
    while (end < rows.length && isContext(rows[end])) end++;
    const run = end - index;
    if (run > 8) {
      const keepHead = index === 0 ? 0 : 3;
      const keepTail = end === rows.length ? 0 : 3;
      if (keepHead) segments.push({ type: "rows", rows: rows.slice(index, index + keepHead) });
      segments.push({ type: "gap", rows: rows.slice(index + keepHead, end - keepTail) });
      if (keepTail) segments.push({ type: "rows", rows: rows.slice(end - keepTail, end) });
      index = end;
    } else if (run > 0) {
      segments.push({ type: "rows", rows: rows.slice(index, end) });
      index = end;
    } else {
      let changeEnd = index;
      while (changeEnd < rows.length && !isContext(rows[changeEnd])) changeEnd++;
      segments.push({ type: "rows", rows: rows.slice(index, changeEnd) });
      index = changeEnd;
    }
  }
  return segments;
}

/** How many leading characters every non-blank line shares, so a method body doesn't sit far to the right. */
function sharedIndent(codes: (string | undefined)[]): number {
  const lines = codes.flatMap((code) => (code ? code.split("\n") : [])).filter((line) => line.trim());
  if (lines.length === 0) return 0;
  let prefix = /^[ \t]*/.exec(lines[0])![0];
  for (const line of lines) {
    while (prefix && !line.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix.length;
}

/** Word marks for a removed/added pair, or null when the lines share too little for marks to help (as GitHub does). */
export function wordMarks(oldText: string, newText: string): { left: WordMarks; right: WordMarks } | null {
  const parts = diffWordsWithSpace(oldText, newText);
  const same = parts.filter((part) => !part.added && !part.removed && part.value.trim()).reduce((sum, part) => sum + part.value.length, 0);
  if (same / Math.max(oldText.trim().length, newText.trim().length, 1) <= 0.3) return null;
  return {
    left: parts.filter((part) => !part.added).map((part) => ({ value: part.value, mark: !!part.removed })),
    right: parts.filter((part) => !part.removed).map((part) => ({ value: part.value, mark: !!part.added })),
  };
}

/** Where a comment on this cell goes: removed lines on the old side, everything else on the new side. */
function anchorOf(row: Row, cell: Cell | null): { side: DiffSide; line: number } | null {
  if (!cell) return null;
  if (cell.kind === "del") return { side: DiffSide.Left, line: cell.no };
  if (cell.kind === "add") return { side: DiffSide.Right, line: cell.no };
  return row.right ? { side: DiffSide.Right, line: row.right.no } : null;
}

/** Comments may also sit on the old side of an unchanged line. */
function conversationAnchors(row: Row): { side: DiffSide; line: number }[] {
  const anchors: { side: DiffSide; line: number }[] = [];
  if (row.left) anchors.push({ side: DiffSide.Left, line: row.left.no });
  if (row.right) anchors.push({ side: DiffSide.Right, line: row.right.no });
  return anchors;
}

interface RowsProps {
  rows: Row[];
  mode: DiffMode;
  tokensFor: TokensFor;
  indent: number;
  path: string | null;
}

function DiffRows({ rows, mode, tokensFor, indent, path }: RowsProps) {
  const cell = (row: Row, which: Cell | null, side: DiffSide, marks: WordMarks | null) => (
    <CellView cell={which} anchor={path ? withPath(path, anchorOf(row, which)) : null} tokens={which && tokensFor(which, side)} marks={marks} indent={indent} />
  );
  const conversation = (key: string, anchors: { side: DiffSide; line: number }[]) =>
    path ? <InlineConversation key={key} path={path} anchors={anchors} /> : null;

  if (mode === DiffMode.Split) {
    return (
      <>
        {rows.map((row, index) => {
          const marks = row.left?.kind === "del" && row.right?.kind === "add" ? wordMarks(row.left.text, row.right.text) : null;
          return (
            <Fragment key={index}>
              <div className="diff-row split">
                {cell(row, row.left, DiffSide.Left, marks?.left ?? null)}
                {cell(row, row.right, DiffSide.Right, marks?.right ?? null)}
              </div>
              {conversation(`c${index}`, conversationAnchors(row))}
            </Fragment>
          );
        })}
      </>
    );
  }

  // Unified: each change block reads as all its removed lines, then all its added lines.
  const out: ReactNode[] = [];
  let block: Row[] = [];
  const flush = () => {
    const marks = block.map((row) => (row.left?.kind === "del" && row.right?.kind === "add" ? wordMarks(row.left.text, row.right.text) : null));
    block.forEach((row, index) => {
      if (!row.left) return;
      out.push(
        <div key={`d${row.left.no}`} className="diff-row">
          {cell(row, row.left, DiffSide.Left, marks[index]?.left ?? null)}
        </div>,
        conversation(`dc${row.left.no}`, [{ side: DiffSide.Left, line: row.left.no }]),
      );
    });
    block.forEach((row, index) => {
      if (!row.right) return;
      out.push(
        <div key={`a${row.right.no}`} className="diff-row">
          {cell(row, row.right, DiffSide.Right, marks[index]?.right ?? null)}
        </div>,
        conversation(`ac${row.right.no}`, [{ side: DiffSide.Right, line: row.right.no }]),
      );
    });
    block = [];
  };
  for (const row of rows) {
    if (!isContext(row)) {
      block.push(row);
      continue;
    }
    flush();
    out.push(
      <div key={`c${row.right!.no}`} className="diff-row">
        {cell(row, row.right, DiffSide.Right, null)}
      </div>,
      conversation(`cc${row.right!.no}`, conversationAnchors(row)),
    );
  }
  flush();
  return <>{out}</>;
}

function withPath(path: string, anchor: { side: DiffSide; line: number } | null): LineAnchor | null {
  return anchor ? { path, ...anchor } : null;
}

function CellView({ cell, anchor, tokens, marks, indent }: { cell: Cell | null; anchor: LineAnchor | null; tokens: TokenLine | null; marks: WordMarks | null; indent: number }) {
  const gutter = useLineComment(anchor);
  if (!cell) return <div className="diff-cell empty" />;
  return (
    <div className={`diff-cell ${cell.kind} ${gutter.commentable ? "commentable" : ""} ${gutter.selected ? "sel" : ""}`} onMouseEnter={gutter.onMouseEnter}>
      {gutter.commentable && (
        <button className="add-comment" title="Comment on this line. Shift-click or drag line numbers for a range." onMouseDown={gutter.onMouseDown}>
          +
        </button>
      )}
      <span className="diff-no" onMouseDown={gutter.onMouseDown}>
        {cell.no}
      </span>
      <span className="diff-sign">{cell.kind === "add" ? "+" : cell.kind === "del" ? "−" : " "}</span>
      <span className="diff-text">
        <LineText text={cell.text} tokens={tokens} marks={marks} markClass={cell.kind === "del" ? "word-del" : "word-add"} skip={indent} />
      </span>
    </div>
  );
}

/** Syntax colours and word marks together, with the shared indent left off. */
export function LineText({ text, tokens, marks, markClass, skip }: { text: string; tokens: TokenLine | null; marks: WordMarks | null; markClass: string; skip: number }) {
  // Tokens are only trusted when they spell the line exactly (a whitespace-only diff can disagree).
  const usable = tokens && tokens.map((token) => token.content).join("") === text ? tokens : null;
  const tokenAt: number[] = [];
  usable?.forEach((token, index) => {
    for (let char = 0; char < token.content.length; char++) tokenAt.push(index);
  });
  const segments = marks && marks.map((mark) => mark.value).join("") === text ? marks : [{ value: text, mark: false }];

  const out: ReactNode[] = [];
  let position = 0;
  segments.forEach((segment, segmentIndex) => {
    const pieces: ReactNode[] = [];
    let run = "";
    let runToken = -1;
    const flush = () => {
      if (!run) return;
      const token = runToken >= 0 ? usable![runToken] : null;
      pieces.push(
        token ? (
          <span key={pieces.length} className="tok" style={token.htmlStyle}>
            {run}
          </span>
        ) : (
          run
        ),
      );
      run = "";
    };
    for (const char of segment.value) {
      const at = position;
      position += char.length;
      if (at < skip) continue;
      const tokenIndex = usable ? (tokenAt[at] ?? -1) : -1;
      if (tokenIndex !== runToken) flush();
      runToken = tokenIndex;
      run += char;
    }
    flush();
    if (pieces.length === 0) return;
    out.push(
      segment.mark ? (
        <span key={segmentIndex} className={markClass}>
          {pieces}
        </span>
      ) : (
        <Fragment key={segmentIndex}>{pieces}</Fragment>
      ),
    );
  });
  return out.length ? <>{out}</> : <> </>;
}

/** A whole file's PR diff, hunk by hunk; each hunk folds under its header. */
export function HunkDiff({ hunks, language, path }: { hunks: DiffHunk[]; language: LanguageId | null; path: string | null }) {
  const [folded, setFolded] = useState<Set<number>>(new Set());
  const toggle = (index: number) => {
    const next = new Set(folded);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    setFolded(next);
  };
  return (
    <div className="code-diff">
      <div className="diff-table">
        {hunks.map((hunk, index) => (
          <Hunk key={index} hunk={hunk} language={language} path={path} folded={folded.has(index)} onToggle={() => toggle(index)} />
        ))}
      </div>
    </div>
  );
}

function Hunk({ hunk, language, path, folded, onToggle }: { hunk: DiffHunk; language: LanguageId | null; path: string | null; folded: boolean; onToggle: () => void }) {
  // Each side is highlighted as one block so multi-line strings and comments colour correctly.
  const oldSide = useMemo(() => hunk.lines.filter((line) => line.kind !== "add"), [hunk]);
  const newSide = useMemo(() => hunk.lines.filter((line) => line.kind !== "del"), [hunk]);
  const oldTokens = useTokenLines(oldSide.map((line) => line.text).join("\n"), language);
  const newTokens = useTokenLines(newSide.map((line) => line.text).join("\n"), language);
  const rows = useMemo(() => hunkRows(hunk), [hunk]);
  const oldIndex = useMemo(() => new Map(oldSide.map((line, index) => [line.oldNo, index])), [oldSide]);
  const newIndex = useMemo(() => new Map(newSide.map((line, index) => [line.newNo, index])), [newSide]);
  const tokensFor: TokensFor = (cell, side) => {
    const index = (side === DiffSide.Left ? oldIndex : newIndex).get(cell.no);
    return index === undefined ? null : ((side === DiffSide.Left ? oldTokens : newTokens)?.[index] ?? null);
  };
  const [, range, context] = /^(@@[^@]*@@)\s*(.*)$/.exec(hunk.header) ?? [hunk.header, hunk.header, ""];
  return (
    <div className={`diff-hunk ${folded ? "folded" : ""}`}>
      <button className="diff-hunk-header" onClick={onToggle}>
        <span className="chev">›</span>
        <span>{range}</span>
        <span className="ctx">{context}</span>
      </button>
      {!folded && <DiffRows rows={rows} mode={DiffMode.Unified} tokensFor={tokensFor} indent={0} path={path} />}
    </div>
  );
}

/** A hunk's lines as diff rows, pairing the n-th removed line of a change block with its n-th added line. */
function hunkRows(hunk: DiffHunk): Row[] {
  const rows: Row[] = [];
  let dels: Cell[] = [];
  let adds: Cell[] = [];
  const flush = () => {
    for (let index = 0; index < Math.max(dels.length, adds.length); index++) rows.push({ left: dels[index] ?? null, right: adds[index] ?? null });
    dels = [];
    adds = [];
  };
  for (const line of hunk.lines) {
    if (line.kind === "del") dels.push({ no: line.oldNo ?? 0, text: line.text, kind: "del" });
    else if (line.kind === "add") adds.push({ no: line.newNo ?? 0, text: line.text, kind: "add" });
    else {
      flush();
      rows.push({ left: { no: line.oldNo ?? 0, text: line.text, kind: "context" }, right: { no: line.newNo ?? 0, text: line.text, kind: "context" } });
    }
  }
  flush();
  return rows;
}

/** Plain code with its real line numbers, for code the PR didn't change. */
export function CodeBlock({ code, startLine, language }: { code: string; startLine: number; language: LanguageId | null }) {
  const tokens = useTokenLines(code, language);
  const indent = useMemo(() => sharedIndent([code]), [code]);
  return (
    <div className="code-diff">
      <div className="diff-table">
        {code.split("\n").map((text, index) => (
          <div key={index} className="diff-row">
            <div className="diff-cell context">
              <span className="diff-no">{startLine + index}</span>
              <span className="diff-text">
                <LineText text={text} tokens={tokens?.[index] ?? null} marks={null} markClass="" skip={indent} />
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
