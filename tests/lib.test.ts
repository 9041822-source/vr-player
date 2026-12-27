import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { copyVerdict, detectFormat, deviceQuaternion, eyeRect, formatTime, isHidden, mediaKind, normalizeFormat, recenter, screenAspect, spherePoint, type Stereo } from '../src/lib';

const flat = (stereo: Stereo) => ({ projection: 'flat' as const, stereo, swap: false });

describe('UV для кожного ока', () => {
  it('ліве око бере ліву половину, праве праву', () => {
    expect(eyeRect(flat('sbs'), 'left')).toEqual({ u: 0, v: 0, su: 0.5, sv: 1 });
    expect(eyeRect(flat('half-sbs'), 'right')).toEqual({ u: 0.5, v: 0, su: 0.5, sv: 1 });
  });
  it('у Top-Bottom ліве око зверху', () => {
    expect(eyeRect(flat('tb'), 'left').v).toBe(0.5);
    expect(eyeRect(flat('half-tb'), 'right').v).toBe(0);
  });
  it('заміна очей', () => {
    expect(eyeRect({ ...flat('sbs'), swap: true }, 'left').u).toBe(0.5);
  });
  it('моно однакове для обох очей', () => {
    expect(eyeRect(flat('mono'), 'left')).toEqual(eyeRect(flat('mono'), 'right'));
  });
});

describe('пропорції', () => {
  it('Full і Half SBS дають той самий екран 16:9', () => {
    expect(screenAspect('sbs', 3840, 1080)).toBeCloseTo(16 / 9);
    expect(screenAspect('half-sbs', 1920, 1080)).toBeCloseTo(16 / 9);
  });
});

describe('назви файлів', () => {
  const guess = (name: string, w: number, h: number) => {
    const f = detectFormat(name, w, h);
    return `${f.projection} ${f.stereo}${f.swap ? ' swap' : ''}${f.sure ? '' : '?'}`;
  };
  it('суфікси iw3', () => {
    expect(guess('film_LRF_Full_SBS.mp4', 1920, 1080)).toBe('flat sbs');
    expect(guess('film_LR.mp4', 1920, 1080)).toBe('flat half-sbs');
    expect(guess('film_TBF_fulltb.mp4', 1920, 2160)).toBe('flat tb');
    expect(guess('film_TB.mp4', 1920, 1080)).toBe('flat half-tb');
    expect(guess('film_RLF_cross.mp4', 3840, 1080)).toBe('flat sbs swap');
    expect(guess('film_180x180_LR.mp4', 7680, 3840)).toBe('vr180 sbs');
    expect(guess('film.mp4', 1920, 1080)).toBe('flat mono');
  });
  it('180 і 360 у назві', () => {
    expect(guess('a_180_LR.mp4', 5760, 2880)).toBe('vr180 sbs');
    expect(guess('a_360_TB.mp4', 3840, 3840)).toBe('vr360 tb');
    expect(guess('a_360.mp4', 3840, 1920)).toBe('vr360 mono?');
    expect(guess('a_360p.mp4', 640, 360)).toBe('flat mono');
    expect(guess('a 180 днів.mp4', 1920, 1080)).toBe('flat mono');
  });
  it('без підказки в назві: лише здогад', () => {
    expect(guess('a.mp4', 4320, 2160)).toBe('vr180 sbs?');
    expect(guess('a.mp4', 3840, 1080)).toBe('flat sbs?');
    expect(guess('a.mp4', 1920, 800)).toBe('flat mono');
  });
  it('типи та службові файли', () => {
    expect(mediaKind('a.MOV')).toBe('video');
    expect(mediaKind('a.heic')).toBe('photo');
    expect(mediaKind('a.txt')).toBe('other');
    expect(isHidden('Фільми/._a.mp4')).toBe(true);
    expect(isHidden('Фільми/a.mp4')).toBe(false);
  });
});

it('висновок про копіювання спирається на межу USB', () => {
  expect(copyVerdict(40e9, 10)).toBe('not-copied');
  expect(copyVerdict(4e9, 10)).toBe('unknown');
});

describe('сфера', () => {
  const close = (p: number[], q: number[]) => p.forEach((x, i) => expect(x).toBeCloseTo(q[i]));
  it('центр кадру попереду, верх угорі', () => {
    close(spherePoint(0.5, 0.5, 'vr180'), [0, 0, -1]);
    close(spherePoint(0.5, 0.5, 'vr360'), [0, 0, -1]);
    close(spherePoint(0.5, 1, 'vr360'), [0, 1, 0]);
  });
  it('правий край VR180 праворуч, чверть VR360 теж', () => {
    close(spherePoint(1, 0.5, 'vr180'), [1, 0, 0]);
    close(spherePoint(0.75, 0.5, 'vr360'), [1, 0, 0]);
  });
  it('Half на сфері те саме, що Full', () => {
    expect(normalizeFormat({ projection: 'vr180', stereo: 'half-sbs', swap: true })).toEqual({ projection: 'vr180', stereo: 'sbs', swap: true });
  });
});

it('час', () => {
  expect(formatTime(65)).toBe('1:05');
  expect(formatTime(6215)).toBe('1:43:35');
  expect(formatTime(NaN)).toBe('0:00');
});

describe('гіроскоп', () => {
  const forward = (a: number, b: number, g: number, s: number) =>
    new Vector3(0, 0, -1).applyQuaternion(deviceQuaternion(a, b, g, s));

  it('телефон вертикально в портреті дивиться за горизонт', () => {
    expect(forward(0, 90, 0, 0).y).toBeCloseTo(0);
    expect(forward(0, 90, 0, 0).z).toBeCloseTo(-1);
  });
  it('у ландшафті (кут 90) камера дивиться горизонтально і не завалена', () => {
    const q = deviceQuaternion(0, 0, -90, 90);
    expect(new Vector3(0, 0, -1).applyQuaternion(q).y).toBeCloseTo(0);
    expect(new Vector3(0, 1, 0).applyQuaternion(q).y).toBeCloseTo(1);
  });
  it('у ландшафті в інший бік (кут 270) теж', () => {
    const q = deviceQuaternion(0, 0, 90, 270);
    expect(new Vector3(0, 0, -1).applyQuaternion(q).y).toBeCloseTo(0);
    expect(new Vector3(0, 1, 0).applyQuaternion(q).y).toBeCloseTo(1);
  });
  it('центрування ставить погляд уперед і не змінює нахил', () => {
    const q = deviceQuaternion(130, 70, 0, 0);
    const before = new Vector3(0, 0, -1).applyQuaternion(q);
    const after = before.clone().applyQuaternion(recenter(q));
    expect(after.x).toBeCloseTo(0);
    expect(after.z).toBeLessThan(0);
    expect(after.y).toBeCloseTo(before.y);
  });
});
