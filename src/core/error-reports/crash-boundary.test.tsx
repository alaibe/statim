import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

import { CrashBoundary } from "./crash-boundary";
import { reportRenderError } from "./error-reports";

jest.mock("./error-reports", () => ({ reportRenderError: jest.fn() }));

it("reports a crash once, shows the way out, and draws the screen again on a retry", () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  const crash = new TypeError("someone@example.com");
  let broken = true;
  let retry = () => {};
  function Screen() {
    if (broken) throw crash;
    return createElement("screen");
  }
  let tree: ReactTestRenderer | undefined;

  act(() => {
    tree = create(
      <CrashBoundary
        fallback={(again) => {
          retry = again;
          return createElement("crashed");
        }}
      >
        <Screen />
      </CrashBoundary>,
    );
  });
  expect(tree?.toJSON()).toMatchObject({ type: "crashed" });
  expect(jest.mocked(reportRenderError).mock.calls).toEqual([[crash]]);

  broken = false;
  act(() => retry());
  expect(tree?.toJSON()).toMatchObject({ type: "screen" });
  jest.restoreAllMocks();
});
