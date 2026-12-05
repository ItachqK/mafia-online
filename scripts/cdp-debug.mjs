// Дебаг CDP: что реально приходит от браузера.
import WebSocket from 'ws';
import { spawn } from 'node:child_process';

const PORT = 9334;
const chrome = spawn(
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ['--headless=new', `--remote-debugging-port=${PORT}`, '--user-data-dir=C:/Temp/opencode/chrome-dbg-profile', '--no-first-run', '--disable-gpu', 'about:blank'],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 30; i++) {
  try {
    await fetch(`http://127.0.0.1:${PORT}/json/version`);
    break;
  } catch {
    await sleep(400);
  }
}

const res = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' });
const tab = await res.json();
console.log('tab:', tab.id, tab.url);

const ws = new WebSocket(tab.webSocketDebuggerUrl);
ws.on('open', async () => {
  console.log('ws open');
  let id = 0;
  const send = (method, params = {}) => ws.send(JSON.stringify({ id: ++id, method, params }));
  ws.on('message', (raw) => {
    const m = String(raw).slice(0, 160);
    console.log('MSG', m);
  });
  send('Page.enable');
  send('Runtime.enable');
  await sleep(500);
  send('Page.navigate', { url: 'http://localhost:3000/' });
  await sleep(4000);
  chrome.kill();
  process.exit(0);
});
ws.on('error', (e) => console.log('ws error', e.message));
