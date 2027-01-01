import { createElement as h, useEffect, useState, type ReactElement } from "react";
import { Box, Text, useInput } from "ink";
import type { CliMode } from "../../agent/modes.js";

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
  effort: string;
  isRunning: boolean;
  isInterrupting?: boolean;
  turnStartedAt: number | null;
  lastTurnSummary: string | null;
  disabled?: boolean;
  placeholder?: string;
  onChange: (next: string) => void;
  onSubmit: (value: string) => void;
  onCycleMode: () => void;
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
}: ChatPromptProps): ReactElement {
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
          h(Text, { dimColor: true }, `◐ ${effort} · /effort`)
        );

  const modeMeta = MODE_META[mode];
  const boxWidth = Math.max(10, cols - 2);

  return h(
    Box,
    { flexDirection: "column", flexShrink: 0, width: cols },
    statusRow,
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
        h(Text, { dimColor: true }, "    • /help for commands    • /exit to quit"),
        cols >= 76
          ? h(Text, { dimColor: true }, "    • shift+tab to cycle")
          : null
      )
    )
  );
}
