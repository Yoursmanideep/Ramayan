import React from 'react';
import type { AppTab } from '../../types/ramayana';

interface HeaderBarProps {
  activeTab: AppTab;
  hasScript: boolean;
  historyCount: number;
  audioCount: number;
  onSelectTab: (tab: AppTab, scrollTarget?: string) => void;
  onStartNew: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  activeTab,
  hasScript,
  historyCount,
  audioCount,
  onSelectTab,
  onStartNew,
}) => {
  return (
    <header className="sticky top-0 z-30 border-b border-purple-500/15 bg-[#08080D]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-6 py-4">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('home', 'top');
          }}
          className="font-display-te text-lg font-semibold tracking-wide text-[#F5F5FA] whitespace-nowrap shrink-0 hover:text-purple-300 transition-colors"
        >
          Valmiki Ramayana
        </a>

        <nav
          aria-label="Primary Navigation"
          className="hidden lg:flex items-center gap-6 text-sm text-[#B4B4D0]"
        >
          <button
            type="button"
            onClick={() => onSelectTab('home', 'top')}
            className={`hover:text-purple-300 underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'home' ? 'text-purple-300 underline' : ''
            }`}
          >
            Home
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('home', 'source-input')}
            className="hover:text-purple-300 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sarga Generator
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('history')}
            className={`hover:text-purple-300 underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'history' ? 'text-purple-300 underline' : ''
            }`}
          >
            Script History{historyCount > 0 ? ` (${historyCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('audio-library')}
            className={`hover:text-purple-300 underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'audio-library' ? 'text-purple-300 underline' : ''
            }`}
          >
            Audio Library{audioCount > 0 ? ` (${audioCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('settings')}
            className={`hover:text-purple-300 underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'settings' ? 'text-purple-300 underline' : ''
            }`}
          >
            Settings
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={
              hasScript ? onStartNew : () => onSelectTab('home', 'source-input')
            }
            className="rounded-md bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-400"
          >
            {hasScript ? 'New Sarga' : 'Start Script'}
          </button>
        </div>
      </div>

      {/* Compact mobile/tablet navigation strip */}
      <nav
        aria-label="Mobile Navigation"
        className="flex flex-wrap lg:hidden items-center justify-between sm:justify-start gap-x-2.5 gap-y-1.5 sm:gap-x-5 border-t border-purple-500/10 px-4 sm:px-6 py-2.5 text-[11px] sm:text-xs text-[#B4B4D0]"
      >
        <button
          type="button"
          onClick={() => onSelectTab('home', 'top')}
          className={`whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'home' ? 'text-purple-300 font-semibold' : ''
          }`}
        >
          Home
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('home', 'source-input')}
          className="whitespace-nowrap shrink-0 cursor-pointer"
        >
          Sarga Generator
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('history')}
          className={`whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'history' ? 'text-purple-300 font-semibold' : ''
          }`}
        >
          Script History
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('audio-library')}
          className={`whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'audio-library' ? 'text-purple-300 font-semibold' : ''
          }`}
        >
          Audio Library
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('settings')}
          className={`whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'settings' ? 'text-purple-300 font-semibold' : ''
          }`}
        >
          Settings
        </button>
      </nav>
    </header>
  );
};
