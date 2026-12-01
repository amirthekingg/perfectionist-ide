import { useState, useRef, useEffect, useCallback } from "react";
import {
  ChevronRight,
  ChevronDown,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  FilePlus,
  FolderPlus,
  Trash2,
  RefreshCw,
  Skull,
  FolderInput,
  Check,
  X,
} from "lucide-react";
import type { FileNode } from "./types";

interface FileExplorerProps {
  workspacePath: string | null;
  tree: FileNode[];
  activeFilePath: string | null;
  selectedPath: string | null;
  selectedIsDir: boolean;
  obfuscatedFiles: Set<string>;
  externalAction?: { type: "new-file" | "new-folder" | "rename"; targetPath?: string; ts: number } | null;
  onSelectNode: (node: FileNode) => void;
  onOpenFolder: () => void;
  onCreateFile: (parentDir: string, fileName: string) => Promise<void>;
  onCreateFolder: (parentDir: string, folderName: string) => Promise<void>;
  onRenamePath: (oldPath: string, newName: string) => Promise<void>;
  onDeletePath: (targetPath: string, isDir: boolean) => Promise<void>;
  onMovePath: (sourcePath: string, targetDir: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNodeContextMenu: (e: React.MouseEvent, node: FileNode) => void;
  onRootContextMenu: (e: React.MouseEvent) => void;
}

function getParentDirectory(targetPath: string): string {
  const idx = Math.max(targetPath.lastIndexOf("\\"), targetPath.lastIndexOf("/"));
  return idx > 0 ? targetPath.slice(0, idx) : targetPath;
}

function getBaseName(targetPath: string): string {
  const parts = targetPath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? targetPath;
}

function isCodeFile(name: string): boolean {
  return /\.(js|mjs|cjs|jsx|ts|tsx|py|json)$/i.test(name);
}

export default function FileExplorer({
  workspacePath,
  tree,
  activeFilePath,
  selectedPath,
  selectedIsDir,
  obfuscatedFiles,
  externalAction,
  onSelectNode,
  onOpenFolder,
  onCreateFile,
  onCreateFolder,
  onRenamePath,
  onDeletePath,
  onMovePath,
  onRefresh,
  onNodeContextMenu,
  onRootContextMenu,
}: FileExplorerProps) {
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [creatingMode, setCreatingMode] = useState<"file" | "folder" | null>(null);
  const [createTargetDir, setCreateTargetDir] = useState<string | null>(null);
  const [createValue, setCreateValue] = useState("");
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Pointer-based drag state (reliable in Tauri WebView2)
  const [dragState, setDragState] = useState<{
    sourcePath: string;
    label: string;
    x: number;
    y: number;
  } | null>(null);
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);
  const suppressClickRef = useRef(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (creatingMode) {
      inputRef.current?.focus();
    }
  }, [creatingMode]);

  useEffect(() => {
    if (renamingPath) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingPath]);

  useEffect(() => {
    setConfirmDelete(false);
  }, [selectedPath]);

  useEffect(() => {
    if (!externalAction) return;
    if (externalAction.type === "new-file") {
      setConfirmDelete(false);
      setRenamingPath(null);
      setCreateTargetDir(externalAction.targetPath ?? null);
      setCreatingMode("file");
      setCreateValue("");
    } else if (externalAction.type === "new-folder") {
      setConfirmDelete(false);
      setRenamingPath(null);
      setCreateTargetDir(externalAction.targetPath ?? null);
      setCreatingMode("folder");
      setCreateValue("");
    } else if (externalAction.type === "rename" && externalAction.targetPath) {
      setConfirmDelete(false);
      setCreatingMode(null);
      setRenamingPath(externalAction.targetPath);
      setRenameValue(getBaseName(externalAction.targetPath));
    }
  }, [externalAction]);

  const isValidDropTarget = useCallback((sourcePath: string, targetDir: string): boolean => {
    const srcNorm = sourcePath.toLowerCase();
    const tgtNorm = targetDir.toLowerCase();
    if (srcNorm === tgtNorm) return false;
    if (tgtNorm.startsWith(`${srcNorm}\\`) || tgtNorm.startsWith(`${srcNorm}/`)) {
      return false;
    }
    if (getParentDirectory(sourcePath).toLowerCase() === tgtNorm) return false;
    return true;
  }, []);

  function toggleDir(path: string) {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }

  function resolveTargetDir(): string | null {
    if (createTargetDir) return createTargetDir;
    if (!workspacePath) return null;
    if (!selectedPath) return workspacePath;
    return selectedIsDir ? selectedPath : getParentDirectory(selectedPath);
  }

  async function submitCreate() {
    const trimmed = createValue.trim();
    const targetDir = resolveTargetDir();
    if (!trimmed || !targetDir || !creatingMode) {
      setCreatingMode(null);
      setCreateTargetDir(null);
      setCreateValue("");
      return;
    }

    if (creatingMode === "file") {
      await onCreateFile(targetDir, trimmed);
    } else {
      await onCreateFolder(targetDir, trimmed);
      setExpandedDirs((prev) => new Set(prev).add(targetDir));
    }

    setCreatingMode(null);
    setCreateTargetDir(null);
    setCreateValue("");
  }

  async function submitRename() {
    const trimmed = renameValue.trim();
    const target = renamingPath;
    setRenamingPath(null);
    setRenameValue("");
    if (!target || !trimmed || trimmed === getBaseName(target)) return;
    await onRenamePath(target, trimmed);
  }

  async function handleRefreshClick() {
    setIsRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setIsRefreshing(false);
    }
  }

  async function handleConfirmDelete() {
    if (!selectedPath) return;
    await onDeletePath(selectedPath, selectedIsDir);
    setConfirmDelete(false);
  }

  function handleNodePointerDown(e: React.PointerEvent, node: FileNode) {
    if (e.button !== 0 || renamingPath === node.path) return;

    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    let currentTargetDir: string | null = null;

    function resolveHoveredDir(clientX: number, clientY: number): string | null {
      const el = document.elementFromPoint(clientX, clientY);
      if (!el) return null;
      const row = el.closest("[data-target-dir]") as HTMLElement | null;
      if (row) {
        const dir = row.dataset.targetDir ?? null;
        if (dir && isValidDropTarget(node.path, dir)) {
          return dir;
        }
        return null;
      }
      const rootBody = el.closest("[data-explorer-root]") as HTMLElement | null;
      if (rootBody && workspacePath && isValidDropTarget(node.path, workspacePath)) {
        return workspacePath;
      }
      return null;
    }

    function onPointerMove(ev: PointerEvent) {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      if (!dragging && Math.hypot(dx, dy) > 5) {
        dragging = true;
        suppressClickRef.current = true;
      }

      if (!dragging) return;

      const hovered = resolveHoveredDir(ev.clientX, ev.clientY);
      currentTargetDir = hovered;
      setDropTargetDir(hovered);
      setDragState({
        sourcePath: node.path,
        label: node.name,
        x: ev.clientX,
        y: ev.clientY,
      });
    }

    function onPointerUp() {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);

      if (dragging) {
        setDragState(null);
        setDropTargetDir(null);
        if (currentTargetDir && isValidDropTarget(node.path, currentTargetDir)) {
          const dest = currentTargetDir;
          setExpandedDirs((prev) => new Set(prev).add(dest));
          void onMovePath(node.path, dest);
        }
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 50);
      }
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }

  function renderNode(node: FileNode, depth: number) {
    const isExpanded = expandedDirs.has(node.path);
    const isActive = activeFilePath === node.path;
    const isSelected = selectedPath === node.path;
    const isObfuscated = !node.isDir && obfuscatedFiles.has(node.path.toLowerCase());
    const targetDir = node.isDir ? node.path : getParentDirectory(node.path);
    const isDropTarget =
      node.isDir &&
      dropTargetDir === node.path &&
      dragState !== null &&
      isValidDropTarget(dragState.sourcePath, node.path);
    const paddingLeft = 12 + depth * 16;

    if (renamingPath === node.path) {
      return (
        <div
          key={node.path}
          className="tree-rename-row"
          style={{ paddingLeft: `${paddingLeft}px` }}
        >
          <input
            ref={renameInputRef}
            type="text"
            className="explorer-input"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={() => void submitRename()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitRename();
              } else if (e.key === "Escape") {
                setRenamingPath(null);
                setRenameValue("");
              }
            }}
          />
        </div>
      );
    }

    return (
      <div key={node.path}>
        <div
          role="treeitem"
          tabIndex={0}
          aria-selected={isActive || isSelected}
          data-node-path={node.path}
          data-target-dir={targetDir}
          className={`tree-row ${isActive ? "tree-row--active" : ""} ${
            isSelected && !isActive ? "tree-row--selected" : ""
          } ${isDropTarget ? "tree-row--drop-target" : ""} ${
            dragState?.sourcePath === node.path ? "tree-row--dragging" : ""
          }`}
          style={{ paddingLeft: `${paddingLeft}px` }}
          onPointerDown={(e) => handleNodePointerDown(e, node)}
          onClick={() => {
            if (suppressClickRef.current) return;
            if (node.isDir) {
              toggleDir(node.path);
            }
            onSelectNode(node);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onSelectNode(node);
            onNodeContextMenu(e, node);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              if (node.isDir) toggleDir(node.path);
              onSelectNode(node);
            } else if (e.key === "F2") {
              e.preventDefault();
              setRenamingPath(node.path);
              setRenameValue(node.name);
            }
          }}
          title={node.path}
        >
          <span className="tree-chevron">
            {node.isDir ? (
              isExpanded ? (
                <ChevronDown size={14} strokeWidth={1.5} />
              ) : (
                <ChevronRight size={14} strokeWidth={1.5} />
              )
            ) : null}
          </span>

          <span className="tree-icon">
            {node.isDir ? (
              isExpanded ? (
                <FolderOpen size={15} strokeWidth={1.5} />
              ) : (
                <Folder size={15} strokeWidth={1.5} />
              )
            ) : isCodeFile(node.name) ? (
              <FileCode2 size={15} strokeWidth={1.5} />
            ) : (
              <FileText size={15} strokeWidth={1.5} />
            )}
          </span>

          <span className="tree-label">{node.name}</span>

          {isObfuscated && (
            <span
              className="tree-obfuscated-badge"
              title="Obfuscated on disk in this session"
              aria-label="Obfuscated"
            >
              <Skull size={13} strokeWidth={1.75} />
            </span>
          )}
        </div>

        {node.isDir && isExpanded && node.children && node.children.length > 0 && (
          <div className="tree-children">
            {node.children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  }

  const workspaceName = workspacePath ? getBaseName(workspacePath) : null;
  const targetDirLabel = resolveTargetDir() ? getBaseName(resolveTargetDir()!) : "";

  return (
    <aside className="explorer-pane" aria-label="File explorer">
      <div className="pane-header">
        <span className="pane-title" title={workspacePath ?? undefined}>
          {workspaceName ?? "Explorer"}
        </span>

        {workspacePath && (
          <div className="pane-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setConfirmDelete(false);
                setCreateTargetDir(null);
                setCreatingMode("file");
                setCreateValue("");
              }}
              title="New file"
              aria-label="New file"
            >
              <FilePlus size={15} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setConfirmDelete(false);
                setCreateTargetDir(null);
                setCreatingMode("folder");
                setCreateValue("");
              }}
              title="New folder"
              aria-label="New folder"
            >
              <FolderPlus size={15} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={!selectedPath}
              onClick={() => {
                setCreatingMode(null);
                setConfirmDelete((prev) => !prev);
              }}
              title="Delete selected"
              aria-label="Delete selected"
            >
              <Trash2 size={15} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={handleRefreshClick}
              title="Refresh tree"
              aria-label="Refresh tree"
            >
              <RefreshCw
                size={15}
                strokeWidth={1.5}
                className={isRefreshing ? "spin-once" : undefined}
              />
            </button>
          </div>
        )}
      </div>

      {creatingMode && workspacePath && (
        <div className="explorer-inline-form">
          <div className="explorer-inline-meta">
            <span>
              {creatingMode === "file" ? "New file in" : "New folder in"} {targetDirLabel}
            </span>
          </div>
          <div className="explorer-inline-input-row">
            <input
              ref={inputRef}
              type="text"
              className="explorer-input"
              placeholder={creatingMode === "file" ? "solution.js" : "utils"}
              value={createValue}
              onChange={(e) => setCreateValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submitCreate();
                } else if (e.key === "Escape") {
                  setCreatingMode(null);
                  setCreateTargetDir(null);
                  setCreateValue("");
                }
              }}
            />
            <button
              type="button"
              className="icon-btn icon-btn--confirm"
              onClick={() => void submitCreate()}
              aria-label="Confirm create"
            >
              <Check size={14} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setCreatingMode(null);
                setCreateTargetDir(null);
                setCreateValue("");
              }}
              aria-label="Cancel create"
            >
              <X size={14} strokeWidth={1.75} />
            </button>
          </div>
        </div>
      )}

      {confirmDelete && selectedPath && (
        <div className="explorer-delete-confirm">
          <span className="explorer-delete-text">
            Delete {getBaseName(selectedPath)}?
          </span>
          <div className="explorer-delete-actions">
            <button
              type="button"
              className="btn-danger-sm"
              onClick={() => void handleConfirmDelete()}
            >
              Delete
            </button>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => setConfirmDelete(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div
        data-explorer-root="true"
        className={`explorer-body ${
          workspacePath &&
          dropTargetDir === workspacePath &&
          dragState !== null &&
          isValidDropTarget(dragState.sourcePath, workspacePath)
            ? "explorer-body--drop-target"
            : ""
        }`}
        onContextMenu={(e) => {
          if (!workspacePath) return;
          e.preventDefault();
          onRootContextMenu(e);
        }}
      >
        {!workspacePath ? (
          <div className="explorer-empty">
            <p className="explorer-empty-title">No folder open</p>
            <p className="explorer-empty-desc">
              Open a workspace directory to edit and execute files.
            </p>
            <button type="button" className="btn-secondary" onClick={onOpenFolder}>
              <FolderInput size={15} strokeWidth={1.5} />
              <span>Open folder</span>
            </button>
          </div>
        ) : tree.length === 0 ? (
          <div className="explorer-empty">
            <p className="explorer-empty-title">Empty directory</p>
            <p className="explorer-empty-desc">
              Create a .js, .ts, or .py file from the toolbar above.
            </p>
          </div>
        ) : (
          <div className="tree-list" role="tree">
            {tree.map((node) => renderNode(node, 0))}
          </div>
        )}
      </div>

      {dragState && (
        <div
          className="drag-ghost-pill"
          style={{
            left: `${dragState.x + 12}px`,
            top: `${dragState.y + 10}px`,
          }}
        >
          {dragState.label}
        </div>
      )}
    </aside>
  );
}
