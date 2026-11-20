'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const model = require('../dist/model.js');
const cumulativeKeys = ['rainfall', 'infiltration', 'runoff', 'sediment', 'detachment', 'deposition'];
function close(actual, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}
function checkConservation(result) {
  for (let index = 0; index < result.series.length; index++) {
    const row = result.series[index];
    for (const key of Object.keys(model.UNITS)) assert.ok(Number.isFinite(row[key]) && row[key] >= 0, `${key} must be finite and nonnegative`);
    close(row.rainfall, row.infiltration + row.runoff + row.surfaceWater);
    close(row.detachment, row.deposition + row.sediment + row.suspended);
    if (index) {
      const previous = result.series[index - 1];
      assert.ok(row.time > previous.time);
      for (const key of cumulativeKeys) assert.ok(row[key] >= previous[key] - 1e-10, `${key} must not decrease`);
      assert.ok(row.effectiveCover <= previous.effectiveCover + 1e-10, 'effective cover must not increase during an event');
    }
    assert.ok(row.effectiveCover <= result.params.cover + 1e-10);
    close(row.coverLoss, result.params.cover - row.effectiveCover);
  }
  close(result.balance.water, 0);
  close(result.balance.sediment, 0);
  assert.ok(result.balance.maxWaterError < 1e-8 && result.balance.maxSedimentError < 1e-8);
}

test('same conditions reproduce all data; browser and Node exports agree', () => {
  const first = model.simulate({});
  assert.deepEqual(first, model.simulate({}));
  assert.deepEqual(first.params, model.DEFAULTS);
  assert.equal(first.metadata.calibrated, false);
  close(first.metadata.areaM2, 100 * Math.cos(15 * Math.PI / 180));
  assert.equal(first.metadata.simulationDurationMinutes, 45);
  const browser = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/model.js'), 'utf8'), browser);
  assert.equal(browser.SoilModel.VERSION, model.VERSION);
  close(browser.SoilModel.simulate({}).totals.sediment, first.totals.sediment);
});

test('zero rainfall creates neither water nor detached or exported sediment', () => {
  for (const soil of Object.keys(model.SOILS)) {
    const result = model.simulate({ soil, rain: 0, slope: 35 });
    for (const key of ['rainfall', 'infiltration', 'runoff', 'sediment', 'detachment', 'deposition', 'surfaceWater', 'suspended']) {
      assert.equal(result.totals[key], 0);
    }
    assert.equal(result.totals.runoffStart, null);
    close(result.totals.effectiveCover, result.params.cover);
    checkConservation(result);
  }
});

test('supply below final infiltration capacity infiltrates entirely', () => {
  const result = model.simulate({ soil: 'sand', rain: 10, duration: 90, cover: 0, slope: 35 });
  close(result.totals.rainfall, 15);
  close(result.totals.infiltration, 15);
  close(result.totals.runoff, 0);
  close(result.totals.sediment, 0);
  assert.ok(result.metadata.equivalentWettingMinutes < 90);
  checkConservation(result);
});

test('zero slope may detach soil while no gravity drainage reaches the outlet', () => {
  const result = model.simulate({ soil: 'clay', rain: 120, duration: 90, cover: 0, slope: 0 });
  assert.equal(result.totals.runoff, 0);
  assert.equal(result.totals.sediment, 0);
  assert.ok(result.totals.detachment > 0);
  assert.ok(result.totals.deposition + result.totals.suspended > 0);
  assert.ok(result.totals.surfaceWater > 0);
  assert.equal(result.metadata.recessionTruncated, true);
  close(result.metadata.remainingSurfaceWaterMm, result.totals.surfaceWater);
  checkConservation(result);
});

test('initial full cover can decline under intense rain while remaining bounded', () => {
  const result = model.simulate({ soil: 'loam', rain: 120, duration: 90, cover: 100, slope: 35 });
  assert.ok(result.totals.effectiveCover < 100);
  assert.ok(result.totals.effectiveCover >= 65);
  assert.ok(result.totals.detachment > 0);
  assert.ok(result.totals.sediment > 0);
  assert.ok(result.totals.runoff > 0);
  checkConservation(result);
});

