const baseUrl = (process.env.CLOUD_STUDIO_URL || '').trim().replace(/\/+$/, '');
const passcode = (process.env.REMOTE_PASSCODE || '').trim();
const action = (process.env.CLOUD_ACTION || 'run-next').trim();

if (!baseUrl) {
  console.log('CLOUD_STUDIO_URL secret is not set yet. Skipping heartbeat cleanly.');
  process.exit(0);
}

async function run() {
  // 1. Wake up & check cloud health
  const healthRes = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(45_000) });
  console.log(`Health HTTP ${healthRes.status}`);
  const healthText = await healthRes.text();
  console.log(healthText.slice(0, 300));

  if (action === 'health') return;

  // 2. Authenticate with Remote PIN if configured
  let cookieHeader = '';
  if (passcode) {
    const unlockRes = await fetch(`${baseUrl}/api/auth/remote-unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    });
    const setCookie = unlockRes.headers.get('set-cookie');
    if (setCookie) {
      cookieHeader = setCookie.split(';')[0];
    }
    console.log(`Remote PIN unlock HTTP ${unlockRes.status}`);
  }

  // 3. Trigger next open daily slot on Cloud Studio
  const runRes = await fetch(`${baseUrl}/api/scheduler/run-next`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  const body = await runRes.text();
  console.log(`Run Next Slot HTTP ${runRes.status}: ${body.slice(0, 400)}`);
}

run().catch((err) => {
  console.error('Cloud heartbeat error:', err);
  process.exit(1);
});
