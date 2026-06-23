// Monaco editor wrapper with a language picker.
import Editor, { type OnMount } from "@monaco-editor/react";

import { EXAM_MODE_ENFORCED } from "../../lib/constants";
import { SUPPORTED_LANGUAGES, type Language } from "../../lib/types";
import { useThemeStore } from "../../store/themeStore";
import Dropdown from "./Dropdown";

const LANG_LABEL: Record<Language, string> = {
  python: "Python",
  javascript: "JavaScript",
  java: "Java",
  cpp: "C++",
  go: "Go",
};
const LANG_OPTIONS = SUPPORTED_LANGUAGES.map((l) => ({ value: l, label: LANG_LABEL[l] }));

interface CodeEditorProps {
  language: Language;
  code: string;
  onLanguageChange: (lang: Language) => void;
  onCodeChange: (code: string) => void;
  height?: string;
  /** Fill the parent flex container's height instead of using a fixed `height`. */
  fill?: boolean;
  readOnly?: boolean;
  lockPaste?: boolean; // exam mode — block paste / right-click / drop
}

const MONACO_LANG: Record<Language, string> = {
  python: "python",
  javascript: "javascript",
  java: "java",
  cpp: "cpp",
  go: "go",
};

export default function CodeEditor({
  language,
  code,
  onLanguageChange,
  onCodeChange,
  height = "420px",
  fill = false,
  readOnly = false,
  lockPaste = false,
}: CodeEditorProps) {
  const isDark = useThemeStore((s) => s.theme === "dark");
  const locked = lockPaste && EXAM_MODE_ENFORCED; // enforce only in production
  const onMount: OnMount = (editor, monaco) => {
    if (!locked) return;
    const node = editor.getDomNode();
    if (node) {
      const block = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
      };
      node.addEventListener("paste", block, true);
      node.addEventListener("contextmenu", block, true);
      node.addEventListener("drop", block, true);
    }
    // neutralise the paste keybinding (Ctrl/Cmd+V)
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyV, () => {});
  };

  return (
    <div
      className="flex flex-col overflow-hidden rounded-xl border border-black/10 dark:border-white/10"
      style={fill ? { height: "100%" } : { height }}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-black/10 bg-black/[0.03] px-3 py-2 dark:border-white/10 dark:bg-white/[0.04]">
        <div className="w-40">
          <Dropdown
            value={language}
            onChange={(v) => v && onLanguageChange(v as Language)}
            options={LANG_OPTIONS}
          />
        </div>
      </div>
      {/* editor fills the remaining height (below the toolbar) */}
      <div className="min-h-0 flex-1">
        <Editor
          height="100%"
          language={MONACO_LANG[language]}
          theme={isDark ? "vs-dark" : "light"}
          value={code}
          onChange={(v) => onCodeChange(v ?? "")}
          onMount={onMount}
          options={{
            readOnly,
            minimap: { enabled: false },
            fontSize: 14,
            scrollBeyondLastLine: false,
            automaticLayout: true,
            contextmenu: !locked,
          }}
        />
      </div>
    </div>
  );
}
