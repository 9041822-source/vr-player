import { copyVerdict, formatSize, guessLayout, isHidden, mediaKind, type Layout } from './lib';
import { Player, withTimeout } from './player';
import { StereoView } from './view';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const setup = $('setup');
const viewer = $('viewer');
const video = $<HTMLVideoElement>('video');
const player = new Player(video);

interface Item { file: File; n: number; kind: 'video' | 'photo' }
let items: Item[] = [];
let current: Item | null = null;
let layout: Layout = 'mono';
let testing = false;
let testRun = 0;
let gyroState = 'не запитано';
let wakeLock: WakeLockSentinel | null = null;
let view: StereoView | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errorText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));
const extension = (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase();

// ---------- Звіт ----------

// Звіт зберігається в телефоні, щоб не зник, якщо закрити додаток.
const JOURNAL_KEY = 'vr-stage0-journal';
let journal: string[] = [];
try {
  journal = JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? '[]') as string[];
} catch { /* сховище недоступне: звіт житиме до закриття */ }
function saveJournal(): void {
  try { localStorage.setItem(JOURNAL_KEY, JSON.stringify(journal)); } catch { /* те саме */ }
}
function log(line: string): void {
  journal.push(line);
  saveJournal();
  renderReport();
}
addEventListener('error', (e) => log(`ПОМИЛКА: ${e.message}`));
addEventListener('unhandledrejection', (e) => log(`ПОМИЛКА: ${errorText(e.reason)}`));

let deviceInfo: string[] = [];
async function collectDeviceInfo(): Promise<void> {
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  const lines = [
    `Браузер: ${navigator.userAgent}`,
    `Запуск з іконки: ${standalone ? 'так' : 'ні'}`,
    `HTTPS: ${isSecureContext ? 'так' : 'ні'}`,
  ];
  if (view) {
    const gl = view.renderer.getContext();
    lines.push(`MAX_TEXTURE_SIZE: ${gl.getParameter(gl.MAX_TEXTURE_SIZE)}`);
  }
  video.volume = 0.5;
  lines.push(`Гучність <video> змінюється: ${video.volume === 0.5 ? 'так' : 'ні'}`);
  video.volume = 1;

  // Обіцянки системи, а не результат: справжню відповідь дає автотест.
  const sizes: [string, number, number][] = [['4K', 3840, 2160], ['5.7K', 5760, 2880], ['8K', 7680, 3840], ['8K 16:9', 7680, 4320]];
  for (const [name, width, height] of sizes) {
    try {
      const info = await navigator.mediaCapabilities.decodingInfo({
        type: 'file',
        video: { contentType: 'video/mp4; codecs="hvc1.1.6.L183.B0"', width, height, bitrate: 60e6, framerate: 60 },
      });
      lines.push(`HEVC ${name} 60 к/с: ${info.supported ? 'підтримується' : 'ні'}${info.smooth ? ', плавно' : ''}`);
    } catch (e) {
      lines.push(`HEVC ${name}: ${errorText(e)}`);
    }
  }
  deviceInfo = lines;
  renderReport();
}

function screenInfo(): string {
  const box = getComputedStyle($('hud'));
  return `Екран ${screen.width}×${screen.height}, вікно ${innerWidth}×${innerHeight}, щільність ${devicePixelRatio}, `
    + `кут ${screen.orientation?.angle ?? '?'}, відступи панелі ${box.top}/${box.left}/${box.right}`;
}

function reportText(): string {
  return ['VR-плеєр, етап 0', ...deviceInfo, `Гіроскоп: ${gyroState}`, '', ...journal].join('\n');
}
function renderReport(): void {
  $('report').textContent = reportText();
}

$('clear').addEventListener('click', () => {
  journal = [];
  saveJournal();
  renderReport();
});

$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(reportText());
    $('copy-result').textContent = 'Звіт скопійовано.';
  } catch {
    $('copy-result').textContent = 'Скопіювати не вдалося: виділи текст нижче вручну.';
  }
});

// ---------- Вибір файлів ----------

