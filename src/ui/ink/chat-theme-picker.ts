import { createElement as h, useState, type ReactElement } from "react";
import { Box, Text, useInput } from "ink";
import {
  THEME_DESCRIPTIONS,
  THEME_LABELS,
  THEME_NAMES,
  THEMES,
  theme,
  type ThemeName,
} from "../theme.js";

export type ChatThemePickerProps = {
  themes?: readonly ThemeName[];
  currentTheme: ThemeName;
  cols?: number;
  rows?: number;
  onPreview?: (name: ThemeName) => void;
  onSelect: (name: ThemeName) => void;
  onCancel: () => void;
};

export function ChatThemePicker({
  themes = THEME_NAMES,
  currentTheme,
  cols = 80,
  rows = 24,
  onPreview,
  onSelect,
  onCancel,
}: ChatThemePickerProps): ReactElement {
  const initialIndex = Math.max(0, themes.indexOf(currentTheme));
  const [selected, setSelected] = useState(initialIndex);

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input.toLowerCase() === "c")) {
      onCancel();
      return;
    }
    if (themes.length === 0) return;

    if (key.upArrow || input === "k") {
      const nextIndex = (selected - 1 + themes.length) % themes.length;
      setSelected(nextIndex);
      const nextTheme = themes[nextIndex];
      if (nextTheme) onPreview?.(nextTheme);
      return;
    }
    if (key.downArrow || input === "j") {
      const nextIndex = (selected + 1) % themes.length;
      setSelected(nextIndex);
      const nextTheme = themes[nextIndex];
      if (nextTheme) onPreview?.(nextTheme);
      return;
    }
    if (key.return) {
      const target = themes[selected];
      if (target) onSelect(target);
    }
  });

  const maxVisible = Math.max(4, Math.min(10, rows - 12));
  let startIndex = 0;
  if (themes.length > maxVisible) {
    startIndex = Math.max(
      0,
      Math.min(selected - Math.floor(maxVisible / 2), themes.length - maxVisible)
    );
  }
  const visible = themes.slice(startIndex, startIndex + maxVisible);
  const aboveCount = startIndex;
  const belowCount = Math.max(0, themes.length - (startIndex + visible.length));
  const innerWidth = Math.max(24, cols - 6);
  const narrow = cols < 78;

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
        h(Text, { color: theme.accent, bold: true }, "✳ Switch theme"),
        h(Text, { color: theme.muted }, `  (${themes.length} available · live preview)`)
      )
    ),
    aboveCount > 0 ? h(Text, { color: theme.muted }, `  ↑ ${aboveCount} more`) : null,
    h(
      Box,
      { flexDirection: "column", marginTop: 1, width: innerWidth },
      ...visible.map((name, offset) => {
        const idx = startIndex + offset;
        const active = idx === selected;
        const isCurrent = name === currentTheme;
        const palette = THEMES[name];
        const label = THEME_LABELS[name];
        const swatch = h(
          Text,
          null,
          h(Text, { color: palette.accent }, "●"),
          h(Text, { color: palette.success }, "●"),
          h(Text, { color: palette.warning }, "●"),
          h(Text, { color: palette.error }, "●")
        );

        if (narrow) {
          return h(
            Box,
            { key: name, flexDirection: "column", width: innerWidth },
            h(
              Text,
              { wrap: "truncate-end" },
              h(Text, { color: active ? theme.accent : theme.muted }, active ? "❯ " : "  "),
              swatch,
              "  ",
              h(
                Text,
                { bold: active, color: active ? theme.text : theme.muted },
                label
              ),
              isCurrent ? h(Text, { color: theme.accent }, " (current)") : null
            ),
            active
              ? h(
                  Text,
                  { color: theme.muted, wrap: "truncate-end" },
                  `  ${THEME_DESCRIPTIONS[name]}`
                )
              : null
          );
        }

        return h(
          Box,
          {
            key: name,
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
              swatch,
              "  ",
              h(
                Text,
                { bold: active, color: active ? theme.text : theme.muted },
                label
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
              THEME_DESCRIPTIONS[name]
            )
          )
        );
      })
    ),
    belowCount > 0 ? h(Text, { color: theme.muted }, `  ↓ ${belowCount} more`) : null,
    h(
      Box,
      { marginTop: 1 },
      h(Text, { color: theme.muted }, "↑↓ preview · ⏎ apply · Esc cancel")
    )
  );
}
