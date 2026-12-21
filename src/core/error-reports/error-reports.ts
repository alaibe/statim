import { useAccountStore } from "@/core/account/account-store";
import { useLockStore } from "@/core/account/lock-store";
import { VaultKey, vaultDelete, vaultGet, vaultSet } from "@/storage/vault";

import { type Description, describeError } from "./describe";
import { allow, catchErrors, send } from "./platform";

export const OFF_TEXT = '{"off":true}';

let queue: Promise<unknown> = Promise.resolve();

/** One vault read or write at a time, so a switch flipped twice lands in order. */
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

/** Nothing before an account exists or while the app is locked, as for the usage statistics. */
function isOpen(): boolean {
  return useAccountStore.getState().status === "ready" && useLockStore.getState().status === "open";
}

/** A vault that can't be read counts as off. */
async function maySend(): Promise<boolean> {
  return isOpen() && (await errorReports.isEnabled().catch(() => false)) && isOpen();
}

/** Panics are Rust's to report, so it is told whether it may. */
async function tellRust(): Promise<void> {
  if (!isOpen()) return allow(false);
  allow(await maySend());
}

export const errorReports = {
  isEnabled: () => serial(async () => (await vaultGet(VaultKey.errorReports)) === null),
  setEnabled: async (on: boolean) => {
    if (!on) allow(false);
    await serial(() => (on ? vaultDelete(VaultKey.errorReports) : vaultSet(VaultKey.errorReports, OFF_TEXT))).finally(
      tellRust,
    );
  },
};

export async function sendErrorReport(report: Description): Promise<void> {
  if (__DEV__) return;
  try {
    if (await maySend()) await send(report);
  } catch {}
}

export function reportRenderError(error: unknown): void {
  void sendErrorReport(describeError("render", error));
}

/** For errors the app recovers from, which the crash handler and error boundary never see. */
export function reportError(error: unknown): void {
  void sendErrorReport(describeError("caught", error));
}

/** Called once, as the app loads. */
export function startErrorReports(): void {
  if (__DEV__) return;
  catchErrors((report) => void sendErrorReport(report));
  useAccountStore.subscribe(() => void tellRust());
  useLockStore.subscribe(() => void tellRust());
  void tellRust();
}
