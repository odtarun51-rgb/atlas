import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Background, BackgroundVariant, MiniMap, Panel, ReactFlow, useReactFlow, useStore, ViewportPortal } from "@xyflow/react";
import { toPng } from "html-to-image";
import type { Delta } from "@shared/types";
import { ElkLayouter, type PositionedNode } from "../graph/ElkLayouter";
import { EmptyReason, type GraphSpec, type Scope, type SpecNodeKind } from "../graph/GraphBuilder";
import { LegendFilter, type LegendKind } from "../graph/LegendFilter";
import { useWorkspace } from "../lib/WorkspaceContext";
import { CallPeek } from "./CallPeek";
import { NodePeek } from "./EdgePeek";
import { ArrowMarkers, arrowId, EdgeRouter, edgeTypes, lineDash, LineStyle, type AtlasEdge, type Box } from "./Edges";
import { nodeTypeFor, nodeTypes, type AtlasNode } from "./Nodes";
import type { AttentionItem } from "./Panels";

export interface FocusRequest {
  ids: string[];
  nonce: number;
}

/** Ways out of an empty or failed diagram. */
export interface EmptyActions {
  onScope: (scope: Scope) => void;
  /** Null while tests are already shown. */
  onShowTests: (() => void) | null;
  onOpenCode: () => void;
  onOpenFlows: () => void;
}

interface Props {
  spec: GraphSpec;
  focus: FocusRequest | null;
  exportName: string;
  onSelect: (id: string, additive: boolean) => void;
  onIsolate: (id: string) => void;
  onClear: () => void;
  /** The line ⌘→ / ⌘← has picked; Enter follows it. */
  edgeCursor: { edgeId: string; targetId: string; position: string } | null;
  emptyActions: EmptyActions;
}

/**
 * The box around the given nodes, from React Flow's absolute positions. fitView({ nodes }) skips nodes it
 * hasn't drawn yet, and off-screen nodes aren't drawn, so focusing on one far away wouldn't move the camera.
 * Small targets are padded to a minimum size so a single card isn't blown up to fill the screen.
 */
function boundsOf(
  ids: string[],
  lookup: (id: string) => { internals: { positionAbsolute: { x: number; y: number } }; width?: number; height?: number } | undefined,
): { x: number; y: number; width: number; height: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const id of ids) {
    const node = lookup(id);
    if (!node) continue;
    const { x, y } = node.internals.positionAbsolute;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + (node.width ?? 0));
    maxY = Math.max(maxY, y + (node.height ?? 0));
  }
  if (!Number.isFinite(minX)) return null;
  const width = Math.max(maxX - minX, 700);
  const height = Math.max(maxY - minY, 440);
  return { x: (minX + maxX) / 2 - width / 2, y: (minY + maxY) / 2 - height / 2, width, height };
}

const layouter = new ElkLayouter();
const router = new EdgeRouter();

// Manual z-order: frames at the back, lines over the frames, cards over the lines.
const zIndexFor: Record<SpecNodeKind, number> = { lane: 0, "file-group": 0, "class-group": 1, symbol: 3, file: 3, dir: 3, component: 3 };
const edgeZ = 2;
const frameKinds: ReadonlySet<SpecNodeKind> = new Set(["lane", "file-group", "class-group"]);

const nodePeekDelayMs = 2000;
const kindsWithoutPeek: ReadonlySet<SpecNodeKind> = new Set(["lane", "dir"]);

const legendItems: { kind: LegendKind; label: string }[] = [
  { kind: "added", label: "added" },
  { kind: "modified", label: "modified" },
  { kind: "removed", label: "removed" },
  { kind: "unchanged", label: "unchanged" },
  { kind: "neighbour", label: "outside PR" },
];

