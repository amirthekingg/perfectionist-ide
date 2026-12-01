import JavaScriptObfuscator from "javascript-obfuscator";
import { readDir, readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { Command } from "@tauri-apps/plugin-shell";
import type { DifficultyMode } from "./types";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "target",
  "__pycache__",
  "dist",
  "build",
  ".venv",
  "venv",
]);

const JS_EXTENSIONS = new Set(["js", "mjs", "cjs", "jsx"]);
const TS_EXTENSIONS = new Set(["ts", "tsx"]);
const PY_EXTENSIONS = new Set(["py"]);

export function getFileExtension(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  const fileName = parts[parts.length - 1] ?? "";
  const dotIndex = fileName.lastIndexOf(".");
  return dotIndex > 0 ? fileName.slice(dotIndex + 1).toLowerCase() : "";
}

export function detectLanguage(filePath: string): string {
  const ext = getFileExtension(filePath);
  switch (ext) {
    case "js":
    case "mjs":
    case "cjs":
    case "jsx":
      return "javascript";
    case "ts":
    case "tsx":
      return "typescript";
    case "py":
      return "python";
    case "json":
      return "json";
    case "md":
    case "markdown":
      return "markdown";
    case "css":
      return "css";
    case "html":
    case "htm":
      return "html";
    default:
      return "plaintext";
  }
}

export function isExecutableFile(filePath: string): boolean {
  const ext = getFileExtension(filePath);
  return JS_EXTENSIONS.has(ext) || TS_EXTENSIONS.has(ext) || PY_EXTENSIONS.has(ext);
}

/**
 * Python AST minifier / mangler executed via `python -c`.
 * Receives base64-encoded UTF-8 source code and mode ("mild" | "strict" | "sudden-death").
 * Strips comments and docstrings, renames user-defined functions, arguments, and local variables.
 */
const PYTHON_OBFUSCATOR_SCRIPT = `
import ast, base64, builtins, keyword, sys

mode = sys.argv[1]
src = base64.b64decode(sys.argv[2]).decode("utf-8")
tree = ast.parse(src)

BUILTIN_NAMES = set(dir(builtins)) | set(keyword.kwlist) | {"self", "cls", "super", "__name__", "__main__", "__file__"}

def make_name(idx):
    if mode == "mild":
        alphabet = "abcdefghijklmnopqrstuvwxyz"
        out = ""
        n = idx
        while True:
            out = alphabet[n % 26] + out
            n = n // 26 - 1
            if n < 0:
                break
        return "_" + out
    bits = format(idx + 17, "08b")
    return "l" + "".join("1" if b == "1" else "l" for b in bits) + "I"

def strip_docstring(body):
    if (
        body
        and isinstance(body[0], ast.Expr)
        and isinstance(body[0].value, ast.Constant)
        and isinstance(body[0].value.value, str)
    ):
        body.pop(0)
        if not body:
            body.append(ast.Pass())

class NameCollector(ast.NodeVisitor):
    def __init__(self):
        self.imported = set()
        self.declared = []

    def visit_Import(self, node):
        for alias in node.names:
            self.imported.add(alias.asname or alias.name.split(".")[0])

    def visit_ImportFrom(self, node):
        for alias in node.names:
            self.imported.add(alias.asname or alias.name)

    def visit_FunctionDef(self, node):
        if not (node.name.startswith("__") and node.name.endswith("__")):
            self.declared.append(node.name)
        for arg in (
            node.args.posonlyargs
            + node.args.args
            + node.args.kwonlyargs
            + ([node.args.vararg] if node.args.vararg else [])
            + ([node.args.kwarg] if node.args.kwarg else [])
        ):
            self.declared.append(arg.arg)
        self.generic_visit(node)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Name(self, node):
        if isinstance(node.ctx, ast.Store):
            self.declared.append(node.id)

collector = NameCollector()
collector.visit(tree)

mapping = {}
counter = 0
for name in collector.declared:
    if name in mapping or name in BUILTIN_NAMES or name in collector.imported:
        continue
    if name.startswith("__") and name.endswith("__"):
        continue
    mapping[name] = make_name(counter)
    counter += 1

class Mangler(ast.NodeTransformer):
    def visit_Module(self, node):
        strip_docstring(node.body)
        return self.generic_visit(node)

    def visit_ClassDef(self, node):
        strip_docstring(node.body)
        return self.generic_visit(node)

    def visit_FunctionDef(self, node):
        strip_docstring(node.body)
        if node.name in mapping:
            node.name = mapping[node.name]
        for arg in (
            node.args.posonlyargs
            + node.args.args
            + node.args.kwonlyargs
            + ([node.args.vararg] if node.args.vararg else [])
            + ([node.args.kwarg] if node.args.kwarg else [])
        ):
            if arg.arg in mapping:
                arg.arg = mapping[arg.arg]
        return self.generic_visit(node)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Name(self, node):
        if node.id in mapping:
            node.id = mapping[node.id]
        return node

    def visit_Global(self, node):
        node.names = [mapping.get(n, n) for n in node.names]
        return node

    def visit_Nonlocal(self, node):
        node.names = [mapping.get(n, n) for n in node.names]
        return node

    def visit_keyword(self, node):
        if node.arg and node.arg in mapping:
            node.arg = mapping[node.arg]
        return self.generic_visit(node)

mangled = Mangler().visit(tree)
ast.fix_missing_locations(mangled)
sys.stdout.write(ast.unparse(mangled))
`.trim();

function toBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function runPythonCommand(args: string[]) {
  try {
    return await Command.create("python", args).execute();
  } catch {
    return await Command.create("python3", args).execute();
  }
}

async function obfuscatePython(code: string, mode: DifficultyMode): Promise<string> {
  const encoded = toBase64Utf8(code);
  const result = await runPythonCommand(["-c", PYTHON_OBFUSCATOR_SCRIPT, mode, encoded]);
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || "Python AST obfuscation failed.");
  }
  return result.stdout;
}

/**
 * Fallback minifier for TypeScript files containing syntax that Acorn cannot parse directly.
 * Strips comments and collapses unnecessary whitespace while keeping string literals intact.
 */
function minifyTypeScriptFallback(code: string): string {
  const withoutBlockComments = code.replace(/\/\*[\s\S]*?\*\//g, "");
  const lines = withoutBlockComments
    .split(/\r?\n/)
    .map((line) => {
      let inSingle = false;
      let inDouble = false;
      let inTemplate = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        const prev = i > 0 ? line[i - 1] : "";
        if (ch === "'" && !inDouble && !inTemplate && prev !== "\\") inSingle = !inSingle;
        else if (ch === '"' && !inSingle && !inTemplate && prev !== "\\") inDouble = !inDouble;
        else if (ch === "`" && !inSingle && !inDouble && prev !== "\\") inTemplate = !inTemplate;
        else if (!inSingle && !inDouble && !inTemplate && ch === "/" && line[i + 1] === "/") {
          return line.slice(0, i).trim();
        }
      }
      return line.trim();
    })
    .filter((line) => line.length > 0);
  return lines.join(" ");
}

function obfuscateJavaScript(code: string, mode: DifficultyMode, isTypeScript: boolean): string {
  const options =
    mode === "mild"
      ? {
          compact: true,
          controlFlowFlattening: false,
          deadCodeInjection: false,
          identifierNamesGenerator: "mangled-shuffled" as const,
          renameGlobals: false,
          simplify: true,
          splitStrings: false,
          stringArray: false,
        }
      : {
          compact: true,
          controlFlowFlattening: true,
          controlFlowFlatteningThreshold: 0.85,
          deadCodeInjection: false,
          identifierNamesGenerator: "hexadecimal" as const,
          numbersToExpressions: true,
          renameGlobals: false,
          simplify: true,
          stringArray: true,
          stringArrayEncoding: ["base64" as const],
          stringArrayThreshold: 0.85,
        };

  try {
    return JavaScriptObfuscator.obfuscate(code, options).getObfuscatedCode();
  } catch (err) {
    if (isTypeScript) {
      return minifyTypeScriptFallback(code);
    }
    throw err;
  }
}