function bindPicker(id: string, how: string): void {
  const input = $<HTMLInputElement>(id);
  let opened = 0;
  input.addEventListener('click', () => {
    input.value = '';
    opened = performance.now();
    $('pick-result').textContent = 'Чекаю на вибір…';
  });
  input.addEventListener('cancel', () => {
    $('pick-result').textContent = 'Вибір скасовано.';
    log(`${how}: скасовано через ${((performance.now() - opened) / 1000).toFixed(1)} с`);
  });
  input.addEventListener('change', () => {
    const waited = (performance.now() - opened) / 1000;
    const t = performance.now();
    const all = [...(input.files ?? [])];
    const total = all.reduce((sum, f) => sum + f.size, 0);
    const listMs = performance.now() - t;

    items = [];
    for (const file of all.sort((a, b) => a.name.localeCompare(b.name, 'uk', { numeric: true }))) {
      const kind = mediaKind(file.name);
      if (kind === 'other' || isHidden(file.webkitRelativePath || file.name)) continue;
      items.push({ file, kind, n: items.length + 1 });
    }
    current = items.find((i) => i.kind === 'video') ?? null;

    const verdict = copyVerdict(total, waited) === 'not-copied'
      ? 'повного копіювання не було: USB не встиг би передати стільки даних'
      : 'за часом не видно, чи було копіювання; потрібна перевірка без флешки (крок 3)';
    $('pick-result').textContent =
      `Файлів: ${all.length}, медіа: ${items.length}, разом ${formatSize(total)}. Від натискання до списку ${waited.toFixed(1)} с. ${verdict}.`;
    log(`${how}: файлів ${all.length}, медіа ${items.length}, ${formatSize(total)}, вибір ${waited.toFixed(1)} с, `
      + `список ${listMs.toFixed(0)} мс, понад 4 ГБ: ${all.filter((f) => f.size > 2 ** 32).length}. Висновок: ${verdict}`);
    renderFiles();
  });
}
bindPicker('pick-folder', 'Папка');
bindPicker('pick-files', 'Окремі файли');

function renderFiles(): void {
  $('files').replaceChildren(...items.map((item) => {
    const button = document.createElement('button');
    const name = document.createElement('span');
    const size = document.createElement('span');
    name.textContent = `${item.n}. ${item.file.name}`;
    size.textContent = `${item.kind === 'photo' ? 'фото, ' : ''}${formatSize(item.file.size)}`;
    button.append(name, size);
    button.setAttribute('aria-pressed', String(item === current));
    button.addEventListener('click', () => { current = item; renderFiles(); });
    const li = document.createElement('li');
    li.append(button);
    return li;
  }));
}

// ---------- Перевірка, чи скопійовано файл ----------

async function readProbe(label: string): Promise<void> {
  const out = $('read-result');
  if (!current) { out.textContent = 'Спершу вибери файл у списку.'; return; }
  const { file, n } = current;
  const size = 256 * 1024;
  // Випадкові місця, щоб відповідь не прийшла з кешу; останнє ближче до кінця файлу.
  const offsets = [Math.random() * 0.5, 0.5 + Math.random() * 0.4, 0.97].map((k) => Math.floor(k * Math.max(0, file.size - size)));
  out.textContent = 'Читаю…';
  const results: string[] = [];
  for (const offset of offsets) {
    const t = performance.now();
    try {
      const data = await withTimeout(file.slice(offset, offset + size).arrayBuffer(), 10000, 'Читання');
      results.push(`${formatSize(offset)}: ${data.byteLength > 0 ? 'прочитано' : 'порожньо'}, ${(performance.now() - t).toFixed(0)} мс`);
    } catch (e) {
      results.push(`${formatSize(offset)}: ${errorText(e)}`);
    }
  }
  const text = `${label}, файл ${n} (${formatSize(file.size)}): ${results.join('; ')}`;
  out.textContent = text;
  log(text);
}
$('read-plugged').addEventListener('click', () => void readProbe('Читання з флешкою'));
$('read-unplugged').addEventListener('click', () => void readProbe('Читання БЕЗ флешки'));

// ---------- Перегляд ----------

let messageTimer = 0;
function message(text: string, ms = 6000): void {
  const box = $('message');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(messageTimer);
  messageTimer = window.setTimeout(() => { box.hidden = true; }, ms);
}

async function keepAwake(): Promise<void> {
  if (viewer.hidden || wakeLock) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    wakeLock = lock;
    lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
  } catch (e) {
    log(`Wake Lock: ${errorText(e)}`);
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || viewer.hidden) return;
  void keepAwake();
  video.play().catch((e) => { message('Торкнись «Грати», щоб продовжити.'); log(`Після повернення: ${errorText(e)}`); });
});

/** Викликати прямо з обробника натискання: iOS вимагає жест і для гіроскопа, і для звуку. */
function requestGyro(): void {
  type WithPermission = { requestPermission?: () => Promise<string> };
  const api = window.DeviceOrientationEvent as unknown as WithPermission | undefined;
  if (!api?.requestPermission) {
    gyroState = api ? 'дозвіл не потрібен' : 'немає API';
    return;
  }
  api.requestPermission().then(
    (answer) => {
      gyroState = answer === 'granted' ? 'дозволено' : 'заборонено';
      if (answer !== 'granted') message('Гіроскоп заборонено. Закрий додаток, відкрий знову й натисни «Дозволити».', 12000);
      renderReport();
    },
    (e) => { gyroState = errorText(e); renderReport(); },
  );
}

