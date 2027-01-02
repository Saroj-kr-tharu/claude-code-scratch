import {
  createElement as h,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { Box, render, useApp, useInput, useWindowSize } from "ink";
import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import type { CliMode } from "../../agent/modes.js";
import type { ModelOption } from "../../agent/models.js";
import type { SavedSessionSummary } from "../../agent/session-store.js";
import type {
  PermissionPromptChoice,
  PermissionPromptRequest,
} from "./permission.js";
import { ChatEffortPicker } from "./chat-effort-picker.js";
import { ChatHeader } from "./chat-header.js";
import {
  ChatLoginPrompt,
  type LoginCredentialsInput,
} from "./chat-login-prompt.js";
import { ChatMessages, type ChatEntry } from "./chat-messages.js";
import { ChatModePicker } from "./chat-mode-picker.js";
import { ChatModelPicker } from "./chat-model-picker.js";
import { ChatPermissionPrompt } from "./chat-permission-prompt.js";
import { ChatPrompt } from "./chat-prompt.js";
import { ChatResumePicker } from "./chat-resume-picker.js";
import { ChatThemePicker } from "./chat-theme-picker.js";
import { getThemeName, setTheme as setActiveTheme, theme, type ThemeName } from "../theme.js";
import {
  commandHasArg,
  commandRequiresArg,
  filterSlashCommands,
  getSlashCommandBase,
  getSlashMenuWindowStart,
  MAX_VISIBLE_SLASH_COMMANDS,
} from "./chat-slash-menu.js";

const WHEEL_SCROLL_LINES = 3;

export type ResumePickerState = {
  sessions: SavedSessionSummary[];
  currentSessionId?: string;
};

export type ModePickerState = {
  modes: readonly CliMode[];
  currentMode: CliMode;
};

export type ModelPickerState = {
  models: ModelOption[];
  currentModel: string;
};

export type EffortPickerState = {
  levels: readonly EffortLevel[];
  currentEffort: EffortLevel;
  modelLabel?: string;
};

export type ThemePickerState = {
  themes: readonly ThemeName[];
  currentTheme: ThemeName;
};

export type LoginPromptOptions = {
  title?: string;
  allowEmptyApiKey?: boolean;
  existingKeyMask?: string;
};

export type LoginPromptState = {
  initialUsername: string | null;
  title?: string;
  allowEmptyApiKey?: boolean;
  existingKeyMask?: string;
};

export type ChatUiState = {
  entries: ChatEntry[];
  mode: CliMode;
  model: string;
  effort: EffortLevel;
  theme: ThemeName;
  cwd: string;
  username: string | null;
  isLoggedOut: boolean;
  isRunning: boolean;
  isInterrupting: boolean;
  queuedPrompts: string[];
  turnStartedAt: number | null;
  lastTurnSummary: string | null;
  pendingPermission: PermissionPromptRequest | null;
  resumePicker: ResumePickerState | null;
  modePicker: ModePickerState | null;
  modelPicker: ModelPickerState | null;
  effortPicker: EffortPickerState | null;
  themePicker: ThemePickerState | null;
  loginPrompt: LoginPromptState | null;
  sessionVersion: number;
};

export type ChatUiController = {
  getState: () => ChatUiState;
  subscribe: (listener: (state: ChatUiState) => void) => () => void;
  setState: (updater: (prev: ChatUiState) => ChatUiState) => void;
  appendEntry: (
    entry: {
      [K in ChatEntry["kind"]]: Omit<Extract<ChatEntry, { kind: K }>, "id">;
    }[ChatEntry["kind"]]
  ) => string;
  updateEntry: (id: string, updater: (prev: ChatEntry) => ChatEntry) => void;
  restoreSession: (snapshot: {
    entries: ChatEntry[];
    mode: CliMode;
    model: string;
    effort?: EffortLevel;
    lastTurnSummary: string | null;
  }) => void;
  setMode: (mode: CliMode) => void;
  setModel: (model: string) => void;
  setEffort: (effort: EffortLevel) => void;
  setTheme: (theme: ThemeName) => void;
  setUsername: (username: string | null) => void;
  setLoggedOut: (isLoggedOut: boolean) => void;
  setInterrupting: (interrupting: boolean) => void;
  setQueuedPrompts: (prompts: string[]) => void;
  startTurn: () => void;
  finishTurn: (summary?: string) => void;
  requestPermission: (
    request: PermissionPromptRequest
  ) => Promise<PermissionPromptChoice>;
  resolvePermission: (choice: PermissionPromptChoice) => void;
  requestResumeSelection: (
    sessions: SavedSessionSummary[],
    currentSessionId?: string
  ) => Promise<SavedSessionSummary | null>;
  resolveResumeSelection: (session: SavedSessionSummary | null) => void;
  requestModeSelection: (
    modes: readonly CliMode[],
    currentMode: CliMode
  ) => Promise<CliMode | null>;
  resolveModeSelection: (mode: CliMode | null) => void;
  requestModelSelection: (
    models: ModelOption[],
    currentModel: string
  ) => Promise<ModelOption | null>;
  resolveModelSelection: (model: ModelOption | null) => void;
  requestEffortSelection: (
    levels: readonly EffortLevel[],
    currentEffort: EffortLevel,
    modelLabel?: string
  ) => Promise<EffortLevel | null>;
  resolveEffortSelection: (effort: EffortLevel | null) => void;
  requestThemeSelection: (
    themes: readonly ThemeName[],
    currentTheme: ThemeName
  ) => Promise<ThemeName | null>;
  resolveThemeSelection: (theme: ThemeName | null) => void;
  requestLogin: (
    initialUsername?: string | null,
    options?: LoginPromptOptions
  ) => Promise<LoginCredentialsInput | null>;
  resolveLogin: (credentials: LoginCredentialsInput | null) => void;
  exit: () => void;
};

export function createChatController(initial: {
  mode: CliMode;
  model: string;
  effort: EffortLevel;
  theme?: ThemeName;
  cwd?: string;
  username?: string | null;
}): ChatUiController {
  let nextId = 1;
  let state: ChatUiState = {
    entries: [],
    mode: initial.mode,
    model: initial.model,
    effort: initial.effort,
    theme: initial.theme ?? getThemeName(),
    cwd: initial.cwd ?? process.cwd(),
    username: initial.username ?? null,
    isLoggedOut: false,
    isRunning: false,
    isInterrupting: false,
    queuedPrompts: [],
    turnStartedAt: null,
    lastTurnSummary: null,
    pendingPermission: null,
    resumePicker: null,
    modePicker: null,
    modelPicker: null,
    effortPicker: null,
    themePicker: null,
    loginPrompt: null,
    sessionVersion: 0,
  };

  const listeners = new Set<(next: ChatUiState) => void>();
  let permissionResolver: ((choice: PermissionPromptChoice) => void) | null = null;
  let resumeResolver: ((session: SavedSessionSummary | null) => void) | null = null;
  let modeResolver: ((mode: CliMode | null) => void) | null = null;
  let modelResolver: ((model: ModelOption | null) => void) | null = null;
  let effortResolver: ((effort: EffortLevel | null) => void) | null = null;
  let themeResolver: ((theme: ThemeName | null) => void) | null = null;
  let loginResolver: ((credentials: LoginCredentialsInput | null) => void) | null = null;
  let cleanupPermissionAbort: (() => void) | null = null;
  let exitHandler: (() => void) | null = null;

  const emit = () => {
    for (const listener of listeners) listener(state);
  };

  const setState = (updater: (prev: ChatUiState) => ChatUiState) => {
    state = updater(state);
    emit();
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setState,
    appendEntry: (entry) => {
      const id = String(nextId++);
      setState((prev) => ({
        ...prev,
        entries: [...prev.entries, { ...entry, id } as ChatEntry],
      }));
      return id;
    },
    updateEntry: (id, updater) => {
      setState((prev) => {
        const idx = prev.entries.findIndex((e) => e.id === id);
        if (idx === -1) return prev;
        const current = prev.entries[idx]!;
        const updated = updater(current);
        if (updated === current) return prev;
        const nextEntries = prev.entries.slice();
        nextEntries[idx] = updated;
        return { ...prev, entries: nextEntries };
      });
    },
    restoreSession: (snapshot) => {
      let maxNumericId = 0;
      for (const entry of snapshot.entries) {
        const parsed = Number.parseInt(entry.id, 10);
        if (Number.isFinite(parsed) && parsed > maxNumericId) {
          maxNumericId = parsed;
        }
      }
      nextId = Math.max(nextId, maxNumericId + 1);
      setState((prev) => ({
        ...prev,
        entries: snapshot.entries,
        mode: snapshot.mode,
        model: snapshot.model,
        effort: snapshot.effort ?? prev.effort,
        lastTurnSummary: snapshot.lastTurnSummary,
        isRunning: false,
        isInterrupting: false,
        queuedPrompts: [],
        turnStartedAt: null,
        sessionVersion: prev.sessionVersion + 1,
      }));
    },
    setMode: (mode) => setState((prev) => ({ ...prev, mode })),
    setModel: (model) => setState((prev) => ({ ...prev, model })),
    setEffort: (effort) => setState((prev) => ({ ...prev, effort })),
    setTheme: (theme) => setState((prev) => ({ ...prev, theme })),
    setUsername: (username) => setState((prev) => ({ ...prev, username })),
    setLoggedOut: (isLoggedOut) => setState((prev) => ({ ...prev, isLoggedOut })),
    setInterrupting: (isInterrupting) =>
      setState((prev) =>
        prev.isInterrupting === isInterrupting ? prev : { ...prev, isInterrupting }
      ),
    setQueuedPrompts: (prompts) =>
      setState((prev) =>
        prev.queuedPrompts.length === prompts.length &&
        prev.queuedPrompts.every((p, idx) => p === prompts[idx])
          ? prev
          : { ...prev, queuedPrompts: prompts.slice() }
      ),
    startTurn: () =>
      setState((prev) => ({
        ...prev,
        isRunning: true,
        isInterrupting: false,
        turnStartedAt: Date.now(),
      })),
    finishTurn: (summary) =>
      setState((prev) => ({
        ...prev,
        isRunning: false,
        isInterrupting: false,
        queuedPrompts: [],
        turnStartedAt: null,
        lastTurnSummary: summary ?? prev.lastTurnSummary,
      })),
    requestPermission: (request) =>
      new Promise<PermissionPromptChoice>((resolve) => {
        if (request.signal.aborted) {
          resolve("deny");
          return;
        }
        cleanupPermissionAbort?.();
        permissionResolver = resolve;
        const onAbort = () => {
          cleanupPermissionAbort = null;
          const pendingResolve = permissionResolver;
          permissionResolver = null;
          setState((prev) =>
            prev.pendingPermission === request
              ? { ...prev, pendingPermission: null }
              : prev
          );
          pendingResolve?.("deny");
        };
        request.signal.addEventListener("abort", onAbort, { once: true });
        cleanupPermissionAbort = () => {
          request.signal.removeEventListener("abort", onAbort);
        };
        setState((prev) => ({ ...prev, pendingPermission: request }));
      }),
    resolvePermission: (choice) => {
      cleanupPermissionAbort?.();
      cleanupPermissionAbort = null;
      const resolve = permissionResolver;
      permissionResolver = null;
      setState((prev) =>
        prev.pendingPermission === null ? prev : { ...prev, pendingPermission: null }
      );
      resolve?.(choice);
    },
    requestResumeSelection: (sessions, currentSessionId) =>
      new Promise<SavedSessionSummary | null>((resolve) => {
        if (resumeResolver) {
          const previous = resumeResolver;
          resumeResolver = null;
          previous(null);
        }
        resumeResolver = resolve;
        setState((prev) => ({
          ...prev,
          resumePicker: { sessions, currentSessionId },
        }));
      }),
    resolveResumeSelection: (session) => {
      const resolve = resumeResolver;
      resumeResolver = null;
      setState((prev) =>
        prev.resumePicker === null ? prev : { ...prev, resumePicker: null }
      );
      resolve?.(session);
    },
    requestModeSelection: (modes, currentMode) =>
      new Promise<CliMode | null>((resolve) => {
        if (modeResolver) {
          const previous = modeResolver;
          modeResolver = null;
          previous(null);
        }
        modeResolver = resolve;
        setState((prev) => ({
          ...prev,
          modePicker: { modes, currentMode },
        }));
      }),
    resolveModeSelection: (mode) => {
      const resolve = modeResolver;
      modeResolver = null;
      setState((prev) =>
        prev.modePicker === null ? prev : { ...prev, modePicker: null }
      );
      resolve?.(mode);
    },
    requestModelSelection: (models, currentModel) =>
      new Promise<ModelOption | null>((resolve) => {
        if (modelResolver) {
          const previous = modelResolver;
          modelResolver = null;
          previous(null);
        }
        modelResolver = resolve;
        setState((prev) => ({
          ...prev,
          modelPicker: { models, currentModel },
        }));
      }),
    resolveModelSelection: (model) => {
      const resolve = modelResolver;
      modelResolver = null;
      setState((prev) =>
        prev.modelPicker === null ? prev : { ...prev, modelPicker: null }
      );
      resolve?.(model);
    },
    requestEffortSelection: (levels, currentEffort, modelLabel) =>
      new Promise<EffortLevel | null>((resolve) => {
        if (effortResolver) {
          const previous = effortResolver;
          effortResolver = null;
          previous(null);
        }
        effortResolver = resolve;
        setState((prev) => ({
          ...prev,
          effortPicker: { levels, currentEffort, modelLabel },
        }));
      }),
    resolveEffortSelection: (effort) => {
      const resolve = effortResolver;
      effortResolver = null;
      setState((prev) =>
        prev.effortPicker === null ? prev : { ...prev, effortPicker: null }
      );
      resolve?.(effort);
    },
    requestThemeSelection: (themes, currentTheme) =>
      new Promise<ThemeName | null>((resolve) => {
        if (themeResolver) {
          const previous = themeResolver;
          themeResolver = null;
          previous(null);
        }
        themeResolver = resolve;
        setState((prev) => ({
          ...prev,
          themePicker: { themes, currentTheme },
        }));
      }),
    resolveThemeSelection: (theme) => {
      const resolve = themeResolver;
      themeResolver = null;
      setState((prev) =>
        prev.themePicker === null ? prev : { ...prev, themePicker: null }
      );
      resolve?.(theme);
    },
    requestLogin: (initialUsername = null, options) =>
      new Promise<LoginCredentialsInput | null>((resolve) => {
        if (loginResolver) {
          const previous = loginResolver;
          loginResolver = null;
          previous(null);
        }
        loginResolver = resolve;
        setState((prev) => ({
          ...prev,
          loginPrompt: {
            initialUsername,
            title: options?.title,
            allowEmptyApiKey: options?.allowEmptyApiKey,
            existingKeyMask: options?.existingKeyMask,
          },
        }));
      }),
    resolveLogin: (credentials) => {
      const resolve = loginResolver;
      loginResolver = null;
      setState((prev) =>
        prev.loginPrompt === null ? prev : { ...prev, loginPrompt: null }
      );
      resolve?.(credentials);
    },
    exit: () => {
      exitHandler?.();
    },
    // Internal hook used by ChatScreen
    ...({
      _setExitHandler: (fn: () => void) => {
        exitHandler = fn;
      },
    } as Record<string, unknown>),
  };
}

type ChatScreenProps = {
  controller: ChatUiController;
  initialHistory?: readonly string[];
  onSubmit: (line: string) => void;
  onCycleMode: () => void;
  onInterrupt: () => void;
  onExit: () => void;
};

function ChatScreen({
  controller,
  initialHistory,
  onSubmit,
  onCycleMode,
  onInterrupt,
  onExit,
}: ChatScreenProps): ReactElement {
  const { columns, rows } = useWindowSize();
  const cols = columns || 80;
  const termRows = rows || 24;
  const { exit } = useApp();

  const [state, setState] = useState<ChatUiState>(() => controller.getState());
  const [draft, setDraft] = useState("");
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashSelected, setSlashSelected] = useState(0);
  const [slashWindowStart, setSlashWindowStart] = useState(0);
  const [scrollFromBottom, setScrollFromBottom] = useState(0);
  const maxScrollRef = useRef(0);

  const slashMatches = useMemo(() => filterSlashCommands(draft), [draft]);
  const isSlashMenuOpen =
    state.pendingPermission === null &&
    state.resumePicker === null &&
    state.modePicker === null &&
    state.modelPicker === null &&
    state.effortPicker === null &&
    state.themePicker === null &&
    state.loginPrompt === null &&
    !slashDismissed &&
    slashMatches.length > 0;
  const safeSlashSelected =
    slashMatches.length > 0
      ? Math.max(0, Math.min(slashSelected, slashMatches.length - 1))
      : 0;
  const safeSlashWindowStart = getSlashMenuWindowStart({
    selected: safeSlashSelected,
    currentWindowStart: slashWindowStart,
    total: slashMatches.length,
    maxVisible: MAX_VISIBLE_SLASH_COMMANDS,
  });

  useEffect(() => {
    const ctrl = controller as ChatUiController & {
      _setExitHandler?: (fn: () => void) => void;
    };
    ctrl._setExitHandler?.(() => exit());
    return controller.subscribe(setState);
  }, [controller, exit]);

  const handleMaxScrollChange = useCallback((max: number) => {
    maxScrollRef.current = max;
    setScrollFromBottom((prev) => Math.min(prev, max));
  }, []);

  useEffect(() => {
    setScrollFromBottom(0);
  }, [state.sessionVersion]);

  useInput((input, key) => {
    const current = controller.getState();
    const isCtrlC = key.ctrl && input.toLowerCase() === "c";

    if (
      current.resumePicker ||
      current.modePicker ||
      current.modelPicker ||
      current.effortPicker ||
      current.themePicker ||
      current.loginPrompt
    ) {
      return;
    }

    if (key.escape) {
      if (isSlashMenuOpen) {
        return;
      }
      if (current.pendingPermission) {
        controller.resolvePermission("deny");
        return;
      }
      if (current.isRunning) {
        onInterrupt();
      }
      return;
    }

    if (isCtrlC) {
      if (current.pendingPermission) {
        controller.resolvePermission("deny");
        return;
      }
      if (current.isRunning) {
        onInterrupt();
        return;
      }
      onExit();
      exit();
      return;
    }

    if (key.ctrl && key.upArrow) {
      setScrollFromBottom((prev) =>
        Math.min(maxScrollRef.current, prev + WHEEL_SCROLL_LINES)
      );
      return;
    }

    if (key.ctrl && key.downArrow) {
      setScrollFromBottom((prev) => Math.max(0, prev - WHEEL_SCROLL_LINES));
      return;
    }

    if (key.pageUp) {
      const step = Math.max(3, Math.floor(termRows / 2));
      setScrollFromBottom((prev) => Math.min(maxScrollRef.current, prev + step));
      return;
    }

    if (key.pageDown) {
      const step = Math.max(3, Math.floor(termRows / 2));
      setScrollFromBottom((prev) => Math.max(0, prev - step));
      return;
    }

    if (key.ctrl && key.end) {
      setScrollFromBottom(0);
    }
  });

  const handleSubmit = useCallback(
    (line: string) => {
      setScrollFromBottom(0);
      setSlashDismissed(false);
      setSlashSelected(0);
      setSlashWindowStart(0);
      onSubmit(line);
    },
    [onSubmit]
  );

  const handleDraftChange = useCallback((next: string) => {
    setDraft(next);
    setSlashDismissed(false);
    setSlashSelected(0);
    setSlashWindowStart(0);
  }, []);

  const handleSlashMove = useCallback(
    (delta: -1 | 1) => {
      const total = slashMatches.length;
      if (total === 0) return;
      const currentSelected = Math.max(0, Math.min(slashSelected, total - 1));
      const nextSelected = (currentSelected + delta + total) % total;
      setSlashSelected(nextSelected);
      setSlashWindowStart((prev) =>
        getSlashMenuWindowStart({
          selected: nextSelected,
          currentWindowStart: prev,
          total,
          maxVisible: MAX_VISIBLE_SLASH_COMMANDS,
        })
      );
    },
    [slashMatches.length, slashSelected]
  );

  const handleSlashComplete = useCallback(() => {
    const selected = slashMatches[safeSlashSelected];
    if (!selected) return;
    const base = getSlashCommandBase(selected.command);
    setDraft(commandHasArg(selected.command) ? `${base} ` : base);
    setSlashDismissed(false);
    setSlashSelected(0);
    setSlashWindowStart(0);
  }, [slashMatches, safeSlashSelected]);

  const handleSlashAccept = useCallback((): string | undefined => {
    const selected = slashMatches[safeSlashSelected];
    if (!selected) return undefined;
    const base = getSlashCommandBase(selected.command);
    if (commandRequiresArg(selected.command)) {
      setDraft(`${base} `);
      setSlashDismissed(false);
      setSlashSelected(0);
      setSlashWindowStart(0);
      return undefined;
    }
    return base;
  }, [slashMatches, safeSlashSelected]);

  const handleSlashDismiss = useCallback(() => {
    setSlashDismissed(true);
  }, []);

  return h(
    Box,
    {
      width: cols,
      height: termRows,
      flexDirection: "column",
      backgroundColor: theme.bg,
    },
    h(ChatHeader, {
      model: state.model,
      cwd: state.cwd,
      username: state.username,
      isLoggedOut: state.isLoggedOut,
    }),
    h(ChatMessages, {
      entries: state.entries,
      cols,
      rows: termRows,
      scrollFromBottom,
      onMaxScrollChange: handleMaxScrollChange,
    }),
    state.pendingPermission
      ? h(ChatPermissionPrompt, {
          request: state.pendingPermission,
          cols,
          rows: termRows,
          onResolve: controller.resolvePermission,
        })
      : state.resumePicker
        ? h(ChatResumePicker, {
            sessions: state.resumePicker.sessions,
            currentSessionId: state.resumePicker.currentSessionId,
            cols,
            rows: termRows,
            onSelect: (session) => controller.resolveResumeSelection(session),
            onCancel: () => controller.resolveResumeSelection(null),
          })
        : state.modePicker
          ? h(ChatModePicker, {
              modes: state.modePicker.modes,
              currentMode: state.modePicker.currentMode,
              cols,
              rows: termRows,
              onSelect: (mode) => controller.resolveModeSelection(mode),
              onCancel: () => controller.resolveModeSelection(null),
            })
          : state.modelPicker
            ? h(ChatModelPicker, {
                models: state.modelPicker.models,
                currentModel: state.modelPicker.currentModel,
                cols,
                rows: termRows,
                onSelect: (model) => controller.resolveModelSelection(model),
                onCancel: () => controller.resolveModelSelection(null),
              })
            : state.effortPicker
              ? h(ChatEffortPicker, {
                  levels: state.effortPicker.levels,
                  currentEffort: state.effortPicker.currentEffort,
                  modelLabel: state.effortPicker.modelLabel,
                  cols,
                  rows: termRows,
                  onSelect: (effort) => controller.resolveEffortSelection(effort),
                  onCancel: () => controller.resolveEffortSelection(null),
                })
              : state.themePicker
                ? h(ChatThemePicker, {
                    themes: state.themePicker.themes,
                    currentTheme: state.themePicker.currentTheme,
                    cols,
                    rows: termRows,
                    onPreview: (name) => {
                      setActiveTheme(name);
                      controller.setTheme(name);
                    },
                    onSelect: (name) => {
                      setActiveTheme(name);
                      controller.setTheme(name);
                      controller.resolveThemeSelection(name);
                    },
                    onCancel: () => {
                      const fallback = state.themePicker?.currentTheme;
                      if (fallback) {
                        setActiveTheme(fallback);
                        controller.setTheme(fallback);
                      }
                      controller.resolveThemeSelection(null);
                    },
                  })
                : state.loginPrompt
                  ? h(ChatLoginPrompt, {
                      initialUsername: state.loginPrompt.initialUsername,
                      title: state.loginPrompt.title,
                      allowEmptyApiKey: state.loginPrompt.allowEmptyApiKey,
                      existingKeyMask: state.loginPrompt.existingKeyMask,
                      cols,
                      onSubmit: (credentials) => controller.resolveLogin(credentials),
                      onCancel: () => controller.resolveLogin(null),
                    })
                  : null,
    h(ChatPrompt, {
      cols,
      draft,
      mode: state.mode,
      effort: state.effort,
      isRunning: state.isRunning,
      isInterrupting: state.isInterrupting,
      queuedPrompts: state.queuedPrompts,
      turnStartedAt: state.turnStartedAt,
      lastTurnSummary: state.lastTurnSummary,
      disabled:
        state.pendingPermission !== null ||
        state.resumePicker !== null ||
        state.modePicker !== null ||
        state.modelPicker !== null ||
        state.effortPicker !== null ||
        state.themePicker !== null ||
        state.loginPrompt !== null,
      onChange: handleDraftChange,
      onSubmit: handleSubmit,
      onCycleMode,
      initialHistory,
      slashCommands: slashMatches,
      slashMenuOpen: isSlashMenuOpen,
      slashSelectedIndex: safeSlashSelected,
      slashWindowStart: safeSlashWindowStart,
      onSlashMove: handleSlashMove,
      onSlashComplete: handleSlashComplete,
      onSlashAccept: handleSlashAccept,
      onSlashDismiss: handleSlashDismiss,
    })
  );
}

export async function runChatInk(params: {
  controller: ChatUiController;
  initialHistory?: readonly string[];
  onSubmit: (line: string) => void;
  onCycleMode: () => void;
  onInterrupt: () => void;
  onExit: () => void;
}): Promise<void> {
  const instance = render(h(ChatScreen, params), {
    alternateScreen: true,
    exitOnCtrlC: false,
    kittyKeyboard: {
      mode: "auto",
      flags: ["disambiguateEscapeCodes"],
    },
  });

  await instance.waitUntilExit();
}
