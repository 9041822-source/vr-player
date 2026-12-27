import {
  copyVerdict, detectFormat, formatSize, formatTime, isHidden, mediaKind, normalizeFormat,
  type Format, type Projection, type Stereo,
} from './lib';
import { Player, withTimeout } from './player';
import { clearStorage, inspectStorage, type SiteStorage } from './storage';
import { StereoView } from './view';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const setup = $('setup');
const viewer = $('viewer');
const video = $<HTMLVideoElement>('video');
const player = new Player(video);

interface Item { file: File; n: number; kind: 'video' | 'photo' }
let items: Item[] = [];
let current: Item | null = null;
let format: Format = { projection: 'flat', stereo: 'mono', swap: false };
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
const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
$('install').hidden = standalone || !matchMedia('(pointer: coarse)').matches;

const storageLine = (s: SiteStorage) => `Сховище сайту: IndexedDB ${s.databases}, OPFS ${s.opfs}, Cache Storage ${s.caches}, `
  + `зайнято ${s.bytes === null ? 'невідомо' : formatSize(s.bytes)}`;

async function collectDeviceInfo(): Promise<void> {
  const lines = [
    `Браузер: ${navigator.userAgent}`,
    `Запуск з іконки: ${standalone ? 'так' : 'ні'}`,
    `HTTPS: ${isSecureContext ? 'так' : 'ні'}`,
    `Повний екран для сторінки: ${fullscreenRequest() ? 'є' : 'немає'}`,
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
  lines.push(storageLine(await inspectStorage()));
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

/** Коротка відповідь прямо на кнопці: дрібний рядок під нею на телефоні легко не помітити. */
const labels = new Map<string, { text: string; timer: number }>();
function flash(id: string, text: string, ms = 2500): void {
  const button = $(id);
  const saved = labels.get(id) ?? { text: button.textContent ?? '', timer: 0 };
  clearTimeout(saved.timer);
  button.textContent = text;
  saved.timer = window.setTimeout(() => { button.textContent = saved.text; }, ms);
  labels.set(id, saved);
}

let clearArmed = 0;
$('clear').addEventListener('click', () => {
  if (!journal.length) { flash('clear', 'Звіт уже порожній'); return; }
  if (performance.now() - clearArmed > 4000) {
    clearArmed = performance.now();
    flash('clear', 'Натисни ще раз, щоб стерти', 4000);
    return;
  }
  clearArmed = 0;
  journal = [];
  saveJournal();
  renderReport();
  flash('clear', 'Звіт очищено');
});

function copyOldWay(text: string): boolean {
  const area = document.createElement('textarea');
  area.value = text;
  area.readOnly = true;
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
  document.body.append(area);
  area.select();
  area.setSelectionRange(0, text.length);
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}

$('copy').addEventListener('click', async () => {
  const text = reportText();
  let ok = false;
  try {
    await withTimeout(navigator.clipboard.writeText(text), 1500, 'Копіювання');
    ok = true;
  } catch {
    ok = copyOldWay(text);
  }
  flash('copy', ok ? `Скопійовано, рядків: ${text.split('\n').length}` : 'Не вдалося скопіювати');
  if (!ok) $('copy-result').textContent = 'Утримуй палець на тексті звіту, вибери «Вибрати все» і «Скопіювати».';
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
      ? 'надто швидко для USB: файли, ймовірно, вже лежали на телефоні'
      : 'Safari міг скопіювати ці файли в пам\'ять телефона';
    $('pick-result').textContent =
      `Файлів: ${all.length}, медіа: ${items.length}, разом ${formatSize(total)}. Від натискання до списку ${waited.toFixed(1)} с. ${verdict}.`;
    log(`${how}: файлів ${all.length}, медіа ${items.length}, ${formatSize(total)}, вибір ${waited.toFixed(1)} с, `
      + `список ${listMs.toFixed(0)} мс, понад 4 ГБ: ${all.filter((f) => f.size > 2 ** 32).length}. Висновок: ${verdict}`);
    renderFiles();
  });
}
bindPicker('pick-folder', 'Папка');
bindPicker('pick-files', 'Окремі файли');

/** Відпускає все, чим володіє сторінка. Тимчасові копії Safari сторінка видалити не може. */
$('clear-videos').addEventListener('click', async () => {
  const total = items.reduce((sum, i) => sum + i.file.size, 0);
  player.close();
  view?.clear();
  items = [];
  current = null;
  for (const id of ['pick-folder', 'pick-files']) $<HTMLInputElement>(id).value = '';
  $('pick-result').textContent = 'Ще нічого не вибрано.';
  renderFiles();
  let result: string;
  try {
    await clearStorage();
    result = storageLine(await inspectStorage());
  } catch (e) {
    result = `Сховище сайту очистити не вдалося: ${errorText(e)}`;
  }
  $('clear-result').textContent = `Плеєр відпустив вибрані файли${total ? ` (${formatSize(total)})` : ''}. ${result}. `
    + 'Тимчасові копії Safari сторінка видалити не може: закрий цю вкладку кнопкою «×», потім подивись Сховище iPhone.';
  log(`Очищення: відпущено ${formatSize(total)}. ${result}`);
});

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

type FullscreenRoot = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
type FullscreenDoc = Document & { webkitExitFullscreen?: () => Promise<void> | void; webkitFullscreenElement?: Element | null };
function fullscreenRequest(): (() => Promise<void> | void) | undefined {
  const root = document.documentElement as FullscreenRoot;
  return (root.requestFullscreen ?? root.webkitRequestFullscreen)?.bind(root);
}
/** Викликати останнім у натисканні: запит повного екрана може «витратити» жест, потрібний для звуку й гіроскопа. */
async function enterFullscreen(): Promise<void> {
  if (standalone || !matchMedia('(pointer: coarse)').matches) return;
  try { await fullscreenRequest()?.(); } catch (e) { log(`Повний екран: ${errorText(e)}`); }
}
async function leaveFullscreen(): Promise<void> {
  const doc = document as FullscreenDoc;
  if (!doc.fullscreenElement && !doc.webkitFullscreenElement) return;
  try { await (doc.exitFullscreen ?? doc.webkitExitFullscreen)?.call(doc); } catch { /* уже вийшли */ }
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
  showHud();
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
  void leaveFullscreen();
  viewer.hidden = true;
  setup.hidden = false;
  renderFiles();
}

async function openItem(item: Item): Promise<boolean> {
  current = item;
  $('message').hidden = true;
  const { ready, playing } = player.open(item.file);
  try {
    await ready;
    if (!video.videoWidth) throw new Error('є звук, але відеодоріжка не підтримується');
    const saved = savedFormats()[fileKey(item.file)];
    const guess = detectFormat(item.file.name, video.videoWidth, video.videoHeight);
    applyFormat(saved ?? { projection: guess.projection, stereo: guess.stereo, swap: guess.swap });
    if (!saved && !guess.sure) message(`Формат визначено приблизно: ${formatName(format)}. Якщо картинка неправильна, торкнись екрана й натисни «Формат».`);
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

async function openNext(direction: 1 | -1 = 1): Promise<void> {
  const list = videos();
  if (!list.length) return;
  const from = current ? list.indexOf(current) : direction === 1 ? -1 : 0;
  for (let step = 1; step <= list.length; step++) {
    const item = list[(from + direction * step + list.length * 2) % list.length];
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
    log(`Старт: файл ${item.n} ${ok ? `грає, ${video.videoWidth}×${video.videoHeight}` : 'не грає'}, ${formatName(format)}. ${screenInfo()}`);
  });
  void enterFullscreen();
});

// ---------- Автотест ----------

$('autotest').addEventListener('click', () => {
  const list = videos();
  if (!list.length) {
    $('pick-result').textContent = 'Спершу вибери папку або файли, де є відео.';
    return;
  }
  if (!enterViewer()) return;
  void runAutotest(list);
  void enterFullscreen();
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

// ---------- Формат ----------

// Вибір зберігається для файлу лише в цьому телефоні.
const FORMATS_KEY = 'vr-formats';
const fileKey = (file: File) => `${file.name}|${file.size}`;
function savedFormats(): Record<string, Format> {
  try { return JSON.parse(localStorage.getItem(FORMATS_KEY) ?? '{}') as Record<string, Format>; } catch { return {}; }
}

const PROJECTION_NAME: Record<Projection, string> = { flat: 'Екран', vr180: 'VR180', vr360: 'VR360' };
const STEREO_NAME: Record<Stereo, string> = { mono: 'без 3D', sbs: 'SBS', 'half-sbs': 'Half SBS', tb: 'Top-Bottom', 'half-tb': 'Half TB' };
const formatName = (f: Format) => `${PROJECTION_NAME[f.projection]}, ${STEREO_NAME[f.stereo]}${f.swap ? ', очі поміняно' : ''}`;

function applyFormat(next: Format): void {
  format = normalizeFormat(next);
  if (video.videoWidth) view?.show(format);
  for (const [id, value] of [['f-projection', format.projection], ['f-stereo', format.stereo]]) {
    for (const button of $(id).querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.value === value));
      button.hidden = format.projection !== 'flat' && Boolean(button.dataset.value?.startsWith('half'));
    }
  }
  $('f-swap').setAttribute('aria-pressed', String(format.swap));
}

function chooseFormat(change: Partial<Format>): void {
  applyFormat({ ...format, ...change });
  if (!current) return;
  try {
    localStorage.setItem(FORMATS_KEY, JSON.stringify({ ...savedFormats(), [fileKey(current.file)]: format }));
  } catch { /* сховище недоступне: вибір діє до закриття */ }
  log(`Файл ${current.n}: формат вибрано вручну: ${formatName(format)}`);
}
$('f-projection').addEventListener('click', (e) => {
  const projection = (e.target as HTMLElement).dataset.value as Projection | undefined;
  // VR180 майже завжди SBS, а VR360 найчастіше без стерео.
  if (projection && projection !== format.projection) {
    chooseFormat({ projection, stereo: projection === 'vr180' ? 'sbs' : projection === 'vr360' ? 'mono' : format.stereo });
  }
});
$('f-stereo').addEventListener('click', (e) => {
  const stereo = (e.target as HTMLElement).dataset.value as Stereo | undefined;
  if (stereo) chooseFormat({ stereo });
});
$('f-swap').addEventListener('click', () => chooseFormat({ swap: !format.swap }));

// ---------- Кнопки перегляду ----------

let hideTimer = 0;
/** Панель ховається сама, щоб не заважати в шоломі. Дотик до картинки повертає її. */
function showHud(visible = true): void {
  $('hud').hidden = !visible;
  clearTimeout(hideTimer);
  if (visible) {
    hideTimer = window.setTimeout(() => {
      if (video.paused || !$('format-panel').hidden || !$('stats').hidden) showHud();
      else showHud(false);
    }, 5000);
  }
}
$('hud').addEventListener('pointerdown', () => showHud());
$('hud').addEventListener('input', () => showHud());
let tap = { x: 0, y: 0 };
$('canvas').addEventListener('pointerdown', (e) => { tap = { x: e.clientX, y: e.clientY }; });
$('canvas').addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 10) showHud($('hud').hidden === true);
});

