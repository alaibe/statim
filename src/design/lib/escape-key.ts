export function useEscapeKey(_active: boolean, _onEscape: () => void, _overlay = true): void {}

/** Whether a dialog, a sheet or a menu holds Esc; phones have no keys. */
export function overlayOpen(): boolean {
  return false;
}

export function escapeHeld(): boolean {
  return false;
}
