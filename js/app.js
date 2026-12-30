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
  const store = TF.createStore(storage, () => sync?.touch());
  // フォルダへの自動保存。対応していないブラウザと埋め込み表示では使えない
  const sync = !embedded && 'showDirectoryPicker' in window && TF.createSync({
    store, onState: paintSync, onMerge: merged,
    pick: () => window.showDirectoryPicker({ id: 'thinking-framework', mode: 'readwrite' }),
  });

  let ticket = null; // 開いているチケット
  let query = '';
  const PREFS = 'thinking-framework:prefs';
  const prefs = (() => { try { return { sort: 'updated', asc: false, folder: '', ...JSON.parse(storage.getItem(PREFS)) }; } catch { return { sort: 'updated', asc: false, folder: '' }; } })();
  const setPrefs = p => { Object.assign(prefs, p); try { storage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* 表示の好みなので、保存できなくても続ける */ } };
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
  const SORTS = { updated: ['最終更新', '新しい順', '古い順'], created: ['作成日', '新しい順', '古い順'], name: ['名前', '逆順', '五十音・ABC順'] };
  const day = iso => { const d = new Date(iso); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };
  const folderOf = (t, list) => list.find(f => f.id === t.folder);
  // 選択中のフォルダ。'' はすべて、'none' は未分類
  const inFolder = (t, list) => !prefs.folder || (prefs.folder === 'none' ? !folderOf(t, list) : t.folder === prefs.folder);
  const rows = (list, folders) => `<ul class="tickets">${list.map(t => {
    const f = !prefs.folder && folderOf(t, folders);
    const sub = [f && f.name, t.ref.trim(), prefs.sort === 'created' ? `${day(t.createdAt)} 作成` : `${day(t.updatedAt)} 更新`].filter(Boolean).join('・');
    return `<li><a href="#t-${t.id}" data-ticket="${t.id}" draggable="false"><b>${esc(TF.titleOf(t))}</b><span class="sub">${esc(sub)}</span></a></li>`;
  }).join('')}</ul>`;

  function viewList() {
    const folders = store.folders();
    if (prefs.folder && prefs.folder !== 'none' && !folders.some(f => f.id === prefs.folder)) setPrefs({ folder: '' });
    main.className = '';
    main.innerHTML = `<h1>チケット</h1>
      <div id="keep" class="keep" hidden></div>
      <form class="new" id="new"><input id="new-title" placeholder="いま取り組むチケット名" aria-label="チケット名" autocomplete="off" required><button class="solid">作る</button></form>
      <div id="folders" class="folders" role="group" aria-label="フォルダ"></div>
      <div class="tools"><input id="q" type="search" placeholder="探す" aria-label="チケットを探す" value="${esc(query)}">
        <select id="sort" aria-label="並べ替えの基準">${Object.entries(SORTS).map(([k, [name]]) => `<option value="${k}"${k === prefs.sort ? ' selected' : ''}>${name}</option>`).join('')}</select><button id="dir" data-act="direction"></button></div>
      <div id="hits"></div>
      <details id="backup"><summary>データの保存と移行</summary><h2>自動保存</h2><div id="autosave"></div>
        <h2>控えと移行</h2><p class="sub">別の端末やブラウザへ移すときは、移行元で${embedded ? 'データをコピー' : 'ファイルに保存（またはコピー）'}し、移行先で読み込みます。今あるチケットは消えません。同じチケットがあれば、新しい方が残ります。</p>
        <div class="row">${embedded ? '' : '<button data-act="export">ファイルに保存</button>'}<button data-act="copy-all">データをコピー</button><button data-act="import">ファイルから読み込む</button><input id="file" type="file" accept=".json,application/json" hidden></div>
        <textarea id="paste" rows="2" placeholder="コピーしたデータをここに貼り付け" aria-label="コピーしたデータ"></textarea><button data-act="paste">貼り付けたデータを読み込む</button></details>`;
    paintHits(); paintKeep();
  }
  function paintHits() {
    const folders = store.folders(), all = store.all();
    const norm = s => s.normalize('NFKC').toLowerCase(), q = norm(query.trim());
    const count = id => all.filter(t => !t.doneAt && (id === 'none' ? !folderOf(t, folders) : !id || t.folder === id)).length;
    const chip = (id, name) => `<button data-folder="${id}" aria-pressed="${prefs.folder === id}">${esc(name)} <span class="sub">${count(id)}</span></button>`;
    $('#folders').innerHTML = `${folders.length ? chip('', 'すべて') + folders.map(f => chip(f.id, f.name)).join('') + chip('none', '未分類') : ''}<button class="quiet" data-act="folder-new">＋フォルダ</button>${folders.some(f => f.id === prefs.folder) ? '<span class="manage"><button class="quiet" data-act="folder-rename">フォルダ名を変更</button><button class="quiet" data-act="folder-delete">フォルダを削除</button></span>' : ''}`;
    $('#dir').textContent = SORTS[prefs.sort][prefs.asc ? 2 : 1];
    const hits = TF.sortTickets(all.filter(t => inFolder(t, folders) && (!q || norm(TF.toMarkdown(t)).includes(q))), prefs.sort, prefs.asc);
    const open = hits.filter(t => !t.doneAt), done = hits.filter(t => t.doneAt);
    $('#hits').innerHTML = (open.length ? rows(open, folders) : `<p class="sub">${q ? '進行中のチケットには見つかりません。' : '進行中のチケットはありません。'}</p>`)
      + (done.length ? `<details${q ? ' open' : ''}><summary>完了 ${done.length}件</summary>${rows(done, folders)}</details>` : '');
  }

  // ---- 自動保存 ----
  const time = d => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  function paintSync() {
    const bar = $('#sync'), s = sync.state;
    bar.hidden = !['paused', 'error'].includes(s);
    bar.classList.toggle('warn', s === 'error');
    bar.innerHTML = s === 'paused' ? `<span>フォルダ「${esc(sync.folder)}」への自動保存を再開しますか？</span><button data-sync="resume">再開する</button>`
      : s === 'error' ? `<span>${esc(sync.message)}。書いた内容はこのブラウザの中に残っています。</span><button data-sync="retry">やり直す</button><button data-sync="connect">保存先を選び直す</button>` : '';
    paintKeep();
  }
  // 一覧画面の案内と、保存先の表示
  function paintKeep() {
    const tip = $('#keep'), box = $('#autosave');
    if (!tip) return;
    const s = sync ? sync.state : 'none', list = store.all(), week = 7 * 864e5;
    const old = !sync && !embedded && list.length && Date.now() - Math.max(Date.parse(prefs.backupAt || 0), Math.min(...list.map(t => Date.parse(t.createdAt)))) > week;
    tip.innerHTML = s === 'off' && list.length && !prefs.later ? '<p>チケットは、このブラウザの中だけにあります。パソコンのフォルダにも自動保存しておくと、履歴を消しても残ります。</p><div class="row"><button class="solid" data-sync="connect">保存先を選ぶ</button><button class="quiet" data-sync="later">あとで</button></div>'
      : old ? '<p>1週間以上、控えを取っていません。履歴を消すとチケットも消えるので、ファイルに保存しておくと安心です。</p><div class="row"><button class="solid" data-act="export">ファイルに保存</button></div>' : '';
    tip.hidden = !tip.innerHTML;
    box.innerHTML = embedded ? '<p class="sub">チケットは、このブラウザの中だけに保存されます。</p>'
      : !sync ? '<p class="sub">このブラウザは、フォルダへの自動保存に対応していません。パソコンのChromeかEdgeで使えます。チケットはこのブラウザの中だけにあるので、ときどき下のボタンで控えを取ってください。</p>'
      : s === 'off' ? '<p class="sub">選んだフォルダに、書くたびに自動で保存します。履歴を消しても、同じフォルダを選び直せば元に戻ります。前に使ったフォルダを選ぶと、中のチケットを読み込みます。</p><button data-sync="connect">保存先を選ぶ</button><p class="sub">デスクトップやドキュメントそのものは選べないことがあります。その中に新しいフォルダを作って選んでください。</p>'
      : `<p>${s === 'on' ? `フォルダ「${esc(sync.folder)}」の「${sync.FILE}」に自動保存しています（${time(sync.savedAt)} 保存）` : s === 'paused' ? `フォルダ「${esc(sync.folder)}」への自動保存は止まっています` : esc(sync.message)}</p><div class="row">${s === 'paused' ? '<button data-sync="resume">再開する</button>' : ''}<button data-sync="connect">保存先を変える</button><button class="quiet" data-sync="disconnect">自動保存をやめる</button></div>`;
  }
  // ファイルのほうが新しかったとき、画面に反映する
  function merged(n) {
    if (!ticket) { if ($('#hits')) paintHits(); return; }
    const t = store.get(ticket.id);
    if (!t) { go('#start'); toast('このチケットは別の画面で削除されました'); } else if (t.updatedAt > ticket.updatedAt) { ticket = t; viewTicket(); toast('保存先のファイルにある、新しい内容を反映しました'); }
  }
  const syncActions = {
    async connect() {
      const n = await sync.connect();
      if (n) toast(n.added || n.updated ? `フォルダから${n.added + n.updated}件を読み込み、自動保存を始めました` : `${store.all().length}件のチケットを保存し、自動保存を始めました`);
    },
    async resume() { if (await sync.resume()) toast('自動保存を再開しました'); },
    async retry() { if (!await sync.resume()) paintSync(); },
    async disconnect() { await sync.disconnect(); setPrefs({ later: true }); paintKeep(); toast('自動保存をやめました。保存済みのファイルは残っています'); },
    later() { setPrefs({ later: true }); paintKeep(); },
  };
  document.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-sync]');
    if (!b) return;
    b.disabled = true;
    try { await syncActions[b.dataset.sync](); } catch { toast('このフォルダは使えませんでした。別のフォルダを選んでください'); }
    b.disabled = false;
  });

  // ---- フォルダ ----
  function askName(title, value, done) {
    openDialog(title, `<form class="new"><input id="ask" value="${esc(value)}" aria-label="フォルダ名" placeholder="フォルダ名" autocomplete="off" maxlength="60" required><button class="solid">決定</button></form>`);
    dialog.querySelector('form').onsubmit = ev => {
      ev.preventDefault();
      const name = $('#ask').value.trim();
      if (!name) return;
      dialog.close();
      done(name);
    };
    $('#ask').focus();
  }
  const saveFolders = list => { try { store.putFolders(list); return true; } catch { toast('保存できませんでした。容量不足の可能性があります'); return false; } };
  const newFolder = then => askName('新しいフォルダ', '', name => { const f = { id: TF.uid(), name }; if (saveFolders([...store.folders(), f])) then(f); });
  // フォルダの移動は内容の変更ではないので、更新日時は変えない
  function moveTicket(id, folder) {
    const t = ticket?.id === id ? ticket : store.get(id), before = t?.folder;
    if (!t || before === folder) return;
    const put = to => { const x = ticket?.id === id ? ticket : store.get(id); if (x) { x.folder = to; try { store.put(x); } catch { toast('保存できませんでした'); } } if (!ticket) paintHits(); else if (ticket.id === id) viewTicket(); };
    put(folder);
    toast(folder ? `「${store.folders().find(f => f.id === folder)?.name}」に移しました` : '未分類に移しました', () => put(before));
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
  // カードどうしを自由につなげる図か
  const isTree = () => ['free', 'hypothesis'].includes(ticket.view);
  const parentsOf = c => TF.shown(ticket).cards.find(x => x.id === c.id).parents;
  const cardHtml = c => {
    const t = TF.types[c.type];
    return `<article class="card" data-card="${c.id}"><header>
      <button class="quiet grip" aria-label="${esc(TF.nameOf(c))}を並べ替え（上下キーでも移動）" title="ドラッグで並べ替え">⠿</button>
      <input id="n-${c.id}" value="${esc(c.name)}" placeholder="${esc(t.name)}" aria-label="カードの名前" autocomplete="off"><span class="num sub"></span>
      <button class="quiet" data-del="${c.id}" aria-label="${esc(TF.nameOf(c))}を削除" title="削除">×</button></header><div class="rel">${isTree() ? `<button class="quiet link" data-link="${c.id}"></button>` : ''}${jumpHtml(c)}</div>
      <div class="text"><textarea id="x-${c.id}" rows="2" aria-label="${esc(TF.nameOf(c))}の内容" placeholder="${esc(t.ask + (t.ex ? `\n例：${t.ex}` : ''))}">${esc(c.text)}</textarea><div class="links">${linksHtml(c.text)}</div></div></article>`;
  };
  // 入力欄の上に同じ文章を重ね、URLだけを押せるようにする。書いている間は隠れる
  const linksHtml = text => { const parts = TF.linkify(text); return parts.some(p => p.url) ? parts.map(p => (p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.text)}</a>` : `<span aria-hidden="true">${esc(p.text)}</span>`)).join('') : ''; };
  // 未記入のときは、問いと例が隠れない高さにする
  // 同じ種類が複数あるとき、図と同じ番号をカードにも出す
  const paintNumbers = () => ticket.cards.forEach(c => {
    const same = ticket.cards.filter(x => x.type === c.type);
    main.querySelector(`[data-card="${c.id}"] .num`).textContent = same.length > 1 ? same.indexOf(c) + 1 : '';
    const link = main.querySelector(`[data-link="${c.id}"]`);
    const ps = link && parentsOf(c);
    if (link) link.textContent = ps.length ? `↑ ${ps.map(p => TF.labelOf(ticket, ticket.cards.find(x => x.id === p))).join('、')}` : '↑ つなぐ';
  });
  const fit = t => {
    const v = t.value;
    t.style.height = 'auto';
    if (!v) t.value = t.placeholder;
    t.style.height = `${t.scrollHeight + 2}px`;
    if (!v) t.value = '';
  };

  let shown = '';
  // ---- 別チケットのカードとのつながり ----
  const headOf = c => c.text.trim().split(/[\n：]/)[0].slice(0, 60);
  const hashOf = to => `#t-${to.ticket}${to.card ? `-${to.card}` : ''}`;
  const pathOf = (t, c) => [...new Set([TF.titleOf(t), headOf(c) || TF.labelOf(t, c)])].join(' › ');
  // カードの指定がないもの（以前の版でチケット全体につないだもの）は、先頭のカードにつながっているとみなす
  const cardAt = (t, id) => (id ? t.cards.find(c => c.id === id) : t.cards[0]);
  TF.targetOf = to => {
    const t = to.ticket === ticket?.id ? ticket : store.get(to.ticket), c = t && cardAt(t, to.card);
    return c ? { name: pathOf(t, c), hash: hashOf({ ticket: t.id, card: c.id }) } : { name: t ? '削除されたカード' : '削除されたチケット', missing: true };
  };
  // このチケットのカードに、他のチケットから結ばれているもの。入力のたびに全件を読まないよう、画面を作るときに集める
  let sources = new Map();
  TF.sourcesOf = id => sources.get(id) || [];
  function collectSources() {
    sources = new Map();
    for (const t of store.all()) if (t.id !== ticket.id) for (const c of t.cards) {
      for (const mine of new Set(c.to.filter(x => x.ticket === ticket.id).map(x => cardAt(ticket, x.card)))) {
        if (mine) sources.set(mine.id, [...TF.sourcesOf(mine.id), { name: pathOf(t, c), hash: hashOf({ ticket: t.id, card: c.id }) }]);
      }
    }
  }
  const jumpHtml = c => {
    const from = TF.sourcesOf(c.id).map(x => `<a class="link" href="${x.hash}">← ${esc(x.name)}</a>`).join('');
    const to = c.to.map(TF.targetOf).map((x, i) => `<span class="tie">${x.missing ? `<span class="link sub">→ ${esc(x.name)}</span>` : `<a class="link" href="${x.hash}">→ ${esc(x.name)}</a>`}<button class="quiet" data-untie="${c.id}" data-i="${i}" aria-label="「${esc(x.name)}」とのつながりを外す" title="つながりを外す">×</button></span>`).join('');
    return `${from}${to}<button class="quiet link" data-jump="${c.id}">${to ? '→ 結ぶカードを追加・変更' : '→ 別チケットのカード'}</button>`;
  };
  function setJump(id, to) {
    const c = ticket.cards.find(x => x.id === id), before = c.to, tid = ticket.id;
    const added = to.filter(x => !before.includes(x)), gone = before.filter(x => !to.includes(x));
    if (!added.length && !gone.length) return;
    c.to = to;
    save(); viewTicket();
    const what = list => (list.length > 1 ? `${list.length}枚のカード` : `「${TF.targetOf(list[0]).name}」`);
    toast([added.length && `${what(added)}と結びました`, gone.length && `${what(gone)}とのつながりを外しました`].filter(Boolean).join('。'), () => change(tid, t => { const x = t.cards.find(y => y.id === id); if (x) x.to = before; }));
  }
  // 図の「→ 3枚のカード」「← 3枚のカード」から、行き先を選ぶ
  function goDialog(id, list, sign) {
    const c = ticket.cards.find(x => x.id === id);
    openDialog(`「${esc(headOf(c) || TF.labelOf(ticket, c))}」${sign === '→' ? 'が結んでいる' : 'に結ばれている'}カード`, `<ul class="goes">${list.map(x => `<li>${x.missing ? `<span class="sub">${sign} ${esc(x.name)}</span>` : `<a href="${x.hash}">${sign} ${esc(x.name)}</a>`}</li>`).join('')}</ul>`);
    dialog.querySelector('.goes').onclick = ev => { if (ev.target.closest('a')) dialog.close(); };
  }
  // 同じカードから始まるチケットを新しく作って結び、そこへ移る
  function drillDown(id) {
    const c = ticket.cards.find(x => x.id === id), t = TF.newTicket(headOf(c) || TF.nameOf(c)), from = ticket.id;
    const twin = { ...TF.newCard(c.type), name: c.name, text: c.text, parents: [] };
    Object.assign(t, { folder: ticket.folder, view: 'free', cards: [twin] });
    try { store.put(t); } catch { return toast('保存できませんでした。容量不足の可能性があります'); }
    const before = c.to;
    const link = { ticket: t.id, card: twin.id };
    c.to = [...before, link];
    if (!save()) { c.to = before; store.remove(t.id); return; }
    dialog.close();
    go(hashOf(link));
    // まだ何も書き足していなければ、作ったチケットごと取り消す
    toast('このカードから始まるチケットを作りました', () => {
      const now = store.get(t.id);
      if (now && (now.cards.length !== 1 || now.cards[0].text !== twin.text)) return toast('書き足した内容があるので、チケットは残しました');
      store.remove(t.id);
      const p = store.get(from), x = p?.cards.find(y => y.id === id);
      if (x) { x.to = before; store.put(p); }
      go(hashOf({ ticket: from, card: id }));
    });
  }
  function jumpDialog(id) {
    const c = ticket.cards.find(x => x.id === id), folders = store.folders();
    // 同じフォルダのチケットを先に、それぞれ更新の新しい順に並べる
    const home = folderOf(ticket, folders), near = t => folderOf(t, folders) === home;
    const recent = TF.sortTickets(store.all().filter(t => t.id !== ticket.id && t.cards.length), 'updated', false);
    const list = [...recent.filter(near), ...recent.filter(t => !near(t))];
    openDialog(`「${esc(headOf(c) || TF.labelOf(ticket, c))}」と結ぶカード`, `${list.length ? '<div id="jump-head"></div><input id="jump-q" type="search"><div class="picks" id="jump-list"></div>' : '<p class="sub">カードのある別のチケットが、まだありません。</p>'}
      <div class="row" style="margin-top:18px">${list.length ? '<button class="solid" id="jump-ok"></button>' : ''}<button${list.length ? '' : ' class="solid"'} id="jump-new">このカードから始まるチケットを作る</button></div>`);
    $('#jump-new').onclick = () => drillDown(id);
    if (!list.length) return;
    // 探し直しても選んだものが残るよう、画面とは別に持つ。削除された相手も、外すまでは残す
    const keyOf = (t, x) => `${t}-${x}`, chosen = new Map(c.to.map(to => {
      const t = list.find(x => x.id === to.ticket);
      return [keyOf(to.ticket, (t && cardAt(t, to.card)?.id) || to.card), to];
    }));
    const count = () => { $('#jump-ok').textContent = `決定（${chosen.size}枚）`; };
    const norm = s => s.normalize('NFKC').toLowerCase(), brief = x => x.text.trim().replace(/\s+/g, ' ').slice(0, 50) || '未記入';
    const input = $('#jump-q'), box = $('#jump-list');
    const found = (t, q) => t.cards.filter(x => norm(`${TF.labelOf(t, x)} ${x.text}`).includes(q));
    // 1段目でチケット、2段目でその中のカードを選ぶ。open は開いているチケット
    let open = null, lastQ = '';
    const ticketRow = (t, q) => {
      const n = t.cards.filter(x => chosen.has(keyOf(t.id, x.id))).length, hit = q && !norm(TF.titleOf(t)).includes(q) && found(t, q).length;
      const info = [!near(t) && folderOf(t, folders)?.name, t.doneAt && '完了', hit ? `一致するカード${hit}枚` : `カード${t.cards.length}枚`].filter(Boolean).join('・');
      return `<button data-open="${t.id}"><span><b>${esc(TF.titleOf(t))}</b><small class="sub">${esc(info)}</small></span>${n ? `<em>${n}枚選択中</em>` : ''}<i aria-hidden="true">›</i></button>`;
    };
    const cardRow = ({ card: x, depth, above }, q) => `<label style="--d:${q ? 0 : Math.min(depth, 6)}"><input type="checkbox" data-pick="${x.id}" data-of="${open.id}"${chosen.has(keyOf(open.id, x.id)) ? ' checked' : ''}><span>${esc(brief(x))}<small class="sub">${esc([TF.labelOf(open, x), q && above.slice(-2).map(brief).join(' › ')].filter(Boolean).join('・'))}</small></span></label>`;
    const paint = () => {
      const q = norm(input.value.trim());
      if (open) {
        const hits = new Set(found(open, q).map(x => x.id)), rows = TF.outline(open).filter(r => hits.has(r.card.id));
        box.innerHTML = rows.length ? `<div class="outline">${rows.map(r => cardRow(r, q)).join('')}</div>` : '<p class="sub">見つかりません。</p>';
        return;
      }
      const hits = list.filter(t => !q || norm(TF.titleOf(t)).includes(q) || found(t, q).length);
      const group = (name, l) => (l.length ? `${folders.length ? `<h3>${esc(name)}</h3>` : ''}${l.map(t => ticketRow(t, q)).join('')}` : '');
      box.innerHTML = group(home ? `同じフォルダ（${home.name}）` : '未分類', hits.filter(near)) + group('そのほか', hits.filter(t => !near(t))) || '<p class="sub">見つかりません。</p>';
    };
    const show = t => {
      const from = open;
      // カードの内容で見つけたチケットは、絞り込んだまま開く。戻ると、元の検索語に戻る
      if (t) { lastQ = input.value; if (norm(TF.titleOf(t)).includes(norm(lastQ.trim()))) input.value = ''; } else input.value = lastQ;
      open = t;
      $('#jump-head').innerHTML = t ? `<button class="quiet" id="jump-back">← チケットを選び直す</button><h3>${esc(TF.titleOf(t))}</h3>` : '<p class="sub">まずチケットを選び、次に結ぶカードを選びます。いくつでも選べます。</p>';
      input.placeholder = t ? 'このチケットのカードを探す' : 'チケット名やカードの内容で探す';
      input.setAttribute('aria-label', input.placeholder);
      paint();
      dialog.scrollTop = 0;
      if (t) { $('#jump-back').onclick = () => show(null); $('#jump-back').focus(); }
      else if (from) box.querySelector(`[data-open="${from.id}"]`)?.focus();
    };
    show(null); count();
    input.oninput = paint;
    box.onclick = ev => { const b = ev.target.closest('[data-open]'); if (b) show(list.find(t => t.id === b.dataset.open)); };
    $('#jump-list').onchange = ev => {
      const { pick, of } = ev.target.dataset, key = keyOf(of, pick);
      if (ev.target.checked) chosen.set(key, c.to.find(x => keyOf(x.ticket, x.card) === key) || { ticket: of, card: pick }); else chosen.delete(key);
      count();
    };
    $('#jump-ok').onclick = () => { dialog.close(); setJump(id, [...chosen.values()]); };
  }

  function viewTicket() {
    const url = TF.refUrl(ticket.ref), folders = store.folders();
    const keep = shown === ticket.id && { y: window.scrollY, x: $('#scroll')?.scrollLeft, top: $('#scroll')?.scrollTop };
    shown = ticket.id;
    collectSources();
    main.className = ticket.cards.length ? 'wide-main' : '';
    main.innerHTML = `<a href="#start" class="sub">← チケット一覧</a>
      <textarea id="title" class="title" rows="1" placeholder="チケット名" aria-label="チケット名">${esc(ticket.title)}</textarea>
      <div class="ref"><input id="ref" value="${esc(ticket.ref)}" placeholder="チケット番号やURL（任意）" aria-label="チケット番号やURL" autocomplete="off"><a id="open" href="${esc(url)}" target="_blank" rel="noopener noreferrer"${url ? '' : ' hidden'}>開く</a><select id="folder" aria-label="フォルダ"><option value="">未分類</option>${folders.map(f => `<option value="${f.id}"${f.id === ticket.folder ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}<option value="+">新しいフォルダ…</option></select></div>
      ${ticket.cards.length
        ? `<div class="work"><section class="map" aria-label="全体図"><header><label for="view" class="sub">全体図</label><select id="view"><option value="free">フリー</option>${TF.templates.map(t => `<option value="${t.id}"${t.id === ticket.view ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select><span class="sub hint"><span>ドラッグ</span><span>長押し</span>でつなぎ替え</span></header><div id="scroll"><div id="canvas"></div></div></section>
          <div><div class="sort"><span class="sub">並べ替え</span><button class="quiet" data-sort="level">階層順</button><button class="quiet" data-sort="branch">枝順</button></div><div id="cards">${ticket.cards.map(cardHtml).join('')}</div><div class="row add"><button class="solid" data-act="add">カードを追加</button><button data-act="template">テンプレートを追加</button></div></div></div>`
        : `<section class="start"><h2>どう考える？</h2><p class="sub">選ぶとカードが並びます。後から自由に増減できます。</p>${templateList()}<p style="margin-top:14px"><button class="quiet" data-act="add">カードを1枚ずつ選ぶ</button></p></section>`}
      <div class="row foot"><button data-act="${ticket.doneAt ? 'reopen' : 'done'}">${ticket.doneAt ? '進行中に戻す' : '完了にする'}</button>${ticket.cards.length ? '<button data-act="export-menu">書き出す</button>' : ''}<button data-act="copy">文章としてコピー</button><button class="quiet" data-act="delete">チケットを削除</button></div>`;
    main.querySelectorAll('textarea').forEach(fit);
    paintNumbers();
    mapSize.disconnect();
    if ($('#scroll')) mapSize.observe($('#scroll'));
    paintMap();
    if (keep) { $('#scroll')?.scrollTo(keep.x || 0, keep.top || 0); window.scrollTo(0, keep.y); }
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
    TF.arrange(canvas, ticket);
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
    delete dialog.dataset.parent;
    if (!dialog.open) dialog.showModal();
  }

  const templateOf = id => TF.templates.find(t => t.id === id);
  function addCards(cards, { base, parent } = {}) {
    if (dialog.open) dialog.close();
    const { id } = ticket, before = TF.snapshot(ticket);
    // 自由につなぎ替えた図は、テンプレートを足しても形を変えない
    if (base) {
      if (!cards.length || !ticket.cards.length || ticket.view !== 'free') ticket.view = TF.viewFor(base);
      ticket.base = base;
      if (!cards.length) { save(); viewTicket(); return toast('カードはそろっているので、全体図だけ切り替えました', () => change(id, t => TF.restore(t, before))); }
    }
    const added = new Set(cards.map(c => c.id));
    TF.addCards(ticket, cards, parent);
    save(); viewTicket();
    reveal(cards[0].id);
    if (cards.length > 1) toast(`${cards.length}枚のカードを並べました`, () => change(id, t => { t.cards = t.cards.filter(c => !added.has(c.id) || TF.filled(c.text)); for (const c of t.cards) c.parents = c.parents.filter(p => t.cards.some(x => x.id === p)); TF.restore(t, before); }));
  }

  // ---- つなぎ替え ----
  function relink(id, parents) {
    const before = TF.snapshot(ticket), tid = ticket.id, was = ticket.view;
    TF.setParents(ticket, id, parents);
    const formed = ticket.view !== was;
    active = id;
    save(); viewTicket();
    toast(`${parents.length ? 'つなぎ替えました' : 'つながりを外しました'}${formed ? '（図はフリーに切り替わります）' : ''}`, () => change(tid, t => TF.restore(t, before)));
  }
  function linkDialog(id) {
    const c = ticket.cards.find(x => x.id === id), above = parentsOf(c), below = TF.descendants(TF.shown(ticket), id);
    const text = x => `${TF.labelOf(ticket, x)}${TF.filled(x.text) ? `：${x.text.trim().replace(/\s+/g, ' ').slice(0, 50)}` : ''}`;
    openDialog(`「${esc(TF.labelOf(ticket, c))}」の上につなぐカード`, `<p class="sub">複数選ぶと、枝がこのカードに合流します。</p><ul class="checks">${ticket.cards.filter(x => x !== c && !below.has(x.id)).map(x => `<li><label><input type="checkbox" value="${x.id}"${above.includes(x.id) ? ' checked' : ''}><span>${esc(text(x))}</span></label></li>`).join('')}</ul><button class="solid" id="link-ok">決定</button>`);
    $('#link-ok').onclick = () => { const ids = [...dialog.querySelectorAll('input:checked')].map(x => x.value); dialog.close(); relink(id, ids); };
  }

  // ドラッグの共通処理。hit は指している相手を { el, ok, id } で返す。タッチは長押しで始める
  let dragging = false;
  function startDrag(ev, label, hit, drop) {
    const stop = new AbortController(), opt = { signal: stop.signal }, touch = ev.pointerType === 'touch';
    let ghost, target, timer, tick, panning = false, last = { x: ev.clientX, y: ev.clientY };
    // カードの上では画面のスクロールをブラウザに任せず、ここで動かす。任せると、指が少し揺れただけでドラッグが打ち切られる
    const pan = touch && ev.target.closest('.node') && $('#scroll');
    const mark = t => {
      if (target?.el !== t?.el || target?.ok !== t?.ok) { target?.el.classList.remove('drop', 'nodrop'); t?.el.classList.add(t.ok ? 'drop' : 'nodrop'); }
      target = t;
    };
    const move = (x, y) => {
      ghost.style.translate = touch ? `calc(${x}px - 50%) ${y - 64}px` : `${x + 12}px ${y + 12}px`; // 指で隠れないよう上に出す
      mark(hit(document.elementFromPoint(x, y)));
    };
    // 端へ動かしている間は図を送る
    const autoScroll = () => {
      const { x, y } = last, box = $('#scroll');
      if (!box) return;
      const b = box.getBoundingClientRect();
      if (x < b.left || x > b.right || y < b.top - 30 || y > b.bottom + 30) return;
      const toward = (now, from, lo, hi) => (now < lo + 30 && now < from - 12 ? -8 : now > hi - 30 && now > from + 12 ? 8 : 0);
      box.scrollBy(toward(x, ev.clientX, b.left, b.right), toward(y, ev.clientY, b.top, b.bottom));
      move(x, y);
    };
    const begin = () => {
      dragging = true;
      ghost = Object.assign(document.createElement('div'), { className: 'ghost', textContent: label });
      document.body.append(ghost);
      document.documentElement.classList.add('dragging');
      if (touch) navigator.vibrate?.(15);
      move(last.x, last.y);
      tick = setInterval(autoScroll, 30);
    };
    const end = () => {
      clearTimeout(timer); clearInterval(tick); stop.abort(); mark(null); ghost?.remove();
      document.documentElement.classList.remove('dragging');
      if (dragging) setTimeout(() => { dragging = false; }, touch ? 80 : 0); // 直後の click を無視するため、少し遅らせる
    };
    if (touch) timer = setTimeout(begin, 300);
    window.addEventListener('pointermove', e => {
      if (e.pointerId !== ev.pointerId) return;
      const before = last;
      last = { x: e.clientX, y: e.clientY };
      if (!dragging && !panning && Math.hypot(last.x - ev.clientX, last.y - ev.clientY) > (touch ? 12 : 6)) {
        if (!touch) begin();
        else if (pan) { clearTimeout(timer); panning = true; } else return end();
      }
      if (dragging) return move(last.x, last.y);
      if (!panning) return;
      const dy = before.y - last.y, top = pan.scrollTop;
      pan.scrollBy(before.x - last.x, dy);
      window.scrollBy(0, dy - (pan.scrollTop - top));
    }, opt);
    window.addEventListener('pointerup', e => { if (e.pointerId !== ev.pointerId) return; const t = dragging && target; if (panning) dragging = true; end(); if (t?.ok) drop(t.id); }, opt);
    window.addEventListener('pointercancel', e => { if (e.pointerId === ev.pointerId) end(); }, opt);
    window.addEventListener('contextmenu', e => { if (touch) e.preventDefault(); }, opt);
    window.addEventListener('keydown', e => { if (e.key === 'Escape') end(); }, opt);
  }
  // 指が触れた後に登録しても効かないブラウザがあるので、常に登録しておく
  window.addEventListener('touchmove', e => { if (dragging && e.cancelable) e.preventDefault(); }, { passive: false });
  window.addEventListener('click', ev => { if (dragging) { ev.preventDefault(); ev.stopPropagation(); } }, true);
  main.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    const node = ev.target.closest('#canvas .node'), row = ev.target.closest('[data-ticket]');
    if (node) {
      const id = node.dataset.node, seen = TF.shown(ticket), c = seen.cards.find(x => x.id === id);
      startDrag(ev, TF.labelOf(seen, c), el => {
        const n = el?.closest('#canvas .node');
        if (n) return { el: n, id: n.dataset.node, ok: TF.canLink(seen, id, n.dataset.node) };
        const box = el?.closest('#scroll');
        return box && { el: box, id: '', ok: c.parents.length > 0 };
      }, to => relink(id, to ? [to] : []));
    } else if (row && store.folders().length) {
      startDrag(ev, row.querySelector('b').textContent, el => { const f = el?.closest('[data-folder]'); return f && { el: f, id: f.dataset.folder, ok: f.dataset.folder !== '' }; }, f => moveTicket(row.dataset.ticket, f === 'none' ? '' : f));
    }
  });

  // ---- 書き出し ----
  // 埋め込み表示では保存できる拡張子が限られるので、中身が同じで開ける形に替える
  const formats = {
    pdf: { name: 'PDF', about: '共有や印刷に。図とカードの全文', ext: 'pdf',  make: TF.toPdf },
    html: { name: 'HTML', about: 'ブラウザで開ける1つのファイル', ext: 'html',  make: TF.toHtml },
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
      const saved = await saveFile(`${TF.fileName(t)}.${f.ext}`, await f.make(t, TF.measure(t)));
      toast(saved ? `${f.name}を書き出しました` : '保存を取りやめました');
    } catch (e) { toast(e.message || '書き出せませんでした'); } finally { exporting = false; }
  }

  const actions = {
    direction() { setPrefs({ asc: !prefs.asc }); paintHits(); },
    'folder-new': () => newFolder(f => { setPrefs({ folder: f.id }); paintHits(); }),
    'folder-rename'() { const list = store.folders(), f = list.find(x => x.id === prefs.folder); askName('フォルダ名を変更', f.name, name => { f.name = name; if (saveFolders(list)) paintHits(); }); },
    // フォルダだけを消し、中のチケットは未分類として残す
    'folder-delete'() { const list = store.folders(), id = prefs.folder; if (!saveFolders(list.filter(f => f.id !== id))) return; setPrefs({ folder: '' }); paintHits(); toast('フォルダを削除しました。チケットは未分類に残っています', () => { if (saveFolders(list)) { setPrefs({ folder: id }); if (!ticket) paintHits(); } }); },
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
      setPrefs({ backupAt: d.toISOString() }); paintKeep();
    },
    import: () => $('#file').click(),
    paste: () => runImport($('#paste').value),
  };

  document.addEventListener('click', ev => {
    if (ev.target === dialog) return dialog.close();
    const d = ev.target.closest('button')?.dataset;
    if (!d) return;
    if (d.child) {
      if (d.kind) addCards([TF.newCard(d.kind)], { parent: d.child });
      else { actions.add(); dialog.dataset.parent = d.child; }
    } else if (d.export) exportAs(d.export);
    else if (d.node) {
      const mark = ev.target.closest('.to'), { to } = ticket.cards.find(c => c.id === d.node), from = TF.sourcesOf(d.node);
      const back = mark?.matches('.from'), list = !mark ? [] : back ? from : to.map(TF.targetOf);
      if (!list.length) reveal(d.node); else if (list.length > 1) goDialog(d.node, list, back ? '←' : '→'); else if (list[0].missing) jumpDialog(d.node); else go(list[0].hash);
    } else if (d.jump) jumpDialog(d.jump);
    else if (d.untie) setJump(d.untie, ticket.cards.find(c => c.id === d.untie).to.filter((_, i) => i !== Number(d.i)));
    else if (d.link) linkDialog(d.link);
    else if ('folder' in d) { setPrefs({ folder: d.folder }); paintHits(); }
    else if (d.sort) {
      const { id } = ticket, before = ticket.cards.map(c => c.id);
      TF.sortCards(ticket, d.sort);
      save(); viewTicket();
      toast(d.sort === 'level' ? '階層順に並べ替えました' : '枝順に並べ替えました', () => change(id, t => { const rank = c => { const i = before.indexOf(c.id); return i < 0 ? before.length : i; }; t.cards.sort((a, b) => rank(a) - rank(b)); }));
    } else if (d.template) addCards(TF.missingCards(ticket, templateOf(d.template)), { base: d.template });
    else if (d.type) addCards([TF.newCard(d.type)], { parent: dialog.dataset.parent });
    else if (d.del) {
      const i = ticket.cards.findIndex(c => c.id === d.del), gone = ticket.cards[i], { id } = ticket, before = TF.snapshot(ticket);
      TF.removeCard(ticket, d.del);
      save(); viewTicket();
      toast(`「${TF.nameOf(gone)}」を削除しました`, () => change(id, t => { t.cards.splice(i, 0, gone); TF.restore(t, before); }));
    } else if (d.act) actions[d.act]();
  });

  main.addEventListener('submit', ev => {
    ev.preventDefault();
    if (ev.target.id !== 'new') return;
    const title = $('#new-title').value.trim();
    if (!title) return;
    const t = TF.newTicket(title);
    if (prefs.folder && prefs.folder !== 'none') t.folder = prefs.folder;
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
    if (!ticket || t.tagName === 'SELECT') return;
    const card = ticket.cards.find(c => c.id === t.closest('.card')?.dataset.card);
    if (t.id === 'title') ticket.title = t.value;
    else if (t.id === 'ref') { ticket.ref = t.value; const url = TF.refUrl(t.value); $('#open').hidden = !url; $('#open').href = url; }
    else if (card) card[t.tagName === 'TEXTAREA' ? 'text' : 'name'] = t.value;
    else return;
    save();
    if (card) { paintMap(); paintNumbers(); if (t.tagName === 'TEXTAREA') t.nextElementSibling.innerHTML = linksHtml(t.value); }
  });
  main.addEventListener('focusin', ev => {
    const id = ev.target.closest('.card')?.dataset.card;
    if (id && id !== active) { active = id; markActive(); }
  });
  main.addEventListener('change', async ev => {
    const v = ev.target.value;
    if (ev.target.id === 'view') { ticket.view = v; save(); viewTicket(); return $('#view').focus(); }
    if (ev.target.id === 'folder') {
      const { id } = ticket;
      if (v !== '+') return moveTicket(id, v);
      ev.target.value = store.folders().some(f => f.id === ticket.folder) ? ticket.folder : '';
      return newFolder(f => moveTicket(id, f.id));
    }
    if (ev.target.id === 'sort') { setPrefs({ sort: v, asc: v === 'name' }); return paintHits(); }
    if (ev.target.id === 'file' && ev.target.files[0]) runImport(await ev.target.files[0].text());
  });

  // ---- 並べ替え ----
  function saveOrder() {
    const order = [...main.querySelectorAll('.card')].map(x => x.dataset.card);
    if (order.every((id, i) => ticket.cards[i].id === id)) return;
    ticket.cards.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    save(); paintMap(); paintNumbers();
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
    const [, id, card] = /^[te]-([a-z0-9]+)(?:-([a-z0-9]+))?$/i.exec(location.hash.slice(1)) || [];
    ticket = id ? store.get(id) : null;
    shown = '';
    if (ticket) viewTicket(); else { viewList(); if (id) toast('このチケットは見つかりませんでした'); }
    window.scrollTo(0, 0);
    // カードを指すリンクなら、そのカードを示す。すぐ書き始めるとは限らないので、入力欄は開かない
    active = ticket?.cards.some(c => c.id === card) ? card : '';
    if (active) { markActive(); const el = $(`[data-card="${active}"]`); el.classList.add('hit'); el.scrollIntoView({ block: 'start' }); }
  }
  const go = h => { if (location.hash === h) route(); else location.hash = h; };

  window.addEventListener('hashchange', route);
  let width = innerWidth;
  window.addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; main.querySelectorAll('textarea').forEach(fit); } });
  // 別タブでの変更を反映する。同じチケットを両方で開いている場合は、後から保存した内容に合わせる
  window.addEventListener('storage', ev => {
    if (ev.key && !ev.key.startsWith(TF.PREFIX) && ev.key !== TF.FOLDERS) return;
    if (!ticket) { if ($('#hits')) paintHits(); return; }
    if (ev.key !== TF.PREFIX + ticket.id) return;
    const t = store.get(ticket.id);
    if (t) { ticket = t; viewTicket(); toast('別のタブでの変更を反映しました'); } else { go('#start'); toast('このチケットは別のタブで削除されました'); }
  });

  try { const n = store.migrate(); if (n) toast(`以前の記録${n}件を、カード形式に移しました`); } catch { warn('以前の記録を移せませんでした。元のデータは残っています。'); }
  route();
  if (sync) {
    sync.start();
    // 閉じる前に書き終え、戻ってきたときは別の端末での変更を取り込む
    document.addEventListener('visibilitychange', () => { if (document.hidden) sync.flush(); else if (sync.state === 'on') sync.touch(); });
  }
})();
