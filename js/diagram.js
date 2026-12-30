// 全体図。型ごとに { html, edges } を返す（DOMには触らない）。
//   edges: [始点, 終点, 引き方, 見た目]。始点と終点は data-key（カードのid、または囲みの名前）
//   引き方: v 縦 / h 横 / step 階段 / arc 弧
// どのカードも必ず1回だけ図に現れる。型の図に置き場所がないカードは「そのほか」に並べる。
(() => {
  const TF = globalThis.TF;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const ANSWERS = ['conclusion', 'decision', 'root', 'focus'];

  // 「客数：新規客、再来店」や改行区切りを、見出しと内訳に分ける
  const split = text => {
    const [first = '', ...rest] = text.trim().split('\n');
    const m = /^([^：:]+)[：:](.*)$/.exec(first);
    return { head: (m ? m[1] : first).trim(), leaves: [m ? m[2] : '', ...rest].flatMap(s => s.split(/[、,]/)).map(s => s.trim()).filter(Boolean) };
  };

  // 全部つなぐ。両側が複数なら順番どうしで対にする
  const link = (a, b, mode, look) => (a.length > 1 && b.length > 1
    ? Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[Math.min(i, a.length - 1)].id, b[Math.min(i, b.length - 1)].id, mode, look])
    : a.flatMap(x => b.map(y => [x.id, y.id, mode, look])));
  // 空の段は飛ばして、上から順につなぐ
  const chain = layers => { const l = layers.filter(x => x.length); return l.slice(1).flatMap((x, i) => link(l[i], x, 'v')); };

  const icon = {
    fact: '<circle cx="20" cy="17" r="8"/><path d="M22 31h20a8 8 0 0 0 0-16 11 11 0 0 0-20 3 7 7 0 0 0 0 13z"/>',
    meaning: '<path d="M19 22h24a8 8 0 0 0 0-16A12 12 0 0 0 21 9a7 7 0 0 0-2 13z"/><path d="M22 27l-3 7M32 27l-3 7M42 27l-3 7" class="stroke"/>',
    next: '<path d="M12 21a20 17 0 0 1 40 0z"/><path d="M32 21v11a4 4 0 0 1-8 0" class="stroke"/>',
  };

  const views = {
    // 自由な形。位置は arrange が決める
    free({ ticket, all, node }) {
      const { rest } = TF.layout(all), linked = all.filter(c => !rest.includes(c.id));
      const next = { problem: 'issue', issue: 'hypothesis', hypothesis: 'test' };
      const untested = c => c.type === 'hypothesis' && !TF.childrenOf(ticket, c.id).some(k => k.type === 'test');
      const cell = c => {
        const kind = next[c.type], word = kind ? TF.types[kind].name.replace('仮説の', '') : '';
        return `<div class="cell has-plus" data-cell="${c.id}">${node(c, { note: untested(c) ? '検証なし' : '' })}<button class="plus" data-child="${c.id}" data-kind="${kind || ''}" aria-label="${esc(TF.labelOf(ticket, c))}の下に${word || 'カード'}を追加" title="下に${word || 'カード'}を追加">＋${word}</button></div>`;
      };
      return {
        html: (linked.length ? `<div class="free">${linked.map(cell).join('')}</div>` : '') + (rest.length ? `<div class="rest">${linked.length ? `<p>${ticket.view === 'hypothesis' ? 'その他のカード' : 'つながっていないカード'}</p>` : ''}${rest.map(id => cell(all.find(c => c.id === id))).join('')}</div>` : ''),
        edges: linked.flatMap(c => c.parents.map(p => [p, c.id, 'v', c.type === 'conclusion' && untested(all.find(x => x.id === p)) ? 'dash' : ''])),
      };
    },
    'sora-ame-kasa'({ of, node }) {
      const stages = [['fact', '空'], ['meaning', '雨'], ['next', '傘']];
      return {
        html: `<div class="cols scene" style="--n:3">${stages.map(([t, label]) => `<div class="stage" data-key="g-${t}"><svg viewBox="0 0 64 38" aria-hidden="true">${icon[t]}</svg><b>${label}</b>${of(t).map(node).join('')}</div>`).join('')}</div>`,
        edges: [['g-fact', 'g-meaning', 'h'], ['g-meaning', 'g-next', 'h']],
      };
    },
    'five-whys'({ of, node }) {
      const steps = ['event', 'why', 'root', 'measure'].flatMap(of);
      return {
        html: `<div class="stairs">${steps.map((c, i) => `<div style="--i:${Math.min(i, 7)}">${node(c)}</div>`).join('')}</div>`,
        edges: steps.slice(1).map((c, i) => [steps[i].id, c.id, 'step']),
      };
    },
    'logic-tree'({ of, layer, node }) {
      const q = of('question'), br = of('branch'), focus = of('focus');
      const aim = focus.map(c => c.text).join('\n');
      const hit = s => s && aim.includes(s);
      return {
        html: `<div class="tree"><div class="stage">${q.map(node).join('')}</div><div class="stage">${br.map(b => {
          const { head, leaves } = split(b.text);
          return `<div class="branch">${node(b, { text: head, on: hit(head) })}<ul data-key="l-${b.id}"${leaves.length ? '' : ' class="none"'}>${leaves.map(l => `<li${hit(l) ? ' class="on"' : ''}>${esc(l)}</li>`).join('')}</ul></div>`;
        }).join('')}</div></div>${layer(focus)}`,
        edges: [...q.flatMap(x => br.map(b => [x.id, b.id, 'h'])), ...br.filter(b => split(b.text).leaves.length).map(b => [b.id, `l-${b.id}`, 'h', 'plain'])],
      };
    },
    decision({ of, layer, node, cols }) {
      const cr = of('criteria'), op = of('option'), end = of('decision');
      const said = end.map(c => c.text).join('\n');
      const named = op.filter(o => { const { head } = split(o.text); return head && said.includes(head); });
      return {
        html: `<div class="wide">${layer(cr)}</div>${op.length ? cols(op.length, op.map(o => node(o, { on: named.length === 1 && named[0] === o })).join('')) : ''}${layer(end)}`,
        edges: [...link(cr, op, 'v'), ...(op.length ? link(named.length === 1 ? named : op, end, 'v') : link(cr, end, 'v'))],
      };
    },
    pyramid({ of, layer }) {
      const [who, end, why, no] = ['audience', 'conclusion', 'reason', 'objection'].map(of);
      return {
        html: `${layer(who)}<div class="pyramid">${layer(end)}${layer(why)}</div>${layer(no)}`,
        edges: [...link(who, end, 'v', 'dash'), ...link(why, end, 'v'), ...link(no, why.length ? why : end, 'v', 'dash')],
      };
    },
    premortem({ of, layer }) {
      const [goal, risk, stop, next] = ['goal', 'risk', 'prevent', 'next'].map(of);
      return {
        html: `${layer(goal)}${layer(risk, 'risk')}<div class="wide">${layer(stop)}</div>${layer(next)}`,
        edges: [...link(risk, goal, 'v', 'bad'), ...link(stop, risk, 'v'), ...link(next, stop, 'v')],
      };
    },
    ywt({ of, node }) {
      const stage = t => `<div class="stage ${t}" data-key="g-${t}">${of(t).map(node).join('')}</div>`;
      return {
        html: `<div class="cycle">${stage('did')}${stage('next')}${stage('learned')}</div>`,
        edges: [['g-did', 'g-learned', 'arc'], ['g-learned', 'g-next', 'h'], ['g-next', 'g-did', 'arc', 'dash']],
      };
    },
  };

  views.hypothesis = views.free;

  // full: 結んだ相手をまとめずに、すべて書く（書き出し用）
  function diagram(ticket, { full = false } = {}) {
    ticket = TF.shown(ticket);
    const used = new Set();
    const of = type => ticket.cards.filter(c => c.type === type);
    const node = (c, { text = c.text, on = false, note = '' } = {}) => {
      used.add(c.id);
      const cls = ['node', ANSWERS.includes(c.type) && 'answer', c.type === 'risk' && 'risk', !TF.filled(c.text) && 'empty', on && 'on'].filter(Boolean).join(' ');
      const to = c.to.map(TF.targetOf).filter(Boolean), from = TF.sourcesOf(c.id);
      const mark = (list, sign, cls) => (list.length > 1 && !full ? [`${list.length}枚のカード`] : list.map(x => x.name)).map(s => `<em class="${cls}">${sign} ${esc(s)}</em>`).join('');
      return `<button class="${cls}" data-key="${c.id}" data-node="${c.id}"><small>${esc(TF.labelOf(ticket, c))}${note && `・${note}`}</small><span>${TF.filled(text) ? esc(text.trim()) : '未記入'}</span>${mark(to, '→', 'to')}${mark(from, '←', 'to from')}</button>`;
    };
    const cols = (n, html) => `<div class="cols" style="--n:${n}">${html}</div>`;
    const layer = cards => (cards.length ? cols(cards.length, cards.map(c => node(c)).join('')) : '');
    const { html, edges } = views[ticket.view]({ ticket, all: ticket.cards, of, layer, cols, node: (c, o) => node(c, typeof o === 'object' ? o : undefined) });
    const rest = ticket.cards.filter(c => !used.has(c.id));
    return { html: html + (rest.length ? `<div class="rest"><p>そのほか</p>${rest.map(c => node(c)).join('')}</div>` : ''), edges };
  }

  // a と b は { l, r, t, b, x, y }（x, y は中心）
  function edgePath(a, b, mode, look) {
    if (mode === 'v') {
      const down = b.y > a.y, y1 = down ? a.b : a.t, y2 = down ? b.t - 2 : b.b + 2, m = (y1 + y2) / 2;
      // 段をまたぐ線は、他のカードを横切らないよう真下に下ろしてから曲げる
      if (down && y2 - y1 > 60) return `M${a.x} ${y1}V${y2 - 34}C${a.x} ${y2 - 14} ${b.x} ${y2 - 20} ${b.x} ${y2}`;
      return `M${a.x} ${y1}C${a.x} ${m} ${b.x} ${m} ${b.x} ${y2}`;
    }
    if (mode === 'h') {
      const right = b.x > a.x, x1 = right ? a.r : a.l, x2 = right ? b.l - 2 : b.r + 2, m = (x1 + x2) / 2;
      return `M${x1 + (look === 'both' ? 2 : 0)} ${a.y}C${m} ${a.y} ${m} ${b.y} ${x2} ${b.y}`;
    }
    if (mode === 'step') return `M${a.l + 9} ${a.b}V${b.y}H${b.l - 2}`;
    return b.y > a.y ? `M${a.r} ${a.y}Q${b.x} ${a.y} ${b.x} ${b.t - 2}` : `M${a.x} ${a.t}Q${a.x} ${b.y} ${b.l - 2} ${b.y}`;
  }

  // 自由な形の図で、カードの幅と位置を決める
  function arrange(canvas, ticket, { min = 128, max = 220, gy = 30 } = {}) {
    const box = canvas.querySelector('.free');
    if (!box) return;
    ticket = TF.shown(ticket);
    const cells = new Map([...box.children].map(el => [el.dataset.cell, el])), cards = ticket.cards.filter(c => cells.has(c.id));
    box.style.cssText = '';
    const room = box.clientWidth, gx = 16, units = Math.max(1, TF.layout(cards).width);
    const w = Math.floor(Math.max(min, Math.min(max, (room - gx * (units - 1)) / units)));
    for (const el of cells.values()) el.style.width = `${w}px`;
    const h = new Map([...cells].map(([id, el]) => [id, el.offsetHeight]));
    const { at, width, height } = TF.layout(cards, { w, h: id => h.get(id), gx, gy }), shift = Math.max(0, (room - width) / 2);
    for (const [id, el] of cells) { const p = at.get(id); el.style.left = `${p.x + shift}px`; el.style.top = `${p.y}px`; }
    box.style.height = `${height}px`;
    if (width > room) box.style.width = `${width}px`;
  }

  Object.assign(TF, { diagram, edgePath, arrange, views: Object.keys(views) });
})();
