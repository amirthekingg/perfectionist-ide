import { useCallback, useEffect, useRef, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import {
  mkdir,
  readDir,
  readTextFile,
  remove,
  rename,
  writeTextFile,
} from "@tauri-apps/plugin-fs";
import { Command } from "@tauri-apps/plugin-shell";
import {
  FolderOpen,
  Play,
  ShieldAlert,
  Flame,
  PanelLeft,
  PanelBottom,
  Minus,
  Square,
  Copy,
  X as CloseIcon,
} from "lucide-react";
import FileExplorer from "./FileExplorer";
import EditorTabs from "./EditorTabs";
import TerminalPane from "./TerminalPane";
import ContextMenu, { type ContextMenuItem } from "./ContextMenu";
import {
  detectLanguage,
  executeFile,
  isExecutableFile,
  obfuscateCode,
  obfuscateWorkspaceSuddenDeath,
} from "./obfuscator";
import type {
  BottomPanelTab,
  DifficultyMode,
  EditorProblem,
  ExecutionMeta,
  FileNode,
  OpenTab,
  TerminalLine,
  TerminalSession,
} from "./types";
import "./App.css";

const IGNORED_DIRS = new Set(["node_modules", ".git", "target", "__pycache__"]);

function joinPath(base: string, child: string): string {
  const sep = base.includes("\\") ? "\\" : "/";
  const cleanBase = base.endsWith("\\") || base.endsWith("/") ? base.slice(0, -1) : base;
  return `${cleanBase}${sep}${child}`;
}

function getBaseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? filePath;
}

function formatTime(): string {
  const now = new Date();
  return now.toTimeString().slice(0, 8);
}

