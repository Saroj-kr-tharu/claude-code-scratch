import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";

export type ModelOption = {
  id: string;
  displayName: string;
  description: string;
  aliases: string[];
  resolvedModel?: string;
};

export const MODEL_PRESETS: readonly ModelOption[] = [
  {
    id: "claude-fable-5-2",
    displayName: "Fable 5.2",
    description: "Most capable model for hard bugs and complex reasoning",
    aliases: ["fable", "fable 5.2", "fable-5.2", "fable-5-2", "claude-fable-5-2"],
  },
  {
    id: "claude-opus-5-6",
    displayName: "Opus 5.6",
    description: "Strongest coding model for deep analysis and architecture",
    aliases: ["opus", "opus 5.6", "opus-5.6", "opus-5-6", "claude-opus-5-6"],
  },
  {
    id: "claude-sonnet-5-6",
    displayName: "Sonnet 5.6",
    description: "Balanced speed and capability for everyday coding",
    aliases: ["sonnet", "sonnet 5.6", "sonnet-5.6", "sonnet-5-6", "claude-sonnet-5-6"],
  },
  {
    id: "claude-haiku-5-5",
    displayName: "Haiku 5.5",
    description: "Fastest, lowest-cost model for simple questions",
    aliases: ["haiku", "haiku 5.5", "haiku-5.5", "haiku-5-5", "claude-haiku-5-5"],
  },
] as const;

const CLAUDE_MODEL_ID_PATTERN = /^claude-[a-z0-9._-]+$/i;

function normalizeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/\.+/g, "-");
}

function getFamilyAlias(value: string): string | null {
  const lower = value.trim().toLowerCase();
  if (lower === "fable" || lower.includes("fable")) return "fable";
  if (lower === "opus" || lower.includes("opus")) return "opus";
  if (lower === "sonnet" || lower.includes("sonnet")) return "sonnet";
  if (lower === "haiku" || lower.includes("haiku")) return "haiku";
  return null;
}

export function isSameModel(a: string, b: string): boolean {
  const normA = normalizeKey(a);
  const normB = normalizeKey(b);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const presetA = findPresetByValue(a);
  const presetB = findPresetByValue(b);
  if (presetA && presetB) {
    return presetA.id === presetB.id;
  }

  return false;
}

export function findPresetByValue(value: string): ModelOption | null {
  const norm = normalizeKey(value);
  if (!norm) return null;

  for (const preset of MODEL_PRESETS) {
    if (normalizeKey(preset.id) === norm) return preset;
    if (normalizeKey(preset.displayName) === norm) return preset;
    if (preset.aliases.some((alias) => normalizeKey(alias) === norm)) {
      return preset;
    }
  }

  return null;
}

export function formatModelDisplay(model: string): string {
  const trimmed = model.trim();
  if (!trimmed) return "unknown";

  const preset = findPresetByValue(trimmed);
  if (preset) {
    return preset.displayName;
  }

  return trimmed;
}

export function formatModelLabel(model: string): string {
  const trimmed = model.trim();
  if (!trimmed) return "unknown";

  const preset = findPresetByValue(trimmed);
  if (!preset) return trimmed;
  return `${preset.displayName} (${preset.id})`;
}

export function mergeAvailableModels(sdkModels: ModelInfo[] = []): ModelOption[] {
  const merged: ModelOption[] = MODEL_PRESETS.map((preset) => ({
    ...preset,
    aliases: [...preset.aliases],
  }));

  for (const info of sdkModels) {
    const rawValue = info.value?.trim();
    if (!rawValue || rawValue === "default") continue;

    const match =
      findPresetByValue(rawValue) ??
      (info.resolvedModel ? findPresetByValue(info.resolvedModel) : null) ??
      (info.displayName ? findPresetByValue(info.displayName) : null);

    if (match) {
      const target = merged.find((item) => item.id === match.id);
      if (target) {
        if (info.resolvedModel && !target.resolvedModel) {
          target.resolvedModel = info.resolvedModel;
        }
        if (info.displayName && !target.aliases.includes(info.displayName)) {
          target.aliases.push(info.displayName);
        }
        if (!target.aliases.includes(rawValue)) {
          target.aliases.push(rawValue);
        }
      }
      continue;
    }

    // Avoid duplicating a family already covered by presets unless it's a distinct version.
    const family = getFamilyAlias(rawValue);
    const hasExactId = merged.some(
      (item) => normalizeKey(item.id) === normalizeKey(info.resolvedModel ?? rawValue)
    );
    if (hasExactId) continue;

    if (!family || rawValue.includes("-")) {
      merged.push({
        id: info.resolvedModel ?? rawValue,
        displayName: info.displayName?.trim() || rawValue,
        description: info.description?.trim() || "Claude model",
        aliases: [rawValue, info.displayName ?? ""].filter(Boolean),
        resolvedModel: info.resolvedModel,
      });
    }
  }

  return merged;
}

export function resolveModelInput(
  input: string,
  availableModels: readonly ModelOption[] = MODEL_PRESETS
): ModelOption | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const norm = normalizeKey(trimmed);

  for (const model of availableModels) {
    if (normalizeKey(model.id) === norm) return model;
    if (normalizeKey(model.displayName) === norm) return model;
    if (model.resolvedModel && normalizeKey(model.resolvedModel) === norm) {
      return model;
    }
    if (model.aliases.some((alias) => normalizeKey(alias) === norm)) {
      return model;
    }
  }

  if (CLAUDE_MODEL_ID_PATTERN.test(trimmed)) {
    return {
      id: trimmed,
      displayName: formatModelDisplay(trimmed),
      description: "Custom Claude model ID",
      aliases: [trimmed],
    };
  }

  return null;
}
