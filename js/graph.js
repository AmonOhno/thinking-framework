// カードのつながり。card.parents は「すぐ上のカード」の id の配列（複数なら合流、空ならつながりなし）。
// テンプレートは最初のつながりを決めるだけで、その後はどのカードをどのカードの下にも付けられる。
(() => {
  const TF = globalThis.TF;
  // 種類の並び。'>' 1枚の親につなぐ / '~' 同じ種類どうしを直列につなぐ / '*' それまでの末端すべてを受ける / '=' 1枚なら合流、複数なら1対1
  const FLOWS = Object.fromEntries(Object.entries({
    hypothesis: 'goal> problem> issue> hypothesis> test> conclusion* next*',
    'sora-ame-kasa': 'fact> meaning* next*',
    'five-whys': 'event> why~ root* measure*',
    'logic-tree': 'question> branch> focus*',
    decision: 'criteria> option> decision*',
    pyramid: 'audience> conclusion> reason> objection*',
    premortem: 'goal> risk> prevent= next*',
    ywt: 'did> learned* next*',
  }).map(([id, s]) => [id, s.split(' ').map(x => ({ type: x.slice(0, -1), mode: x.at(-1) }))]));
  const up = c => c.parents || [];
  const byId = (t, id) => t.cards.find(c => c.id === id);
  const ofType = (t, type) => t.cards.filter(c => c.type === type);
  const childrenOf = (t, id) => t.cards.filter(c => up(c).includes(id));
  function descendants(t, id) {
    const seen = new Set(), walk = x => childrenOf(t, x).forEach(c => { if (!seen.has(c.id)) { seen.add(c.id); walk(c.id); } });
    walk(id);
    return seen;
  }

  // カードの顔ぶれが最も近いテンプレート
  function guess(cards) {
    const have = new Set(cards.map(c => c.type));
    return TF.templates.map(t => { const types = [...new Set(t.cards)], hit = types.filter(x => have.has(x)).length; return { id: t.id, hit, rate: hit / types.length }; })
      .filter(r => r.rate >= 0.6).sort((a, b) => b.hit - a.hit || b.rate - a.rate)[0]?.id || '';
  }
  const flowOf = t => FLOWS[t.base || guess(t.cards) || 'hypothesis'];

  // 流れの i 番目より前にある、末端のカード
  function leaves(t, flow, i, self) {
    const early = new Set(flow.slice(0, i).map(l => l.type)), below = descendants(t, self.id);
    return t.cards.filter(c => c !== self && early.has(c.type) && !below.has(c.id) && !childrenOf(t, c.id).some(k => early.has(k.type)));
  }
  // まだつながりを決めていない（parents が null の）カードをつなぐ
  function link(t) {
    const flow = flowOf(t);
    flow.forEach(({ type, mode }, i) => {
      const same = ofType(t, type);
      for (const c of same) {
        if (c.parents) continue;
        if (mode === '*' || (mode === '=' && same.length === 1)) { c.parents = leaves(t, flow, i, c).map(x => x.id); continue; }
        const above = flow.slice(0, i).map(l => ofType(t, l.type)).filter(l => l.length).at(-1) || [];
        const before = same[same.indexOf(c) - 1];
        const p = mode === '~' && before ? before : above.find(x => !childrenOf(t, x.id).some(k => k.type === type)) || above.at(-1);
        c.parents = p ? [p.id] : [];
      }
    });
    for (const c of t.cards) c.parents ||= [];
    return t;
  }
  // 末端すべてを受けているカード（手でつなぎ替えていない結論など）は、枝が増減したら受け直す
  function autos(t) {
    const flow = flowOf(t);
    return t.cards.filter(c => {
      const i = flow.findIndex(l => l.type === c.type);
      if (i < 0 || !up(c).length || !'*='.includes(flow[i].mode)) return false;
      const l = leaves(t, flow, i, c);
      return l.length === up(c).length && l.every(x => up(c).includes(x.id));
    }).map(c => c.id);
  }
  function refresh(t, ids) {
    const flow = flowOf(t);
    flow.forEach(({ type }, i) => { for (const c of ofType(t, type)) if (ids.includes(c.id)) c.parents = leaves(t, flow, i, c).map(x => x.id); });
  }

  const snapshot = t => ({ view: t.view, base: t.base, parents: new Map(t.cards.map(c => [c.id, [...up(c)]])) });
  function restore(t, s) {
    t.view = s.view; t.base = s.base;
    for (const c of t.cards) if (s.parents.has(c.id)) c.parents = s.parents.get(c.id).filter(id => byId(t, id));
  }

  function addCards(t, cards, parentId) {
    if (parentId) adopt(t);
    insert(t, cards, parentId);
    if (parentId && t.view === 'hypothesis' && !keepsForm(t)) t.view = 'free';
  }
  function insert(t, cards, parentId) {
    const keep = autos(t);
    if (parentId) for (const c of cards) c.parents = [parentId];
    t.cards.push(...cards);
    link(t);
    refresh(t, keep);
    // 1枚だけなら、一覧でも親のまとまりのすぐ後ろに入れる
    const [c] = cards;
    if (cards.length !== 1 || c.parents.length !== 1) return;
    t.cards.pop();
    const p = c.parents[0], family = new Set([p, ...descendants(t, p)]);
    const last = t.cards.reduce((n, x, i) => (x.id === p || (family.has(x.id) && up(x).length === 1) ? i : n), -1);
    t.cards.splice(last + 1, 0, c);
  }
  function removeCard(t, id) {
    const keep = autos(t).filter(x => x !== id);
    t.cards = t.cards.filter(c => c.id !== id);
    for (const c of t.cards) c.parents = up(c).filter(p => p !== id);
    refresh(t, keep);
  }
  // 仮説思考の図で見せるつながり。流れに沿うつながりは生かし、沿わないものは流れどおりに補う
  function shown(t) {
    if (t.view !== 'hypothesis') return t;
    const flow = FLOWS.hypothesis, rank = c => flow.findIndex(l => l.type === c?.type);
    const cards = t.cards.map(c => {
      const ok = up(c).filter(p => { const r = rank(byId(t, p)); return r >= 0 && r < rank(c); });
      return { ...c, parents: ok.length ? ok : null };
    });
    return clean(link({ ...t, base: 'hypothesis', cards }));
  }
  // 見えているつながりを、実際のつながりとして採用する
  function adopt(t) { if (t.view === 'hypothesis') { const s = shown(t); t.cards.forEach((c, i) => { c.parents = s.cards[i].parents; }); t.base = 'hypothesis'; } }
  // 流れに沿っている間は仮説思考の図のまま、外れたらフリーにする
  const keepsForm = t => t.view === 'hypothesis' && shown(t).cards.every((c, i) => c.parents.join() === t.cards[i].parents.join());

  const canLink = (t, id, parentId) => id !== parentId && !!byId(t, parentId) && !descendants(t, id).has(parentId);
  // つなぎ替え。専用の図で表せない形になったら、自由な図に切り替わる
  function setParents(t, id, parents) {
    adopt(t);
    const ok = [...new Set(parents)].filter(p => canLink(t, id, p)), keep = autos(t).filter(x => x !== id);
    byId(t, id).parents = ok;
    refresh(t, keep);
    if (!keepsForm(t)) t.view = 'free';
  }

  // 存在しない相手、重複、循環を取り除く
  function clean(t) {
    const want = t.cards.map(c => [c, [...new Set(up(c))]]);
    for (const c of t.cards) c.parents = [];
    for (const [c, ps] of want) for (const p of ps) if (canLink(t, c.id, p)) c.parents.push(p);
    return t;
  }

  // 木の配置。合流するカードは、それまでの枝の下に、親の中央へ置く
  //   w: カードの幅 / h: id → 高さ / gx, gy: 間隔
  function layout(cards, { w = 1, h = () => 1, gx = 0, gy = 0 } = {}) {
    const kids = id => cards.filter(c => up(c).length === 1 && up(c)[0] === id);
    const linked = cards.filter(c => up(c).length || cards.some(x => up(x).includes(c.id)));
    const memo = new Map(), at = new Map(), order = [];
    const span = id => { if (!memo.has(id)) { const k = kids(id); memo.set(id, Math.max(w, k.reduce((n, c) => n + span(c.id), 0) + gx * (k.length - 1))); } return memo.get(id); };
    const put = (id, left, level) => {
      const k = kids(id);
      let x = left + (span(id) - k.reduce((n, c) => n + span(c.id), 0) - gx * (k.length - 1)) / 2;
      at.set(id, { x: left + (span(id) - w) / 2, level }); order.push(id);
      for (const c of k) { put(c.id, x, level + 1); x += span(c.id) + gx; }
    };
    let left = 0;
    for (const c of linked) if (!up(c).length) { put(c.id, left, 0); left += span(c.id) + gx * 2; }
    let wait = linked.filter(c => up(c).length > 1);
    while (wait.length) {
      const ready = wait.filter(c => up(c).every(p => at.has(p)));
      if (!ready.length) break;
      const level = Math.max(...[...at.values()].map(a => a.level)) + 1;
      const row = ready.map(c => ({ id: c.id, want: up(c).reduce((n, p) => n + at.get(p).x, 0) / up(c).length + w / 2 })).sort((a, b) => a.want - b.want);
      let x = 0;
      for (const r of row) { r.left = x; x += span(r.id) + gx; }
      const shift = row.reduce((n, r) => n + r.want - r.left - span(r.id) / 2, 0) / row.length;
      for (const r of row) put(r.id, r.left + shift, level);
      wait = wait.filter(c => !ready.includes(c));
    }
    const all = [...at.entries()], min = Math.min(0, ...all.map(([, a]) => a.x)), rows = [];
    for (const [id, a] of all) { a.x -= min; rows[a.level] = Math.max(rows[a.level] || 0, h(id)); }
    const tops = rows.map((_, i) => rows.slice(0, i).reduce((n, r) => n + r + gy, 0));
    for (const [, a] of all) a.y = tops[a.level];
    return { at, order, rest: cards.filter(c => !linked.includes(c)).map(c => c.id), width: Math.max(0, ...all.map(([, a]) => a.x + w)), height: rows.reduce((n, r) => n + r, 0) + gy * Math.max(0, rows.length - 1) };
  }

  // 一覧を図の順に並べ替える。level: 上の階層から左右の順 / branch: 枝を1本ずつたどる順
  function sortCards(t, how) {
    const { at, order, rest } = layout(shown(t).cards);
    if (how === 'level') order.sort((a, b) => at.get(a).level - at.get(b).level || at.get(a).x - at.get(b).x);
    const rank = [...order, ...rest];
    t.cards.sort((a, b) => rank.indexOf(a.id) - rank.indexOf(b.id));
  }

  // 図の枝をたどる順に、階層の深さと上のカードをつけて並べる。元のチケットは変えない
  function outline(t) {
    const { cards } = shown(t), { at, order, rest } = layout(cards), get = id => cards.find(c => c.id === id);
    const above = c => { const p = get(up(c)[0]); return p ? [...above(p), p] : []; };
    return [...order, ...rest].map(id => ({ card: get(id), depth: at.get(id)?.level || 0, above: above(get(id)) }));
  }

  Object.assign(TF, { FLOWS, guess, link, clean, childrenOf, descendants, canLink, shown, setParents, addCards, removeCard, snapshot, restore, layout, sortCards, outline });
})();