async function buildFileTree(dirPath: string): Promise<FileNode[]> {
  const entries = await readDir(dirPath);
  const nodes: FileNode[] = [];

  for (const entry of entries) {
    if (!entry.name) continue;
    if (entry.isDirectory && IGNORED_DIRS.has(entry.name)) continue;

    const fullPath = joinPath(dirPath, entry.name);
    if (entry.isDirectory) {
      let children: FileNode[] = [];
      try {
        children = await buildFileTree(fullPath);
      } catch {
        children = [];
      }
      nodes.push({
        name: entry.name,
        path: fullPath,
        isDir: true,
        children,
      });
    } else if (entry.isFile) {
      nodes.push({
        name: entry.name,
        path: fullPath,
        isDir: false,
      });
    }
  }

  return nodes.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

export default function App() {
  const [workspacePath, setWorkspacePath] = useState<string | null>(null);
  const [fileTree, setFileTree] = useState<FileNode[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [selectedIsDir, setSelectedIsDir] = useState(false);

  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [obfuscatedFiles, setObfuscatedFiles] = useState<Set<string>>(() => new Set());

  const [difficulty, setDifficulty] = useState<DifficultyMode>("strict");
  const [streak, setStreak] = useState(0);
  const [streakFlashing, setStreakFlashing] = useState(false);
  const [isRunning, setIsRunning] = useState(false);

  const [activePanel, setActivePanel] = useState<BottomPanelTab>("terminal");
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [isPanelMaximized, setIsPanelMaximized] = useState(false);
  const [problems, setProblems] = useState<EditorProblem[]>([]);
  const [terminalLines, setTerminalLines] = useState<TerminalLine[]>([]);
  const [execMeta, setExecMeta] = useState<ExecutionMeta>({
    exitCode: null,
    durationMs: null,
    command: null,
  });

  const [sessions, setSessions] = useState<TerminalSession[]>(() => {
    const isWin =
      typeof navigator !== "undefined" &&
      navigator.userAgent.toLowerCase().includes("windows");
    return [
      {
        id: "term-1",
        name: isWin ? "pwsh" : "sh",
        cwd: null,
        lines: [],
        history: [],
      },
    ];
  });
  const [activeSessionId, setActiveSessionId] = useState("term-1");

  const [sidebarWidth, setSidebarWidth] = useState(240);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [terminalHeight, setTerminalHeight] = useState(240);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  const [explorerAction, setExplorerAction] = useState<{
    type: "new-file" | "new-folder" | "rename";
    targetPath?: string;
    ts: number;
  } | null>(null);

  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const handleRunRef = useRef<() => Promise<void>>(async () => {});

  const activeTab = tabs.find((t) => t.path === activeTabPath) ?? null;

  const appendLog = useCallback(
    (stream: TerminalLine["stream"], text: string) => {
      const cleaned = text.replace(/\r\n/g, "\n").trimEnd();
      if (!cleaned) return;
      setTerminalLines((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          stream,
          text: cleaned,
          timestamp: formatTime(),
        },
      ]);
    },
    [],
  );

  const triggerStreakFlash = useCallback(() => {
    setStreakFlashing(false);
    requestAnimationFrame(() => {
      setStreakFlashing(true);
    });
    window.setTimeout(() => setStreakFlashing(false), 650);
  }, []);

  const refreshTree = useCallback(async (root?: string | null) => {
    const target = root ?? workspacePath;
    if (!target) return;
    try {
      const nextTree = await buildFileTree(target);
      setFileTree(nextTree);
    } catch (err) {
      appendLog(
        "stderr",
        `Failed to read workspace directory: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [workspacePath, appendLog]);

  const handleOpenFolder = useCallback(async () => {
    try {
      const chosen = await open({
        directory: true,
        multiple: false,
        title: "Open Workspace Folder",
      });
      if (!chosen || typeof chosen !== "string") return;

      setWorkspacePath(chosen);
      setSessions((prev) =>
        prev.map((s) => (s.cwd === null ? { ...s, cwd: chosen } : s)),
      );
      setSelectedPath(chosen);
      setSelectedIsDir(true);
      setTabs([]);
      setActiveTabPath(null);
      await refreshTree(chosen);
      appendLog("system", `Opened workspace: ${chosen}`);
    } catch (err) {
      appendLog(
        "stderr",
        `Could not open folder: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [refreshTree, appendLog]);

  const openFileInTab = useCallback(
    async (filePath: string) => {
      const existing = tabs.find((t) => t.path === filePath);
      if (existing) {
        setActiveTabPath(filePath);
        return;
      }

      try {
        const content = await readTextFile(filePath);
        const newTab: OpenTab = {
          path: filePath,
          name: getBaseName(filePath),
          content,
          isDirty: false,
          language: detectLanguage(filePath),
        };
        setTabs((prev) => [...prev, newTab]);
        setActiveTabPath(filePath);
      } catch (err) {
        appendLog(
          "stderr",
          `Could not open file "${getBaseName(filePath)}": ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    },
    [tabs, appendLog],
  );

  const handleSelectNode = useCallback(
    (node: FileNode) => {
      setSelectedPath(node.path);
      setSelectedIsDir(node.isDir);
      if (!node.isDir) {
        void openFileInTab(node.path);
      }
    },
    [openFileInTab],
  );

  const handleCreateFile = useCallback(
    async (parentDir: string, fileName: string) => {
      const fullPath = joinPath(parentDir, fileName);
      try {
        await writeTextFile(fullPath, "");
        await refreshTree();
        setSelectedPath(fullPath);
        setSelectedIsDir(false);
        await openFileInTab(fullPath);
      } catch (err) {
        appendLog(
          "stderr",
          `Could not create file "${fileName}": ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    },
    [refreshTree, openFileInTab, appendLog],
  );

  const handleCreateFolder = useCallback(
    async (parentDir: string, folderName: string) => {
      const fullPath = joinPath(parentDir, folderName);
      try {
        await mkdir(fullPath, { recursive: true });
        await refreshTree();
        setSelectedPath(fullPath);
        setSelectedIsDir(true);
      } catch (err) {
        appendLog(
          "stderr",
          `Could not create folder "${folderName}": ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    },
    [refreshTree, appendLog],
  );

  const handleDeletePath = useCallback(
    async (targetPath: string, isDir: boolean) => {
      try {
        await remove(targetPath, { recursive: isDir });
        setTabs((prev) => {
          const remaining = prev.filter(
            (t) =>
              t.path !== targetPath &&
              !t.path.startsWith(`${targetPath}\\`) &&
              !t.path.startsWith(`${targetPath}/`),
          );
          if (
            activeTabPath === targetPath ||
            activeTabPath?.startsWith(`${targetPath}\\`) ||
            activeTabPath?.startsWith(`${targetPath}/`)
          ) {
            setActiveTabPath(remaining.length > 0 ? remaining[remaining.length - 1].path : null);
          }
          return remaining;
        });
        setSelectedPath(workspacePath);
        setSelectedIsDir(true);
        await refreshTree();
      } catch (err) {
        appendLog(
          "stderr",
          `Could not delete "${getBaseName(targetPath)}": ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    },
    [activeTabPath, workspacePath, refreshTree, appendLog],
  );

  const handleRenamePath = useCallback(
    async (oldPath: string, newName: string) => {
      const parentIdx = Math.max(oldPath.lastIndexOf("\\"), oldPath.lastIndexOf("/"));
      const parentDir = parentIdx > 0 ? oldPath.slice(0, parentIdx) : oldPath;
      const nextPath = joinPath(parentDir, newName);
      if (oldPath.toLowerCase() === nextPath.toLowerCase()) return;

      const remapPath = (p: string): string => {
        const pLower = p.toLowerCase();
        const oldLower = oldPath.toLowerCase();
        if (pLower === oldLower) return nextPath;
        if (pLower.startsWith(`${oldLower}\\`) || pLower.startsWith(`${oldLower}/`)) {
          return `${nextPath}${p.slice(oldPath.length)}`;
        }
        return p;
      };

      try {
        await rename(oldPath, nextPath);

        setTabs((prev) =>
          prev.map((t) => {
            const updated = remapPath(t.path);
            if (updated !== t.path) {
              return {
                ...t,
                path: updated,
                name: updated === nextPath ? newName : t.name,
                language: updated === nextPath ? detectLanguage(updated) : t.language,
              };
            }
            return t;
          }),
        );

        setActiveTabPath((prev) => (prev ? remapPath(prev) : prev));
        setSelectedPath((prev) => (prev ? remapPath(prev) : prev));
        setObfuscatedFiles((prev) => {
          const next = new Set<string>();
          for (const item of prev) next.add(remapPath(item).toLowerCase());
          return next;
        });

        await refreshTree();
      } catch (err) {
        appendLog(
          "stderr",
          `Could not rename "${getBaseName(oldPath)}": ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    },
    [refreshTree, appendLog],
  );

  const handleMovePath = useCallback(
    async (sourcePath: string, targetDir: string) => {
      const baseName = getBaseName(sourcePath);
      const nextPath = joinPath(targetDir, baseName);
      if (sourcePath.toLowerCase() === nextPath.toLowerCase()) return;

      const remapPath = (p: string): string => {
        const pLower = p.toLowerCase();
        const srcLower = sourcePath.toLowerCase();
        if (pLower === srcLower) return nextPath;
        if (pLower.startsWith(`${srcLower}\\`) || pLower.startsWith(`${srcLower}/`)) {
          return `${nextPath}${p.slice(sourcePath.length)}`;
        }
        return p;
      };

      try {
        await rename(sourcePath, nextPath);

        setTabs((prev) =>
          prev.map((t) => {
            const updated = remapPath(t.path);
            return updated !== t.path ? { ...t, path: updated } : t;
          }),
        );

        setActiveTabPath((prev) => (prev ? remapPath(prev) : prev));
        setSelectedPath((prev) => (prev ? remapPath(prev) : prev));

        setObfuscatedFiles((prev) => {
          const next = new Set<string>();
          for (const item of prev) {
            next.add(remapPath(item).toLowerCase());
          }
          return next;
        });

        await refreshTree();
      } catch (err) {
        appendLog(
          "stderr",
          `Could not move "${baseName}": ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    },
    [refreshTree, appendLog],
  );

  const handleCloseTab = useCallback(
    (path: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.path === path);
        const next = prev.filter((t) => t.path !== path);
        if (activeTabPath === path) {
          const fallback = next[Math.min(idx, next.length - 1)] ?? null;
          setActiveTabPath(fallback ? fallback.path : null);
        }
        return next;
      });
    },
    [activeTabPath],
  );

  const persistFile = useCallback(
    async (path: string, content: string) => {
      try {
        await writeTextFile(path, content);
        setTabs((prev) =>
          prev.map((t) => (t.path === path ? { ...t, isDirty: false } : t)),
        );
      } catch (err) {
        appendLog(
          "stderr",
          `Auto-save failed for "${getBaseName(path)}": ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    },
    [appendLog],
  );

  const handleEditorChange = useCallback(
    (value: string | undefined) => {
      if (!activeTabPath || value === undefined) return;
      const targetPath = activeTabPath;

      setTabs((prev) =>
        prev.map((t) =>
          t.path === targetPath ? { ...t, content: value, isDirty: true } : t,
        ),
      );
    },
    [activeTabPath],
  );

  const handleRun = useCallback(async () => {
    if (isRunning || !activeTab) return;

    if (!isExecutableFile(activeTab.path)) {
      setIsPanelOpen(true);
      setActivePanel("output");
      appendLog(
        "stderr",
        `Cannot run "${activeTab.name}". Only .js, .ts, and .py files are executable.`,
      );
      return;
    }

    const editor = editorRef.current;
    const rawCode = editor ? editor.getValue() : activeTab.content;

    setIsPanelOpen(true);
    setActivePanel("output");
    setIsRunning(true);
    setExecMeta({ exitCode: null, durationMs: null, command: null });

    try {
      // 1. Save current source before executing
      await writeTextFile(activeTab.path, rawCode);
      setTabs((prev) =>
        prev.map((t) =>
          t.path === activeTab.path ? { ...t, content: rawCode, isDirty: false } : t,
        ),
      );

      // 2. Execute the code first — clean runs are spared from obfuscation
      const result = await executeFile(activeTab.path);
      setExecMeta({
        exitCode: result.code,
        durationMs: result.durationMs,
        command: result.commandLabel,
      });

      if (result.stdout.trim()) {
        appendLog("stdout", result.stdout);
      }

      if (result.code === 0) {
        setStreak((s) => s + 1);
        if (!result.stdout.trim()) {
          appendLog("system", "Process exited cleanly. Code spared.");
        }
      } else {
        setStreak(0);
        triggerStreakFlash();
        appendLog(
          "stderr",
          result.stderr.trim() || `Process exited with status ${result.code}.`,
        );

        // 3. Bug detected (non-zero exit): obfuscate active file & wipe undo stack
        const modeLabel =
          difficulty === "mild"
            ? "Mild"
            : difficulty === "strict"
              ? "Strict"
              : "Sudden Death";
        appendLog(
          "danger",
          `[${modeLabel}] Execution failed — obfuscating ${activeTab.name}...`,
        );

        const obfuscated = await obfuscateCode(rawCode, activeTab.path, difficulty);
        await writeTextFile(activeTab.path, obfuscated);

        if (editor) {
          editor.setValue(obfuscated);
        }

        setTabs((prev) =>
          prev.map((t) =>
            t.path === activeTab.path
              ? { ...t, content: obfuscated, isDirty: false }
              : t,
          ),
        );

        setObfuscatedFiles((prev) => new Set(prev).add(activeTab.path.toLowerCase()));

        // 4. Sudden Death cascade on non-zero exit
        if (difficulty === "sudden-death" && workspacePath) {
          appendLog(
            "danger",
            "SUDDEN DEATH TRIGGERED: Obfuscating all workspace source files...",
          );
          const report = await obfuscateWorkspaceSuddenDeath(
            workspacePath,
            activeTab.path,
          );

          if (report.obfuscatedFiles.length > 0) {
            const updatedMap = new Map(
              report.obfuscatedFiles.map((f) => [f.path.toLowerCase(), f.content]),
            );

            setObfuscatedFiles((prev) => {
              const next = new Set(prev);
              for (const key of updatedMap.keys()) next.add(key);
              return next;
            });

            setTabs((prev) =>
              prev.map((t) => {
                const updated = updatedMap.get(t.path.toLowerCase());
                return updated !== undefined
                  ? { ...t, content: updated, isDirty: false }
                  : t;
              }),
            );

            appendLog(
              "danger",
              `Sudden Death obfuscated ${report.obfuscatedFiles.length} additional file(s).`,
            );
          } else {
            appendLog("danger", "Sudden Death found no other sibling source files.");
          }
        }
      }
    } catch (err) {
      setStreak(0);
      triggerStreakFlash();
      setExecMeta((prev) => ({ ...prev, exitCode: 1 }));
      appendLog(
        "stderr",
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setIsRunning(false);
    }
  }, [isRunning, activeTab, difficulty, workspacePath, appendLog, triggerStreakFlash]);

  useEffect(() => {
    handleRunRef.current = handleRun;
  }, [handleRun]);

  const appendSessionLine = useCallback(
    (
      sessionId: string,
      stream: TerminalLine["stream"],
      text: string,
      promptPrefix?: string,
    ) => {
      const cleaned = text.replace(/\r\n/g, "\n").trimEnd();
      if (!cleaned && stream !== "prompt") return;
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                lines: [
                  ...s.lines,
                  {
                    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                    stream,
                    text: cleaned,
                    promptPrefix,
                    timestamp: formatTime(),
                  },
                ],
              }
            : s,
        ),
      );
    },
    [],
  );

  const handleCreateSession = useCallback(() => {
    const isWin = navigator.userAgent.toLowerCase().includes("windows");
    const newId = `term-${Date.now().toString(36)}`;
    setSessions((prev) => [
      ...prev,
      {
        id: newId,
        name: isWin ? `pwsh ${prev.length + 1}` : `sh ${prev.length + 1}`,
        cwd: workspacePath,
        lines: [],
        history: [],
      },
    ]);
    setActiveSessionId(newId);
  }, [workspacePath]);

  const handleCloseSession = useCallback(
    (id: string) => {
      setSessions((prev) => {
        if (prev.length <= 1) return prev;
        const next = prev.filter((s) => s.id !== id);
        if (activeSessionId === id) {
          setActiveSessionId(next[next.length - 1].id);
        }
        return next;
      });
    },
    [activeSessionId],
  );

  const handleClearSession = useCallback((id: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, lines: [] } : s)),
    );
  }, []);

  const handleRunTerminalCommand = useCallback(
    async (sessionId: string, rawCmd: string) => {
      const trimmed = rawCmd.trim();
      if (!trimmed) return;

      const session = sessions.find((s) => s.id === sessionId);
      const activeCwd = session?.cwd ?? workspacePath ?? undefined;
      const isWindows = navigator.userAgent.toLowerCase().includes("windows");
      const promptPrefix = isWindows
        ? `PS ${activeCwd ?? "C:\\"}>`
        : `${activeCwd ?? "~"} $`;

      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, history: [trimmed, ...s.history.slice(0, 49)] }
            : s,
        ),
      );

      if (trimmed === "clear" || trimmed === "cls") {
        handleClearSession(sessionId);
        return;
      }

      appendSessionLine(sessionId, "prompt", trimmed, promptPrefix);

      try {
        if (/^cd(?:\s+|$)/i.test(trimmed)) {
          const targetArg = trimmed.slice(2).trim();
          const resolveScript = isWindows
            ? targetArg
              ? `Set-Location -LiteralPath ${JSON.stringify(targetArg)}; (Get-Location).Path`
              : `(Get-Location).Path`
            : targetArg
              ? `cd ${JSON.stringify(targetArg)} && pwd`
              : `pwd`;

          const out = isWindows
            ? await Command.create("powershell", ["-NoProfile", "-Command", resolveScript], {
                cwd: activeCwd,
              }).execute()
            : await Command.create("sh", ["-c", resolveScript], {
                cwd: activeCwd,
              }).execute();

          if (out.code === 0 && out.stdout.trim()) {
            const nextDir = out.stdout.trim().split(/\r?\n/).pop()?.trim() ?? null;
            if (nextDir) {
              setSessions((prev) =>
                prev.map((s) => (s.id === sessionId ? { ...s, cwd: nextDir } : s)),
              );
            }
          } else if (out.stderr.trim()) {
            appendSessionLine(sessionId, "stderr", out.stderr);
          }
          return;
        }

        const out = isWindows
          ? await Command.create("powershell", ["-NoProfile", "-Command", trimmed], {
              cwd: activeCwd,
            }).execute()
          : await Command.create("sh", ["-c", trimmed], {
              cwd: activeCwd,
            }).execute();

        if (out.stdout.trim()) {
          appendSessionLine(sessionId, "stdout", out.stdout);
        }
        if (out.stderr.trim()) {
          appendSessionLine(sessionId, "stderr", out.stderr);
        }
      } catch (err) {
        appendSessionLine(
          sessionId,
          "stderr",
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [sessions, workspacePath, appendSessionLine, handleClearSession],
  );

  useEffect(() => {
    const appWindow = getCurrentWindow();
    void appWindow.isMaximized().then(setIsWindowMaximized).catch(() => {});
    const unlisten = appWindow.onResized(() => {
      void appWindow.isMaximized().then(setIsWindowMaximized).catch(() => {});
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    function onWindowMouseDown(e: MouseEvent) {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".menubar-group")) {
        setOpenMenu(null);
      }
    }
    window.addEventListener("mousedown", onWindowMouseDown);
    return () => window.removeEventListener("mousedown", onWindowMouseDown);
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void handleRunRef.current();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        if (activeTab && editorRef.current) {
          e.preventDefault();
          void persistFile(activeTab.path, editorRef.current.getValue());
        }
      } else if ((e.ctrlKey || e.metaKey) && (e.key === "`" || e.key.toLowerCase() === "j")) {
        e.preventDefault();
        setIsPanelOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setIsSidebarOpen((v) => !v);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, persistFile]);

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;

    monaco.editor.defineTheme("perfectionist-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": "#0a0a0a",
        "editorGutter.background": "#0a0a0a",
        "editorLineNumber.foreground": "#4a4a4a",
        "editorLineNumber.activeForeground": "#e5e5e5",
        "editor.lineHighlightBackground": "#141414",
        "editorCursor.foreground": "#ff3b3b",
        "editor.selectionBackground": "#ff3b3b33",
        "editorIndentGuide.background1": "#1c1c1c",
        "editorIndentGuide.activeBackground1": "#2e2e2e",
      },
    });
    monaco.editor.setTheme("perfectionist-dark");

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      void handleRunRef.current();
    });
  };

  function startSidebarResize(e: React.PointerEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;

    function onMove(ev: PointerEvent) {
      const next = Math.min(420, Math.max(180, startWidth + (ev.clientX - startX)));
      setSidebarWidth(next);
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startTerminalResize(e: React.PointerEvent) {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = terminalHeight;

    function onMove(ev: PointerEvent) {
      const next = Math.min(480, Math.max(120, startHeight - (ev.clientY - startY)));
      setTerminalHeight(next);
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  const canRun = Boolean(activeTab && isExecutableFile(activeTab.path) && !isRunning);

  const windowTitleText = workspacePath
    ? activeTab
      ? `${getBaseName(workspacePath)} — ${activeTab.name}`
      : getBaseName(workspacePath)
    : activeTab
      ? activeTab.name
      : "Perfectionist IDE";

  const menuDefinitions: Record<string, ContextMenuItem[]> = {
    File: [
      {
        id: "open-folder",
        label: "Open Folder...",
        onSelect: () => void handleOpenFolder(),
      },
      {
        id: "new-file",
        label: "New File",
        disabled: !workspacePath,
        onSelect: () => {
          setIsSidebarOpen(true);
          setExplorerAction({ type: "new-file", targetPath: workspacePath ?? undefined, ts: Date.now() });
        },
      },
      {
        id: "save",
        label: "Save",
        shortcut: "Ctrl+S",
        disabled: !activeTab,
        dividerBefore: true,
        onSelect: () => {
          if (activeTab && editorRef.current) {
            void persistFile(activeTab.path, editorRef.current.getValue());
          }
        },
      },
      {
        id: "close-tab",
        label: "Close Editor",
        disabled: !activeTab,
        onSelect: () => {
          if (activeTab) handleCloseTab(activeTab.path);
        },
      },
    ],
    Edit: [
      {
        id: "undo",
        label: "Undo",
        shortcut: "Ctrl+Z",
        disabled: !activeTab,
        onSelect: () => editorRef.current?.trigger("menu", "undo", null),
      },
      {
        id: "redo",
        label: "Redo",
        shortcut: "Ctrl+Y",
        disabled: !activeTab,
        onSelect: () => editorRef.current?.trigger("menu", "redo", null),
      },
      {
        id: "copy",
        label: "Copy",
        shortcut: "Ctrl+C",
        dividerBefore: true,
        onSelect: () => {
          const sel = window.getSelection()?.toString();
          if (sel) void navigator.clipboard.writeText(sel);
        },
      },
    ],
    Selection: [
      {
        id: "select-all",
        label: "Select All",
        shortcut: "Ctrl+A",
        disabled: !activeTab,
        onSelect: () => {
          const ed = editorRef.current;
          const model = ed?.getModel();
          if (ed && model) {
            ed.setSelection(model.getFullModelRange());
          }
        },
      },
    ],
    View: [
      {
        id: "toggle-sidebar",
        label: isSidebarOpen ? "Hide Explorer" : "Show Explorer",
        shortcut: "Ctrl+B",
        onSelect: () => setIsSidebarOpen((v) => !v),
      },
      {
        id: "toggle-terminal",
        label: isPanelOpen ? "Hide Terminal" : "Show Terminal",
        shortcut: "Ctrl+`",
        onSelect: () => setIsPanelOpen((v) => !v),
      },
    ],
    Go: [
      {
        id: "goto-line",
        label: "Go to Line...",
        shortcut: "Ctrl+G",
        disabled: !activeTab,
        onSelect: () => editorRef.current?.trigger("menu", "editor.action.gotoLine", null),
      },
    ],
    Run: [
      {
        id: "run-file",
        label: "Run (No Mistakes)",
        shortcut: "Ctrl+Enter",
        disabled: !canRun,
        onSelect: () => void handleRun(),
      },
    ],
    Terminal: [
      {
        id: "new-terminal",
        label: "New Terminal",
        onSelect: () => {
          setIsPanelOpen(true);
          setActivePanel("terminal");
          handleCreateSession();
        },
      },
      {
        id: "clear-terminal",
        label: "Clear Terminal",
        onSelect: () => handleClearSession(activeSessionId),
      },
    ],
  };

  function handleGlobalContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    const target = e.target as HTMLElement | null;
    const inTerminal = Boolean(target?.closest(".terminal-pane"));

    const items: ContextMenuItem[] = inTerminal
      ? [
          {
            id: "ctx-copy",
            label: "Copy Selection",
            shortcut: "Ctrl+C",
            onSelect: () => {
              const sel = window.getSelection()?.toString();
              if (sel) void navigator.clipboard.writeText(sel);
            },
          },
          {
            id: "ctx-new-term",
            label: "New Terminal",
            dividerBefore: true,
            onSelect: () => {
              setIsPanelOpen(true);
              setActivePanel("terminal");
              handleCreateSession();
            },
          },
          {
            id: "ctx-clear-term",
            label: "Clear Terminal",
            onSelect: () => handleClearSession(activeSessionId),
          },
        ]
      : [
          {
            id: "ctx-run",
            label: "Run (No Mistakes)",
            shortcut: "Ctrl+Enter",
            disabled: !canRun,
            onSelect: () => void handleRun(),
          },
          {
            id: "ctx-save",
            label: "Save File",
            shortcut: "Ctrl+S",
            disabled: !activeTab,
            onSelect: () => {
              if (activeTab && editorRef.current) {
                void persistFile(activeTab.path, editorRef.current.getValue());
              }
            },
          },
          {
            id: "ctx-copy",
            label: "Copy",
            shortcut: "Ctrl+C",
            dividerBefore: true,
            onSelect: () => {
              const sel = window.getSelection()?.toString();
              if (sel) void navigator.clipboard.writeText(sel);
            },
          },
          {
            id: "ctx-toggle-term",
            label: isPanelOpen ? "Hide Terminal" : "Show Terminal",
            shortcut: "Ctrl+`",
            dividerBefore: true,
            onSelect: () => setIsPanelOpen((v) => !v),
          },
        ];

    setContextMenu({ x: e.clientX, y: e.clientY, items });
  }

  return (
    <div className="ide-shell" onContextMenu={handleGlobalContextMenu}>
      <header className="top-bar">
        <div className="top-bar-left">
          <div className="brand" title="Perfectionist IDE">
            <img
              className="brand-emblem"
              src="/app-icon.png"
              alt="Perfectionist IDE"
              width={18}
              height={18}
            />
          </div>

          <nav className="menubar" aria-label="Application menu">
            {Object.keys(menuDefinitions).map((menuName) => (
              <div key={menuName} className="menubar-group">
                <button
                  type="button"
                  className={`menubar-btn ${
                    openMenu === menuName ? "menubar-btn--active" : ""
                  }`}
                  onClick={() =>
                    setOpenMenu((prev) => (prev === menuName ? null : menuName))
                  }
                  onMouseEnter={() => {
                    if (openMenu !== null) setOpenMenu(menuName);
                  }}
                >
                  {menuName}
                </button>

                {openMenu === menuName && (
                  <div className="menubar-dropdown" role="menu">
                    {menuDefinitions[menuName].map((item) => (
                      <div key={item.id}>
                        {item.dividerBefore && <div className="context-menu-divider" />}
                        <button
                          type="button"
                          role="menuitem"
                          disabled={item.disabled}
                          className="context-menu-item"
                          onClick={() => {
                            setOpenMenu(null);
                            item.onSelect();
                          }}
                        >
                          <span className="context-menu-label">{item.label}</span>
                          {item.shortcut && (
                            <span className="context-menu-shortcut">{item.shortcut}</span>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </nav>

          <div className="header-divider" />

          <div className="layout-toggles">
            <button
              type="button"
              className={`icon-btn ${isSidebarOpen ? "icon-btn--active" : ""}`}
              onClick={() => setIsSidebarOpen((v) => !v)}
              title="Toggle Explorer (Ctrl+B)"
              aria-label="Toggle Explorer"
            >
              <PanelLeft size={15} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className={`icon-btn ${isPanelOpen ? "icon-btn--active" : ""}`}
              onClick={() => setIsPanelOpen((v) => !v)}
              title="Toggle Terminal (Ctrl+`)"
              aria-label="Toggle Terminal"
            >
              <PanelBottom size={15} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        <div className="titlebar-drag-center" data-tauri-drag-region>
          <span className="titlebar-doc-title" data-tauri-drag-region>
            {windowTitleText}
          </span>
        </div>

        <div className="top-bar-right">
          <label className="mode-picker" aria-label="Difficulty mode">
            <ShieldAlert
              size={14}
              strokeWidth={1.5}
              className={
                difficulty === "sudden-death"
                  ? "mode-icon mode-icon--danger"
                  : "mode-icon"
              }
            />
            <select
              className={`mode-select ${
                difficulty === "sudden-death" ? "mode-select--danger" : ""
              }`}
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as DifficultyMode)}
            >
              <option value="mild">Mild (Minify)</option>
              <option value="strict">Strict (Obfuscate)</option>
              <option value="sudden-death">Sudden Death</option>
            </select>
          </label>

          <div
            className={`streak-counter ${streakFlashing ? "streak-counter--flash" : ""}`}
            title="Consecutive clean runs with exit code 0"
          >
            <Flame size={14} strokeWidth={1.5} className="streak-icon" />
            <span className="streak-label">Streak:</span>
            <span className="streak-value">{streak}</span>
          </div>

          <button
            type="button"
            className="btn-run"
            disabled={!canRun}
            onClick={() => void handleRun()}
            title="Run and obfuscate only if an error occurs (Ctrl+Enter)"
          >
            <Play size={13} strokeWidth={2} fill="currentColor" />
            <span>{isRunning ? "Running..." : "Run"}</span>
          </button>

          <div className="window-controls">
            <button
              type="button"
              className="win-btn"
              onClick={() => void getCurrentWindow().minimize()}
              title="Minimize"
              aria-label="Minimize"
            >
              <Minus size={14} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className="win-btn"
              onClick={() => void getCurrentWindow().toggleMaximize()}
              title={isWindowMaximized ? "Restore" : "Maximize"}
              aria-label={isWindowMaximized ? "Restore" : "Maximize"}
            >
              {isWindowMaximized ? (
                <Copy size={12} strokeWidth={1.5} />
              ) : (
                <Square size={12} strokeWidth={1.5} />
              )}
            </button>
            <button
              type="button"
              className="win-btn win-btn--close"
              onClick={() => void getCurrentWindow().close()}
              title="Close"
              aria-label="Close"
            >
              <CloseIcon size={14} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </header>

      <div className="ide-main">
        {isSidebarOpen && (
          <>
            <div className="sidebar-container" style={{ width: `${sidebarWidth}px` }}>
              <FileExplorer
                workspacePath={workspacePath}
                tree={fileTree}
                activeFilePath={activeTabPath}
                selectedPath={selectedPath}
                selectedIsDir={selectedIsDir}
                obfuscatedFiles={obfuscatedFiles}
                externalAction={explorerAction}
                onSelectNode={handleSelectNode}
                onOpenFolder={() => void handleOpenFolder()}
                onCreateFile={handleCreateFile}
                onCreateFolder={handleCreateFolder}
                onRenamePath={handleRenamePath}
                onDeletePath={handleDeletePath}
                onMovePath={handleMovePath}
                onRefresh={() => refreshTree()}
                onNodeContextMenu={(e, node) => {
                  const targetDir = node.isDir
                    ? node.path
                    : node.path.slice(
                        0,
                        Math.max(node.path.lastIndexOf("\\"), node.path.lastIndexOf("/")),
                      );
                  setContextMenu({
                    x: e.clientX,
                    y: e.clientY,
                    items: [
                      {
                        id: "node-new-file",
                        label: "New File...",
                        onSelect: () =>
                          setExplorerAction({
                            type: "new-file",
                            targetPath: targetDir,
                            ts: Date.now(),
                          }),
                      },
                      {
                        id: "node-new-folder",
                        label: "New Folder...",
                        onSelect: () =>
                          setExplorerAction({
                            type: "new-folder",
                            targetPath: targetDir,
                            ts: Date.now(),
                          }),
                      },
                      {
                        id: "node-rename",
                        label: "Rename",
                        shortcut: "F2",
                        dividerBefore: true,
                        onSelect: () =>
                          setExplorerAction({
                            type: "rename",
                            targetPath: node.path,
                            ts: Date.now(),
                          }),
                      },
                      {
                        id: "node-copy-path",
                        label: "Copy Path",
                        onSelect: () => void navigator.clipboard.writeText(node.path),
                      },
                      {
                        id: "node-delete",
                        label: "Delete",
                        danger: true,
                        dividerBefore: true,
                        onSelect: () => void handleDeletePath(node.path, node.isDir),
                      },
                    ],
                  });
                }}
                onRootContextMenu={(e) => {
                  setContextMenu({
                    x: e.clientX,
                    y: e.clientY,
                    items: [
                      {
                        id: "root-new-file",
                        label: "New File...",
                        onSelect: () =>
                          setExplorerAction({
                            type: "new-file",
                            targetPath: workspacePath ?? undefined,
                            ts: Date.now(),
                          }),
                      },
                      {
                        id: "root-new-folder",
                        label: "New Folder...",
                        onSelect: () =>
                          setExplorerAction({
                            type: "new-folder",
                            targetPath: workspacePath ?? undefined,
                            ts: Date.now(),
                          }),
                      },
                      {
                        id: "root-refresh",
                        label: "Refresh Tree",
                        dividerBefore: true,
                        onSelect: () => void refreshTree(),
                      },
                    ],
                  });
                }}
              />
            </div>

            <div
              className="resize-handle-v"
              onPointerDown={startSidebarResize}
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize file explorer"
            />
          </>
        )}

        <main className="workspace-column">
          <div className="editor-region">
            <EditorTabs
              tabs={tabs}
              activeTabPath={activeTabPath}
              obfuscatedFiles={obfuscatedFiles}
              onSelectTab={(path) => {
                setActiveTabPath(path);
                setSelectedPath(path);
                setSelectedIsDir(false);
              }}
              onCloseTab={handleCloseTab}
            />

            <div className="editor-canvas">
              {activeTab ? (
                <Editor
                  path={activeTab.path}
                  value={activeTab.content}
                  language={activeTab.language}
                  theme="perfectionist-dark"
                  onMount={handleEditorMount}
                  onChange={handleEditorChange}
                  onValidate={(markers) => {
                    if (!activeTab) return;
                    const mapped: EditorProblem[] = markers
                      .filter((m) => m.severity >= 4)
                      .map((m) => ({
                        filePath: activeTab.path,
                        fileName: activeTab.name,
                        message: m.message,
                        line: m.startLineNumber,
                        column: m.startColumn,
                        severity:
                          m.severity >= 8
                            ? "error"
                            : m.severity >= 4
                              ? "warning"
                              : "info",
                      }));
                    setProblems(mapped);
                  }}
                  options={{
                    fontFamily:
                      "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, monospace",
                    fontSize: 13.5,
                    lineHeight: 22,
                    minimap: {
                      enabled: true,
                      showSlider: "mouseover",
                    },
                    scrollBeyondLastLine: false,
                    smoothScrolling: false,
                    cursorBlinking: "solid",
                    cursorSmoothCaretAnimation: "off",
                    renderLineHighlight: "line",
                    padding: { top: 16, bottom: 16 },
                    tabSize: 2,
                    automaticLayout: true,
                  }}
                />
              ) : (
                <div className="editor-empty">
                  <div className="editor-empty-inner">
                    <p className="editor-empty-title">No file selected</p>
                    <p className="editor-empty-copy">
                      If your code runs cleanly, it stays intact. Any non-zero exit
                      permanently obfuscates the active file on disk and clears undo
                      history.
                    </p>
                    <div className="editor-empty-shortcuts">
                      <div className="shortcut-row">
                        <span className="shortcut-desc">Obfuscate and run</span>
                        <kbd className="keycap keycap--muted">Ctrl+Enter</kbd>
                      </div>
                      <div className="shortcut-row">
                        <span className="shortcut-desc">Save file</span>
                        <kbd className="keycap keycap--muted">Ctrl+S</kbd>
                      </div>
                    </div>
                    {!workspacePath && (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void handleOpenFolder()}
                      >
                        <FolderOpen size={15} strokeWidth={1.5} />
                        <span>Open workspace folder</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {isPanelOpen && (
            <>
              <div
                className="resize-handle-h"
                onPointerDown={startTerminalResize}
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize output terminal"
              />

              <div
                className="terminal-container"
                style={{ height: isPanelMaximized ? "65%" : `${terminalHeight}px` }}
              >
                <TerminalPane
                  activePanel={activePanel}
                  onSelectPanel={setActivePanel}
                  problems={problems}
                  onJumpToProblem={(problem) => {
                    const ed = editorRef.current;
                    if (!ed) return;
                    ed.revealPositionInCenter({
                      lineNumber: problem.line,
                      column: problem.column,
                    });
                    ed.setPosition({
                      lineNumber: problem.line,
                      column: problem.column,
                    });
                    ed.focus();
                  }}
                  outputLines={terminalLines}
                  meta={execMeta}
                  isRunning={isRunning}
                  onClearOutput={() => {
                    setTerminalLines([]);
                    setExecMeta({ exitCode: null, durationMs: null, command: null });
                  }}
                  sessions={sessions}
                  activeSessionId={activeSessionId}
                  onSelectSession={setActiveSessionId}
                  onCreateSession={handleCreateSession}
                  onCloseSession={handleCloseSession}
                  onClearSession={handleClearSession}
                  onRunCommand={handleRunTerminalCommand}
                  isMaximized={isPanelMaximized}
                  onToggleMaximize={() => setIsPanelMaximized((v) => !v)}
                  onClosePanel={() => setIsPanelOpen(false)}
                />
              </div>
            </>
          )}
        </main>
      </div>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
