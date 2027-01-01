import { createElement as h, useState, type ReactElement } from "react";
import { Box, Text, useInput } from "ink";
import type {
  PermissionPromptChoice,
  PermissionPromptRequest,
} from "../../agent/permission.js";

export type ChatPermissionPromptProps = {
  request: PermissionPromptRequest;
  onResolve: (choice: PermissionPromptChoice) => void;
};

export function ChatPermissionPrompt({
  request,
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
    request.preview ? h(Text, { dimColor: true }, request.preview) : null,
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