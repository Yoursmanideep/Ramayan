import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { AppSettings, VideoQueueItem } from '../../lib/ramayanam';

interface CalendarViewProps {
  settings: AppSettings;
  videos: VideoQueueItem[];
  onInspectVideo: (id: string) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function CalendarView({ settings, videos, onInspectVideo }: CalendarViewProps) {
  const initialDate = useMemo(() => {
    const firstScheduled = videos.find((v) => v.scheduledDate)?.scheduledDate;
    if (firstScheduled) {
      const [y, m] = firstScheduled.split('-').map(Number);
      if (y && m) return new Date(y, m - 1, 1);
    }
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }, [videos]);

  const [monthCursor, setMonthCursor] = useState<Date>(initialDate);

  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const monthLabel = monthCursor.toLocaleString('en-US', { month: 'long', year: 'numeric' });

  const calendarCells = useMemo(() => {
    const firstDayOfWeek = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateStr: string | null; dayNum: number | null }> = [];

    for (let i = 0; i < firstDayOfWeek; i++) {
      cells.push({ dateStr: null, dayNum: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      cells.push({ dateStr: `${year}-${mm}-${dd}`, dayNum: d });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ dateStr: null, dayNum: null });
    }
    return cells;
  }, [year, month]);

  const videosByDate = useMemo(() => {
    const map = new Map<string, VideoQueueItem[]>();
    for (const v of videos) {
      if (!v.scheduledDate) continue;
      const list = map.get(v.scheduledDate) || [];
      list.push(v);
      map.set(v.scheduledDate, list);
    }
    return map;
  }, [videos]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-['Outfit'] text-2xl font-semibold text-slate-50">
            Content Calendar
          </h1>
          <p className="text-sm text-slate-400">
            Daily automated publication schedule · Default slot {settings.dailyTime} ({settings.timezone}) · Every {settings.frequencyDays} day(s)
          </p>
        </div>

        <div className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-[#111827] p-1 self-start">
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => setMonthCursor(new Date(year, month - 1, 1))}
            className="rounded-md p-1.5 text-slate-300 hover:bg-slate-800 hover:text-slate-100"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[140px] text-center font-['Outfit'] text-sm font-semibold text-slate-100">
            {monthLabel}
          </span>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => setMonthCursor(new Date(year, month + 1, 1))}
            className="rounded-md p-1.5 text-slate-300 hover:bg-slate-800 hover:text-slate-100"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-800/90 bg-[#111827]">
        <div className="grid grid-cols-7 border-b border-slate-800 bg-slate-900/70">
          {WEEKDAYS.map((day) => (
            <div
              key={day}
              className="px-3 py-2.5 text-center text-xs font-medium text-slate-400"
            >
              {day}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 divide-x divide-y divide-slate-800/80">
          {calendarCells.map((cell, idx) => {
            const items = cell.dateStr ? videosByDate.get(cell.dateStr) || [] : [];
            return (
              <div
                key={idx}
                className={`min-h-[112px] p-2.5 ${
                  cell.dateStr ? 'bg-[#111827]' : 'bg-[#0B0F17]/60'
                }`}
              >
                {cell.dayNum !== null && (
                  <div className="font-mono text-xs font-medium text-slate-400 tabular-nums">
                    {cell.dayNum}
                  </div>
                )}
                <div className="mt-1.5 space-y-1.5">
                  {items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onInspectVideo(item.id)}
                      className={`w-full rounded-md border px-2 py-1.5 text-left text-[11px] transition-colors ${
                        item.status === 'PUBLISHED'
                          ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-200 hover:border-emerald-400'
                          : item.status === 'FAILED'
                            ? 'border-rose-500/30 bg-rose-950/30 text-rose-200 hover:border-rose-400'
                            : 'border-purple-500/30 bg-purple-950/25 text-purple-200 hover:border-purple-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 font-mono font-semibold tabular-nums">
                        <span>S{item.sarga}.{item.shloka}</span>
                        <span>{item.scheduledTime}</span>
                      </div>
                      <div className="truncate text-slate-200">
                        {item.title || item.originalFilename}
                      </div>
                      <div className="text-[10px] text-slate-400">{item.status}</div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
