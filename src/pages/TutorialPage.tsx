import React from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  FolderGit2,
  HelpCircle,
  KeyRound,
  Sparkles,
  Youtube,
  Zap,
} from 'lucide-react';
import type { NavPageId } from '../shared/types';

interface TutorialPageProps {
  onNavigate: (page: NavPageId) => void;
}

export const TutorialPage: React.FC<TutorialPageProps> = ({ onNavigate }) => {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-purple-500/25 bg-[#0C0C12] p-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-purple-500/35 bg-purple-950/30 px-3 py-1 text-xs font-medium text-purple-300">
          <BookOpen className="h-3.5 w-3.5" />
          <span>Studio Guide &amp; Automation Tutorial</span>
        </div>
        <h1 className="mt-3 font-display text-2xl font-semibold text-[#F5F5FA]">
          How Ramayana Video Automation Studio Works
        </h1>
        <p className="mt-1.5 text-sm text-[#9494B0]">
          Everything runs locally on your PC using FFmpeg + SQLite + Google Drive. Follow the 4 steps below once, then paste links anytime for 1-click automation.
        </p>
      </div>

      {/* 1. Connections */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5FA]">
            <KeyRound className="h-4 w-4 text-purple-400" />
            <span>Step 1 · Keep Google Drive &amp; YouTube Connected</span>
          </div>
          <ul className="space-y-2 text-xs text-[#A3A3C2] leading-relaxed">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Click the <strong className="text-[#F5F5FA]">Drive</strong>,{' '}
                <strong className="text-[#F5F5FA]">YouTube</strong>, or{' '}
                <strong className="text-[#F5F5FA]">AI Engine</strong> status icons in the Command Center top bar to connect in 1 click.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Active browser sessions automatically sync to SQLite so reloads keep working. For permanent unattended background runs across days/reboots, add your{' '}
                <strong className="text-purple-300">Service Account JSON</strong> or{' '}
                <strong className="text-purple-300">OAuth Refresh Token</strong> inside{' '}
                <button
                  type="button"
                  onClick={() => onNavigate('worker')}
                  className="text-purple-300 underline hover:text-purple-200 cursor-pointer"
                >
                  System / Auth &amp; Worker
                </button>.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Save your Gemini API Key under the <strong className="text-[#F5F5FA]">AI Engine</strong> icon (used for script translation, multi-voice Telugu TTS narration, synchronized SRT, and shloka meaning image generation).
              </span>
            </li>
          </ul>
        </div>

        {/* 2. Drive Folder Structure */}
        <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5FA]">
            <FolderGit2 className="h-4 w-4 text-purple-400" />
            <span>Step 2 · Exact Google Drive Folder Rules</span>
          </div>
          <div className="rounded-lg border border-[#1F1F2E] bg-[#050507] p-3 font-mono-tabular text-[11px] text-[#C4C4DC] space-y-1">
            <div>VIDEO_AUTOMATION/</div>
            <div className="pl-3">├── STATIC/intro/intro.mp4 · outro/outro1.mp4</div>
            <div className="pl-3">├── LAYER/layer_audio.mp3 · layer_video.mp4</div>
            <div className="pl-3 text-purple-300">├── INCOMING/Kanda1_Sarga1_Shloka01/ (3 files: .wav, .srt, .png)</div>
            <div className="pl-3 text-emerald-300">├── COMPLETED/Kanda1_Sarga1_Shloka01.mp4</div>
            <div className="pl-3 text-[#9494B0]">└── ARCHIVED/Kanda1_Sarga1_Shloka01/ (.wav, .srt, .png + .mp4)</div>
          </div>
          <p className="text-xs text-[#9494B0] leading-relaxed">
            Each upload places <strong className="text-[#F5F5FA]">only ONE flat folder</strong> inside{' '}
            <code className="text-purple-300">INCOMING/</code>. Once FFmpeg renders the MP4 into{' '}
            <code className="text-emerald-300">COMPLETED/</code>, the 3 inputs move to{' '}
            <code className="text-[#E2E2F0]">ARCHIVED/&lt;folder&gt;/</code>. After YouTube uploads that MP4, the MP4 automatically moves into the exact same{' '}
            <code className="text-[#E2E2F0]">ARCHIVED/&lt;folder&gt;/</code> subfolder.
          </p>
        </div>
      </section>

      {/* 3. End-to-End Flow */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5FA]">
          <Zap className="h-4 w-4 text-purple-400" />
          <span>Step 3 · 1-Click Pipeline vs Individual Studios</span>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="rounded-lg border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-purple-300">
              <Sparkles className="h-3.5 w-3.5" />
              <span>1. Extract &amp; Script</span>
            </div>
            <p className="text-[11px] text-[#9494B0]">
              Paste any VRAM link (e.g. <code className="text-[#E2E2F0]">1.1.4</code>) or use the 3-number Kanda/Sarga/Shloka picker. Produces natural Telugu script + pure Telugu ordinal intro (e.g. మొదటి / మూడవ).
            </p>
          </div>
          <div className="rounded-lg border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-purple-300">
              <Zap className="h-3.5 w-3.5" />
              <span>2. Sync WAV, SRT &amp; PNG</span>
            </div>
            <p className="text-[11px] text-[#9494B0]">
              Generates studio WAV narration, word-synced center-aligned Telugu/Sanskrit SRT captions, and a bespoke 16:9 image illustrating all shlokas in the episode.
            </p>
          </div>
          <div className="rounded-lg border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-purple-300">
              <FolderGit2 className="h-3.5 w-3.5" />
              <span>3. Autonomous FFmpeg</span>
            </div>
            <p className="text-[11px] text-[#9494B0]">
              Detects all 3 files in <code className="text-[#E2E2F0]">INCOMING/</code>, stretches/loops layers with intro &amp; silent outro, renders MP4 named like your SRT, and pushes to <code className="text-[#E2E2F0]">COMPLETED/</code>.
            </p>
          </div>
          <div className="rounded-lg border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-purple-300">
              <Youtube className="h-3.5 w-3.5" />
              <span>4. YouTube &amp; Archive</span>
            </div>
            <p className="text-[11px] text-[#9494B0]">
              Fetches Kanda/Sarga/Shloka metadata from the MP4 filename, generates title/description/tags + thumbnail, publishes to YouTube, and archives the MP4 cleanly.
            </p>
          </div>
        </div>
      </section>

      {/* 4. Quick Troubleshooting */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5FA]">
          <HelpCircle className="h-4 w-4 text-purple-400" />
          <span>Step 4 · Troubleshooting &amp; Local Server</span>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-xs text-[#A3A3C2]">
          <div className="rounded-lg border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-1">
            <p className="font-semibold text-[#F5F5FA]">Google Error 403 / Second Gmail?</p>
            <p className="text-[#9494B0]">
              Add the Gmail under <strong className="text-[#E2E2F0]">Test Users</strong> in Google Cloud Console or share <code className="text-purple-300">VIDEO_AUTOMATION</code> with your main Google account as Editor.
            </p>
          </div>
          <div className="rounded-lg border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-1">
            <p className="font-semibold text-[#F5F5FA]">Does this work even without opening terminals?</p>
            <p className="text-[#9494B0]">
              Yes — Windows Task Scheduler starts the studio server silently in the background on every login at <code className="text-purple-300">http://localhost:3000</code>, or use your Desktop shortcut anytime.
            </p>
          </div>
        </div>
        <div className="pt-1 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500 cursor-pointer"
          >
            <span>Back to Command Center</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('audio-studio')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#242438] bg-[#13131C] px-4 py-2 text-xs font-medium text-[#E2E2F0] hover:border-purple-500/50 cursor-pointer"
          >
            <span>Open Script &amp; Audio Studio</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('youtube')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#242438] bg-[#13131C] px-4 py-2 text-xs font-medium text-[#E2E2F0] hover:border-purple-500/50 cursor-pointer"
          >
            <span>Open YouTube Publisher</span>
          </button>
        </div>
      </section>
    </div>
  );
};
