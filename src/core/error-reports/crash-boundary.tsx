import { Component, type ReactNode } from "react";

import { reportRenderError } from "./error-reports";

interface Props {
  children: ReactNode;
  fallback: (retry: () => void) => ReactNode;
}

/** Catches an error thrown while drawing a screen, reports it and shows the fallback in its place. */
export class CrashBoundary extends Component<Props, { crashed: boolean }> {
  override state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  override componentDidCatch(error: unknown) {
    reportRenderError(error);
  }

  override render() {
    return this.state.crashed ? this.props.fallback(() => this.setState({ crashed: false })) : this.props.children;
  }
}
