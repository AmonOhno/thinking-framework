const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/frameworks.js');
require('../js/legacy.js');
require('../js/graph.js');
require('../js/core.js');
require('../js/diagram.js');
require('../js/export.js');
require('../js/sync.js');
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
  assert.equal(TF.refUrl(' https://example.com/1 '), 'https://example.com/1');
  assert.equal(TF.refUrl('javascript:alert(1)'), '');
  assert.equal(TF.refUrl('ABC-1'), '');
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

const make = (id, base = 'hypothesis') => { const t = TF.newTicket('x'); t.base = base; t.view = TF.viewFor(base); TF.addCards(t, TF.missingCards(t, template(id || base))); return t; };
const shape = t => t.cards.map(c => `${c.type}<${c.parents.map(p => t.cards.findIndex(x => x.id === p)).join(',')}`);

test('全体図: どの型でも全カードが1回だけ現れ、線の両端が存在する', () => {
  assert.deepEqual([...TF.views].sort(), [...TF.FORMS, 'free'].sort());
  for (const view of TF.views) for (const n of [0, 1, 3]) {
    const t = TF.newTicket('x');
    t.base = view === 'free' ? 'hypothesis' : view;
    TF.addCards(t, Object.keys(TF.types).flatMap(type => Array.from({ length: n }, () => ({ ...TF.newCard(type), text: '<i>あ</i>：い、う' }))));
    t.view = view;
    const { html, edges } = TF.diagram(t);
    assert.deepEqual([...html.matchAll(/data-node="(\w+)"/g)].map(m => m[1]).sort(), t.cards.map(c => c.id).sort(), view);
    assert.ok(!html.includes('<i>'));
    for (const [a, b] of edges) assert.ok(html.includes(`data-key="${a}"`) && html.includes(`data-key="${b}"`), view);
  }
});

test('つながり: テンプレートの初期状態', () => {
  assert.deepEqual(shape(make('', 'hypothesis')), ['goal<', 'problem<0', 'issue<1', 'hypothesis<2', 'test<3', 'conclusion<4']);
  assert.deepEqual(shape(make('', 'five-whys')), ['event<', 'why<0', 'why<1', 'why<2', 'root<3', 'measure<4']);
  assert.deepEqual(shape(make('', 'pyramid')), ['audience<', 'conclusion<0', 'reason<1', 'reason<1', 'reason<1', 'objection<2,3,4']);
});

test('つながり: 枝を足すと親の直後に入り、結論は新しい末端も受ける', () => {
  const t = make(), issue = t.cards[2], hyp = TF.newCard('hypothesis');
  TF.addCards(t, [hyp], issue.id);
  assert.deepEqual(shape(t), ['goal<', 'problem<0', 'issue<1', 'hypothesis<2', 'test<3', 'hypothesis<2', 'conclusion<4,5']);
  TF.addCards(t, [TF.newCard('test')], hyp.id);
  assert.deepEqual(shape(t).at(-1), 'conclusion<4,6');
});

test('つなぎ替え: 任意のカードの下に付き、循環は作れず、元に戻せる', () => {
  const t = make('', 'pyramid'), [who, , r1, r2] = t.cards, before = TF.snapshot(t), start = shape(t);
  TF.setParents(t, r2.id, [r1.id]);
  assert.equal(t.view, 'free');
  assert.deepEqual(r2.parents, [r1.id]);
  assert.equal(TF.canLink(t, who.id, r2.id), false);
  TF.setParents(t, who.id, [r2.id]);
  assert.deepEqual(who.parents, []);
  TF.restore(t, before);
  assert.equal(t.view, 'pyramid');
  assert.deepEqual(shape(t), start);
});

test('つなぎ替え: 手で決めた結論のつながりは、枝を足しても変えない', () => {
  const t = make(), [goal, , issue, , , end] = t.cards;
  TF.setParents(t, end.id, [goal.id]);
  TF.addCards(t, [TF.newCard('hypothesis')], issue.id);
  assert.deepEqual(end.parents, [goal.id]);
});

