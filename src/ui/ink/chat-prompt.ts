import type { EventEmitter } from "node:events";
import {
  createElement as h,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { Box, Text, useInput, usePaste, useStdin } from "ink";
import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import type { CliMode } from "../../agent/modes.js";
import {
  appendPromptHistory,
  normalizePromptHistory,
} from "../../agent/prompt-history.js";
import { EFFORT_SYMBOLS } from "../../config/constants.js";
import { theme } from "../theme.js";
import {
  ChatSlashMenu,
  getSlashMenuWindowStart,
  MAX_VISIBLE_SLASH_COMMANDS,
  type SlashCommandItem,
} from "./chat-slash-menu.js";

const SPINNER_FRAMES = ["✻", "✶", "✳", "✢", "·", "✢", "✳", "✶"];
const MAX_VISIBLE_DRAFT_LINES = 8;
const MAX_VISIBLE_QUEUED_PROMPTS = 3;

function getModeMeta(mode: CliMode): { label: string; color: string } {
  switch (mode) {
    case "agent":
      return { label: "agent mode", color: theme.success };
    case "ask":
      return { label: "ask mode", color: theme.accent };
    case "plan":
      return { label: "plan mode", color: theme.warning };
  }
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function getCursorLineCol(
  text: string,
  cursor: number
): { line: number; col: number } {
  const safe = Math.max(0, Math.min(cursor, text.length));
  const parts = text.slice(0, safe).split("\n");
  const line = parts.length - 1;
  const col = parts[line]?.length ?? 0;
  return { line, col };
}

export function getOffsetFromLineCol(
  lines: readonly string[],
  targetLine: number,
  targetCol: number
): number {
  const clampedLine = Math.max(0, Math.min(targetLine, Math.max(0, lines.length - 1)));
  let offset = 0;
  for (let i = 0; i < clampedLine; i++) {
    offset += (lines[i]?.length ?? 0) + 1;
  }
  const lineLength = lines[clampedLine]?.length ?? 0;
  return offset + Math.max(0, Math.min(targetCol, lineLength));
}

export function hasTrailingContinuationBackslash(
  text: string,
  cursor: number
): boolean {
  let count = 0;
  for (let i = cursor - 1; i >= 0 && text[i] === "\\"; i--) {
    count++;
  }
  return count % 2 === 1;
}

export function getLineStart(text: string, cursor: number): number {
  const safe = Math.max(0, Math.min(cursor, text.length));
  if (safe === 0) return 0;
  return text.lastIndexOf("\n", safe - 1) + 1;
}

export function getLineEnd(text: string, cursor: number): number {
  const safe = Math.max(0, Math.min(cursor, text.length));
  const nextBreak = text.indexOf("\n", safe);
  return nextBreak === -1 ? text.length : nextBreak;
}

export function getPreviousWordStart(text: string, cursor: number): number {
  const safe = Math.max(0, Math.min(cursor, text.length));
  let i = safe;
  while (i > 0 && (text[i - 1] === " " || text[i - 1] === "\t")) {
    i--;
  }
  if (i === safe && i > 0 && text[i - 1] === "\n") {
    return i - 1;
  }
  while (i > 0 && !/\s/.test(text[i - 1]!)) {
    i--;
  }
  return i;
}

export function getNextWordEnd(text: string, cursor: number): number {
  const safe = Math.max(0, Math.min(cursor, text.length));
  let i = safe;
  while (i < text.length && (text[i] === " " || text[i] === "\t")) {
    i++;
  }
  if (i === safe && i < text.length && text[i] === "\n") {
    return i + 1;
  }
  while (i < text.length && !/\s/.test(text[i]!)) {
    i++;
  }
  return i;
}

function getVisibleLineWindow(params: {
  cursorLine: number;
  currentStart: number;
  totalLines: number;
  maxVisible: number;
}): number {
  const { cursorLine, currentStart, totalLines, maxVisible } = params;
  if (totalLines <= maxVisible) return 0;

  let nextStart = Math.max(0, Math.min(currentStart, totalLines - maxVisible));
  if (cursorLine < nextStart) {
    nextStart = cursorLine;
  } else if (cursorLine >= nextStart + maxVisible) {
    nextStart = cursorLine - maxVisible + 1;
  }
  return Math.max(0, Math.min(nextStart, totalLines - maxVisible));
}

export type ChatPromptProps = {
  cols: number;
  draft: string;
  mode: CliMode;
  effort: EffortLevel;
  isRunning: boolean;
  isInterrupting?: boolean;
  queuedPrompts?: readonly string[];
  turnStartedAt: number | null;
  lastTurnSummary: string | null;
  disabled?: boolean;
  placeholder?: string;
  initialHistory?: readonly string[];
  onChange: (next: string) => void;
  onSubmit: (value: string) => void;
  onCycleMode: () => void;
  slashCommands?: readonly SlashCommandItem[];
  slashMenuOpen?: boolean;
  slashSelectedIndex?: number;
  slashWindowStart?: number;
  onSlashMove?: (delta: -1 | 1) => void;
  onSlashComplete?: () => void;
  onSlashAccept?: () => string | void;
  onSlashDismiss?: () => void;
};

export function ChatPrompt({
  cols,
  draft,
  mode,
  effort,
  isRunning,
  isInterrupting = false,
  queuedPrompts = [],
  turnStartedAt,
  lastTurnSummary,
  disabled = false,
  placeholder = 'Try "fix lint errors"',
  initialHistory = [],
  onChange,
  onSubmit,
  onCycleMode,
  slashCommands = [],
  slashMenuOpen = false,
  slashSelectedIndex = 0,
  slashWindowStart = 0,
  onSlashMove,
  onSlashComplete,
  onSlashAccept,
  onSlashDismiss,
}: ChatPromptProps): ReactElement {
  const menuVisible = !disabled && slashMenuOpen && slashCommands.length > 0;
  const [frame, setFrame] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [history, setHistory] = useState<string[]>(() =>
    normalizePromptHistory(initialHistory)
  );
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [visibleLineStart, setVisibleLineStart] = useState(0);

  const savedDraftRef = useRef("");
  const lastEmittedDraftRef = useRef(draft);
  const draftRef = useRef(draft);
  const cursorRef = useRef(0);
  const externalDraftReset = draft !== lastEmittedDraftRef.current;

  if (externalDraftReset) {
    lastEmittedDraftRef.current = draft;
    draftRef.current = draft;
    cursorRef.current = draft.length;
  } else {
    draftRef.current = draft;
    cursorRef.current = Math.max(0, Math.min(cursor, draft.length));
  }

  const safeCursor = cursorRef.current;

  useEffect(() => {
    if (cursor !== safeCursor) {
      setCursor(safeCursor);
    }
    if (externalDraftReset && draft.length === 0) {
      setHistoryIndex(-1);
      savedDraftRef.current = "";
    }
  }, [cursor, safeCursor, externalDraftReset, draft.length]);

  const applyDraft = (next: string, nextCursor: number) => {
    const clampedCursor = Math.max(0, Math.min(nextCursor, next.length));
    lastEmittedDraftRef.current = next;
    draftRef.current = next;
    cursorRef.current = clampedCursor;
    setCursor(clampedCursor);
    onChange(next);
  };

  const moveCursor = (nextCursor: number) => {
    const clampedCursor = Math.max(0, Math.min(nextCursor, draftRef.current.length));
    cursorRef.current = clampedCursor;
    setCursor(clampedCursor);
  };

  const insertAtCursor = (raw: string) => {
    const text = normalizeLineEndings(raw);
    if (text.length === 0) return;
    const currentDraft = draftRef.current;
    const currentCursor = cursorRef.current;
    const next =
      currentDraft.slice(0, currentCursor) +
      text +
      currentDraft.slice(currentCursor);
    applyDraft(next, currentCursor + text.length);
  };

  const submitValue = (value: string) => {
    setHistory((prev) => appendPromptHistory(prev, value));
    setHistoryIndex(-1);
    savedDraftRef.current = "";
    setVisibleLineStart(0);
    applyDraft("", 0);
    onSubmit(value);
  };

  useEffect(() => {
    if (!isRunning || turnStartedAt === null) {
      setElapsedSec(0);
      return;
    }

    const timer = setInterval(() => {
      setFrame((prev) => (prev + 1) % SPINNER_FRAMES.length);
      setElapsedSec(Math.max(0, Math.floor((Date.now() - turnStartedAt) / 1000)));
    }, 120);

    return () => clearInterval(timer);
  }, [isRunning, turnStartedAt]);

  usePaste(
    (text) => {
      if (disabled || text.length === 0) return;
      insertAtCursor(text);
    },
    { isActive: !disabled }
  );

  const { internal_eventEmitter } = useStdin() as {
    internal_eventEmitter?: EventEmitter;
  };
  const lastRawInputRef = useRef<string | null>(null);

  useEffect(() => {
    if (disabled || !internal_eventEmitter) {
      lastRawInputRef.current = null;
      return;
    }
    const onRawInput = (data: unknown) => {
      lastRawInputRef.current = typeof data === "string" ? data : null;
    };
    internal_eventEmitter.on("input", onRawInput);
    return () => {
      internal_eventEmitter.removeListener("input", onRawInput);
    };
  }, [disabled, internal_eventEmitter]);

  useInput(
    (input, key) => {
      const rawInput = lastRawInputRef.current;
      lastRawInputRef.current = null;

      if (disabled || key.eventType === "release") return;

      if (key.shift && key.tab) {
        onCycleMode();
        return;
      }

      if (key.pageUp || key.pageDown) {
        return;
      }

      const currentDraft = draftRef.current;
      const currentCursor = cursorRef.current;
      const lowerInput = input.toLowerCase();

      const deletePreviousWord = () => {
        if (currentCursor === 0) return;
        const wordStart = getPreviousWordStart(currentDraft, currentCursor);
        const next =
          currentDraft.slice(0, wordStart) + currentDraft.slice(currentCursor);
        applyDraft(next, wordStart);
      };

      const deleteNextWord = () => {
        if (currentCursor >= currentDraft.length) return;
        const wordEnd = getNextWordEnd(currentDraft, currentCursor);
        const next =
          currentDraft.slice(0, currentCursor) + currentDraft.slice(wordEnd);
        applyDraft(next, currentCursor);
      };

      if (key.meta) {
        if (key.leftArrow || lowerInput === "b") {
          moveCursor(getPreviousWordStart(currentDraft, currentCursor));
          return;
        }
        if (key.rightArrow || lowerInput === "f") {
          moveCursor(getNextWordEnd(currentDraft, currentCursor));
          return;
        }
        if (key.backspace) {
          deletePreviousWord();
          return;
        }
        if (key.delete || lowerInput === "d") {
          deleteNextWord();
          return;
        }
        return;
      }

      if (key.ctrl) {
        if (key.leftArrow) {
          moveCursor(getPreviousWordStart(currentDraft, currentCursor));
          return;
        }
        if (key.rightArrow) {
          moveCursor(getNextWordEnd(currentDraft, currentCursor));
          return;
        }
        if (key.delete) {
          deleteNextWord();
          return;
        }
        if (key.backspace || lowerInput === "w") {
          deletePreviousWord();
          return;
        }
        if (lowerInput === "a") {
          moveCursor(getLineStart(currentDraft, currentCursor));
          return;
        }
        if (lowerInput === "e") {
          moveCursor(getLineEnd(currentDraft, currentCursor));
          return;
        }
        return;
      }

      if (menuVisible) {
        if (key.upArrow) {
          onSlashMove?.(-1);
          return;
        }
        if (key.downArrow) {
          onSlashMove?.(1);
          return;
        }
        if (key.tab) {
          onSlashComplete?.();
          return;
        }
        if (key.escape) {
          onSlashDismiss?.();
          return;
        }
        if (key.return) {
          const accepted = onSlashAccept?.();
          if (accepted) {
            submitValue(accepted);
          }
          return;
        }
      }

      if (key.return) {
        if (key.shift) {
          insertAtCursor("\n");
          return;
        }
        if (hasTrailingContinuationBackslash(currentDraft, currentCursor)) {
          const next =
            currentDraft.slice(0, currentCursor - 1) +
            "\n" +
            currentDraft.slice(currentCursor);
          applyDraft(next, currentCursor);
          return;
        }
        const value = currentDraft.trim();
        if (!value) return;
        submitValue(value);
        return;
      }

      if (key.leftArrow) {
        moveCursor(currentCursor - 1);
        return;
      }

      if (key.rightArrow) {
        moveCursor(currentCursor + 1);
        return;
      }

      if (key.home) {
        moveCursor(getLineStart(currentDraft, currentCursor));
        return;
      }

      if (key.end) {
        moveCursor(getLineEnd(currentDraft, currentCursor));
        return;
      }

      if (key.upArrow) {
        const lines = currentDraft.split("\n");
        const { line, col } = getCursorLineCol(currentDraft, currentCursor);
        if (line > 0) {
          moveCursor(getOffsetFromLineCol(lines, line - 1, col));
          return;
        }
        if (history.length === 0) return;
        const nextIdx =
          historyIndex === -1 ? history.length - 1 : historyIndex - 1;
        if (nextIdx < 0) return;
        if (historyIndex === -1) {
          savedDraftRef.current = currentDraft;
        }
        const recalled = history[nextIdx] ?? "";
        setHistoryIndex(nextIdx);
        applyDraft(recalled, recalled.length);
        onSlashDismiss?.();
        return;
      }

      if (key.downArrow) {
        const lines = currentDraft.split("\n");
        const { line, col } = getCursorLineCol(currentDraft, currentCursor);
        if (line < lines.length - 1) {
          moveCursor(getOffsetFromLineCol(lines, line + 1, col));
          return;
        }
        if (historyIndex === -1) return;
        if (historyIndex < history.length - 1) {
          const nextIdx = historyIndex + 1;
          const recalled = history[nextIdx] ?? "";
          setHistoryIndex(nextIdx);
          applyDraft(recalled, recalled.length);
          onSlashDismiss?.();
          return;
        }
        const restored = savedDraftRef.current;
        savedDraftRef.current = "";
        setHistoryIndex(-1);
        applyDraft(restored, restored.length);
        return;
      }

      if (key.backspace) {
        if (process.platform === "win32" && rawInput === "\b") {
          deletePreviousWord();
          return;
        }
        if (currentCursor === 0) return;
        const next =
          currentDraft.slice(0, currentCursor - 1) +
          currentDraft.slice(currentCursor);
        applyDraft(next, currentCursor - 1);
        return;
      }

      if (key.delete) {
        if (currentCursor >= currentDraft.length) return;
        const next =
          currentDraft.slice(0, currentCursor) +
          currentDraft.slice(currentCursor + 1);
        applyDraft(next, currentCursor);
        return;
      }

      if (!key.escape && !key.tab && input.length > 0) {
        insertAtCursor(input);
      }
    },
    { isActive: !disabled }
  );

  const lines = draft.split("\n");
  const { line: cursorLine, col: cursorCol } = getCursorLineCol(draft, safeCursor);
  const safeLineStart = getVisibleLineWindow({
    cursorLine,
    currentStart: visibleLineStart,
    totalLines: lines.length,
    maxVisible: MAX_VISIBLE_DRAFT_LINES,
  });

  useEffect(() => {
    if (visibleLineStart !== safeLineStart) {
      setVisibleLineStart(safeLineStart);
    }
  }, [visibleLineStart, safeLineStart]);

  const visibleLines = lines.slice(
    safeLineStart,
    safeLineStart + MAX_VISIBLE_DRAFT_LINES
  );
  const hiddenAbove = safeLineStart;
  const hiddenBelow = Math.max(
    0,
    lines.length - (safeLineStart + visibleLines.length)
  );

  const queuedCount = queuedPrompts.length;
  const queuedSuffix = queuedCount > 0 ? ` · ${queuedCount} queued` : "";
  const visibleQueued =
    queuedCount > MAX_VISIBLE_QUEUED_PROMPTS
      ? queuedPrompts.slice(0, MAX_VISIBLE_QUEUED_PROMPTS - 1)
      : queuedPrompts;
  const hiddenQueued = queuedCount - visibleQueued.length;
  const queuedSection =
    queuedCount > 0
      ? h(
          Box,
          { flexDirection: "column", paddingX: 1, flexShrink: 0, width: cols },
          ...visibleQueued.map((promptText, idx) => {
            const singleLine = promptText.replace(/\s+/g, " ").trim();
            const label =
              queuedCount === 1
                ? "↳ queued: "
                : `↳ queued (${idx + 1}/${queuedCount}): `;
            return h(
              Text,
              { key: `queued-${idx}`, color: theme.muted, wrap: "truncate-end" },
              `  ${label}${singleLine}`
            );
          }),
          hiddenQueued > 0
            ? h(
                Text,
                { color: theme.muted, wrap: "truncate-end" },
                `  ↳ +${hiddenQueued} more queued`
              )
            : null
        )
      : null;

  const statusRow = isRunning
    ? h(
        Box,
        { paddingX: 1, flexShrink: 0 },
        h(
          Text,
          { color: theme.muted, wrap: "truncate-end" },
          isInterrupting
            ? `${SPINNER_FRAMES[frame] ?? "✻"} Interrupting… ${elapsedSec}s`
            : `${SPINNER_FRAMES[frame] ?? "✻"} Working... ${elapsedSec}s${queuedSuffix} · Esc or Ctrl+C to interrupt`
        )
      )
    : lastTurnSummary
      ? h(
          Box,
          { paddingX: 1, flexShrink: 0 },
          h(Text, { color: theme.muted, wrap: "truncate-end" }, `✻ ${lastTurnSummary}`)
        )
      : h(
          Box,
          { width: cols, justifyContent: "flex-end", paddingRight: 2, flexShrink: 0 },
          h(Text, { color: theme.muted }, `${EFFORT_SYMBOLS[effort]} ${effort} · /effort`)
        );

  const modeMeta = getModeMeta(mode);
  const boxWidth = Math.max(10, cols - 2);
  const safeWindowStart = menuVisible
    ? getSlashMenuWindowStart({
        selected: slashSelectedIndex,
        currentWindowStart: slashWindowStart,
        total: slashCommands.length,
        maxVisible: MAX_VISIBLE_SLASH_COMMANDS,
      })
    : 0;
  const visibleEnd = Math.min(
    slashCommands.length,
    safeWindowStart + MAX_VISIBLE_SLASH_COMMANDS
  );
  const showRangeHint =
    menuVisible && slashCommands.length > MAX_VISIBLE_SLASH_COMMANDS;

  return h(
    Box,
    { flexDirection: "column", flexShrink: 0, width: cols },
    queuedSection,
    !menuVisible || isRunning || lastTurnSummary ? statusRow : null,
    menuVisible
      ? h(ChatSlashMenu, {
          commands: slashCommands,
          selectedIndex: slashSelectedIndex,
          windowStart: safeWindowStart,
          cols,
        })
      : null,
    h(
      Box,
      { paddingX: 1, flexShrink: 0 },
      h(
        Box,
        {
          width: boxWidth,
          flexShrink: 0,
          flexDirection: "column",
          borderStyle: "round",
          borderColor: theme.border,
          paddingX: 1,
        },
        hiddenAbove > 0
          ? h(
              Box,
              { flexDirection: "row" },
              h(Text, null, "  "),
              h(
                Text,
                { color: theme.muted },
                `↑ ${hiddenAbove} more line${hiddenAbove === 1 ? "" : "s"}`
              )
            )
          : null,
        draft.length === 0
          ? h(
              Box,
              { flexDirection: "row" },
              h(Text, { bold: true, color: theme.accent }, "❯ "),
              h(
                Box,
                { flexGrow: 1, flexShrink: 1 },
                h(
                  Text,
                  { wrap: "truncate-end" },
                  h(Text, { color: theme.accent }, "│"),
                  h(Text, { color: theme.muted }, placeholder)
                )
              )
            )
          : visibleLines.map((lineText, offset) => {
              const lineIdx = safeLineStart + offset;
              const prefix = lineIdx === 0 ? "❯ " : "  ";
              const isCursorLine = lineIdx === cursorLine;
              return h(
                Box,
                { key: `line-${lineIdx}`, flexDirection: "row" },
                h(
                  Text,
                  lineIdx === 0 ? { bold: true, color: theme.accent } : null,
                  prefix
                ),
                h(
                  Box,
                  { flexGrow: 1, flexShrink: 1 },
                  isCursorLine
                    ? h(
                        Text,
                        { wrap: "wrap" },
                        lineText.slice(0, cursorCol).length > 0
                          ? h(Text, { color: theme.text }, lineText.slice(0, cursorCol))
                          : null,
                        h(Text, { color: theme.accent }, "│"),
                        lineText.slice(cursorCol).length > 0
                          ? h(Text, { color: theme.text }, lineText.slice(cursorCol))
                          : null
                      )
                    : h(
                        Text,
                        { color: theme.text, wrap: "wrap" },
                        lineText.length > 0 ? lineText : " "
                      )
                )
              );
            }),
        hiddenBelow > 0
          ? h(
              Box,
              { flexDirection: "row" },
              h(Text, null, "  "),
              h(
                Text,
                { color: theme.muted },
                `↓ ${hiddenBelow} more line${hiddenBelow === 1 ? "" : "s"}`
              )
            )
          : null
      )
    ),
    h(
      Box,
      { paddingLeft: 3, paddingRight: 1, flexShrink: 0 },
      h(
        Text,
        { wrap: "truncate-end" },
        h(Text, { color: modeMeta.color }, `• ${modeMeta.label}`),
        menuVisible
          ? h(
              Text,
              { color: theme.muted },
              showRangeHint && cols >= 82
                ? `    • ↑↓ navigate · Tab complete · Enter run · Esc close    (${safeWindowStart + 1}–${visibleEnd} of ${slashCommands.length})`
                : cols >= 64
                  ? "    • ↑↓ navigate · Tab complete · Enter run · Esc close"
                  : showRangeHint
                    ? `    • ↑↓ (${safeWindowStart + 1}–${visibleEnd}/${slashCommands.length})`
                    : "    • ↑↓ · Tab · Enter"
            )
          : h(
              Text,
              null,
              h(Text, { color: theme.muted }, "    • /help for commands    • /exit to quit"),
              cols >= 76
                ? h(Text, { color: theme.muted }, "    • shift+tab to cycle")
                : null
            )
      )
    )
  );
}
