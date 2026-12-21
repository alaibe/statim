import { type Description, describeError } from "./describe";

interface Page {
  addEventListener(type: string, listener: (event: object) => void): void;
}

/** Describes each error nothing caught. The same file in Kestrel, Grenier and Statim. */
export function watchErrors(page: Page, report: (description: Description) => void): void {
  page.addEventListener("error", (event) => {
    // A notice such as "ResizeObserver loop completed" has no error.
    if ("error" in event && event.error != null) report(describeError("unhandled", event.error));
  });
  page.addEventListener("unhandledrejection", (event) => {
    report(describeError("rejection", "reason" in event ? event.reason : undefined));
  });
}
