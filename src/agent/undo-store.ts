import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  HookCallback,
  HookCallbackMatcher,
  HookEvent,
} from "@anthropic-ai/claude-agent-sdk";
import { formatDisplayPath } from "../ui/diff.js";
import { isEnvFilePath } from "./hooks.js";

const DEFAULT_MAX_CHECKPOINTS = 50;
const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per file snapshot
const MAX_LABEL_LENGTH = 56;

export const UNDO_WRITE_TOOLS = new Set([
  "Edit",
  "MultiEdit",
  "Write",
  "NotebookEdit",
]);

export type FileSnapshotState =
  | { existed: true; content: Buffer; sha256: string; mode: number }
  | { existed: false };

export type UndoFileEntry = {
  key: string;
  filePath: string;
  displayPath: string;
  before: FileSnapshotState | null;
  afterSha256: string | null;
  toolName: string;
  skippedReason?: string;
};

export type UndoCheckpoint = {
  id: number;
  label: string;
  createdAt: number;
  files: UndoFileEntry[];
};

export type UndoRestoreFileStatus =
  | "restored"
  | "deleted"
  | "conflict"
  | "skipped"
  | "unchanged"
  | "error";

export type UndoRestoreFileResult = {
  displayPath: string;
  filePath: string;
  status: UndoRestoreFileStatus;
  reason?: string;
};

export type UndoRestoreResult = {
  checkpoint: UndoCheckpoint;
  files: UndoRestoreFileResult[];
  remainingCheckpoints: number;
  hasConflicts: boolean;
  restoredCount: number;
  deletedCount: number;
  keptInStack: boolean;
};

export type UndoStoreOptions = {
  cwd?: string;
  maxCheckpoints?: number;
  maxFileBytes?: number;
};

type PendingCapture = {
  key: string;
  filePath: string;
  displayPath: string;
  toolName: string;
  before: FileSnapshotState | null;
  skippedReason?: string;
};

type DiskFileHashResult =
  | { exists: false; isSymlink: false; sha256: null }
  | { exists: true; isSymlink: true; sha256: null }
  | { exists: true; isSymlink: false; sha256: string | null };

function normalizePathKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function extractTargetFilePath(
  toolName: string,
  input: Record<string, unknown>
): string | null {
  const raw =
    toolName === "NotebookEdit"
      ? (input.notebook_path ?? input.file_path)
      : input.file_path;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function truncateLabel(text: string): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (!singleLine) return "(edit)";
  if (singleLine.length <= MAX_LABEL_LENGTH) return singleLine;
  return `${singleLine.slice(0, MAX_LABEL_LENGTH - 1).trimEnd()}…`;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

function isPathInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

async function resolveExistingAncestorRealpath(
  targetPath: string
): Promise<string | null> {
  let current = path.dirname(targetPath);
  while (true) {
    try {
      return await fs.realpath(current);
    } catch (error) {
      if (!isEnoent(error)) return null;
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }
}

async function readDiskHash(filePath: string): Promise<DiskFileHashResult> {
  try {
    const stats = await fs.lstat(filePath);
    if (stats.isSymbolicLink()) {
      return { exists: true, isSymlink: true, sha256: null };
    }
    if (!stats.isFile()) {
      return { exists: true, isSymlink: false, sha256: null };
    }
    const content = await fs.readFile(filePath);
    return { exists: true, isSymlink: false, sha256: sha256Hex(content) };
  } catch (error) {
    if (isEnoent(error)) {
      return { exists: false, isSymlink: false, sha256: null };
    }
    return { exists: true, isSymlink: false, sha256: null };
  }
}

async function writeFileAtomically(
  filePath: string,
  content: Buffer,
  mode: number
): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const suffix = randomBytes(4).toString("hex");
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${suffix}.codesathi-undo.tmp`;
  try {
    await fs.writeFile(tmpPath, content);
    await fs.chmod(tmpPath, mode).catch(() => {});
    await fs.rename(tmpPath, filePath);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => {});
    throw error;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class UndoStore {
  private readonly cwd: string;
  private readonly maxCheckpoints: number;
  private readonly maxFileBytes: number;
  private nextId = 1;
  private checkpoints: UndoCheckpoint[] = [];
  private activeTurnLabel: string | null = null;
  private activeTurnFiles = new Map<string, UndoFileEntry>();
  private pendingCaptures = new Map<string, PendingCapture>();

  constructor(options: UndoStoreOptions = {}) {
    this.cwd = path.resolve(options.cwd ?? process.cwd());
    this.maxCheckpoints = Math.max(
      1,
      options.maxCheckpoints ?? DEFAULT_MAX_CHECKPOINTS
    );
    this.maxFileBytes = Math.max(
      1024,
      options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
    );
  }

  beginTurn(label: string): void {
    if (this.activeTurnFiles.size > 0) {
      this.endTurn();
    }
    this.activeTurnLabel = truncateLabel(label);
    this.activeTurnFiles.clear();
    this.pendingCaptures.clear();
  }

  async captureBefore(
    toolUseId: string,
    toolName: string,
    toolInput: Record<string, unknown>
  ): Promise<void> {
    if (!toolUseId || !UNDO_WRITE_TOOLS.has(toolName)) return;

    const rawPath = extractTargetFilePath(toolName, toolInput);
    if (!rawPath) return;

    const filePath = path.resolve(this.cwd, rawPath);
    const key = normalizePathKey(filePath);
    const displayPath = formatDisplayPath(filePath, this.cwd);

    if (isEnvFilePath(filePath)) {
      this.pendingCaptures.set(toolUseId, {
        key,
        filePath,
        displayPath,
        toolName,
        before: null,
        skippedReason: "protected .env file",
      });
      return;
    }

    try {
      const stats = await fs.lstat(filePath);
      if (stats.isSymbolicLink()) {
        this.pendingCaptures.set(toolUseId, {
          key,
          filePath,
          displayPath,
          toolName,
          before: null,
          skippedReason: "symlink not snapshotted",
        });
        return;
      }
      if (!stats.isFile()) {
        this.pendingCaptures.set(toolUseId, {
          key,
          filePath,
          displayPath,
          toolName,
          before: null,
          skippedReason: "not a regular file",
        });
        return;
      }
      if (stats.size > this.maxFileBytes) {
        const mb = Math.round(this.maxFileBytes / (1024 * 1024));
        this.pendingCaptures.set(toolUseId, {
          key,
          filePath,
          displayPath,
          toolName,
          before: null,
          skippedReason: `exceeds ${mb} MB undo snapshot limit`,
        });
        return;
      }

      const content = await fs.readFile(filePath);
      this.pendingCaptures.set(toolUseId, {
        key,
        filePath,
        displayPath,
        toolName,
        before: {
          existed: true,
          content,
          sha256: sha256Hex(content),
          mode: stats.mode,
        },
      });
    } catch (error) {
      if (isEnoent(error)) {
        this.pendingCaptures.set(toolUseId, {
          key,
          filePath,
          displayPath,
          toolName,
          before: { existed: false },
        });
        return;
      }
      this.pendingCaptures.set(toolUseId, {
        key,
        filePath,
        displayPath,
        toolName,
        before: null,
        skippedReason: `could not read before edit: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  async commitAfter(toolUseId: string): Promise<void> {
    if (!toolUseId) return;
    const pending = this.pendingCaptures.get(toolUseId);
    if (!pending) return;
    this.pendingCaptures.delete(toolUseId);

    const existing = this.activeTurnFiles.get(pending.key);

    if (pending.before === null) {
      if (!existing) {
        this.activeTurnFiles.set(pending.key, {
          key: pending.key,
          filePath: pending.filePath,
          displayPath: pending.displayPath,
          before: null,
          afterSha256: null,
          toolName: pending.toolName,
          skippedReason: pending.skippedReason ?? "could not snapshot file",
        });
      }
      return;
    }

    const afterDisk = await readDiskHash(pending.filePath);
    const afterSha256 = afterDisk.sha256;

    if (!existing) {
      // Skip no-op tool calls where nothing actually changed on disk
      if (pending.before.existed && afterSha256 === pending.before.sha256) {
        return;
      }
      if (!pending.before.existed && !afterDisk.exists) {
        return;
      }
      this.activeTurnFiles.set(pending.key, {
        key: pending.key,
        filePath: pending.filePath,
        displayPath: pending.displayPath,
        before: pending.before,
        afterSha256,
        toolName: pending.toolName,
      });
      return;
    }

    // If an earlier edit in the same turn already captured the original state,
    // keep that earliest `before` snapshot and only advance `afterSha256`.
    if (existing.before === null) {
      return;
    }
    if (existing.before.existed && afterSha256 === existing.before.sha256) {
      // File returned to its exact pre-turn bytes — net no-op.
      this.activeTurnFiles.delete(pending.key);
      return;
    }
    if (!existing.before.existed && !afterDisk.exists) {
      // Created and then removed within the same turn — net no-op.
      this.activeTurnFiles.delete(pending.key);
      return;
    }
    existing.afterSha256 = afterSha256;
    existing.toolName = pending.toolName;
  }

  discardPending(toolUseId: string): void {
    if (!toolUseId) return;
    this.pendingCaptures.delete(toolUseId);
  }

  endTurn(): UndoCheckpoint | null {
    this.pendingCaptures.clear();
    if (this.activeTurnFiles.size === 0) {
      this.activeTurnLabel = null;
      return null;
    }

    const checkpoint: UndoCheckpoint = {
      id: this.nextId++,
      label: this.activeTurnLabel ?? "(edit)",
      createdAt: Date.now(),
      files: Array.from(this.activeTurnFiles.values()),
    };

    this.activeTurnFiles.clear();
    this.activeTurnLabel = null;
    this.checkpoints.push(checkpoint);
    if (this.checkpoints.length > this.maxCheckpoints) {
      this.checkpoints.shift();
    }

    return checkpoint;
  }

  listCheckpoints(): UndoCheckpoint[] {
    return this.checkpoints.slice().reverse();
  }

  getCheckpointCount(): number {
    return this.checkpoints.length;
  }

  peekLatest(): UndoCheckpoint | null {
    return this.checkpoints[this.checkpoints.length - 1] ?? null;
  }

  clear(): void {
    this.checkpoints = [];
    this.activeTurnFiles.clear();
    this.pendingCaptures.clear();
    this.activeTurnLabel = null;
  }

  async undoLatest(options: { force?: boolean } = {}): Promise<UndoRestoreResult | null> {
    const force = Boolean(options.force);
    const checkpoint = this.checkpoints[this.checkpoints.length - 1];
    if (!checkpoint) return null;

    const cwdReal = await fs.realpath(this.cwd).catch(() => this.cwd);

    // Phase 1: preflight every file so we can refuse atomically on conflicts.
    type PlannedAction =
      | { entry: UndoFileEntry; action: "skip"; reason: string }
      | { entry: UndoFileEntry; action: "unchanged"; reason: string }
      | { entry: UndoFileEntry; action: "conflict"; reason: string }
      | { entry: UndoFileEntry; action: "restore" }
      | { entry: UndoFileEntry; action: "delete" };

    const plans: PlannedAction[] = [];
    let hasConflicts = false;

    for (const entry of checkpoint.files) {
      if (isEnvFilePath(entry.filePath)) {
        plans.push({
          entry,
          action: "skip",
          reason: "protected .env file",
        });
        continue;
      }

      if (entry.before === null) {
        plans.push({
          entry,
          action: "skip",
          reason: entry.skippedReason ?? "no snapshot recorded",
        });
        continue;
      }

      const wasInsideCwd = isPathInside(this.cwd, entry.filePath);
      if (wasInsideCwd) {
        const ancestorReal = await resolveExistingAncestorRealpath(entry.filePath);
        if (ancestorReal !== null && !isPathInside(cwdReal, ancestorReal)) {
          plans.push({
            entry,
            action: "skip",
            reason: "parent directory resolves outside workspace",
          });
          continue;
        }
      }

      const disk = await readDiskHash(entry.filePath);
      if (disk.isSymlink) {
        plans.push({
          entry,
          action: "skip",
          reason: "path is now a symlink — refusing to modify",
        });
        continue;
      }

      if (entry.before.existed && disk.exists && disk.sha256 === entry.before.sha256) {
        plans.push({
          entry,
          action: "unchanged",
          reason: "already matches pre-edit content",
        });
        continue;
      }

      if (!entry.before.existed && !disk.exists) {
        plans.push({
          entry,
          action: "unchanged",
          reason: "already removed",
        });
        continue;
      }

      if (!force && entry.afterSha256 !== null && disk.sha256 !== entry.afterSha256) {
        hasConflicts = true;
        plans.push({
          entry,
          action: "conflict",
          reason: disk.exists
            ? "modified externally since the agent edited it"
            : "deleted externally since the agent edited it",
        });
        continue;
      }

      plans.push({
        entry,
        action: entry.before.existed ? "restore" : "delete",
      });
    }

    if (hasConflicts) {
      const files: UndoRestoreFileResult[] = plans.map((plan) => {
        if (plan.action === "skip") {
          return {
            displayPath: plan.entry.displayPath,
            filePath: plan.entry.filePath,
            status: "skipped",
            reason: plan.reason,
          };
        }
        if (plan.action === "conflict") {
          return {
            displayPath: plan.entry.displayPath,
            filePath: plan.entry.filePath,
            status: "conflict",
            reason: plan.reason,
          };
        }
        if (plan.action === "unchanged") {
          return {
            displayPath: plan.entry.displayPath,
            filePath: plan.entry.filePath,
            status: "unchanged",
            reason: plan.reason,
          };
        }
        return {
          displayPath: plan.entry.displayPath,
          filePath: plan.entry.filePath,
          status: "skipped",
          reason: "not changed because another file in this edit conflicted",
        };
      });

      return {
        checkpoint,
        files,
        remainingCheckpoints: this.checkpoints.length,
        hasConflicts: true,
        restoredCount: 0,
        deletedCount: 0,
        keptInStack: true,
      };
    }

    // Phase 2: apply restores and deletions.
    const files: UndoRestoreFileResult[] = [];
    let restoredCount = 0;
    let deletedCount = 0;
    let hadError = false;

    for (const plan of plans) {
      if (plan.action === "skip") {
        files.push({
          displayPath: plan.entry.displayPath,
          filePath: plan.entry.filePath,
          status: "skipped",
          reason: plan.reason,
        });
        continue;
      }
      if (plan.action === "unchanged") {
        files.push({
          displayPath: plan.entry.displayPath,
          filePath: plan.entry.filePath,
          status: "unchanged",
          reason: plan.reason,
        });
        continue;
      }
      if (plan.action === "restore" && plan.entry.before?.existed) {
        try {
          await writeFileAtomically(
            plan.entry.filePath,
            plan.entry.before.content,
            plan.entry.before.mode
          );
          restoredCount += 1;
          files.push({
            displayPath: plan.entry.displayPath,
            filePath: plan.entry.filePath,
            status: "restored",
          });
        } catch (error) {
          hadError = true;
          files.push({
            displayPath: plan.entry.displayPath,
            filePath: plan.entry.filePath,
            status: "error",
            reason: error instanceof Error ? error.message : String(error),
          });
        }
        continue;
      }
      if (plan.action === "delete") {
        try {
          await fs.unlink(plan.entry.filePath);
          deletedCount += 1;
          files.push({
            displayPath: plan.entry.displayPath,
            filePath: plan.entry.filePath,
            status: "deleted",
          });
        } catch (error) {
          if (isEnoent(error)) {
            files.push({
              displayPath: plan.entry.displayPath,
              filePath: plan.entry.filePath,
              status: "unchanged",
              reason: "already removed",
            });
          } else {
            hadError = true;
            files.push({
              displayPath: plan.entry.displayPath,
              filePath: plan.entry.filePath,
              status: "error",
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    }

    const keptInStack = hadError && restoredCount === 0 && deletedCount === 0;
    if (!keptInStack) {
      this.checkpoints.pop();
    }

    return {
      checkpoint,
      files,
      remainingCheckpoints: this.checkpoints.length,
      hasConflicts: false,
      restoredCount,
      deletedCount,
      keptInStack,
    };
  }
}

export function createUndoHooks(
  store: UndoStore
): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  const preHook: HookCallback = async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    if (!UNDO_WRITE_TOOLS.has(input.tool_name)) return {};
    const toolInput = isRecord(input.tool_input) ? input.tool_input : {};
    await store.captureBefore(input.tool_use_id, input.tool_name, toolInput);
    return {};
  };

  const postHook: HookCallback = async (input) => {
    if (input.hook_event_name !== "PostToolUse") return {};
    if (!UNDO_WRITE_TOOLS.has(input.tool_name)) return {};
    await store.commitAfter(input.tool_use_id);
    return {};
  };

  const failureHook: HookCallback = async (input) => {
    if (input.hook_event_name !== "PostToolUseFailure") return {};
    if (!UNDO_WRITE_TOOLS.has(input.tool_name)) return {};
    store.discardPending(input.tool_use_id);
    return {};
  };

  const matcher = "Edit|MultiEdit|Write|NotebookEdit";
  return {
    PreToolUse: [{ matcher, hooks: [preHook], onFailure: "continue" }],
    PostToolUse: [{ matcher, hooks: [postHook], onFailure: "continue" }],
    PostToolUseFailure: [{ matcher, hooks: [failureHook], onFailure: "continue" }],
  };
}

export function mergeHooks(
  ...hookSets: Array<Partial<Record<HookEvent, HookCallbackMatcher[]>> | undefined>
): Partial<Record<HookEvent, HookCallbackMatcher[]>> {
  const merged: Partial<Record<HookEvent, HookCallbackMatcher[]>> = {};
  for (const hookSet of hookSets) {
    if (!hookSet) continue;
    for (const [eventName, matchers] of Object.entries(hookSet) as Array<
      [HookEvent, HookCallbackMatcher[] | undefined]
    >) {
      if (!matchers || matchers.length === 0) continue;
      merged[eventName] = [...(merged[eventName] ?? []), ...matchers];
    }
  }
  return merged;
}

function formatCheckpointTime(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatUndoList(checkpoints: UndoCheckpoint[]): string {
  if (checkpoints.length === 0) {
    return "Nothing to undo — no file edits recorded in this session.";
  }

  const lines: string[] = [
    `Undo checkpoints (${checkpoints.length}, newest first):`,
  ];

  for (const cp of checkpoints) {
    const fileLabel = `${cp.files.length} ${cp.files.length === 1 ? "file" : "files"}`;
    lines.push(
      `  #${cp.id}  "${cp.label}" · ${fileLabel} · ${formatCheckpointTime(cp.createdAt)}`
    );
    for (const file of cp.files) {
      const action =
        file.before === null
          ? `skipped (${file.skippedReason ?? "not snapshotted"})`
          : file.before.existed
            ? "modified"
            : "created";
      lines.push(`    ${file.displayPath} (${action})`);
    }
  }

  lines.push("");
  lines.push("Run /undo to revert the newest checkpoint (or /undo --force to overwrite manual edits).");
  return lines.join("\n");
}

export function formatUndoResult(result: UndoRestoreResult): string {
  const { checkpoint, files, hasConflicts, remainingCheckpoints } = result;
  const lines: string[] = [];

  if (hasConflicts) {
    lines.push(
      `Could not undo #${checkpoint.id} ("${checkpoint.label}") — files changed outside this session:`
    );
  } else if (result.keptInStack) {
    lines.push(
      `Failed to undo #${checkpoint.id} ("${checkpoint.label}"):`
    );
  } else {
    lines.push(`Undid #${checkpoint.id} ("${checkpoint.label}"):`);
  }

  for (const file of files) {
    const suffix = file.reason ? ` (${file.reason})` : "";
    lines.push(`  ${file.status.padEnd(9)} ${file.displayPath}${suffix}`);
  }

  if (hasConflicts) {
    lines.push("");
    lines.push("Checkpoint kept. Run /undo --force to overwrite those external changes.");
  } else if (result.keptInStack) {
    lines.push("");
    lines.push("Checkpoint kept so you can retry after fixing the error.");
  } else if (remainingCheckpoints > 0) {
    const noun = remainingCheckpoints === 1 ? "checkpoint" : "checkpoints";
    lines.push("");
    lines.push(`${remainingCheckpoints} earlier ${noun} remaining — run /undo again to step back further.`);
  }

  return lines.join("\n");
}
