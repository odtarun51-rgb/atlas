import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { Delta } from "@shared/types";
import type { ChangeCounts, FileChip, SpecNode } from "../graph/GraphBuilder";
import { useWorkspace } from "../lib/WorkspaceContext";
import { AttentionFlag, type AttentionItem } from "./Panels";

export interface NodeState {
  spec: SpecNode;
  selected: boolean;
  dimmed: boolean;
  highlighted: boolean;
  viewed: boolean;
  /** Viewed, then a newer commit changed its code. */
  stale: boolean;
  attention: AttentionItem[];
  /** Function rows inside this card that are selected (Module view). */
  selectedChips: string[];
  viewedChips: string[];
  /** Review items in a file card's file that are viewed, of how many (Module view). */
  progress: { done: number; total: number } | null;
  [key: string]: unknown;
}

export type AtlasNode = Node<NodeState>;

const kindIcon: Record<string, string> = {
  function: "ƒ",
  method: "{}",
  class: "◇",
  service: "▣",
  module: "▤",
  route: "⇄",
  job: "⟳",
  queue: "☰",
  datastore: "⛁",
  cache: "⚡",
  external: "☁",
  ui: "▭",
  config: "⚙",
  test: "✓",
  other: "•",
};

const changeKinds: (keyof ChangeCounts)[] = ["added", "modified", "removed"];

