// 書き出し。scene（配置を測り終えた全体図）とチケットから、各形式の中身を作る。
(() => {
  const TF = globalThis.TF;
  const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const r1 = n => Math.round(n * 10) / 10;
  const FONT = "'Hiragino Sans','Noto Sans JP','Yu Gothic','Meiryo',sans-serif";
  const INK = '#141716', SUB = '#5a625e', MINT = '#b8f5d0', BAD = '#c0392b', PALE = '#f3f5f4';
  const looks = {
    answer: { fill: MINT, stroke: INK }, on: { fill: MINT, stroke: INK },
    risk: { fill: '#ffffff', stroke: BAD }, plain: { fill: '#ffffff', stroke: SUB },
  };
  const lookOf = n => ({ ...looks[n.kind], ...(n.empty ? { fill: '#ffffff', stroke: '#aab2ae' } : {}) });
  const linked2html = v => TF.linkify(v).map(p => (p.url ? `<a href="${esc(p.url)}">${esc(p.text)}</a>` : esc(p.text))).join('');
  const filledCards = t => t.cards.filter(c => TF.bodyOf(c));

  // ---- 図をDOMから測る ----
  // 画面の幅やテーマに左右されないよう、画面外に明るい配色・固定幅で描いて測る
  function measure(ticket) {
    const host = document.createElement('div');
    // 長文があるときはカードを横に広げ、縦に伸びすぎないようにする
    const long = ticket.cards.some(c => c.text.length > 90);
    host.className = `exporting${long ? ' long' : ''}`;
    host.setAttribute('aria-hidden', 'true');
    const d = TF.diagram(ticket, { full: true });
    host.innerHTML = `<div class="canvas">${d.html}</div>`;
    document.body.append(host);
    try {
      const canvas = host.firstChild;
      TF.arrange(canvas, ticket, long ? { min: 300, max: 340, gy: 38 } : { min: 180, max: 230, gy: 34 });
      if (canvas.scrollWidth > canvas.clientWidth) canvas.style.width = `${canvas.scrollWidth}px`;
      const o = canvas.getBoundingClientRect();
      const box = el => { const r = el.getBoundingClientRect(); return { x: r1(r.left - o.left), y: r1(r.top - o.top), w: r1(r.width), h: r1(r.height) }; };
      const all = s => [...canvas.querySelectorAll(s)];
      const cards = new Map(ticket.cards.map(c => [c.id, c]));

      const nodes = all('.node').map(el => {
        const c = cards.get(el.dataset.node);
        const kind = ['on', 'answer', 'risk'].find(k => el.classList.contains(k)) || 'plain';
        return { key: c.id, ...box(el), kind, empty: !TF.filled(c.text), label: el.querySelector('small').textContent, text: [...el.querySelectorAll('span, .to:not(.from)')].map(x => x.textContent).join('\n') };
      });
      const groups = all('[data-key^="g-"], .rest').map(el => ({
        key: el.dataset.key || 'g-rest', ...box(el),
        title: el.querySelector(':scope > b, :scope > p')?.textContent || '',
        shown: el.matches('.scene .stage, .many'), nodes: [...el.querySelectorAll('.node')].map(n => n.dataset.node),
        icon: el.querySelector(':scope > svg') ? { ...box(el.querySelector(':scope > svg')), body: el.querySelector(':scope > svg').innerHTML } : null,
      }));
      const leaves = all('[data-key^="l-"]:not(.none)').map(el => ({ key: el.dataset.key, ...box(el), items: [...el.children].map(li => ({ text: li.textContent, on: li.classList.contains('on'), ...box(li) })) }));
      const notes = all('.gap').filter(el => el.textContent).map(el => ({ ...box(el), text: el.textContent }));
      const pyramid = canvas.querySelector('.pyramid') && box(canvas.querySelector('.pyramid'));

      // 文字は、ブラウザが折り返した位置のまま1行ずつ取り出す
      const texts = [];
      const walk = document.createTreeWalker(canvas, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let n; (n = walk.nextNode());) {
        if (n.parentElement.closest('.plus, svg') || !n.data.trim()) continue;
        const css = getComputedStyle(n.parentElement), style = { size: parseFloat(css.fontSize), bold: Number(css.fontWeight) >= 600, color: n.parentElement.matches('small, .gap, .rest p') ? SUB : INK };
        let line = null, i = 0;
        for (const ch of n.data) {
          range.setStart(n, i); range.setEnd(n, i += ch.length);
          const r = range.getBoundingClientRect();
          if (ch === '\n' || !r.height) continue;
          const y = r1(r.top - o.top + r.height / 2);
          if (!line || Math.abs(line.y - y) > r.height / 2) texts.push(line = { x: r1(r.left - o.left), y, text: '', ...style });
          line.text += ch;
        }
      }

      const at = key => { const el = canvas.querySelector(`[data-key="${key}"]`), b = el && box(el); return b && { l: b.x, t: b.y, r: b.x + b.w, b: b.y + b.h, x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
      const edges = d.edges.map(([from, to, mode, look = '']) => { const a = at(from), b = at(to); return a && b && { from, to, mode, look, up: b.y < a.y, d: TF.edgePath(a, b, mode, look) }; }).filter(Boolean);
      return { view: ticket.view, w: Math.ceil(o.width), h: Math.ceil(o.height), nodes, groups, leaves, notes, pyramid, texts, edges };
    } finally { host.remove(); }
  }

  // ---- SVG（HTMLとPDFの図、draw.io の見本画像に使う） ----
  const iconCss = `fill="${MINT}" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"`;
  const iconBody = i => i.body.replace(/class="stroke"/g, 'fill="none"');
  function toSvg(s, attrs = '') {
    const pad = 12, tip = (id, color) => `<marker id="${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z" fill="${color}"/></marker>`;
    const rect = (b, fill, more = '') => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="9" fill="${fill}" ${more}/>`;
    const p = s.pyramid;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${s.w + pad * 2}" height="${s.h + pad * 2}" viewBox="${-pad} ${-pad} ${s.w + pad * 2} ${s.h + pad * 2}" font-family="${FONT}"${attrs}><defs>${tip('tip', SUB)}${tip('tipbad', BAD)}</defs><rect x="${-pad}" y="${-pad}" width="100%" height="100%" fill="#ffffff"/>`
      + (p ? `<path d="M${p.x + p.w / 2} ${p.y}L${p.x + p.w} ${p.y + p.h}H${p.x}z" fill="${PALE}"/>` : '')
      + s.groups.map(g => (g.shown ? rect(g, PALE) : '') + (g.icon ? `<svg x="${g.icon.x}" y="${g.icon.y}" width="${g.icon.w}" height="${g.icon.h}" viewBox="0 0 64 38" ${iconCss}>${iconBody(g.icon)}</svg>` : '')).join('')
      + s.nodes.map(n => { const k = lookOf(n); return rect(n, k.fill, `stroke="${k.stroke}" stroke-width="1.5"${n.empty ? ' stroke-dasharray="4 3"' : ''}`); }).join('')
      + s.leaves.map(l => `<path d="M${l.x} ${l.y}v${l.h}" stroke="${SUB}" stroke-width="1.5"/>${l.items.filter(i => i.on).map(i => rect(i, MINT)).join('')}`).join('')
      + s.edges.map(e => `<path d="${e.d}" fill="none" stroke="${e.look === 'bad' ? BAD : SUB}" stroke-width="1.5"${['dash', 'bad'].includes(e.look) ? ' stroke-dasharray="4 4"' : ''}${e.look === 'plain' ? '' : ` marker-end="url(#tip${e.look === 'bad' ? 'bad' : ''})"`}/>`).join('')
      + s.notes.map(n => rect(n, '#ffffff')).join('')
      + s.texts.map(t => `<text x="${t.x}" y="${t.y}" dy=".35em" font-size="${t.size}" fill="${t.color}"${t.bold ? ' font-weight="700"' : ''}>${esc(t.text)}</text>`).join('')
      + '</svg>';
  }

  // 囲みへの線は、中のカードが1枚ならそのカードへ引く
  const resolver = s => key => { const g = s.groups.find(x => x.key === key); return g && !g.shown && g.nodes.length === 1 ? g.nodes[0] : key; };

  // ---- draw.io ----
  function toDrawio(t, s) {
    const real = resolver(s), cells = [];
    const geo = b => `<mxGeometry x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" as="geometry"/>`;
    const vertex = (id, value, style, b) => cells.push(`<mxCell id="${id}" value="${esc(value)}" style="${esc(style)}" vertex="1" parent="1">${geo(b)}</mxCell>`);
    const html = v => linked2html(v.trim()).replace(/\n/g, '<br>');
    if (s.pyramid) vertex('pyramid', '', `triangle;direction=north;fillColor=${PALE};strokeColor=none;`, s.pyramid);
    const linked = new Set(s.edges.flatMap(e => [real(e.from), real(e.to)]));
    for (const g of s.groups) {
      if (g.shown) vertex(g.key, '', `rounded=1;absoluteArcSize=1;arcSize=20;fillColor=${PALE};strokeColor=none;`, g);
      else if (linked.has(g.key)) vertex(g.key, '', 'rounded=1;absoluteArcSize=1;arcSize=20;fillColor=none;strokeColor=none;', g);
      if (g.icon) vertex(`${g.key}-icon`, '', `shape=image;aspect=fixed;image=data:image/svg+xml,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="38" viewBox="0 0 64 38" ${iconCss}>${iconBody(g.icon)}</svg>`)};`, g.icon);
      if (g.title) vertex(`${g.key}-title`, g.title, `text;html=0;align=${g.icon ? 'center' : 'left'};verticalAlign=middle;fontSize=${g.icon ? 20 : 13};fontStyle=${g.icon ? 1 : 0};fontColor=${INK};`, { x: g.x, y: g.icon ? g.icon.y + g.icon.h : g.y, w: g.w, h: 26 });
    }
    for (const n of s.nodes) {
      const k = lookOf(n);
      vertex(n.key, `<font color="${n.empty || k.fill !== MINT ? SUB : INK}" style="font-size:12px">${html(n.label)}</font><br>${html(n.text)}`,
        `rounded=1;absoluteArcSize=1;arcSize=18;whiteSpace=wrap;html=1;align=left;verticalAlign=middle;spacingLeft=6;spacingRight=6;fontSize=14;fontColor=${INK};fillColor=${k.fill};strokeColor=${k.stroke};${n.empty ? 'dashed=1;' : ''}`, n);
    }
    for (const l of s.leaves) vertex(l.key, l.items.map(i => (i.on ? `<b style="background-color:${MINT}">${html(i.text)}</b>` : html(i.text))).join('<br>'), `text;html=1;align=left;verticalAlign=middle;spacingLeft=6;fontSize=13;fontColor=${INK};shape=partialRectangle;top=0;bottom=0;right=0;left=1;strokeColor=${SUB};fillColor=none;`, l);
    s.notes.forEach((n, i) => vertex(`note-${i}`, n.text, `text;html=0;align=center;verticalAlign=middle;fontSize=12;fontColor=${SUB};`, n));
    const ports = (e, x = v => v) => ({
      v: e.up ? [0.5, 0, 0.5, 1] : [0.5, 1, 0.5, 0], h: x(e.left) ? [0, 0.5, 1, 0.5] : [1, 0.5, 0, 0.5],
      step: [0.03, 1, 0, 0.5], arc: e.up ? [0.5, 0, 0, 0.5] : [1, 0.5, 0.5, 0],
    })[e.mode];
    s.edges.forEach((e, i) => {
      const pos = k => [...s.nodes, ...s.groups, ...s.leaves].find(b => b.key === k);
      const [a, b] = [real(e.from), real(e.to)], [x1, y1, x2, y2] = ports({ ...e, left: pos(b).x < pos(a).x });
      const route = e.mode === 'step' ? 'edgeStyle=orthogonalEdgeStyle;rounded=0;' : 'edgeStyle=orthogonalEdgeStyle;rounded=1;';
      cells.push(`<mxCell id="edge-${i}" style="${route}exitX=${x1};exitY=${y1};entryX=${x2};entryY=${y2};endArrow=${e.look === 'plain' ? 'none' : 'block'};endSize=4;strokeColor=${e.look === 'bad' ? BAD : SUB};${['dash', 'bad'].includes(e.look) ? 'dashed=1;' : ''}" edge="1" parent="1" source="${a}" target="${b}"><mxGeometry relative="1" as="geometry"/></mxCell>`);
    });
    return `<mxfile host="thinking-framework"><diagram id="map" name="${esc(TF.titleOf(t).slice(0, 40))}"><mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" connect="1" arrows="1" page="1" pageWidth="${Math.max(827, s.w + 40)}" pageHeight="${Math.max(1169, s.h + 40)}" math="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.join('')}</root></mxGraphModel></diagram></mxfile>`;
  }
  // 編集データを埋め込んだSVG。画像として見られ、draw.io で開くと編集できる
  const toDrawioSvg = (t, s) => toSvg(s, ` content="${esc(toDrawio(t, s))}"`);

  // ---- Mermaid ----
  function toMermaid(t, s) {
    const real = resolver(s);
    // 記号は図の文法と混ざらないよう文字コードにする
    const safe = v => v.trim().replace(/[#&<>"`\\*_~|[\]{}]/g, c => `#${c.codePointAt(0)};`).replace(/\s*\n\s*/g, '<br/>');
    const ids = new Map(), id = key => { if (!ids.has(key)) ids.set(key, `${key.startsWith('g-') ? 'g' : 'n'}${ids.size + 1}`); return ids.get(key); };
    const horizontal = ['sora-ame-kasa', 'logic-tree'].includes(s.view), upward = s.edges.filter(e => e.mode === 'v' && e.up).length > s.edges.length / 2;
    const out = [`flowchart ${horizontal ? 'LR' : upward ? 'BT' : 'TD'}`];
    const nodeLine = n => `${id(n.key)}["<b>${safe(n.label)}</b><br/>${safe(n.text)}"]${n.empty ? ':::empty' : n.kind === 'plain' ? '' : `:::${n.kind === 'on' ? 'answer' : n.kind}`}`;
    const done = new Set(), areas = [];
    for (const g of s.groups) {
      if (real(g.key) !== g.key && g.key !== 'g-rest') continue;
      const inside = s.nodes.filter(n => g.nodes.includes(n.key));
      areas.push(id(g.key));
      if (!inside.length) { out.push(`  ${id(g.key)}["${safe(g.title) || '未記入'}"]:::empty`); continue; }
      out.push(`  subgraph ${id(g.key)}["${safe(g.title) || ' '}"]`, ...inside.map(n => { done.add(n.key); return `    ${nodeLine(n)}`; }), '  end');
    }
    for (const n of s.nodes) if (!done.has(n.key)) out.push(`  ${nodeLine(n)}`);
    for (const e of s.edges) {
      if (e.to.startsWith('l-')) {
        for (const [i, leaf] of s.leaves.find(l => l.key === e.to).items.entries()) out.push(`  ${id(e.from)} --- ${id(`${e.to}-${i}`)}(["${safe(leaf.text)}"])${leaf.on ? ':::answer' : ''}`);
        continue;
      }
      const a = id(real(e.from)), b = id(real(e.to)), dashed = ['dash', 'bad'].includes(e.look);
      // 図全体が上向きのとき、下向きの線は向きを入れ替えて上下の位置を保つ
      out.push(upward && !e.up ? `  ${b} ${dashed ? '-.-' : '---'} ${a}` : `  ${a} ${dashed ? '-.->' : '-->'} ${b}`);
    }
    // 線のないカードは、色のついた内訳か先頭のカードに寄せて、重なりを防ぐ
    const linked = new Set(s.edges.flatMap(e => [real(e.from), real(e.to)]));
    const hit = s.leaves.flatMap(l => l.items.map((x, i) => x.on && `${l.key}-${i}`)).find(Boolean);
    if (s.edges.length) for (const n of s.nodes) if (!done.has(n.key) && !linked.has(n.key)) out.push(hit ? `  ${id(hit)} -.-> ${id(n.key)}` : `  ${id(real(s.edges[0].from))} ~~~ ${id(n.key)}`);
    out.push(`  classDef default fill:#ffffff,stroke:${SUB},color:${INK}`, `  classDef answer fill:${MINT},stroke:${INK},color:${INK}`, `  classDef risk fill:#ffffff,stroke:${BAD},color:${INK}`, `  classDef empty fill:#ffffff,stroke:#aab2ae,color:${SUB},stroke-dasharray:4 3`, ...(areas.length ? [`  classDef area fill:${PALE},stroke:#dde2df,color:${INK}`, `  class ${areas.join(',')} area`] : []));
    return out.join('\n') + '\n';
  }
  const toMermaidMd = (t, s) => `# ${TF.titleOf(t).replace(/\s+/g, ' ')}\n\n\`\`\`mermaid\n${toMermaid(t, s)}\`\`\`\n`;

  // ---- HTML ----
  function toHtml(t, s) {
    const url = TF.refUrl(t.ref), title = esc(TF.titleOf(t));
    return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>${title}</title><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0 auto;max-width:960px;padding:32px 20px 64px;background:#fff;color:${INK};font:16px/1.8 ${FONT}}h1{font-size:28px;line-height:1.4;margin:0}h2{font-size:17px;margin:28px 0 4px}p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.ref{color:${SUB}}figure{margin:28px 0;overflow-x:auto}svg{display:block;margin:auto;${s.w > 1400 ? '' : 'max-width:100%;height:auto'}}section{break-inside:avoid}</style></head>
<body><h1>${title}</h1>${t.ref.trim() ? `<p class="ref">${url ? `<a href="${esc(url)}">${esc(url)}</a>` : esc(t.ref.trim())}</p>` : ''}
<figure>${toSvg(s, ` role="img" aria-label="全体図"`)}</figure>
${filledCards(t).map(c => `<section><h2>${esc(TF.headingOf(t, c))}</h2><p>${linked2html(TF.bodyOf(c))}</p></section>`).join('\n')}
</body></html>
`;
  }

  // ---- PDF ----
  // A4縦。見た目は画像で入れ、同じ位置に透明な文字を重ねて検索とコピーをできるようにする
  async function toPdf(t, s) {
    const W = 595, H = 842, M = 48, K = 200 / 72, pages = [];
    let g, y, texts, links;
    const newPage = (pw = W, ph = H) => {
      // 大きなページは、端末が扱える画素数に収まるよう解像度を下げる
      const k = Math.min(K, 8000 / Math.max(pw, ph), Math.sqrt(16e6 / (pw * ph)));
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(pw * k), height: Math.round(ph * k) });
      g = c.getContext('2d'); g.scale(k, k);
      g.fillStyle = '#fff'; g.fillRect(0, 0, pw, ph);
      y = M; texts = []; links = []; pages.push({ canvas: c, texts, links, W: pw, H: ph });
    };
    const write = (text, size, { bold = false, color = INK, gap = 0, lead = 1.65, keep = 0 } = {}) => {
      const font = `${bold ? 700 : 400} ${size}px ${FONT}`;
      g.font = font;
      const lines = [], urls = [];
      let n = 0;
      for (const p of TF.linkify(text)) { if (p.url) urls.push({ from: n, to: n + p.text.length, url: p.url }); n += p.text.length; }
      for (const para of text.split('\n')) {
        let line = '';
        for (const w of para.match(/[A-Za-z0-9'’.,:/%+-]+\s?|[\s\S]/gu) || ['']) {
          // 長い英数字は途中で折り、句読点と閉じかっこは行頭に置かない
          for (const part of g.measureText(w).width > W - M * 2 ? [...w] : [w]) {
            if (line && g.measureText(line + part).width > W - M * 2 && !/^[、。，．」』）！？・ー]/.test(part)) { lines.push(line); line = ''; }
            line += part;
          }
        }
        lines.push(line);
      }
      if (y + size * lead * Math.min(lines.length, 2) + keep > H - M) newPage();
      let from = 0;
      for (const line of lines) {
        if (y + size * lead > H - M) newPage();
        g.font = font; g.fillStyle = color; g.textBaseline = 'alphabetic';
        const base = y + size * (lead / 2 + 0.36);
        g.fillText(line, M, base);
        if (line.trim()) texts.push({ x: M, y: base, size, text: line, w: g.measureText(line).width });
        for (const u of urls) {
          const a = Math.max(u.from, from) - from, b = Math.min(u.to, from + line.length) - from;
          if (a >= b) continue;
          const x = M + g.measureText(line.slice(0, a)).width, w = g.measureText(line.slice(a, b)).width;
          links.push({ x, y: base + 3, w, h: size + 4, url: u.url });
          g.fillStyle = SUB; g.fillRect(x, base + 1.5, w, 0.6);
        }
        from += line.length + (text[from + line.length] === '\n' ? 1 : 0);
        y += size * lead;
      }
      y += gap;
    };
    const start = (pw, ph) => {
      newPage(pw, ph);
      write(TF.titleOf(t), 20, { bold: true, lead: 1.4, gap: 2 });
      if (t.ref.trim()) write(t.ref.trim(), 10, { color: SUB });
      y += 10;
    };
    start();

    const img = new Image();
    img.src = URL.createObjectURL(new Blob([toSvg(s)], { type: 'image/svg+xml' }));
    try { await img.decode(); } finally { URL.revokeObjectURL(img.src); }
    const iw = s.w + 24, ih = s.h + 24;
    // A4に読める大きさで入らない図は、1ページ目を図に合わせて広げる
    let z = Math.min((W - M * 2) / iw, 0.9, (H - M - y) / ih), pw = W;
    const big = z < 0.55;
    if (big) {
      z = Math.min(0.75, (14000 - M * 2) / Math.max(iw, ih));
      pw = Math.max(W, iw * z + M * 2);
      const ph = Math.max(H, y + ih * z + M);
      pages.length = 0;
      start(pw, ph);
    }
    const ix = (pw - iw * z) / 2;
    g.drawImage(img, ix, y, iw * z, ih * z);
    for (const x of s.texts) { g.font = `${x.bold ? 700 : 400} ${x.size * z}px ${FONT}`; texts.push({ x: ix + (x.x + 12) * z, y: y + (x.y + 12 + x.size * 0.35) * z, size: x.size * z, text: x.text, w: g.measureText(x.text).width }); }
    y += ih * z + 18;
    if (big && filledCards(t).length) newPage();
    for (const c of filledCards(t)) {
      write(TF.headingOf(t, c), 12, { bold: true, keep: 18 });
      write(TF.bodyOf(c), 11, { gap: 12 });
    }

    const jpegs = await Promise.all(pages.map(p => new Promise((ok, ng) => p.canvas.toBlob(async b => (b ? ok(new Uint8Array(await b.arrayBuffer())) : ng(new Error('画像を作れませんでした'))), 'image/jpeg', 0.93))));
    return buildPdf(pages.map((p, i) => ({ jpeg: jpegs[i], w: p.canvas.width, h: p.canvas.height, texts: p.texts, links: p.links, W: p.W, H: p.H })), TF.titleOf(t));
  }

  // 透明文字用の、字形が空のフォント（fontTools で生成した自作。zlib圧縮）と、全文字をその1字形に割り当てる表
  const GLYPHLESS = 'eNqFUrtKA0EUPbOzRiOiImK9iIidIJIqoIUabVTiB8QhrrvFrhl2E0gasUwlfoaCv2BnaeEnKFjkB2xs1jOzSzCJ4oH7OHfP3ntnGAgAs7iBhHdytrm1j4M9QGywet6MlcYcUvI78u0g6l3CQrwYF/rqorGy+8b8kVYJWZCJTJh/0NbCuN2VA6vv05WiVlMV/z8bHquu5lyHfIbcu1Kx//B0f0T+Sn6tW2kbh0bvnNKtw+xK+7qtVBsL1U/IvPsfsJ3zcSQ64w5DvRjTCltxhtyZ7CYHvIUpuPgfI913CHM6eMUOGt0xvfdjs3y2pC3TCxtdo6B3LfeyLPfZ+8Q5DEo4LuoC5eE2DqbJRKEo2xnCNZUlLBa5g3msFnnJ1GtRT4eRn6Z1P+hEKkENEXrQCBl9vowUdcYAHXKF5NebG4X5zhf2DTVzQpU=';
  const ALL_TO_ONE = 'eNrtwgEJAAAAAqD6fzpoh2gaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgBsA/wAQ';
  const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const TO_UNICODE = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo <</Registry (Adobe) /Ordering (UCS) /Supplement 0>> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend';
  const utf16 = v => [...Array(v.length).keys()].map(i => v.charCodeAt(i).toString(16).padStart(4, '0')).join('');
  function buildPdf(pages, title) {
    const enc = new TextEncoder(), parts = [], offsets = [];
    let size = 0;
    const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; };
    const obj = (n, dict, stream) => {
      offsets[n] = size;
      put(`${n} 0 obj\n`);
      if (stream) { const b = typeof stream === 'string' ? enc.encode(stream) : stream; put(`<<${dict}/Length ${b.length}>>\nstream\n`); put(b); put('\nendstream'); } else put(`<<${dict}>>`);
      put('\nendobj\n');
    };
    put('%PDF-1.6\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
    const first = 10, count = first + pages.length * 3;
    obj(1, '/Type/Catalog/Pages 2 0 R/Lang(ja)/ViewerPreferences<</DisplayDocTitle true>>');
    obj(2, `/Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${first + i * 3} 0 R`).join(' ')}]`);
    obj(3, '/Type/Font/Subtype/Type0/BaseFont/Glyphless/Encoding/Identity-H/DescendantFonts[4 0 R]/ToUnicode 9 0 R');
    obj(4, '/Type/Font/Subtype/CIDFontType2/BaseFont/Glyphless/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/DW 1000/CIDToGIDMap 8 0 R/FontDescriptor 5 0 R');
    obj(5, '/Type/FontDescriptor/FontName/Glyphless/Flags 5/FontBBox[0 -120 1000 880]/ItalicAngle 0/Ascent 880/Descent -120/CapHeight 880/StemV 80/FontFile2 7 0 R');
    obj(6, `/Title<feff${utf16(title)}>`);
    obj(7, '/Length1 632/Filter/FlateDecode', bytes(GLYPHLESS));
    obj(8, '/Filter/FlateDecode', bytes(ALL_TO_ONE));
    obj(9, '', TO_UNICODE);
    const uri = u => { try { return `(${new URL(u).href.replace(/[()\\]/g, '\\$&')})`; } catch { return ''; } };
    pages.forEach((p, i) => {
      const { W, H } = p, n = first + i * 3;
      obj(n, `/Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<</I ${n + 1} 0 R>>/Font<</F 3 0 R>>>>/Contents ${n + 2} 0 R${p.links.length ? `/Annots[${p.links.filter(l => uri(l.url)).map(l => `<</Type/Annot/Subtype/Link/Border[0 0 0]/Rect[${r1(l.x)} ${r1(H - l.y)} ${r1(l.x + l.w)} ${r1(H - l.y + l.h)}]/A<</S/URI/URI${uri(l.url)}>>>>`).join('')}]` : ''}`);
      obj(n + 1, `/Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, p.jpeg);
      // 透明文字の幅を、見えている文字の幅に合わせる
      const text = p.texts.map(x => `/F ${r1(x.size)} Tf ${r1(100 * x.w / (x.size * x.text.length))} Tz 1 0 0 1 ${r1(x.x)} ${r1(H - x.y)} Tm <${utf16(x.text)}> Tj`).join('\n');
      obj(n + 2, '', `q ${W} 0 0 ${H} 0 0 cm /I Do Q\nBT 3 Tr\n${text}\nET`);
    });
    const xref = size;
    put(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${count}/Root 1 0 R/Info 6 0 R>>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  const fileName = t => (TF.titleOf(t).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '') || '無題のチケット').slice(0, 60);
  Object.assign(TF, { measure, toSvg, toDrawio, toDrawioSvg, toMermaid, toMermaidMd, toHtml, toPdf, fileName });
})();
