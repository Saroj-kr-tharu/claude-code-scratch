import {
  createElement as h,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Box, measureElement, Text, type DOMElement } from "ink";

export type ToolEntryStatus = "streaming" | "running" | "done" | "error";

export type ChatEntry =
  | { id: string; kind: "user"; text: string }
  | { id: string; kind: "assistant"; text: string; streaming?: boolean }
  | {
      id: string;
      kind: "tool";
      toolUseId?: string;
      name: string;
      input: string;
      result?: string;
      status: ToolEntryStatus;
    }
  | { id: string; kind: "system"; text: string }
  | { id: string; kind: "error"; text: string };

const CODE_COLOR = "#89B4FA";

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(?<!\*)\*([^*\s][^*]*)\*(?!\*)/g, "$1");
}

function renderInline(line: string, keyPrefix: string): ReactNode[] {
  const parts = line.split(
    /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|(?<!\*)\*[^*\s][^*]*\*(?!\*))/g
  );
  return parts.filter(Boolean).map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return h(Text, { key, color: CODE_COLOR }, part.slice(1, -1));
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return h(Text, { key, bold: true, color: "white" }, part.slice(2, -2));
    }
    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (linkMatch) {
      const label = linkMatch[1] ?? "";
      const url = linkMatch[2] ?? "";
      if (label === url) {
        return h(Text, { key, color: CODE_COLOR, underline: true }, label);
      }
      return h(
        Text,
        { key },
        h(Text, { color: CODE_COLOR, underline: true }, label),
        h(Text, { dimColor: true }, ` (${url})`)
      );
    }
    if (
      part.startsWith("*") &&
      part.endsWith("*") &&
      part.length >= 3 &&
      !part.startsWith("**")
    ) {
      return h(Text, { key, italic: true }, part.slice(1, -1));
    }
    return h(Text, { key }, part);
  });
}

type MarkdownBlock =
  | { type: "blank" }
  | { type: "heading"; text: string }
  | { type: "code"; lang: string; lines: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "list_item"; indent: string; marker: string; text: string }
  | { type: "paragraph"; text: string };

function isTableRowLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.includes("|");
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return false;
  const cells = trimmed
    .slice(1, -1)
    .split("|")
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableCells(line: string): string[] {
  const trimmed = line.trim();
  const inner = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const withoutEnd = inner.endsWith("|") ? inner.slice(0, -1) : inner;
  return withoutEnd.split("|").map((c) => c.trim());
}

