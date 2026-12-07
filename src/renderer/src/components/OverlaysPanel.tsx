import { useState } from "react";
import type { WalkthroughStep } from "@shared/narrative";
import { useWorkspace } from "../lib/WorkspaceContext";
import { Markdown, SymbolChip } from "./Markdown";
import { AttentionFlag, PanelHead, PanelId, severityOrder } from "./Panels";

enum Tab {
  Overview = "overview",
  Walkthrough = "walkthrough",
  Explain = "explain",
  Order = "order",
  Attention = "attention",
}

const tabLabels: Record<Tab, string> = {
  [Tab.Overview]: "Overview",
  [Tab.Walkthrough]: "Walkthrough",
  [Tab.Explain]: "Explain",
  [Tab.Order]: "Order",
  [Tab.Attention]: "Attention",
};

const stageLabels: Record<WalkthroughStep["stage"], string> = { architecture: "Architecture", code: "Code", flow: "Flow" };

interface Props {
  walkIndex: number | null;
  onPlay: (index: number) => void;
  onRetry: () => void;
  onClose: () => void;
}

export function OverlaysPanel({ walkIndex, onPlay, onRetry, onClose }: Props) {
  const { model, reveal, setHighlight, review, toggleViewed } = useWorkspace();
  const [tab, setTab] = useState<Tab>(Tab.Overview);
  const { narrativeStatus, narrativeError, narrativeModel } = model.analysis;
  const narrative = model.narrative;
  const head = <PanelHead panel={PanelId.Overlays} onClose={onClose} />;

  if (!narrative) {
    return (
      <>
        {head}
        <div className="panel-scroll">
          {narrativeStatus === "pending" && (
            <>
              <div className="panel-card accent">
                <div className="busy-line">
                  <span className="spinner" /> Claude is reading the diff
                </div>
                <div className="hint">The parser map is already live. Architecture lanes, flows, the walkthrough, a reading order and the attention list land here when it's done.</div>
              </div>
              <div className="skel" style={{ height: 18, width: "80%" }} />
              <div className="skel-row">
                <div className="skel" style={{ height: 22, width: 110, borderRadius: 999 }} />
              </div>
              <div className="skel" style={{ height: 12 }} />
              <div className="skel" style={{ height: 12, width: "92%" }} />
              <div className="skel" style={{ height: 12, width: "70%" }} />
              <div className="stat-chips">
                <div className="skel" style={{ height: 50 }} />
                <div className="skel" style={{ height: 50 }} />
              </div>
            </>
          )}
          {narrativeStatus === "failed" && (
            <>
              <div className="panel-card error">
                <div className="title">Claude couldn't explain this PR</div>
                {narrativeError && <div className="hint">{narrativeError}</div>}
                <div>
                  <button className="btn primary small" onClick={onRetry}>
                    Try again
                  </button>
                </div>
              </div>
              <div className="hint">Everything on the map still works: it comes from the parser, not from Claude.</div>
            </>
          )}
          {narrativeStatus === "disabled" && (
            <div className="panel-empty roomy">
              <span className="glyph accent">✦</span>
              <strong>Not explained yet</strong>
              <span>Auto-explain is off in Settings. The parser map is ready; Claude can add architecture lanes, flows, a walkthrough, a reading order and an attention list.</span>
              <button className="btn primary small" onClick={onRetry}>
                Ask Claude to explain this PR
              </button>
            </div>
          )}
        </div>
      </>
    );
  }

  const layerDone = (symbolIds: string[]) => symbolIds.length > 0 && symbolIds.every((id) => review.viewed.includes(id));
  const layersDone = narrative.reviewOrder.filter((layer) => layerDone(layer.symbolIds)).length;
  const hasHigh = narrative.attention.some((item) => item.severity === "high");
  const tabCounts: Record<Tab, string> = {
    [Tab.Overview]: "",
    [Tab.Walkthrough]: String(narrative.walkthrough.length),
    [Tab.Explain]: "",
    [Tab.Order]: `${layersDone}/${narrative.reviewOrder.length}`,
    [Tab.Attention]: String(narrative.attention.length),
  };
  const pathViewed = (path: string) => {
    const ids = model.reviewIdsForPath(path);
    return ids.length > 0 && ids.every((id) => review.viewed.includes(id));
  };
  const flowTitle = (flowId: string | null) => narrative.flows.find((flow) => flow.id === flowId)?.title;

  return (
    <>
      {head}
      <div className="panel-scroll">
        <div className="overlay-tabs">
          {Object.values(Tab).map((value) => (
            <button key={value} className={`filter-chip ${tab === value ? "active" : ""}`} onClick={() => setTab(value)}>
              {tabLabels[value]}
              {tabCounts[value] && <span className={`count ${value === Tab.Attention && hasHigh ? "hot" : ""}`}>{tabCounts[value]}</span>}
            </button>
          ))}
        </div>

        {tab === Tab.Overview && (
          <>
            <p className="overview-title">{narrative.title}</p>
            <div className="scores">
              <span className={`score risk-${narrative.risk}`}>
                <span className="delta-dot" />
                <b>{narrative.risk[0].toUpperCase() + narrative.risk.slice(1)} risk</b>
              </span>
            </div>
            <div className="hint">{narrative.riskReason}</div>
            <Markdown text={narrative.summary} chips />
            {narrative.chips.length > 0 && (
              <>
                <span className="section-label">At a glance</span>
                <div className="stat-chips">
                  {narrative.chips.map((chip) => (
                    <div key={chip.label} className="stat-chip">
                      <div className="stat-value" title={chip.value}>
                        {chip.value}
                      </div>
                      <div className="stat-label">{chip.label}</div>
                    </div>
                  ))}
                </div>
              </>
            )}
            <div className="byline">
              <span>
                Written by <span className="mono">{narrativeModel}</span>. The map itself comes from the parser.
              </span>
              <span className="spacer" />
              <button className="btn ghost small" onClick={onRetry}>
                Regenerate
              </button>
            </div>
          </>
        )}

        {tab === Tab.Walkthrough && (
          <>
            <button className="btn primary block" onClick={() => onPlay(walkIndex ?? 0)}>
              ▶ {walkIndex === null ? "Play walkthrough" : "Resume walkthrough"} <span className="kbd on-accent">w</span>
            </button>
            {walkIndex !== null && (
              <div className="walk-now">
                Step {walkIndex + 1} of {narrative.walkthrough.length}
                <span className="spacer" />
                <span className="kbd">←</span>
                <span className="kbd">→</span>
                <span className="muted">to step</span>
              </div>
            )}
            <div className="walk-list">
              {narrative.walkthrough.map((step, index) => (
                <button key={step.id} className={`walk-item ${walkIndex === index ? "active" : ""} ${walkIndex !== null && index < walkIndex ? "past" : ""}`} onClick={() => onPlay(index)}>
                  <span className="walk-number">{index + 1}</span>
                  <span>
                    <h5>{step.heading}</h5>
                    <span className="walk-meta">
                      <span className={`pill stage-${step.stage}`}>{step.stage === "flow" && flowTitle(step.flowId) ? `Flow · ${flowTitle(step.flowId)}` : stageLabels[step.stage]}</span>
                      {step.focusIds.length > 0 && <span className="muted">{step.focusIds.length} on the map</span>}
                    </span>
                    <span className="walk-body">{step.body}</span>
                  </span>
                  <span className="walk-line" />
                </button>
              ))}
            </div>
          </>
        )}

        {tab === Tab.Explain && <Markdown text={narrative.explanation} chips />}

        {tab === Tab.Order && (
          <>
            <div className="hint">Read the change in this order: contracts and data shapes first, then what uses them. Hover a layer to light it up on the map.</div>
            <div className="panel-card soft">
              <div className="progress-head">
                <span className="section-label">Layers done</span>
                <span className="pct">
                  {layersDone} / {narrative.reviewOrder.length}
                </span>
              </div>
              <span className={`meter ${narrative.reviewOrder.length > 0 && layersDone === narrative.reviewOrder.length ? "done" : ""}`}>
                <span style={{ width: `${narrative.reviewOrder.length ? (layersDone / narrative.reviewOrder.length) * 100 : 0}%` }} />
              </span>
            </div>
            {narrative.reviewOrder.map((layer, index) => {
              const done = layerDone(layer.symbolIds);
              const viewedInLayer = layer.symbolIds.filter((id) => review.viewed.includes(id)).length;
              return (
                <div key={layer.id} className={`layer ${done ? "done" : ""}`} onMouseEnter={() => setHighlight(layer.symbolIds)} onMouseLeave={() => setHighlight([])}>
                  <div className="layer-head">
                    <span className="walk-number">{done ? "✓" : index + 1}</span>
                    <strong>{layer.title}</strong>
                    {layer.symbolIds.length > 0 && (
                      <span className="layer-prog">
                        {viewedInLayer}/{layer.symbolIds.length}
                        <span className={`meter thin ${done ? "done" : ""}`}>
                          <span style={{ width: `${(viewedInLayer / layer.symbolIds.length) * 100}%` }} />
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="layer-reason">{layer.reason}</div>
                  <div className="layer-items">
                    {layer.symbolIds.map((id) => (
                      <SymbolChip key={id} id={id} />
                    ))}
                    {layer.paths.map((path) => (
                      <button key={path} className={`sym-chip ${pathViewed(path) ? "viewed" : ""}`} onClick={() => reveal(path)} title={path}>
                        ▤ {model.fileLabel(path)}
                        {pathViewed(path) && <span className="tick">✓</span>}
                      </button>
                    ))}
                  </div>
                  {layer.symbolIds.length > 0 && (
                    <div>
                      <button className="link" onClick={() => toggleViewed(layer.symbolIds, !done)}>
                        {done ? "Clear viewed" : "Mark layer viewed"}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}

        {tab === Tab.Attention &&
          (narrative.attention.length === 0 ? (
            <div className="panel-empty">
              <span className="glyph ok">✓</span>
              <strong>Nothing flagged</strong>
            </div>
          ) : (
            severityOrder.map((severity) => {
              const items = narrative.attention.filter((item) => item.severity === severity);
              if (items.length === 0) return null;
              return (
                <div key={severity} className="severity-group">
                  <div className="severity-head">
                    <AttentionFlag items={items} />
                    {severity} <span className="severity-count">{items.length}</span>
                  </div>
                  {items.map((item) => {
                    const { symbolId, path } = item;
                    const viewed = symbolId ? review.viewed.includes(symbolId) : path ? pathViewed(path) : false;
                    return (
                      <div key={item.id} className={`attn-card ${severity}`}>
                        <div className="attn-head">
                          {symbolId ? (
                            <SymbolChip id={symbolId} />
                          ) : path ? (
                            <button className="sym-chip" onClick={() => reveal(path)} title={path}>
                              ▤ {model.fileLabel(path)}
                            </button>
                          ) : null}
                          <span className="spacer" />
                          {(symbolId || path) && <span className={`pill ${viewed ? "delta-added" : "delta-unchanged"}`}>{viewed ? "✓ viewed" : "not viewed"}</span>}
                        </div>
                        <Markdown text={item.note} chips />
                      </div>
                    );
                  })}
                </div>
              );
            })
          ))}
      </div>
    </>
  );
}
