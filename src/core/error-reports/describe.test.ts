import { type Description, describeError } from "./describe";
import { watchErrors } from "./watch";

// E01–E09 of the error reports' shared suite: the same cases in Kestrel, Grenier and Statim, apart from the import lines.

const MARKER = "someone@example.com";

function thrown(stack: string, { name = "TypeError", message = `Cannot read ${MARKER}` } = {}): Error {
  const error = new Error(message, { cause: new Error(MARKER) });
  error.name = name;
  error.stack = stack;
  return error;
}

describe("describing an error", () => {
  it("E01 reads a V8 stack", () => {
    const stack = [
      `TypeError: Cannot read ${MARKER}`,
      "    at Xe (tauri://localhost/assets/index-D8KD3WVM.js:41:1207)",
      "    at async Object.load [as run] (C:\\Users\\someone\\app\\main.js?v=2:3:4)",
      "    at new Store (http://localhost/assets/store.js:5:6)",
      "    at http://localhost/assets/index-D8KD3WVM.js:7:8",
      "    at Array.map (<anonymous>)",
    ].join("\n");
    expect(describeError("render", thrown(stack))).toEqual({
      source: "render",
      type: "TypeError",
      frames: [
        { function: "Xe", file: "index-D8KD3WVM.js", line: 41, column: 1207 },
        { function: "load", file: "main.js", line: 3, column: 4 },
        { function: "Store", file: "store.js", line: 5, column: 6 },
        { function: "?", file: "index-D8KD3WVM.js", line: 7, column: 8 },
      ],
    });
  });

  it("E02 reads a WebKit stack", () => {
    const stack = "Xe@tauri://localhost/assets/index-D8KD3WVM.js:41:1207\n@tauri://localhost/:1:2\n[native code]";
    expect(describeError("unhandled", thrown(stack)).frames).toEqual([
      { function: "Xe", file: "index-D8KD3WVM.js", line: 41, column: 1207 },
      { function: "?", file: "bundle", line: 1, column: 2 },
    ]);
  });

  it("E03 reads a Hermes stack", () => {
    const stack = [
      `TypeError: Cannot read ${MARKER}`,
      "    at render (address at /var/containers/Bundle/Application/0A1B/App.app/main.jsbundle:1:240911)",
      "    at anonymous (address at /data/user/0/im.example.app/files/.expo-internal/9f8e7d:1:77)",
      "    at apply (native)",
    ].join("\n");
    expect(describeError("rejection", thrown(stack)).frames).toEqual([
      { function: "render", file: "main.jsbundle", line: 1, column: 240911 },
      { function: "anonymous", file: "bundle", line: 1, column: 77 },
    ]);
  });

  it("E04 keeps the message, the paths and the cause out", () => {
    const message = `${MARKER}\n    at ${MARKER} (/Users/someone/mail.js:1:2)\n    at someone (someone.js:3:4)`;
    const stacks = [
      `TypeError: ${message}\n    at ok (/Users/someone/app/index.js:5:6)`,
      "ok@file:///Users/someone/app/index.js:5:6",
    ];
    for (const stack of stacks) {
      const report = describeError("unhandled", thrown(stack, { message }));
      expect(report.frames).toEqual([{ function: "ok", file: "index.js", line: 5, column: 6 }]);
      expect(JSON.stringify(report)).not.toContain("someone");
    }
    const odd = `Error\n    at Object.${MARKER} (/Users/someone/${MARKER}:1:2)\n    at some one's (someone@x.js:1:2)`;
    expect(JSON.stringify(describeError("unhandled", thrown(odd, { message: "" })))).not.toContain("someone");
  });

  it("E05 names only an error's class", () => {
    const type = (error: unknown) => describeError("rejection", error).type;
    expect(type(thrown("", { name: "QuotaExceededError" }))).toBe("QuotaExceededError");
    expect(type(thrown("", { name: MARKER }))).toBe("Error");
    expect(type(thrown("", { name: `${"a".repeat(80)}Error` }))).toBe("Error");
    expect(type(MARKER)).toBe("NonError");
    expect(type({ message: MARKER, stack: MARKER, name: "TypeError" })).toBe("NonError");
    expect(type(undefined)).toBe("NonError");
  });

  it("E06 survives an error that throws when read", () => {
    const error = new Error(MARKER);
    Object.defineProperty(error, "stack", {
      get: () => {
        throw new Error(MARKER);
      },
    });
    expect(describeError("render", error)).toEqual({ source: "render", type: "NonError", frames: [] });
  });

  it("E07 keeps thirty frames at most", () => {
    const stack = Array.from({ length: 50 }, (_, at) => `f${at}@tauri://localhost/index.js:${at + 1}:1`).join("\n");
    const { frames } = describeError("render", thrown(stack));
    expect(frames).toHaveLength(30);
    expect(frames[0]?.function).toBe("f0");
  });
});

describe("watching for errors", () => {
  function watched() {
    const listeners = new Map<string, (event: object) => void>();
    const reports: Description[] = [];
    watchErrors({ addEventListener: (type, listener) => listeners.set(type, listener) }, (report) => {
      reports.push(report);
    });
    return { reports, fire: (type: string, event: object) => listeners.get(type)?.(event) };
  }

  it("E08 describes an uncaught error and a rejection, without their text", () => {
    const { reports, fire } = watched();
    fire("error", { error: new RangeError(MARKER), message: MARKER, filename: MARKER });
    fire("unhandledrejection", { reason: MARKER });
    expect(reports.map(({ source, type }) => [source, type])).toEqual([
      ["unhandled", "RangeError"],
      ["rejection", "NonError"],
    ]);
    expect(JSON.stringify(reports)).not.toContain(MARKER);
  });

  it("E09 leaves out a notice that has no error", () => {
    const { reports, fire } = watched();
    fire("error", { error: null, message: "ResizeObserver loop completed" });
    expect(reports).toEqual([]);
  });
});
