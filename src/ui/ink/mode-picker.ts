import { createElement as h, useState, type ReactElement } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import {
  CLI_MODES,
  MODE_CARD_LINES,
  MODE_DESCRIPTIONS,
  MODE_SHORT_LABELS,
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

const CARD_WIDTH = 34;
const CARD_GAP = 2;
export const CARDS_ROW_WIDTH = CARD_WIDTH * 3 + CARD_GAP * 2; // 106
const MODE_COL_WIDTH = Math.max(...CLI_MODES.map((m) => m.length));

export type ModePanelsProps = {
  cols: number;
  selectedMode?: CliMode;
};

export function ModePanels({
  cols,
  selectedMode = "agent",
}: ModePanelsProps): ReactElement {
  // Wide terminal: 3 side-by-side rounded cards matching the mockup (34 + 2 + 34 + 2 + 34 = 106)
  if (cols >= CARDS_ROW_WIDTH) {
    return h(
      Box,
      { flexDirection: "row", gap: CARD_GAP },
      ...CLI_MODES.map((mode) => {
        const color = getModeColor(mode);
        const isSelected = mode === selectedMode;
        const symbol = MODE_SYMBOLS[mode];
        const [line1, line2] = MODE_CARD_LINES[mode];
        return h(
          Box,
          {
            key: mode,
            flexDirection: "column",
            borderStyle: "round",
            borderColor: isSelected ? color : theme.border,
            paddingX: 1,
            width: CARD_WIDTH,
          },
          h(
            Text,
            { color, bold: true },
            `${symbol}  ${mode.toUpperCase()}`
          ),
          h(Text, null, " "),
          h(Text, { color: isSelected ? theme.text : theme.muted, wrap: "truncate-end" }, line1),
          h(Text, { color: isSelected ? theme.text : theme.muted, wrap: "truncate-end" }, line2)
        );
      })
    );
  }

  // Medium terminal (80..105 cols): 3 tighter side-by-side rounded cards
  if (cols >= 80) {
    const gap = 1;
    const width = Math.floor((cols - gap * 2) / 3);
    return h(
      Box,
      { flexDirection: "row", gap },
      ...CLI_MODES.map((mode) => {
        const color = getModeColor(mode);
        const isSelected = mode === selectedMode;
        const symbol = MODE_SYMBOLS[mode];
        const [line1, line2] = MODE_CARD_LINES[mode];
        return h(
          Box,
          {
            key: mode,
            flexDirection: "column",
            borderStyle: "round",
            borderColor: isSelected ? color : theme.border,
            paddingX: 1,
            width,
          },
          h(
            Text,
            { color, bold: true },
            `${symbol}  ${mode.toUpperCase()}`
          ),
          h(Text, null, " "),
          h(Text, { color: isSelected ? theme.text : theme.muted, wrap: "truncate-end" }, line1),
          h(Text, { color: isSelected ? theme.text : theme.muted, wrap: "truncate-end" }, line2)
        );
      })
    );
  }

  // Narrow terminal: compact stacked list (no boxes so edges never clip)
  return h(
    Box,
    { flexDirection: "column" },
    ...CLI_MODES.map((mode) => {
      const color = getModeColor(mode);
      const symbol = MODE_SYMBOLS[mode];
      return h(
        Box,
        { key: mode, flexDirection: "column" },
        h(Text, { color, bold: true }, `${symbol}  ${mode.toUpperCase()}`),
        h(
          Box,
          { paddingLeft: 3 },
          h(Text, { color: theme.muted, wrap: "truncate-end" }, MODE_DESCRIPTIONS[mode])
        )
      );
    })
  );
}

export type ModePickerProps = {
  initialMode?: CliMode;
  columns?: number;
  rows?: number;
  showPanels?: boolean;
  compactGaps?: boolean;
  interactive?: boolean;
  onSelect: (mode: CliMode) => void;
  onCancel?: () => void;
};

export function ModePicker({
  initialMode = "agent",
  columns,
  rows: _rows,
  showPanels = true,
  compactGaps = false,
  interactive = true,
  onSelect,
  onCancel,
}: ModePickerProps): ReactElement {
  const windowSize = useWindowSize();
  const cols = columns ?? windowSize.columns ?? 80;

  const initialIndex = Math.max(0, CLI_MODES.indexOf(initialMode));
  const [selectedIndex, setSelectedIndex] = useState(initialIndex);
  const activeMode = CLI_MODES[selectedIndex] ?? "agent";

  useInput(
    (input, key) => {
      if (key.ctrl && input === "c") {
        onCancel?.();
        return;
      }

      if (key.upArrow || input === "k") {
        setSelectedIndex((prev) => (prev - 1 + CLI_MODES.length) % CLI_MODES.length);
        return;
      }

      if (key.downArrow || input === "j") {
        setSelectedIndex((prev) => (prev + 1) % CLI_MODES.length);
        return;
      }

      if (key.return) {
        onSelect(CLI_MODES[selectedIndex] ?? "agent");
      }
    },
    { isActive: interactive }
  );

  const sectionGap = compactGaps ? 0 : 1;

  return h(
    Box,
    { flexDirection: "column", gap: sectionGap },
    showPanels
      ? h(
          Box,
          { flexDirection: "column", gap: sectionGap },
          h(
            Box,
            { flexDirection: "column" },
            h(
              Text,
              null,
              h(Text, { color: theme.accent }, "✳ "),
              h(Text, { bold: true, color: theme.text }, "Choose your mode")
            ),
            h(Text, { color: theme.muted }, "  Use ↑ ↓ to navigate · Enter to launch")
          ),
          h(ModePanels, { cols, selectedMode: activeMode })
        )
      : null,
    h(
      Box,
      { flexDirection: "column" },
      h(
        Text,
        null,
        h(Text, { color: theme.accent }, "✳ "),
        h(Text, { bold: true, color: theme.text }, "Start session in")
      ),
      ...CLI_MODES.map((mode, index) => {
        const isSelected = index === selectedIndex;
        const color = getModeColor(mode);
        const symbol = MODE_SYMBOLS[mode];
        return h(
          Text,
          { key: mode, wrap: "truncate-end" },
          h(Text, { color: isSelected ? theme.accent : theme.muted }, isSelected ? "❯ " : "  "),
          h(Text, { color, bold: isSelected }, `${symbol}  ${mode.padEnd(MODE_COL_WIDTH)}`),
          "  ",
          h(Text, { color: isSelected ? theme.text : theme.muted }, MODE_SHORT_LABELS[mode])
        );
      })
    ),
    h(
      Box,
      { flexDirection: "column" },
      h(
        Text,
        { color: theme.muted, wrap: "truncate-end" },
        `  ${MODE_DESCRIPTIONS[activeMode]}`
      ),
      h(
        Text,
        { color: theme.muted },
        "↑↓ navigate • ⏎ select"
      )
    )
  );
}
