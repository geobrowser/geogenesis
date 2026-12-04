import { Component, type ReactNode } from 'react';

/** Isolates one block: a crash renders a small inline error, the rest of the page keeps going. */
export class ErrorBoundary extends Component<
  { name: string; children: ReactNode; 'data-kind'?: string; 'data-label'?: string },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(`[geo-pages] ${this.props.name} failed:`, error);
  }
  render() {
    if (this.state.error)
      return (
        <div className="g-block-error" role="alert">
          <b>{this.props.name}</b> could not render: {this.state.error.message}
        </div>
      );
    return this.props.children;
  }
}

export function BlockError({ name, message }: { name: string; message: string }) {
  return (
    <div className="g-block-error" role="alert">
      <b>{name}</b>: {message}
    </div>
  );
}
