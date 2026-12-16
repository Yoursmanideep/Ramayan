import { AutomationRunner } from '../server/automationRunner';
import { runScheduledSlotVideo } from '../server/autopilot';
import {
  applyCloudControlOverrides,
  backupCloudStateToDrive,
  bootstrapCloudEnvironment,
  writeCloudLiveStatusSnapshot,
} from '../server/cloudStateSync';
import { getDailySchedulerSettings } from '../server/dailyScheduler';
import { getDailySlotRun, upsertDailySlotRun } from '../server/db';
import { refreshDiscoveredModels } from '../server/modelManager';
import { getNotifierSettings, saveNotifierSettings, sendStudioAlert } from '../server/notifier';
import { startBackgroundWorker } from '../server/youtubeStudio/worker';
import { getValidYouTubeAccessToken, syncYouTubePlaylists } from '../server/youtubeStudio/youtube';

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

function pickTargetSlot(slotsIst: string[], overrideRaw: string): {
  slotDate: string;
  slotTime: string;
} {
  const clock = getIstClock();
  const normalizedSlots = slotsIst.length > 0 ? slotsIst : ['09:00', '15:00', '19:00'];

  if (/^\d{2}:\d{2}$/.test(overrideRaw)) {
    const todayKey = `${clock.dateStr}_${overrideRaw}`;
    const existing = getDailySlotRun(todayKey);
    if (!existing || existing.status === 'failed') {
      return { slotDate: clock.dateStr, slotTime: overrideRaw };
    }
    return { slotDate: addDaysToYmd(clock.dateStr, 1), slotTime: overrideRaw };
  }

  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const d = addDaysToYmd(clock.dateStr, dayOffset);
    for (const st of normalizedSlots) {
      if (dayOffset === 0 && toMinutes(st) <= clock.minutesOfDay + 5) {
        continue;
      }
      const existing = getDailySlotRun(`${d}_${st}`);
      if (!existing || existing.status === 'failed') {
        return { slotDate: d, slotTime: st };
      }
    }
  }

  return { slotDate: addDaysToYmd(clock.dateStr, 1), slotTime: normalizedSlots[0] };
}

