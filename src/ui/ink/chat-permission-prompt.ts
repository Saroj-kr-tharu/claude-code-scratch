import { createElement as h, useState, type ReactElement } from "react";
import { Box, Text, useInput } from "ink";
import {
  getLineNumberWidth,
  truncateDiffLines,
  type DiffPreview,
} from "../diff.js";
import type {
  PermissionPromptChoice,
  PermissionPromptRequest,
} from "./permission.js";

export type ChatPermissionPromptProps = {
  request: PermissionPromptRequest;
  cols?: number;
  rows?: number;
  onResolve: (choice: PermissionPromptChoice) => void;
};

function DiffPreviewView({
  diff,
  maxLines,
  maxWidth,
}: {
  diff: DiffPreview;
  maxLines: number;
  maxWidth: number;
}): ReactElement {
  const numWidth = getLineNumberWidth(diff);
  const { visible, hiddenCount } = truncateDiffLines(diff.lines, maxLines);

  return h(
    Box,
    { flexDirection: "column", marginTop: 1, width: maxWidth },
    h(
      Box,
      { flexDirection: "row", width: maxWidth, flexShrink: 0 },
      h(
        Box,
        { flexShrink: 1 },
        h(Text, { color: "cyan", bold: true, wrap: "truncate-middle" }, diff.filePath)
      ),
      h(
        Box,
        { flexShrink: 0 },
        diff.isNewFile ? h(Text, { color: "cyan" }, "  new file") : null,
        diff.added > 0 ? h(Text, { color: "green" }, `  +${diff.added}`) : null,
        diff.removed > 0
          ? h(Text, { color: "red" }, `${diff.added > 0 ? " " : "  "}-${diff.removed}`)
          : null
      )
    ),
    diff.note
      ? h(Text, { dimColor: true, italic: true, wrap: "truncate-end" }, `(${diff.note})`)
      : null,
    ...visible.map((line, idx) => {
      const key = `dl-${idx}`;
      if (line.kind === "hunk") {
        return h(Text, { key, color: "cyan", wrap: "truncate-end" }, line.text);
      }
      if (line.kind === "note" || line.kind === "truncated") {
        return h(
          Text,
          { key, dimColor: true, italic: true, wrap: "truncate-end" },
          line.text
        );
      }

      const oldStr =
        numWidth > 0
          ? (line.oldLine !== undefined ? String(line.oldLine) : "").padStart(numWidth)
          : "";
      const newStr =
        numWidth > 0
          ? (line.newLine !== undefined ? String(line.newLine) : "").padStart(numWidth)
          : "";
      const gutter = numWidth > 0 ? `${oldStr} ${newStr} ` : "";

      if (line.kind === "remove") {
        return h(
          Text,
          { key, wrap: "truncate-end" },
          gutter ? h(Text, { dimColor: true }, gutter) : null,
          h(Text, { color: "red" }, `- ${line.text}`)
        );
      }
      if (line.kind === "add") {
        return h(
          Text,
          { key, wrap: "truncate-end" },
          gutter ? h(Text, { dimColor: true }, gutter) : null,
          h(Text, { color: "green" }, `+ ${line.text}`)
        );
      }
      return h(
        Text,
        { key, dimColor: true, wrap: "truncate-end" },
        `${gutter}  ${line.text}`
      );
    }),
    hiddenCount > 0
      ? h(
          Text,
          { dimColor: true, italic: true },
          `… (+${hiddenCount} more line${hiddenCount === 1 ? "" : "s"})`
        )
      : null
  );
}

export function ChatPermissionPrompt({
  request,
  cols = 80,
  rows = 24,
  onResolve,
}: ChatPermissionPromptProps): ReactElement {
  const options: { label: string; value: PermissionPromptChoice }[] = [
    { label: "Yes", value: "allow" },
    { label: "No", value: "deny" },
    { label: `Always allow ${request.toolName} (this session)`, value: "always" },
  ];

  const [selected, setSelected] = useState(0);

  useInput((input, key) => {
    if (key.upArrow || input === "k") {
      setSelected((prev) => (prev - 1 + options.length) % options.length);
      return;
    }
    if (key.downArrow || input === "j") {
      setSelected((prev) => (prev + 1) % options.length);
      return;
    }
    if (key.escape || (key.ctrl && input === "c")) {
      onResolve("deny");
      return;
    }
    if (key.return) {
      onResolve(options[selected]?.value ?? "deny");
    }
  });

  const innerWidth = Math.max(20, cols - 6);
  const maxDiffLines = Math.max(6, Math.min(24, rows - 14));

  return h(
    Box,
    {
      flexDirection: "column",
      flexShrink: 0,
      borderStyle: "round",
      borderColor: "yellow",
      paddingX: 1,
      marginX: 1,
      marginBottom: 1,
    },
    h(Text, { bold: true, color: "yellow" }, `⚠ Permission required: ${request.title}`),
    request.diff
      ? h(DiffPreviewView, {
          diff: request.diff,
          maxLines: maxDiffLines,
          maxWidth: innerWidth,
        })
      : request.preview
        ? h(Text, null, request.preview)
        : null,
    h(
      Box,
      { flexDirection: "column", marginTop: 1 },
      ...options.map((opt, idx) => {
        const active = idx === selected;
        return h(
          Text,
          { key: opt.value },
          h(Text, { color: active ? "cyan" : undefined }, active ? "❯ " : "  "),
          h(Text, { bold: active }, opt.label)
        );
      })
    )
  );
}
