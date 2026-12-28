import { describe, expect, it } from "vitest";
import { resolveShortcutAction } from "@/lib/shortcuts";

describe("keyboard shortcuts", () => {
  it("maps step, run toggle, step back, and reset shortcuts", () => {
    expect(
      resolveShortcutAction({
        key: "Enter",
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
      })
    ).toBe("step");

    expect(
      resolveShortcutAction({
        key: "Enter",
        ctrlKey: false,
        metaKey: true,
        shiftKey: true,
        altKey: false,
      })
    ).toBe("toggle_run");

    expect(
      resolveShortcutAction({
        key: "B",
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
      })
    ).toBe("step_back");

    expect(
      resolveShortcutAction({
        key: "r",
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: true,
      })
    ).toBe("reset");
  });

  it("ignores repeat, composing, and editor input targets", () => {
    const input = document.createElement("input");
    expect(
      resolveShortcutAction({
        key: "Enter",
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        target: input,
      })
    ).toBeNull();

    expect(
      resolveShortcutAction({
        key: "Enter",
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        repeat: true,
      })
    ).toBeNull();

    expect(
      resolveShortcutAction({
        key: "Enter",
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        isComposing: true,
      })
    ).toBeNull();
  });
});
