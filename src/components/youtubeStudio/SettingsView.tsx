import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  FileText,
  Globe2,
  Plus,
  RotateCcw,
  Save,
  Tags,
  X,
} from 'lucide-react';
import {
  AppSettings,
  DEFAULT_DESCRIPTION_TEMPLATE,
  DEFAULT_TAGS,
  DEFAULT_TITLE_TEMPLATE,
  NumberingMode,
  OperatingMode,
  SchedulingMode,
  formatYouTubeTitle,
  parseIitkSourceUrl,
  validateYouTubeTags,
} from '../../lib/ramayanam';
import { saveSettings, type YouTubePlaylist } from '../../types/youtubeApi';

interface SettingsViewProps {
  settings: AppSettings;
  playlists: YouTubePlaylist[];
  onSettingsUpdated: (next: AppSettings) => void;
}

type SettingsSubTab = 'general' | 'schedule' | 'templates' | 'tags';

const TIMEZONES = [
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
  'UTC',
];

export function SettingsView({ settings, playlists, onSettingsUpdated }: SettingsViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<SettingsSubTab>('general');
  const [form, setForm] = useState<AppSettings>(settings);
  const [newTag, setNewTag] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const tagValidation = useMemo(() => validateYouTubeTags(form.defaultTags), [form.defaultTags]);

  const titlePreview = useMemo(
    () => formatYouTubeTitle(form.titleTemplate, form.nextSarga, form.nextShloka),
    [form.titleTemplate, form.nextSarga, form.nextShloka]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavedNotice(null);

    if (!tagValidation.valid) {
      setActiveSubTab('tags');
      setErrorMsg(tagValidation.errors.join(' '));
      return;
    }

    setSaving(true);
    try {
      const updated = await saveSettings({
        channelTitle: form.channelTitle,
        defaultPlaylistId: form.defaultPlaylistId,
        defaultPlaylistTitle: form.defaultPlaylistTitle,
        schedulingMode: form.schedulingMode,
        dailyTime: form.dailyTime,
        frequencyDays: form.frequencyDays,
        timezone: form.timezone,
        language: form.language,
        contentSeries: form.contentSeries,
        madeForKids: form.madeForKids,
        sourceBaseUrl: form.sourceBaseUrl,
        kandaNumber: form.kandaNumber,
        titleTemplate: form.titleTemplate,
        descriptionTemplate: form.descriptionTemplate,
        defaultTags: tagValidation.tags,
        numberingMode: form.numberingMode,
        nextSarga: form.nextSarga,
        nextShloka: form.nextShloka,
        operatingMode: form.operatingMode,
        requirePublishApproval: form.requirePublishApproval,
        autoScanCompletedDrive: form.autoScanCompletedDrive,
        publishedFolderId: form.publishedFolderId,
        publishedFolderName: form.publishedFolderName,
      });
      onSettingsUpdated(updated);
      setSavedNotice('All permanent default settings saved to database.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddTag = () => {
    const clean = newTag.trim();
    if (!clean) return;
    if (!form.defaultTags.includes(clean)) {
      setForm({ ...form, defaultTags: [...form.defaultTags, clean] });
    }
    setNewTag('');
  };

  const handleSourceUrlChange = (value: string) => {
    const parsed = parseIitkSourceUrl(value);
    if (parsed.kanda && parsed.sarga && parsed.shloka) {
      setForm({
        ...form,
        sourceBaseUrl: value,
        kandaNumber: parsed.kanda,
        nextSarga: parsed.sarga,
        nextShloka: parsed.shloka,
      });
    } else {
      setForm({ ...form, sourceBaseUrl: value });
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-4">
      {/* Compact Header with Always-Visible Save CTA */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-['Outfit'] text-xl font-semibold text-slate-50">
            Permanent Default Settings
          </h1>
          <p className="text-xs text-slate-400">
            Saved permanently in SQLite across refreshes and restarts. Automatically applied to future uploads.
          </p>
        </div>

        <button
          type="submit"
          disabled={saving || !tagValidation.valid}
          className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50 self-start whitespace-nowrap"
        >
          <Save className="h-3.5 w-3.5" />
          <span>{saving ? 'Saving...' : 'Save Permanent Defaults'}</span>
        </button>
      </div>

      {savedNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/25 px-4 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{savedNotice}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Clean Sub-Tabs to eliminate vertical scrolling */}
      <div
        role="tablist"
        aria-label="Settings categories"
        className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/80 pb-2.5"
      >
        {(
          [
            { id: 'general', label: 'Channel & Source', icon: Globe2 },
            { id: 'schedule', label: 'Schedule & Numbering', icon: CalendarClock },
            { id: 'templates', label: 'Title & Description', icon: FileText },
            { id: 'tags', label: `YouTube Tags (${form.defaultTags.length})`, icon: Tags },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'border-purple-500/40 bg-purple-500/15 text-purple-300'
                  : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:bg-slate-800/80'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: Channel, Playlist, Series & Source */}
      {activeSubTab === 'general' && (
        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
            Channel, Series, Playlist & IIT Kanpur Source
          </h2>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="set-channel-title" className="block text-xs text-slate-300">
                Channel Name
              </label>
              <input
                id="set-channel-title"
                type="text"
                value={form.channelTitle}
                onChange={(e) => setForm({ ...form, channelTitle: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="set-default-playlist" className="block text-xs text-slate-300">
                Default Playlist (Applied to future videos)
              </label>
              {playlists.length > 0 ? (
                <select
                  id="set-default-playlist"
                  value={form.defaultPlaylistId}
                  onChange={(e) => {
                    const pl = playlists.find((p) => p.id === e.target.value);
                    setForm({
                      ...form,
                      defaultPlaylistId: e.target.value,
                      defaultPlaylistTitle: pl?.title || form.defaultPlaylistTitle,
                    });
                  }}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                >
                  <option value="">{form.defaultPlaylistTitle}</option>
                  {playlists.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.title}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="set-default-playlist"
                  type="text"
                  value={form.defaultPlaylistTitle}
                  onChange={(e) => setForm({ ...form, defaultPlaylistTitle: e.target.value })}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                />
              )}
            </div>

            <div>
              <label htmlFor="set-series" className="block text-xs text-slate-300">
                Content Series
              </label>
              <input
                id="set-series"
                type="text"
                value={form.contentSeries}
                onChange={(e) => setForm({ ...form, contentSeries: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="set-language" className="block text-xs text-slate-300">
                Language
              </label>
              <input
                id="set-language"
                type="text"
                value={form.language}
                onChange={(e) => setForm({ ...form, language: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="set-kanda" className="block text-xs text-slate-300">
                Kanda Number (1 = Bala Kanda)
              </label>
              <input
                id="set-kanda"
                type="number"
                min={1}
                max={7}
                value={form.kandaNumber}
                onChange={(e) =>
                  setForm({ ...form, kandaNumber: Math.max(1, Number(e.target.value) || 1) })
                }
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>

            <div>
              <span className="block text-xs text-slate-300">Default Audience Preference</span>
              <div className="mt-2.5 flex items-center gap-4 text-xs">
                <label className="flex items-center gap-1.5 text-slate-200 cursor-pointer">
                  <input
                    type="radio"
                    name="set-kids"
                    checked={!form.madeForKids}
                    onChange={() => setForm({ ...form, madeForKids: false })}
                    className="accent-purple-500"
                  />
                  <span>Not made for kids</span>
                </label>
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="radio"
                    name="set-kids"
                    checked={form.madeForKids}
                    onChange={() => setForm({ ...form, madeForKids: true })}
                    className="accent-purple-500"
                  />
                  <span>Made for kids</span>
                </label>
              </div>
            </div>

            <div className="md:col-span-2 lg:col-span-3">
              <label htmlFor="set-source-url" className="block text-xs text-slate-300">
                IIT Kanpur Heritage Source Website URL
              </label>
              <input
                id="set-source-url"
                type="url"
                value={form.sourceBaseUrl}
                onChange={(e) => handleSourceUrlChange(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Also editable directly on the Dashboard first screen. Entering a verse URL like /VRAM/1.1.2 updates starting Kanda/Sarga/Shloka automatically.
              </p>
            </div>

            <div className="md:col-span-2 lg:col-span-3 rounded-lg border border-slate-800 bg-slate-900/50 p-3.5 space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    Google Drive COMPLETED/ Auto-Queue &amp; Published Archive
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Automatically discovers rendered .mp4 videos from Drive COMPLETED/ and optionally moves them after YouTube upload.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={Boolean(form.autoScanCompletedDrive)}
                    onChange={(e) => setForm({ ...form, autoScanCompletedDrive: e.target.checked })}
                    className="accent-purple-500"
                  />
                  <span>Auto-scan Drive COMPLETED/</span>
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400">
                    Optional Drive Published Archive Folder ID (moves MP4 after YouTube upload)
                  </label>
                  <input
                    type="text"
                    value={form.publishedFolderId}
                    onChange={(e) => setForm({ ...form, publishedFolderId: e.target.value.trim() })}
                    placeholder="Leave empty to keep MP4 in COMPLETED/"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400">
                    Optional Archive Folder Display Label
                  </label>
                  <input
                    type="text"
                    value={form.publishedFolderName}
                    onChange={(e) => setForm({ ...form, publishedFolderName: e.target.value })}
                    placeholder="e.g. PUBLISHED"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Tab 2: Scheduling & Numbering Defaults */}
      {activeSubTab === 'schedule' && (
        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
            Daily Scheduling, Numbering & Automation Modes
          </h2>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <div>
              <label htmlFor="set-sched-mode" className="block text-xs text-slate-300">
                Default Scheduling Mode
              </label>
              <select
                id="set-sched-mode"
                value={form.schedulingMode}
                onChange={(e) =>
                  setForm({ ...form, schedulingMode: e.target.value as SchedulingMode })
                }
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              >
                <option value="automatic">Fixed 3x/Day Slots (9 AM · 3 PM · 7 PM)</option>
                <option value="manual">Manual Scheduling</option>
              </select>
            </div>

            <div>
              <label htmlFor="set-daily-time" className="block text-xs text-slate-300">
                Auto Slots (Fixed)
              </label>
              <input
                id="set-daily-time"
                type="text"
                readOnly
                value="09:00 · 15:00 · 19:00"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-purple-300"
              />
            </div>

            <div>
              <label htmlFor="set-freq-days" className="block text-xs text-slate-300">
                Frequency (Days between videos)
              </label>
              <input
                id="set-freq-days"
                type="number"
                min={1}
                max={30}
                value={form.frequencyDays}
                onChange={(e) =>
                  setForm({ ...form, frequencyDays: Math.max(1, Number(e.target.value) || 1) })
                }
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="set-timezone" className="block text-xs text-slate-300">
                Timezone
              </label>
              <select
                id="set-timezone"
                value={form.timezone}
                onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              >
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="set-num-mode" className="block text-xs text-slate-300">
                Numbering Mode
              </label>
              <select
                id="set-num-mode"
                value={form.numberingMode}
                onChange={(e) =>
                  setForm({ ...form, numberingMode: e.target.value as NumberingMode })
                }
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              >
                <option value="automatic">Automatic Increment</option>
                <option value="manual">Manual Numbering</option>
              </select>
            </div>

            <div>
              <label htmlFor="set-next-sarga" className="block text-xs text-slate-300">
                Next Sarga Number
              </label>
              <input
                id="set-next-sarga"
                type="number"
                min={1}
                value={form.nextSarga}
                onChange={(e) =>
                  setForm({ ...form, nextSarga: Math.max(1, Number(e.target.value) || 1) })
                }
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="set-next-shloka" className="block text-xs text-slate-300">
                Next Shloka Number
              </label>
              <input
                id="set-next-shloka"
                type="number"
                min={1}
                value={form.nextShloka}
                onChange={(e) =>
                  setForm({ ...form, nextShloka: Math.max(1, Number(e.target.value) || 1) })
                }
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="set-op-mode" className="block text-xs text-slate-300">
                Operating Mode
              </label>
              <select
                id="set-op-mode"
                value={form.operatingMode}
                onChange={(e) =>
                  setForm({ ...form, operatingMode: e.target.value as OperatingMode })
                }
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              >
                <option value="review">Review Mode (Approve before upload)</option>
                <option value="full_automation">Full Automation Mode</option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={form.requirePublishApproval}
              onChange={(e) => setForm({ ...form, requirePublishApproval: e.target.checked })}
              className="accent-purple-500"
            />
            <span>
              Require separate manual approval before setting YouTube scheduled public publication time (keeps uploaded videos private until approved)
            </span>
          </label>
        </section>
      )}

      {/* Tab 3: Permanent Title & Description Templates */}
      {activeSubTab === 'templates' && (
        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
              Permanent Title & Description Templates
            </h2>
            <button
              type="button"
              onClick={() =>
                setForm({
                  ...form,
                  titleTemplate: DEFAULT_TITLE_TEMPLATE,
                  descriptionTemplate: DEFAULT_DESCRIPTION_TEMPLATE,
                })
              }
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-purple-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Restore exact default templates</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-title-template" className="block text-xs text-slate-300">
              Permanent Title Template (supports {'{Sarga X Shloka Y}'}, {'{Sarga}'}, {'{Shloka}'})
            </label>
            <input
              id="set-title-template"
              type="text"
              value={form.titleTemplate}
              onChange={(e) => setForm({ ...form, titleTemplate: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
            />
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-xs text-purple-200">
              Live preview ({form.nextSarga}.{form.nextShloka}): {titlePreview}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-desc-template" className="block text-xs text-slate-300">
              Permanent Description Template ({'{Sarga}'}, {'{Shloka}'}, {'{SanskritShloka}'}, {'{TeluguMeaning}'}, {'{TeluguExplanation}'}, {'{SourceUrl}'})
            </label>
            <textarea
              id="set-desc-template"
              rows={9}
              value={form.descriptionTemplate}
              onChange={(e) => setForm({ ...form, descriptionTemplate: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 p-3 text-xs leading-relaxed text-slate-100"
            />
          </div>
        </section>
      )}

      {/* Tab 4: Permanent Tags */}
      {activeSubTab === 'tags' && (
        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
                Permanent YouTube Tags ({form.defaultTags.length} tags)
              </h2>
              <p className="text-xs text-slate-400">
                Automatically applied to every upload without silent truncation.
              </p>
            </div>
            <div className="flex items-center gap-4">
              <span
                className={`font-mono text-xs tabular-nums ${
                  tagValidation.valid ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {tagValidation.youtubeApiLength} / 500 YouTube chars ({tagValidation.rawCharCount} raw)
              </span>
              <button
                type="button"
                onClick={() => setForm({ ...form, defaultTags: [...DEFAULT_TAGS] })}
                className="text-xs text-slate-400 hover:text-purple-300"
              >
                Restore 28 Default Tags
              </button>
            </div>
          </div>

          {!tagValidation.valid && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-300">
              {tagValidation.errors.join(' ')}
            </div>
          )}

          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Add permanent default tag"
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddTag();
                }
              }}
              placeholder="Add tag to permanent defaults..."
              className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
            />
            <button
              type="button"
              onClick={handleAddTag}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Tag</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {form.defaultTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() =>
                  setForm({
                    ...form,
                    defaultTags: form.defaultTags.filter((t) => t !== tag),
                  })
                }
                aria-label={`Remove default tag ${tag}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:border-rose-500/50 hover:text-rose-300"
              >
                <span>{tag}</span>
                <X className="h-3 w-3 text-slate-400" />
              </button>
            ))}
          </div>
        </section>
      )}
    </form>
  );
}
