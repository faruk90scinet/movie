// Talks to the FMZ Live Worker (Cloudflare), which makes Dropbox changes show on the site within a minute.
//   node sync/live.mjs run [--quick]  → runs sync.mjs with the Dropbox access saved in the Worker (or the GitHub secrets)
//   node sync/live.mjs publish        → sends the new encrypted movie list to the Worker
// GitHub proves to the Worker that it is this repository, so no extra secret is needed.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const LIVE = 'https://fmz-live.faruk90scinet.workers.dev';

async function call(path, body) {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: tok } = process.env;
  if (!url) throw new Error('no GitHub identity');
  const id = await (await fetch(url + '&audience=fmz-live', { headers: { Authorization: 'Bearer ' + tok } })).json();
  return fetch(LIVE + path, { method: 'POST', headers: { Authorization: 'Bearer ' + id.value, 'Content-Type': 'application/json' }, body: body || '{}', signal: AbortSignal.timeout(20000) });
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'run') {
  const env = { ...process.env };
  try {
    const r = await call('/ci/access');
    if (r.ok) {
      const a = await r.json();
      for (const v of [a.secret, a.refresh, a.key]) console.log('::add-mask::' + v);
      Object.assign(env, { DROPBOX_APP_KEY: a.key, DROPBOX_APP_SECRET: a.secret, DROPBOX_REFRESH_TOKEN: a.refresh, DROPBOX_FOLDER: a.folder });
    } else console.log('Fast update is not set up yet: using the GitHub secrets');
  } catch (e) { console.log('Fast update not reachable: using the GitHub secrets'); }
  process.exit(spawnSync('node', ['sync/sync.mjs', ...args], { stdio: 'inherit', env }).status ?? 1);
} else if (cmd === 'publish') {
  const gate = fs.existsSync('data/gate.txt') ? fs.readFileSync('data/gate.txt', 'utf8') : undefined;
  const body = JSON.stringify({ gate, keys: JSON.parse(fs.readFileSync('data/keys.json', 'utf8')), cat: fs.readFileSync('data/c.bin').toString('base64') });
  for (let i = 1; ; i++) {
    try {
      const r = await call('/ci/publish', body);
      if (r.ok) { console.log('Movie list sent to the site'); break; }
      throw new Error('publish ' + r.status);
    } catch (e) {
      if (i >= 3) { console.error(e.message); process.exit(1); }
      await new Promise(r => setTimeout(r, 1500 * i));
    }
  }
} else { console.error('use: run | publish'); process.exit(1); }
