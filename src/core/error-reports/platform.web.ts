import { invoke } from "@tauri-apps/api/core";

import type { Description } from "./describe";
import { watchErrors } from "./watch";

export function catchErrors(report: (description: Description) => void): void {
  watchErrors(window, report);
}

/** Rust checks it again, writes the body and posts it. */
export async function send(report: Description): Promise<void> {
  await invoke("error_report", { ...report });
}

export function allow(on: boolean): void {
  invoke("error_reports_allow", { on }).catch(() => {});
}
