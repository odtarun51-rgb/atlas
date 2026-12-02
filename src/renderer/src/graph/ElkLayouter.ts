import ELK, { type ElkExtendedEdge, type ElkNode } from "elkjs/lib/elk-api.js";
import ElkWorker from "elkjs/lib/elk-worker.min.js?worker";
import type { GraphSpec, SpecNode } from "./GraphBuilder";

export interface PositionedNode {
  spec: SpecNode;
  x: number;
  y: number;
  width: number;
  height: number;
}

const groupKinds = new Set(["file-group", "class-group", "lane"]);

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export class ElkLayouter {
  private static readonly CACHE_SIZE = 30;

  // A worker, because a layered layout of a few hundred nodes takes seconds and would freeze the window.
  private readonly elk = new ELK({ workerFactory: () => new ElkWorker() });
  /** Boxes by graph shape, so going back to a view or scope reuses its layout instead of recomputing it. */
  private readonly cache = new Map<string, Map<string, Box>>();

  async layout(spec: GraphSpec): Promise<PositionedNode[]> {
    if (spec.nodes.length === 0) return [];
    if (spec.laneLayout) return this.lanes(spec);

    const key = this.shapeKey(spec);
    let boxes = this.cache.get(key);
    if (boxes) {
      this.cache.delete(key);
    } else {
      boxes = await this.layered(spec);
      if (this.cache.size >= ElkLayouter.CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    }
    this.cache.set(key, boxes);
    // ELK's order lists every group before its children, which React Flow requires.
    const specById = new Map(spec.nodes.map((node) => [node.id, node]));
    return [...boxes].flatMap(([id, box]) => {
      const node = specById.get(id);
      return node ? [{ spec: node, ...box }] : [];
    });
  }

  /** Everything ELK reads: the nesting, sizes and edges. Labels and colours don't change the layout. */
  private shapeKey(spec: GraphSpec): string {
    const nodes = spec.nodes.map((node) => `${node.id}|${node.parentId ?? ""}|${node.kind}|${node.width}x${node.height}`);
    const edges = spec.edges.map((edge) => `${edge.source}>${edge.target}`);
    return `${nodes.join(";")}#${edges.join(";")}`;
  }

  private async layered(spec: GraphSpec): Promise<Map<string, Box>> {
    const byParent = new Map<string | null, SpecNode[]>();
    for (const node of spec.nodes) byParent.set(node.parentId, [...(byParent.get(node.parentId) ?? []), node]);

    const toElk = (node: SpecNode): ElkNode => {
      const children = byParent.get(node.id) ?? [];
      if (groupKinds.has(node.kind) && children.length > 0) {
        return {
          id: node.id,
          layoutOptions: { "elk.padding": "[top=46,left=16,bottom=16,right=16]", "elk.direction": "RIGHT" },
          children: children.map(toElk),
        };
      }
      return { id: node.id, width: node.width, height: node.height };
    };

    const edges: ElkExtendedEdge[] = spec.edges.map((edge) => ({ id: edge.id, sources: [edge.source], targets: [edge.target] }));
    const root: ElkNode = {
      id: "root",
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": "RIGHT",
        "elk.hierarchyHandling": "INCLUDE_CHILDREN",
        "elk.layered.spacing.nodeNodeBetweenLayers": "80",
        "elk.spacing.nodeNode": "28",
        "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
        "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
        "elk.separateConnectedComponents": "true",
        "elk.spacing.componentComponent": "60",
      },
      children: (byParent.get(null) ?? []).map(toElk),
      edges,
    };

    const result = await this.elk.layout(root);
    const specById = new Map(spec.nodes.map((node) => [node.id, node]));
    const boxes = new Map<string, Box>();
    const collect = (node: ElkNode) => {
      const nodeSpec = specById.get(node.id);
      if (nodeSpec) {
        boxes.set(node.id, { x: node.x ?? 0, y: node.y ?? 0, width: node.width ?? nodeSpec.width, height: node.height ?? nodeSpec.height });
      }
      for (const child of node.children ?? []) collect(child);
    };
    for (const child of result.children ?? []) collect(child);
    return boxes;
  }

  /** Architecture lanes are columns in a fixed order, so the picture reads left to right like the system. */
  private lanes(spec: GraphSpec): PositionedNode[] {
    const laneWidth = 290;
    const gap = 110;
    const lanes = spec.nodes.filter((node) => node.kind === "lane");
    const positioned: PositionedNode[] = [];
    let tallest = 0;
    const laneChildren = lanes.map((lane, index) => {
      let y = 58;
      const children = spec.nodes
        .filter((node) => node.parentId === lane.id)
        .map((child) => {
          const placed = { spec: child, x: (laneWidth - child.width) / 2, y, width: child.width, height: child.height };
          y += child.height + 30;
          return placed;
        });
      tallest = Math.max(tallest, y);
      return { lane, index, children };
    });
    for (const { lane, index, children } of laneChildren) {
      positioned.push({ spec: lane, x: index * (laneWidth + gap), y: 0, width: laneWidth, height: Math.max(tallest, 200) });
      positioned.push(...children);
    }
    return positioned;
  }
}
