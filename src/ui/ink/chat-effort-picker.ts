import { createElement as h, useState, type ReactElement } from "react";
import { Box, Text, useInput } from "ink";
import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import {
  EFFORT_DESCRIPTIONS,
  EFFORT_LEVELS,
  EFFORT_SYMBOLS,
} from "../../config/constants.js";
import { theme } from "../theme.js";

function getEffortColor(level: EffortLevel): string {
  switch (level) {
    case "low":
      return theme.border;
    case "medium":
      return theme.accent;
    case "high":
      return theme.success;
    case "xhigh":
      return theme.warning;
    case "max":
      return theme.error;
  }
}

export type ChatEffortPickerProps = {
  levels?: readonly EffortLevel[];
  currentEffort: EffortLevel;
  modelLabel?: string;
  cols?: number;
  rows?: number;
  onSelect: (level: EffortLevel) => void;
  onCancel: () => void;
};

export function ChatEffortPicker({
  levels = EFFORT_LEVELS,
  currentEffort,
  modelLabel,
  cols = 80,
  rows = 24,
  onSelect,
  onCancel,
}: ChatEffortPickerProps): ReactElement {
  const initialIndex = Math.max(0, levels.indexOf(currentEffort));
  const [selected, setSelected] = useState(initialIndex);

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input.toLowerCase() === "c")) {
      onCancel();
      return;
    }
    if (levels.length === 0) return;

    if (key.upArrow || input === "k") {
      setSelected((prev) => (prev - 1 + levels.length) % levels.length);
      return;
    }
    if (key.downArrow || input === "j") {
      setSelected((prev) => (prev + 1) % levels.length);
      return;
    }
    if (key.return) {
      const target = levels[selected];
      if (target) onSelect(target);
    }
  });

  const maxVisible = Math.max(4, Math.min(10, rows - 12));
  let startIndex = 0;
  if (levels.length > maxVisible) {
    startIndex = Math.max(
      0,
      Math.min(selected - Math.floor(maxVisible / 2), levels.length - maxVisible)
    );
  }
  const visible = levels.slice(startIndex, startIndex + maxVisible);
  const aboveCount = startIndex;
  const belowCount = Math.max(0, levels.length - (startIndex + visible.length));
  const innerWidth = Math.max(24, cols - 6);
  const narrow = cols < 72;

  return h(
    Box,
    {
      flexDirection: "column",
      flexShrink: 0,
      borderStyle: "round",
      borderColor: theme.accent,
      paddingX: 1,
      marginX: 1,
      marginBottom: 1,
    },
    h(
      Box,
      { flexDirection: "row", justifyContent: "space-between", width: innerWidth },
      h(
        Text,
        null,
        h(Text, { color: theme.accent, bold: true }, "◐ Switch effort"),
        h(
          Text,
          { color: theme.muted },
          modelLabel
            ? `  (${modelLabel} · ${levels.length} available)`
            : `  (${levels.length} available)`
        )
      )
    ),
    aboveCount > 0 ? h(Text, { color: theme.muted }, `  ↑ ${aboveCount} more`) : null,
    h(
      Box,
      { flexDirection: "column", marginTop: 1, width: innerWidth },
      ...visible.map((level, offset) => {
        const idx = startIndex + offset;
        const active = idx === selected;
        const isCurrent = level === currentEffort;
        const color = getEffortColor(level);
        const symbol = EFFORT_SYMBOLS[level];

        if (narrow) {
          return h(
            Box,
            { key: level, flexDirection: "column", width: innerWidth },
            h(
              Text,
              { wrap: "truncate-end" },
              h(Text, { color: active ? theme.accent : theme.muted }, active ? "❯ " : "  "),
              h(Text, { bold: active, color }, `${symbol}  ${level}`),
              isCurrent ? h(Text, { color: theme.accent }, " (current)") : null
            ),
            active
              ? h(
                  Text,
                  { color: theme.muted, wrap: "truncate-end" },
                  `  ${EFFORT_DESCRIPTIONS[level]}`
                )
              : null
          );
        }

        return h(
          Box,
          {
            key: level,
            flexDirection: "row",
            justifyContent: "space-between",
            gap: 2,
            width: innerWidth,
          },
          h(
            Box,
            { flexShrink: 0 },
            h(
              Text,
              { wrap: "truncate-end" },
              h(Text, { color: active ? theme.accent : theme.muted }, active ? "❯ " : "  "),
              h(Text, { bold: active, color }, `${symbol}  ${level}`),
              isCurrent ? h(Text, { color: theme.accent }, " (current)") : null
            )
          ),
          h(
            Box,
            { flexShrink: 1 },
            h(
              Text,
              { color: theme.muted, wrap: "truncate-end" },
              EFFORT_DESCRIPTIONS[level]
            )
          )
        );
      })
    ),
    belowCount > 0 ? h(Text, { color: theme.muted }, `  ↓ ${belowCount} more`) : null,
    h(
      Box,
      { marginTop: 1 },
      h(Text, { color: theme.muted }, "↑↓ navigate · ⏎ switch · Esc cancel")
    )
  );
}
