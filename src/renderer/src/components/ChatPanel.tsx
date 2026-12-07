import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatTurn } from "@shared/types";
import { useWorkspace } from "../lib/WorkspaceContext";
import { Markdown } from "./Markdown";
import { PanelHead, PanelId } from "./Panels";

const exampleQuestions = ["What could break because of this change?", "Which callers outside this PR are affected?", "What should I test before approving this?"];

export interface ChatEntry extends ChatTurn {
  focusIds: string[];
}

interface ChatQuestion {
  question: string;
  focusIds: string[];
}

interface FailedQuestion extends ChatQuestion {
  error: string;
}

export interface ChatSession {
  turns: ChatEntry[];
  pending: ChatQuestion | null;
  failed: FailedQuestion | null;
  ask: (question: string, focusIds: string[]) => void;
  retry: () => void;
  reset: () => void;
}

/** Lives in the workspace, so an answer still lands (and the rail shows it thinking) while the panel is closed. */
export function useChat(analysisKey: string, onAnswer: (highlightIds: string[]) => void): ChatSession {
  const [turns, setTurns] = useState<ChatEntry[]>([]);
  const [pending, setPending] = useState<ChatQuestion | null>(null);
  const [failed, setFailed] = useState<FailedQuestion | null>(null);

  const ask = useCallback(
    (question: string, focusIds: string[]) => {
      const text = question.trim();
      if (!text || pending) return;
      setPending({ question: text, focusIds });
      setFailed(null);
      const history: ChatTurn[] = turns.slice(-6).map(({ question: asked, answer, highlightIds }) => ({ question: asked, answer, highlightIds }));
      window.atlas
        .ask(analysisKey, text, focusIds, history)
        .then((answer) => {
          setTurns((current) => [...current, { question: text, answer: answer.answer, highlightIds: answer.highlightIds, focusIds }]);
          onAnswer(answer.highlightIds);
        })
        .catch((caught: unknown) => {
          const error = caught instanceof Error ? caught.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(caught);
          setFailed({ question: text, focusIds, error });
        })
        .finally(() => setPending(null));
    },
    [analysisKey, onAnswer, pending, turns],
  );

  return {
    turns,
    pending,
    failed,
    ask,
    retry: () => {
      if (failed) ask(failed.question, failed.focusIds);
    },
    reset: () => {
      setTurns([]);
      setFailed(null);
    },
  };
}

export function ChatPanel({ chat, onClose }: { chat: ChatSession; onClose: () => void }) {
  const { model, selectedIds, setHighlight, reveal } = useWorkspace();
  const [draft, setDraft] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const focus = selectedIds.filter((id) => model.symbols.has(id));
  const busy = chat.pending !== null;

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [chat.turns.length, chat.pending, chat.failed]);

  const send = () => {
    if (busy || !draft.trim()) return;
    chat.ask(draft, focus);
    setDraft("");
  };

  const focusTags = (ids: string[]) =>
    ids.length > 0 && (
      <div className="chat-about">
        about
        {ids.map((id) => (
          <span key={id} className="focus-tag">
            {model.symbols.get(id)?.name ?? id}
          </span>
        ))}
      </div>
    );

  const question = (asked: ChatQuestion) => (
    <>
      <div className="chat-q">{asked.question}</div>
      {focusTags(asked.focusIds)}
    </>
  );

  return (
    <>
      <PanelHead panel={PanelId.Chat} onClose={onClose}>
        {chat.turns.length > 0 && (
          <button className="btn ghost small" onClick={chat.reset} disabled={busy}>
            New chat
          </button>
        )}
      </PanelHead>
      <div className="panel-scroll" ref={scroll}>
        <div className="chat-log">
          {chat.turns.length === 0 && !busy && !chat.failed && (
            <>
              <div className="panel-empty">
                <span className="glyph accent">✦</span>
                <strong>Ask Claude about this PR</strong>
                <span>Select cards on the map (shift-click for several) and ask about them. Answers link back to the map.</span>
              </div>
              <span className="section-label">Try</span>
              <div className="chat-suggest">
                {exampleQuestions.map((example) => (
                  <button
                    key={example}
                    onClick={() => {
                      setDraft(example);
                      input.current?.focus();
                    }}
                  >
                    <span>↗</span>
                    {example}
                  </button>
                ))}
              </div>
            </>
          )}
          {chat.turns.map((turn, index) => (
            <div key={index} className="chat-turn">
              {question(turn)}
              <div className="chat-a">
                <span className="chat-who">✦</span>
                <div className="chat-body">
                  <Markdown text={turn.answer} chips />
                  {turn.highlightIds.length > 0 && (
                    <button
                      className="btn small"
                      onMouseEnter={() => setHighlight(turn.highlightIds)}
                      onClick={() => {
                        setHighlight(turn.highlightIds);
                        reveal(turn.highlightIds[0]);
                      }}
                    >
                      ◎ Show {turn.highlightIds.length} on the map
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
          {chat.pending && (
            <div className="chat-turn">
              {question(chat.pending)}
              <div className="chat-a">
                <span className="chat-who">
                  <span className="spinner" />
                </span>
                <div className="chat-body thinking">
                  <span className="hint">Thinking…</span>
                  <div className="skel" style={{ height: 11, width: "92%" }} />
                  <div className="skel" style={{ height: 11, width: "74%" }} />
                </div>
              </div>
            </div>
          )}
          {chat.failed && (
            <div className="chat-turn">
              {question(chat.failed)}
              <div className="panel-card error">
                <div className="title">No answer</div>
                <div className="hint">{chat.failed.error}</div>
                <div>
                  <button className="btn small" onClick={chat.retry}>
                    Try again
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="chat-composer">
        <div className="focus-line">
          {focus.length > 0 ? (
            <>
              Asking about
              {focus.map((id) => (
                <span key={id} className="focus-tag">
                  <span className={`delta-dot delta-${model.symbols.get(id)?.delta ?? "unchanged"}`} />
                  {model.symbols.get(id)?.name ?? id}
                </span>
              ))}
            </>
          ) : (
            "Asking about the whole PR · select cards to focus"
          )}
        </div>
        <div className="input-wrap">
          <textarea
            ref={input}
            placeholder="Ask a question about this PR"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) send();
            }}
          />
          <div className="input-foot">
            <span>
              <span className="kbd">⌘</span> <span className="kbd">↵</span> to send
            </span>
            <span className="spacer" />
            <button className="btn primary small" disabled={busy || !draft.trim()} onClick={send}>
              Ask
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
