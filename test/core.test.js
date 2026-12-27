const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/frameworks.js');
require('../js/core.js');
const TF = globalThis.TF;

const memory = () => {
  const m = new Map();
  return { get length() { return m.size; }, key: i => [...m.keys()][i], getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
};
const doneOn = (fw, y, mo, d) => ({ ...TF.newEntry(fw), doneAt: new Date(y, mo - 1, d, 12).toISOString() });

test('定義: 参照先の項目が存在し、案内がそろっている', () => {
  assert.equal(new Set(TF.frameworks.map(f => f.id)).size, TF.frameworks.length);
  for (const fw of TF.frameworks) {
    const seen = {};
    for (const s of fw.steps) {
      assert.ok(s.title && s.ask && s.ex && s.tips.length, `${fw.id}/${s.title}`);
      for (const f of s.fields) {
        if (f.type === 'matrix') assert.ok(seen[f.rows] && seen[f.cols]);
        else if (f.fixed) assert.ok(seen[f.k].includes(f.head));
        else { assert.ok(!seen[f.k], `${fw.id}: ${f.k} が重複`); seen[f.k] = (f.fields || []).map(c => c.k); }
      }
    }
  }
});

test('仮説と検証は同じ項目を共有し、Markdownに出る', () => {
  const e = TF.newEntry('hypothesis');
  assert.ok(TF.isBlank(e));
  Object.assign(e.data.hypotheses[0], { claim: '項目が多い', verdict: '支持' });
  const md = TF.toMarkdown(e);
  assert.match(md, /## 仮説の検証\n\n### 仮説1：項目が多い\n\n\*\*判定\*\*\n支持/);
  assert.match(md, /## 結論\n\n\(未記入\)/);
  assert.ok(!TF.isBlank(e));
});

test('採点表: 重みづけの合計。無名の行と列は除く', () => {
  const e = TF.normalize({ id: 'x', fw: 'decision-matrix', data: {
    options: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'z', name: '' }],
    criteria: [{ id: 'p', name: '早さ', weight: '3' }, { id: 'q', name: '安さ', weight: '' }],
    scores: { a: { p: 4, q: 2 }, b: { p: 9, q: 1 }, gone: { p: 5 } },
  } });
  const m = TF.matrix(e, { k: 'scores', rows: 'options', cols: 'criteria' });
  assert.deepEqual(m.rows.map(r => [r.name, r.total, r.complete]), [['A', 14, true], ['B', 1, false]]);
  assert.equal(m.max, 20);
});

test('normalize: 不正な入力を受け付けない', () => {
  assert.equal(TF.normalize(null), null);
  assert.equal(TF.normalize({ id: 'a', fw: 'nope' }), null);
  assert.equal(TF.normalize({ id: '"><img>', fw: 'ywt' }), null);
  const e = TF.normalize({ id: 'a', fw: 'hypothesis', title: 5, data: { goal: {}, hypotheses: [null, { id: '<b>', verdict: 'x' }] } });
  assert.equal(e.title, '');
  assert.equal(e.data.goal, '');
  assert.equal(e.data.hypotheses.length, 1);
  assert.equal(e.data.hypotheses[0].verdict, '');
  assert.match(e.data.hypotheses[0].id, /^[a-z0-9]+$/);
});

test('保存とバックアップ: 新しい方を残し、壊れた記録を飛ばす', () => {
  const s1 = memory(), a = TF.createStore(s1), b = TF.createStore(memory());
  const e = TF.newEntry('ywt', new Date(2026, 0, 1));
  e.title = '旧'; a.put(e);
  s1.setItem(TF.PREFIX + 'broken', '{');
  assert.equal(a.all().length, 1);
  assert.deepEqual(b.importJson(a.exportJson()), { added: 1, updated: 0, kept: 0, invalid: 0 });
  b.put({ ...e, title: '新', updatedAt: new Date(2026, 0, 2).toISOString() });
  assert.equal(b.importJson(a.exportJson()).kept, 1);
  assert.equal(b.get(e.id).title, '新');
  assert.equal(a.importJson(b.exportJson()).updated, 1);
  assert.throws(() => a.importJson('{"entries":[]}'));
});

test('集計: 月曜始まりの週、継続、今週未完了でも途切れない', () => {
  const now = new Date(2026, 11, 23, 9); // 水曜
  const es = [doneOn('ywt', 2026, 12, 20), doneOn('ywt', 2026, 12, 7), doneOn('ywt', 2026, 11, 23)];
  const s = TF.stats(es, now);
  assert.deepEqual(s.weeks.slice(-3).map(w => w.count), [1, 1, 0]);
  assert.equal(s.streak, 2);
  assert.equal(TF.stats([...es, doneOn('ywt', 2026, 12, 21)], now).streak, 3);
  assert.equal(TF.stats([], now).streak, 0);
});