test('仮説思考の図: 流れに沿うつなぎ替えなら図を保ち、外れるとフリーになる', () => {
  const t = make(), issue2 = TF.newCard('issue');
  assert.equal(t.view, 'hypothesis');
  TF.addCards(t, [issue2], t.cards[1].id);
  const hyp = t.cards.find(c => c.type === 'hypothesis');
  TF.setParents(t, hyp.id, [issue2.id]);
  assert.deepEqual([t.view, hyp.parents], ['hypothesis', [issue2.id]]);
  TF.setParents(t, issue2.id, [t.cards.at(-1).id]);
  assert.equal(t.view, 'free');
});

test('仮説思考の図: 他の型から切り替えても、元のつながりは変わらない', () => {
  const t = make('', 'pyramid'), before = shape(t);
  t.view = 'hypothesis';
  TF.addCards(t, TF.missingCards(t, template('hypothesis')));
  assert.deepEqual(TF.diagram(t).edges.length, 5);
  assert.deepEqual(shape(t).slice(0, before.length), before);
});

test('削除: 下のカードは残り、別の親へ勝手に移らない。戻せば元どおり', () => {
  const t = make('', 'five-whys'), start = shape(t), before = TF.snapshot(t), gone = t.cards[2];
  TF.removeCard(t, gone.id);
  assert.deepEqual(shape(t), ['event<', 'why<0', 'why<', 'root<1,2', 'measure<3']);
  t.cards.splice(2, 0, gone);
  TF.restore(t, before);
  assert.deepEqual(shape(t), start);
});

test('配置: 同じ段のカードが重ならず、合流は全体の下に来る', () => {
  const t = make();
  for (let i = 0; i < 3; i++) TF.addCards(t, [TF.newCard('hypothesis')], t.cards[2].id);
  TF.addCards(t, [TF.newCard('conclusion')]);
  TF.addCards(t, [TF.newCard('memo')]);
  const { at, rest, width } = TF.layout(t.cards, { w: 100, h: () => 40, gx: 16, gy: 30 });
  const all = [...at.values()];
  for (const a of all) { assert.ok(a.x >= 0 && a.x + 100 <= width); for (const b of all) assert.ok(a === b || a.level !== b.level || Math.abs(a.x - b.x) >= 116); }
  const deepest = Math.max(...all.map(a => a.level));
  assert.ok(t.cards.filter(c => c.type === 'conclusion').every(c => at.get(c.id).level === deepest));
  assert.deepEqual(rest, [t.cards.find(c => c.type === 'memo').id]);
});

test('並べ替え: 階層順と枝順。図の左右は変わらない', () => {
  const t = make(), h2 = TF.newCard('hypothesis');
  TF.addCards(t, [h2], t.cards[2].id);
  TF.addCards(t, [TF.newCard('test')], h2.id);
  const types = () => t.cards.map(c => c.type), branch = types();
  t.cards.reverse(); t.cards.sort((a, b) => (a === h2) - (b === h2));
  TF.sortCards(t, 'level');
  assert.deepEqual(types(), ['goal', 'problem', 'issue', 'hypothesis', 'hypothesis', 'test', 'test', 'conclusion']);
  const x = c => TF.layout(t.cards).at.get(c.id).x, side = x(t.cards[3]) < x(t.cards[4]);
  TF.sortCards(t, 'branch');
  assert.deepEqual(types(), branch);
  assert.ok(side);
});

