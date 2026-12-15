import { expect, it } from 'vitest';
import { lightTemperature } from '../../ops/ro-stack/dashboard/odin-gfx.mjs';
import { NIGHT_SCENE, mapDaylight, sceneLevel, sunPosition, sunTimes, timeOfDay } from '../../ops/ro-stack/dashboard/odin-gfx-sky.mjs';

const time = (day: string, hhmm: string) => Date.parse(`${day}T${hhmm}:00+08:00`);

it('台北三季日出與日沒在中央氣象署時刻表五分鐘內', () => {
  // 中央氣象署 115 年臺北市時刻表，頁 1 六月、頁 2 九月／十二月。
  // https://www.cwa.gov.tw/Data/astronomy/Timetable_PDF/sun2026_01taipeicity.pdf
  for (const [day, rise, set] of [
    ['2026-06-21', '05:05', '18:47'], ['2026-09-23', '05:43', '17:50'], ['2026-12-22', '06:35', '17:10'],
  ]) {
    const { sunrise, sunset } = sunTimes(time(day, '12:00'));
    expect(Math.abs(sunrise - time(day, rise))).toBeLessThanOrEqual(300_000);
    expect(Math.abs(sunset - time(day, set))).toBeLessThanOrEqual(300_000);
  }
});

it('畫面增強只改色溫：去掉第二次壓暗，且深夜不再疊藍紫', () => {
  const luma = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  expect(lightTemperature([1, 1, 1], 0)).toEqual([1, 1, 1]);
  for (const rgb of [[0.36, 0.43, 0.64], [0.46, 0.52, 0.70], [0.68, 0.72, 0.88]]) {
    for (const night of [0, 0.5, 1]) expect(luma(lightTemperature(rgb, night))).toBeCloseTo(1, 10);
    // Legacy 夜晚的 RGB 已由 diffuse/env 決定；增強不再另為深夜加暖或加藍。
    expect(lightTemperature(rgb, 1)).toEqual([1, 1, 1]);
  }
  const [red, , blue] = lightTemperature([1.03, 0.93, 0.8], 0.5);
  expect(red).toBeGreaterThan(1);
  expect(blue).toBeLessThan(1);
});

function map(base = [1, 0.8, 0.7]) {
  return { diffuse: Float32Array.from(base), light: { diffuse: base, ambient: [0.2, 0.3, 0.4], env: new Float32Array(3) } };
}

it('同一台北時刻首幀和跨圖得到正確地圖光；室內與原本低於底線的光不被拉高', () => {
  const update = mapDaylight(), a = map(), b = map([0.2, 0.9, 0.8]);
  const noon = time('2026-12-22', '12:00'), late = time('2026-12-22', '23:00');
  update(late, true, a);
  expect([...a.diffuse]).toEqual([0.5, 0.5, Math.fround(0.7)]);
  // 環境光＋直射光的原廠合成值（1-(1-d)(1-a)）再乘深夜場景倍率。
  [0.6, 0.65, 0.82].forEach((v, i) => expect(a.light.env[i]).toBeCloseTo(v * NIGHT_SCENE, 6));
  update(late, true, b);
  expect([...b.diffuse]).toEqual([0.2, 0.5, 0.8].map(Math.fround));
  update(late, false, b);
  expect([...b.diffuse]).toEqual([0.2, 0.9, 0.8].map(Math.fround));
  update(noon, true, a);
  expect([...a.diffuse]).toEqual([1, 0.8, 0.7].map(Math.fround));
  expect(a.light.diffuse).toEqual([1, 0.8, 0.7]);
});

it('日出回亮與日沒變暗皆連續、單調；跨臺北午夜不跳', () => {
  const update = mapDaylight(), a = map(), ms = time('2026-12-22', '12:00');
  const { sunrise, sunset } = sunTimes(ms);
  for (const [event, sign] of [[sunrise, 1], [sunset, -1]]) {
    update(event - 1_801_000, true, a);
    expect(a.diffuse[0]).toBe(sign > 0 ? 0.5 : 1);
    for (let dt = -1800; dt <= 1800; dt++) {
      const before = a.diffuse[0];
      update(event + dt * 1000, true, a);
      expect((a.diffuse[0] - before) * sign).toBeGreaterThanOrEqual(0);
      expect(Math.abs(a.diffuse[0] - before)).toBeLessThan(0.00025);
      if (dt === -1799 || dt === 1800) expect(Math.abs(a.diffuse[0] - before)).toBeLessThan(0.000001);
      if (dt === 0) expect(a.diffuse[0]).toBe(0.75);
    }
    expect(a.diffuse[0]).toBe(sign > 0 ? 1 : 0.5);
  }
  const midnight = time('2026-12-23', '00:00');
  update(midnight - 1, true, a);
  const before = [...a.light.env];
  update(midnight, true, a);
  expect([...a.light.env]).toEqual(before);
  const tomorrow = sunTimes(time('2026-12-23', '12:00'));
  update(tomorrow.sunrise, true, a);
  expect(a.diffuse[0]).toBe(0.75);
});

