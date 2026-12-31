import assert from 'node:assert/strict';
import test from 'node:test';
import { eventsAt, setWeatherOrders } from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { visitOf } from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';
import { eventOn } from '../ops/ro-stack/dashboard/odin-weather-stage.mjs';

const natural = 1798538820000; // w2176-1 開始減弱
const ordered = Date.UTC(2026, 11, 31, 14);
const current = (id, ms) => eventsAt(ms, 0).current.find(e => e.id === id);

function checkArrival(id, ms) {
  const e = current(id, ms);
  assert.equal(e?.kind, 'bloodmoon');
  assert.equal(e.map, 'moc_ruins');
  const to = visitOf(e);
  assert.equal(to.action, 'town');
  assert.equal(to.map, 'morocc');
  assert.equal(eventOn(to.map, ms)?.id, id);
  assert.equal(eventOn('moc_ruins', ms)?.id, id);
  assert.equal(current(id, ms).map, 'moc_ruins');
}

test('遺跡自然血月減弱時，抵達夢羅克仍看得到同一事件', () => {
  checkArrival('w2176-1', natural);
});

test('遺跡點播血月在城內可見，解除即失效', () => {
  try {
    setWeatherOrders([{ id: 1320, kind: 'bloodmoon', place: '夢羅克', peakAt: ordered }]);
    const e = current('o1320', ordered);
    assert.ok(e?.ordered);
    assert.notEqual(eventOn('morocc', e.phases.clear)?.id, e.id);
    checkArrival(e.id, e.phases.clear - 1);
  } finally {
    setWeatherOrders([]);
  }
});

test('保留遺跡原圖，不擴至其他城鎮或有效期外', () => {
  const e = current('w2176-1', natural);
  assert.equal(eventOn('moc_ruins', natural)?.id, e.id);
  assert.notEqual(eventOn('prontera', natural)?.id, e.id);
  for (const ms of [e.phases.announce - 1, e.phases.clear])
    for (const map of ['morocc', 'moc_ruins']) assert.notEqual(eventOn(map, ms)?.id, e.id);
});

test('城內原生血月不反向投射到遺跡', () => {
  const ms = 1798681920000, e = current('w2186-2', ms);
  assert.equal(e?.kind, 'bloodmoon');
  assert.equal(e.map, 'morocc');
  assert.equal(eventOn('morocc', ms)?.id, e.id);
  assert.notEqual(eventOn('moc_ruins', ms)?.id, e.id);
});