$('v-exit').addEventListener('click', exitViewer);
$('v-play').addEventListener('click', () => {
  if (video.paused) video.play().catch((e) => message(errorText(e)));
  else video.pause();
});
video.addEventListener('play', () => { $('v-play').textContent = 'Пауза'; });
video.addEventListener('pause', () => { $('v-play').textContent = 'Грати'; });
$('v-back').addEventListener('click', () => { video.currentTime = Math.max(0, video.currentTime - 10); });
$('v-fwd').addEventListener('click', () => { video.currentTime = Math.min(video.duration || 0, video.currentTime + 10); });
$('v-prev').addEventListener('click', () => { if (!testing) void openNext(-1); });
$('v-next').addEventListener('click', () => { if (!testing) void openNext(); });
$('v-center').addEventListener('click', () => view?.center());
$('v-format').addEventListener('click', () => {
  $('format-panel').hidden = !$('format-panel').hidden;
  $('v-format').setAttribute('aria-expanded', String(!$('format-panel').hidden));
});
$('v-data').addEventListener('click', () => {
  $('stats').hidden = !$('stats').hidden;
  $('v-data').setAttribute('aria-pressed', String(!$('stats').hidden));
});

const seekBar = $<HTMLInputElement>('seek');
let dragging = false;
const seekTarget = () => (Number(seekBar.value) / 1000) * (video.duration || 0);
seekBar.addEventListener('input', () => {
  dragging = true;
  $('time').textContent = formatTime(seekTarget());
  if (!video.seeking) video.currentTime = seekTarget(); // кадр оновлюється вже під час перетягування
});
seekBar.addEventListener('change', () => {
  dragging = false;
  video.currentTime = seekTarget();
});
function updateTime(): void {
  if (dragging) return;
  const { duration, currentTime } = video;
  $('time').textContent = formatTime(currentTime);
  $('duration').textContent = formatTime(duration);
  seekBar.value = String(duration ? (currentTime / duration) * 1000 : 0);
}
for (const event of ['timeupdate', 'loadedmetadata', 'emptied']) video.addEventListener(event, updateTime);

