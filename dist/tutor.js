(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SoilTutor = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const BASE = { soil: 'loam', slope: 15, rain: 60, duration: 30, cover: 30, disturbance:'none', practice:'none' };
  const SOIL_NAMES = { sand: '砂土', loam: '壤土', clay: '黏土' };
  const DISTURBANCE_NAMES={none:'无额外扰动',light:'轻度扰动',heavy:'重度扰动'};
  const PRACTICE_NAMES={none:'无治理措施',buffer:'坡脚植被缓冲带',revegetation:'退耕还林还草',contour:'等高耕作',conservation:'保护性耕作',terrace:'梯田',fishpit:'鱼鳞坑'};
  const LABELS = { soil: '土壤预设', slope: '坡度', rain: '雨强', duration: '降雨历时', cover: '初始植被覆盖率', disturbance:'人为扰动',practice:'治理措施' };
  const KEYS = Object.keys(BASE);
  const TASKS = [
    { id: 'cover', title: '植被覆盖对比',
      question: '相同降雨和坡面条件下，植被覆盖率改变后，径流与泥沙输出怎样变化？',
      description: '比较 0%、40%、80% 三种覆盖率，观察曲线和坡底输出。', variable: '植被覆盖率',
      controls: ['壤土预设', '坡度 15°', '雨强 60 mm/h', '降雨历时 30 min', '坡面实际长度 20 m、宽 5 m'],
      levels: [0, 40, 80], runs: [0, 40, 80].map(cover => ({ ...BASE, cover })) },
    { id: 'slope', title: '坡度对比',
      question: '保持土壤、降雨和覆盖条件一致，坡度变化会怎样影响坡底径流与泥沙输出？',
      description: '比较 5°、15°、25° 三种坡度，区分输出速度与累计总量。', variable: '坡度',
      controls: ['壤土预设', '雨强 60 mm/h', '降雨历时 30 min', '初始植被覆盖率 30%', '坡面实际长度 20 m、宽 5 m'],
      levels: [5, 15, 25], runs: [5, 15, 25].map(slope => ({ ...BASE, slope })) },
    { id: 'soil-rain', title: '土壤类型 × 降雨强度',
      question: '不同雨强下，三类土壤预设之间的径流和泥沙输出差异是否发生变化？',
      description: '三类土壤与三个雨强组成 9 组实验；先在相同雨强内比较土壤，再跨雨强观察。', variable: '土壤预设与雨强',
      controls: ['坡度 15°', '降雨历时 30 min', '初始植被覆盖率 30%', '坡面实际长度 20 m、宽 5 m'],
      levels: { soil: ['sand', 'loam', 'clay'], rain: [30, 60, 90] },
      runs: [30, 60, 90].flatMap(rain => ['sand', 'loam', 'clay'].map(soil => ({ ...BASE, soil, rain }))) },
    { id:'practice',title:'治理措施成效对照',
      question:'相同土壤、降雨、坡度和人为扰动下，不同治理措施会怎样改变径流与泥沙输出？',
      description:'无措施加生物、管理、工程各两项，共7组对照；比较径流、泥沙和坡面剥离。',
      variable:'治理措施',controls:['壤土预设','坡度15°','雨强60 mm/h','历时30 min','覆盖率30%','无额外扰动'],
      levels:['none','buffer','revegetation','contour','conservation','terrace','fishpit'],runs:['none','buffer','revegetation','contour','conservation','terrace','fishpit'].map(practice=>({...BASE,practice})) },
    { id:'disturbance',title:'人为扰动影响对照',
      question:'保持其他条件一致，轻度和重度地表扰动会怎样影响径流与泥沙输出？',
      description:'无额外扰动、轻度、重度3组对照；扰动是组合预设，不代表具体工程强度。',
      variable:'人为扰动',controls:['壤土预设','坡度15°','雨强60 mm/h','历时30 min','覆盖率30%','无治理措施'],
      levels:['none','light','heavy'],runs:['none','light','heavy'].map(disturbance=>({...BASE,disturbance})) }
  ];
  function plan(question) {
    const text = typeof question === 'string' ? question.trim() : '';
    const focus = text.replace(/(?:在)?(?:相同|固定|保持)[^，,。；;]*(?:条件下|条件一致|不变)[，,。；;]?\s*/g, '')
      .replace(/^(?:相同|固定|保持)[^，,。；;]*[，,。；;]\s*/, '')
      .replace(/^.*?下[，,]\s*/, '');
    const coverage = /植被|覆盖|草地|cover/i.test(focus);
    const slope = /坡度|陡坡|坡面陡|斜坡|倾斜|slope/i.test(focus);
    const soilRain = /土壤|砂土|沙土|壤土|黏土|粘土|颗粒|雨|soil|rain/i.test(focus);
    const practice=/治理|措施|梯田|等高耕|缓冲带|保土|退耕|还林|还草|保护性耕作|鱼鳞坑|practice/i.test(focus);
    const disturbance=/人为|扰动|开垦|施工|踩踏|放牧|坡耕|修路|砍伐|滥伐|disturbance/i.test(focus);
    if ([coverage, slope, soilRain, practice, disturbance].filter(Boolean).length !== 1) {
      return { matched: false, title: '请选择一个实验方向', runs: [], controls: [],
        message: text ? '规则指导暂不能准确识别这个问题。目前支持覆盖、坡度、土壤×雨强、治理措施和人为扰动五类任务；请先选择一个方向，或直接使用实验任务卡。'
          : '请描述你想比较的条件，例如“比较不同植被覆盖率的影响”。当前使用关键词规则匹配，尚未连接大语言模型。' };
    }
    const task = TASKS.find(item => item.id === (coverage ? 'cover' : slope ? 'slope' : soilRain ? 'soil-rain' : practice ? 'practice' : 'disturbance'));
    return { matched: true, taskId: task.id, title: task.title,
      message: task.description + ' 这是预设规则生成的方案，请先核对研究问题和固定条件。',
      runs: task.runs.map(params => ({ ...params })), controls: task.controls.slice() };
  }
  function format(value) {
    if (!Number.isFinite(value)) return '缺失';
    return value.toLocaleString('zh-CN', { maximumFractionDigits: value !== 0 && Math.abs(value) < 0.1 ? 4 : 2 });
  }
  function setting(key, value) {
    if (key === 'soil') return SOIL_NAMES[value] || String(value);
    if (key === 'disturbance') return DISTURBANCE_NAMES[value] || String(value);
    if (key === 'practice') return PRACTICE_NAMES[value] || String(value);
    return format(value) + ({ slope: '°', rain: ' mm/h', duration: ' min', cover: '%' }[key] || '');
  }
  function change(label, first, last, unit) {
    if (Math.abs(last - first) < 1e-9) return label + '保持一致（' + format(first) + ' ' + unit + '）。';
    const sentence = label + '由 ' + format(first) + ' 变为 ' + format(last) + ' ' + unit;
    if (Math.abs(first) < 1e-12) return sentence + '；基准值为 0，不计算相对变化率。';
    return sentence + '，相对基准' + (last > first ? '增加' : '减少') + ' ' + format(Math.abs(last - first) / first * 100) + '%。';
  }
  function validRun(run) {
    if (!run || !run.params || !run.totals || !SOIL_NAMES[run.params.soil]) return false;
    if (!['slope','rain','duration','cover'].every(key => Number.isFinite(run.params[key]))) return false;
    if(run.params.disturbance&&!DISTURBANCE_NAMES[run.params.disturbance])return false;
    if(run.params.practice&&!PRACTICE_NAMES[run.params.practice])return false;
    return ['runoff', 'sediment'].every(key => Number.isFinite(run.totals[key]) && run.totals[key] >= 0);
  }
  function analyze(input) {
    const all = Array.isArray(input) ? input : [];
    const runs = all.filter(validRun);
    const output = { summary: '', observations: [], questions: [], warnings: [] };
    if (runs.length !== all.length) output.warnings.push('部分记录缺少有效的参数、径流或泥沙结果，已从分析中排除；请重新运行对应实验。');
    if (!runs.length) {
      output.summary = '还没有可分析的实验记录。';
      output.questions.push('先运行一组基准实验，再只改变一个条件进行对照。');
      return output;
    }
    const signature = run => JSON.stringify(KEYS.map(key => run.params[key]??BASE[key]));
    const unique = Array.from(new Map(runs.map(run => [signature(run), run])).values());
    if (unique.length < runs.length) output.warnings.push('存在完全相同条件的重复记录。相同设置的确定性模拟不是独立实测重复，不能据此计算统计显著性。');
    const values = Object.fromEntries(KEYS.map(key => [key, [...new Set(unique.map(run => run.params[key]??BASE[key]))]]));
    const changed = KEYS.filter(key => values[key].length > 1);
    const minimum = key => Math.min(...unique.map(run => run.totals[key]));
    const maximum = key => Math.max(...unique.map(run => run.totals[key]));
    if (unique.length === 1) {
      const run = unique[0];
      output.summary = '已有 1 组不同条件的实验，尚不能作组间比较。';
      output.observations.push('坡底累计径流为 ' + format(run.totals.runoff) + ' mm，累计输出泥沙为 ' + format(run.totals.sediment) + ' g/m²。');
      if(Number.isFinite(run.totals.effectiveCover))output.observations.push('初始覆盖率为 '+format(run.params.cover)+'%，计算结束时有效覆盖率为 '+format(run.totals.effectiveCover)+'%。');
      output.questions.push('如果只改变覆盖率，你预测哪条曲线会变化？运行对照组后再核对。');
    } else {
      output.observations.push('已比较 ' + unique.length + ' 组不同条件：坡底累计径流范围 ' + format(minimum('runoff')) + '—' + format(maximum('runoff')) + ' mm；输出泥沙范围 ' + format(minimum('sediment')) + '—' + format(maximum('sediment')) + ' g/m²。');
      const factorial = changed.length === 2 && changed.includes('soil') && changed.includes('rain') &&
        unique.length === values.soil.length * values.rain.length &&
        values.soil.every(soil => values.rain.every(rain => unique.some(run => run.params.soil === soil && run.params.rain === rain)));
      if (factorial) {
        output.summary = '这是一组完整的土壤预设 × 雨强组合实验，可以在各雨强内部比较土壤，再比较差异是否随雨强变化。';
        values.rain.slice().sort((a, b) => a - b).forEach(rain => {
          const rows = unique.filter(run => run.params.rain === rain).sort((a, b) => ['sand', 'loam', 'clay'].indexOf(a.params.soil) - ['sand', 'loam', 'clay'].indexOf(b.params.soil));
          output.observations.push('雨强 ' + format(rain) + ' mm/h：' + rows.map(run => SOIL_NAMES[run.params.soil] + '径流 ' + format(run.totals.runoff) + ' mm、泥沙 ' + format(run.totals.sediment) + ' g/m²').join('；') + '。');
        });
        output.questions.push('同一雨强下，哪种预设输出泥沙最多？换一个雨强后，差异的大小或顺序是否改变？');
        output.questions.push('哪些差异可能同时涉及入渗、剥离和沉降？请结合模型说明，提出下一步验证办法。');
      } else if (changed.length === 1) {
        const variable = changed[0];
        const order=variable==='soil'?['sand','loam','clay']:variable==='disturbance'?['none','light','heavy']:variable==='practice'?['none','buffer','revegetation','contour','conservation','terrace','fishpit']:null;
        const ordered = unique.slice().sort((a, b) => order
          ? order.indexOf(a.params[variable]??BASE[variable])-order.indexOf(b.params[variable]??BASE[variable])
          : a.params[variable] - b.params[variable]);
        const first = ordered[0], last = ordered[ordered.length - 1];
        output.summary = '记录中只有' + LABELS[variable] + '发生变化，可以在当前模型、固定条件与参数范围内进行对照。';
        output.observations.push('以' + LABELS[variable] + ' ' + setting(variable, first.params[variable]??BASE[variable]) + '为基准，与 ' + setting(variable, last.params[variable]??BASE[variable]) + '比较：' + change('累计径流', first.totals.runoff, last.totals.runoff, 'mm'));
        output.observations.push(change('累计输出泥沙', first.totals.sediment, last.totals.sediment, 'g/m²'));
        if(variable==='cover'&&Number.isFinite(first.totals.effectiveCover)&&Number.isFinite(last.totals.effectiveCover))output.observations.push('两端条件的结束有效覆盖率分别为 '+format(first.totals.effectiveCover)+'% 和 '+format(last.totals.effectiveCover)+'%；它们不是整场固定值。');
        if (ordered.length > 2) output.questions.push('以上变化率比较了两端条件；中间水平是否也呈现相同趋势？请查看完整曲线和表格。');
        output.questions.push(variable === 'slope'
          ? '径流更快到达坡底，是否一定意味着累计径流更多？请同时比较流率曲线和累计量。'
          : variable === 'cover' ? '径流与泥沙输出的变化比例是否相同？这提示了哪些需要进一步检验的过程？'
          : variable === 'practice' ? '哪项措施在本模型中改变了入渗、出流或沉积？请核对系数，不把模拟百分比当作实际成效。'
          : variable === 'disturbance' ? '如果同时采取治理措施，扰动造成的差异会改变吗？'
          : '如果换一组固定条件，这个差异还会出现吗？请设计下一轮对照。');
      } else {
        output.summary = '这些记录同时改变了多个条件，暂不能作为单因素实验直接归因。';
        output.warnings.push('同时变化的条件：' + changed.map(key => LABELS[key]).join('、') + '。当前记录也未构成完整的土壤 × 雨强组合；建议固定其余条件后重做对照。');
        output.questions.push('你最想检验哪一个因素？先保留基准组，再只改变该因素。');
      }
    }
    if (values.soil.length > 1) output.warnings.push('土壤预设同时改变入渗、剥离相关系数、临界剪切与沉降；比较结果不能全部归因于颗粒大小。');
    if (values.slope.length > 1) output.warnings.push('实际坡长固定20 m；坡度变化时水平投影长度与面积同步改变。mm和g/m²可按单位投影面积比较，但总升数和总克数还会受面积变化影响。');
    if (values.practice.length > 1||values.disturbance.length > 1) output.warnings.push('治理与人为扰动的倍率是教学假设；这些模拟差异不是某地实测工程成效。');
    if (values.rain.length > 1 && values.duration.length === 1) {
      output.warnings.push('历时固定为 ' + format(values.duration[0]) + ' min，雨强变化时总雨量也变化（' + values.rain.slice().sort((a, b) => a - b).map(rain => format(rain * values.duration[0] / 60) + ' mm').join('、') + '）；不能把差异解释为“相同总雨量下的雨强效应”。');
    }
    output.warnings.push('以上解释来自预设规则和本次计算数据，未调用大语言模型。数值采用未校准教学模型，不代表真实地区的预测结果。');
    return output;
  }
  return { VERSION: '0.5.0-rules', MODE: 'rules', TASKS, plan, analyze };
}));

