// What a report may say of an error: its class and where it happened, never its message, which can quote mail,
// messages, addresses and paths. The same file in Kestrel, Grenier and Statim; each app's back end checks it again.

export type Source = "render" | "caught" | "unhandled" | "rejection";

export interface Frame {
  function: string;
  file: string;
  line: number;
  column: number;
}

export interface Description {
  source: Source;
  type: string;
  /** Innermost first, as a stack lists them. */
  frames: Frame[];
}

const MAX_FRAMES = 30;
const MAX_STACK = 20_000;
const MAX_LINE = 2_000;
const MAX_NUMBER = 4_294_967_295;
const UNKNOWN_FUNCTION = "?";
const UNKNOWN_FILE = "bundle";
const TYPE = /^[A-Za-z]{0,58}(?:Error|Exception)$/;
const FUNCTION = /^[A-Za-z_$][\w$]{0,39}$/;
const QUALIFIED_FUNCTION = /^[\w$. ]+$/;
const FILE = /^[\w.-]{1,80}\.(?:js|mjs|jsbundle|bundle|hbc)$/;
const V8_LINE = /^\s*at (.+)$/;
const PLACE = /^(.*):(\d+):(\d+)$/;

export function describeError(source: Source, error: unknown): Description {
  try {
    if (error instanceof Error) return { source, type: typeOf(error), frames: framesOf(error) };
  } catch {
    // A getter of its own threw.
  }
  return { source, type: "NonError", frames: [] };
}

function typeOf(error: Error): string {
  const name: unknown = error.name;
  return typeof name === "string" && TYPE.test(name) ? name : "Error";
}

function framesOf(error: Error): Frame[] {
  const stack: unknown = error.stack;
  if (typeof stack !== "string") return [];
  const frames: Frame[] = [];
  for (const line of withoutMessage(stack, error.message).slice(0, MAX_STACK).split("\n")) {
    if (frames.length === MAX_FRAMES) break;
    const frame = line.length <= MAX_LINE ? frameOf(line) : null;
    if (frame) frames.push(frame);
  }
  return frames;
}

/** V8 and Hermes begin the stack with the message, whose own lines could read as frames; WebKit leaves it out. */
function withoutMessage(stack: string, message: unknown): string {
  if (typeof message !== "string" || message === "" || !/^\s*at /m.test(stack)) return stack;
  const start = stack.indexOf(message);
  return start < 0 ? stack : stack.slice(start + message.length);
}

/** `at fn (url:1:2)` and `at url:1:2` from V8, `at fn (address at url:1:2)` from Hermes, `fn@url:1:2` from WebKit. */
function frameOf(line: string): Frame | null {
  const call = V8_LINE.exec(line)?.[1]?.trim();
  if (call !== undefined) {
    const open = call.endsWith(")") ? call.lastIndexOf(" (") : -1;
    return open < 0 ? frameAt("", call) : frameAt(call.slice(0, open), call.slice(open + 2, -1));
  }
  const at = line.indexOf("@");
  return at < 0 ? null : frameAt(line.slice(0, at), line.slice(at + 1));
}

function frameAt(name: string, place: string): Frame | null {
  const [, url, line, column] = PLACE.exec(place.trim()) ?? [];
  if (url === undefined) return null;
  return { function: functionOf(name), file: fileOf(url), line: numberOf(line), column: numberOf(column) };
}

function functionOf(name: string): string {
  const called = name.replace(/ \[as [^\]]*\]$/, "").trim();
  const last = QUALIFIED_FUNCTION.test(called) ? called.split(/[. ]/).pop() : undefined;
  return last !== undefined && FUNCTION.test(last) ? last : UNKNOWN_FUNCTION;
}

function fileOf(url: string): string {
  const file = url
    .replace(/[?#].*$/, "")
    .split(/[/\\]/)
    .pop();
  return file !== undefined && FILE.test(file) ? file : UNKNOWN_FILE;
}

function numberOf(digits: string | undefined): number {
  return Math.min(Number(digits), MAX_NUMBER);
}
