import { createElement as h, type ReactElement } from "react";
import { Box, Text } from "ink";
import { formatModelLabel } from "../../agent/models.js";
import { theme } from "../theme.js";

const MASCOT_COLOR = "#D77757";
const MASCOT_LINES = [
  " ▲     ▲ ",
  " █▀███▀█ ",
  " █▄▄▼▄▄█ ",
  "   ▀ ▀   ",
];

export type ChatHeaderProps = {
  appName?: string;
  version?: string;
  model: string;
  billingLabel?: string;
  cwd: string;
  username?: string | null;
  isLoggedOut?: boolean;
};

export function ChatHeader({
  appName = "CodeSathi",
  version = "v1.0.0",
  model,
  billingLabel = "API Usage Billing",
  cwd,
  username,
  isLoggedOut = false,
}: ChatHeaderProps): ReactElement {
  const trimmedUser = username?.trim() || "";

  return h(
    Box,
    { flexDirection: "row", gap: 2, paddingBottom: 1, paddingX: 1, flexShrink: 0 },
    h(
      Box,
      { flexDirection: "column" },
      ...MASCOT_LINES.map((line, i) =>
        h(Text, { key: i, color: MASCOT_COLOR }, line)
      )
    ),
    h(
      Box,
      { flexDirection: "column" },
      h(
        Text,
        { wrap: "truncate-end" },
        h(Text, { bold: true, color: theme.text }, appName),
        " ",
        h(Text, { color: theme.muted }, version)
      ),
      h(
        Text,
        { color: theme.muted, wrap: "truncate-end" },
        `${formatModelLabel(model)} · ${billingLabel}`
      ),
      h(Text, { color: theme.muted, wrap: "truncate-end" }, cwd),
      trimmedUser
        ? h(
            Text,
            { wrap: "truncate-end" },
            h(Text, { color: theme.accent, bold: true }, trimmedUser)
          )
        : isLoggedOut
          ? h(Text, { color: theme.warning, wrap: "truncate-end" }, "Not logged in · run /login")
          : null
    )
  );
}
