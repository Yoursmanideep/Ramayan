import fs from 'node:fs';
import path from 'node:path';

export function resolveFfmpegBin(): string {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    return process.env.FFMPEG_PATH;
  }
  const localApp = process.env.LOCALAPPDATA || '';
  if (localApp) {
    const pkgsDir = path.join(localApp, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(pkgsDir)) {
      for (const entry of fs.readdirSync(pkgsDir)) {
        if (entry.startsWith('Gyan.FFmpeg')) {
          const base = path.join(pkgsDir, entry);
          for (const sub of fs.readdirSync(base)) {
            const candidate = path.join(base, sub, 'bin', 'ffmpeg.exe');
            if (fs.existsSync(candidate)) return candidate;
          }
        }
      }
    }
  }
  return 'ffmpeg';
}

export function resolveFfprobeBin(): string {
  if (process.env.FFPROBE_PATH && fs.existsSync(process.env.FFPROBE_PATH)) {
    return process.env.FFPROBE_PATH;
  }
  const ff = resolveFfmpegBin();
  if (ff !== 'ffmpeg') {
    const fp = path.join(path.dirname(ff), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
    if (fs.existsSync(fp)) return fp;
  }
  return 'ffprobe';
}