function classes(data: NodeState, base: string): string {
  return [
    base,
    `delta-${data.spec.delta}`,
    data.spec.neighbour ? "neighbour" : "",
    data.selected ? "is-selected" : "",
    data.dimmed ? "is-dimmed" : "",
    data.highlighted ? "is-highlighted" : "",
    data.viewed ? "is-viewed" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function DeltaPill({ delta, neighbour }: { delta: Delta; neighbour?: boolean }) {
  if (neighbour) return <span className="pill neighbour">outside PR</span>;
  if (delta === "unchanged") return null;
  return (
    <span className={`pill delta-${delta}`}>
      <span className="pill-dot" />
      {delta}
    </span>
  );
}

/** A function's one status: outside the PR, its kind when unchanged, or how it changed (format-only and moved read apart from real edits). */
function StatusPill({ spec }: { spec: SpecNode }) {
  if (spec.neighbour) return <DeltaPill delta={spec.delta} neighbour />;
  if (spec.delta === "unchanged") return <span className="card-kind">{spec.sublabel}</span>;
  if (spec.formattingOnly) {
    return (
      <span className="pill delta-unchanged" title="Only whitespace or formatting changed">
        ≡ format only
      </span>
    );
  }
  if (spec.movedFrom) {
    return (
      <span className="pill delta-unchanged" title={`Moved from ${spec.movedFrom}`}>
        ↪ moved
      </span>
    );
  }
  return <DeltaPill delta={spec.delta} />;
}

function LineCounts({ additions, deletions }: { additions: number; deletions: number }) {
  if (!additions && !deletions) return null;
  return (
    <span className="card-counts">
      {additions > 0 && <span className="plus">+{additions}</span>}
      {deletions > 0 && <span className="minus">−{deletions}</span>}
    </span>
  );
}

function Handles() {
  return (
    <>
      <Handle type="target" position={Position.Left} className="handle" isConnectable={false} />
      <Handle type="source" position={Position.Right} className="handle" isConnectable={false} />
    </>
  );
}

function ViewedMark() {
  return (
    <span className="viewed-mark" title="Viewed">
      ✓
    </span>
  );
}

export function SymbolNode({ data }: NodeProps<AtlasNode>) {
  const { spec } = data;
  return (
    <div className={classes(data, "card sym-card")}>
      <Handles />
      <div className="card-row">
        <span className="card-glyph">{kindIcon[spec.sublabel] ?? "ƒ"}</span>
        <span className="card-name" title={spec.id}>
          {spec.label}
        </span>
        <span className="card-badges">
          <AttentionFlag items={data.attention} />
          {data.viewed && <ViewedMark />}
        </span>
      </div>
      <div className="card-row card-meta">
        <StatusPill spec={spec} />
        {data.stale && (
          <span className="pill changed" title="You viewed this, then its code changed">
            changed since viewed
          </span>
        )}
        <LineCounts additions={spec.additions} deletions={spec.deletions} />
      </div>
      {spec.codeLines.length > 0 && (
        // `nowheel` lets two-finger scroll move the code instead of panning the canvas.
        <pre className="card-code nowheel">
          {spec.codeLines.map((line, index) => (
            <div key={index} className={`code-line ${line.kind}`}>
              <span className="code-mark">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</span>
              {line.text}
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

export function GroupNode({ data }: NodeProps<AtlasNode>) {
  const { spec } = data;
  if (spec.kind === "lane") {
    return (
      <div className="lane-frame">
        <Handles />
        <div className="lane-title">{spec.label}</div>
        <div className="lane-sub">{spec.sublabel}</div>
      </div>
    );
  }
  const file = spec.kind === "file-group";
  return (
    <div className={classes(data, `frame ${file ? "file-frame" : "class-frame"}`)}>
      <Handles />
      <div className="frame-head">
        <span className="frame-icon">{file ? "▤" : "◇"}</span>
        <span className="frame-name">{spec.label}</span>
        <span className="frame-path">{file ? `${spec.sublabel}/` : "class"}</span>
        <span className="frame-right">
          <DeltaPill delta={spec.delta} neighbour={spec.neighbour} />
          <LineCounts additions={spec.additions} deletions={spec.deletions} />
        </span>
      </div>
    </div>
  );
}

/** The class a method belongs to is greyed, so the method name stands out. */
function ChipName({ label }: { label: string }) {
  const dot = label.lastIndexOf(".");
  if (dot < 0) return <>{label}</>;
  return (
    <>
      <span className="muted">{label.slice(0, dot + 1)}</span>
      {label.slice(dot + 1)}
    </>
  );
}

function ChipList({ chips, selected, viewed }: { chips: FileChip[]; selected: string[]; viewed: string[] }) {
  const { reveal } = useWorkspace();
  if (chips.length === 0) return null;
  return (
    <div className="card-rows">
      {chips.map((chip) => (
        <button
          key={chip.id}
          className={`card-fn delta-${chip.delta}${selected.includes(chip.id) ? " is-selected" : ""}${viewed.includes(chip.id) ? " is-viewed" : ""}`}
          title={chip.label}
          onClick={(event) => {
            event.stopPropagation();
            reveal(chip.id);
          }}
        >
          <span className="fn-dot" />
          <span className="fn-name">
            <ChipName label={chip.label} />
          </span>
          {viewed.includes(chip.id) ? (
            <span className="fn-viewed">✓</span>
          ) : chip.formattingOnly ? (
            <span className="fn-note">format</span>
          ) : chip.moved ? (
            <span className="fn-note">moved</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function FileNode({ data }: NodeProps<AtlasNode>) {
  const { spec, progress } = data;
  return (
    <div className={classes(data, "card file-card")}>
      <Handles />
      <div className="card-row">
        <span className="card-glyph">{spec.markdown ? "¶" : "▤"}</span>
        <span className="card-name plain">{spec.label}</span>
        <span className="card-badges">
          <AttentionFlag items={data.attention} />
          <DeltaPill delta={spec.delta} neighbour={spec.neighbour} />
        </span>
      </div>
      <div className="card-row">
        <span className="card-sub">{spec.sublabel}</span>
        <LineCounts additions={spec.additions} deletions={spec.deletions} />
      </div>
      {spec.markdown && <div className="card-foot">Markdown · click to read the rendered file</div>}
      <ChipList chips={spec.chips} selected={data.selectedChips} viewed={data.viewedChips} />
      {progress && progress.total > 0 && (
        <div className="card-foot">
          <span>
            {progress.done}/{progress.total} viewed
          </span>
          <span className="card-bar">
            <span style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </span>
        </div>
      )}
    </div>
  );
}

export function DirNode({ data }: NodeProps<AtlasNode>) {
  const { spec } = data;
  const counts = spec.changeCounts;
  const present = changeKinds.filter((kind) => counts[kind] > 0);
  return (
    <div className={classes(data, "card dir-card")}>
      <Handles />
      <div className="card-row">
        <span className="card-glyph">▢</span>
        <span className="card-name plain">{spec.label}/</span>
        <span className="card-badges">
          <DeltaPill delta={spec.delta} neighbour={spec.neighbour} />
        </span>
      </div>
      <div className="card-row">
        <span className="card-sub">{spec.sublabel}</span>
        <LineCounts additions={spec.additions} deletions={spec.deletions} />
      </div>
      {present.length > 0 ? (
        <>
          <div className="mix-bar">
            {present.map((kind) => (
              <i key={kind} className={`delta-${kind}`} style={{ flexGrow: counts[kind] }} />
            ))}
          </div>
          <div className="mix-legend">
            {present.map((kind) => (
              <span key={kind}>
                <b className={`delta-text delta-${kind}`}>{counts[kind]}</b> {kind}
              </span>
            ))}
          </div>
        </>
      ) : (
        <div className="mix-legend">No changed functions</div>
      )}
    </div>
  );
}

export function ComponentNode({ data }: NodeProps<AtlasNode>) {
  const { spec } = data;
  return (
    <div className={classes(data, "card comp-card")}>
      <Handles />
      <div className="card-row">
        <span className="card-glyph">{kindIcon[spec.sublabel] ?? "•"}</span>
        <span className="card-name plain">{spec.label}</span>
      </div>
      <div className="card-row card-meta">
        <span className="card-kind">{spec.sublabel}</span>
        <DeltaPill delta={spec.delta} />
      </div>
      <ChipList chips={spec.chips} selected={data.selectedChips} viewed={data.viewedChips} />
    </div>
  );
}

export const nodeTypes = {
  symbol: SymbolNode,
  frame: GroupNode,
  file: FileNode,
  dir: DirNode,
  component: ComponentNode,
};

export function nodeTypeFor(spec: SpecNode): keyof typeof nodeTypes {
  switch (spec.kind) {
    case "symbol":
      return "symbol";
    case "file":
      return "file";
    case "dir":
      return "dir";
    case "component":
      return "component";
    default:
      return "frame";
  }
}
