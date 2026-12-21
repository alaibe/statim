import type { Description } from "./describe";

export interface System {
  version: string;
  os: string;
  osVersion: string;
  arch?: string;
}

/** The phones' body, field for field the desktop's in `src-tauri/src/error_reports.rs`. */
export function event({ source, type, frames }: Description, id: string, now: number, system: System) {
  const [inner] = frames;
  return {
    event_id: id,
    timestamp: now,
    platform: "javascript",
    level: "error",
    release: `statim@${system.version}`,
    exception: {
      values: [
        {
          type,
          mechanism: { type: source, handled: source === "render" || source === "caught" },
          stacktrace: {
            // Sentry lists the outermost call first.
            frames: frames
              .map((frame) => ({
                function: frame.function,
                filename: frame.file,
                abs_path: `app:///${frame.file}`,
                lineno: frame.line,
                colno: frame.column,
                in_app: true,
              }))
              .reverse(),
          },
        },
      ],
    },
    contexts: {
      os: { name: system.os, version: system.osVersion },
      ...(system.arch !== undefined && { device: { arch: system.arch } }),
    },
    tags: { source },
    fingerprint: [type, inner ? `${inner.file}:${inner.line}:${inner.column}` : ""],
  };
}

/** ASCII only, as every field is, so its length in characters is its length in bytes. */
export function envelope(body: ReturnType<typeof event>): string {
  const payload = JSON.stringify(body);
  const item = JSON.stringify({ type: "event", length: payload.length });
  return `${JSON.stringify({ event_id: body.event_id })}\n${item}\n${payload}\n`;
}
