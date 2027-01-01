import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import chalk from "chalk";
import { isEnvFilePath } from "../agent/hooks.js";

const DEFAULT_CONTEXT_LINES = 3;
const MAX_FILE_BYTES = 1_000_000; // 1 MB safety limit
const MAX_LCS_CELLS = 250_000; // ~1 MB Uint32Array max

export type DiffLineKind =
  | "context"
  | "add"
  | "remove"
  | "hunk"
  | "note"
  | "truncated";

export type DiffLine = {
  kind: DiffLineKind;
  text: string;
  oldLine?: number;
  newLine?: number;
};

export type DiffPreview = {
  filePath: string;
  isNewFile?: boolean;
  added: number;
  removed: number;
  lines: DiffLine[];
  note?: string;
};

type RawOp = {
  kind: "equal" | "add" | "remove";
  text: string;
  oldLine?: number;
  newLine?: number;
};

type EditSpec = {
  oldString: string;
  newString: string;
  replaceAll?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function splitLines(text: string): string[] {
  if (text === "") return [];
  const normalized = normalizeNewlines(text);
  const lines = normalized.split("\n");
  // Drop trailing empty slot produced by a final newline so we don't show a phantom blank line
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

export function formatDisplayPath(filePath: string, cwd = process.cwd()): string {
  if (!filePath) return "(unknown file)";
  if (path.isAbsolute(filePath)) {
    const rel = path.relative(cwd, filePath);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      return rel.replace(/\\/g, "/");
    }
  }
  return filePath.replace(/\\/g, "/");
}

type ReadResult =
  | { ok: true; content: string }
  | { ok: false; reason: "not_found" | "protected" | "too_large" | "binary" | "unreadable" };

function safeReadTextFile(filePath: string): ReadResult {
  if (!filePath) return { ok: false, reason: "not_found" };
  if (isEnvFilePath(filePath)) return { ok: false, reason: "protected" };

  try {
    const stats = statSync(filePath);
    if (!stats.isFile()) return { ok: false, reason: "unreadable" };
    if (stats.size > MAX_FILE_BYTES) return { ok: false, reason: "too_large" };

    const buffer = readFileSync(filePath);
    // Reject binary files by checking the first 8 KB for NUL bytes
    const checkLen = Math.min(buffer.length, 8192);
    for (let i = 0; i < checkLen; i++) {
      if (buffer[i] === 0) {
        return { ok: false, reason: "binary" };
      }
    }
    return { ok: true, content: normalizeNewlines(buffer.toString("utf8")) };
  } catch (err: unknown) {
    const code = isRecord(err) ? err.code : undefined;
    if (code === "ENOENT") return { ok: false, reason: "not_found" };
    return { ok: false, reason: "unreadable" };
  }
}

function readReasonNote(reason: Exclude<ReadResult, { ok: true }>["reason"]): string {
  switch (reason) {
    case "not_found":
      return "file not found — showing requested change";
    case "protected":
      return "protected file — cannot preview existing contents";
    case "too_large":
      return "file exceeds 1 MB — showing requested change";
    case "binary":
      return "binary file — cannot preview line diff";
    case "unreadable":
      return "could not read existing file — showing requested change";
  }
}

function applyEditToContent(
  content: string,
  edit: EditSpec
): { ok: true; next: string; replacements: number } | { ok: false } {
  const oldStr = normalizeNewlines(edit.oldString);
  const newStr = normalizeNewlines(edit.newString);

  if (oldStr === "") {
    return { ok: false };
  }

  if (edit.replaceAll) {
    let count = 0;
    let idx = 0;
    while (true) {
      const found = content.indexOf(oldStr, idx);
      if (found === -1) break;
      count++;
      idx = found + oldStr.length;
    }
    if (count === 0) return { ok: false };
    return {
      ok: true,
      next: content.split(oldStr).join(newStr),
      replacements: count,
    };
  }

  const found = content.indexOf(oldStr);
  if (found === -1) return { ok: false };

  return {
    ok: true,
    next: content.slice(0, found) + newStr + content.slice(found + oldStr.length),
    replacements: 1,
  };
}

function computeLineOps(oldLines: string[], newLines: string[]): RawOp[] {
  const oldLen = oldLines.length;
  const newLen = newLines.length;

  // Fast path: trim common prefix and suffix
  let prefix = 0;
  while (
    prefix < oldLen &&
    prefix < newLen &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < oldLen - prefix &&
    suffix < newLen - prefix &&
    oldLines[oldLen - 1 - suffix] === newLines[newLen - 1 - suffix]
  ) {
    suffix++;
  }

  const ops: RawOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({
      kind: "equal",
      text: oldLines[i]!,
      oldLine: i + 1,
      newLine: i + 1,
    });
  }

  const oldMidStart = prefix;
  const oldMidEnd = oldLen - suffix;
  const newMidStart = prefix;
  const newMidEnd = newLen - suffix;
  const m = oldMidEnd - oldMidStart;
  const n = newMidEnd - newMidStart;

  if (m === 0) {
    for (let j = 0; j < n; j++) {
      ops.push({
        kind: "add",
        text: newLines[newMidStart + j]!,
        newLine: newMidStart + j + 1,
      });
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i++) {
      ops.push({
        kind: "remove",
        text: oldLines[oldMidStart + i]!,
        oldLine: oldMidStart + i + 1,
      });
    }
  } else if (m * n <= MAX_LCS_CELLS) {
    // Exact LCS DP on the trimmed middle region
    const cols = n + 1;
    const dp = new Uint32Array((m + 1) * cols);

    for (let i = m - 1; i >= 0; i--) {
      const rowOffset = i * cols;
      const nextRowOffset = (i + 1) * cols;
      const oldLineText = oldLines[oldMidStart + i];
      for (let j = n - 1; j >= 0; j--) {
        if (oldLineText === newLines[newMidStart + j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1]! + 1;
        } else {
          const down = dp[nextRowOffset + j]!;
          const right = dp[rowOffset + j + 1]!;
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldLines[oldMidStart + i] === newLines[newMidStart + j]) {
        ops.push({
          kind: "equal",
          text: oldLines[oldMidStart + i]!,
          oldLine: oldMidStart + i + 1,
          newLine: newMidStart + j + 1,
        });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + (j + 1)]!) {
        ops.push({
          kind: "remove",
          text: oldLines[oldMidStart + i]!,
          oldLine: oldMidStart + i + 1,
        });
        i++;
      } else {
        ops.push({
          kind: "add",
          text: newLines[newMidStart + j]!,
          newLine: newMidStart + j + 1,
        });
        j++;
      }
    }
    while (i < m) {
      ops.push({
        kind: "remove",
        text: oldLines[oldMidStart + i]!,
        oldLine: oldMidStart + i + 1,
      });
      i++;
    }
    while (j < n) {
      ops.push({
        kind: "add",
        text: newLines[newMidStart + j]!,
        newLine: newMidStart + j + 1,
      });
      j++;
    }
  } else {
    // Fallback for huge rewrites: show removed block then added block
    for (let i = 0; i < m; i++) {
      ops.push({
        kind: "remove",
        text: oldLines[oldMidStart + i]!,
        oldLine: oldMidStart + i + 1,
      });
    }
    for (let j = 0; j < n; j++) {
      ops.push({
        kind: "add",
        text: newLines[newMidStart + j]!,
        newLine: newMidStart + j + 1,
      });
    }
  }

  for (let s = 0; s < suffix; s++) {
    ops.push({
      kind: "equal",
      text: oldLines[oldMidEnd + s]!,
      oldLine: oldMidEnd + s + 1,
      newLine: newMidEnd + s + 1,
    });
  }

  return ops;
}

