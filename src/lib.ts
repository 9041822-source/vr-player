// Чисті функції без DOM: їх покривають юніт-тести.
import { Euler, Quaternion, Vector3 } from 'three';

export type Eye = 'left' | 'right';
export type Layout = 'full-sbs' | 'half-sbs' | 'mono';

/** Частина текстури для ока: зсув і масштаб по U. */
export function eyeU(layout: Layout, eye: Eye): { offset: number; scale: number } {
  if (layout === 'mono') return { offset: 0, scale: 1 };
  return { offset: eye === 'left' ? 0 : 0.5, scale: 0.5 };
}

/** Правильні пропорції екрана для одного ока. */
export function screenAspect(layout: Layout, width: number, height: number): number {
  return layout === 'full-sbs' ? width / 2 / height : width / height;
}

/** Попередній здогад для етапу 0. Повне розпізнавання форматів буде в етапі 1.
 *  Суфікси: nunif, iw3/utils.py (FULL_SBS_SUFFIX, HALF_SBS_SUFFIX). */
export function guessLayout(name: string, width: number, height: number): Layout {
  if (/_LRF|_Full_SBS|_180x180_LR/i.test(name)) return 'full-sbs';
  if (/_LR/i.test(name)) return 'half-sbs';
  return width / height > 1.9 ? 'full-sbs' : 'mono';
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
