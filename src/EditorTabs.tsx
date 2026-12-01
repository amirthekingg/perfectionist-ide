import { X, Skull, FileCode2, FileText } from "lucide-react";
import type { OpenTab } from "./types";

interface EditorTabsProps {
  tabs: OpenTab[];
  activeTabPath: string | null;
  obfuscatedFiles: Set<string>;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
}

function isCodeLanguage(language: string): boolean {
  return (
    language === "javascript" ||
    language === "typescript" ||
    language === "python" ||
    language === "json"
  );
}

export default function EditorTabs({
  tabs,
  activeTabPath,
  obfuscatedFiles,
  onSelectTab,
  onCloseTab,
}: EditorTabsProps) {
  const activeTab = tabs.find((t) => t.path === activeTabPath) ?? null;

  return (
    <div className="tabs-bar" role="tablist" aria-label="Open files">
      <div className="tabs-scroll">
        {tabs.map((tab) => {
          const isActive = tab.path === activeTabPath;
          const isObfuscated = obfuscatedFiles.has(tab.path.toLowerCase());

          return (
            <div
              key={tab.path}
              role="tab"
              aria-selected={isActive}
              className={`editor-tab ${isActive ? "editor-tab--active" : ""}`}
              onClick={() => onSelectTab(tab.path)}
              title={tab.path}
            >
              <span className="tab-icon">
                {isCodeLanguage(tab.language) ? (
                  <FileCode2 size={14} strokeWidth={1.5} />
                ) : (
                  <FileText size={14} strokeWidth={1.5} />
                )}
              </span>

              <span className="tab-name">{tab.name}</span>

              {isObfuscated && (
                <span
                  className="tab-obfuscated-icon"
                  title="Obfuscated on disk"
                  aria-label="Obfuscated"
                >
                  <Skull size={12} strokeWidth={1.75} />
                </span>
              )}

              {tab.isDirty && (
                <span className="tab-dirty-dot" title="Unsaved changes" />
              )}

              <button
                type="button"
                className="tab-close-btn"
                aria-label={`Close ${tab.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.path);
                }}
              >
                <X size={13} strokeWidth={1.5} />
              </button>
            </div>
          );
        })}
      </div>

      {activeTab && (
        <div className="tabs-meta">
          <span className="tabs-lang">{activeTab.language}</span>
        </div>
      )}
    </div>
  );
}
