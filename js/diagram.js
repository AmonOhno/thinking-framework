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
    // 問題 → 論点 → 仮説 → 検証 を親子でたどる木。末端は結論に集まる
    hypothesis({ ticket, all, of, layer, node }) {
      const goal = of('goal'), end = of('conclusion'), next = of('next');
      const edges = [], ends = [];
      const leaves = c => TF.childrenOf(ticket, c).reduce((n, k) => n + leaves(k), 0) || 1;
      const tree = c => {
        const kids = TF.childrenOf(ticket, c), child = TF.childType(c);
        edges.push(...kids.map(k => [c.id, k.id, 'v']));
        if (!kids.length) ends.push([c.id, 'g-end', 'v', c.type === 'test' ? '' : 'dash']);
        return `<div class="sub" style="--w:${leaves(c)}"><div class="cell${child ? ' has-plus' : ''}">${node(c)}${child ? `<button class="plus" data-child="${c.id}" aria-label="${esc(TF.labelOf(ticket, c))}に${esc(TF.types[child].name)}を追加">＋${esc(TF.types[child].name.replace('仮説の', ''))}</button>` : ''}</div>${kids.length ? `<div class="kids">${kids.map(tree).join('')}</div>` : c.type === 'hypothesis' ? '<span class="gap">検証カードなし</span>' : ''}</div>`;
      };
      const roots = all.filter(c => (TF.childType(c) || c.type === 'test') && !TF.parentOf(ticket, c));
      const html = roots.map(c => {
        const lost = TF.candidates(ticket, c).length > 0; // 親が消えた、または選ばれていない
        if (!lost) edges.push(...goal.map(g => [g.id, c.id, 'v']));
        return lost ? `<div class="sub" style="--w:${leaves(c)}"><span class="gap">つながる先が未指定</span>${tree(c)}</div>` : tree(c);
      }).join('');
      return {
        html: layer(goal) + (html ? `<div class="kids">${html}</div>` : '') + (end.length ? `<div class="group${end.length > 1 ? ' many' : ''}" data-key="g-end">${layer(end)}</div>` : '') + layer(next),
        edges: [...edges, ...(end.length ? [...(ends.length ? ends : goal.map(g => [g.id, 'g-end', 'v'])), ...next.map(n => ['g-end', n.id, 'v'])] : [])],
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
    flow({ all, layer }) {
      return { html: all.map(c => layer([c])).join(''), edges: chain(all.map(c => [c])) };
    },
  };

  // 図の指定がないチケットは、カードの顔ぶれが最も近い型の図にする
  function viewOf(ticket) {
    if (ticket.view) return ticket.view;
    const have = new Set(ticket.cards.map(c => c.type));
    const rank = TF.templates.map(t => { const types = [...new Set(t.cards)], hit = types.filter(x => have.has(x)).length; return { id: t.id, hit, rate: hit / types.length }; })
      .filter(r => r.rate >= 0.6).sort((a, b) => b.hit - a.hit || b.rate - a.rate);
    return rank[0]?.id || 'flow';
  }

  function diagram(ticket) {
    const used = new Set();
    const of = type => ticket.cards.filter(c => c.type === type);
    const node = (c, { text = c.text, on = false } = {}) => {
      used.add(c.id);
      const cls = ['node', ANSWERS.includes(c.type) && 'answer', c.type === 'risk' && 'risk', !TF.filled(c.text) && 'empty', on && 'on'].filter(Boolean).join(' ');
      return `<button class="${cls}" data-key="${c.id}" data-node="${c.id}"><small>${esc(TF.labelOf(ticket, c))}</small><span>${TF.filled(text) ? esc(text.trim()) : '未記入'}</span></button>`;
    };
    const cols = (n, html) => `<div class="cols" style="--n:${n}">${html}</div>`;
    const layer = cards => (cards.length ? cols(cards.length, cards.map(c => node(c)).join('')) : '');
    const { html, edges } = views[viewOf(ticket)]({ ticket, all: ticket.cards, of, layer, cols, node: (c, o) => node(c, typeof o === 'object' ? o : undefined) });
    const rest = ticket.cards.filter(c => !used.has(c.id));
    return { html: html + (rest.length ? `<div class="rest"><p>そのほか</p>${rest.map(c => node(c)).join('')}</div>` : ''), edges };
  }

  // a と b は { l, r, t, b, x, y }（x, y は中心）
  function edgePath(a, b, mode, look) {
    if (mode === 'v') {
      const down = b.y > a.y, y1 = down ? a.b : a.t, y2 = down ? b.t - 2 : b.b + 2, m = (y1 + y2) / 2;
      return `M${a.x} ${y1}C${a.x} ${m} ${b.x} ${m} ${b.x} ${y2}`;
    }
    if (mode === 'h') {
      const right = b.x > a.x, x1 = right ? a.r : a.l, x2 = right ? b.l - 2 : b.r + 2, m = (x1 + x2) / 2;
      return `M${x1 + (look === 'both' ? 2 : 0)} ${a.y}C${m} ${a.y} ${m} ${b.y} ${x2} ${b.y}`;
    }
    if (mode === 'step') return `M${a.l + 9} ${a.b}V${b.y}H${b.l - 2}`;
    return b.y > a.y ? `M${a.r} ${a.y}Q${b.x} ${a.y} ${b.x} ${b.t - 2}` : `M${a.x} ${a.t}Q${a.x} ${b.y} ${b.l - 2} ${b.y}`;
  }

  Object.assign(TF, { diagram, edgePath, viewOf, views: Object.keys(views) });
})();
