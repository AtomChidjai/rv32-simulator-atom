export type ShortcutAction = "step" | "step_back" | "toggle_run" | "reset" | null;

export const EDITING_SELECTOR = [
  ".cm-editor",
  ".cm-content",
  ".xterm",
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
  '[role="textbox"]',
].join(", ");

export function isEditingTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") {
    return false;
  }
  return Boolean((target as Element).closest(EDITING_SELECTOR));
}

export function resolveShortcutAction(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  target?: EventTarget | null;
}): ShortcutAction {
  if (event.defaultPrevented || event.repeat || event.isComposing) {
    return null;
  }
  if (isEditingTarget(event.target ?? null)) {
    return null;
  }
  const mod = event.ctrlKey || event.metaKey;
  if (!mod) {
    return null;
  }
  const key = event.key.toLowerCase();
  if (key === "enter" && !event.altKey) {
    return event.shiftKey ? "toggle_run" : "step";
  }
  if (key === "b" && event.shiftKey && !event.altKey) {
    return "step_back";
  }
  if (key === "r" && event.altKey && !event.shiftKey) {
    return "reset";
  }
  return null;
}
