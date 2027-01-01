import { createElement as h, useState, type ReactElement } from "react";
import { Box, Text, useInput } from "ink";
import type { CliMode } from "../../agent/modes.js";
import type { SavedSessionSummary } from "../../agent/session-store.js";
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

export function formatRelativeTime(timestampMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return "yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestampMs).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

export type ChatResumePickerProps = {
  sessions: SavedSessionSummary[];
  currentSessionId?: string;
  cols?: number;
  rows?: number;
  onSelect: (session: SavedSessionSummary) => void;
  onCancel: () => void;
};

export function ChatResumePicker({
  sessions,
  currentSessionId,
  cols = 80,
  rows = 24,
  onSelect,
  onCancel,
}: ChatResumePickerProps): ReactElement {
  const [selected, setSelected] = useState(0);

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input.toLowerCase() === "c")) {
      onCancel();
      return;
    }
    if (sessions.length === 0) return;

    if (key.upArrow || input === "k") {
      setSelected((prev) => (prev - 1 + sessions.length) % sessions.length);
      return;
    }
    if (key.downArrow || input === "j") {
      setSelected((prev) => (prev + 1) % sessions.length);
      return;
    }
    if (key.return) {
      const target = sessions[selected];
      if (target) onSelect(target);
    }
  });

  const maxVisible = Math.max(4, Math.min(10, rows - 12));
  let startIndex = 0;
  if (sessions.length > maxVisible) {
    startIndex = Math.max(
      0,
      Math.min(selected - Math.floor(maxVisible / 2), sessions.length - maxVisible)
    );
  }
  const visible = sessions.slice(startIndex, startIndex + maxVisible);
  const aboveCount = startIndex;
  const belowCount = Math.max(0, sessions.length - (startIndex + visible.length));
  const innerWidth = Math.max(24, cols - 6);
  const narrow = cols < 68;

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
        h(Text, { color: theme.accent, bold: true }, "✳ Resume session"),
        h(
          Text,
          { color: theme.muted },
          `  (${sessions.length} saved)`
        )
      )
    ),
    aboveCount > 0
      ? h(Text, { color: theme.muted }, `  ↑ ${aboveCount} more`)
      : null,
    h(
      Box,
      { flexDirection: "column", marginTop: 1, width: innerWidth },
      ...visible.map((session, offset) => {
        const idx = startIndex + offset;
        const active = idx === selected;
        const isCurrent = currentSessionId === session.id;
        const modeColor = getModeColor(session.mode);
        const shortId = (session.sdkSessionId ?? session.id).slice(0, 8);
        const msgLabel = `${session.messageCount} ${session.messageCount === 1 ? "msg" : "msgs"}`;
        const relTime = formatRelativeTime(session.updatedAt);

        if (narrow) {
          return h(
            Box,
            { key: session.id, flexDirection: "column", width: innerWidth },
            h(
              Text,
              { wrap: "truncate-end" },
              h(Text, { color: active ? theme.accent : theme.muted }, active ? "❯ " : "  "),
              h(Text, { bold: active, color: active ? theme.text : theme.muted }, session.title),
              isCurrent ? h(Text, { color: theme.accent }, " (current)") : null
            ),
            active
              ? h(
                  Text,
                  { wrap: "truncate-end" },
                  "  ",
                  h(Text, { color: modeColor }, session.mode),
                  h(Text, { color: theme.muted }, ` · ${msgLabel} · ${relTime} · ${shortId}`)
                )
              : null
          );
        }

        return h(
          Box,
          {
            key: session.id,
            flexDirection: "row",
            justifyContent: "space-between",
            gap: 2,
            width: innerWidth,
          },
          h(
            Box,
            { flexShrink: 1 },
            h(
              Text,
              { wrap: "truncate-end" },
              h(Text, { color: active ? theme.accent : theme.muted }, active ? "❯ " : "  "),
              h(Text, { bold: active, color: active ? theme.text : theme.muted }, session.title),
              isCurrent ? h(Text, { color: theme.accent }, " (current)") : null
            )
          ),
          h(
            Box,
            { flexShrink: 0 },
            h(
              Text,
              null,
              h(Text, { color: modeColor }, session.mode),
              h(Text, { color: theme.muted }, ` · ${msgLabel} · ${relTime} · ${shortId}`)
            )
          )
        );
      })
    ),
    belowCount > 0
      ? h(Text, { color: theme.muted }, `  ↓ ${belowCount} more`)
      : null,
    h(
      Box,
      { marginTop: 1 },
      h(Text, { color: theme.muted }, "↑↓ navigate · ⏎ resume · Esc cancel")
    )
  );
}