function enterViewer(): boolean {
  if (!view) { message('WebGL недоступний'); return false; }
  setup.hidden = true;
  viewer.hidden = false;
  requestGyro();
  view.center();
  view.start();
  session = { t: performance.now(), frames: view.frames, gyro: view.gyroEvents };
  void keepAwake();
  return true;
}

let session = { t: 0, frames: 0, gyro: 0 };

function exitViewer(): void {
  testRun++;
  if (testing) log('Автотест ПЕРЕРВАНО до завершення.');
  if (view) {
    const s = (performance.now() - session.t) / 1000;
    log(`Перегляд ${s.toFixed(0)} с: рендер ${((view.frames - session.frames) / s).toFixed(1)} к/с, `
      + `гіроскоп ${((view.gyroEvents - session.gyro) / s).toFixed(1)} Гц. ${screenInfo()}`);
  }
  video.loop = false;
  testing = false;
  view?.stop();
  view?.clear();
  player.close();
  void wakeLock?.release();
  viewer.hidden = true;
  setup.hidden = false;
  renderFiles();
}

async function openItem(item: Item): Promise<boolean> {
  current = item;
  const { ready, playing } = player.open(item.file);
  try {
    await ready;
    layout = guessLayout(item.file.name, video.videoWidth, video.videoHeight);
    view?.show(layout);
    if (!video.videoWidth) throw new Error('є звук, але відеодоріжка не підтримується');
    await withTimeout(playing, 20000, 'Запуск відео');
    return true;
  } catch (e) {
    // Користувач уже перейшов до іншого файлу: ця помилка застаріла.
    if (current !== item || viewer.hidden) return false;
    const text = e instanceof Error ? e.message : String(e);
    message(`Файл ${item.n} не відтворюється: ${text}`);
    log(`Файл ${item.n} (${extension(item.file.name)}, ${formatSize(item.file.size)}): НЕ ГРАЄ, ${errorText(e)}`);
    return false;
  }
}

const videos = () => items.filter((i) => i.kind === 'video');

async function openNext(): Promise<void> {
  const list = videos();
  if (!list.length) return;
  const from = current ? list.indexOf(current) : -1;
  for (let step = 1; step <= list.length; step++) {
    const item = list[(from + step) % list.length];
    if (await openItem(item)) return;
    if (viewer.hidden || current !== item) return;
    await sleep(2500); // встигнути прочитати повідомлення про файл, що не грає
    if (viewer.hidden || current !== item) return;
  }
}

$('start').addEventListener('click', () => {
  const item = current?.kind === 'video' ? current : videos()[0];
  if (!item) {
    $('pick-result').textContent = 'Спершу вибери папку або файли, де є відео.';
    return;
  }
  if (!enterViewer()) return;
  void openItem(item).then((ok) => {
    log(`Старт: файл ${item.n} ${ok ? `грає, ${video.videoWidth}×${video.videoHeight}` : 'не грає'}. ${screenInfo()}`);
  });
});

// ---------- Автотест ----------

$('autotest').addEventListener('click', () => {
  const list = videos();
  if (!list.length) {
    $('pick-result').textContent = 'Спершу вибери папку або файли, де є відео.';
    return;
  }
  if (enterViewer()) void runAutotest(list);
});

const isPortrait = () => matchMedia('(orientation: portrait) and (pointer: coarse)').matches;

async function runAutotest(list: Item[]): Promise<void> {
  testing = true;
  const run = ++testRun;
  video.loop = true; // короткі ролики не закінчуються посеред вимірювання
  log(`Автотест: ${list.length} відео. ${screenInfo()}`);
  for (const item of list) {
    const t = performance.now();
    const ok = await openItem(item);
    if (run !== testRun) return;
    if (!ok) continue;
    const started = performance.now() - t;
    if (isPortrait()) {
      log('Автотест чекає, доки телефон повернуть горизонтально.');
      while (isPortrait()) {
        await sleep(300);
        if (run !== testRun) return;
      }
      await sleep(1000);
      if (run !== testRun) return;
    }
    await sleep(1000); // розгін не враховуємо
    const shown = player.presentedFrames;
    const media = video.currentTime;
    const frames = view!.frames;
    const slow = view!.longFrames;
    const gyro = view!.gyroEvents;
    const t1 = performance.now();
    await sleep(8000);
    if (run !== testRun) return;
    const seconds = (performance.now() - t1) / 1000;
    const per = (count: number) => (count / seconds).toFixed(1);
    let line = `Файл ${item.n} (${extension(item.file.name)}, ${formatSize(item.file.size)}, ${video.videoWidth}×${video.videoHeight}, `
      + `${Math.round(video.duration)} с): старт ${started.toFixed(0)} мс, відео ${per(player.presentedFrames - shown)} к/с, `
      + `час відео ${(video.currentTime - media).toFixed(1)} із ${seconds.toFixed(1)} с, рендер ${per(view!.frames - frames)} к/с, `
      + `довгих кадрів ${view!.longFrames - slow}, гіроскоп ${per(view!.gyroEvents - gyro)} Гц, звук ${video.muted ? 'вимкнено' : 'увімкнено'}`;
    try {
      line += `, перемотка на 90% ${(await player.seek(video.duration * 0.9)).toFixed(0)} мс`;
    } catch (e) {
      line += `, перемотка: ${errorText(e)}`;
    }
    if (run !== testRun) return;
    log(line);
  }
  testing = false;
  log('Автотест завершено.');
  exitViewer();
}

