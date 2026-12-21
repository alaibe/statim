import * as SecureStore from "expo-secure-store";

import { useAccountStore } from "@/core/account/account-store";
import { useLockStore } from "@/core/account/lock-store";
import { VaultKey, vaultGet, vaultSet, vaultWipe } from "@/storage/vault";

import type { Description } from "./describe";
import { errorReports, OFF_TEXT, reportError, sendErrorReport, startErrorReports } from "./error-reports";
import { allow, catchErrors, send } from "./platform";

jest.mock("./platform", () => ({ allow: jest.fn(), catchErrors: jest.fn(), send: jest.fn(async () => {}) }));

const sent = jest.mocked(send);
const allowed = jest.mocked(allow);
const REPORT: Description = { source: "render", type: "TypeError", frames: [] };
const flags = globalThis as unknown as { __DEV__: boolean };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  flags.__DEV__ = false;
  await vaultWipe();
  useAccountStore.setState({ status: "ready" });
  useLockStore.setState({ status: "open" });
  await settle();
  jest.clearAllMocks();
});

afterEach(() => {
  flags.__DEV__ = true;
  jest.restoreAllMocks();
});

it("is on by default, and the switch stops reports at once", async () => {
  expect(await errorReports.isEnabled()).toBe(true);
  await sendErrorReport(REPORT);
  expect(sent.mock.calls).toEqual([[REPORT]]);

  const off = errorReports.setEnabled(false);
  expect(allowed.mock.calls).toEqual([[false]]);
  await sendErrorReport(REPORT);
  await off;
  expect(await vaultGet(VaultKey.errorReports)).toBe(OFF_TEXT);
  expect(await errorReports.isEnabled()).toBe(false);
  expect(sent).toHaveBeenCalledTimes(1);

  await errorReports.setEnabled(true);
  await sendErrorReport(REPORT);
  expect(sent).toHaveBeenCalledTimes(2);
});

it("counts anything else in the vault, or a vault that can't be read, as off", async () => {
  await vaultSet(VaultKey.errorReports, "on");
  await sendErrorReport(REPORT);
  await vaultWipe();
  jest.spyOn(SecureStore, "getItemAsync").mockRejectedValue(new Error("denied"));
  await sendErrorReport(REPORT);
  expect(sent).not.toHaveBeenCalled();
});

it("sends an error the app recovers from as caught, without its message", async () => {
  reportError(new TypeError("someone@example.com"));
  await settle();
  expect(sent.mock.calls).toEqual([[expect.objectContaining({ source: "caught", type: "TypeError" })]]);
  expect(JSON.stringify(sent.mock.calls)).not.toContain("someone@example.com");
});

it("sends nothing before an account exists or while the app is locked", async () => {
  useAccountStore.setState({ status: "absent" });
  await sendErrorReport(REPORT);
  useAccountStore.setState({ status: "ready" });
  useLockStore.setState({ status: "locked" });
  await sendErrorReport(REPORT);
  useLockStore.setState({ status: "open" });
  const sending = sendErrorReport(REPORT);
  useLockStore.setState({ status: "locked" });
  await sending;
  expect(sent).not.toHaveBeenCalled();
});

it("sends and watches nothing in a debug build", async () => {
  flags.__DEV__ = true;
  startErrorReports();
  await sendErrorReport(REPORT);
  expect(sent).not.toHaveBeenCalled();
  expect(catchErrors).not.toHaveBeenCalled();
});

it("tells Rust whether a panic may be reported", async () => {
  startErrorReports();
  await settle();
  expect(allowed).toHaveBeenLastCalledWith(true);
  useLockStore.setState({ status: "locked" });
  expect(allowed).toHaveBeenLastCalledWith(false);
  useLockStore.setState({ status: "open" });
  await settle();
  expect(allowed).toHaveBeenLastCalledWith(true);
  await errorReports.setEnabled(false);
  await settle();
  expect(allowed).toHaveBeenLastCalledWith(false);
});
