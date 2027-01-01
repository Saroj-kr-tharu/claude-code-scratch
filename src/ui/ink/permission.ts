import type { DiffPreview } from "../diff.js";

export type PermissionPromptChoice = "allow" | "deny" | "always";

export type PermissionPromptRequest = {
  toolName: string;
  title: string;
  preview: string;
  diff?: DiffPreview;
  signal: AbortSignal;
};

export type PermissionPromptHandler = (
  request: PermissionPromptRequest
) => Promise<PermissionPromptChoice>;