it('地圖尚未初始化或已卸載時，不寫光；新地圖首幀仍套用夜色', () => {
  const update = mapDaylight(), late = time('2026-12-22', '23:00');
  const a = map();
  update(late, true, { diffuse: a.diffuse, light: null });
  update(late, true, { diffuse: null, light: a.light });
  expect(a.diffuse[0]).toBe(1);
  update(late, true, a);
  expect(a.diffuse[0]).toBe(0.5);
});

it('地圖與日夜進度沒變，不重寫環境光', () => {
  const update = mapDaylight(), late = time('2026-12-22', '23:00');
  const a = map();
  update(late, true, a);
  Object.defineProperty(a.light, 'env', { value: Object.freeze([...a.light.env]) });
  expect(() => update(late + 1000, true, a)).not.toThrow();
});

it('場景亮度倍率：正午 1、深夜 0.35；日出與日沒前後連續、單調，且不離原廠色差', () => {
  const day = '2026-12-22', { sunrise, sunset } = sunTimes(time(day, '12:00'));
  expect(NIGHT_SCENE).toBeGreaterThanOrEqual(0.3); // R10：場景約正午 30～40%
  expect(NIGHT_SCENE).toBeLessThanOrEqual(0.4);
  expect(sceneLevel(time(day, '12:00'))).toBe(1);
  expect(sceneLevel(time(day, '23:30'))).toBe(NIGHT_SCENE);
  expect(sceneLevel(sunrise)).toBeGreaterThan(0.8); // 日出日沒當下介於深夜與正午之間，偏亮的一側
  expect(sceneLevel(sunrise)).toBeLessThan(1);
  for (const [from, to, sign] of [[sunrise - 3 * 3600e3, sunrise + 3 * 3600e3, 1], [sunset - 3 * 3600e3, sunset + 3 * 3600e3, -1]]) {
    let prev = sceneLevel(from);
    for (let t = from + 30e3; t <= to; t += 30e3) {
      const v = sceneLevel(t);
      expect((v - prev) * sign).toBeGreaterThanOrEqual(-1e-12);
      expect(Math.abs(v - prev)).toBeLessThan(0.01);
      expect(v).toBeGreaterThanOrEqual(NIGHT_SCENE);
      expect(v).toBeLessThanOrEqual(1);
      prev = v;
    }
  }
});

it('環境光逐秒漸變不跳，日落前後 env 單調下降；室內與正午仍是原廠 env', () => {
  const update = mapDaylight(), a = map(), { sunset } = sunTimes(time('2026-12-22', '12:00'));
  const env = () => a.light.env[1] as number;
  update(time('2026-12-22', '12:00'), true, a);
  expect(a.light.env[1]).toBeCloseTo(1 - (1 - 0.8) * (1 - 0.3), 6);
  let prev = env();
  for (let t = sunset - 3 * 3600e3; t <= sunset + 3 * 3600e3; t += 5e3) {
    update(t, true, a);
    expect(env()).toBeLessThanOrEqual(prev + 1e-7);
    expect(prev - env()).toBeLessThan(0.002);
    prev = env();
  }
  expect(prev).toBeCloseTo(0.5 * 0 + (1 - (1 - 0.5) * (1 - 0.3)) * NIGHT_SCENE, 6);
  const indoor = map();
  update(time('2026-12-22', '23:30'), false, indoor);
  expect(indoor.light.env[1]).toBeCloseTo(1 - (1 - 0.8) * (1 - 0.3), 6);
});

it('場景倍率上午用晨光那組時段色、下午用黃昏那組（R9 兩組亮度不同）', () => {
  const day = '2026-12-22', luma = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const night = luma(timeOfDay(-30).tint), expected = (ms: number) => {
    const sun = sunPosition(ms);
    return NIGHT_SCENE + (1 - NIGHT_SCENE) * (luma(timeOfDay(sun.elev, sun.az < 180).tint) - night) / (1 - night);
  };
  const { sunrise, sunset } = sunTimes(time(day, '12:00'));
  for (const ms of [sunrise - 10 * 60e3, sunrise + 10 * 60e3, sunset - 10 * 60e3, sunset + 10 * 60e3]) expect(sceneLevel(ms)).toBeCloseTo(expected(ms), 10);
  expect(sceneLevel(sunrise + 10 * 60e3)).not.toBeCloseTo(sceneLevel(sunset - 10 * 60e3), 3);
});