test('以前のチケット: 図と親の指定を引き継ぐ。並び順の図は一列につなぐ', () => {
  const old = (view, cards) => TF.normalize({ id: 'a', view, cards });
  const h = old('hypothesis', [{ id: 'i1', type: 'issue' }, { id: 'i2', type: 'issue' }, { id: 'h1', type: 'hypothesis', parent: 'i2' }, { id: 'h2', type: 'hypothesis', parent: 'i2' }, { id: 'c', type: 'conclusion' }]);
  assert.equal(h.view, 'hypothesis');
  assert.deepEqual(h.cards.map(c => c.parents), [[], [], ['i2'], ['i2'], ['i1', 'h1', 'h2']]);
  assert.deepEqual(old('flow', [{ id: 'a', type: 'memo' }, { id: 'b', type: 'fact' }]).cards[1].parents, ['a']);
  assert.equal(old('ywt', [{ type: 'did' }]).view, 'ywt');
  assert.equal(old('', TF.templates[5].cards.map(type => ({ type }))).view, 'pyramid');
});

test('normalize: 存在しない親と循環を取り除き、二度通しても変わらない', () => {
  const t = TF.normalize({ id: 'a', view: 'constructor', folder: '<b>', cards: [{ id: 'x', parents: ['y', 'x', 'none'] }, { id: 'y', parents: ['x', 'x'] }] });
  assert.deepEqual([t.view, t.folder], ['free', '']);
  assert.equal(t.cards[0].parents.length + t.cards[1].parents.length, 1);
  assert.deepEqual(TF.normalize(JSON.parse(JSON.stringify(t))), t);
});

test('リンク: URLだけを切り出し、文章は変えない', () => {
  const text = '資料は https://example.com/a_(b)?x=1。\n(https://example.com/c) と「http://a.jp」、javascript:alert(1)';
  const parts = TF.linkify(text);
  assert.equal(parts.map(p => p.text).join(''), text);
  assert.deepEqual(parts.filter(p => p.url).map(p => p.url), ['https://example.com/a_(b)?x=1', 'https://example.com/c', 'http://a.jp']);
});

test('一覧の並べ替え', () => {
  const t = (title, c, u) => ({ title, createdAt: `2026-01-0${c}T00:00:00Z`, updatedAt: `2026-01-0${u}T00:00:00Z` });
  const list = [t('案件10', 1, 3), t('案件2', 2, 1), t('あ', 3, 2)], names = (k, asc) => TF.sortTickets(list, k, asc).map(x => x.title);
  assert.deepEqual(names('updated', false), ['案件10', 'あ', '案件2']);
  assert.deepEqual(names('created', true), ['案件10', '案件2', 'あ']);
  assert.deepEqual(names('name', true).slice(-2), ['案件2', '案件10']);
});

test('フォルダ: バックアップで移り、壊れたデータは無視する', () => {
  const a = TF.createStore(memory()), b = TF.createStore(memory());
  a.putFolders([{ id: 'f1', name: ' 営業 ' }, { id: '<x>', name: 'x' }, null]);
  assert.deepEqual(a.folders(), [{ id: 'f1', name: '営業' }]);
  a.put({ ...TF.newTicket('x'), folder: 'f1' });
  b.putFolders([{ id: 'f1', name: '改名済み' }]);
  b.importJson(a.exportJson());
  assert.deepEqual(b.folders(), [{ id: 'f1', name: '改名済み' }]);
  assert.equal(b.all()[0].folder, 'f1');
});

test('全体図: ロジックツリーの内訳と、選んだ候補に色がつく', () => {
  const t = TF.normalize({ id: 'a', view: 'logic-tree', cards: [{ type: 'branch', text: '客数：新規客、再来店' }, { type: 'focus', text: '再来店を増やす' }] });
  assert.match(TF.diagram(t).html, /<li>新規客<\/li><li class="on">再来店<\/li>/);
  const d = TF.normalize({ id: 'b', view: 'decision', cards: [{ type: 'option', text: 'ツールA：速い' }, { type: 'option', text: 'ツールB' }, { type: 'decision', text: 'ツールBにする' }] });
  assert.equal((TF.diagram(d).html.match(/node on/g) || []).length, 1);
});

