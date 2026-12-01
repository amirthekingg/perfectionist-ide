import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Plus,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from "lucide-react";
import type {
  BottomPanelTab,
  EditorProblem,
  ExecutionMeta,
  TerminalLine,
  TerminalSession,
} from "./types";

interface TerminalPaneProps {
  activePanel: BottomPanelTab;
  onSelectPanel: (panel: BottomPanelTab) => void;
  problems: EditorProblem[];
  onJumpToProblem: (problem: EditorProblem) => void;
  outputLines: TerminalLine[];
  meta: ExecutionMeta;
  isRunning: boolean;
  onClearOutput: () => void;
  sessions: TerminalSession[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onCreateSession: () => void;
  onCloseSession: (id: string) => void;
  onClearSession: (id: string) => void;
  onRunCommand: (sessionId: string, command: string) => Promise<void>;
  isMaximized: boolean;
  onToggleMaximize: () => void;
  onClosePanel: () => void;
}

export default function TerminalPane({
  activePanel,
  onSelectPanel,
  problems,
  onJumpToProblem,
  outputLines,
  meta,
  isRunning,
  onClearOutput,
  sessions,
  activeSessionId,
  onSelectSession,
  onCreateSession,
  onCloseSession,
  onClearSession,
  onRunCommand,
  isMaximized,
  onToggleMaximize,
  onClosePanel,
}: TerminalPaneProps) {
  const outputScrollRef = useRef<HTMLDivElement>(null);
  const termScrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [input, setInput] = useState("");
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [termBusy, setTermBusy] = useState(false);

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null;
  const isWindows = navigator.userAgent.toLowerCase().includes("windows");

  useEffect(() => {
    if (activePanel === "output" && outputScrollRef.current) {
      outputScrollRef.current.scrollTop = outputScrollRef.current.scrollHeight;
    }
  }, [outputLines, activePanel]);

  useEffect(() => {
    if (activePanel === "terminal" && termScrollRef.current) {
      termScrollRef.current.scrollTop = termScrollRef.current.scrollHeight;
    }
  }, [activeSession?.lines, activePanel]);

  useEffect(() => {
    if (activePanel === "terminal") {
      inputRef.current?.focus();
    }
  }, [activePanel, activeSessionId]);

  function formatPrompt(cwd: string | null): string {
    const dir = cwd ?? (isWindows ? "C:\\" : "~");
    return isWindows ? `PS ${dir}>` : `${dir} $`;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSession || termBusy) return;
    const cmd = input.trim();
    if (!cmd) return;

    setInput("");
    setHistoryIdx(-1);
    setTermBusy(true);
    try {
      await onRunCommand(activeSession.id, cmd);
    } finally {
      setTermBusy(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!activeSession) return;
    const hist = activeSession.history;

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (hist.length === 0) return;
      const nextIdx = Math.min(historyIdx + 1, hist.length - 1);
      setHistoryIdx(nextIdx);
      setInput(hist[nextIdx]);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInput("");
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setInput(hist[nextIdx]);
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
      e.preventDefault();
      onClearSession(activeSession.id);
    }
  }