async function main() {
  const action = (process.env.CLOUD_ACTION || 'serverless').trim();
  const slotOverride = (process.env.SLOT_OVERRIDE || 'auto').trim();

  const runner = new AutomationRunner();
  const boot = await bootstrapCloudEnvironment(runner.driveAuth);
  const ctrlOverride = await applyCloudControlOverrides().catch(() => ({ applied: false, updatedAt: null }));
  console.log(
    `[GitHub Autopilot] Bootstrapped from env: [${boot.restoredFromEnv.join(', ')}], restoredFromDrive=${boot.restoredFromDrive}, overrideApplied=${ctrlOverride.applied}`
  );

  // Allow optional GitHub Secrets notification settings override
  const envNtfy = process.env.NTFY_TOPIC?.trim();
  const envWebhook = process.env.WEBHOOK_URL?.trim();
  if (envNtfy || envWebhook) {
    const cur = getNotifierSettings();
    saveNotifierSettings({
      enabled: true,
      ntfyTopic: envNtfy || cur.ntfyTopic,
      webhookUrl: envWebhook || cur.webhookUrl,
    });
  }

  await refreshDiscoveredModels(false).catch(() => {});
  await runner.checkFfmpegAvailability();

  const driveToken = await runner.driveAuth.getAccessToken();
  if (!driveToken) {
    throw new Error(
      'Missing Google Drive permanent auth. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_DRIVE_REFRESH_TOKEN in GitHub Secrets.'
    );
  }

  // Eagerly exchange YOUTUBE_REFRESH_TOKEN on fresh VMs before checking channel status
  await getValidYouTubeAccessToken();

  if (action === 'health' || action === 'sync-only') {
    if (ctrlOverride.applied) {
      await backupCloudStateToDrive(driveToken, true).catch(() => {});
    }
    await writeCloudLiveStatusSnapshot(undefined, runner.getStatus()).catch(() => {});
    const scheduler = getDailySchedulerSettings();
    const target = pickTargetSlot(scheduler.slotsIst, slotOverride);
    console.log(
      `[GitHub Autopilot] ${action === 'sync-only' ? 'Cloud control sync' : 'Health check'} passed cleanly (Drive + YouTube tokens verified). Next open IST slot: ${target.slotDate} ${target.slotTime} IST`
    );
    process.exit(0);
  }

  await runner.start();
  startBackgroundWorker(runner.driveAuth, { skipTimerLoop: true });
  await syncYouTubePlaylists().catch(() => {});

  const scheduler = getDailySchedulerSettings();
  if (!scheduler.enabled && process.env.GITHUB_EVENT_NAME === 'schedule') {
    await writeCloudLiveStatusSnapshot(undefined, runner.getStatus()).catch(() => {});
    console.log('[GitHub Autopilot] 24/7 Scheduler is paused in Cloud Studio settings. Exiting cron tick cleanly.');
    runner.stop();
    process.exit(0);
  }

  const { slotDate, slotTime } = pickTargetSlot(scheduler.slotsIst, slotOverride);
  const slotKey = `${slotDate}_${slotTime}`;

  const existing = getDailySlotRun(slotKey);
  if (existing && existing.status === 'scheduled') {
    await writeCloudLiveStatusSnapshot(undefined, runner.getStatus()).catch(() => {});
    console.log(`[GitHub Autopilot] Slot ${slotKey} is already scheduled cleanly. Skipping.`);
    runner.stop();
    process.exit(0);
  }

  // On automatic scheduled cron retries (:07 / :37 redundancy), skip if this slot already failed recently
  // with a channel/asset limit so we don't repeat failed YouTube upload calls twice in the same window.
  if (
    process.env.GITHUB_EVENT_NAME === 'schedule' &&
    existing?.status === 'failed' &&
    existing.updatedAt &&
    Date.now() - Date.parse(existing.updatedAt) < 90 * 60_000
  ) {
    await writeCloudLiveStatusSnapshot(undefined, runner.getStatus()).catch(() => {});
    console.log(
      `[GitHub Autopilot] Slot ${slotKey} already attempted recently (${existing.errorMessage || 'failed'}). Skipping redundant cron tick.`
    );
    runner.stop();
    process.exit(0);
  }

  // Enforce strict anti-spam daily limit: max 3 scheduled videos per IST day
  const scheduledCountForDate = scheduler.slotsIst.filter((st) => {
    const row = getDailySlotRun(`${slotDate}_${st}`);
    return row?.status === 'scheduled';
  }).length;
  if (scheduledCountForDate >= 3) {
    await writeCloudLiveStatusSnapshot(undefined, runner.getStatus()).catch(() => {});
    console.log(`[GitHub Autopilot] Daily max limit (3/day) already scheduled for ${slotDate}. Skipping.`);
    runner.stop();
    process.exit(0);
  }

  console.log(`[GitHub Autopilot] Starting end-to-end episode pipeline for slot ${slotDate} ${slotTime} IST...`);
  upsertDailySlotRun({
    slotKey,
    slotDate,
    slotTime,
    status: 'running',
    verseRef: null,
    baseName: null,
    youtubeUrl: null,
    errorMessage: null,
    notifiedFailure: false,
  });

  try {
    const result = await runScheduledSlotVideo({
      slotDate,
      slotTime,
      voiceName: scheduler.voiceName || 'Kore',
      durationMinutes: scheduler.durationMinutes || 5,
      runner,
    });

    upsertDailySlotRun({
      slotKey,
      slotDate,
      slotTime,
      status: 'scheduled',
      verseRef: result.ref,
      baseName: result.baseName,
      youtubeUrl: result.youtubeUrl,
      errorMessage: null,
      notifiedFailure: false,
    });

    const freshDriveToken = await runner.driveAuth.getAccessToken();
    if (freshDriveToken) {
      await backupCloudStateToDrive(freshDriveToken, true).catch(() => {});
    }
    await writeCloudLiveStatusSnapshot(undefined, runner.getStatus()).catch(() => {});

    console.log(
      `[GitHub Autopilot] Completed & scheduled ${result.ref} (${result.baseName}) -> ${result.youtubeUrl || 'YouTube'}`
    );
    runner.stop();
    process.exit(0);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`[GitHub Autopilot] Slot ${slotKey} failed:`, errMsg);

    upsertDailySlotRun({
      slotKey,
      slotDate,
      slotTime,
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
      title: `GitHub Autopilot Slot Failed (${slotDate} ${slotTime} IST)`,
      message: `${errMsg} — Fix in Drive/Studio and re-run workflow_dispatch.`,
      actionLabel: 'Open GitHub Actions',
      actionType: 'retry',
    }).catch(() => {});

    const freshDriveToken = await runner.driveAuth.getAccessToken().catch(() => null);
    if (freshDriveToken) {
      await backupCloudStateToDrive(freshDriveToken, true).catch(() => {});
    }
    await writeCloudLiveStatusSnapshot(undefined, runner.getStatus()).catch(() => {});

    runner.stop();
    process.exit(1);
  }
}

void main();
