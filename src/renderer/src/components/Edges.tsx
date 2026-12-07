import { memo } from "react";
import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from "@xyflow/react";
import type { Delta } from "@shared/types";
import type { ComponentEdgeKind, SpecEdge } from "../graph/GraphBuilder";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

enum Side {
  Left = "left",
  Right = "right",
}

export enum LineStyle {
  Solid = "solid",
  Dashed = "dashed",
  Reference = "reference",
}

export const lineDash: Record<LineStyle, string | undefined> = {
  [LineStyle.Solid]: undefined,
  [LineStyle.Dashed]: "6 4",
  [LineStyle.Reference]: "9 3 2 3",
};

export interface EdgeRoute {
  path: string;
  labelX: number;
  labelY: number;
  /** Widest a label can be and still sit in the gap between the columns. */
  labelWidth: number;
}

export interface AtlasEdgeData {
  route: EdgeRoute;
  color: Delta;
  lineStyle: LineStyle;
  strokeWidth: number;
  opacity: number;
  /** Seconds per lap of the dot that runs along a line touching the selection; null for no dot. */
  dotSeconds: number | null;
  picked: boolean;
  label: string;
  tag: ComponentEdgeKind | null;
  [key: string]: unknown;
}

export type AtlasEdge = Edge<AtlasEdgeData, "atlas">;

// Labels sit above lines but under cards; the picked line's label is the one thing allowed over a card.
const labelZ = 2;
const pickedLabelZ = 5;
const arrowClearance = 3;
const maxLabelHalfGap = 70;
const sameColumnLabelWidth = 220;

enum PortEnd {
  Source = "source",
  Target = "target",
}

interface Port {
  edgeId: string;
  end: PortEnd;
  other: Box;
}

interface Ends {
  from: Box;
  to: Box;
  sourceSide: Side;
  targetSide: Side;
  sameColumn: boolean;
  sourceAt: number;
  targetAt: number;
}

/**
 * Draws every line as a curve between card sides. Lines leaving or entering the same side of a card are
 * spread along it in the order of the cards at their other end, so they don't stack on one point; lines
 * between cards in one column bow out to the right instead of cutting through the cards between them.
 */
export class EdgeRouter {
  route(edges: SpecEdge[], boxes: Map<string, Box>): Map<string, EdgeRoute> {
    const ends = new Map<string, Ends>();
    const ports = new Map<string, Port[]>();
    const addPort = (key: string, port: Port) => ports.set(key, [...(ports.get(key) ?? []), port]);

    for (const edge of edges) {
      const from = boxes.get(edge.source);
      const to = boxes.get(edge.target);
      if (!from || !to) continue;
      const sameColumn = Math.abs(from.x + from.width / 2 - (to.x + to.width / 2)) < Math.min(from.width, to.width) / 2;
      const forward = to.x >= from.x + from.width;
      const sourceSide = sameColumn || forward ? Side.Right : Side.Left;
      const targetSide = sameColumn || !forward ? Side.Right : Side.Left;
      ends.set(edge.id, { from, to, sourceSide, targetSide, sameColumn, sourceAt: 0.5, targetAt: 0.5 });
      addPort(`${edge.source}|${sourceSide}`, { edgeId: edge.id, end: PortEnd.Source, other: to });
      addPort(`${edge.target}|${targetSide}`, { edgeId: edge.id, end: PortEnd.Target, other: from });
    }

    for (const list of ports.values()) {
      list.sort((a, b) => a.other.y + a.other.height / 2 - (b.other.y + b.other.height / 2));
      list.forEach((port, index) => {
        const at = list.length === 1 ? 0.5 : 0.3 + (0.4 * index) / (list.length - 1);
        const end = ends.get(port.edgeId)!;
        if (port.end === PortEnd.Source) end.sourceAt = at;
        else end.targetAt = at;
      });
    }

    const routes = new Map<string, EdgeRoute>();
    for (const edge of edges) {
      const end = ends.get(edge.id);
      if (end) routes.set(edge.id, this.curve(end, edge.dangling));
    }
    return routes;
  }