  return (
    <section className="terminal-pane" aria-label="Bottom panel">
      <div className="pane-header panel-tabs-header">
        <div className="panel-tabs-left" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "problems"}
            className={`panel-tab ${activePanel === "problems" ? "panel-tab--active" : ""}`}
            onClick={() => onSelectPanel("problems")}
          >
            <span>Problems</span>
            <span
              className={`panel-badge ${
                problems.length > 0 ? "panel-badge--alert" : ""
              }`}
            >
              {problems.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "output"}
            className={`panel-tab ${activePanel === "output" ? "panel-tab--active" : ""}`}
            onClick={() => onSelectPanel("output")}
          >
            <span>Output</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activePanel === "terminal"}
            className={`panel-tab ${activePanel === "terminal" ? "panel-tab--active" : ""}`}
            onClick={() => onSelectPanel("terminal")}
          >
            <span>Terminal</span>
          </button>
        </div>

        <div className="terminal-header-right">
          {activePanel === "output" && (
            <>
              {isRunning && <span className="terminal-status-running">Running...</span>}
              {!isRunning && meta.durationMs !== null && (
                <span className="terminal-duration">{meta.durationMs} ms</span>
              )}
              {!isRunning && meta.exitCode !== null && (
                <span
                  className={`exit-badge ${
                    meta.exitCode === 0 ? "exit-badge--ok" : "exit-badge--fail"
                  }`}
                >
                  EXIT {meta.exitCode}
                </span>
              )}
              <button
                type="button"
                className="icon-btn"
                onClick={onClearOutput}
                disabled={outputLines.length === 0 && meta.exitCode === null}
                title="Clear output"
                aria-label="Clear output"
              >
                <Trash2 size={14} strokeWidth={1.5} />
              </button>
            </>
          )}

          {activePanel === "terminal" && activeSession && (
            <>
              <div className="term-session-pills">
                {sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`term-session-pill ${
                      s.id === activeSession.id ? "term-session-pill--active" : ""
                    }`}
                    onClick={() => onSelectSession(s.id)}
                    title={s.cwd ?? s.name}
                  >
                    <TerminalIcon size={12} strokeWidth={1.5} />
                    <span>{s.name}</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="icon-btn"
                onClick={onCreateSession}
                title="New terminal"
                aria-label="New terminal"
              >
                <Plus size={14} strokeWidth={1.5} />
              </button>

              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  if (sessions.length > 1) {
                    onCloseSession(activeSession.id);
                  } else {
                    onClearSession(activeSession.id);
                  }
                }}
                title={sessions.length > 1 ? "Kill terminal" : "Clear terminal"}
                aria-label={sessions.length > 1 ? "Kill terminal" : "Clear terminal"}
              >
                <Trash2 size={14} strokeWidth={1.5} />
              </button>
            </>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={onToggleMaximize}
            title={isMaximized ? "Restore panel size" : "Maximize panel"}
            aria-label={isMaximized ? "Restore panel size" : "Maximize panel"}
          >
            {isMaximized ? (
              <ChevronDown size={15} strokeWidth={1.5} />
            ) : (
              <ChevronUp size={15} strokeWidth={1.5} />
            )}
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={onClosePanel}
            title="Close panel (Ctrl+`)"
            aria-label="Close panel"
          >
            <X size={15} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {activePanel === "problems" && (
        <div className="panel-body problems-body">
          {problems.length === 0 ? (
            <div className="terminal-empty">No problems have been detected in the active file.</div>
          ) : (
            <div className="problems-list">
              {problems.map((p, idx) => (
                <button
                  key={`${p.filePath}-${p.line}-${p.column}-${idx}`}
                  type="button"
                  className="problem-row"
                  onClick={() => onJumpToProblem(p)}
                >
                  <span
                    className={`problem-icon ${
                      p.severity === "error"
                        ? "problem-icon--error"
                        : "problem-icon--warning"
                    }`}
                  >
                    {p.severity === "error" ? (
                      <AlertCircle size={14} strokeWidth={1.75} />
                    ) : (
                      <AlertTriangle size={14} strokeWidth={1.75} />
                    )}
                  </span>
                  <span className="problem-message">{p.message}</span>
                  <span className="problem-loc">
                    {p.fileName} [{p.line}, {p.column}]
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {activePanel === "output" && (
        <div ref={outputScrollRef} className="terminal-output" role="log" aria-live="polite">
          {outputLines.length === 0 ? (
            <div className="terminal-empty">
              No execution output yet. Press Ctrl+Enter to run the active file.
            </div>
          ) : (
            outputLines.map((line) => (
              <div key={line.id} className={`terminal-line terminal-line--${line.stream}`}>
                <span className="terminal-ts">{line.timestamp}</span>
                <pre className="terminal-text">{line.text}</pre>
              </div>
            ))
          )}
        </div>
      )}

      {activePanel === "terminal" && activeSession && (
        <div
          ref={termScrollRef}
          className="terminal-output terminal-shell-surface"
          onClick={() => inputRef.current?.focus()}
        >
          {activeSession.lines.map((line) =>
            line.stream === "prompt" ? (
              <div key={line.id} className="shell-line shell-line--prompt">
                <span className="shell-prompt-prefix">{line.promptPrefix}</span>
                <span className="shell-prompt-cmd">{line.text}</span>
              </div>
            ) : (
              <div key={line.id} className={`shell-line shell-line--${line.stream}`}>
                <pre className="terminal-text">{line.text}</pre>
              </div>
            ),
          )}

          <form className="shell-inline-prompt" onSubmit={(e) => void handleSubmit(e)}>
            <span className="shell-prompt-prefix">
              {formatPrompt(activeSession.cwd)}
            </span>
            <input
              ref={inputRef}
              type="text"
              className="shell-inline-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={termBusy}
              spellCheck={false}
              autoComplete="off"
              aria-label="Terminal command input"
            />
          </form>
        </div>
      )}
    </section>
  );
}
