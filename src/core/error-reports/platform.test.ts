import type { Description } from "./describe";

const MARKER = "someone@example.com";
let mockOS: "ios" | "android" = "ios";

jest.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mockOS;
    },
    get Version() {
      return mockOS === "ios" ? "26.1" : 36;
    },
    constants: { Release: "16" },
  },
}));
jest.mock("expo-constants", () => ({ expoConfig: { version: "1.2.3" } }));
jest.mock("expo-crypto", () => ({ getRandomBytes: (length: number) => new Uint8Array(length).fill(0xab) }));

const ID = "ab".repeat(16);

const at = (line: number): Description => ({
  source: "render",
  type: "TypeError",
  frames: [
    { function: "render", file: "main.jsbundle", line, column: 1207 },
    { function: "?", file: "bundle", line: 1, column: 2 },
  ],
});

type Sent = RequestInit & { body: string; headers: Record<string, string>; signal: AbortSignal };

describe("error reports on a phone", () => {
  let platform: typeof import("./platform");
  const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
  const sent = () => fetchMock.mock.calls[0][1] as Sent;

  beforeEach(() => {
    mockOS = "ios";
    fetchMock.mockReset().mockResolvedValue({} as Response);
    Object.assign(globalThis, { fetch: fetchMock });
    jest.isolateModules(() => {
      platform = jest.requireActual<typeof import("./platform")>("./platform");
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "fetch");
    Reflect.deleteProperty(globalThis, "ErrorUtils");
    Reflect.deleteProperty(globalThis, "HermesInternal");
    jest.useRealTimers();
  });

  it("posts an envelope with Sentry's headers and only the listed fields", async () => {
    await platform.send(at(41));
    expect(fetchMock.mock.calls[0][0]).toBe("https://errors.laibe.cc/api/4/envelope/");
    expect(sent()).toMatchObject({
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "User-Agent": "statim/1.2.3",
        "X-Sentry-Auth":
          "Sentry sentry_version=7, sentry_key=28a6ec1831dc4f6797cc9a2f518ea33e, sentry_client=statim/1.2.3",
      },
    });
    const [head, item, payload] = sent().body.split("\n");
    expect(JSON.parse(head)).toEqual({ event_id: ID });
    expect(JSON.parse(item)).toEqual({ type: "event", length: payload.length });
    expect(JSON.parse(payload)).toEqual({
      event_id: ID,
      timestamp: expect.any(Number),
      platform: "javascript",
      level: "error",
      release: "statim@1.2.3",
      exception: {
        values: [
          {
            type: "TypeError",
            mechanism: { type: "render", handled: true },
            stacktrace: {
              frames: [
                {
                  function: "?",
                  filename: "bundle",
                  abs_path: "app:///bundle",
                  lineno: 1,
                  colno: 2,
                  in_app: true,
                },
                {
                  function: "render",
                  filename: "main.jsbundle",
                  abs_path: "app:///main.jsbundle",
                  lineno: 41,
                  colno: 1207,
                  in_app: true,
                },
              ],
            },
          },
        ],
      },
      contexts: { os: { name: "iOS", version: "26.1" }, device: { arch: "arm64" } },
      tags: { source: "render" },
      fingerprint: ["TypeError", "main.jsbundle:41:1207"],
    });
  });

  it("names Android's release", async () => {
    mockOS = "android";
    await platform.send(at(1));
    expect(JSON.parse(sent().body.split("\n")[2]).contexts).toEqual({ os: { name: "Android", version: "16" } });
  });

  it("sends the same error once and ten at most", async () => {
    await platform.send(at(1));
    await platform.send({ ...at(1), source: "unhandled" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (let line = 2; line <= 12; line += 1) await platform.send(at(line));
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it("gives up after five seconds, without a retry", async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    );
    const sending = platform.send(at(1));
    jest.advanceTimersByTime(4999);
    expect(sent().signal.aborted).toBe(false);
    jest.advanceTimersByTime(1);
    await expect(sending).rejects.toThrow("aborted");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("describes what nothing caught, then lets React Native's handler run", () => {
    let handler: (error: unknown, isFatal?: boolean) => void = jest.fn();
    const previous = handler;
    let onUnhandled: (id: number, error: unknown) => void = () => {};
    Object.assign(globalThis, {
      ErrorUtils: {
        getGlobalHandler: () => handler,
        setGlobalHandler: (next: typeof handler) => {
          handler = next;
        },
      },
      HermesInternal: {
        enablePromiseRejectionTracker: (options: { onUnhandled: typeof onUnhandled }) => {
          onUnhandled = options.onUnhandled;
        },
      },
    });
    const reports: Description[] = [];
    platform.catchErrors((report) => reports.push(report));
    const error = new RangeError(MARKER);
    handler(error, true);
    onUnhandled(1, new SyntaxError(MARKER));
    expect(reports.map(({ source, type }) => [source, type])).toEqual([
      ["unhandled", "RangeError"],
      ["rejection", "SyntaxError"],
    ]);
    expect(JSON.stringify(reports)).not.toContain(MARKER);
    expect(previous).toHaveBeenCalledWith(error, true);
  });
});
