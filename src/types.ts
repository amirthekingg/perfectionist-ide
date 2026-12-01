export type DifficultyMode = "mild" | "strict" | "sudden-death";

export type BottomPanelTab = "problems" | "output" | "terminal";

export interface FileNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileNode[];
}

export interface OpenTab {
  path: string;
  name: string;
  content: string;
  isDirty: boolean;
  language: string;
}

export interface TerminalLine {
  id: string;
  stream: "stdout" | "stderr" | "system" | "danger" | "prompt";
  text: string;
  promptPrefix?: string;
  timestamp: string;
}

export interface TerminalSession {
  id: string;
  name: string;
  cwd: string | null;
  lines: TerminalLine[];
  history: string[];
}

export interface ExecutionMeta {
  exitCode: number | null;
  durationMs: number | null;
  command: string | null;
}

export interface EditorProblem {
  filePath: string;
  fileName: string;
  message: string;
  line: number;
  column: number;
  severity: "error" | "warning" | "info";
}
