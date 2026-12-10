import {
  Activity,
  AlertTriangle,
  AudioLines,
  BookOpen,
  CheckCircle2,
  Clapperboard,
  Cpu,
  Film,
  FolderInput,
  Layers,
  LayoutDashboard,
  ListChecks,
  Settings,
  Subtitles,
  X,
  Youtube,
} from 'lucide-react';
import type { NavPageId } from '../shared/types';

export interface NavItem {
  id: NavPageId;
  label: string;
  section: 'Daily Automation' | 'Monitoring' | 'Advanced Setup';
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Command Center', section: 'Daily Automation' },
  { id: 'audio-studio', label: '1. Script & Audio Studio', section: 'Daily Automation' },
  { id: 'inputs', label: '2. Drive Monitor & Files', section: 'Daily Automation' },
  { id: 'youtube', label: '3. YouTube Publisher', section: 'Daily Automation' },
  { id: 'queue', label: 'Active Render Queue', section: 'Monitoring' },
  { id: 'completed', label: 'Completed Videos', section: 'Monitoring' },
  { id: 'failed', label: 'Failed Jobs', section: 'Monitoring' },
  { id: 'subtitles', label: 'Subtitle Settings', section: 'Advanced Setup' },
  { id: 'template', label: 'Layers & Timeline Rules', section: 'Advanced Setup' },
  { id: 'timeline', label: 'Timeline Preview', section: 'Advanced Setup' },
  { id: 'settings', label: 'General & API Keys', section: 'Advanced Setup' },
  { id: 'worker', label: 'System / Auth & Worker', section: 'Advanced Setup' },
  { id: 'tutorial', label: 'How-To & Tutorial', section: 'Advanced Setup' },
];

function getIcon(id: NavPageId) {
  switch (id) {
    case 'dashboard':
      return LayoutDashboard;
    case 'audio-studio':
      return AudioLines;
    case 'inputs':
      return FolderInput;
    case 'template':
      return Layers;
    case 'timeline':
      return Film;
    case 'subtitles':
      return Subtitles;
    case 'settings':
      return Settings;
    case 'queue':
      return ListChecks;
    case 'completed':
      return CheckCircle2;
    case 'youtube':
      return Youtube;
    case 'failed':
      return AlertTriangle;
    case 'worker':
      return Cpu;
    case 'tutorial':
      return BookOpen;
  }
}

interface SidebarProps {
  activePage: NavPageId;
  onSelectPage: (page: NavPageId) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  counts: {
    queue: number;
    completed: number;
    failed: number;
  };
}

export function Sidebar({
  activePage,
  onSelectPage,
  mobileOpen,
  onCloseMobile,
  counts,
}: SidebarProps) {
  const sections: Array<'Daily Automation' | 'Monitoring' | 'Advanced Setup'> = [
    'Daily Automation',
    'Monitoring',
    'Advanced Setup',
  ];

  const navContent = (
    <div className="flex h-full flex-col border-r border-[#1F1F2E] bg-[#08080D]">
      <div className="flex items-center justify-between border-b border-[#1F1F2E] px-5 py-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-purple-600 text-white">
            <Clapperboard className="h-4 w-4" />
          </div>
          <span className="truncate font-display text-sm font-semibold tracking-tight text-[#F5F5FA]">
            Ramayana Studio
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="rounded-md p-1 text-[#9494B0] hover:bg-[#141420] hover:text-white lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4" aria-label="Primary studio navigation">
        {sections.map((section) => (
          <div key={section}>
            <div className="px-3 pb-2 text-xs font-medium text-[#6C6C8A]">{section}</div>
            <div className="space-y-1">
              {NAV_ITEMS.filter((item) => item.section === section).map((item) => {
                const Icon = getIcon(item.id);
                const isActive = activePage === item.id;
                const count =
                  item.id === 'queue'
                    ? counts.queue
                    : item.id === 'completed'
                      ? counts.completed
                      : item.id === 'failed'
                        ? counts.failed
                        : null;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectPage(item.id);
                      onCloseMobile();
                    }}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-purple-600/15 text-purple-300 ring-1 ring-inset ring-purple-500/40'
                        : 'text-[#9494B0] hover:bg-[#13131C] hover:text-[#E2E2F0]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-purple-400' : 'text-[#6C6C8A]'}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {count !== null && count > 0 && (
                      <span className="font-mono text-xs tabular-nums text-[#9494B0]">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-[#1F1F2E] px-5 py-3.5 text-xs text-[#6C6C8A]">
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-purple-400" />
          <span>Autonomous Drive Studio</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden w-[260px] shrink-0 lg:block">{navContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-[260px] max-w-[82vw]">{navContent}</aside>
        </div>
      )}
    </>
  );
}
