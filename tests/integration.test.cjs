'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../dist/model.js');
const tutor = require('../dist/tutor.js');

const completed = new Map(tutor.TASKS.map(task => [task.id, task.runs.map(params => model.simulate(params))]));
const allText = result => [result.summary, ...result.observations, ...result.questions, ...result.warnings].join('\n');

test('all five learning tasks run with valid, reproducible conditions and honest metadata', () => {
  assert.deepEqual([...completed.values()].map(runs => runs.length), [3, 3, 9, 7, 3]);
  for (const task of tutor.TASKS) {
    const runs = completed.get(task.id);
    assert.equal(new Set(runs.map(run => JSON.stringify(run.params))).size, runs.length);
    for (const run of runs) {
      assert.deepEqual(run.params, model.normalize(run.params));
      assert.equal(run.metadata.calibrated, false);
      assert.ok(Math.abs(run.metadata.areaM2-100*Math.cos(run.params.slope*Math.PI/180))<1e-8);
      assert.equal(run.totals.time, run.params.duration + 15);
      assert.equal(run.series.at(-1).runoff, run.totals.runoff);
      assert.equal(run.series.at(-1).sediment, run.totals.sediment);
      assert.ok(Math.abs(run.balance.water) < 1e-8);
      assert.ok(Math.abs(run.balance.sediment) < 1e-8);
      assert.ok(run.totals.runoff <= run.totals.rainfall + 1e-8);
      assert.ok(run.totals.sediment <= run.totals.detachment + 1e-8);
    }
  }
});

test('the task questions can generate their own matching plans, without mutable shared conditions', () => {
  for (const task of tutor.TASKS) {
    const plan = tutor.plan(task.question);
    assert.equal(plan.matched, true, task.id + ': question could not be recognized');
    assert.equal(plan.taskId, task.id);
    assert.deepEqual(plan.runs, task.runs);
    plan.runs[0].slope = 99;
    assert.notEqual(task.runs[0].slope, 99);
  }
  assert.equal(tutor.plan('过度放牧带来什么变化？').taskId,'disturbance');
  assert.equal(tutor.plan('梯田能改善坡底泥沙输出吗？').taskId,'practice');
  assert.equal(tutor.plan('鱼鳞坑能改善坡底泥沙输出吗？').taskId,'practice');
  assert.equal(tutor.plan('什么时候吃午饭？').matched, false);
});

test('cover and slope studies are recognized as valid controlled comparisons', () => {
  for (const id of ['cover', 'slope']) {
    const result = tutor.analyze(completed.get(id));
    assert.match(result.summary, /只有.*发生变化/);
    assert.ok(!result.warnings.some(text => text.includes('同时变化的条件')));
    assert.ok(result.observations.length >= 3);
    assert.ok(result.warnings.some(text => text.includes('未调用大语言模型')));
    assert.ok(!/NaN|Infinity|显著提高|准确率/.test(allText(result)));
  }
});

test('complete soil-rain factorial is distinguished from confounded conditions', () => {
  const runs = completed.get('soil-rain');
  const analysis = tutor.analyze(runs);
  assert.match(analysis.summary, /完整.*组合实验/);
  assert.ok(analysis.observations.some(text => text.startsWith('雨强 30 mm/h')));
  assert.ok(analysis.observations.some(text => text.startsWith('雨强 60 mm/h')));
  assert.ok(analysis.observations.some(text => text.startsWith('雨强 90 mm/h')));
  assert.ok(analysis.warnings.some(text => text.includes('总雨量也变化')));
  assert.ok(analysis.warnings.some(text => text.includes('不能全部归因于颗粒大小')));
  assert.ok(!analysis.warnings.some(text => text.includes('同时变化的条件')));
  const sparse = tutor.analyze([runs[0], runs[4]]);
  assert.match(sparse.summary, /多个条件/);
  const altered = runs.slice();
  altered[0] = model.simulate({...altered[0].params, duration: 60});
  assert.match(tutor.analyze(altered).summary, /多个条件/);
});

test('measure and disturbance comparisons report simulated numbers without treating them as field evidence',()=>{
  for(const id of ['practice','disturbance']){
    const report=tutor.analyze(completed.get(id));
    assert.match(report.summary,/只有.*发生变化/);
    assert.ok(report.observations.some(text=>/由 .* 变为 .* mm/.test(text)));
    assert.ok(report.warnings.some(text=>text.includes('教学假设')));
    assert.ok(!report.warnings.some(text=>text.includes('同时变化的条件')));
  }
  const slope=tutor.analyze(completed.get('slope'));
  assert.ok(slope.warnings.some(text=>text.includes('实际坡长固定20 m')));
});

test('analysis cites supplied numbers and calculates differences rather than inventing results', () => {
  const supplied = [
    {params: {...model.DEFAULTS, cover: 0}, totals: {runoff: 12.5, sediment: 20}},
    {params: {...model.DEFAULTS, cover: 80}, totals: {runoff: 5, sediment: 0}}
  ];
  const report = allText(tutor.analyze(supplied));
  assert.match(report, /由 12\.5 变为 5 mm/);
  assert.match(report, /减少 60%/);
  assert.match(report, /由 20 变为 0 g\/m²/);
  assert.match(report, /减少 100%/);
});

test('zero-rain baseline gives an explicit zero denominator explanation', () => {
  const analysis = tutor.analyze([model.simulate({...model.DEFAULTS, rain: 0}), model.simulate(model.DEFAULTS)]);
  const text = allText(analysis);
  assert.ok(!/NaN|Infinity/.test(text));
  assert.match(text, /基准值为 0，不计算相对变化率/);
  assert.ok(analysis.warnings.some(text => text.includes('总雨量也变化')));
});

test('duplicates and invalid records are not promoted to independent evidence', () => {
  const run = completed.get('cover')[0];
  const analysis = tutor.analyze([run, run, {params: model.DEFAULTS, totals: {runoff: NaN, sediment: 5}}]);
  assert.match(analysis.summary, /1 组不同条件/);
  assert.ok(analysis.warnings.some(text => text.includes('重复记录')));
  assert.ok(analysis.warnings.some(text => text.includes('已从分析中排除')));
  assert.ok(!/NaN|Infinity/.test(allText(analysis)));
});
