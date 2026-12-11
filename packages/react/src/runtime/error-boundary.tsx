import { Component } from "react";

import type {
  ComponentType,
  ErrorInfo,
  ReactNode,
} from "react";

type Props = {
  children: ReactNode;
  Fallback?: ComponentType<{ error: Error }>;
  resetKey?: string;
};

type State = {
  error: Error | null;
};

export class TesselaneErrorBoundary extends Component<
  Props,
  State
> {
  state: State = {
    error: null,
  };

  static getDerivedStateFromError(
    error: unknown
  ): State {
    return {
      error:
        error instanceof Error
          ? error
          : new Error(String(error)),
    };
  }

  componentDidCatch(
    error: Error,
    info: ErrorInfo
  ) {
    console.error(
      "TESSELANE rendering error:",
      error,
      info.componentStack
    );
  }

  componentDidUpdate(previousProps: Props) {
    if (
      this.state.error &&
      previousProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ error: null });
    }
  }

  render() {
    const { error } = this.state;

    if (error) {
      const Fallback = this.props.Fallback;

      return Fallback ? (
        <Fallback error={error} />
      ) : (
        <div role="alert">
          <h1>Something went wrong</h1>
          <p>Failed to render the page.</p>
        </div>
      );
    }

    return this.props.children;
  }
}
