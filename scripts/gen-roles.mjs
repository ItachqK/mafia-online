// ============================================================
// Генерирует портреты всех ролей через Pollinations (free API).
// Стиль единый: зернистое нуар-фото 1940-х. Кидает в web/public/roles/.
// Запуск: node scripts/gen-roles.mjs
// ============================================================
import { writeFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';

const OUT = 'web/public/roles';
const STYLE = 'vintage 1940s noir photograph, sepia black and white, heavy film grain, dramatic side lighting, close-up portrait, gangster era, high contrast, square composition, subtle vignette';

// id роли → описание персонажа. Порядок сцен отражает профессию/характер.
const ROLES = {
  civilian: 'an ordinary worried townsman in a coat and cap, civilian, fearful eyes',
  mafia: 'a tough street gangster in a dark suit and fedora, menacing smirk, knuckles scarred',
  don: 'the aging mafia don, grey hair, expensive pinstripe suit, fedora, cigar, commanding cold eyes',
  consigliere: 'a calm mafia advisor in round glasses and vest, holding documents, shrewd look',
  blackmailer: 'a sly man in a trenchcoat with an envelope, cruel smile, shadow over one eye',
  detective: 'a police detective in a trenchcoat and fedora, inspecting with a magnifying glass, stern',
  sergeant: 'a plainclothes police sergeant with a notebook, resolute middle-aged face, cap',
  journalist: 'a reporter with an old press camera and flash, ink-stained, curious eyes',
  doctor: 'a town doctor with a leather medical bag and stethoscope, kind tired face, dark coat',
  nurse: 'a nurse in a vintage uniform and headscarf, carrying a small medical case, gentle',
  hooker: 'a femme fatale with a feather boa and mirror, smoky cabaret lighting, knowing gaze',
  bodyguard: 'a broad-shouldered silent bodyguard in a suit, protective stance, hard jaw',
  avenger: 'a vengeful man with a bandaged face and clenched fist, burning eyes, dark coat',
  hunter: 'a hunter in a flannel shirt with a double-barreled shotgun over the shoulder, outdoors',
  lawyer: 'a defense lawyer in robes holding a case folder, confident, courtroom lighting',
  mayor: 'the city mayor with a ceremonial chain and sash, well-fed, authoritative, older',
  maniac: 'a lone serial killer in shadow, only one eye glinting, unsettling, plain clothes',
  jester: 'a court jester with a bell cap and an unsettling wide grin, mask-like face, cabaret',
  cupid: 'a winged cherub archer statue-like figure in noir lighting, holding a bow with a heart-tipped arrow',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function gen(id, desc, seed) {
  const prompt = `${desc}, ${STYLE}`;
  const url =
    'https://image.pollinations.ai/prompt/' +
    encodeURIComponent(prompt) +
    `?width=512&height=512&nologo=true&seed=${seed}`;
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetch(url);
      if (res.status === 402) {
        // Анонимная квота Pollinations: ~1 генерация в минуту. Ждём и повторяем.
        console.log(`  ${id}: квота занята, ждём 65 с (попытка ${attempt}/6)...`);
        await sleep(65_000);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 5000) throw new Error('answer too small, probably error');
      await writeFile(`${OUT}/${id}.png`, buf);
      return { id, bytes: buf.length, ok: true };
    } catch (e) {
      if (attempt === 6) return { id, ok: false, err: String(e.message) };
      await sleep(8000);
    }
  }
  return { id, ok: false, err: 'retries exhausted' };
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const ids = Object.keys(ROLES);
  console.log(`генерю ${ids.length} портретов в ${OUT}/ (по одному, с паузами)...`);
  const results = [];
  let n = 0;
  for (const id of ids) {
    // Уже готовые не regenerate-им — скрипт можно перезапускать.
    try {
      const { statSync } = await import('node:fs');
      if (statSync(`${OUT}/${id}.png`).size > 5000) {
        results.push({ id, ok: true, bytes: statSync(`${OUT}/${id}.png`).size });
        continue;
      }
    } catch {
      /* файла нет — генерим */
    }
    const r = await gen(id, ROLES[id], 100 + n);
    results.push(r);
    console.log(`${r.ok ? '✓' : '✖'} ${id}${r.ok ? ` (${(r.bytes / 1024).toFixed(0)} КБ)` : ` — ${r.err}`}`);
    n++;
    await sleep(3000);
  }
  const ok = results.filter((r) => r.ok);
  const bad = results.filter((r) => !r.ok);
  console.log(`\nготово: ${ok.length}/${ids.length}${bad.length ? ', неудачных: ' + bad.map((b) => b.id).join(', ') : ''}`);
  if (bad.length) process.exitCode = 1;
}

main();
