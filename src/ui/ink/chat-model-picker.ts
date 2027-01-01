import { createElement as h, useState, type ReactElement } from "react";
import { Box, Text, useInput } from "ink";
import { isSameModel, type ModelOption } from "../../agent/models.js";
import { theme } from "../theme.js";

export type ChatModelPickerProps = {
  models: ModelOption[];
  currentModel: string;
  cols?: number;
  rows?: number;
  onSelect: (model: ModelOption) => void;
  onCancel: () => void;
};

export function ChatModelPicker({
  models,
  currentModel,
  cols = 80,
  rows = 24,
  onSelect,
  onCancel,
}: ChatModelPickerProps): ReactElement {
  const initialIndex = Math.max(
    0,
    models.findIndex(
      (model) =>
        isSameModel(model.id, currentModel) ||
        (model.resolvedModel !== undefined &&
          isSameModel(model.resolvedModel, currentModel))
    )
  );
  const [selected, setSelected] = useState(initialIndex);

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input.toLowerCase() === "c")) {
      onCancel();
      return;
    }
    if (models.length === 0) return;

    if (key.upArrow || input === "k") {
      setSelected((prev) => (prev - 1 + models.length) % models.length);
      return;
    }
    if (key.downArrow || input === "j") {
      setSelected((prev) => (prev + 1) % models.length);
      return;
    }
    if (key.return) {
      const target = models[selected];
      if (target) onSelect(target);
    }
  });

  const maxVisible = Math.max(4, Math.min(10, rows - 12));
  let startIndex = 0;
  if (models.length > maxVisible) {
    startIndex = Math.max(
      0,
      Math.min(selected - Math.floor(maxVisible / 2), models.length - maxVisible)
    );
  }
  const visible = models.slice(startIndex, startIndex + maxVisible);
  const aboveCount = startIndex;
  const belowCount = Math.max(0, models.length - (startIndex + visible.length));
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
        h(Text, { color: theme.accent, bold: true }, "✳ Switch model"),
        h(Text, { color: theme.muted }, `  (${models.length} available)`)
      )
    ),
    aboveCount > 0 ? h(Text, { color: theme.muted }, `  ↑ ${aboveCount} more`) : null,
    h(
      Box,
      { flexDirection: "column", marginTop: 1, width: innerWidth },
      ...visible.map((model, offset) => {
        const idx = startIndex + offset;
        const active = idx === selected;
        const isCurrent =
          isSameModel(model.id, currentModel) ||
          (model.resolvedModel !== undefined &&
            isSameModel(model.resolvedModel, currentModel));

        if (narrow) {
          return h(
            Box,
            { key: model.id, flexDirection: "column", width: innerWidth },
            h(
              Text,
              { wrap: "truncate-end" },
              h(Text, { color: active ? theme.accent : theme.muted }, active ? "❯ " : "  "),
              h(
                Text,
                { bold: active, color: active ? theme.text : theme.muted },
                model.displayName
              ),
              isCurrent ? h(Text, { color: theme.accent }, " (current)") : null
            ),
            active
              ? h(
                  Text,
                  { color: theme.muted, wrap: "truncate-end" },
                  `  ${model.id} · ${model.description}`
                )
              : null
          );
        }

        return h(
          Box,
          {
            key: model.id,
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
                { bold: active, color: active ? theme.text : theme.muted },
                model.displayName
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
              model.description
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
