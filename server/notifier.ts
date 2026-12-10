import {
  addStudioNotification,
  getJsonSetting,
  listStudioNotifications,
  markAllNotificationsRead,
  setJsonSetting,
  type StudioNotificationRow,
} from './db';

export interface NotifierSettings {
  enabled: boolean;
  ntfyTopic: string;
  ntfyServerUrl: string;
  webhookUrl: string;
  notifyOnSuccess: boolean;
  notifyOnFailure: boolean;
  notifyOnMissingImage: boolean;
}

const NOTIFIER_KEY = 'NOTIFIER_SETTINGS_V1';

export function getDefaultNotifierSettings(): NotifierSettings {
  return {
    enabled: true,
    ntfyTopic: '',
    ntfyServerUrl: 'https://ntfy.sh',
    webhookUrl: '',
    notifyOnSuccess: true,
    notifyOnFailure: true,
    notifyOnMissingImage: true,
  };
}

export function getNotifierSettings(): NotifierSettings {
  return getJsonSetting<NotifierSettings>(NOTIFIER_KEY, getDefaultNotifierSettings());
}

export function saveNotifierSettings(patch: Partial<NotifierSettings>): NotifierSettings {
  const current = getNotifierSettings();
  return setJsonSetting(NOTIFIER_KEY, {
    ...current,
    ...patch,
    ntfyTopic: (patch.ntfyTopic ?? current.ntfyTopic).trim().replace(/[^a-zA-Z0-9_-]/g, ''),
    ntfyServerUrl: (patch.ntfyServerUrl ?? current.ntfyServerUrl).trim().replace(/\/+$/, '') || 'https://ntfy.sh',
    webhookUrl: (patch.webhookUrl ?? current.webhookUrl).trim(),
  });
}

export function getNotifications(limit = 25): StudioNotificationRow[] {
  return listStudioNotifications(limit);
}

export function acknowledgeNotifications(): void {
  markAllNotificationsRead();
}

export async function sendStudioAlert(params: {
  level: 'info' | 'warn' | 'error' | 'success';
  title: string;
  message: string;
  actionLabel?: string | null;
  actionType?: string | null;
  category?: 'failure' | 'missing_image' | 'success' | 'info';
}): Promise<StudioNotificationRow> {
  const row = addStudioNotification({
    level: params.level,
    title: params.title,
    message: params.message,
    actionLabel: params.actionLabel ?? null,
    actionType: params.actionType ?? null,
  });

  const cfg = getNotifierSettings();
  if (!cfg.enabled) return row;

  const cat = params.category ?? (params.level === 'error' ? 'failure' : params.level === 'success' ? 'success' : 'info');
  if (cat === 'failure' && !cfg.notifyOnFailure) return row;
  if (cat === 'missing_image' && !cfg.notifyOnMissingImage) return row;
  if (cat === 'success' && !cfg.notifyOnSuccess) return row;

  // 1. Free ntfy.sh mobile/browser push notification (zero cost)
  if (cfg.ntfyTopic) {
    const priority = params.level === 'error' ? '4' : params.level === 'warn' ? '4' : '3';
    const targetUrl = `${cfg.ntfyServerUrl}/${encodeURIComponent(cfg.ntfyTopic)}`;
    void fetch(targetUrl, {
      method: 'POST',
      headers: {
        Title: params.title.replace(/[^\x20-\x7E]/g, ' ').slice(0, 120),
        Priority: priority,
        Tags: params.level === 'error' ? 'warning,movie_camera' : params.level === 'success' ? 'white_check_mark,movie_camera' : 'bell',
      },
      body: params.message,
      signal: AbortSignal.timeout(8_000),
    }).catch(() => {});
  }

  // 2. Optional Discord / Slack / custom JSON webhook
  if (cfg.webhookUrl && /^https?:\/\//i.test(cfg.webhookUrl)) {
    void fetch(cfg.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: `**${params.title}**\n${params.message}`,
        title: params.title,
        message: params.message,
        level: params.level,
        timestamp: row.createdAt,
      }),
      signal: AbortSignal.timeout(8_000),
    }).catch(() => {});
  }

  return row;
}
