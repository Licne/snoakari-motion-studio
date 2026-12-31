import React from 'react';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[SnoAkari UI ErrorBoundary]', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-screen flex-col items-center justify-center gap-3 bg-[#0b0c0f] p-6 text-center text-[#eceef4]">
          <h1 className="text-base font-semibold text-red-300">SnoAkari Studio UI Error</h1>
          <pre className="max-w-xl overflow-auto rounded-lg border border-red-500/30 bg-[#14161c] p-3 text-left font-mono text-xs text-red-200">
            {this.state.error.stack || this.state.error.message}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-8 rounded-md bg-[#6366f1] px-4 text-xs font-medium text-white hover:bg-[#5254e8]"
          >
            Reload Studio
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
