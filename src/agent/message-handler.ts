import type {
  EffortLevel,
  ModelUsage,
  SDKMessage,
  SDKStatus,
} from "@anthropic-ai/claude-agent-sdk";
import { fmt, truncateLines } from "../ui/format.js";
import { startSpinner, stopSpinner } from "../ui/spinner.js";

export type MesageHandlerOptions = {
  verbose?: boolean;
};

export type ToolCallInfo = {
  id: string;
  name: string;
  input: Record<string, unknown>;
};

export type ToolResultInfo = {
  toolUseId: string;
  content: string;
  isError: boolean;
};

export type ParsedSdkEvent =
  | { type: "init"; model: string; sessionId: string; effort?: EffortLevel | null }
  | {
      type: "compact";
      trigger: "manual" | "auto";
      preTokens: number;
      postTokens?: number;
      durationMs?: number;
    }
  | {
      type: "status";
      status: SDKStatus;
      compactResult?: "success" | "failed";
      compactError?: string;
    }
  | { type: "local_command_output"; content: string }
  | { type: "stream_message_start"; isSubagent: boolean }
  | { type: "stream_text_delta"; text: string; isSubagent: boolean }
  | {
      type: "stream_tool_start";
      index: number;
      id: string;
      name: string;
      isSubagent: boolean;
    }
  | {
      type: "stream_tool_input_delta";
      index: number;
      partialJson: string;
      isSubagent: boolean;
    }
  | { type: "stream_tool_stop"; index: number; isSubagent: boolean }
  | { type: "stream_message_stop"; isSubagent: boolean }
  | {
      type: "assistant";
      text: string;
      tools: ToolCallInfo[];
      isSubagent: boolean;
    }
  | { type: "tool_results"; results: ToolResultInfo[]; isSubagent: boolean }
  | {
      type: "result";
      ok: boolean;
      subtype: string;
      text: string;
      numTurns: number;
      costUsd: number;
      durationMs: number;
      durationApiMs: number;
      modelUsage: Record<string, ModelUsage>;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function contentToString(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) {
    if (content === null || content === undefined) return "";
    if (isRecord(content)) return JSON.stringify(content, null, 2);
    return String(content);
  }

  return content
    .map((block) => {
      if (typeof block === "string") return block;
      if (!isRecord(block)) return "";

      if (block.type === "text" && typeof block.text === "string") {
        return block.text;
      }
      if (block.type === "image") {
        return "[image]";
      }
      if (block.type === "document") {
        return "[document]";
      }
      if (block.type === "tool_use" && typeof block.name === "string") {
        return `[tool: ${block.name}]`;
      }
      if (block.type === "tool_result") {
        return contentToString(block.content);
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function extractTextOnly(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : String(content);

  return content
    .map((block) => {
      if (!isRecord(block)) return "";
      if (block.type === "text" && typeof block.text === "string") {
        return block.text;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function extractToolCalls(content: unknown): ToolCallInfo[] {
  if (!Array.isArray(content)) return [];

  const tools: ToolCallInfo[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block.type === "tool_use" && typeof block.name === "string") {
      tools.push({
        id: typeof block.id === "string" ? block.id : "",
        name: block.name,
        input: isRecord(block.input) ? block.input : {},
      });
    }
  }
  return tools;
}

function formatFallbackResult(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function extractToolResults(
  content: unknown,
  fallbackToolUseResult?: unknown
): ToolResultInfo[] {
  if (!Array.isArray(content)) return [];

  const rawBlocks = content.filter(
    (block): block is Record<string, unknown> =>
      isRecord(block) && block.type === "tool_result"
  );

  return rawBlocks.map((block) => {
    const toolUseId =
      typeof block.tool_use_id === "string" ? block.tool_use_id : "";
    const isError = Boolean(block.is_error);
    let text = contentToString(block.content).trim();
    if (!text && rawBlocks.length === 1 && fallbackToolUseResult !== undefined) {
      text = formatFallbackResult(fallbackToolUseResult).trim();
    }
    return {
      toolUseId,
      content: truncateLines(text, 12, 600),
      isError,
    };
  });
}

export function formatToolInput(
  toolName: string,
  input: Record<string, unknown>
): string {
  if (Object.keys(input).length === 0) return "";

  if (toolName === "Bash") {
    return `$ ${String(input.command ?? "")}`;
  }
  if (toolName === "PowerShell") {
    return `PS> ${String(input.command ?? "")}`;
  }
  if (toolName === "Read") {
    const file = String(input.file_path ?? "");
    const parts: string[] = [];
    if (typeof input.offset === "number") parts.push(`offset ${input.offset}`);
    if (typeof input.limit === "number") parts.push(`limit ${input.limit}`);
    return parts.length > 0 ? `${file} (${parts.join(", ")})` : file;
  }
  if (toolName === "Edit") {
    const file = String(input.file_path ?? "");
    const oldStr = truncateLines(String(input.old_string ?? ""), 4, 200);
    const newStr = truncateLines(String(input.new_string ?? ""), 4, 200);
    const lines = [file];
    if (oldStr) lines.push(...oldStr.split("\n").map((l) => `- ${l}`));
    if (newStr) lines.push(...newStr.split("\n").map((l) => `+ ${l}`));
    return truncateLines(lines.join("\n"), 10, 500);
  }
  if (toolName === "MultiEdit") {
    const file = String(input.file_path ?? "");
    const edits = Array.isArray(input.edits) ? input.edits : [];
    const lines = [`${file} (${edits.length} edit${edits.length === 1 ? "" : "s"})`];
    const first = isRecord(edits[0]) ? edits[0] : null;
    if (first) {
      const oldStr = truncateLines(String(first.old_string ?? ""), 2, 120);
      const newStr = truncateLines(String(first.new_string ?? ""), 2, 120);
      if (oldStr) lines.push(...oldStr.split("\n").map((l) => `- ${l}`));
      if (newStr) lines.push(...newStr.split("\n").map((l) => `+ ${l}`));
    }
    return truncateLines(lines.join("\n"), 10, 500);
  }
  if (toolName === "Write") {
    const file = String(input.file_path ?? "");
    const content = typeof input.content === "string" ? input.content : "";
    const lineCount = content ? content.split(/\r?\n/).length : 0;
    const preview = truncateLines(content, 5, 240);
    return preview
      ? `${file} (${lineCount} lines)\n${preview}`
      : `${file} (${lineCount} lines)`;
  }
  if (toolName === "Glob") {
    const pattern = String(input.pattern ?? "");
    const path = typeof input.path === "string" ? input.path : "";
    return path ? `${pattern} in ${path}` : pattern;
  }
  if (toolName === "Grep") {
    const pattern = String(input.pattern ?? "");
    const extras: string[] = [];
    if (typeof input.path === "string") extras.push(`in ${input.path}`);
    if (typeof input.glob === "string") extras.push(`glob: ${input.glob}`);
    return extras.length > 0 ? `${pattern} (${extras.join(", ")})` : pattern;
  }
  if (toolName === "WebSearch") {
    return String(input.query ?? "");
  }
  if (toolName === "WebFetch") {
    const url = String(input.url ?? "");
    const prompt = typeof input.prompt === "string" ? input.prompt : "";
    return prompt ? `${url}\n${truncateLines(prompt, 3, 180)}` : url;
  }

  try {
    return truncateLines(JSON.stringify(input, null, 2), 10, 500);
  } catch {
    return truncateLines(String(input), 10, 500);
  }
}

export function formatPartialToolInput(
  toolName: string,
  rawJson: string
): string {
  const trimmed = rawJson.trim();
  if (!trimmed) return "";

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (isRecord(parsed)) {
      return formatToolInput(toolName, parsed);
    }
  } catch {
    // Still streaming incomplete JSON — show raw partial snippet below.
  }

  return truncateLines(trimmed, 6, 300);
}

function indentBlock(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

export function formatCompactBoundaryMessage(
  event: Extract<ParsedSdkEvent, { type: "compact" }>
): string {
  const label =
    event.trigger === "auto" ? "Context auto-compacted" : "Context compacted";
  const details: string[] = [];

  if (event.preTokens > 0 && event.postTokens !== undefined && event.postTokens >= 0) {
    const pre = event.preTokens.toLocaleString("en-US");
    const post = event.postTokens.toLocaleString("en-US");
    if (event.postTokens < event.preTokens) {
      const pct = Math.round(
        ((event.preTokens - event.postTokens) / event.preTokens) * 100
      );
      details.push(`${pre} → ${post} tokens (-${pct}%)`);
    } else {
      details.push(`${pre} → ${post} tokens`);
    }
  } else if (event.preTokens > 0) {
    details.push(
      `${event.preTokens.toLocaleString("en-US")} tokens before compaction`
    );
  }

  if (typeof event.durationMs === "number" && event.durationMs > 0) {
    details.push(`${(event.durationMs / 1000).toFixed(1)}s`);
  }

  if (details.length === 0) {
    return `${label} — older history summarized. Re-read files if exact details are needed.`;
  }

  return `${label} — ${details.join(" · ")}. Older history summarized — re-read files if exact details are needed.`;
}

export function stripLocalCommandTags(content: string): string {
  return content
    .replace(/<\/?local-command-(?:stdout|stderr)>/gi, "")
    .trim();
}

export function createMessageHandler(options: MesageHandlerOptions = {}) {
  const { verbose = false } = options;

  let streamingTextActive = false;
  let streamedTextInMessage = false;
  let sawAnyTextInTurn = false;
  const toolNamesById = new Map<string, string>();

  const flushStreamLine = () => {
    if (streamingTextActive) {
      process.stdout.write("\n");
      streamingTextActive = false;
    }
  };

  const resetTurn = () => {
    streamingTextActive = false;
    streamedTextInMessage = false;
    sawAnyTextInTurn = false;
    toolNamesById.clear();
  };

  return function handle(message: SDKMessage): void {
    if (verbose && message.type !== "stream_event") {
      flushStreamLine();
      console.log(fmt.dim(`[${message.type}]`));
    }

    const event = parseSdkMessage(message);
    if (!event) return;

    switch (event.type) {
      case "init": {
        resetTurn();
        startSpinner("Thinking...");
        console.log(
          fmt.system(
            `Session started . model: ${event.model} . id : ${event.sessionId.slice(0, 8)}...`
          )
        );
        break;
      }

      case "compact": {
        flushStreamLine();
        console.log(fmt.system(formatCompactBoundaryMessage(event)));
        break;
      }

      case "status": {
        if (event.status === "compacting") {
          flushStreamLine();
          console.log(
            fmt.system("Compacting conversation — summarizing older history…")
          );
        } else if (event.compactResult === "failed") {
          flushStreamLine();
          const detail = event.compactError
            ? `Compaction failed: ${event.compactError}`
            : "Compaction failed — conversation history was kept.";
          console.log(fmt.error(detail));
        }
        break;
      }

      case "stream_text_delta": {
        if (event.isSubagent) break;
        stopSpinner();
        process.stdout.write(fmt.assistant(event.text));
        streamingTextActive = true;
        streamedTextInMessage = true;
        sawAnyTextInTurn = true;
        break;
      }

      case "stream_message_stop": {
        if (event.isSubagent) break;
        flushStreamLine();
        break;
      }

      case "assistant": {
        if (event.isSubagent) {
          for (const tool of event.tools) {
            if (tool.id) toolNamesById.set(tool.id, tool.name);
            flushStreamLine();
            stopSpinner();
            console.log(fmt.tool(`  → [subagent] ${tool.name}`));
            const formatted = formatToolInput(tool.name, tool.input);
            if (formatted) {
              console.log(fmt.dim(indentBlock(formatted, "      ")));
            }
          }
          break;
        }

        flushStreamLine();
        if (!streamedTextInMessage && event.text) {
          stopSpinner();
          console.log(fmt.assistant(event.text));
          sawAnyTextInTurn = true;
        }

        for (const tool of event.tools) {
          if (tool.id) toolNamesById.set(tool.id, tool.name);
          stopSpinner();
          console.log(fmt.tool(` → ${tool.name}`));
          const formatted = formatToolInput(tool.name, tool.input);
          if (formatted) {
            console.log(fmt.dim(indentBlock(formatted, "   in  ")));
          }
        }

        streamedTextInMessage = false;
        break;
      }

      case "tool_results": {
        flushStreamLine();
        stopSpinner();
        for (const res of event.results) {
          const toolName = toolNamesById.get(res.toolUseId) ?? "tool";
          const body = res.content || "(no output)";
          if (res.isError) {
            console.log(fmt.error(` ✗ ${toolName}`));
            console.log(fmt.error(indentBlock(body, "   err ")));
          } else {
            console.log(fmt.toolResult(` ← ${toolName}`));
            console.log(fmt.toolResult(indentBlock(body, "   out ")));
          }
        }
        break;
      }

      case "result": {
        flushStreamLine();
        stopSpinner();
        if (event.ok) {
          if (!sawAnyTextInTurn && event.text) {
            console.log(fmt.sucess("\n" + event.text));
          }
          console.log(
            fmt.dim(
              `Done . ${event.numTurns} turns . $${event.costUsd.toFixed(4)}`
            )
          );
        } else {
          console.log(fmt.error(`Stopped: ${event.subtype}`));
          console.log(
            fmt.dim(`${event.numTurns} turns . $${event.costUsd.toFixed(4)}`)
          );
        }
        resetTurn();
        break;
      }

      default:
        break;
    }
  };
}

let defaultHandler: ((message: SDKMessage) => void) | null = null;
let defaultHandlerVerbose: boolean | undefined;

export function handleMessage(
  message: SDKMessage,
  options: MesageHandlerOptions = {}
) {
  const verbose = options.verbose ?? false;
  if (!defaultHandler || defaultHandlerVerbose !== verbose) {
    defaultHandler = createMessageHandler({ verbose });
    defaultHandlerVerbose = verbose;
  }
  defaultHandler(message);
}

export function parseSdkMessage(message: SDKMessage): ParsedSdkEvent | null {
  switch (message.type) {
    case "system": {
      if (message.subtype === "init") {
        return {
          type: "init",
          model: message.model,
          sessionId: message.session_id,
          effort: message.effort,
        };
      }
      if (message.subtype === "compact_boundary") {
        const meta = message.compact_metadata;
        return {
          type: "compact",
          trigger: meta.trigger,
          preTokens: meta.pre_tokens,
          postTokens: meta.post_tokens,
          durationMs: meta.duration_ms,
        };
      }
      if (message.subtype === "status") {
        return {
          type: "status",
          status: message.status,
          compactResult: message.compact_result,
          compactError: message.compact_error,
        };
      }
      if (message.subtype === "local_command_output") {
        const cleaned = stripLocalCommandTags(message.content);
        if (!cleaned) return null;
        return { type: "local_command_output", content: cleaned };
      }
      return null;
    }
    case "stream_event": {
      const isSubagent = message.parent_tool_use_id !== null;
      const ev = message.event as unknown as Record<string, unknown>;
      const evType = ev.type;

      if (evType === "message_start") {
        return { type: "stream_message_start", isSubagent };
      }
      if (evType === "message_stop") {
        return { type: "stream_message_stop", isSubagent };
      }
      if (evType === "content_block_start") {
        const block = isRecord(ev.content_block) ? ev.content_block : null;
        if (
          block &&
          block.type === "tool_use" &&
          typeof block.name === "string"
        ) {
          return {
            type: "stream_tool_start",
            index: typeof ev.index === "number" ? ev.index : -1,
            id: typeof block.id === "string" ? block.id : "",
            name: block.name,
            isSubagent,
          };
        }
        return null;
      }
      if (evType === "content_block_delta") {
        const delta = isRecord(ev.delta) ? ev.delta : null;
        if (!delta) return null;
        if (delta.type === "text_delta" && typeof delta.text === "string") {
          return {
            type: "stream_text_delta",
            text: delta.text,
            isSubagent,
          };
        }
        if (
          delta.type === "input_json_delta" &&
          typeof delta.partial_json === "string"
        ) {
          return {
            type: "stream_tool_input_delta",
            index: typeof ev.index === "number" ? ev.index : -1,
            partialJson: delta.partial_json,
            isSubagent,
          };
        }
        return null;
      }
      if (evType === "content_block_stop") {
        return {
          type: "stream_tool_stop",
          index: typeof ev.index === "number" ? ev.index : -1,
          isSubagent,
        };
      }
      return null;
    }
    case "assistant": {
      const content = message.message.content;
      const text = extractTextOnly(content).trim();
      const tools = extractToolCalls(content);
      if (!text && tools.length === 0) return null;
      return {
        type: "assistant",
        text,
        tools,
        isSubagent: message.parent_tool_use_id !== null,
      };
    }
    case "user": {
      const results = extractToolResults(
        message.message?.content,
        message.tool_use_result
      );
      if (results.length === 0) return null;
      return {
        type: "tool_results",
        results,
        isSubagent: message.parent_tool_use_id !== null,
      };
    }
    case "result": {
      return {
        type: "result",
        ok: message.subtype === "success",
        subtype: message.subtype,
        text: message.subtype === "success" ? (message.result?.trim() ?? "") : "",
        numTurns: message.num_turns,
        costUsd: message.total_cost_usd,
        durationMs: message.duration_ms ?? 0,
        durationApiMs: message.duration_api_ms ?? 0,
        modelUsage: message.modelUsage ?? {},
      };
    }
    default:
      return null;
  }
}