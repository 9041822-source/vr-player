import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { copyVerdict, deviceQuaternion, eyeU, guessLayout, isHidden, mediaKind, recenter, screenAspect } from '../src/lib';

describe('UV для кожного ока', () => {
  it('ліве око бере ліву половину, праве праву', () => {
    expect(eyeU('full-sbs', 'left')).toEqual({ offset: 0, scale: 0.5 });
    expect(eyeU('half-sbs', 'right')).toEqual({ offset: 0.5, scale: 0.5 });
  });
  it('моно однакове для обох очей', () => {
    expect(eyeU('mono', 'left')).toEqual(eyeU('mono', 'right'));
  });
});

describe('пропорції', () => {
  it('Full і Half SBS дають той самий екран 16:9', () => {
    expect(screenAspect('full-sbs', 3840, 1080)).toBeCloseTo(16 / 9);
    expect(screenAspect('half-sbs', 1920, 1080)).toBeCloseTo(16 / 9);
  });
});

describe('назви файлів', () => {
  it('суфікси iw3', () => {
    expect(guessLayout('film_LRF_Full_SBS.mp4', 1920, 1080)).toBe('full-sbs');
    expect(guessLayout('film_LR.mp4', 1920, 1080)).toBe('half-sbs');
    expect(guessLayout('film_180x180_LR.mp4', 7680, 3840)).toBe('full-sbs');
    expect(guessLayout('film.mp4', 1920, 1080)).toBe('mono');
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
