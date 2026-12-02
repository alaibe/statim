import { useEffect, useEffectEvent } from "react";

// What Esc closes or leaves, innermost last; Esc reaches only the top overlay, else the top view.
const stack: { leave: () => void; overlay: boolean }[] = [];

function onKey(event: KeyboardEvent) {
  const top = stack.findLast((entry) => entry.overlay) ?? stack.at(-1);
  if (event.key !== "Escape" || !top) return;
  event.preventDefault();
  top.leave();
}

// Capture phase: react-native-web stops keydown from bubbling out of inputs.
function listen(entry: (typeof stack)[number]) {
  if (stack.length === 0) globalThis.addEventListener("keydown", onKey, true);
  stack.push(entry);
  return () => {
    stack.splice(stack.indexOf(entry), 1);
    if (stack.length === 0) globalThis.removeEventListener("keydown", onKey, true);
  };
}

/** `overlay: false` for a view Esc leaves, such as a folder or a thread, which keeps the window's keys. */
export function useEscapeKey(active: boolean, onEscape: () => void, overlay = true): void {
  const escape = useEffectEvent(onEscape);
  useEffect(() => (active ? listen({ leave: () => escape(), overlay }) : undefined), [active, overlay]);
}

/** Whether a dialog, a sheet or a menu holds Esc. */
export function overlayOpen(): boolean {
  return stack.some((entry) => entry.overlay);
}

export function escapeHeld(): boolean {
  return stack.length > 0;
}
