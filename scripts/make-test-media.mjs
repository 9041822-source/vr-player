// Тестові SBS-відео: сітка з квадратних клітинок, коло, літери L/R, різна глибина.
// Запуск: npm run test-media          (додай -- --big, щоб створити ще й файл 4,6 ГБ)
// ffmpeg: змінна FFMPEG, або з PATH, або з пакета Python imageio_ffmpeg.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function findFfmpeg() {
  if (process.env.FFMPEG) return process.env.FFMPEG;
  if (spawnSync('ffmpeg', ['-version']).status === 0) return 'ffmpeg';
  return execFileSync('python', ['-c', 'import imageio_ffmpeg as i;print(i.get_ffmpeg_exe())'], { encoding: 'utf8' }).trim();
}
const ffmpeg = findFfmpeg();
const out = join(import.meta.dirname, '..', 'test-media');
mkdirSync(out, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'vr-test-'));
const run = (args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });

const font = ['C:/Windows/Fonts/arialbd.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf']
  .find(existsSync);
if (!font) throw new Error('Не знайдено шрифт для літер L/R');
const text = (value, options) => `drawtext=fontfile='${font.replace(':', '\\:')}':text='${value}':${options}`;

const only = process.argv.slice(2).filter((a) => /^\d/.test(a)); // наприклад: npm run test-media -- 07 08
const LOOP = 2; // секунд кодуємо по-справжньому, далі повторюємо без перекодування

function make({ name, w, h, fps, seconds, codec, half = false }) {
  if (only.length && !only.some((n) => name.startsWith(n))) return;
  const t0 = Date.now();
  const cell = h / 9;
  const background = join(temp, 'background.png');
  const eye = (letter, color) =>
    `color=c=${color}:s=${w}x${h},format=rgb24,drawgrid=w=${cell}:h=${cell}:t=${Math.max(2, Math.round(h / 360))}:c=white@0.45,`
    + `geq=r='r(X,Y)+${ring(w, h)}':g='g(X,Y)+${ring(w, h)}':b='b(X,Y)+${ring(w, h)}',`
    + text(letter, `fontsize=${h / 4}:fontcolor=white:x=${cell}:y=${cell}`);
  const squeeze = half ? `,scale=${w}:${h}` : '';
  run(['-filter_complex', `${eye('L', '0x7a1f1f')}[l];${eye('R', '0x1f3d7a')}[r];[l][r]hstack${squeeze}`, '-frames:v', '1', background]);

  // Лічильник ближче за екран: у лівому оці зсунутий праворуч, у правому ліворуч.
  const eyeW = half ? w / 2 : w;
  const shift = eyeW / 100;
  const counter = (x) => text('%{n}', `fontsize=${h / 8}:fontcolor=yellow:x=${x}-tw/2:y=(h-th)/2`);
  const runner = (x) => text('>', `fontsize=${h / 8}:fontcolor=lime:x=${x}+${eyeW * 0.9}*t/${LOOP}:y=${h * 0.75}`);
  const moving = [counter(eyeW / 2 + shift), counter(eyeW * 1.5 - shift), runner(0), runner(eyeW)].join(',');
  const video = codec === 'hevc'
    ? ['-c:v', 'libx265', '-preset', 'ultrafast', '-crf', '24', '-tag:v', 'hvc1', '-x265-params', 'log-level=error']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20'];
  const part = join(temp, 'part.mp4');
  run(['-loop', '1', '-framerate', String(fps), '-t', String(LOOP), '-i', background,
    '-vf', `format=yuv420p,${moving},setsar=1`, ...video, part]);
  run(['-stream_loop', String(seconds / LOOP - 1), '-i', part, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-c:v', 'copy', ...(codec === 'hevc' ? ['-tag:v', 'hvc1'] : []), '-c:a', 'aac', '-movflags', '+faststart', join(out, name)]);
  console.log(`готово ${name}, ${((Date.now() - t0) / 1000).toFixed(0)} с`);
}

/** Яскравість кола радіусом 4 клітинки: овал на екрані означає хибні пропорції. */
function ring(w, h) {
  return `110*lt(abs(hypot(X-${w / 2}\\,Y-${h / 2})-${(h / 9) * 4})\\,${h / 200})`;
}

/** VR360: напрямки підписані в градусах, 0 прямо попереду. stereo: одне око над іншим. */
function make360({ name, w, h, stereo }) {
  if (only.length && !only.some((n) => name.startsWith(n))) return;
  const eye = (letter, color) => `color=c=${color}:s=${w}x${h},format=rgb24,drawgrid=w=${w / 24}:h=${h / 12}:t=4:c=white@0.5,`
    + [-135, -90, -45, 0, 45, 90, 135].map((a) =>
      text(`${letter}${a}`, `fontsize=${h / 14}:fontcolor=yellow:x=${w * (0.5 + a / 360)}-tw/2:y=(h-th)/2`)).join(',');
  const graph = stereo ? `${eye('L', '0x7a1f1f')}[l];${eye('R', '0x1f3d7a')}[r];[l][r]vstack` : eye('M', '0x1f5a3a');
  const picture = join(temp, 'sphere.png');
  run(['-filter_complex', graph, '-frames:v', '1', picture]);
  const part = join(temp, 'sphere.mp4');
  run(['-loop', '1', '-framerate', '30', '-t', String(LOOP), '-i', picture, '-pix_fmt', 'yuv420p',
    '-c:v', 'libx265', '-preset', 'ultrafast', '-crf', '26', '-tag:v', 'hvc1', '-x265-params', 'log-level=error', part]);
  run(['-stream_loop', String(20 / LOOP - 1), '-i', part, '-f', 'lavfi', '-i', 'sine=frequency=330:duration=20',
    '-c:v', 'copy', '-tag:v', 'hvc1', '-c:a', 'aac', '-movflags', '+faststart', join(out, name)]);
  console.log(`готово ${name}`);
}

try {
  make({ name: '01_h264_3840x1080_LRF_Full_SBS.mp4', w: 1920, h: 1080, fps: 30, seconds: 20, codec: 'h264' });
  make({ name: '02_h264_1920x1080_LR.mp4', w: 1920, h: 1080, fps: 30, seconds: 20, codec: 'h264', half: true });
  make({ name: '03_hevc_3840x2160_60fps_LR.mp4', w: 3840, h: 2160, fps: 60, seconds: 20, codec: 'hevc', half: true });
  make({ name: '04_hevc_5760x2880_180x180_LR.mp4', w: 2880, h: 2880, fps: 30, seconds: 20, codec: 'hevc' });
  make({ name: '05_hevc_7680x3840_180x180_LR.mp4', w: 3840, h: 3840, fps: 30, seconds: 20, codec: 'hevc' });

  make360({ name: '07_hevc_3840x1920_360.mp4', w: 3840, h: 1920, stereo: false });
  make360({ name: '08_hevc_3840x3840_360_TB.mp4', w: 3840, h: 1920, stereo: true });

  if (process.argv.includes('--big')) {
    run(['-stream_loop', '-1', '-i', join(out, '05_hevc_7680x3840_180x180_LR.mp4'), '-c', 'copy', '-tag:v', 'hvc1',
      '-fs', '4600000000', join(out, '06_big_180x180_LR.mp4')]);
    console.log('готово 06_big (понад 4 ГБ)');
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
