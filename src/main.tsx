import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {CloudControlBar} from './components/CloudControlBar.tsx';
import './index.css';
import {installCloudPagesBridge} from './services/cloudPagesBridge.ts';

installCloudPagesBridge();

class StudioErrorBoundary extends React.Component<
  {children: React.ReactNode},
  {error: Error | null}
> {
  constructor(props: {children: React.ReactNode}) {
    super(props);
    this.state = {error: null};
  }
  static getDerivedStateFromError(error: Error) {
    return {error};
  }
  render() {
    if (this.state.error) {
      return (
        <div className="mx-auto my-8 max-w-2xl rounded-xl border border-rose-500/40 bg-[#120A18] p-6 text-sm text-rose-200">
          <div className="font-semibold text-white">Studio UI Recovery</div>
          <p className="mt-2 font-mono text-xs text-rose-300">{this.state.error.message}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <>
    <CloudControlBar />
    <StudioErrorBoundary>
      <App />
    </StudioErrorBoundary>
  </>
);