  private curve({ from, to, sourceSide, targetSide, sameColumn, sourceAt, targetAt }: Ends, labelNearTarget: boolean): EdgeRoute {
    const sx = sourceSide === Side.Right ? from.x + from.width : from.x;
    const sy = from.y + from.height * sourceAt;
    const tx = targetSide === Side.Right ? to.x + to.width + arrowClearance : to.x - arrowClearance;
    const ty = to.y + to.height * targetAt;
    let c1x: number;
    let c2x: number;
    if (sameColumn) {
      const bulge = 34 + Math.min(70, Math.abs(ty - sy) * 0.18);
      c1x = sx + bulge;
      c2x = tx + bulge;
    } else {
      const reach = Math.max(40, Math.abs(tx - sx) / 2);
      c1x = sourceSide === Side.Right ? sx + reach : sx - reach;
      c2x = targetSide === Side.Left ? tx - reach : tx + reach;
    }
    const at = (t: number): [number, number] => {
      const u = 1 - t;
      return [u * u * u * sx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * tx, u * u * u * sy + 3 * u * u * t * sy + 3 * u * t * t * ty + t * t * t * ty];
    };

    let t = 0.5;
    let labelWidth = sameColumnLabelWidth;
    if (!sameColumn) {
      // In the gap next to the source (or the target, for a dangling call), so a long line's label never lands on a card it passes.
      const gap = Math.abs(tx - sx);
      const half = Math.min(gap / 2, maxLabelHalfGap);
      const direction = tx > sx ? 1 : -1;
      const goal = labelNearTarget ? tx - direction * half : sx + direction * half;
      let low = 0;
      let high = 1;
      for (let step = 0; step < 24; step++) {
        const mid = (low + high) / 2;
        if ((at(mid)[0] - goal) * direction < 0) low = mid;
        else high = mid;
      }
      t = (low + high) / 2;
      labelWidth = Math.max(56, half * 2 - 8);
    }
    const [labelX, labelY] = at(t);
    return { path: `M${sx},${sy} C${c1x},${sy} ${c2x},${ty} ${tx},${ty}`, labelX, labelY, labelWidth };
  }
}

export function arrowId(color: Delta): string {
  return `atlas-arrow-${color}`;
}

/** One arrowhead per change colour, sized by the line's width; drawn inside the viewport so Export PNG keeps them. */
export function ArrowMarkers() {
  const colors: Delta[] = ["added", "modified", "removed", "unchanged"];
  return (
    <svg className="edge-markers" width={0} height={0} aria-hidden>
      <defs>
        {colors.map((color) => (
          <marker
            key={color}
            id={arrowId(color)}
            viewBox="0 0 10 10"
            refX={8.5}
            refY={5}
            markerWidth={5.5}
            markerHeight={5.5}
            markerUnits="strokeWidth"
            orient="auto-start-reverse"
          >
            <path className={`edge-arrow k-${color}`} d="M0,0.5 L10,5 L0,9.5 z" />
          </marker>
        ))}
      </defs>
    </svg>
  );
}

function AtlasEdgeView({ data, markerEnd, interactionWidth }: EdgeProps<AtlasEdge>) {
  if (!data) return null;
  const { route, color, lineStyle, strokeWidth, opacity, dotSeconds, picked, label, tag } = data;
  return (
    <>
      <BaseEdge
        path={route.path}
        markerEnd={markerEnd}
        interactionWidth={interactionWidth}
        className={`edge-line k-${color}${picked ? " picked" : ""}`}
        style={{ strokeWidth, opacity, strokeDasharray: lineDash[lineStyle] }}
      />
      {dotSeconds !== null && (
        // SMIL is animated by the browser itself, so a moving dot costs no JavaScript per frame.
        <circle r={3.2} className={`edge-dot k-${color}`} style={{ opacity }}>
          <animateMotion dur={`${dotSeconds}s`} repeatCount="indefinite" path={route.path} />
        </circle>
      )}
      {label && (
        <EdgeLabelRenderer>
          <div
            className={`edge-label k-${color}${picked ? " picked" : ""}`}
            style={{
              transform: `translate(-50%, -50%) translate(${route.labelX}px, ${route.labelY}px)`,
              maxWidth: picked ? sameColumnLabelWidth : route.labelWidth,
              opacity,
              zIndex: picked ? pickedLabelZ : labelZ,
            }}
          >
            {tag && !picked && <b>{tag}</b>}
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const edgeTypes = { atlas: memo(AtlasEdgeView) };
