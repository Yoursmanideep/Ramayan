import {
  Activity,
  AlertTriangle,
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
} from 'lucide-react';
import type { NavPageId } from '../shared/types';

export interface NavItem {
  id: NavPageId;
  label: string;
  section: 'Production' | 'Configuration' | 'Operations';
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', section: 'Production' },
  { id: 'inputs', label: 'Input Files', section: 'Production' },
  { id: 'queue', label: 'Processing Queue', section: 'Production' },
  { id: 'completed', label: 'Completed Videos', section: 'Production' },
  { id: 'failed', label: 'Failed Jobs', section: 'Production' },
  { id: 'template', label: 'Template Configuration', section: 'Configuration' },
  { id: 'timeline', label: 'Timeline Preview', section: 'Configuration' },
  { id: 'subtitles', label: 'Subtitle Settings', section: 'Configuration' },
  { id: 'settings', label: 'General Settings', section: 'Configuration' },
  { id: 'worker', label: 'System / Worker Status', section: 'Operations' },
];

function getIcon(id: NavPageId) {
  switch (id) {
    case 'dashboard':
      return LayoutDashboard;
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
    case 'failed':
      return AlertTriangle;
    case 'worker':
      return Cpu;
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
  const sections: Array<'Production' | 'Configuration' | 'Operations'> = [
    'Production',
    'Configuration',
    'Operations',
  ];

  const navContent = (
    <div className="flex h-full flex-col border-r border-[#242A38] bg-[#0F1218]">
      <div className="flex items-center justify-between border-b border-[#242A38] px-5 py-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-600 to-purple-600 text-white">
            <Clapperboard className="h-4 w-4" />
          </div>
          <span className="truncate font-display text-sm font-semibold tracking-tight text-[#F1F5F9]">
            Ramayana Studio
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="rounded-md p-1 text-[#94A3B8] hover:bg-[#1B202C] hover:text-white lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4" aria-label="Primary studio navigation">
        {sections.map((section) => (
          <div key={section}>
            <div className="px-3 pb-2 text-xs font-medium text-[#64748B]">{section}</div>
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
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-blue-600/15 text-blue-300 ring-1 ring-inset ring-blue-500/30'
                        : 'text-[#94A3B8] hover:bg-[#171B24] hover:text-[#E2E8F0]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-blue-400' : 'text-[#64748B]'}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {count !== null && count > 0 && (
                      <span className="font-mono text-xs tabular-nums text-[#94A3B8]">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-[#242A38] px-5 py-3.5 text-xs text-[#64748B]">
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-purple-400" />
          <span>DaVinci Resolve Pipeline</span>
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