function buildHunkLines(
  ops: RawOp[],
  contextLines = DEFAULT_CONTEXT_LINES,
  emitHunkHeaders = true
): { lines: DiffLine[]; added: number; removed: number } {
  const changeIndices: number[] = [];
  let added = 0;
  let removed = 0;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    if (op.kind === "add") {
      added++;
      changeIndices.push(i);
    } else if (op.kind === "remove") {
      removed++;
      changeIndices.push(i);
    }
  }

  if (changeIndices.length === 0) {
    return { lines: [], added: 0, removed: 0 };
  }

  // Merge adjacent change ranges whose context windows touch or overlap
  const ranges: { start: number; end: number }[] = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev.end + 1) {
      prev.end = end;
    } else {
      ranges.push({ start, end });
    }
  }

  const lines: DiffLine[] = [];
  for (const range of ranges) {
    const slice = ops.slice(range.start, range.end + 1);
    if (emitHunkHeaders) {
      const oldStart = slice.find((op) => op.oldLine !== undefined)?.oldLine ?? 1;
      const newStart = slice.find((op) => op.newLine !== undefined)?.newLine ?? 1;
      const oldCount = slice.filter((op) => op.kind !== "add").length;
      const newCount = slice.filter((op) => op.kind !== "remove").length;
      lines.push({
        kind: "hunk",
        text: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      });
    }

    for (const op of slice) {
      lines.push({
        kind: op.kind === "equal" ? "context" : op.kind,
        text: op.text,
        oldLine: op.oldLine,
        newLine: op.newLine,
      });
    }
  }

  return { lines, added, removed };
}

