import { createElement as h, useState, type ReactElement } from "react";
import { Box, Text, useInput } from "ink";
import {
  CLI_MODES,
  MODE_DESCRIPTIONS,
  MODE_SYMBOLS,
} from "../../config/constants.js";
import type { CliMode } from "../../agent/modes.js";
import { theme } from "../theme.js";

function getModeColor(mode: CliMode): string {
  switch (mode) {
    case "agent":
      return theme.success;
    case "ask":
      return theme.accent;
    case "plan":
      return theme.warning;
  }
}

export type ChatModePickerProps = {
  modes?: readonly CliMode[];
  currentMode: CliMode;
  cols?: number;
  rows?: number;
  onSelect: (mode: CliMode) => void;
  onCancel: () => void;
};

export function ChatModePicker({
  modes = CLI_MODES,
  currentMode,
  cols = 80,
  rows = 24,
  onSelect,
  onCancel,
}: ChatModePickerProps): ReactElement {
  const initialIndex = Math.max(0, modes.indexOf(currentMode));
  const [selected, setSelected] = useState(initialIndex);

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input.toLowerCase() === "c")) {
      onCancel();
      return;
    }
    if (modes.length === 0) return;

    if (key.upArrow || input === "k") {
      setSelected((prev) => (prev - 1 + modes.length) % modes.length);
      return;
    }
    if (key.downArrow || input === "j") {
      setSelected((prev) => (prev + 1) % modes.length);
      return;
    }
    if (key.return) {
      const target = modes[selected];
      if (target) onSelect(target);
    }
  });

  const maxVisible = Math.max(4, Math.min(10, rows - 12));
  let startIndex = 0;
  if (modes.length > maxVisible) {
    startIndex = Math.max(
      0,
      Math.min(selected - Math.floor(maxVisible / 2), modes.length - maxVisible)
    );
  }
  const visible = modes.slice(startIndex, startIndex + maxVisible);
  const aboveCount = startIndex;
  const belowCount = Math.max(0, modes.length - (startIndex + visible.length));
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
        h(Text, { color: theme.accent, bold: true }, "✳ Switch mode"),
        h(Text, { color: theme.muted }, `  (${modes.length} available)`)
      )
    ),
    aboveCount > 0 ? h(Text, { color: theme.muted }, `  ↑ ${aboveCount} more`) : null,
    h(
      Box,
      { flexDirection: "column", marginTop: 1, width: innerWidth },
      ...visible.map((mode, offset) => {
        const idx = startIndex + offset;
        const active = idx === selected;
        const isCurrent = mode === currentMode;
        const color = getModeColor(mode);
        const symbol = MODE_SYMBOLS[mode];

        if (narrow) {
          return h(
            Box,
            { key: mode, flexDirection: "column", width: innerWidth },
            h(
              Text,
              { wrap: "truncate-end" },
              h(Text, { color: active ? theme.accent : theme.muted }, active ? "❯ " : "  "),
              h(
                Text,
                { bold: active, color },
                `${symbol}  ${mode}`
              ),
              isCurrent ? h(Text, { color: theme.accent }, " (current)") : null
            ),
            active
              ? h(
                  Text,
                  { color: theme.muted, wrap: "truncate-end" },
                  `  ${MODE_DESCRIPTIONS[mode]}`
                )
              : null
          );
        }

        return h(
          Box,
          {
            key: mode,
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
              h(
                Text,
                { bold: active, color },
                `${symbol}  ${mode}`
              ),
              isCurrent ? h(Text, { color: theme.accent }, " (current)") : null
            )
          ),
          h(
            Box,
            { flexShrink: 1 },
            h(
              Text,
              { color: theme.muted, wrap: "truncate-end" },
              MODE_DESCRIPTIONS[mode]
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
