const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/frameworks.js');
require('../js/legacy.js');
require('../js/core.js');
const TF = globalThis.TF;

const memory = () => {
  const m = new Map();
  return { get length() { return m.size; }, key: i => [...m.keys()][i], getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
};
const template = id => TF.templates.find(t => t.id === id);

test('定義: テンプレートのカードはすべて存在する', () => {
  const ids = TF.groups.flatMap(g => g.types.map(t => t.id));
  assert.equal(new Set(ids).size, ids.length);
  for (const t of TF.templates) for (const c of t.cards) assert.ok(TF.types[c], `${t.id}/${c}`);
});

test('テンプレート: 足りないカードだけを足す', () => {
  const t = TF.newTicket('x');
  t.cards = TF.missingCards(t, template('five-whys'));
  assert.deepEqual(t.cards.map(c => c.type), ['event', 'why', 'why', 'why', 'root', 'measure']);
  assert.equal(TF.missingCards(t, template('five-whys')).length, 0);
  t.cards.splice(2, 2);
  assert.deepEqual(TF.missingCards(t, template('five-whys')).map(c => c.type), ['why', 'why']);
});

test('Markdown: 記入済みのカードだけを順番どおりに出す', () => {
  const t = TF.normalize({ id: 'a', title: '離脱', ref: 'ABC-1', cards: [{ type: 'issue', text: '理由は？' }, { type: 'why', text: ' ' }, { type: 'memo', name: '補足', text: 'x' }] });
  assert.equal(TF.toMarkdown(t), '# 離脱\n\nABC-1\n\n## 論点\n\n理由は？\n\n## 補足\n\nx\n');
});

test('normalize: 不正な入力を受け付けない', () => {
  assert.equal(TF.normalize(null), null);
  assert.equal(TF.normalize({ id: '"><img>', cards: [] }), null);
  assert.equal(TF.normalize({ id: 'a' }), null);
  const t = TF.normalize({ id: 'a', title: 5, cards: [null, { id: '<b>', type: 'constructor', text: {} }, { id: 'c' }, { id: 'c' }] });
  assert.equal(t.title, '');
  assert.equal(t.cards.length, 3);
  assert.deepEqual([t.cards[0].type, t.cards[0].text], ['memo', '']);
  assert.equal(new Set(t.cards.map(c => c.id)).size, 3);
});

test('リンクは http(s) だけ', () => {
  assert.equal(TF.link(' https://example.com/1 '), 'https://example.com/1');
  assert.equal(TF.link('javascript:alert(1)'), '');
  assert.equal(TF.link('ABC-1'), '');
});

test('旧データ: 内容を失わずカードに移し、削除後に復活しない', () => {
  const s = memory(), store = TF.createStore(s);
  s.setItem(TF.OLD + 'h1', JSON.stringify({ id: 'h1', fw: 'hypothesis', title: '旧', lesson: '学び', data: { goal: '目標', problem: '', hypotheses: [{ id: 'x', claim: '主張', reason: '理由', method: '方法', result: '', verdict: '支持' }] } }));
  s.setItem(TF.OLD + 'm1', JSON.stringify({ id: 'm1', fw: 'decision-matrix', data: { options: [{ id: 'a', name: 'A' }], criteria: [{ id: 'p', name: '早さ', weight: '3' }], scores: { a: { p: 4 } } } }));
  s.setItem(TF.OLD + 'bad', '{');
  assert.equal(store.migrate(), 2);
  assert.deepEqual(store.get('h1').cards.map(c => [c.type, c.text]), [['goal', '目標'], ['hypothesis', '主張\n理由'], ['test', '方法\n判定：支持'], ['learned', '学び']]);
  assert.deepEqual(store.get('m1').cards.map(c => c.text), ['早さ\n重み：3', 'A\n早さ：4点']);
  assert.equal(s.getItem(TF.OLD + 'bad'), '{');
  store.remove('h1');
  assert.equal(store.migrate(), 0);
  assert.equal(store.get('h1'), null);
});

test('バックアップ: 新しい方を残す。旧形式も読める', () => {
  const a = TF.createStore(memory()), b = TF.createStore(memory());
  const t = { ...TF.newTicket('旧'), updatedAt: '2026-01-01T00:00:00.000Z' };
  a.put(t);
  assert.equal(b.importJson(a.exportJson()).added, 1);
  b.put({ ...t, title: '新', updatedAt: '2026-01-02T00:00:00.000Z' });
  assert.equal(b.importJson(a.exportJson()).kept, 1);
  assert.equal(a.importJson(b.exportJson()).updated, 1);
  assert.equal(a.get(t.id).title, '新');
  assert.equal(a.importJson(JSON.stringify({ app: 'thinking-framework', version: 1, entries: [{ id: 'y1', fw: 'ywt', data: { did: 'した' } }, null] })).added, 1);
  assert.throws(() => a.importJson('{"tickets":[]}'));
});
