import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

async function clearCachesAndReload(): Promise<void> {
  try {
    localStorage.removeItem('dlb_active_session_v1');
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // ignore
  }
  window.location.reload();
}

// Auto-recover ONCE if a stale Vite bundle chunk fails to load right after a Vercel deploy
window.addEventListener('vite:preloadError', (ev) => {
  ev.preventDefault();
  try {
    if (!sessionStorage.getItem('dlb_chunk_reloaded')) {
      sessionStorage.setItem('dlb_chunk_reloaded', '1');
      void clearCachesAndReload();
    }
  } catch {
    window.location.reload();
  }
});

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="fixed inset-0 flex items-center justify-center bg-[#050507] text-zinc-100 p-6">
          <div className="w-full max-w-md rounded-2xl bg-zinc-950 border border-red-900/70 p-6 text-center shadow-2xl">
            <h1 className="font-horror text-2xl font-bold text-red-400 tracking-wider mb-2">
              DON&apos;T LOOK BACK
            </h1>
            <p className="text-xs text-zinc-300 mb-3">
              The game hit a graphics or browser cache issue while starting.
            </p>
            <p className="text-[11px] font-mono text-zinc-500 bg-zinc-900/80 rounded-lg p-2.5 mb-4 break-words">
              {this.state.error.message || 'Unknown startup error'}
            </p>
            <button
              type="button"
              onClick={() => void clearCachesAndReload()}
              className="px-5 py-2.5 rounded-xl bg-red-800 hover:bg-red-700 text-white text-xs font-bold uppercase tracking-widest cursor-pointer transition"
            >
              Reset Cache &amp; Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Capture beforeinstallprompt IMMEDIATELY at boot so Android/PC Install App button never misses it!
declare global {
  interface BeforeInstallPromptEvent extends Event {
    readonly platforms: string[];
    readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
    prompt(): Promise<void>;
  }
  interface Window {
    __dlbInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__dlbInstallPrompt = e as BeforeInstallPromptEvent;
  window.dispatchEvent(new Event('dlb-pwa-prompt-ready'));
});

window.addEventListener('appinstalled', () => {
  window.__dlbInstallPrompt = null;
  window.dispatchEvent(new Event('dlb-pwa-installed'));
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .catch(() => undefined);
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>
);
