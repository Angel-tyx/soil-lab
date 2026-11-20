/* Teaching model, not a calibrated erosion predictor. See docs/模型与参数说明.md. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SoilModel = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var VERSION = '0.5.0-teaching';
  var SOILS = Object.freeze({
    sand: Object.freeze({ label: '砂土', initialInfiltration: 80, finalInfiltration: 35, decay: 3,
      splash: 0.24, flow: 0.22, criticalShear: 0.35, settling: 0.55,
      description: '教学预设：入渗较快，颗粒较易沉降。' }),
    loam: Object.freeze({ label: '壤土', initialInfiltration: 45, finalInfiltration: 12, decay: 3,
      splash: 0.55, flow: 0.38, criticalShear: 0.45, settling: 0.16,
      description: '教学预设：中等入渗，较易剥离。' }),
    clay: Object.freeze({ label: '黏土', initialInfiltration: 22, finalInfiltration: 4, decay: 3,
      splash: 0.12, flow: 0.10, criticalShear: 1.20, settling: 0.07,
      description: '教学预设：入渗较慢，黏聚性使剥离较困难。' })
  });
  // Multipliers are transparent teaching assumptions, not measured effectiveness rates.
  var DISTURBANCES = Object.freeze({
    none: Object.freeze({label:'无额外扰动', infiltration:1, splash:1, flow:1}),
    light: Object.freeze({label:'轻度扰动', infiltration:.85, splash:1.15, flow:1.2}),
    heavy: Object.freeze({label:'重度扰动', infiltration:.65, splash:1.35, flow:1.55})
  });
  var PRACTICES = Object.freeze({
    none: Object.freeze({label:'无治理措施', infiltration:1, routing:1, splash:1, flow:1, settling:1}),
    buffer: Object.freeze({label:'坡脚植被缓冲带', infiltration:1.05, routing:.88, splash:1, flow:.9, settling:1.9}),
    revegetation: Object.freeze({label:'退耕还林还草', infiltration:1.16, routing:.76, splash:.72, flow:.74, settling:1.3}),
    contour: Object.freeze({label:'等高耕作', infiltration:1.08, routing:.78, splash:.96, flow:.68, settling:1.12}),
    conservation: Object.freeze({label:'保护性耕作', infiltration:1.1, routing:.84, splash:.8, flow:.82, settling:1.1}),
    terrace: Object.freeze({label:'梯田', infiltration:1.15, routing:.58, splash:.95, flow:.48, settling:1.3}),
    fishpit: Object.freeze({label:'鱼鳞坑', infiltration:1.14, routing:.68, splash:.98, flow:.62, settling:1.38})
  });
  var PRACTICE_INFO = Object.freeze({
    none:Object.freeze({group:'无',detail:'不叠加治理措施倍率，作为同条件基准。'}),
    buffer:Object.freeze({group:'生物措施',detail:'用坡脚植物带拦截部分泥沙，并缓和出流；不模拟植物生长。'}),
    revegetation:Object.freeze({group:'生物措施',detail:'用根系、枯落物等附加作用的教学倍率表示；完整恢复还会改变覆盖率，需另调覆盖滑块。'}),
    contour:Object.freeze({group:'管理措施',detail:'沿等高线布置耕作方向，简化为减缓出流和水流剥离。'}),
    conservation:Object.freeze({group:'管理措施',detail:'以少耕、留茬等管理的附加作用作教学示意；覆盖率仍由滑块单独控制。'}),
    terrace:Object.freeze({group:'工程措施',detail:'用阶地拦截、减缓坡面水流并促进入渗与沉降；不计算结构稳定性。'}),
    fishpit:Object.freeze({group:'工程措施',detail:'用坡面小坑蓄水、减流与促沉降的简化作用表示；不模拟溢流与坑容耗尽。'})
  });
  var DEFAULTS = Object.freeze({ soil: 'loam', slope: 15, rain: 60, duration: 30, cover: 30,
    disturbance: 'none', practice: 'none' });
  var LIMITS = Object.freeze({ slope: [0, 60], rain: [0, 120], duration: [5, 90], cover: [0, 100] });
  var UNITS = Object.freeze({ time: 'min', rainfall: 'mm', infiltration: 'mm', runoff: 'mm',
    discharge: 'mm/h', sediment: 'g/m²', detachment: 'g/m²', deposition: 'g/m²',
    surfaceWater: 'mm', suspended: 'g/m²', rainIntensity: 'mm/h', infiltrationRate: 'mm/h',
    effectiveCover: '%', coverLoss: '%' });
  function finiteNumber(value, key, low, high) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high)
      throw new RangeError(key + ' 必须为 ' + low + ' 至 ' + high + ' 之间的有限数值');
    return value;
  }
  function normalize(input) {
    if (input == null) input = {};
    if (typeof input !== 'object' || Array.isArray(input)) throw new TypeError('实验条件必须为对象');
    var p = {};
    Object.keys(DEFAULTS).forEach(function (key) {
      p[key] = Object.prototype.hasOwnProperty.call(input, key) ? input[key] : DEFAULTS[key];
    });
    if (typeof p.soil !== 'string' || !Object.prototype.hasOwnProperty.call(SOILS, p.soil)) throw new RangeError('未知土壤预设');
    if (typeof p.disturbance !== 'string' || !Object.prototype.hasOwnProperty.call(DISTURBANCES, p.disturbance)) throw new RangeError('未知人为扰动预设');
    if (typeof p.practice !== 'string' || !Object.prototype.hasOwnProperty.call(PRACTICES, p.practice)) throw new RangeError('未知治理措施预设');
    Object.keys(LIMITS).forEach(function (key) { finiteNumber(p[key], key, LIMITS[key][0], LIMITS[key][1]); });
    return p;
  }
  // Integral of Horton capacity over an increment of equivalent wetting time.
  function capacityVolume(soil, factor, equivalentMinutes, deltaMinutes) {
    var startHours = equivalentMinutes / 60, durationHours = deltaMinutes / 60;
    return factor * (soil.finalInfiltration * durationHours +
      (soil.initialInfiltration - soil.finalInfiltration) / soil.decay *
      Math.exp(-soil.decay * startHours) * (-Math.expm1(-soil.decay * durationHours)));
  }
  function simulate(input, options) {
    var p = normalize(input);
    options = options || {};
    var dtSeconds = options.dtSeconds == null ? 2 : finiteNumber(options.dtSeconds, 'dtSeconds', 0.25, 10);
    var recessionMinutes = options.recessionMinutes == null ? 15 : finiteNumber(options.recessionMinutes, 'recessionMinutes', 0, 60);
    var sampleSeconds = options.sampleSeconds == null ? 10 : finiteNumber(options.sampleSeconds, 'sampleSeconds', 0.25, 60);
    var soil = SOILS[p.soil];
    var disturbance = DISTURBANCES[p.disturbance], practice = PRACTICES[p.practice];
    var slopeRadians = p.slope * Math.PI / 180;
    // The physical slope path is fixed; its horizontal projection and plan area shrink as slope increases.
    var slopeLengthM = 20, horizontalLengthM = slopeLengthM * Math.cos(slopeRadians), widthM = 5;
    var areaM2 = horizontalLengthM * widthM, lengthFactor = 1;
    // Effective cover can decline during one event. This bounded stress response is a teaching assumption,
    // not a vegetation-growth, uprooting or field-calibrated damage model.
    var initialCover = p.cover, effectiveCover = initialCover, vegetationStress = 0;
    var maxRelativeCoverLoss = 0.35, rainStressRate = 0.015, flowStressRate = 0.01;
    var rainSeconds = p.duration * 60, endSeconds = rainSeconds + recessionMinutes * 60;
    var timeSeconds = 0, nextSample = sampleSeconds, equivalentMinutes = 0;
    var rainfall = 0, infiltration = 0, runoff = 0, water = 0;
    var detachment = 0, deposition = 0, sediment = 0, suspended = 0;
    var discharge = 0, infiltrationRate = 0, firstRunoff = null, peakDischarge = 0;
    var maxWaterError = 0, maxSedimentError = 0, series = [];
    function snapshot() {
      return { time: timeSeconds / 60, rainfall: rainfall, infiltration: infiltration,
        runoff: runoff, discharge: discharge, sediment: sediment, detachment: detachment,
        deposition: deposition, surfaceWater: water, suspended: suspended,
        rainIntensity: timeSeconds < rainSeconds ? p.rain : 0, infiltrationRate: infiltrationRate,
        effectiveCover: effectiveCover, coverLoss: initialCover - effectiveCover };
    }
    series.push(snapshot());
    while (timeSeconds < endSeconds - 1e-8) {
      var stepSeconds = Math.min(dtSeconds, endSeconds - timeSeconds, nextSample - timeSeconds);
      if (timeSeconds < rainSeconds) stepSeconds = Math.min(stepSeconds, rainSeconds - timeSeconds);
      var dt = stepSeconds / 60;
      var rainRate = timeSeconds < rainSeconds ? p.rain / 60 : 0;
      var rainDepth = rainRate * dt;
      var cover = effectiveCover / 100;
      var infiltrationFactor = (1 + 0.3 * cover) * disturbance.infiltration * practice.infiltration;
      // Conceptual linear surface-water reservoir; not a Manning solver.
      var routingK = p.slope === 0 ? 0 : Math.sqrt(Math.tan(slopeRadians) / Math.tan(Math.PI / 12)) / (4 + 8 * cover) * practice.routing;
      var settleK = soil.settling * (1 + 2 * cover) * practice.settling;
      rainfall += rainDepth;
      water += rainDepth;
      var capacity = capacityVolume(soil, infiltrationFactor, equivalentMinutes, dt);
      var enteringSoil = Math.min(water, capacity);
      // Advance the integrated curve only by actual infiltrated volume.
      if (enteringSoil >= capacity && capacity > 0) equivalentMinutes += dt;
      else if (enteringSoil > 0) {
        var low = 0, high = dt;
        for (var n = 0; n < 30; n++) {
          var middle = (low + high) / 2;
          if (capacityVolume(soil, infiltrationFactor, equivalentMinutes, middle) < enteringSoil) low = middle;
          else high = middle;
        }
        equivalentMinutes += (low + high) / 2;
      }
      water -= enteringSoil;
      infiltration += enteringSoil;
      infiltrationRate = enteringSoil / dt * 60;
      var beforeRouting = water;
      var leavingWater = beforeRouting * (-Math.expm1(-routingK * dt));
      water -= leavingWater;
      runoff += leavingWater;
      discharge = leavingWater / dt * 60;
      if (firstRunoff === null && runoff > 0.001) firstRunoff = (timeSeconds + stepSeconds) / 60;
      peakDischarge = Math.max(peakDischarge, discharge);
      var shear = 9810 * beforeRouting / 1000 * Math.sin(slopeRadians);
      var splashRate = soil.splash * disturbance.splash * practice.splash * Math.pow(rainRate, 1.4) * Math.pow(1 - cover, 1.4) * Math.exp(-beforeRouting / 5);
      var flowRate = leavingWater > 0 ? soil.flow * disturbance.flow * practice.flow * lengthFactor * Math.max(0, shear - soil.criticalShear) * Math.pow(1 - cover, 1.2) : 0;
      var detached = Math.min(Math.max(0, 6000 - detachment), (splashRate + flowRate) * dt);
      detachment += detached;
      suspended += detached;
      if (beforeRouting <= 1e-12) {
        deposition += suspended;
        suspended = 0;
      } else {
        // Simultaneous first-order export and settling, conserving sediment mass.
        var lossK = routingK + settleK;
        var loss = suspended * (-Math.expm1(-lossK * dt));
        var exported = loss * routingK / lossK;
        var settled = loss - exported;
        suspended -= loss;
        sediment += exported;
        deposition += settled;
      }
      var rainStress = Math.pow(Math.min(1, p.rain / 120), 1.2) * (rainRate > 0 ? 1 : 0);
      var flowStress = Math.min(1, discharge / 120);
      vegetationStress += (rainStressRate * rainStress + flowStressRate * flowStress) * dt;
      effectiveCover = initialCover * (1 - maxRelativeCoverLoss * (1 - Math.exp(-vegetationStress)));
      timeSeconds += stepSeconds;
      maxWaterError = Math.max(maxWaterError, Math.abs(rainfall - infiltration - runoff - water));
      maxSedimentError = Math.max(maxSedimentError, Math.abs(detachment - deposition - sediment - suspended));
      var atSample = Math.abs(timeSeconds - nextSample) < 1e-7;
      var atRainEnd = Math.abs(timeSeconds - rainSeconds) < 1e-7;
      var atEnd = Math.abs(timeSeconds - endSeconds) < 1e-7;
      if (atSample || atRainEnd || atEnd) series.push(snapshot());
      if (atSample) nextSample += sampleSeconds;
    }
    var totals = snapshot();
    totals.peakDischarge = peakDischarge;
    totals.runoffStart = firstRunoff;
    totals.runoffCoefficient = rainfall > 0 ? runoff / rainfall : 0;
    totals.runoffLitres = runoff * areaM2;
    totals.sedimentGrams = sediment * areaM2;
    return { params: p, series: series, totals: totals,
      balance: { water: rainfall - infiltration - runoff - water,
        sediment: detachment - deposition - sediment - suspended,
        maxWaterError: maxWaterError, maxSedimentError: maxSedimentError },
      metadata: { version: VERSION, kind: 'uncalibrated-teaching-model', calibrated: false,
        parameterBasis: '全部数值均为教学演示假设，未依据特定地点观测数据校准。',
        areaM2: areaM2, horizontalLengthM: horizontalLengthM, widthM: widthM,
        slopeLengthM: slopeLengthM, slopeLengthFactor: lengthFactor,
        initialCoverPercent: initialCover, finalEffectiveCoverPercent: effectiveCover,
        vegetationDynamics: {maxRelativeLoss:maxRelativeCoverLoss,rainStressRate:rainStressRate,flowStressRate:flowStressRate},
        disturbanceEffects: {infiltration:disturbance.infiltration,splash:disturbance.splash,flow:disturbance.flow},
        practiceEffects: {infiltration:practice.infiltration,routing:practice.routing,splash:practice.splash,flow:practice.flow,settling:practice.settling},
        dtSeconds: dtSeconds, sampleSeconds: sampleSeconds,
        rainfallDurationMinutes: p.duration, recessionMinutes: recessionMinutes,
        simulationDurationMinutes: endSeconds / 60,
        remainingSurfaceWaterMm: water, remainingSuspendedGm2: suspended,
        recessionTruncated: water > 1e-6 || suspended > 1e-6,
        equivalentWettingMinutes: equivalentMinutes, units: UNITS,
        limitations: [
          '单一均匀坡面集总模型，不求解空间流场、细沟发育、饱和产流或沟蚀。',
          '坡面实际长度固定为20 m、宽5 m；水平投影长度与面积随坡度变化，单位面积指标按对应水平投影面积归一化。',
          '本版本不再用坡度改变实际坡长；仍不求解坡面空间汇流。60°仅用于边界探索，不适合直接设计梯田等工程。',
          '人为扰动和治理措施由教学假设倍率模拟；不同地点、施工质量与维护状况下效果可能不同，不能用于工程效果承诺。',
          '初始覆盖率在单场降雨中可受雨强和坡面出流压力而有上限地衰减；不模拟植物生长、恢复、倒伏类型或根系破坏，衰减系数也未做现场校准。',
          '泥沙采用充分混合池和一阶沉降，未分粒级或施加输沙能力方程，也不模拟沉积物再次剥离。',
          '累计剥离量 = 坡内累计沉积量 + 坡底累计输出量 + 结束时水中存量。',
          '停止时仍有水和泥沙存量时，输出不代表完全退水后的总量。',
          '仅用于比较本模型内的教学情景，不提供工程预测精度。'
        ]
      }
    };
  }
  return Object.freeze({ VERSION: VERSION, SOILS: SOILS, DISTURBANCES: DISTURBANCES,
    PRACTICES: PRACTICES, PRACTICE_INFO:PRACTICE_INFO, DEFAULTS: DEFAULTS, LIMITS: LIMITS,
    UNITS: UNITS, normalize: normalize, simulate: simulate });
});