// ---------- Кнопки перегляду ----------

$('v-exit').addEventListener('click', exitViewer);
$('v-play').addEventListener('click', () => {
  if (video.paused) video.play().catch((e) => message(errorText(e)));
  else video.pause();
});
video.addEventListener('play', () => { $('v-play').textContent = 'Пауза'; });
video.addEventListener('pause', () => { $('v-play').textContent = 'Грати'; });
$('v-back').addEventListener('click', () => { video.currentTime = Math.max(0, video.currentTime - 10); });
$('v-fwd').addEventListener('click', () => { video.currentTime = Math.min(video.duration || 0, video.currentTime + 10); });
$('v-next').addEventListener('click', () => { if (!testing) void openNext(); });
$('v-center').addEventListener('click', () => view?.center());
$('v-layout').addEventListener('click', () => {
  const order: Layout[] = ['full-sbs', 'half-sbs', 'mono'];
  layout = order[(order.indexOf(layout) + 1) % order.length];
  if (video.videoWidth) view?.show(layout);
});
$('v-hud').addEventListener('click', () => {
  $('hud').hidden = !$('hud').hidden;
  $('v-hud').textContent = $('hud').hidden ? 'Показати панель' : 'Сховати панель';
});
video.addEventListener('ended', () => { if (!testing) void openNext(); });
// Помилка посеред перегляду (наприклад, флешку від'єднано). Помилки відкриття обробляє openItem.
video.addEventListener('error', () => {
  if (viewer.hidden || !video.currentTime) return;
  message(`Відтворення зупинено: ${player.errorText()}. Перевір флешку й вибери папку знову.`, 15000);
  log(`Файл ${current?.n}: збій на ${video.currentTime.toFixed(0)} с, ${player.errorText()}`);
});

// ---------- Показники та зависання ----------

const LAYOUT_NAME: Record<Layout, string> = { 'full-sbs': 'Full SBS', 'half-sbs': 'Half SBS', mono: '2D' };
let last = { t: performance.now(), frames: 0, shown: 0, gyro: 0, time: 0 };
let stalled = 0;
setInterval(() => {
  if (viewer.hidden || !view) return;
  const now = { t: performance.now(), frames: view.frames, shown: player.presentedFrames, gyro: view.gyroEvents, time: video.currentTime };
  const s = (now.t - last.t) / 1000;
  const rate = (a: number, b: number) => Math.max(0, (a - b) / s).toFixed(0);
  $('stats').textContent = [
    `Рендер ${rate(now.frames, last.frames)} к/с · відео ${rate(now.shown, last.shown)} к/с · гіроскоп ${rate(now.gyro, last.gyro)} Гц`,
    `Файл ${current?.n ?? '-'} · ${video.videoWidth}×${video.videoHeight} · ${LAYOUT_NAME[layout]} · ${now.time.toFixed(0)}/${(video.duration || 0).toFixed(0)} с`,
    screenInfo(),
    `Екран не гасне: ${wakeLock ? 'так' : 'ні'} · гіроскоп: ${gyroState}`,
  ].join('\n');
  stalled = !video.paused && !video.ended && now.time === last.time ? stalled + 1 : 0;
  if (stalled === 5) {
    message('Дані не надходять. Перевір, чи під\'єднана флешка.', 10000);
    log(`Файл ${current?.n}: зависання на ${now.time.toFixed(0)} с`);
  }
  last = now;
}, 1000);

try {
  view = new StereoView($<HTMLCanvasElement>('canvas'), video);
} catch (e) {
  log(`WebGL: ${errorText(e)}`);
}
void collectDeviceInfo();