const scene = more => ({ view: 'free', w: 300, h: 200, groups: [], leaves: [], notes: [], pyramid: null, texts: [], ...more,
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

// フォルダの代わり。createWritable は閉じたときに初めて中身が入れ替わる
const fakeDir = () => {
  const files = new Map(), d = { name: '仕事', permission: 'granted', files, fail: null, queryPermission: async () => d.permission, requestPermission: async () => (d.permission = 'granted'),
    async getFileHandle(name, { create } = {}) {
      if (d.fail) throw Object.assign(new Error('x'), { name: d.fail });
      if (!files.has(name)) { if (!create) throw Object.assign(new Error('x'), { name: 'NotFoundError' }); files.set(name, { text: '', at: Date.now() }); }
      return { getFile: async () => ({ text: async () => files.get(name).text, lastModified: files.get(name).at }), createWritable: async () => { let v = ''; return { write: async x => { v += x; }, close: async () => { files.set(name, { text: v, at: Date.now() }); }, abort: async () => {} }; } };
    } };
  return d;
};
const linked = (dir, saved = null) => { const store = TF.createStore(memory()); return { store, sync: TF.createSync({ store, pick: async () => dir, memory: { get: async () => saved, set: async h => { saved = h; }, clear: async () => { saved = null; } } }) }; };
const tick = () => new Promise(r => setTimeout(r, 5));

test('自動保存: ブラウザのデータが消えても、同じフォルダから全件戻る', async () => {
  const dir = fakeDir(), a = linked(dir);
  a.store.putFolders([{ id: 'f1', name: '営業' }]);
  a.store.put({ ...make(), title: '既存', folder: 'f1' });
  await a.sync.connect();
  assert.equal(a.sync.state, 'on');
  const b = linked(dir);
  assert.equal((await b.sync.connect()).added, 1);
  assert.equal(b.store.exportJson(), a.store.exportJson());
});

test('自動保存: 消したチケットは戻らず、別の画面からも消える。削除の取り消しは残る', async () => {
  const dir = fakeDir(), a = linked(dir), t = TF.newTicket('x'), u = TF.newTicket('y');
  a.store.put(t); a.store.put(u);
  await a.sync.connect();
  const b = linked(dir); await b.sync.connect();
  await tick();
  a.store.remove(t.id); a.store.remove(u.id);
  await a.sync.sync();
  await tick();
  a.store.put(u);
  await a.sync.sync();
  await b.sync.sync();
  assert.deepEqual(b.store.all().map(x => x.title), ['y']);
  assert.deepEqual(a.store.all().map(x => x.title), ['y']);
});

test('自動保存: 両方で書いた内容は、新しい方を残して合わせる', async () => {
  const dir = fakeDir(), a = linked(dir), t = TF.newTicket('x');
  a.store.put(t); await a.sync.connect();
  const b = linked(dir); await b.sync.connect();
  b.store.put({ ...t, title: '新しい', updatedAt: '2999-01-01T00:00:00.000Z' });
  b.store.put(TF.newTicket('追加')); await b.sync.sync();
  a.store.put({ ...t, title: '古い' }); await a.sync.sync();
  assert.deepEqual(a.store.all().map(x => x.title).sort(), ['新しい', '追加'].sort());
});

test('自動保存: 壊れたファイルや新しい版のファイルは、上書きしない', async () => {
  for (const text of ['{"app":"thinking', '{"app":"別のアプリ"}', '{"app":"thinking-framework","version":99,"tickets":[]}']) {
    const dir = fakeDir(), a = linked(dir);
    dir.files.set(a.sync.FILE, { text, at: Date.now() });
    a.store.put(TF.newTicket('x'));
    await a.sync.connect();
    assert.equal(a.sync.state, 'error');
    assert.equal(dir.files.get(a.sync.FILE).text, text);
    assert.equal(a.store.all().length, 1);
  }
});

test('自動保存: 許可待ちの間は書かず、再開すると追いつく。日が変われば前日までを控える', async () => {
  const dir = fakeDir(), a = linked(dir, dir), old = '{"app":"thinking-framework","version":3,"tickets":[]}';
  dir.files.set(a.sync.FILE, { text: old, at: Date.now() - 2 * 864e5 });
  dir.permission = 'prompt';
  await a.sync.start();
  a.store.put(TF.newTicket('x'));
  assert.equal(a.sync.state, 'paused');
  assert.equal(dir.files.get(a.sync.FILE).text, old);
  await a.sync.resume();
  assert.equal(JSON.parse(dir.files.get(a.sync.FILE).text).tickets.length, 1);
  assert.equal(dir.files.get(a.sync.SPARE).text, old);
  dir.fail = 'NotFoundError';
  await a.sync.sync();
  dir.fail = 'NotAllowedError';
  await a.sync.sync();
  assert.equal(a.sync.state, 'error');
});

test('控えの読み込み: 消したチケットも戻せる', async () => {
  const s = TF.createStore(memory()), t = TF.newTicket('x');
  s.put(t); const json = s.exportJson();
  s.remove(t.id);
  s.importJson(json);
  assert.equal(s.all().length, 1);
});

test('結ぶカードの一覧: 図の枝の順に、深さと上のカードがつく', () => {
  const card = (id, ...parents) => ({ id, type: 'memo', text: id, parents }), t = TF.normalize({ id: 'a', view: 'free', cards: [card('b2', 'b'), card('solo'), card('a1', 'a'), card('root'), card('a', 'root'), card('b', 'root')] });
  const before = JSON.stringify(t);
  assert.deepEqual(TF.outline(t).map(r => [r.card.id, r.depth, r.above.map(x => x.id).join('/')]), [['root', 0, ''], ['a', 1, 'root'], ['a1', 2, 'root/a'], ['b', 1, 'root'], ['b2', 2, 'root/b'], ['solo', 0, '']]);
  assert.equal(JSON.stringify(t), before);
});

test('別チケットへのつながり: 保存しても残り、文章にも載る。壊れた指定と自分自身は外す', () => {
  const n = to => TF.normalize({ id: 'a', cards: [{ id: 'x', text: '注文管理', parents: [], to }] }).cards[0].to;
  assert.deepEqual(n({ ticket: 'b', card: 'c' }), [{ ticket: 'b', card: 'c' }]); // 版5までの形
  assert.deepEqual(n({ ticket: 'b', card: '"><b>' }), [{ ticket: 'b', card: '' }]);
  for (const bad of ['b', { ticket: 'a' }, { ticket: '<b>' }, undefined, null, [null, 'b']]) assert.deepEqual(n(bad), []);
  assert.deepEqual(n([{ ticket: 'b', card: 'c' }, { ticket: 'b', card: 'd' }, { ticket: 'a' }, { ticket: 'b', card: 'c' }]), [{ ticket: 'b', card: 'c' }, { ticket: 'b', card: 'd' }]);
  const s = TF.createStore(memory()), t = TF.normalize({ id: 'a', cards: [{ id: 'x', parents: [], to: { ticket: 'b' } }] });
  s.put(t);
  const copy = TF.createStore(memory()); copy.importJson(s.exportJson());
  assert.deepEqual(copy.get('a'), t);
  const keep = TF.targetOf;
  TF.targetOf = () => ({ name: '<子>' });
  assert.match(TF.toMarkdown(t), /→ <子>/);
  assert.match(TF.diagram(t).html, /class="to">→ &lt;子&gt;/);
  // 2枚以上は図ではまとめ、文章と書き出しにはすべて載せる
  t.cards[0].to.push({ ticket: 'c', card: '' });
  TF.targetOf = to => ({ name: `相手${to.ticket}` });
  assert.match(TF.toMarkdown(t), /→ 相手b\n→ 相手c/);
  assert.match(TF.diagram(t).html, /→ 2枚のカード/);
  assert.match(TF.diagram(t, { full: true }).html, /→ 相手b<.*→ 相手c</);
  TF.targetOf = keep;
});