test('rain ends exactly at requested duration, including fractional durations', () => {
  const result = model.simulate({ rain: 73, duration: 5.123 }, { dtSeconds: 2, sampleSeconds: 7 });
  close(result.totals.rainfall, 73 * 5.123 / 60);
  const end = result.series.find(row => Math.abs(row.time - 5.123) < 1e-8);
  assert.ok(end);
  close(end.rainfall, result.totals.rainfall);
  assert.equal(end.rainIntensity, 0);
  assert.ok(result.series.filter(row => row.time >= 5.123).every(row => row.rainIntensity === 0));
  close(result.series.at(-1).time, 20.123);
  checkConservation(result);
});

test('units and total-area conversion remain consistent', () => {
  const result = model.simulate({});
  close(result.totals.rainfall, 60 * 30 / 60);
  close(result.totals.runoffLitres, result.totals.runoff * result.metadata.areaM2);
  close(result.totals.sedimentGrams, result.totals.sediment * result.metadata.areaM2);
  close(result.totals.runoffCoefficient, result.totals.runoff / result.totals.rainfall);
});

test('all 48 parameter corners preserve nonnegative states and both mass balances', () => {
  for (const soil of Object.keys(model.SOILS))
    for (const slope of [0, 35])
      for (const rain of [0, 120])
        for (const cover of [0, 100])
          for (const duration of [5, 90]) checkConservation(model.simulate({ soil, slope, rain, cover, duration }));
});

test('2 s, 1 s and 0.5 s steps converge for representative and intense-rain cases', () => {
  for (const params of [{}, { soil: 'clay', slope: 35, rain: 120, duration: 90, cover: 0 }]) {
    const coarse = model.simulate(params, { dtSeconds: 2 });
    const middle = model.simulate(params, { dtSeconds: 1 });
    const fine = model.simulate(params, { dtSeconds: 0.5 });
    for (const key of ['runoff', 'sediment']) {
      const coarseError = Math.abs(coarse.totals[key] - fine.totals[key]);
      const middleError = Math.abs(middle.totals[key] - fine.totals[key]);
      assert.ok(coarseError / Math.max(fine.totals[key], 1e-6) < 0.01, `${key}: default step differs by >= 1%`);
      assert.ok(middleError <= coarseError + 1e-8, `${key}: refinement did not improve agreement`);
    }
    checkConservation(fine);
  }
});

test('invalid physical values and unsafe numerical options are rejected', () => {
  const badInputs = [{ soil: ['sand'] }, { soil: 'unknown' }, { slope: -1 }, { slope: 61 }, { rain: -1 }, { rain: 121 },
    { duration: 0 }, { duration: 91 }, { cover: -1 }, { cover: 101 }, { rain: NaN },
    { rain: Infinity }, { rain: '60' }, { cover: null }, { disturbance:'unknown' }, { practice:'unknown' }];
  for (const input of badInputs) assert.throws(() => model.simulate(input), RangeError);
  assert.throws(() => model.simulate([]), TypeError);
  for (const options of [{ dtSeconds: 0 }, { dtSeconds: 11 }, { sampleSeconds: 0 }, { recessionMinutes: -1 }])
    assert.throws(() => model.simulate({}, options), RangeError);
});

test('slope length stays fixed while horizontal projection and area shrink with angle', () => {
  const flat=model.simulate({slope:0}),moderate=model.simulate({slope:15}),steep=model.simulate({slope:60});
  close(flat.metadata.slopeLengthM,20);
  close(steep.metadata.slopeLengthM,20);
  close(flat.metadata.horizontalLengthM,20);
  close(steep.metadata.horizontalLengthM,10);
  close(steep.metadata.areaM2,50);
  close(steep.metadata.slopeLengthFactor,1);
  assert.ok(steep.totals.detachment>moderate.totals.detachment);
  checkConservation(steep);
});

test('management and disturbance scenarios preserve balances and show explicit model effects', () => {
  const base=model.simulate({}),heavy=model.simulate({disturbance:'heavy'});
  assert.ok(heavy.totals.runoff>base.totals.runoff);
  assert.ok(heavy.totals.sediment>base.totals.sediment);
  for(const practice of ['buffer','revegetation','contour','conservation','terrace','fishpit']){
    const run=model.simulate({practice});
    assert.ok(run.totals.sediment<base.totals.sediment,practice);
    assert.ok(run.totals.runoff<base.totals.runoff,practice);
    checkConservation(run);
  }
  for(const disturbance of ['none','light','heavy'])
    for(const practice of Object.keys(model.PRACTICES))
      for(const slope of [0,60])checkConservation(model.simulate({disturbance,practice,slope,rain:120,cover:0,duration:90}));
});