video.addEventListener('ended', () => { if (!testing) void openNext(); });
// Помилка посеред перегляду (наприклад, флешку від'єднано). Помилки відкриття обробляє openItem.
video.addEventListener('error', () => {
  if (viewer.hidden || !video.currentTime) return;
  message(`Відтворення зупинено: ${player.errorText()}. Перевір флешку й вибери папку знову.`, 15000);
  log(`Файл ${current?.n}: збій на ${video.currentTime.toFixed(0)} с, ${player.errorText()}`);
});

// ---------- Показники та зависання ----------

let last = { t: performance.now(), frames: 0, shown: 0, gyro: 0, time: 0 };
let stalled = 0;
setInterval(() => {
  if (viewer.hidden || !view) return;
  const now = { t: performance.now(), frames: view.frames, shown: player.presentedFrames, gyro: view.gyroEvents, time: video.currentTime };
  const s = (now.t - last.t) / 1000;
  const rate = (a: number, b: number) => Math.max(0, (a - b) / s).toFixed(0);
  $('stats').textContent = [
    `Рендер ${rate(now.frames, last.frames)} к/с · відео ${rate(now.shown, last.shown)} к/с · гіроскоп ${rate(now.gyro, last.gyro)} Гц`,
    `Файл ${current?.n ?? '-'} · ${video.videoWidth}×${video.videoHeight} · ${formatName(format)} · ${now.time.toFixed(0)}/${(video.duration || 0).toFixed(0)} с`,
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
