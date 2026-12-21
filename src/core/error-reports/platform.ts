import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";

import { toHex } from "@/lib/bytes";

import { type Description, describeError } from "./describe";
import { envelope, event } from "./event";

const ENDPOINT = "https://errors.laibe.cc/api/4/envelope/";
const KEY = "28a6ec1831dc4f6797cc9a2f518ea33e";
const TIMEOUT_SECONDS = 5;
const MAX_REPORTS = 10;

interface Runtime {
  ErrorUtils?: {
    getGlobalHandler(): ((error: unknown, isFatal?: boolean) => void) | undefined;
    setGlobalHandler(handler: (error: unknown, isFatal?: boolean) => void): void;
  };
  HermesInternal?: {
    enablePromiseRejectionTracker?(options: {
      allRejections: boolean;
      onUnhandled(id: number, error: unknown): void;
    }): void;
  };
}

export function catchErrors(report: (description: Description) => void): void {
  const { ErrorUtils, HermesInternal } = globalThis as Runtime;
  const previous = ErrorUtils?.getGlobalHandler();
  ErrorUtils?.setGlobalHandler((error, isFatal) => {
    report(describeError("unhandled", error));
    previous?.(error, isFatal);
  });
  // React Native tracks rejections only in development.
  HermesInternal?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_id, error) => report(describeError("rejection", error)),
  });
}

const sent = new Set<string>();

/** The same error goes once a launch, and at most `MAX_REPORTS` go in all. */
function admits({ type, frames }: Description): boolean {
  const key = JSON.stringify([type, frames]);
  if (sent.size >= MAX_REPORTS || sent.has(key)) return false;
  sent.add(key);
  return true;
}

function system() {
  if (Platform.OS === "android") return { os: "Android", osVersion: Platform.constants.Release };
  return { os: "iOS", osVersion: String(Platform.Version), arch: "arm64" };
}

export async function send(report: Description): Promise<void> {
  if (!admits(report)) return;
  const version = Constants.expoConfig?.version ?? "unknown";
  const id = toHex(Crypto.getRandomBytes(16));
  const body = envelope(event(report, id, Math.floor(Date.now() / 1000), { version, ...system() }));
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_SECONDS * 1000);
  try {
    await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "User-Agent": `statim/${version}`,
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${KEY}, sentry_client=statim/${version}`,
      },
      body,
      signal: abort.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** The phones have no Rust to tell. */
export function allow(_on: boolean): void {}
