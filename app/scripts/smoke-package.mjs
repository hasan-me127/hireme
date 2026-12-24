// Run only on isolated release machines. Inspect the packaged onboarding page
// with an empty profile, without connecting a phone or using the AI relay.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const dir = mkdtempSync(join(tmpdir(), 'hireme-smoke-'));
const child = spawn(resolve(process.argv[2]), [
  '--user-data-dir=' + dir, '--remote-debugging-port=0', '--disable-gpu',
  ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
], { stdio: 'inherit' });
const exited = new Promise(done => child.once('exit', done));
let ws;
try {
  let page;
  for (let i = 0; i < 120 && child.exitCode === null; i++) {
    await wait(500);
    try {
      const port = Number(readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
      const response = await fetch('http://127.0.0.1:' + port + '/json/list');
      page = (await response.json()).find(p => p.type === 'page' && p.url.endsWith('/dist/index.html'));
      if (page) break;
    } catch { /* waiting for Electron to listen */ }
  }
  if (!page) throw Error('Packaged renderer did not open');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  const ready = new Promise((ok, fail) => {
    ws.onopen = () => ws.send(JSON.stringify({
      id: 1, method: 'Runtime.evaluate', params: {
        awaitPromise: true,
        expression: `(async () => {
          for (let i = 0; i < 100; i++) {
            if (window.api?.load && document.querySelector('button[type=submit]')?.textContent.trim() === 'Start'
              && document.body.innerText.includes('90-day plan')) return true;
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          return false;
        })()`,
      },
    }));
    ws.onmessage = ({ data }) => {
      const reply = JSON.parse(data);
      if (reply.id === 1) ok(reply.result?.result?.value);
    };
    ws.onerror = () => fail(Error('Could not inspect packaged renderer'));
  });
  if (!await Promise.race([ready, wait(15000, false, { ref: false })])) throw Error('Onboarding failed');
  console.log('PASS packaged HireMe onboarding and preload');
} finally {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ id: 2, method: 'Browser.close' }));
    ws.close();
  }
  await Promise.race([exited, wait(4000, null, { ref: false })]);
  if (child.exitCode === null) child.kill();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
