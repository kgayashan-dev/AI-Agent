import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.js';
import './index.css';

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen flex-col items-center justify-center gap-4 p-8">
          <h1 className="text-lg font-semibold">The window ran into a problem</h1>
          <pre className="max-h-80 w-full max-w-2xl overflow-auto rounded-xl border border-line bg-side p-4 text-xs">
            {this.state.error?.message}
            {'\n\n'}
            {this.state.error?.stack}
          </pre>
          <button
            onClick={() => {
              localStorage.removeItem('nexora.activeSessionId');
              window.location.reload();
            }}
            className="btn-primary"
          >
            Reload with a new conversation
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Before the first paint, so a light window does not start dark.
document.documentElement.classList.toggle('dark', localStorage.getItem('nexora.theme') !== 'light');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
