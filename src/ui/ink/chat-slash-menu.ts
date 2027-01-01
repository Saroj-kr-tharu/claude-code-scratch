import { createElement as h, type ReactElement } from "react";
import { Box, Text } from "ink";
import { SLASH_COMMANDS } from "../../config/constants.js";

export const MAX_VISIBLE_SLASH_COMMANDS = 5;

export type SlashCommandItem = (typeof SLASH_COMMANDS)[number];

export function shouldShowSlashMenu(draft: string): boolean {
  return /^\/[^\s]*$/.test(draft);
}

export function getSlashCommandBase(command: string): string {
  return command.trim().split(/\s+/)[0] ?? command.trim();
}

export function commandHasArg(command: string): boolean {
  const parts = command.trim().split(/\s+/);
  return parts.length > 1;
}

export function commandRequiresArg(command: string): boolean {
  const parts = command.trim().split(/\s+/);
  if (parts.length < 2) return false;
  return parts.slice(1).some((part) => !part.startsWith("["));
}

export function filterSlashCommands(
  draft: string,
  commands: readonly SlashCommandItem[] = SLASH_COMMANDS
): SlashCommandItem[] {
  if (!shouldShowSlashMenu(draft)) return [];

  const query = draft.slice(1).toLowerCase();
  if (query.length === 0) {
    return commands.slice();
  }

  const ranked: Array<{ item: SlashCommandItem; tier: number; index: number }> = [];
  for (let i = 0; i < commands.length; i++) {
    const item = commands[i]!;
    const name = getSlashCommandBase(item.command).slice(1).toLowerCase();
    const desc = item.description.toLowerCase();

    let tier = -1;
    if (name.startsWith(query)) {
      tier = 0;
    } else if (query.length >= 2 && name.includes(query)) {
      tier = 1;
    } else if (query.length >= 2 && desc.includes(query)) {
      tier = 2;
    }

    if (tier !== -1) {
      ranked.push({ item, tier, index: i });
    }
  }

  ranked.sort((a, b) => a.tier - b.tier || a.index - b.index);
  return ranked.map((entry) => entry.item);
}

export function getSlashMenuWindowStart(params: {
  selected: number;
  currentWindowStart: number;
  total: number;
  maxVisible?: number;
}): number {
  const {
    selected,
    currentWindowStart,
    total,
    maxVisible = MAX_VISIBLE_SLASH_COMMANDS,
  } = params;

  if (total <= maxVisible) return 0;

  let nextStart = Math.max(0, Math.min(currentWindowStart, total - maxVisible));
  if (selected < nextStart) {
    nextStart = selected;
  } else if (selected >= nextStart + maxVisible) {
    nextStart = selected - maxVisible + 1;
  }
  return Math.max(0, Math.min(nextStart, total - maxVisible));
}

export type ChatSlashMenuProps = {
  commands: readonly SlashCommandItem[];
  selectedIndex: number;
  windowStart: number;
  cols: number;
  maxVisible?: number;
};

export function ChatSlashMenu({
  commands,
  selectedIndex,
  windowStart,
  cols,
  maxVisible = MAX_VISIBLE_SLASH_COMMANDS,
}: ChatSlashMenuProps): ReactElement | null {
  if (commands.length === 0) return null;

  const safeSelected = Math.max(0, Math.min(selectedIndex, commands.length - 1));
  const safeStart = getSlashMenuWindowStart({
    selected: safeSelected,
    currentWindowStart: windowStart,
    total: commands.length,
    maxVisible,
  });
  const visible = commands.slice(safeStart, safeStart + maxVisible);

  const longestCommand = commands.reduce(
    (max, item) => Math.max(max, item.command.length),
    0
  );
  const commandColWidth = Math.min(26, Math.max(14, longestCommand + 4));
  const innerWidth = Math.max(20, cols - 5);
  const narrow = cols < 56;

  return h(
    Box,
    {
      flexDirection: "column",
      flexShrink: 0,
      width: cols,
      paddingLeft: 3,
      paddingRight: 2,
    },
    ...visible.map((item, offset) => {
      const idx = safeStart + offset;
      const active = idx === safeSelected;
      const pointer = active ? "❯ " : "  ";

      if (narrow) {
        return h(
          Box,
          { key: item.command, width: innerWidth, flexShrink: 0 },
          h(
            Text,
            { wrap: "truncate-end" },
            h(Text, { color: active ? "cyan" : undefined }, pointer),
            h(
              Text,
              {
                bold: active,
                color: active ? "cyan" : undefined,
                dimColor: !active,
              },
              item.command
            )
          )
        );
      }

      const paddedCommand = item.command.padEnd(commandColWidth);
      return h(
        Box,
        { key: item.command, width: innerWidth, flexShrink: 0 },
        h(
          Text,
          { wrap: "truncate-end" },
          h(Text, { color: active ? "cyan" : undefined }, pointer),
          h(
            Text,
            {
              bold: active,
              color: active ? "cyan" : undefined,
              dimColor: !active,
            },
            paddedCommand
          ),
          h(
            Text,
            {
              color: active ? "white" : undefined,
              dimColor: !active,
            },
            item.description
          )
        )
      );
    })
  );
}
