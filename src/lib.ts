// Чисті функції без DOM: їх покривають юніт-тести.
import { Euler, Quaternion, Vector3 } from 'three';

export type Eye = 'left' | 'right';
export type Projection = 'flat' | 'vr180' | 'vr360';
export type Stereo = 'mono' | 'sbs' | 'half-sbs' | 'tb' | 'half-tb';
export interface Format { projection: Projection; stereo: Stereo; swap: boolean }

const isSbs = (s: Stereo) => s === 'sbs' || s === 'half-sbs';
const isTb = (s: Stereo) => s === 'tb' || s === 'half-tb';

/** Частина текстури для ока. V росте знизу вгору, у Top-Bottom ліве око зверху. */
export function eyeRect({ stereo, swap }: Format, eye: Eye): { u: number; v: number; su: number; sv: number } {
  const first = (eye === 'left') !== swap;
  if (isSbs(stereo)) return { u: first ? 0 : 0.5, v: 0, su: 0.5, sv: 1 };
  if (isTb(stereo)) return { u: 0, v: first ? 0.5 : 0, su: 1, sv: 0.5 };
  return { u: 0, v: 0, su: 1, sv: 1 };
}

/** Правильні пропорції плаского екрана для одного ока. */
export function screenAspect(stereo: Stereo, width: number, height: number): number {
  if (stereo === 'sbs') return width / 2 / height;
  if (stereo === 'tb') return width / (height / 2);
  return width / height;
}

/** Точка рівнопрямокутної проєкції: (0.5, 0.5) прямо перед глядачем (-Z), u росте праворуч, v вгору. */
export function spherePoint(u: number, v: number, projection: Projection): [number, number, number] {
  const lon = (u - 0.5) * (projection === 'vr180' ? Math.PI : 2 * Math.PI);
  const lat = (v - 0.5) * Math.PI;
  return [Math.sin(lon) * Math.cos(lat), Math.sin(lat), -Math.cos(lon) * Math.cos(lat)];
}

/** На сфері Full і Half нічим не відрізняються: пропорції задає сама проєкція. */
export function normalizeFormat(f: Format): Format {
  if (f.projection === 'flat') return f;
  return { ...f, stereo: isSbs(f.stereo) ? 'sbs' : isTb(f.stereo) ? 'tb' : 'mono' };
}

// Суфікси nunif: iw3/utils.py та iw3/player/stereo_detector.py. Довші перевіряються першими.
const SUFFIXES: [string, Projection, Stereo, boolean?][] = ([
  ['_180x180_LR', 'vr180', 'sbs'], ['_LR_180', 'vr180', 'sbs'], ['VR180', 'vr180', 'sbs'],
  ['_Full_SBS', 'flat', 'sbs'], ['_fullsbs', 'flat', 'sbs'], ['_LRF', 'flat', 'sbs'], ['_SBS', 'flat', 'sbs'],
  ['_3DHF', 'flat', 'sbs'], ['_3DPHF', 'flat', 'sbs'], ['_RLF', 'flat', 'sbs', true],
  ['_LR', 'flat', 'half-sbs'], ['_3DH', 'flat', 'half-sbs'], ['_3DPH', 'flat', 'half-sbs'],
  ['_Full_TB', 'flat', 'tb'], ['_fulltb', 'flat', 'tb'], ['_TBF', 'flat', 'tb'], ['_3DVF', 'flat', 'tb'], ['_3DPVF', 'flat', 'tb'],
  ['_TB', 'flat', 'half-tb'], ['_3DV', 'flat', 'half-tb'], ['_3DPV', 'flat', 'half-tb'],
] as [string, Projection, Stereo, boolean?][]).sort((a, b) => b[0].length - a[0].length);

const near = (a: number, b: number) => Math.abs(a / b - 1) < 0.03;

