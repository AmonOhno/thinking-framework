// 旧版（フレームワークごとの記録）をチケットとカードに変換する。
(() => {
  // 旧フレームワーク → [カードの種類, 保存キー, 繰り返し項目の列]
  const map = {
    hypothesis: [['goal', 'goal'], ['fact', 'fact'], ['problem', 'problem'], ['issue', 'issue'], ['hypothesis', 'hypotheses', ['claim', 'reason']], ['test', 'hypotheses', ['method', 'result', 'verdict']], ['conclusion', 'answer'], ['next', 'next']],
    'sora-ame-kasa': [['fact', 'fact'], ['meaning', 'meaning'], ['next', 'action']],
    'five-whys': [['event', 'event'], ['why', 'whys', ['why']], ['root', 'root'], ['measure', 'measure'], ['measure', 'check']],
    'logic-tree': [['question', 'question'], ['branch', 'branches', ['name', 'leaves', 'impact', 'ease', 'basis']], ['focus', 'focus'], ['memo', 'skip']],
    'decision-matrix': [['question', 'decision'], ['criteria', 'criteria', ['name', 'weight']], ['option', 'options', ['name', 'scores']], ['decision', 'choice'], ['prevent', 'risk']],
    pyramid: [['audience', 'audience'], ['conclusion', 'message'], ['reason', 'reasons', ['point', 'evidence']], ['objection', 'objection'], ['next', 'request']],
    premortem: [['goal', 'plan'], ['risk', 'risks', ['cause', 'chance', 'damage']], ['prevent', 'risks', ['prevent', 'sign']], ['next', 'change'], ['memo', 'stop']],
    ywt: [['did', 'did'], ['learned', 'learned'], ['next', 'next']],
  };
  const label = { verdict: '判定', impact: '効果', ease: '動かしやすさ', weight: '重み', chance: '起きやすさ', damage: '影響', sign: '早めの兆し' };
  const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);

  globalThis.TF.fromLegacy = e => {
    if (!e || !Object.hasOwn(map, e.fw)) return null;
    const d = e.data || {};
    const scores = opt => list(d.criteria).filter(c => d.scores?.[opt.id]?.[c.id]).map(c => `${c.name}：${d.scores[opt.id][c.id]}点`).join('\n');
    const cards = [];
    const add = (type, text) => { if (typeof text === 'string' && text.trim()) cards.push({ type, text }); };
    for (const [type, key, cols] of map[e.fw]) {
      if (!cols) add(type, d[key]);
      else for (const it of list(d[key])) add(type, cols.map(c => (c === 'scores' ? scores(it) : it[c] && (label[c] ? `${label[c]}：${it[c]}` : it[c]))).filter(Boolean).join('\n'));
    }
    add('learned', e.lesson);
    return { id: e.id, title: e.title, createdAt: e.createdAt, updatedAt: e.updatedAt, doneAt: e.doneAt, cards };
  };
})();