export function createUnifiedDiff(
  filePath: string,
  oldContent: string,
  newContent: string,
  options?: {
    contextLines?: number;
    isNewFile?: boolean;
    note?: string;
    emitHunkHeaders?: boolean;
  }
): DiffPreview {
  const oldLines = splitLines(oldContent);
  const newLines = splitLines(newContent);
  const ops = computeLineOps(oldLines, newLines);
  const { lines, added, removed } = buildHunkLines(
    ops,
    options?.contextLines ?? DEFAULT_CONTEXT_LINES,
    options?.emitHunkHeaders ?? true
  );

  return {
    filePath: formatDisplayPath(filePath),
    isNewFile: options?.isNewFile,
    added,
    removed,
    lines,
    note: lines.length === 0 ? (options?.note ?? "no changes") : options?.note,
  };
}

function buildSnippetDiff(
  filePath: string,
  edits: EditSpec[],
  note?: string
): DiffPreview {
  const allLines: DiffLine[] = [];
  let added = 0;
  let removed = 0;

  edits.forEach((edit, index) => {
    if (edits.length > 1) {
      allLines.push({
        kind: "hunk",
        text: `@@ edit ${index + 1}/${edits.length}${edit.replaceAll ? " (replace all)" : ""} @@`,
      });
    } else if (edit.replaceAll) {
      allLines.push({
        kind: "note",
        text: "replace all occurrences",
      });
    }

    const oldLines = splitLines(edit.oldString);
    const newLines = splitLines(edit.newString);
    const ops = computeLineOps(oldLines, newLines);
    const built = buildHunkLines(ops, DEFAULT_CONTEXT_LINES, false);
    allLines.push(...built.lines);
    added += built.added;
    removed += built.removed;
  });

  return {
    filePath: formatDisplayPath(filePath),
    added,
    removed,
    lines: allLines,
    note: allLines.length === 0 ? (note ?? "no changes") : note,
  };
}

function buildNewFilePreview(
  filePath: string,
  content: string,
  note?: string
): DiffPreview {
  const contentLines = splitLines(content);
  const lines: DiffLine[] = contentLines.map((text, idx) => ({
    kind: "add",
    text,
    newLine: idx + 1,
  }));

  return {
    filePath: formatDisplayPath(filePath),
    isNewFile: true,
    added: lines.length,
    removed: 0,
    lines,
    note: lines.length === 0 ? (note ?? "empty new file") : note,
  };
}

function buildEditDiff(input: Record<string, unknown>): DiffPreview {
  const filePath = String(input.file_path ?? "");
  const edit: EditSpec = {
    oldString: String(input.old_string ?? ""),
    newString: String(input.new_string ?? ""),
    replaceAll: Boolean(input.replace_all),
  };

  if (normalizeNewlines(edit.oldString) === normalizeNewlines(edit.newString)) {
    return {
      filePath: formatDisplayPath(filePath),
      added: 0,
      removed: 0,
      lines: [],
      note: "no changes",
    };
  }

  const read = safeReadTextFile(filePath);
  if (!read.ok) {
    return buildSnippetDiff(filePath, [edit], readReasonNote(read.reason));
  }

  const applied = applyEditToContent(read.content, edit);
  if (!applied.ok) {
    return buildSnippetDiff(
      filePath,
      [edit],
      "target text not found in file — showing requested change"
    );
  }

  const note =
    edit.replaceAll && applied.replacements > 1
      ? `replace all (${applied.replacements} occurrences)`
      : undefined;

  return createUnifiedDiff(filePath, read.content, applied.next, { note });
}