/** Спершу назва, потім пропорції. sure = false означає здогад, який варто показати користувачеві. */
export function detectFormat(name: string, width: number, height: number): Format & { sure: boolean } {
  const aspect = width / height;
  const match = SUFFIXES.find(([s]) => new RegExp(`${s}(?![a-z0-9])`, 'i').test(name));
  let projection: Projection = match?.[1] ?? 'flat';
  let stereo: Stereo = match?.[2] ?? 'mono';
  const swap = match?.[3] ?? false;

  // «180» і «360» у назві важать лише разом із пропорціями: це може бути рік, номер або «360p».
  const angle = /(?<![0-9])(180|360)(?![0-9p])/i.exec(name)?.[1];
  if (projection === 'flat' && angle && [1, 2, 4].some((a) => near(aspect, a))) {
    projection = angle === '180' ? 'vr180' : 'vr360';
    if (!match) stereo = projection === 'vr180' ? 'sbs' : near(aspect, 1) ? 'tb' : near(aspect, 4) ? 'sbs' : 'mono';
    return { ...normalizeFormat({ projection, stereo, swap }), sure: Boolean(match) };
  }
  if (match) return { ...normalizeFormat({ projection, stereo, swap }), sure: true };

  // 2:1 буває і VR180 SBS, і VR360 без стерео; великий квадрат найчастіше VR360 Top-Bottom.
  if (near(aspect, 2) && width >= 2800) return { projection: 'vr180', stereo: 'sbs', swap, sure: false };
  if (near(aspect, 1) && width >= 2800) return { projection: 'vr360', stereo: 'tb', swap, sure: false };
  if (aspect > 2.6) return { projection: 'flat', stereo: 'sbs', swap, sure: false };
  return { projection: 'flat', stereo: 'mono', swap, sure: true };
}

export function formatTime(seconds: number): string {
  const t = Math.max(0, Math.floor(seconds || 0));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(t / 3600);
  return `${h ? `${h}:` : ''}${h ? two(Math.floor(t / 60) % 60) : Math.floor(t / 60)}:${two(t % 60)}`;
}

export type MediaKind = 'video' | 'photo' | 'other';

export function mediaKind(name: string): MediaKind {
  if (/\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(name)) return 'video';
  if (/\.(jpe?g|png|heic|heif|webp)$/i.test(name)) return 'photo';
  return 'other';
}

/** Службові файли macOS (._name) та приховані файли не показуємо. */
export function isHidden(path: string): boolean {
  return path.split('/').some((part) => part.startsWith('.') || part === '__MACOSX');
}

export function formatSize(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} ГБ`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} МБ`;
  return `${Math.ceil(bytes / 1e3)} КБ`;
}

/** USB 3 в iPhone 17 Pro: 10 Гбіт/с, тобто не більше 1,25 ГБ/с. */
export const USB_LIMIT = 1.25e9;

/** Якщо за час вибору стільки даних фізично не могло пройти через USB,
 *  повного копіювання не було. Зворотне твердження цим не доводиться. */
export function copyVerdict(totalBytes: number, seconds: number): 'not-copied' | 'unknown' {
  return seconds > 0 && totalBytes / seconds > USB_LIMIT ? 'not-copied' : 'unknown';
}

const ROT_X = new Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const AXIS_Z = new Vector3(0, 0, 1);
const RAD = Math.PI / 180;

/** Кути DeviceOrientation (градуси) та поворот екрана у кватерніон камери. */
export function deviceQuaternion(alpha: number, beta: number, gamma: number, screenAngle: number): Quaternion {
  return new Quaternion()
    .setFromEuler(new Euler(beta * RAD, alpha * RAD, -gamma * RAD, 'YXZ'))
    .multiply(ROT_X)
    .multiply(new Quaternion().setFromAxisAngle(AXIS_Z, -screenAngle * RAD));
}

/** Поворот навколо вертикалі, який ставить поточний погляд уперед (-Z). */
export function recenter(view: Quaternion): Quaternion {
  const forward = new Vector3(0, 0, -1).applyQuaternion(view);
  const yaw = Math.atan2(-forward.x, -forward.z);
  return new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -yaw);
}
