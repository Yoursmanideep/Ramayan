import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { getJsonSetting, setJsonSetting } from './db';
import { sendStudioAlert } from './notifier';

const execFileAsync = promisify(execFile);

const TUNNEL_SETTINGS_KEY = 'TUNNEL_SETTINGS_V1';
const LOCAL_BIN_DIR = path.resolve(process.cwd(), 'data', 'bin');
const LOCAL_CLOUDFLARED_PATH = path.join(
  LOCAL_BIN_DIR,
  process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
);

export interface TunnelSettings {
  autoStart: boolean;
  mode: 'quick' | 'named';
  namedToken: string;
  customPublicUrl: string;
  remotePasscode: string;
}

export interface TunnelStatus {
  installed: boolean;
  binaryPath: string | null;
  running: boolean;
  installing: boolean;
  publicUrl: string | null;
  mode: 'quick' | 'named';
  lastError: string | null;
  startedAt: string | null;
  settings: TunnelSettings;
}

export function getDefaultTunnelSettings(): TunnelSettings {
  return {
    autoStart: false,
    mode: 'quick',
    namedToken: '',
    customPublicUrl: '',
    remotePasscode: '',
  };
}

export function getTunnelSettings(): TunnelSettings {
  return getJsonSetting<TunnelSettings>(TUNNEL_SETTINGS_KEY, getDefaultTunnelSettings());
}

export function saveTunnelSettings(patch: Partial<TunnelSettings>): TunnelSettings {
  const cur = getTunnelSettings();
  return setJsonSetting(TUNNEL_SETTINGS_KEY, {
    ...cur,
    ...patch,
    namedToken: (patch.namedToken ?? cur.namedToken).trim(),
    customPublicUrl: (patch.customPublicUrl ?? cur.customPublicUrl).trim().replace(/\/+$/, ''),
    remotePasscode: (patch.remotePasscode ?? cur.remotePasscode).trim(),
  });
}

let tunnelProc: ChildProcess | null = null;
let publicUrl: string | null = null;
let lastError: string | null = null;
let startedAt: string | null = null;
let installing = false;

export function findCloudflaredBinary(): string | null {
  if (fs.existsSync(LOCAL_CLOUDFLARED_PATH)) {
    return LOCAL_CLOUDFLARED_PATH;
  }
  const wingetDefault =
    process.platform === 'win32'
      ? path.join(
          process.env.LOCALAPPDATA || '',
          'Microsoft',
          'WinGet',
          'Links',
          'cloudflared.exe'
        )
      : '';
  if (wingetDefault && fs.existsSync(wingetDefault)) {
    return wingetDefault;
  }
  const programFiles =
    process.platform === 'win32'
      ? path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'cloudflared', 'cloudflared.exe')
      : '';
  if (programFiles && fs.existsSync(programFiles)) {
    return programFiles;
  }
  const programFiles64 =
    process.platform === 'win32'
      ? path.join(process.env.ProgramFiles || 'C:\\Program Files', 'cloudflared', 'cloudflared.exe')
      : '';
  if (programFiles64 && fs.existsSync(programFiles64)) {
    return programFiles64;
  }
  return null;
}

async function isCloudflaredOnPath(): Promise<string | null> {
  const local = findCloudflaredBinary();
  if (local) return local;
  try {
    await execFileAsync('cloudflared', ['--version'], { timeout: 5000, windowsHide: true });
    return 'cloudflared';
  } catch {
    return null;
  }
}

export async function installCloudflaredBinary(): Promise<string> {
  const existing = await isCloudflaredOnPath();
  if (existing) return existing;
  if (installing) {
    throw new Error('Cloudflare Tunnel installation is already running.');
  }

  installing = true;
  lastError = null;
  try {
    await fs.promises.mkdir(LOCAL_BIN_DIR, { recursive: true });
    const downloadUrl =
      process.platform === 'win32'
        ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
        : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64';

    const res = await fetch(downloadUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok || !res.body) {
      throw new Error(`Could not download cloudflared (${res.status}).`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const tmp = `${LOCAL_CLOUDFLARED_PATH}.part`;
    await fs.promises.writeFile(tmp, buf);
    await fs.promises.rename(tmp, LOCAL_CLOUDFLARED_PATH);
    if (process.platform !== 'win32') {
      await fs.promises.chmod(LOCAL_CLOUDFLARED_PATH, 0o755);
    }
    return LOCAL_CLOUDFLARED_PATH;
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Failed to download cloudflared.';
    throw err;
  } finally {
    installing = false;
  }
}

export async function getTunnelStatus(): Promise<TunnelStatus> {
  const bin = await isCloudflaredOnPath();
  const settings = getTunnelSettings();
  return {
    installed: Boolean(bin),
    binaryPath: bin,
    running: Boolean(tunnelProc && tunnelProc.exitCode === null),
    installing,
    publicUrl: publicUrl || (settings.mode === 'named' && settings.customPublicUrl ? settings.customPublicUrl : null),
    mode: settings.mode,
    lastError,
    startedAt,
    settings,
  };
}

export async function startUniversalTunnel(port = 3000): Promise<TunnelStatus> {
  if (tunnelProc && tunnelProc.exitCode === null) {
    return getTunnelStatus();
  }

  let bin = await isCloudflaredOnPath();
  if (!bin) {
    bin = await installCloudflaredBinary();
  }

  const settings = getTunnelSettings();
  const args =
    settings.mode === 'named' && settings.namedToken
      ? ['tunnel', '--no-autoupdate', 'run', '--token', settings.namedToken]
      : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`];

  lastError = null;
  publicUrl = settings.mode === 'named' && settings.customPublicUrl ? settings.customPublicUrl : null;
  startedAt = new Date().toISOString();

  const child = spawn(bin, args, {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  tunnelProc = child;

  const handleOutput = (chunk: Buffer) => {
    const text = chunk.toString();
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (match && match[0] !== publicUrl) {
      publicUrl = match[0];
      void sendStudioAlert({
        level: 'info',
        title: 'Universal Phone & Laptop Link Ready',
        message: `Access your studio anywhere at: ${publicUrl}`,
        category: 'info',
      });
    }
  };

  child.stdout?.on('data', handleOutput);
  child.stderr?.on('data', handleOutput);

  child.on('error', (err) => {
    lastError = err.message;
    tunnelProc = null;
  });

  child.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      lastError = `Cloudflare Tunnel exited (code ${code}).`;
    }
    tunnelProc = null;
  });

  // Wait up to 8s for Quick Tunnel URL to appear so first API response often returns it immediately
  const waitUntil = Date.now() + 8000;
  while (Date.now() < waitUntil && !publicUrl && tunnelProc && !lastError) {
    await new Promise((r) => setTimeout(r, 400));
  }

  return getTunnelStatus();
}

export async function stopUniversalTunnel(): Promise<TunnelStatus> {
  if (tunnelProc && tunnelProc.exitCode === null) {
    tunnelProc.kill();
    tunnelProc = null;
  }
  publicUrl = null;
  startedAt = null;
  return getTunnelStatus();
}

export async function autoStartTunnelIfEnabled(port = 3000): Promise<void> {
  const settings = getTunnelSettings();
  if (!settings.autoStart) return;
  try {
    await startUniversalTunnel(port);
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Auto-start tunnel failed.';
  }
}