export async function obfuscateCode(
  code: string,
  filePath: string,
  mode: DifficultyMode,
): Promise<string> {
  if (!code.trim()) return code;
  const ext = getFileExtension(filePath);

  if (PY_EXTENSIONS.has(ext)) {
    return obfuscatePython(code, mode);
  }

  if (JS_EXTENSIONS.has(ext)) {
    return obfuscateJavaScript(code, mode, false);
  }

  if (TS_EXTENSIONS.has(ext)) {
    return obfuscateJavaScript(code, mode, true);
  }

  return code;
}

export interface ExecutionResult {
  code: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  commandLabel: string;
}

export async function executeFile(filePath: string): Promise<ExecutionResult> {
  const ext = getFileExtension(filePath);
  const start = performance.now();

  if (JS_EXTENSIONS.has(ext)) {
    const out = await Command.create("node", [filePath]).execute();
    return {
      code: out.code ?? 1,
      stdout: out.stdout,
      stderr: out.stderr,
      durationMs: Math.round(performance.now() - start),
      commandLabel: `node ${filePath}`,
    };
  }

  if (TS_EXTENSIONS.has(ext)) {
    const isWindows = navigator.userAgent.toLowerCase().includes("windows");
    let out;
    let label = `npx tsx ${filePath}`;
    try {
      out = await Command.create(isWindows ? "npx-win" : "npx", ["tsx", filePath]).execute();
    } catch {
      label = `node --experimental-strip-types ${filePath}`;
      out = await Command.create("node", ["--experimental-strip-types", filePath]).execute();
    }
    return {
      code: out.code ?? 1,
      stdout: out.stdout,
      stderr: out.stderr,
      durationMs: Math.round(performance.now() - start),
      commandLabel: label,
    };
  }

  if (PY_EXTENSIONS.has(ext)) {
    const out = await runPythonCommand([filePath]);
    return {
      code: out.code ?? 1,
      stdout: out.stdout,
      stderr: out.stderr,
      durationMs: Math.round(performance.now() - start),
      commandLabel: `python ${filePath}`,
    };
  }

  throw new Error(`Unsupported file extension ".${ext || "none"}". Use .js, .ts, or .py.`);
}

export interface SuddenDeathReport {
  obfuscatedFiles: Array<{ path: string; content: string }>;
  failedFiles: Array<{ path: string; error: string }>;
}

function joinFsPath(dir: string, name: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  const trimmed = dir.endsWith("\\") || dir.endsWith("/") ? dir.slice(0, -1) : dir;
  return `${trimmed}${sep}${name}`;
}

async function collectTargetFiles(dirPath: string, results: string[]): Promise<void> {
  const entries = await readDir(dirPath);
  for (const entry of entries) {
    if (!entry.name) continue;
    const fullPath = joinFsPath(dirPath, entry.name);
    if (entry.isDirectory) {
      if (!IGNORED_DIRS.has(entry.name)) {
        await collectTargetFiles(fullPath, results);
      }
    } else if (entry.isFile) {
      const ext = getFileExtension(entry.name);
      if (JS_EXTENSIONS.has(ext) || PY_EXTENSIONS.has(ext) || TS_EXTENSIONS.has(ext)) {
        results.push(fullPath);
      }
    }
  }
}

export async function obfuscateWorkspaceSuddenDeath(
  workspaceRoot: string,
  excludeFilePath: string,
): Promise<SuddenDeathReport> {
  const allTargets: string[] = [];
  await collectTargetFiles(workspaceRoot, allTargets);

  const normalizedExclude = excludeFilePath.toLowerCase();
  const report: SuddenDeathReport = { obfuscatedFiles: [], failedFiles: [] };

  for (const targetPath of allTargets) {
    if (targetPath.toLowerCase() === normalizedExclude) continue;
    try {
      const raw = await readTextFile(targetPath);
      if (!raw.trim()) continue;
      const obfuscated = await obfuscateCode(raw, targetPath, "strict");
      await writeTextFile(targetPath, obfuscated);
      report.obfuscatedFiles.push({ path: targetPath, content: obfuscated });
    } catch (err) {
      report.failedFiles.push({
        path: targetPath,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return report;
}
