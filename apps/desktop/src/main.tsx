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
        <div className="h-screen bg-slate-950 text-slate-100 p-8 flex flex-col items-center justify-center gap-4">
          <h1 className="text-xl font-bold text-rose-400">NEXORA UI Recovery</h1>
          <pre className="max-w-2xl w-full p-4 rounded-lg bg-slate-900 border border-slate-700 text-xs overflow-auto">
            {this.state.error?.message}
            {'\n\n'}
            {this.state.error?.stack}
          </pre>
          <button
            onClick={() => {
              localStorage.removeItem('nexora.activeSessionId');
              window.location.reload();
            }}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium"
          >
            Reset Active Session & Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
