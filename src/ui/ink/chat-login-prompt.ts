import { createElement as h, useState, type ReactElement } from "react";
import { Box, Text, useInput } from "ink";
import {
  getKeyringLabel,
  validateApiKey,
  validateUsername,
} from "../../config/credentials.js";
import { theme } from "../theme.js";

export type LoginCredentialsInput = {
  username: string;
  apiKey: string;
};

export type ChatLoginPromptProps = {
  initialUsername?: string | null;
  title?: string;
  allowEmptyApiKey?: boolean;
  existingKeyMask?: string;
  cols?: number;
  onSubmit: (credentials: LoginCredentialsInput) => void;
  onCancel: () => void;
};

function sanitizeInputChunk(raw: string): string {
  // Strip bracketed paste wrappers and control characters while keeping printable text.
  return raw
    .replace(/\x1b\[[0-9;]*[a-zA-Z~]/g, "")
    .replace(/[\r\n\t]/g, "");
}

export function ChatLoginPrompt({
  initialUsername,
  title = "✳ Login to CodeSathi",
  allowEmptyApiKey = false,
  existingKeyMask,
  cols = 80,
  onSubmit,
  onCancel,
}: ChatLoginPromptProps): ReactElement {
  const [step, setStep] = useState<"username" | "apiKey">("username");
  const [username, setUsername] = useState(initialUsername?.trim() ?? "");
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const storageLabel = getKeyringLabel();

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input.toLowerCase() === "c")) {
      onCancel();
      return;
    }

    if (key.ctrl || key.meta || key.upArrow || key.downArrow || key.pageUp || key.pageDown) {
      return;
    }

    if (key.return) {
      if (step === "username") {
        const check = validateUsername(username);
        if (check !== true) {
          setError(check);
          return;
        }
        setError(null);
        setStep("apiKey");
        return;
      }

      if (allowEmptyApiKey && apiKey.trim() === "") {
        setError(null);
        onSubmit({ username: username.trim(), apiKey: "" });
        return;
      }

      const check = validateApiKey(apiKey);
      if (check !== true) {
        setError(check);
        return;
      }
      setError(null);
      onSubmit({ username: username.trim(), apiKey: apiKey.trim() });
      return;
    }

    if (key.backspace || key.delete) {
      setError(null);
      if (step === "username") {
        setUsername((prev) => prev.slice(0, -1));
      } else {
        setApiKey((prev) => prev.slice(0, -1));
      }
      return;
    }

    if (!key.tab && !key.leftArrow && !key.rightArrow && input.length > 0) {
      const cleaned = sanitizeInputChunk(input);
      if (!cleaned) return;
      setError(null);
      if (step === "username") {
        setUsername((prev) => prev + cleaned);
      } else {
        setApiKey((prev) => prev + cleaned.replace(/\s+/g, ""));
      }
    }
  });

  const innerWidth = Math.max(24, cols - 6);
  const maxMaskedLen = Math.max(12, innerWidth - 22);
  const maskedKey =
    apiKey.length > maxMaskedLen
      ? `${"•".repeat(maxMaskedLen - 1)}… (${apiKey.length})`
      : "•".repeat(apiKey.length);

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
      { width: innerWidth },
      h(
        Text,
        { wrap: "truncate-end" },
        h(Text, { color: theme.accent, bold: true }, title),
        h(Text, { color: theme.muted }, `  · saves securely to ${storageLabel}`)
      )
    ),
    h(
      Box,
      { flexDirection: "row", marginTop: 1 },
      h(Text, { color: step === "username" ? theme.accent : theme.success }, step === "username" ? "❯ " : "✔ "),
      h(Text, { bold: step === "username", color: theme.text }, "Username: "),
      h(
        Text,
        { color: step === "username" ? theme.text : theme.border },
        username || (step === "username" ? "" : "(none)")
      ),
      step === "username" ? h(Text, { color: theme.accent }, "▌") : null
    ),
    step === "apiKey"
      ? h(
          Box,
          { flexDirection: "row" },
          h(Text, { color: theme.accent }, "❯ "),
          h(Text, { bold: true, color: theme.text }, "API key:  "),
          h(
            Text,
            { color: apiKey ? theme.text : theme.muted },
            maskedKey || (allowEmptyApiKey && existingKeyMask ? `(keep ${existingKeyMask})` : "")
          ),
          h(Text, { color: theme.accent }, "▌")
        )
      : null,
    error
      ? h(Box, { marginTop: 1 }, h(Text, { color: theme.error }, `✗ ${error}`))
      : null,
    h(
      Text,
      { color: theme.muted, wrap: "truncate-end" },
      step === "username"
        ? "Enter to continue · Esc to cancel"
        : allowEmptyApiKey && existingKeyMask
          ? "Leave blank to keep existing key, or paste a new key · Enter to continue · Esc to cancel"
          : "Paste or type key (hidden) · Enter to save · Esc to cancel"
    )
  );
}
