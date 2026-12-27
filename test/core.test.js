const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/frameworks.js');
require('../js/legacy.js');
require('../js/core.js');
require('../js/diagram.js');
require('../js/export.js');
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

test('全体図: どの型でも全カードが1回だけ現れ、線の両端が存在する', () => {
  assert.deepEqual(TF.views, [...TF.templates.map(t => t.id), 'flow']);
  for (const view of TF.views) for (const n of [0, 1, 3]) {
    const t = TF.newTicket('x');
    t.view = view;
    t.cards = Object.keys(TF.types).flatMap(type => Array.from({ length: n }, () => ({ ...TF.newCard(type), text: '<i>あ</i>：い、う' })));
    const { html, edges } = TF.diagram(t);
    assert.deepEqual([...html.matchAll(/data-node="(\w+)"/g)].map(m => m[1]).sort(), t.cards.map(c => c.id).sort(), view);
    assert.ok(!html.includes('<i>'));
    for (const [a, b] of edges) assert.ok(html.includes(`data-key="${a}"`) && html.includes(`data-key="${b}"`), view);
  }
});

test('つながり: 未設定なら順に割り当て、上の階層がなければ飛ばしてつなぐ', () => {
  const t = TF.normalize({ id: 'a', view: 'hypothesis', cards: ['problem', 'hypothesis', 'hypothesis', 'test', 'test', 'test', 'conclusion'].map((type, i) => ({ id: `c${i}`, type })) });
  assert.deepEqual(t.cards.map(c => TF.parentOf(t, c)?.id), [undefined, 'c0', 'c0', 'c1', 'c2', 'c2', undefined]);
  assert.deepEqual(TF.diagram(t).edges.map(e => e.slice(0, 2).join('>')).sort(), ['c0>c1', 'c0>c2', 'c1>c3', 'c2>c4', 'c2>c5', 'c3>g-end', 'c4>g-end', 'c5>g-end']);
});

test('つながり: 論点ごとに仮説を足せ、一覧でもまとまりの直後に入る', () => {
  const t = TF.normalize({ id: 'a', view: 'hypothesis', cards: ['issue', 'hypothesis', 'test', 'issue', 'conclusion'].map((type, i) => ({ id: `c${i}`, type, text: 'x' })) });
  const add = (type, id, parent = '') => TF.insertCard(t, { ...TF.newCard(type), id, parent, text: 'x' });
  add('hypothesis', 'h2'); // 仮説のない論点2へ
  add('hypothesis', 'h3', 'c0');
  add('test', 't2', 'c1');
  assert.deepEqual(t.cards.map(c => c.id), ['c0', 'c1', 'c2', 't2', 'h3', 'c3', 'h2', 'c4']);
  assert.equal(TF.parentOf(t, t.cards[6]).id, 'c3');
  assert.match(TF.toMarkdown(t), /## 仮説 3（論点 2について）/);
});

test('つながり: 親を消しても別の親へ勝手に移さず、戻せば元どおり', () => {
  const t = TF.normalize({ id: 'a', view: 'hypothesis', cards: [{ id: 'h1', type: 'hypothesis' }, { id: 'h2', type: 'hypothesis' }, { id: 't1', type: 'test', parent: 'h2' }] });
  const [gone] = t.cards.splice(1, 1);
  const again = TF.normalize(JSON.parse(JSON.stringify(t)));
  assert.equal(TF.parentOf(again, again.cards[1]), null);
  assert.match(TF.diagram(again).html, /つながる先が未指定/);
  again.cards.splice(1, 0, gone);
  assert.equal(TF.parentOf(again, again.cards[2]).id, 'h2');
});

test('全体図: 指定がなければ近い型を選ぶ。不正な指定は無視する', () => {
  for (const tpl of TF.templates) { const t = TF.newTicket('x'); t.cards = tpl.cards.map(TF.newCard); assert.equal(TF.viewOf(t), tpl.id); }
  const t = TF.newTicket('x'); t.cards = [TF.newCard('memo')];
  assert.equal(TF.viewOf(t), 'flow');
  assert.equal(TF.normalize({ id: 'a', cards: [], view: 'constructor' }).view, '');
  assert.equal(TF.normalize({ id: 'a', cards: [], view: 'ywt' }).view, 'ywt');
});

test('全体図: ロジックツリーの内訳と、選んだ候補に色がつく', () => {
  const t = TF.normalize({ id: 'a', view: 'logic-tree', cards: [{ type: 'branch', text: '客数：新規客、再来店' }, { type: 'focus', text: '再来店を増やす' }] });
  assert.match(TF.diagram(t).html, /<li>新規客<\/li><li class="on">再来店<\/li>/);
  const d = TF.normalize({ id: 'b', view: 'decision', cards: [{ type: 'option', text: 'ツールA：速い' }, { type: 'option', text: 'ツールB' }, { type: 'decision', text: 'ツールBにする' }] });
  assert.equal((TF.diagram(d).html.match(/node on/g) || []).length, 1);
});

const scene = more => ({ view: 'hypothesis', w: 300, h: 200, groups: [], leaves: [], notes: [], pyramid: null, texts: [], ...more,
  nodes: [['a', '論点', '<b>"1"</b> & [x]\n2行目'], ['b', '仮説', '面倒']].map(([key, label, text], i) => ({ key, label, text, kind: 'plain', empty: false, x: 0, y: i * 90, w: 100, h: 50 })),
  edges: [{ from: 'a', to: 'b', mode: 'v', look: '', up: false, d: 'M0 0' }] });

test('Mermaid: 記号を文字コードにし、線をつなぐ', () => {
  const md = TF.toMermaid(TF.newTicket('x'), scene());
  assert.match(md, /^flowchart TD\n/);
  assert.ok(md.includes('n1["<b>論点</b><br/>#60;b#62;#34;1#34;#60;/b#62; #38; #91;x#93;<br/>2行目"]'));
  assert.ok(md.includes('n1 --> n2'));
});

test('draw.io: 二重に無害化し、埋め込みSVGも同じ中身を持つ', () => {
  const t = TF.newTicket('A & <B>'), xml = TF.toDrawio(t, scene());
  assert.ok(xml.includes('name="A &amp; &lt;B&gt;"'));
  assert.ok(xml.includes('&amp;lt;b&amp;gt;'));
  assert.ok(xml.includes('source="a" target="b"'));
  assert.ok(TF.toDrawioSvg(t, scene()).includes('content="&lt;mxfile'));
});

test('ファイル名: 使えない文字を除く', () => {
  assert.equal(TF.fileName(TF.newTicket('A/B: "検証"?')), 'A B 検証');
  assert.equal(TF.fileName(TF.newTicket('..')), '無題のチケット');
});
