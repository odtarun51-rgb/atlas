import { useEffect, useMemo, useState } from "react";
import type { FlowStep, NarrativeFlow } from "@shared/narrative";
import type { Delta } from "@shared/types";
import { useWorkspace } from "../lib/WorkspaceContext";
import { Inspector } from "./Inspector";

interface Props {
  flowId: string | null;
  stepId: string | null;
  onFlowChange: (flowId: string) => void;
  onStepChange: (stepId: string | null) => void;
  onOpenCode: () => void;
}

type PayloadChange = NonNullable<FlowStep["payload"]>["fields"][number]["change"];

const deltas: Delta[] = ["added", "modified", "removed", "unchanged"];
// A changed field reads in the modified colour, like a modified function.
const changePill: Record<PayloadChange, Delta> = { added: "added", removed: "removed", changed: "modified", unchanged: "unchanged" };
const headerHeight = 86;
const rowHeight = 52;
const leftGutter = 52;
const boxWidth = 156;
const inspectorWidth = 520;

export function FlowView({ flowId, stepId, onFlowChange, onStepChange, onOpenCode }: Props) {
  const { model, highlightIds, reveal } = useWorkspace();
  const flows = model.narrative?.flows ?? [];
  const flow = flows.find((candidate) => candidate.id === flowId) ?? flows[0];
  const [playing, setPlaying] = useState(false);
  const [playIndex, setPlayIndex] = useState(-1);
  const [inspectId, setInspectId] = useState<string | null>(null);

  useEffect(() => {
    setPlaying(false);
    setPlayIndex(-1);
    setInspectId(null);
  }, [flow?.id]);

  // A participant backed by one changed file opens that file's diff; otherwise its component details.
  const inspectParticipant = (componentId: string) => {
    const changedPaths = model.components.get(componentId)?.paths.filter((path) => model.files.has(path)) ?? [];
    setInspectId(changedPaths.length === 1 ? changedPaths[0] : componentId);
  };

  useEffect(() => {
    if (!playing || !flow) return;
    if (playIndex >= flow.steps.length - 1) {
      const stop = setTimeout(() => setPlaying(false), 900);
      return () => clearTimeout(stop);
    }
    const timer = setTimeout(() => {
      const next = playIndex + 1;
      setPlayIndex(next);
      onStepChange(flow.steps[next].id);
    }, playIndex < 0 ? 50 : 1100);
    return () => clearTimeout(timer);
  }, [playing, playIndex, flow, onStepChange]);

  if (!flow) {
    const pending = model.analysis.narrativeStatus === "pending";
    return (
      <div className="flow-view">
        <div className="canvas-empty">
          <div className="empty-card">
            <div className="empty-icon">{pending ? <span className="spinner" /> : "⇄"}</div>
            <h3>{pending ? "Claude is working out the data flows…" : "No flow to animate"}</h3>
            <p>{pending ? "The flows appear once Claude has explained the PR." : "No ordered data flow was worth animating for this PR. Try the Code view for the call graph."}</p>
            <div className="empty-actions">
              <button className="btn small primary" onClick={onOpenCode}>
                Open Code view
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const step = flow.steps.find((candidate) => candidate.id === stepId) ?? null;

  return (
    <div className="flow-view">
      <div className="flow-tabs">
        {flows.map((candidate) => (
          <button key={candidate.id} className={`flow-tab${candidate.id === flow.id ? " active" : ""}`} onClick={() => onFlowChange(candidate.id)}>
            {candidate.title}
            <span className="flow-tab-count">
              {candidate.steps.length} step{candidate.steps.length === 1 ? "" : "s"}
            </span>
          </button>
        ))}
        <span className="spacer" />
        <button
          className="btn primary small"
          onClick={() => {
            setPlayIndex(-1);
            setPlaying(true);
          }}
        >
          ▶ Play
        </button>
      </div>
      <p className="flow-summary">{flow.summary}</p>
      <div className="flow-body">
        <div className="flow-scroll">
          <SequenceDiagram
            flow={flow}
            activeStepId={step?.id ?? null}
            highlight={highlightIds}
            animateStepId={playing || playIndex >= 0 ? flow.steps[playIndex]?.id ?? null : null}
            onStep={(id) => {
              setPlaying(false);
              setInspectId(null);
              onStepChange(id);
            }}
            onParticipant={inspectParticipant}
          />
        </div>
        {inspectId ? (
          <Inspector id={inspectId} width={inspectorWidth} onClose={() => setInspectId(null)} />
        ) : (
          step && <PayloadPanel flow={flow} step={step} onReveal={reveal} />
        )}
      </div>
    </div>
  );
}

function SequenceDiagram({
  flow,
  activeStepId,
  highlight,
  animateStepId,
  onStep,
  onParticipant,
}: {
  flow: NarrativeFlow;
  activeStepId: string | null;
  highlight: Set<string>;
  animateStepId: string | null;
  onStep: (id: string) => void;
  onParticipant: (id: string) => void;
}) {
  const { model } = useWorkspace();
  const column = useMemo(() => new Map(flow.participants.map((id, index) => [id, index])), [flow]);
  const columnWidth = flow.participants.length > 4 ? 214 : 240;
  const width = leftGutter + flow.participants.length * columnWidth + 24;
  const height = headerHeight + flow.steps.length * rowHeight + 24;
  const x = (participant: string) => leftGutter + (column.get(participant) ?? 0) * columnWidth + columnWidth / 2;
  const isLit = (step: FlowStep) => step.id === activeStepId || highlight.has(step.id);

  return (
    <svg className="sequence" width={width} height={height}>
      <defs>
        {deltas.map((delta) => (
          <marker key={delta} id={`seq-arrow-${delta}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0.5 L10,5 L0,9.5 z" className={`seq-fill delta-${delta}`} />
          </marker>
        ))}
      </defs>
      {flow.steps.map((step, index) => {
        const y = headerHeight + index * rowHeight;
        return (
          <g key={step.id} className={`seq-step${isLit(step) ? " lit" : ""}`} onClick={() => onStep(step.id)}>
            <rect x={0} y={y} width={width} height={rowHeight} className="seq-hit" />
            {isLit(step) && <rect x={0} y={y} width={3} height={rowHeight} className="seq-bar" />}
          </g>
        );
      })}
      {flow.participants.map((id) => {
        const component = model.components.get(id);
        const cx = x(id);
        const delta = component?.delta ?? "unchanged";
        return (
          <g key={id}>
            <line x1={cx} x2={cx} y1={66} y2={height - 8} className="lifeline" />
            <g className="participant-box" onClick={() => onParticipant(id)}>
              <title>Show this component's changes</title>
              <rect x={cx - boxWidth / 2} y={12} width={boxWidth} height={52} rx={10} className="participant" />
              <line x1={cx - boxWidth / 2 + 12} x2={cx + boxWidth / 2 - 12} y1={13.5} y2={13.5} className={`participant-tab seq-stroke delta-${delta}`} />
              <text x={cx} y={37} textAnchor="middle" className="participant-label">
                {truncate(component?.label ?? id, 22)}
              </text>
              <text x={cx} y={53} textAnchor="middle" className="participant-kind">
                {component?.kind ?? ""}
                {delta !== "unchanged" ? ` · ${delta}` : ""}
              </text>
            </g>
          </g>
        );
      })}
      {flow.steps.map((step, index) => {
        const y = headerHeight + index * rowHeight + rowHeight / 2;
        const x1 = x(step.from);
        const x2 = x(step.to);
        const lit = isLit(step);
        const dashed = step.kind === "async" || step.kind === "return";
        const path = step.kind === "self" ? `M${x1},${y - 8} h44 v18 h-40` : `M${x1},${y} L${x2 + (x2 > x1 ? -5 : 5)},${y}`;
        return (
          <g key={step.id} className={`seq-step${lit ? " lit" : ""}`} pointerEvents="none">
            <circle cx={26} cy={y} r={11} className={`step-number seq-stroke delta-${step.delta}`} />
            <text x={26} y={y + 4} textAnchor="middle" className="step-number-text">
              {index + 1}
            </text>
            <path
              d={path}
              className={`seq-arrow seq-stroke delta-${step.delta}`}
              strokeWidth={lit ? 2.6 : 1.6}
              strokeDasharray={dashed ? "6 4" : undefined}
              markerEnd={`url(#seq-arrow-${step.delta})`}
            />
            <text
              x={step.kind === "self" ? x1 + 54 : (x1 + x2) / 2}
              y={step.kind === "self" ? y + 4 : y - 9}
              textAnchor={step.kind === "self" ? "start" : "middle"}
              className="seq-label"
            >
              {truncate(step.label, 40)}
              {step.payload && (
                <tspan className="seq-payload" dx={6}>
                  {"{ } payload"}
                </tspan>
              )}
            </text>
            {animateStepId === step.id && (
              <circle r={6} className={`seq-dot seq-fill delta-${step.delta}`}>
                <animateMotion dur="0.9s" path={path} fill="freeze" />
              </circle>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function PayloadPanel({ flow, step, onReveal }: { flow: NarrativeFlow; step: FlowStep; onReveal: (id: string) => void }) {
  const { model } = useWorkspace();
  const from = model.components.get(step.from)?.label ?? step.from;
  const to = model.components.get(step.to)?.label ?? step.to;
  const payload = step.payload;
  return (
    <aside className="payload">
      <div className="section-label">
        Step {flow.steps.indexOf(step) + 1} of {flow.steps.length}
      </div>
      <h3>{step.label}</h3>
      <div className="payload-route">
        {from} → {to} · {step.kind}
        {step.delta !== "unchanged" && <span className={`pill delta-${step.delta}`}>{step.delta}</span>}
      </div>
      {step.symbolId && (
        <div>
          <button className="btn small" onClick={() => onReveal(step.symbolId!)}>
            Open {model.symbols.get(step.symbolId)?.name ?? "function"} in code
          </button>
        </div>
      )}
      {payload ? (
        <>
          <PayloadSide title="Request" type={payload.requestType} shape={payload.requestShape} fields={payload.fields.filter((field) => field.side === "request")} />
          <PayloadSide title="Response" type={payload.responseType} shape={payload.responseShape} fields={payload.fields.filter((field) => field.side === "response")} />
        </>
      ) : (
        <p className="muted small">No payload details for this step.</p>
      )}
    </aside>
  );
}

function PayloadSide({
  title,
  type,
  shape,
  fields,
}: {
  title: string;
  type: string;
  shape: string;
  fields: NonNullable<FlowStep["payload"]>["fields"];
}) {
  if (!type && !shape && fields.length === 0) return null;
  return (
    <div className="payload-side">
      <div className="payload-title">
        {title} <code>{type || "void"}</code>
      </div>
      {fields.length > 0 && (
        <ul className="payload-fields">
          {fields.map((field) => (
            <li key={`${field.side}:${field.path}`} className={`field-${field.change}`}>
              <code>{field.path}</code>
              <span className="field-type">{field.type}</span>
              {field.change !== "unchanged" ? <span className={`pill delta-${changePill[field.change]}`}>{field.change}</span> : <span />}
              {field.note && <div className="field-note">{field.note}</div>}
            </li>
          ))}
        </ul>
      )}
      {shape && <pre className="payload-shape">{shape}</pre>}
    </div>
  );
}

function truncate(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}
