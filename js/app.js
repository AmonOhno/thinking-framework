// 画面。入力中は再描画しない（日本語変換が途切れるため）。カードの増減や移動のときだけ描き直す。
(() => {
  const TF = globalThis.TF;
  const $ = s => document.querySelector(s);
  const main = $('#main'), dialog = $('#dialog');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const embedded = !!window.claude; // 埋め込み表示ではファイルのダウンロードができない

  const warn = msg => { $('#warn').textContent = msg; $('#warn').hidden = !msg; };
  const storage = (() => {
    try { const s = window.localStorage; s.setItem('tf:test', '1'); s.removeItem('tf:test'); return s; } catch {
      const m = new Map();
      warn('このブラウザでは保存できない設定になっています。閉じる前に、入力内容をコピーしてください。');
      return { get length() { return m.size; }, key: i => [...m.keys()][i], getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
    }
  })();
  const store = TF.createStore(storage);

  let ticket = null; // 開いているチケット
  let query = '';
  let toastTimer;

  function toast(msg, undo) {
    clearTimeout(toastTimer);
    const el = $('#toast');
    el.replaceChildren(Object.assign(document.createElement('span'), { textContent: msg }));
    if (undo) el.append(Object.assign(document.createElement('button'), { textContent: '元に戻す', onclick: () => { el.hidden = true; undo(); } }));
    el.hidden = false;
    toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 9000 : 3500);
  }

  function save(t = ticket) {
    t.updatedAt = new Date().toISOString();
    try { store.put(t); warn(''); return true; } catch {
      warn('保存できませんでした。容量不足の可能性があります。入力内容をコピーしてから、不要なチケットを削除してください。');
      return false;
    }
  }

  // 元に戻す操作は、別のチケットへ移動した後でも元のチケットに対して行う
  function change(id, edit) {
    const t = ticket?.id === id ? ticket : store.get(id);
    if (!t) return;
    edit(t);
    save(t);
    if (t === ticket) viewTicket();
  }

  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg); } catch {
      const t = Object.assign(document.createElement('textarea'), { value: text });
      document.body.append(t); t.select();
      const ok = document.execCommand('copy'); t.remove();
      toast(ok ? msg : 'コピーできませんでした');
    }
  }

  // ---- チケット一覧 ----
  const rows = list => `<ul class="tickets">${list.map(t => `<li><a href="#t-${t.id}"><b>${esc(TF.titleOf(t))}</b>${t.ref.trim() ? `<span class="sub">${esc(t.ref)}</span>` : ''}</a></li>`).join('')}</ul>`;

  function viewList() {
    const any = store.all().length;
    main.className = '';
    main.innerHTML = `<h1>チケット</h1>
      <form class="new" id="new"><input id="new-title" placeholder="いま取り組むチケット名" aria-label="チケット名" autocomplete="off" required><button class="solid">作る</button></form>
      ${any > 5 || query ? `<p style="margin-bottom:20px"><input id="q" type="search" placeholder="探す" aria-label="チケットを探す" value="${esc(query)}"></p>` : ''}
      <div id="hits"></div>
      <details id="backup"><summary>バックアップ</summary><p class="sub">チケットはこのブラウザの中だけに保存されます。別の端末へ移すときや、控えに使ってください。</p>
        <div class="row">${embedded ? '' : '<button data-act="export">ファイルに保存</button>'}<button data-act="copy-all">データをコピー</button><button data-act="import">ファイルから読み込む</button><input id="file" type="file" accept=".json,application/json" hidden></div>
        <textarea id="paste" rows="2" placeholder="コピーしたデータをここに貼り付け" aria-label="コピーしたデータ"></textarea><button data-act="paste">貼り付けたデータを読み込む</button></details>`;
    paintHits();
  }
  function paintHits() {
    const norm = s => s.normalize('NFKC').toLowerCase(), q = norm(query.trim());
    const hits = store.all().filter(t => !q || norm(TF.toMarkdown(t)).includes(q));
    const open = hits.filter(t => !t.doneAt), done = hits.filter(t => t.doneAt);
    $('#hits').innerHTML = (open.length ? rows(open) : `<p class="sub">${q ? '進行中のチケットには見つかりません。' : '進行中のチケットはありません。'}</p>`)
      + (done.length ? `<details${q ? ' open' : ''}><summary>完了 ${done.length}件</summary>${rows(done)}</details>` : '');
  }
  function runImport(json) {
    try {
      const n = store.importJson(json);
      viewList();
      toast(`追加${n.added}件、更新${n.updated}件、変更なし${n.kept}件${n.invalid ? `、読み込めないデータ${n.invalid}件` : ''}`);
    } catch (e) { toast(e instanceof SyntaxError ? 'データの形式が正しくありません' : e.name === 'QuotaExceededError' ? '容量不足で、一部を読み込めませんでした' : e.message); }
  }

  // ---- チケット ----
  const templateList = () => `<ul class="templates">${TF.templates.map(t => `<li><button data-template="${t.id}"><b>${esc(t.name)}</b><span class="sub">${esc(t.when)}</span></button></li>`).join('')}</ul>`;
  // 親を選べるのは、候補が複数あるときと、親が決まっていないときだけ
  const optionText = p => `${TF.labelOf(ticket, p)}${TF.filled(p.text) ? `：${p.text.trim().replace(/\s+/g, ' ').slice(0, 40)}` : ''}`;
  const parentHtml = c => {
    if (TF.viewOf(ticket) !== 'hypothesis') return '';
    const list = TF.candidates(ticket, c), now = TF.parentOf(ticket, c);
    if (!list.length || (list.length === 1 && now)) return '';
    return `<label class="parent"><span class="sub">つながる先</span><select id="p-${c.id}" data-parent>${now ? '' : '<option value="" selected disabled>選んでください</option>'}${list.map(p => `<option value="${p.id}"${p === now ? ' selected' : ''}>${esc(optionText(p))}</option>`).join('')}</select></label>`;
  };
  const cardHtml = c => {
    const t = TF.types[c.type];
    return `<article class="card" data-card="${c.id}"><header>
      <button class="quiet grip" aria-label="${esc(TF.nameOf(c))}を並べ替え（上下キーでも移動）" title="ドラッグで並べ替え">⠿</button>
      <input id="n-${c.id}" value="${esc(c.name)}" placeholder="${esc(t.name)}" aria-label="カードの名前" autocomplete="off"><span class="num sub"></span>
      <button class="quiet" data-del="${c.id}" aria-label="${esc(TF.nameOf(c))}を削除" title="削除">×</button></header>${parentHtml(c)}
      <textarea id="x-${c.id}" rows="2" aria-label="${esc(TF.nameOf(c))}の内容" placeholder="${esc(t.ask + (t.ex ? `\n例：${t.ex}` : ''))}">${esc(c.text)}</textarea></article>`;
  };
  // 未記入のときは、問いと例が隠れない高さにする
  // 同じ種類が複数あるとき、図と同じ番号をカードにも出す
  const paintNumbers = () => ticket.cards.forEach(c => {
    const same = ticket.cards.filter(x => x.type === c.type);
    main.querySelector(`[data-card="${c.id}"] .num`).textContent = same.length > 1 ? same.indexOf(c) + 1 : '';
  });
  const fit = t => {
    const v = t.value;
    t.style.height = 'auto';
    if (!v) t.value = t.placeholder;
    t.style.height = `${t.scrollHeight + 2}px`;
    if (!v) t.value = '';
  };

  function viewTicket() {
    const url = TF.link(ticket.ref);
    main.className = ticket.cards.length ? 'wide-main' : '';
    main.innerHTML = `<a href="#start" class="sub">← チケット一覧</a>
      <textarea id="title" class="title" rows="1" placeholder="チケット名" aria-label="チケット名">${esc(ticket.title)}</textarea>
      <div class="ref"><input id="ref" value="${esc(ticket.ref)}" placeholder="チケット番号やURL（任意）" aria-label="チケット番号やURL" autocomplete="off"><a id="open" href="${esc(url)}" target="_blank" rel="noopener noreferrer"${url ? '' : ' hidden'}>開く</a></div>
      ${ticket.cards.length
        ? `<div class="work"><section class="map" aria-label="全体図"><header><label for="view" class="sub">全体図</label><select id="view">${[...TF.templates, { id: 'flow', name: 'カードの並び順' }].map(t => `<option value="${t.id}"${t.id === TF.viewOf(ticket) ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></header><div id="scroll"><div id="canvas"></div></div></section>
          <div><div id="cards">${ticket.cards.map(cardHtml).join('')}</div><div class="row add"><button class="solid" data-act="add">カードを追加</button><button data-act="template">テンプレートを追加</button></div></div></div>`
        : `<section class="start"><h2>どう考える？</h2><p class="sub">選ぶとカードが並びます。後から自由に増減できます。</p>${templateList()}<p style="margin-top:14px"><button class="quiet" data-act="add">カードを1枚ずつ選ぶ</button></p></section>`}
      <div class="row foot"><button data-act="${ticket.doneAt ? 'reopen' : 'done'}">${ticket.doneAt ? '進行中に戻す' : '完了にする'}</button>${ticket.cards.length ? '<button data-act="export-menu">書き出す</button>' : ''}<button data-act="copy">文章としてコピー</button><button class="quiet" data-act="delete">チケットを削除</button></div>`;
    main.querySelectorAll('textarea').forEach(fit);
    paintNumbers();
    mapSize.disconnect();
    if ($('#scroll')) mapSize.observe($('#scroll'));
    paintMap();
  }

  // ---- 全体図 ----
  let edges = [];
  let mapWidth = 0;
  const mapSize = new ResizeObserver(([e]) => { if (e.contentRect.width !== mapWidth) { mapWidth = e.contentRect.width; drawEdges(); } });
  function paintMap() {
    const canvas = $('#canvas');
    if (!canvas) return;
    const d = TF.diagram(ticket);
    edges = d.edges;
    canvas.innerHTML = `<svg id="edges" aria-hidden="true"><defs>${['', 'bad'].map(k => `<marker id="tip${k}" class="${k}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z"/></marker>`).join('')}</defs><g></g></svg>${d.html}`;
    drawEdges(); markActive();
  }
  // 図の中の配置はCSSに任せ、線だけを実際の位置から引く
  function drawEdges() {
    const canvas = $('#canvas');
    if (!canvas) return;
    // 横にはみ出す図は、読める範囲（7割）まで縮めて全体を見せる
    const g = canvas.querySelector('#edges g');
    g.innerHTML = '';
    canvas.style.cssText = '';
    const need = canvas.scrollWidth, z = Math.max(0.7, Math.min(1, canvas.clientWidth / need));
    if (z < 1) {
      canvas.style.width = `${need}px`;
      canvas.style.cssText += `;transform:scale(${z});transform-origin:0 0;margin:0 ${-need * (1 - z)}px ${-canvas.offsetHeight * (1 - z)}px 0`;
    }
    const o = canvas.getBoundingClientRect();
    const box = key => { const r = canvas.querySelector(`[data-key="${key}"]`)?.getBoundingClientRect(); return r && { l: (r.left - o.left) / z, r: (r.right - o.left) / z, t: (r.top - o.top) / z, b: (r.bottom - o.top) / z, x: (r.left - o.left + r.width / 2) / z, y: (r.top - o.top + r.height / 2) / z }; };
    g.innerHTML = edges.map(([from, to, mode, look = '']) => {
      const a = box(from), b = box(to);
      if (!a || !b) return '';
      const d = TF.edgePath(a, b, mode, look);
      const tip = `url(#tip${look === 'bad' ? 'bad' : ''})`;
      return `<path class="${look}" d="${d}"${look === 'plain' ? '' : ` marker-end="${tip}"`}${look === 'both' ? ` marker-start="${tip}"` : ''}/>`;
    }).join('');
  }
  let active = '';
  function markActive() {
    const scroll = $('#scroll');
    if (!scroll) return;
    scroll.querySelectorAll('.node').forEach(n => n.classList.toggle('active', n.dataset.node === active));
    const n = scroll.querySelector('.node.active');
    if (!n) return;
    // 図の中だけを動かし、ページは動かさない
    const s = scroll.getBoundingClientRect(), r = n.getBoundingClientRect();
    if (r.top < s.top || r.bottom > s.bottom) scroll.scrollTop += r.top - s.top - (s.height - r.height) / 2;
    if (r.left < s.left || r.right > s.right) scroll.scrollLeft += r.left - s.left - (s.width - r.width) / 2;
  }
  function reveal(id) {
    const x = $(`#x-${id}`);
    x.focus({ preventScroll: true });
    x.closest('.card').scrollIntoView({ block: 'start' });
  }

  function openDialog(title, body) {
    dialog.innerHTML = `<header><h2 id="dialog-title">${title}</h2><button class="quiet" data-act="close">閉じる</button></header>${body}`;
    dialog.showModal();
  }

  function addCards(cards, view) {
    if (dialog.open) dialog.close();
    const { id, view: before } = ticket;
    if (view) ticket.view = view;
    if (!cards.length) { save(); viewTicket(); return toast('カードはそろっているので、全体図だけ切り替えました'); }
    const added = new Set(cards.map(c => c.id));
    if (cards.length === 1) TF.insertCard(ticket, cards[0]); else { ticket.cards.push(...cards); TF.attach(ticket); }
    save(); viewTicket();
    reveal(cards[0].id);
    if (cards.length > 1) toast(`${cards.length}枚のカードを並べました`, () => change(id, t => { t.view = before; t.cards = t.cards.filter(c => !added.has(c.id) || TF.filled(c.text)); }));
  }

  // ---- 書き出し ----
  // 埋め込み表示では保存できる拡張子が限られるので、中身が同じで開ける形に替える
  const formats = {
    pdf: { name: 'PDF', about: '共有や印刷に。図とカードの全文', ext: 'pdf', short: true, make: TF.toPdf },
    html: { name: 'HTML', about: 'ブラウザで開ける1つのファイル', ext: 'html', short: true, make: TF.toHtml },
    drawio: { name: 'draw.io', about: '図を後から編集したいときに', ext: embedded ? 'drawio.svg' : 'drawio', make: embedded ? TF.toDrawioSvg : TF.toDrawio },
    mermaid: { name: 'Mermaid', about: 'GitHubやNotionに貼る図のコード', ext: embedded ? 'md' : 'mmd', make: embedded ? TF.toMermaidMd : TF.toMermaid },
  };
  async function saveFile(filename, data) {
    if (embedded) {
      const downloads = await window.claude.use?.('downloads');
      if (!downloads) throw new Error('この画面ではファイルを保存できません。ブラウザで開き直してください');
      try { await downloads.save({ filename, data }); return true; } catch (e) {
        if (e.code === 'declined') return false;
        throw new Error(e.code === 'rate_limited' ? '保存の確認画面が開いています。少し待ってからやり直してください' : 'この画面ではファイルを保存できませんでした');
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'text/plain;charset=utf-8' }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return true;
  }
  let exporting = false;
  async function exportAs(key) {
    if (exporting) return;
    exporting = true;
    const f = formats[key], t = ticket;
    dialog.close();
    try {
      toast(`${f.name}を作っています`);
      const saved = await saveFile(`${TF.fileName(t)}.${f.ext}`, await f.make(t, TF.measure(t, f.short)));
      toast(saved ? `${f.name}を書き出しました` : '保存を取りやめました');
    } catch (e) { toast(e.message || '書き出せませんでした'); } finally { exporting = false; }
  }

  const actions = {
    'export-menu': () => openDialog('書き出す', `<ul class="templates">${Object.entries(formats).map(([k, f]) => `<li><button data-export="${k}"><b>${f.name}</b><span class="sub">${f.about}</span></button></li>`).join('')}</ul><p style="margin-top:14px"><button class="quiet" data-act="copy-mermaid">Mermaidのコードをコピー</button></p>`),
    'copy-mermaid'() { dialog.close(); copy(TF.toMermaid(ticket, TF.measure(ticket)), 'Mermaidのコードをコピーしました'); },
    add: () => openDialog('カードを追加', TF.groups.map(g => `<h3>${esc(g.name)}</h3><div class="types">${g.types.map(t => `<button data-type="${t.id}">${esc(t.name)}</button>`).join('')}</div>`).join('')),
    template: () => openDialog('テンプレートを追加', `<p class="sub" style="margin-bottom:14px">今あるカードは残し、足りないカードだけを加えます。</p>${templateList()}`),
    close: () => dialog.close(),
    done() { const { id } = ticket; ticket.doneAt = new Date().toISOString(); if (!save()) return; go('#start'); toast('完了にしました', () => { change(id, t => { t.doneAt = ''; }); if (!ticket) viewList(); }); },
    reopen() { ticket.doneAt = ''; save(); viewTicket(); },
    copy: () => copy(TF.toMarkdown(ticket), 'コピーしました。チケットのコメントに貼り付けられます'),
    delete() { const t = ticket; store.remove(t.id); ticket = null; go('#start'); toast('削除しました', () => { store.put(t); if (!ticket) viewList(); }); },
    'copy-all': () => copy(store.exportJson(), '全チケットのデータをコピーしました'),
    export() {
      const d = new Date(), a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([store.exportJson()], { type: 'application/json' }));
      a.download = `思考の型-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    import: () => $('#file').click(),
    paste: () => runImport($('#paste').value),
  };

  document.addEventListener('click', ev => {
    if (ev.target === dialog) return dialog.close();
    const d = ev.target.closest('button')?.dataset;
    if (!d) return;
    if (d.child) {
      const p = ticket.cards.find(c => c.id === d.child);
      addCards([{ ...TF.newCard(TF.childType(p)), parent: p.id }]);
    } else if (d.export) exportAs(d.export);
    else if (d.node) reveal(d.node);
    else if (d.template) addCards(TF.missingCards(ticket, TF.templates.find(t => t.id === d.template)), d.template);
    else if (d.type) addCards([TF.newCard(d.type)]);
    else if (d.del) {
      const i = ticket.cards.findIndex(c => c.id === d.del), [gone] = ticket.cards.splice(i, 1), { id } = ticket;
      save(); viewTicket();
      toast(`「${TF.nameOf(gone)}」を削除しました`, () => change(id, t => t.cards.splice(i, 0, gone)));
    } else if (d.act) actions[d.act]();
  });

  main.addEventListener('submit', ev => {
    ev.preventDefault();
    const title = $('#new-title').value.trim();
    if (!title) return;
    const t = TF.newTicket(title);
    if (save(t)) go(`#t-${t.id}`);
  });
  main.addEventListener('keydown', ev => {
    // 変換を確定するEnterでは送信しない
    if (ev.target.id === 'new-title' && ev.key === 'Enter' && (ev.isComposing || ev.keyCode === 229)) ev.preventDefault();
    if (ev.target.id === 'title' && ev.key === 'Enter' && !ev.isComposing) ev.preventDefault();
    const card = ev.target.classList.contains('grip') && ev.target.closest('.card');
    if (card && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
      ev.preventDefault();
      if (ev.key === 'ArrowUp') card.previousElementSibling?.before(card); else card.nextElementSibling?.after(card);
      saveOrder(); ev.target.focus();
    }
  });

  main.addEventListener('input', ev => {
    const t = ev.target;
    if (t.tagName === 'TEXTAREA' && (t.value || !ev.isComposing)) fit(t);
    if (t.id === 'q') { query = t.value; return paintHits(); }
    if (!ticket || 'parent' in t.dataset) return;
    const card = ticket.cards.find(c => c.id === t.closest('.card')?.dataset.card);
    if (t.id === 'title') ticket.title = t.value;
    else if (t.id === 'ref') { ticket.ref = t.value; const url = TF.link(t.value); $('#open').hidden = !url; $('#open').href = url; }
    else if (card) card[t.tagName === 'TEXTAREA' ? 'text' : 'name'] = t.value;
    else return;
    save();
    if (card) { paintMap(); main.querySelectorAll(`[data-parent] option[value="${card.id}"]`).forEach(o => { o.textContent = optionText(card); }); }
  });
  main.addEventListener('focusin', ev => {
    const id = ev.target.closest('.card')?.dataset.card;
    if (id && id !== active) { active = id; markActive(); }
  });
  main.addEventListener('change', async ev => {
    if (ev.target.id === 'view') { ticket.view = ev.target.value; save(); viewTicket(); return $('#view').focus(); }
    if ('parent' in ev.target.dataset) {
      const id = ev.target.closest('.card').dataset.card;
      ticket.cards.find(c => c.id === id).parent = ev.target.value;
      save(); viewTicket(); return $(`#p-${id}`)?.focus({ preventScroll: true });
    }
    if (ev.target.id === 'file' && ev.target.files[0]) runImport(await ev.target.files[0].text());
  });

  // ---- 並べ替え ----
  function saveOrder() {
    const order = [...main.querySelectorAll('.card')].map(x => x.dataset.card);
    if (order.every((id, i) => ticket.cards[i].id === id)) return;
    ticket.cards.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    save(); paintMap(); paintNumbers();
    main.querySelectorAll('[data-parent] option').forEach(o => { const p = ticket.cards.find(c => c.id === o.value); if (p) o.textContent = optionText(p); });
  }
  main.addEventListener('pointerdown', ev => {
    const card = ev.button === 0 && ev.target.classList.contains('grip') && ev.target.closest('.card');
    if (!card) return;
    const stop = new AbortController(), opt = { signal: stop.signal };
    card.classList.add('drag');
    window.addEventListener('pointermove', e => {
      if (e.pointerId !== ev.pointerId) return;
      const prev = card.previousElementSibling, next = card.nextElementSibling;
      const mid = x => { const r = x.getBoundingClientRect(); return r.top + r.height / 2; };
      if (prev && e.clientY < mid(prev)) prev.before(card);
      else if (next && e.clientY > mid(next)) next.after(card);
      if (e.clientY < 60) window.scrollBy(0, -14); else if (e.clientY > innerHeight - 60) window.scrollBy(0, 14);
    }, opt);
    const end = e => { if (e.pointerId !== ev.pointerId) return; stop.abort(); card.classList.remove('drag'); if (card.isConnected) saveOrder(); };
    window.addEventListener('pointerup', end, opt);
    window.addEventListener('pointercancel', end, opt);
  });

  // ---- 画面の切り替え ----
  function route() {
    if (dialog.open) dialog.close();
    const id = /^[te]-([a-z0-9]+)$/i.exec(location.hash.slice(1))?.[1];
    ticket = id ? store.get(id) : null;
    if (ticket) viewTicket(); else { viewList(); if (id) toast('このチケットは見つかりませんでした'); }
    window.scrollTo(0, 0);
  }
  const go = h => { if (location.hash === h) route(); else location.hash = h; };

  window.addEventListener('hashchange', route);
  let width = innerWidth;
  window.addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; main.querySelectorAll('textarea').forEach(fit); } });
  // 別タブでの変更を反映する。同じチケットを両方で開いている場合は、後から保存した内容に合わせる
  window.addEventListener('storage', ev => {
    if (ev.key && !ev.key.startsWith(TF.PREFIX)) return;
    if (!ticket) { if ($('#hits')) paintHits(); return; }
    if (ev.key !== TF.PREFIX + ticket.id) return;
    const t = store.get(ticket.id);
    if (t) { ticket = t; viewTicket(); toast('別のタブでの変更を反映しました'); } else { go('#start'); toast('このチケットは別のタブで削除されました'); }
  });

  try { const n = store.migrate(); if (n) toast(`以前の記録${n}件を、カード形式に移しました`); } catch { warn('以前の記録を移せませんでした。元のデータは残っています。'); }
  route();
})();