function buildMultiEditDiff(input: Record<string, unknown>): DiffPreview {
  const filePath = String(input.file_path ?? "");
  const rawEdits = Array.isArray(input.edits) ? input.edits : [];
  const edits: EditSpec[] = rawEdits.filter(isRecord).map((e) => ({
    oldString: String(e.old_string ?? ""),
    newString: String(e.new_string ?? ""),
    replaceAll: Boolean(e.replace_all),
  }));

  if (edits.length === 0) {
    return {
      filePath: formatDisplayPath(filePath),
      added: 0,
      removed: 0,
      lines: [],
      note: "no edits specified",
    };
  }

  const read = safeReadTextFile(filePath);
  if (!read.ok) {
    return buildSnippetDiff(filePath, edits, readReasonNote(read.reason));
  }

  let current = read.content;
  let allApplied = true;
  for (const edit of edits) {
    const applied = applyEditToContent(current, edit);
    if (!applied.ok) {
      allApplied = false;
      break;
    }
    current = applied.next;
  }

  if (!allApplied) {
    return buildSnippetDiff(
      filePath,
      edits,
      "one or more edits did not match current file — showing requested edits"
    );
  }

  const note = `${edits.length} edit${edits.length === 1 ? "" : "s"}`;
  return createUnifiedDiff(filePath, read.content, current, { note });
}

function buildWriteDiff(input: Record<string, unknown>): DiffPreview {
  const filePath = String(input.file_path ?? "");
  const content = typeof input.content === "string" ? input.content : "";

  const read = safeReadTextFile(filePath);
  if (!read.ok) {
    if (read.reason === "not_found") {
      return buildNewFilePreview(filePath, content);
    }
    return buildNewFilePreview(filePath, content, readReasonNote(read.reason));
  }

  return createUnifiedDiff(filePath, read.content, content);
}

function cellSourceToString(source: unknown): string {
  if (typeof source === "string") return source;
  if (Array.isArray(source)) {
    return source.map((s) => (typeof s === "string" ? s : String(s))).join("");
  }
  return "";
}

function buildNotebookEditDiff(input: Record<string, unknown>): DiffPreview {
  const filePath = String(input.notebook_path ?? input.file_path ?? "");
  const editMode = String(input.edit_mode ?? "replace");
  const cellId = typeof input.cell_id === "string" ? input.cell_id : undefined;
  const cellType = typeof input.cell_type === "string" ? input.cell_type : undefined;
  const newSource = typeof input.new_source === "string" ? input.new_source : "";

  const read = safeReadTextFile(filePath);
  const label = cellId ? `cell ${cellId}` : "notebook cell";

  if (!read.ok) {
    if (editMode === "delete") {
      return {
        filePath: formatDisplayPath(filePath),
        added: 0,
        removed: 0,
        lines: [],
        note: `delete ${label} (${readReasonNote(read.reason)})`,
      };
    }
    return buildSnippetDiff(
      filePath,
      [{ oldString: "", newString: newSource }],
      `${editMode} ${label}${cellType ? ` (${cellType})` : ""} — ${readReasonNote(read.reason)}`
    );
  }

  try {
    const parsed: unknown = JSON.parse(read.content);
    const cells =
      isRecord(parsed) && Array.isArray(parsed.cells) ? parsed.cells : [];

    const findCell = (id?: string): Record<string, unknown> | undefined => {
      if (!id) {
        return cells.find(isRecord);
      }
      return cells.find((c): c is Record<string, unknown> => isRecord(c) && c.id === id);
    };

    if (editMode === "insert") {
      return createUnifiedDiff(filePath, "", newSource, {
        emitHunkHeaders: false,
        note: `insert ${cellType ?? "cell"}${cellId ? ` after ${cellId}` : ""}`,
      });
    }

    const target = findCell(cellId);
    if (!target) {
      return buildSnippetDiff(
        filePath,
        [{ oldString: "", newString: newSource }],
        `${editMode} ${label} (cell not found)`
      );
    }

    const oldSource = cellSourceToString(target.source);
    if (editMode === "delete") {
      return createUnifiedDiff(filePath, oldSource, "", {
        emitHunkHeaders: false,
        note: `delete ${label}`,
      });
    }

    return createUnifiedDiff(filePath, oldSource, newSource, {
      emitHunkHeaders: false,
      note: `replace ${label}`,
    });
  } catch {
    return buildSnippetDiff(
      filePath,
      [{ oldString: "", newString: newSource }],
      `${editMode} ${label} (could not parse notebook JSON)`
    );
  }
}