export function Canvas({ spec, focus, exportName, onSelect, onIsolate, onClear, edgeCursor, emptyActions }: Props) {
  const { selectedIds, highlightIds, review, model } = useWorkspace();
  const flow = useReactFlow<AtlasNode, AtlasEdge>();
  const [positioned, setPositioned] = useState<PositionedNode[]>([]);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const [layoutAttempt, setLayoutAttempt] = useState(0);
  const legendCounts = useMemo(() => LegendFilter.count(spec), [spec]);
  const [legendOff, setLegendOff] = useState<ReadonlySet<LegendKind>>(new Set());
  const hidden = useMemo(() => new LegendFilter(legendOff).hide(spec), [legendOff, spec]);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [hoveredEdge, setHoveredEdge] = useState<{ id: string; x: number; y: number } | null>(null);
  const [commandHeld, setCommandHeld] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => setCommandHeld(event.metaKey);
    const release = () => setCommandHeld(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", release);
    };
  }, []);

  const trackEdge = (event: React.MouseEvent, edge: AtlasEdge) => {
    const box = canvasRef.current?.getBoundingClientRect();
    if (!box) return;
    setCommandHeld(event.metaKey);
    setHoveredEdge({ id: edge.id, x: event.clientX - box.left, y: event.clientY - box.top });
  };
  const peekCallIds = commandHeld && hoveredEdge ? (spec.edges.find((edge) => edge.id === hoveredEdge.id)?.callIds ?? []) : [];

  const [peekedNode, setPeekedNode] = useState<{ id: string; x: number; y: number } | null>(null);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const stopNodePeek = useCallback(() => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = null;
    setPeekedNode(null);
  }, []);
  // A re-drawn diagram can drop the card under the pointer without a mouse-leave.
  useEffect(() => stopNodePeek, [spec, stopNodePeek]);
  const trackPointer = (event: React.MouseEvent) => {
    const box = canvasRef.current?.getBoundingClientRect();
    if (box) pointer.current = { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const startNodePeek = (event: React.MouseEvent, node: AtlasNode) => {
    stopNodePeek();
    if (kindsWithoutPeek.has(node.data.spec.kind)) return;
    trackPointer(event);
    peekTimer.current = setTimeout(() => setPeekedNode({ id: node.id, ...pointer.current }), nodePeekDelayMs);
  };

  const toggleLegend = (kind: LegendKind) =>
    setLegendOff((current) => {
      const next = new Set(current);
      if (!next.delete(kind)) next.add(kind);
      return next;
    });

  // Read inside effects without re-running them: a selection change alone must not move the camera.
  const selectedRef = useRef(selectedIds);
  selectedRef.current = selectedIds;
  const positionedRef = useRef<PositionedNode[]>([]);
  const pendingFocus = useRef<FocusRequest | null>(null);

  const fitTo = useCallback(
    (ids: string[]) => {
      // Let React Flow render the new nodes before moving the camera.
      setTimeout(() => {
        const box = boundsOf(ids, (id) => flow.getInternalNode(id));
        if (box) void flow.fitBounds(box, { padding: 0.25, duration: 400 });
        else void flow.fitView({ padding: 0.12, duration: 250, maxZoom: 1.1 });
      }, 60);
    },
    [flow],
  );

  /** Node ids on this canvas for the given entity ids; module view draws files as `file:<path>`. */
  const presentIds = (ids: string[], nodes: PositionedNode[]) => {
    const onCanvas = new Set(nodes.map((node) => node.spec.id));
    return ids.flatMap((id) => [id, `file:${id}`].filter((candidate) => onCanvas.has(candidate)).slice(0, 1));
  };

  useEffect(() => {
    let cancelled = false;
    setLayoutError(null);
    layouter
      .layout(spec)
      .then((result) => {
        if (cancelled) return;
        positionedRef.current = result;
        setPositioned(result);
        // After a re-layout: a pending reveal wins, then the current selection, else the whole diagram.
        const requested = pendingFocus.current ? presentIds(pendingFocus.current.ids, result) : [];
        pendingFocus.current = null;
        fitTo(requested.length > 0 ? requested : presentIds(selectedRef.current, result));
      })
      .catch((error: unknown) => !cancelled && setLayoutError(String(error)));
    return () => {
      cancelled = true;
    };
  }, [spec, fitTo, layoutAttempt]);

  useEffect(() => {
    if (!focus || focus.ids.length === 0) return;
    const present = presentIds(focus.ids, positionedRef.current);
    // Not on the canvas yet (the reveal also switched level or scope): apply it after the next layout.
    if (present.length === 0) pendingFocus.current = focus;
    else fitTo(present);
  }, [focus, fitTo]);

  // Only a click (or a walkthrough/chat highlight) fades the rest; hovering never does.
  // Selection holds a file's path, while its frame or card on the canvas is `file:<path>`.
  const selectedNodeIds = useMemo(() => new Set(selectedIds.flatMap((id) => [id, `file:${id}`])), [selectedIds]);

  // Lighting a frame lights everything inside it, so its functions and their calls don't fade.
  const active = useMemo(() => {
    const roots = new Set([...selectedNodeIds, ...highlightIds]);
    if (roots.size === 0) return roots;
    const children = new Map<string, string[]>();
    for (const node of spec.nodes) if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
    const ids = new Set<string>();
    const add = (id: string) => {
      if (ids.has(id)) return;
      ids.add(id);
      for (const child of children.get(id) ?? []) add(child);
    };
    roots.forEach(add);
    return ids;
  }, [selectedNodeIds, highlightIds, spec]);

  /**
   * In Module view a function is a row inside its file's card, not a node. Selecting one lights its card,
   * the cards of files it calls or is called by, and only the edges between them.
   */
  const chipFocus = useMemo(() => {
    const owner = new Map<string, string>();
    for (const node of spec.nodes) for (const chip of node.chips) owner.set(chip.id, node.id);
    const onCanvas = new Set(spec.nodes.map((node) => node.id));
    const chips = selectedIds.filter((id) => !onCanvas.has(id) && owner.has(id));
    const nodes = new Set<string>();
    const edgePairs = new Set<string>();
    for (const id of chips) {
      const card = owner.get(id)!;
      nodes.add(card);
      for (const edge of [...model.callers(id), ...model.callees(id)]) {
        const other = model.symbols.get(edge.from === id ? edge.to : edge.from);
        const otherCard = other ? `file:${other.path}` : null;
        if (!otherCard || otherCard === card || !onCanvas.has(otherCard)) continue;
        nodes.add(otherCard);
        edgePairs.add(edge.from === id ? `${card}->${otherCard}` : `${otherCard}->${card}`);
      }
    }
    return { chips: new Set(chips), nodes, edgePairs };
  }, [spec, selectedIds, model]);

  const connected = useMemo(() => {
    if (active.size === 0 && chipFocus.nodes.size === 0) return null;
    const ids = new Set([...active, ...chipFocus.nodes]);
    for (const edge of spec.edges) {
      if (active.has(edge.source)) ids.add(edge.target);
      if (active.has(edge.target)) ids.add(edge.source);
    }
    // Keep the containers of anything lit so the file and class frames stay readable.
    const parents = new Map(spec.nodes.map((node) => [node.id, node.parentId]));
    for (const id of [...ids]) {
      let parent = parents.get(id);
      while (parent) {
        ids.add(parent);
        parent = parents.get(parent);
      }
    }
    return ids;
  }, [active, chipFocus, spec]);

  const viewed = useMemo(() => new Set(review.viewed), [review]);
  const stale = useMemo(() => new Set(review.changedSinceViewed), [review]);

  const attention = useMemo(() => {
    const byNode = new Map<string, AttentionItem[]>();
    for (const item of model.narrative?.attention ?? []) {
      const nodeId = item.symbolId ?? (item.path ? `file:${item.path}` : null);
      if (nodeId) byNode.set(nodeId, [...(byNode.get(nodeId) ?? []), item]);
    }
    return byNode;
  }, [model]);

  // Absolute boxes: the router spreads line ends along card sides and bends lines between cards in one column.
  const boxes = useMemo(() => {
    const byId = new Map(positioned.map((placed) => [placed.spec.id, placed]));
    const absolute = new Map<string, Box>();
    const resolve = (placed: PositionedNode): Box => {
      const cached = absolute.get(placed.spec.id);
      if (cached) return cached;
      const parent = placed.spec.parentId ? byId.get(placed.spec.parentId) : undefined;
      const origin = parent ? resolve(parent) : { x: 0, y: 0 };
      const box = { x: origin.x + placed.x, y: origin.y + placed.y, width: placed.width, height: placed.height };
      absolute.set(placed.spec.id, box);
      return box;
    };
    positioned.forEach(resolve);
    return absolute;
  }, [positioned]);
  const routes = useMemo(() => router.route(spec.edges, boxes), [spec, boxes]);

  const nodes: AtlasNode[] = useMemo(
    () =>
      positioned.map((placed) => ({
        id: placed.spec.id,
        type: nodeTypeFor(placed.spec),
        position: { x: placed.x, y: placed.y },
        parentId: placed.spec.parentId ?? undefined,
        width: placed.width,
        height: placed.height,
        style: { width: placed.width, height: placed.height },
        // Hidden in place rather than dropped from the spec, so switching a legend kind off doesn't re-run the layout.
        hidden: hidden.nodes.has(placed.spec.id),
        // Draggable nodes block panning, and frames cover most of the canvas, so nothing drags.
        draggable: false,
        selectable: placed.spec.kind !== "lane",
        zIndex: zIndexFor[placed.spec.kind],
        data: {
          spec: placed.spec,
          selected: selectedNodeIds.has(placed.spec.id),
          selectedChips: placed.spec.chips.filter((chip) => chipFocus.chips.has(chip.id)).map((chip) => chip.id),
          viewedChips: placed.spec.chips.filter((chip) => viewed.has(chip.id)).map((chip) => chip.id),
          highlighted: highlightIds.has(placed.spec.id) || edgeCursor?.targetId === placed.spec.id,
          dimmed: connected !== null && !connected.has(placed.spec.id),
          viewed: placed.spec.kind === "symbol" && viewed.has(placed.spec.id),
          stale: stale.has(placed.spec.id),
          attention: attention.get(placed.spec.id) ?? [],
          progress: placed.spec.kind === "file" ? progressOf(model.reviewIdsForPath(placed.spec.id.slice(5)), viewed) : null,
        },
      })),
    [positioned, selectedNodeIds, highlightIds, connected, viewed, stale, attention, model, chipFocus, edgeCursor, hidden],
  );

  const edges: AtlasEdge[] = useMemo(
    () =>
      spec.edges.flatMap((edge) => {
        const route = routes.get(edge.id);
        if (!route) return [];
        const picked = edgeCursor?.edgeId === edge.id;
        const touches = picked || active.has(edge.source) || active.has(edge.target) || chipFocus.edgePairs.has(`${edge.source}->${edge.target}`);
        const anyFocus = active.size > 0 || chipFocus.nodes.size > 0;
        const color: Delta = edge.dangling ? "removed" : edge.delta;
        const lineStyle = edge.delta === "removed" || edge.dangling ? LineStyle.Dashed : edge.reference ? LineStyle.Reference : LineStyle.Solid;
        // While a line is picked with ⌘→/⌘←, it's the only one with a moving dot.
        const moving = edgeCursor ? picked : edge.hero || (touches && anyFocus);
        const atlasEdge: AtlasEdge = {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          type: "atlas",
          hidden: hidden.edges.has(edge.id),
          zIndex: edgeZ,
          markerEnd: arrowId(color),
          interactionWidth: 14,
          data: {
            route,
            color,
            lineStyle,
            strokeWidth: picked ? 4 : edge.hero || (touches && anyFocus) ? 2.4 : color === "unchanged" ? 1.3 : 1.7,
            // A picked line stands alone: every other line nearly disappears until Enter or Esc.
            opacity: edgeCursor ? (picked ? 1 : 0.07) : anyFocus && !touches ? 0.14 : 1,
            dotSeconds: moving ? (edge.hero && !picked ? 2.4 : 1.8) : null,
            picked,
            label: picked ? `${edgeCursor.position} · Enter to follow` : edge.label,
            tag: edge.componentKind && edge.componentKind !== "call" ? edge.componentKind : null,
          },
        };
        return [atlasEdge];
      }),
    [spec, routes, active, chipFocus, edgeCursor, hidden],
  );

  /** The first selected node's name, safe for a file name; a function row in Module view counts too. */
  const selectedLabel = (): string | null => {
    const byId = new Map(spec.nodes.map((node) => [node.id, node.label]));
    for (const id of selectedIds) {
      const label = byId.get(id) ?? byId.get(`file:${id}`) ?? model.symbols.get(id)?.name;
      if (label) return label.replace(/[\\/:*?"<>|\s]+/g, "_");
    }
    return null;
  };

  const exportPng = async () => {
    const element = document.querySelector<HTMLElement>(".react-flow__viewport");
    const pane = element?.closest<HTMLElement>(".react-flow");
    if (!element || !pane) return;
    // What's on screen right now: the pane's size at the current pan and zoom.
    const { clientWidth: width, clientHeight: height } = pane;
    const viewport = flow.getViewport();
    const dataUrl = await toPng(element, {
      backgroundColor: getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim() || "#121316",
      width,
      height,
      style: { width: `${width}px`, height: `${height}px`, transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` },
    });
    const label = selectedLabel();
    await window.atlas.exportFile(label ? `${exportName}-${label}` : exportName, "png", dataUrl);
  };

  return (
    <div className="canvas" ref={canvasRef}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        zIndexMode="manual"
        minZoom={0.05}
        maxZoom={2.5}
        panOnDrag
        panOnScroll
        // 1:1 with the fingers on a trackpad; React Flow's default 0.5 feels sluggish.
        panOnScrollSpeed={1}
        zoomOnScroll={false}
        zoomOnPinch
        onlyRenderVisibleElements
        proOptions={{ hideAttribution: true }}
        onNodeClick={(event, node) => {
          stopNodePeek();
          if (node.data.spec.kind !== "lane") onSelect(node.id, event.shiftKey || event.metaKey);
        }}
        onNodeDoubleClick={(_event, node) => onIsolate(node.id)}
        onPaneClick={onClear}
        onNodeMouseEnter={startNodePeek}
        onNodeMouseMove={trackPointer}
        onNodeMouseLeave={stopNodePeek}
        onMoveStart={stopNodePeek}
        onEdgeMouseEnter={trackEdge}
        onEdgeMouseMove={trackEdge}
        onEdgeMouseLeave={() => setHoveredEdge(null)}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="var(--grid)" />
        <ViewportPortal>
          <ArrowMarkers />
        </ViewportPortal>
        {!spec.empty && (
          <Panel position="bottom-left" className="legend">
            {legendItems.map(({ kind, label }) => (
              <button
                key={kind}
                className={`legend-item${legendOff.has(kind) ? " off" : ""}`}
                aria-pressed={!legendOff.has(kind)}
                title={legendOff.has(kind) ? `Show ${label} lines` : `Hide ${label} lines`}
                onClick={() => toggleLegend(kind)}
              >
                <LegendSwatch kind={kind} />
                <span className="legend-label">{label}</span>
                <span className="legend-count">{legendCounts[kind]}</span>
              </button>
            ))}
            {!spec.laneLayout && (
              <>
                <span className="legend-sep" />
                {lineKeys.map(({ style, color, label }) => (
                  <span key={style} className="legend-key">
                    <svg width={22} height={8} aria-hidden>
                      <path d="M1,4 H21" className={`edge-line k-${color}`} style={{ strokeWidth: 1.6, strokeDasharray: lineDash[style] }} />
                    </svg>
                    {label}
                  </span>
                ))}
              </>
            )}
          </Panel>
        )}
        <Panel position="bottom-right" className="mapbox">
          <MiniMap<AtlasNode>
            pannable
            zoomable
            style={{ width: 212, height: 124 }}
            nodeClassName={(node) =>
              frameKinds.has(node.data.spec.kind)
                ? "mm-frame"
                : `mm-node k-${node.data.spec.neighbour ? "neighbour" : node.data.spec.delta}${node.data.dimmed ? " dim" : ""}`
            }
            nodeBorderRadius={2}
            bgColor="var(--canvas)"
            maskColor="var(--minimap-mask)"
          />
          <div className="map-foot">
            <button className="map-btn" onClick={() => void flow.zoomOut({ duration: 150 })} title="Zoom out (−)">
              −
            </button>
            <ZoomReadout />
            <button className="map-btn" onClick={() => void flow.zoomIn({ duration: 150 })} title="Zoom in (+)">
              +
            </button>
            <button className="map-btn" onClick={() => void flow.fitView({ duration: 250, padding: 0.12 })} title="Fit">
              ⤢
            </button>
            <button className="btn ghost small" onClick={() => void exportPng()} title="Save what's on screen as a PNG">
              ⤓ PNG
            </button>
          </div>
        </Panel>
      </ReactFlow>
      {hoveredEdge && peekCallIds.length > 0 && (
        <CallPeek
          callIds={peekCallIds}
          x={hoveredEdge.x}
          y={hoveredEdge.y}
          width={canvasRef.current?.clientWidth ?? 0}
          height={canvasRef.current?.clientHeight ?? 0}
        />
      )}
      {peekedNode && !edgeCursor && (
        <NodePeek
          nodeId={peekedNode.id}
          x={peekedNode.x}
          y={peekedNode.y}
          width={canvasRef.current?.clientWidth ?? 0}
          height={canvasRef.current?.clientHeight ?? 0}
        />
      )}
      {layoutError ? (
        <EmptyCard
          icon="!"
          error
          title="The diagram couldn't be laid out"
          body="The map's data is fine; only the layout step failed."
          detail={`Layout failed: ${layoutError}`}
        >
          <button className="btn small primary" onClick={() => setLayoutAttempt((attempt) => attempt + 1)}>
            Try again
          </button>
          {(model.narrative?.flows.length ?? 0) > 0 && (
            <button className="btn small ghost" onClick={emptyActions.onOpenFlows}>
              Open Flows
            </button>
          )}
        </EmptyCard>
      ) : (
        spec.empty && <EmptyState reason={spec.empty} actions={emptyActions} />
      )}
    </div>
  );
}

function progressOf(ids: string[], viewed: ReadonlySet<string>): { done: number; total: number } {
  return { done: ids.filter((id) => viewed.has(id)).length, total: ids.length };
}

const lineKeys: { style: LineStyle; color: Delta; label: string }[] = [
  { style: LineStyle.Solid, color: "unchanged", label: "call" },
  { style: LineStyle.Reference, color: "unchanged", label: "reference" },
  { style: LineStyle.Dashed, color: "removed", label: "removed or dangling" },
];

function LegendSwatch({ kind }: { kind: LegendKind }) {
  if (kind === "neighbour") {
    return (
      <svg width={18} height={12} aria-hidden>
        <rect x={1} y={1.5} width={16} height={9} rx={2.5} className="legend-neighbour" />
      </svg>
    );
  }
  return (
    <svg width={20} height={8} aria-hidden>
      <path d="M1,4 H16" className={`edge-line k-${kind}`} style={{ strokeWidth: 2, strokeDasharray: kind === "removed" ? lineDash[LineStyle.Dashed] : undefined }} />
      <path d="M15,1 L19,4 L15,7 z" className={`edge-arrow k-${kind}`} />
    </svg>
  );
}

/** Its own component so only the percentage re-renders while panning and zooming. */
function ZoomReadout() {
  const zoom = useStore((state) => state.transform[2]);
  return <span className="map-zoom">{Math.round(zoom * 100)}%</span>;
}

function EmptyCard({
  icon,
  title,
  body,
  detail,
  error,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  detail?: string;
  error?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="canvas-empty">
      <div className={`empty-card${error ? " error" : ""}`}>
        <div className="empty-icon">{icon}</div>
        <h3>{title}</h3>
        <p>{body}</p>
        {detail && <pre>{detail}</pre>}
        {children && <div className="empty-actions">{children}</div>}
      </div>
    </div>
  );
}

function EmptyState({ reason, actions }: { reason: EmptyReason; actions: EmptyActions }) {
  const openCode = (
    <button className="btn small primary" onClick={actions.onOpenCode}>
      Open Code view
    </button>
  );
  const widen = (
    <>
      <button className="btn small primary" onClick={() => actions.onScope("context")}>
        With context
      </button>
      <button className="btn small" onClick={() => actions.onScope("all")}>
        All
      </button>
      {actions.onShowTests && (
        <button className="btn small ghost" onClick={actions.onShowTests}>
          Show tests
        </button>
      )}
    </>
  );
  switch (reason) {
    case EmptyReason.NoFunctions:
      return (
        <EmptyCard icon="∅" title="No functions match these filters" body="Every changed function is hidden by the current scope or test filter.">
          {widen}
        </EmptyCard>
      );
    case EmptyReason.NoFiles:
      return (
        <EmptyCard icon="∅" title="Nothing matches these filters" body="No files are left after the current scope and filters.">
          {widen}
        </EmptyCard>
      );
    case EmptyReason.NoComponents:
      return (
        <EmptyCard icon="∅" title="Nothing matches these filters" body="No components are left after the current scope and filters.">
          {widen}
        </EmptyCard>
      );
    case EmptyReason.NarrativePending:
      return (
        <EmptyCard
          icon={<span className="spinner" />}
          title="Claude is explaining the PR…"
          body="The architecture view appears once Claude has explained the PR. The Code, Package and Module views are ready now."
        >
          {openCode}
        </EmptyCard>
      );
    case EmptyReason.NoNarrative:
      return (
        <EmptyCard icon="◈" title="No architecture view yet" body="The architecture view appears once Claude has explained the PR. The Code, Package and Module views work without it.">
          {openCode}
        </EmptyCard>
      );
  }
}
