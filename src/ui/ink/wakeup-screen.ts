import { createElement as h, useCallback, useState, type ReactElement } from "react";
import { Box, render, Text, useApp, useWindowSize } from "ink";
import type { CliMode } from "../../agent/modes.js";
import type { EnvCheck } from "../../config/env.js";
import { SCENE_HEIGHT, SCENE_WIDTH, XL_SCENE_WIDTH } from "../banner.js";
import { Banner } from "./banner.js";
import { CARDS_ROW_WIDTH, ModePicker } from "./mode-picker.js";
import { theme } from "../theme.js";

export type WakeUpScreenProps = {
  checks: EnvCheck[];
  username?: string | null;
  columns?: number;
  rows?: number;
  interactive?: boolean;
  onSelect: (mode: CliMode) => void;
  onCancel: () => void;
};

export function WakeUpScreen({
  checks,
  username,
  columns,
  rows,
  interactive = true,
  onSelect,
  onCancel,
}: WakeUpScreenProps): ReactElement {
  const windowSize = useWindowSize();
  const cols = columns ?? windowSize.columns ?? 80;
  const termRows = rows ?? windowSize.rows ?? 24;
  const [chosen, setChosen] = useState<CliMode | null>(null);
  const { exit } = useApp();

  // Keep the full screen within the visible viewport to prevent scroll overflow:
  // Full spacious layout: banner (19) + preflight (3) + divider (1) + choose header (2)
  //   + 3 cards (6) + start selector (4) + desc/hint (2) + 6 gaps = ~43 rows
  // Tight layout (no inter-section gaps): ~37 rows
  // Banner + preflight + selector (no cards): ~29 rows
  const preflightRows = checks.length + 1;
  const fullWithGaps = SCENE_HEIGHT + preflightRows + 21;
  const fullCompactGaps = SCENE_HEIGHT + preflightRows + 15;
  const noCardsRows = SCENE_HEIGHT + preflightRows + 7;

  const showFullBanner = cols >= SCENE_WIDTH && termRows >= noCardsRows;
  const forceCompactBanner = !showFullBanner;
  const showPanels = cols >= 80 && termRows >= fullCompactGaps;
  const compactGaps = showPanels ? termRows < fullWithGaps : termRows < noCardsRows + 3;
  const sectionGap = compactGaps ? 0 : 1;

  const dividerWidth =
    cols >= XL_SCENE_WIDTH
      ? CARDS_ROW_WIDTH
      : cols >= 96
        ? 96
        : Math.max(20, Math.min(cols, 80));

  const labelColWidth = Math.max(
    18,
    ...checks.map((c) => c.label.length + 2)
  );

  const handleSelect = useCallback(
    (mode: CliMode) => {
      setChosen(mode);
      onSelect(mode);
      exit();
    },
    [exit, onSelect]
  );

  const handleCancel = useCallback(() => {
    onCancel();
    exit();
  }, [exit, onCancel]);

  return h(
    Box,
    {
      flexDirection: "column",
      gap: sectionGap,
      width: cols,
      height: termRows,
      backgroundColor: theme.bg,
    },
    h(Banner, {
      columns: cols,
      rows: termRows,
      forceCompact: forceCompactBanner,
      username,
    }),
    h(
      Box,
      { flexDirection: "column" },
      h(
        Text,
        null,
        h(Text, { color: theme.accent }, "✳ "),
        h(Text, { bold: true, color: theme.text }, "Preflight")
      ),
      ...checks.map((check) =>
        h(
          Text,
          { key: check.label, wrap: "truncate-end" },
          h(Text, { color: check.ok ? theme.success : theme.error }, `  ${check.ok ? "✔" : "✗"}  `),
          h(
            Text,
            { color: check.ok ? theme.text : theme.error },
            check.detail ? check.label.padEnd(labelColWidth) : check.label
          ),
          check.detail ? h(Text, { color: theme.muted }, check.detail) : null
        )
      )
    ),
    showFullBanner
      ? h(Text, { color: theme.border }, "─".repeat(dividerWidth))
      : null,
    chosen
      ? h(
          Text,
          null,
          h(Text, { color: theme.success }, "✔ "),
          h(Text, { bold: true, color: theme.text }, "Selected mode: "),
          h(
            Text,
            {
              color:
                chosen === "agent"
                  ? theme.success
                  : chosen === "ask"
                    ? theme.accent
                    : theme.warning,
              bold: true,
            },
            chosen
          )
        )
      : h(ModePicker, {
          columns: cols,
          rows: termRows,
          showPanels,
          compactGaps,
          interactive,
          onSelect: handleSelect,
          onCancel: handleCancel,
        })
  );
}

export async function runWakeUpInk(
  checks: EnvCheck[],
  username?: string | null
): Promise<CliMode | null> {
  let result: CliMode | null = null;

  const instance = render(
    h(WakeUpScreen, {
      checks,
      username,
      onSelect: (mode) => {
        result = mode;
      },
      onCancel: () => {
        result = null;
      },
    }),
    {
      exitOnCtrlC: false,
      // Render in the alternate screen buffer so rapid resize events (e.g. dragging
      // across monitors or zooming) redraw cleanly in place without leaving copies
      // stuck in scrollback.
      alternateScreen: true,
    }
  );

  await instance.waitUntilExit();
  // Ink calls stdin.unref() on exit; re-ref when handing off to subsequent prompts.
  if (result !== null && process.stdin.isTTY && typeof process.stdin.ref === "function") {
    process.stdin.ref();
  }
  return result;
}
