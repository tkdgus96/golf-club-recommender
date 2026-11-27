import { Component, type ErrorInfo, type ReactNode } from "react";
import { recordError } from "../../utils/monitoring";
import i18n from "../../i18n";

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  eventId: string | null;
}

export default class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = {
    hasError: false,
    eventId: null,
  };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true, eventId: null };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const eventId = recordError(error, "react.errorBoundary", {
      componentStack: errorInfo.componentStack,
    });
    this.setState({ eventId });
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="app-error-boundary">
          <h1>{i18n.t("common:errorBoundary.title")}</h1>
          <p>
            {i18n.t("common:errorBoundary.description")}
          </p>
          {this.state.eventId && (
            <p className="app-error-id">
              {i18n.t("common:errorBoundary.eventId", { id: this.state.eventId })}
            </p>
          )}
          <div className="app-error-actions">
            <button className="btn btn-primary" onClick={this.handleReload}>
              {i18n.t("common:errorBoundary.reload")}
            </button>
            <a className="btn btn-secondary" href="/">
              {i18n.t("common:errorBoundary.home")}
            </a>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