function parseMarkdownBlocks(text: string): MarkdownBlock[] {
  const rawLines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i] ?? "";
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      if (blocks.length > 0 && blocks[blocks.length - 1]?.type !== "blank") {
        blocks.push({ type: "blank" });
      }
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^```(\S*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < rawLines.length && !(rawLines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(rawLines[i] ?? "");
        i++;
      }
      if (i < rawLines.length) i++; // skip closing fence
      blocks.push({ type: "code", lang, lines: codeLines });
      continue;
    }

    // Markdown table
    if (isTableRowLine(line)) {
      const tableLines: string[] = [];
      while (i < rawLines.length && isTableRowLine(rawLines[i] ?? "")) {
        tableLines.push(rawLines[i] ?? "");
        i++;
      }
      const dataLines = tableLines.filter((l) => !isTableSeparatorLine(l));
      if (dataLines.length > 0) {
        const parsed = dataLines.map(parseTableCells);
        const headers = parsed[0] ?? [];
        const rows = parsed.slice(1);
        blocks.push({ type: "table", headers, rows });
      }
      continue;
    }

    // Heading
    const headingMatch = /^#{1,6}\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({ type: "heading", text: headingMatch[1] ?? "" });
      i++;
      continue;
    }

    // Bullet or numbered list item
    const listMatch = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (listMatch) {
      blocks.push({
        type: "list_item",
        indent: listMatch[1] ?? "",
        marker: listMatch[2] ?? "-",
        text: listMatch[3] ?? "",
      });
      i++;
      continue;
    }

    blocks.push({ type: "paragraph", text: line });
    i++;
  }

  // Drop trailing blank lines
  while (blocks.length > 0 && blocks[blocks.length - 1]?.type === "blank") {
    blocks.pop();
  }

  return blocks;
}

function wrapCellText(text: string, width: number): string[] {
  const safeWidth = Math.max(1, width);
  if (text.length <= safeWidth) return [text];

  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      if (word.length <= safeWidth) {
        current = word;
      } else {
        for (let idx = 0; idx < word.length; idx += safeWidth) {
          lines.push(word.slice(idx, idx + safeWidth));
        }
      }
    } else if (current.length + 1 + word.length <= safeWidth) {
      current += " " + word;
    } else {
      lines.push(current);
      if (word.length <= safeWidth) {
        current = word;
      } else {
        current = "";
        for (let idx = 0; idx < word.length; idx += safeWidth) {
          const slice = word.slice(idx, idx + safeWidth);
          if (slice.length === safeWidth) {
            lines.push(slice);
          } else {
            current = slice;
          }
        }
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

function MarkdownTable({
  headers,
  rows,
  maxWidth,
  keyPrefix,
}: {
  headers: string[];
  rows: string[][];
  maxWidth: number;
  keyPrefix: string;
}): ReactElement {
  const colCount = Math.max(
    headers.length,
    ...rows.map((r) => r.length),
    1
  );

  const normalizeRow = (row: string[]): string[] =>
    Array.from({ length: colCount }, (_, i) => stripInlineMarkdown(row[i] ?? ""));

  const normHeaders = normalizeRow(headers);
  const normRows = rows.map(normalizeRow);

  const colWidths = Array.from({ length: colCount }, (_, c) =>
    Math.max(
      normHeaders[c]?.length ?? 0,
      ...normRows.map((r) => r[c]?.length ?? 0),
      3
    )
  );

  // Overhead: 1 leading/trailing border per column + 1 border + 2 padding spaces per column
  const overhead = colCount * 3 + 1;
  const avail = Math.max(colCount * 4, maxWidth - overhead);
  let total = colWidths.reduce((a, b) => a + b, 0);

  if (total > avail) {
    const minCol = Math.min(8, Math.floor(avail / colCount));
    while (total > avail) {
      let widestIdx = 0;
      for (let i = 1; i < colCount; i++) {
        if ((colWidths[i] ?? 0) > (colWidths[widestIdx] ?? 0)) {
          widestIdx = i;
        }
      }
      if ((colWidths[widestIdx] ?? 0) <= minCol) break;
      colWidths[widestIdx] = (colWidths[widestIdx] ?? 0) - 1;
      total--;
    }
  }

  const makeRule = (left: string, mid: string, right: string) =>
    left +
    colWidths.map((w) => "─".repeat(w + 2)).join(mid) +
    right;

  const renderRowLines = (cells: string[], rowKey: string, isHeader: boolean): ReactElement[] => {
    const wrappedCols = cells.map((cell, c) => wrapCellText(cell, colWidths[c] ?? 3));
    const height = Math.max(...wrappedCols.map((lines) => lines.length), 1);

    return Array.from({ length: height }, (_, lineIdx) => {
      const cellsContent = wrappedCols.map((lines, c) => {
        const text = lines[lineIdx] ?? "";
        const pad = " ".repeat(Math.max(0, (colWidths[c] ?? 3) - text.length));
        return h(
          Text,
          { key: `${rowKey}-${lineIdx}-c${c}`, bold: isHeader, color: isHeader ? "white" : undefined },
          " " + text + pad + " "
        );
      });

      const interleaved: ReactNode[] = [
        h(Text, { key: `${rowKey}-${lineIdx}-b0`, dimColor: true }, "│"),
      ];
      cellsContent.forEach((cellEl, c) => {
        interleaved.push(cellEl);
        interleaved.push(
          h(Text, { key: `${rowKey}-${lineIdx}-b${c + 1}`, dimColor: true }, "│")
        );
      });

      return h(
        Text,
        { key: `${rowKey}-${lineIdx}`, wrap: "truncate-end" },
        ...interleaved
      );
    });
  };

  return h(
    Box,
    { flexDirection: "column", flexShrink: 0, key: keyPrefix },
    h(Text, { dimColor: true, wrap: "truncate-end" }, makeRule("┌", "┬", "┐")),
    ...renderRowLines(normHeaders, `${keyPrefix}-h`, true),
    normRows.length > 0
      ? h(Text, { dimColor: true, wrap: "truncate-end" }, makeRule("├", "┼", "┤"))
      : null,
    ...normRows.flatMap((row, rIdx) =>
      renderRowLines(row, `${keyPrefix}-r${rIdx}`, false)
    ),
    h(Text, { dimColor: true, wrap: "truncate-end" }, makeRule("└", "┴", "┘"))
  );
}

function AssistantMessage({
  text,
  contentWidth,
  streaming = false,
}: {
  text: string;
  contentWidth: number;
  streaming?: boolean;
}): ReactElement {
  const blocks = parseMarkdownBlocks(text);
  const lastIdx = blocks.length - 1;
  const cursor = streaming ? h(Text, { key: "cursor", color: "cyan" }, "▍") : null;
  const lastBlock = lastIdx >= 0 ? blocks[lastIdx] : null;
  const needsTrailingCursor =
    Boolean(cursor) &&
    (!lastBlock || lastBlock.type === "table" || lastBlock.type === "blank");

  return h(
    Box,
    { flexDirection: "column", flexShrink: 0, width: contentWidth, marginBottom: 1 },
    ...blocks.map((block, i) => {
      const key = `b-${i}`;
      const blockCursor = i === lastIdx && !needsTrailingCursor ? cursor : null;
      switch (block.type) {
        case "blank":
          return h(Text, { key }, " ");
        case "heading":
          return h(
            Box,
            { key, flexShrink: 0 },
            h(
              Text,
              { bold: true, color: "white", wrap: "wrap" },
              ...renderInline(block.text, key),
              blockCursor
            )
          );
        case "code":
          return h(
            Box,
            {
              key,
              flexDirection: "column",
              flexShrink: 0,
              paddingLeft: 2,
              marginY: 0,
            },
            block.lang
              ? h(Text, { dimColor: true, wrap: "truncate-end" }, block.lang)
              : null,
            ...block.lines.map((line, lIdx) =>
              h(
                Text,
                { key: `${key}-l${lIdx}`, color: CODE_COLOR, wrap: "wrap" },
                line || " ",
                lIdx === block.lines.length - 1 ? blockCursor : null
              )
            ),
            block.lines.length === 0 ? blockCursor : null
          );
        case "table":
          return h(MarkdownTable, {
            key,
            headers: block.headers,
            rows: block.rows,
            maxWidth: contentWidth,
            keyPrefix: key,
          });
        case "list_item":
          return h(
            Box,
            { key, flexShrink: 0 },
            h(
              Text,
              { wrap: "wrap" },
              `${block.indent}${block.marker} `,
              ...renderInline(block.text, key),
              blockCursor
            )
          );
        case "paragraph":
          return h(
            Box,
            { key, flexShrink: 0 },
            h(Text, { wrap: "wrap" }, ...renderInline(block.text, key), blockCursor)
          );
      }
    }),
    needsTrailingCursor ? cursor : null
  );
}

function ToolDetailSection({
  label,
  text,
  color,
  dimColor,
  width,
}: {
  label: string;
  text: string;
  color?: string;
  dimColor?: boolean;
  width: number;
}): ReactElement {
  const lines = text.split("\n");
  const labelText = label.padEnd(4);
  const contentWidth = Math.max(10, width - 6);

  return h(
    Box,
    { flexDirection: "row", flexShrink: 0, paddingLeft: 2, width },
    h(
      Box,
      { width: 4, flexShrink: 0 },
      h(Text, { dimColor: true, color: label === "err" ? "red" : undefined }, labelText)
    ),
    h(
      Box,
      { flexDirection: "column", flexGrow: 1, flexShrink: 1, width: contentWidth },
      ...lines.map((line, i) =>
        h(
          Text,
          {
            key: `tl-${i}`,
            color,
            dimColor,
            wrap: "wrap",
          },
          line || " "
        )
      )
    )
  );
}

function ToolEntryView({
  entry,
  contentWidth,
}: {
  entry: Extract<ChatEntry, { kind: "tool" }>;
  contentWidth: number;
}): ReactElement {
  const statusMeta =
    entry.status === "streaming"
      ? { glyph: "◌", color: "yellow", suffix: " (preparing…)" }
      : entry.status === "running"
        ? { glyph: "●", color: "yellow", suffix: " (running…)" }
        : entry.status === "error"
          ? { glyph: "✗", color: "red", suffix: "" }
          : { glyph: "✓", color: "green", suffix: "" };

  return h(
    Box,
    {
      flexDirection: "column",
      flexShrink: 0,
      marginBottom: 1,
      paddingLeft: 1,
      width: contentWidth,
    },
    h(
      Text,
      { wrap: "truncate-end" },
      h(Text, { color: statusMeta.color }, `${statusMeta.glyph} `),
      h(Text, { bold: true, color: "white" }, entry.name),
      statusMeta.suffix
        ? h(Text, { dimColor: true }, statusMeta.suffix)
        : null
    ),
    entry.input
      ? h(ToolDetailSection, {
          label: "in",
          text: entry.input,
          color: CODE_COLOR,
          width: Math.max(10, contentWidth - 1),
        })
      : null,
    entry.result !== undefined
      ? h(ToolDetailSection, {
          label: entry.status === "error" ? "err" : "out",
          text: entry.result || "(no output)",
          color: entry.status === "error" ? "red" : undefined,
          dimColor: entry.status !== "error",
          width: Math.max(10, contentWidth - 1),
        })
      : null
  );
}

export type ChatMessagesProps = {
  entries: ChatEntry[];
  cols: number;
  rows: number;
  scrollFromBottom: number;
  onMaxScrollChange?: (maxScroll: number) => void;
};

export function ChatMessages({
  entries,
  cols,
  rows,
  scrollFromBottom,
  onMaxScrollChange,
}: ChatMessagesProps): ReactElement {
  const viewportRef = useRef<DOMElement | null>(null);
  const contentRef = useRef<DOMElement | null>(null);
  const [maxScroll, setMaxScroll] = useState(0);

  useEffect(() => {
    if (!viewportRef.current || !contentRef.current) return;
    const viewport = measureElement(viewportRef.current);
    const content = measureElement(contentRef.current);
    const nextMax = Math.max(0, content.height - viewport.clientHeight);
    setMaxScroll(nextMax);
    onMaxScrollChange?.(nextMax);
  }, [entries, cols, rows, onMaxScrollChange]);

  const clampedFromBottom = Math.min(Math.max(0, scrollFromBottom), maxScroll);
  const contentOffsetY = Math.max(0, maxScroll - clampedFromBottom);
  const showJumpPill = clampedFromBottom > 0;
  const pillLabel = " Jump to bottom (ctrl+end) ↓ ";
  const pillLeft = Math.max(0, Math.floor((cols - pillLabel.length) / 2));
  const contentWidth = Math.max(10, cols - 2);

  return h(
    Box,
    {
      ref: viewportRef,
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 0,
      minHeight: 0,
      flexDirection: "column",
      overflowY: "hidden",
      position: "relative",
    },
    h(
      Box,
      {
        ref: contentRef,
        flexDirection: "column",
        flexShrink: 0,
        width: cols,
        contentOffsetY,
        paddingX: 1,
      },
      ...entries.map((entry) => {
        switch (entry.kind) {
          case "user":
            return h(
              Box,
              {
                key: entry.id,
                width: contentWidth,
                flexShrink: 0,
                borderStyle: "round",
                borderColor: "gray",
                paddingX: 1,
                marginBottom: 1,
              },
              h(
                Text,
                { wrap: "wrap" },
                h(Text, { bold: true, color: "white" }, "❯ "),
                entry.text
              )
            );
          case "tool":
            return h(ToolEntryView, {
              key: entry.id,
              entry,
              contentWidth,
            });
          case "assistant":
            return h(AssistantMessage, {
              key: entry.id,
              text: entry.text,
              contentWidth,
              streaming: entry.streaming,
            });
          case "system":
            return h(
              Box,
              { key: entry.id, flexShrink: 0, marginBottom: 1, paddingLeft: 1 },
              h(Text, { dimColor: true, wrap: "wrap" }, entry.text)
            );
          case "error":
            return h(
              Box,
              { key: entry.id, flexShrink: 0, marginBottom: 1, paddingLeft: 1 },
              h(Text, { color: "red", wrap: "wrap" }, entry.text)
            );
        }
      })
    ),
    showJumpPill
      ? h(
          Box,
          { position: "absolute", bottom: 0, left: pillLeft },
          h(Text, { backgroundColor: "white", color: "#111111" }, pillLabel)
        )
      : null
  );
}