export function buildDiffPreview(
  toolName: string,
  input: Record<string, unknown>
): DiffPreview | null {
  switch (toolName) {
    case "Edit":
      return buildEditDiff(input);
    case "MultiEdit":
      return buildMultiEditDiff(input);
    case "Write":
      return buildWriteDiff(input);
    case "NotebookEdit":
      return buildNotebookEditDiff(input);
    default:
      return null;
  }
}

export function getLineNumberWidth(diff: DiffPreview): number {
  let maxNum = 0;
  for (const line of diff.lines) {
    if (line.oldLine && line.oldLine > maxNum) maxNum = line.oldLine;
    if (line.newLine && line.newLine > maxNum) maxNum = line.newLine;
  }
  return maxNum > 0 ? String(maxNum).length : 0;
}

export function truncateDiffLines(
  lines: DiffLine[],
  maxLines: number
): { visible: DiffLine[]; hiddenCount: number } {
  if (maxLines <= 0 || lines.length <= maxLines) {
    return { visible: lines, hiddenCount: 0 };
  }
  const keep = Math.max(1, maxLines);
  return {
    visible: lines.slice(0, keep),
    hiddenCount: lines.length - keep,
  };
}

export function formatDiffHeaderStats(diff: DiffPreview): string {
  const parts: string[] = [];
  if (diff.isNewFile) parts.push("new file");
  if (diff.added > 0) parts.push(`+${diff.added}`);
  if (diff.removed > 0) parts.push(`-${diff.removed}`);
  if (diff.added === 0 && diff.removed === 0 && !diff.isNewFile) {
    parts.push("no line changes");
  }
  return parts.join(" ");
}

export function formatDiffAnsi(
  diff: DiffPreview,
  options?: { maxLines?: number }
): string {
  const maxLines = options?.maxLines ?? 40;
  const numWidth = getLineNumberWidth(diff);
  const { visible, hiddenCount } = truncateDiffLines(diff.lines, maxLines);

  const statParts: string[] = [];
  if (diff.isNewFile) statParts.push(chalk.cyan("new file"));
  if (diff.added > 0) statParts.push(chalk.green(`+${diff.added}`));
  if (diff.removed > 0) statParts.push(chalk.red(`-${diff.removed}`));

  const header =
    statParts.length > 0
      ? `${chalk.cyan(`File: ${diff.filePath}`)}  ${statParts.join(" ")}`
      : chalk.cyan(`File: ${diff.filePath}`);

  const out: string[] = [header];
  if (diff.note) {
    out.push(chalk.dim(`(${diff.note})`));
  }

  for (const line of visible) {
    if (line.kind === "hunk") {
      out.push(chalk.cyan(line.text));
      continue;
    }
    if (line.kind === "note" || line.kind === "truncated") {
      out.push(chalk.dim(line.text));
      continue;
    }

    const oldStr =
      numWidth > 0 ? (line.oldLine !== undefined ? String(line.oldLine) : "").padStart(numWidth) : "";
    const newStr =
      numWidth > 0 ? (line.newLine !== undefined ? String(line.newLine) : "").padStart(numWidth) : "";
    const gutter = numWidth > 0 ? `${oldStr} ${newStr} ` : "";

    if (line.kind === "remove") {
      out.push(chalk.dim(gutter) + chalk.red(`- ${line.text}`));
    } else if (line.kind === "add") {
      out.push(chalk.dim(gutter) + chalk.green(`+ ${line.text}`));
    } else {
      out.push(chalk.dim(`${gutter}  ${line.text}`));
    }
  }

  if (hiddenCount > 0) {
    out.push(
      chalk.dim(`… (+${hiddenCount} more line${hiddenCount === 1 ? "" : "s"})`)
    );
  }

  return out.join("\n");
}
