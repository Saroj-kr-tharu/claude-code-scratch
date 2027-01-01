export type PermissionPromptChoice = "allow" | "deny" | "always";

export type PermissionPromptRequest = {
  toolName: string;
  title: string;
  preview: string;
  signal: AbortSignal;
};

export type PermissionPromptHandler = (
  request: PermissionPromptRequest
) => Promise<PermissionPromptChoice>;




