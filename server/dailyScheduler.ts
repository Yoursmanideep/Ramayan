import type { AutomationRunner } from './automationRunner';
import { getAutopilotStatus, runScheduledSlotVideo } from './autopilot';
import {
  getDailySlotRun,
  getJsonSetting,
  listRecentDailySlotRuns,
  setJsonSetting,
  upsertDailySlotRun,
  type DailySlotRunRow,
} from './db';
import { sendStudioAlert } from './notifier';
import type { ScriptDurationMinutes, VoiceNameOption } from '../src/types/ramayana';

export interface DailySchedulerSettings {
  enabled: boolean;
  slotsIst: string[];
  leadMinutes: number;
  voiceName: VoiceNameOption;
  durationMinutes: ScriptDurationMinutes;
}

export interface DailySchedulerStatus {
  settings: DailySchedulerSettings;
  istNowDate: string;
  istNowTime: string;
  nextWakeSlot: {
    slotDate: string;
    slotTime: string;
    wakeTime: string;
    minutesUntilWake: number;
  } | null;
  todaySlots: Array<{
    slotKey: string;
    slotDate: string;
    slotTime: string;
    wakeTime: string;
    status: 'pending' | 'running' | 'scheduled' | 'waiting_image' | 'failed';
    verseRef: string | null;
    youtubeUrl: string | null;
    errorMessage: string | null;
  }>;
  recentRuns: DailySlotRunRow[];
  isSlotExecuting: boolean;
}

const DAILY_SCHEDULER_KEY = 'DAILY_SCHEDULER_V1';

export function getDefaultDailySchedulerSettings(): DailySchedulerSettings {
  return {
    enabled: false,
    slotsIst: ['09:00', '15:00', '19:00'],
    leadMinutes: 120,
    voiceName: 'Kore',
    durationMinutes: 5,
  };
}

export function getDailySchedulerSettings(): DailySchedulerSettings {
  const cfg = getJsonSetting<DailySchedulerSettings>(
    DAILY_SCHEDULER_KEY,
    getDefaultDailySchedulerSettings()
  );
  const validSlots = (Array.isArray(cfg.slotsIst) ? cfg.slotsIst : ['09:00', '15:00', '19:00'])
    .map((s) => String(s).trim())
    .filter((s) => /^\d{2}:\d{2}$/.test(s))
    .sort();
  return {
    ...cfg,
    slotsIst: validSlots.length > 0 ? validSlots : ['09:00', '15:00', '19:00'],
    leadMinutes: Math.max(15, Math.min(360, Number(cfg.leadMinutes) || 120)),
  };
}

export function saveDailySchedulerSettings(
  patch: Partial<DailySchedulerSettings>
): DailySchedulerSettings {
  const cur = getDailySchedulerSettings();
  const nextSlots = Array.isArray(patch.slotsIst)
    ? patch.slotsIst
        .map((s) => String(s).trim())
        .filter((s) => /^\d{2}:\d{2}$/.test(s))
        .sort()
    : cur.slotsIst;

  return setJsonSetting(DAILY_SCHEDULER_KEY, {
    ...cur,
    ...patch,
    slotsIst: nextSlots.length > 0 ? nextSlots : cur.slotsIst,
    leadMinutes: Math.max(15, Math.min(360, Number(patch.leadMinutes ?? cur.leadMinutes) || 120)),
  });
}

function getIstClock(now = new Date()): {
  dateStr: string;
  timeStr: string;
  minutesOfDay: number;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  let hh = Number(parts.find((p) => p.type === 'hour')?.value || '0');
  const mm = Number(parts.find((p) => p.type === 'minute')?.value || '0');
  if (hh === 24) hh = 0;

  return {
    dateStr: `${y}-${m}-${d}`,
    timeStr: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    minutesOfDay: hh * 60 + mm,
  };
}

function addDaysToYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function toMinutes(time24: string): number {
  const [h, m] = time24.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function subtractMinutesWrapped(time24: string, delta: number): string {
  const mins = (((toMinutes(time24) - delta) % 1440) + 1440) % 1440;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerExecuting = false;
let boundRunner: AutomationRunner | null = null;

async function executeSingleDailySlot(params: {
  runner: AutomationRunner;
  slotDate: string;
  slotTime: string;
  settings: DailySchedulerSettings;
}): Promise<void> {
  if (schedulerExecuting || getAutopilotStatus().running) return;

  const slotKey = `${params.slotDate}_${params.slotTime}`;
  schedulerExecuting = true;

  upsertDailySlotRun({
    slotKey,
    slotDate: params.slotDate,
    slotTime: params.slotTime,
    status: 'running',
    verseRef: null,
    baseName: null,
    youtubeUrl: null,
    errorMessage: null,
    notifiedFailure: false,
  });

  try {
    const result = await runScheduledSlotVideo({
      slotDate: params.slotDate,
      slotTime: params.slotTime,
      voiceName: params.settings.voiceName,
      durationMinutes: params.settings.durationMinutes,
      runner: params.runner,
    });

    upsertDailySlotRun({
      slotKey,
      slotDate: params.slotDate,
      slotTime: params.slotTime,
      status: 'scheduled',
      verseRef: result.ref,
      baseName: result.baseName,
      youtubeUrl: result.youtubeUrl,
      errorMessage: null,
      notifiedFailure: false,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Scheduled slot failed.';
    upsertDailySlotRun({
      slotKey,
      slotDate: params.slotDate,
      slotTime: params.slotTime,
      status: 'failed',
      verseRef: null,
      baseName: null,
      youtubeUrl: null,
      errorMessage: errMsg,
      notifiedFailure: true,
    });

    await sendStudioAlert({
      level: 'error',
      category: 'failure',
      title: `24/7 Slot Failed (${params.slotDate} ${params.slotTime} IST)`,
      message: `${errMsg} — Open Studio to inspect or fix in 1 click.`,
      actionLabel: 'Open Studio',
      actionType: 'retry',
    });
  } finally {
    schedulerExecuting = false;
  }
}

async function tickDailyScheduler(): Promise<void> {
  if (!boundRunner || schedulerExecuting) return;
  const settings = getDailySchedulerSettings();
  if (!settings.enabled) return;
  if (getAutopilotStatus().running) return;

  const clock = getIstClock();
  const today = clock.dateStr;

  // Check if any today slot is currently inside its wake-up prep window: [slotMin - leadMinutes, slotMin - 2]
  for (const slotTime of settings.slotsIst) {
    const slotKey = `${today}_${slotTime}`;
    const existing = getDailySlotRun(slotKey);
    if (existing && (existing.status === 'scheduled' || existing.status === 'running')) {
      continue;
    }
    // Avoid auto-looping immediately on a failed slot unless at least 15 mins passed & retry is sensible, or require manual/auto cooldown
    if (existing && existing.status === 'failed') {
      const ageMs = Date.now() - Date.parse(existing.updatedAt || '');
      if (!Number.isFinite(ageMs) || ageMs < 20 * 60_000) {
        continue;
      }
    }

    const slotMin = toMinutes(slotTime);
    const wakeMin = slotMin - settings.leadMinutes;

    if (clock.minutesOfDay >= wakeMin && clock.minutesOfDay < slotMin - 2) {
      await executeSingleDailySlot({
        runner: boundRunner,
        slotDate: today,
        slotTime,
        settings,
      });
      break;
    }
  }
}

export function startDailyScheduler(runner: AutomationRunner): void {
  boundRunner = runner;
  if (schedulerTimer) return;

  // Recover any stale "running" slot left over from an abrupt reboot
  const clock = getIstClock();
  const settings = getDailySchedulerSettings();
  for (const slotTime of settings.slotsIst) {
    const key = `${clock.dateStr}_${slotTime}`;
    const row = getDailySlotRun(key);
    if (row && row.status === 'running') {
      upsertDailySlotRun({
        ...row,
        status: 'failed',
        errorMessage: 'Interrupted by server restart — eligible for auto-retry in prep window.',
      });
    }
  }

  schedulerTimer = setInterval(() => {
    void tickDailyScheduler();
  }, 30_000);

  setTimeout(() => {
    void tickDailyScheduler();
  }, 6000);
}

export async function triggerNextOpenSlotNow(): Promise<DailySlotRunRow> {
  if (!boundRunner) {
    throw new Error('Studio runner is not ready yet.');
  }
  if (schedulerExecuting || getAutopilotStatus().running) {
    throw new Error('A video automation run is already in progress.');
  }

  const settings = getDailySchedulerSettings();
  const clock = getIstClock();

  let chosenDate = clock.dateStr;
  let chosenTime = settings.slotsIst[0] || '09:00';
  let found = false;

  for (let dayOffset = 0; dayOffset <= 7 && !found; dayOffset++) {
    const d = addDaysToYmd(clock.dateStr, dayOffset);
    for (const st of settings.slotsIst) {
      if (dayOffset === 0 && toMinutes(st) <= clock.minutesOfDay + 5) {
        continue;
      }
      const existing = getDailySlotRun(`${d}_${st}`);
      if (!existing || existing.status === 'failed') {
        chosenDate = d;
        chosenTime = st;
        found = true;
        break;
      }
    }
  }

  void executeSingleDailySlot({
    runner: boundRunner,
    slotDate: chosenDate,
    slotTime: chosenTime,
    settings,
  });

  return {
    slotKey: `${chosenDate}_${chosenTime}`,
    slotDate: chosenDate,
    slotTime: chosenTime,
    status: 'running',
    verseRef: null,
    baseName: null,
    youtubeUrl: null,
    errorMessage: null,
    notifiedFailure: false,
    updatedAt: new Date().toISOString(),
  };
}

export function getDailySchedulerStatus(): DailySchedulerStatus {
  const settings = getDailySchedulerSettings();
  const clock = getIstClock();

  const todaySlots = settings.slotsIst.map((slotTime) => {
    const slotKey = `${clock.dateStr}_${slotTime}`;
    const existing = getDailySlotRun(slotKey);
    return {
      slotKey,
      slotDate: clock.dateStr,
      slotTime,
      wakeTime: subtractMinutesWrapped(slotTime, settings.leadMinutes),
      status: (existing?.status ?? 'pending') as DailySchedulerStatus['todaySlots'][number]['status'],
      verseRef: existing?.verseRef ?? null,
      youtubeUrl: existing?.youtubeUrl ?? null,
      errorMessage: existing?.errorMessage ?? null,
    };
  });

  // Compute next upcoming wake-up time
  let nextWakeSlot: DailySchedulerStatus['nextWakeSlot'] = null;
  for (let dayOffset = 0; dayOffset <= 2 && !nextWakeSlot; dayOffset++) {
    const d = addDaysToYmd(clock.dateStr, dayOffset);
    for (const st of settings.slotsIst) {
      const existing = getDailySlotRun(`${d}_${st}`);
      if (existing && existing.status === 'scheduled') continue;
      const wakeMin = toMinutes(st) - settings.leadMinutes;
      const absWakeMin = dayOffset * 1440 + wakeMin;
      const diff = absWakeMin - clock.minutesOfDay;
      if (diff >= -5) {
        nextWakeSlot = {
          slotDate: d,
          slotTime: st,
          wakeTime: subtractMinutesWrapped(st, settings.leadMinutes),
          minutesUntilWake: Math.max(0, diff),
        };
        break;
      }
    }
  }

  return {
    settings,
    istNowDate: clock.dateStr,
    istNowTime: clock.timeStr,
    nextWakeSlot,
    todaySlots,
    recentRuns: listRecentDailySlotRuns(12),
    isSlotExecuting: schedulerExecuting,
  };
}
