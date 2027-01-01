import { createElement as h, useEffect, useState, type ReactElement } from "react";
import { Box, Text, useInput } from "ink";
import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import type { CliMode } from "../../agent/modes.js";
import { EFFORT_SYMBOLS } from "../../config/constants.js";
import {
  ChatSlashMenu,
  getSlashMenuWindowStart,
  MAX_VISIBLE_SLASH_COMMANDS,
  type SlashCommandItem,
} from "./chat-slash-menu.js";

const SPINNER_FRAMES = ["✻", "✶", "✳", "✢", "·", "✢", "✳", "✶"];
const MODE_META: Record<CliMode, { label: string; color: string }> = {
  agent: { label: "agent mode", color: "#4ADE80" },
  ask: { label: "ask mode", color: "#89B4FA" },
  plan: { label: "plan mode", color: "#EAB308" },
};

export type ChatPromptProps = {
  cols: number;
  draft: string;
  mode: CliMode;
  effort: EffortLevel;
  isRunning: boolean;
  isInterrupting?: boolean;
  turnStartedAt: number | null;
  lastTurnSummary: string | null;
  disabled?: boolean;
  placeholder?: string;
  onChange: (next: string) => void;
  onSubmit: (value: string) => void;
  onCycleMode: () => void;
  slashCommands?: readonly SlashCommandItem[];
  slashMenuOpen?: boolean;
  slashSelectedIndex?: number;
  slashWindowStart?: number;
  onSlashMove?: (delta: -1 | 1) => void;
  onSlashComplete?: () => void;
  onSlashAccept?: () => void;
  onSlashDismiss?: () => void;
};

export function ChatPrompt({
  cols,
  draft,
  mode,
  effort,
  isRunning,
  isInterrupting = false,
  turnStartedAt,
  lastTurnSummary,
  disabled = false,
  placeholder = 'Try "fix lint errors"',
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

  useInput(
    (input, key) => {
      if (disabled) return;

      if (key.shift && key.tab) {
        onCycleMode();
        return;
      }

      if (key.ctrl || key.meta || key.pageUp || key.pageDown || key.home || key.end) {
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
          onSlashAccept?.();
          return;
        }
      }

      if (key.return) {
        const value = draft.trim();
        if (!value) return;
        onChange("");
        onSubmit(value);
        return;
      }

      if (key.backspace || key.delete) {
        onChange(draft.slice(0, -1));
        return;
      }

      if (
        !key.upArrow &&
        !key.downArrow &&
        !key.leftArrow &&
        !key.rightArrow &&
        !key.escape &&
        !key.tab &&
        input.length > 0
      ) {
        onChange(draft + input.replace(/\r?\n/g, " "));
      }
    },
    { isActive: !disabled }
  );

  const statusRow = isRunning
    ? h(
        Box,
        { paddingX: 1, flexShrink: 0 },
        h(
          Text,
          { dimColor: true, wrap: "truncate-end" },
          isInterrupting
            ? `${SPINNER_FRAMES[frame] ?? "✻"} Interrupting… ${elapsedSec}s`
            : `${SPINNER_FRAMES[frame] ?? "✻"} Working... ${elapsedSec}s · Esc or Ctrl+C to interrupt`
        )
      )
    : lastTurnSummary
      ? h(
          Box,
          { paddingX: 1, flexShrink: 0 },
          h(Text, { dimColor: true, wrap: "truncate-end" }, `✻ ${lastTurnSummary}`)
        )
      : h(
          Box,
          { width: cols, justifyContent: "flex-end", paddingRight: 2, flexShrink: 0 },
          h(Text, { dimColor: true }, `${EFFORT_SYMBOLS[effort]} ${effort} · /effort`)
        );

  const modeMeta = MODE_META[mode];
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
          borderStyle: "round",
          borderColor: "gray",
          paddingX: 1,
        },
        h(
          Text,
          { wrap: "truncate-end" },
          h(Text, { bold: true, color: "white" }, "❯ "),
          draft.length > 0
            ? h(
                Text,
                null,
                h(Text, { color: "white" }, draft),
                h(Text, { color: "white" }, "│")
              )
            : h(
                Text,
                null,
                h(Text, { color: "white" }, "│"),
                h(Text, { dimColor: true }, placeholder)
              )
        )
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
              { dimColor: true },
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
              h(Text, { dimColor: true }, "    • /help for commands    • /exit to quit"),
              cols >= 76
                ? h(Text, { dimColor: true }, "    • shift+tab to cycle")
                : null
            )
      )
    )
  );
}
