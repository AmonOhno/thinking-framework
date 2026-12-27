// 画面。入力中は再描画しない(日本語変換が途切れるため)。項目の増減や移動のときだけ描き直す。
(() => {
  const TF = globalThis.TF;
  const $ = s => document.querySelector(s);
  const main = $('#main');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const embedded = !!window.claude; // 埋め込み表示ではファイルのダウンロードができない
  const GUIDE_FADE = 3; // この回数完了した型は、ヒントを閉じた状態で始める

  const warn = msg => { $('#warn').textContent = msg; $('#warn').hidden = !msg; };
  const storage = (() => {
    try { const s = window.localStorage; s.setItem('tf:test', '1'); s.removeItem('tf:test'); return s; } catch {
      const m = new Map();
      warn('このブラウザでは保存できない設定になっています。閉じる前に、入力内容をコピーしてください。');
      return { get length() { return m.size; }, key: i => [...m.keys()][i], getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
    }
  })();
  const store = TF.createStore(storage);

  let entry = null; // 編集中の記録
  let step = 0; // steps.length なら全体表示
  let filter = { q: '', fw: '', state: '' };
  let toastTimer;

  function toast(msg, undo) {
    clearTimeout(toastTimer);
    const el = $('#toast');
    el.replaceChildren(Object.assign(document.createElement('span'), { textContent: msg }));
    if (undo) el.append(Object.assign(document.createElement('button'), { textContent: '元に戻す', onclick: () => { el.hidden = true; undo(); } }));
    el.hidden = false;
    toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 9000 : 3500);
  }

  function save() {
    const label = $('#saved');
    if (TF.isBlank(entry) && !store.get(entry.id)) return; // 開いただけの空の記録は残さない
    entry.updatedAt = new Date().toISOString();
    try { store.put(entry); warn(''); if (label) label.textContent = '保存しました'; } catch {
      warn('保存できませんでした。容量不足の可能性があります。入力内容をコピーしてから、不要な記録を削除してください。');
      if (label) label.textContent = '未保存';
    }
  }

  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg); } catch {
      const t = Object.assign(document.createElement('textarea'), { value: text });
      document.body.append(t); t.select();
      const ok = document.execCommand('copy'); t.remove();
      toast(ok ? msg : 'コピーできませんでした');
    }
  }

  // ---- 始める ----
  const progress = e => { const s = TF.framework(e.fw).steps; return Math.round(100 * s.filter(x => TF.stepFilled(e, x)).length / s.length); };
  const entryLink = e => `<a href="#e-${esc(e.id)}"><b>${esc(TF.titleOf(e))}</b><span class="sub">${esc(TF.framework(e.fw).name)}・${e.doneAt ? `${TF.dayLabel(e.doneAt)} 完了` : `${TF.dayLabel(e.updatedAt)} 更新`}</span>${e.doneAt ? '' : `<div class="bar" role="img" aria-label="${progress(e)}%記入済み"><i style="width:${progress(e)}%"></i></div>`}</a>`;

  function viewStart() {
    const all = store.all();
    const open = all.filter(e => !e.doneAt);
    const last = all.find(e => e.doneAt && TF.filled(e.lesson));
    const s = TF.stats(all);
    main.innerHTML = `<div class="home">
      <section class="choose"><h1>いま、何を考えたい？</h1>
        <ul>${TF.frameworks.map(f => `<li><button data-new="${f.id}"><b>${esc(f.when)}</b><span class="name">${esc(f.name)}</span><small>${esc(f.desc)}</small></button></li>`).join('')}</ul>
      </section>
      <div class="side">
        <section><h2>考えている途中</h2>${open.length
          ? `<ul class="list">${open.slice(0, 5).map(e => `<li>${entryLink(e)}</li>`).join('')}</ul>${open.length > 5 ? '<p><a href="#records">すべての記録を見る</a></p>' : ''}`
          : '<p class="note">途中の記録はありません。当てはまる状況を選ぶと、問いに答えながら書き始められます。初めてなら、3つの問いで終わる「空・雨・傘」が手軽です。</p>'}</section>
        <section><h2>今週</h2><p>${s.weeks.at(-1).count ? `${s.weeks.at(-1).count}件を最後まで考えました。` : '完了した記録はまだありません。まず1件、最後まで進めてみましょう。'}${s.streak > 1 ? `${s.streak}週続いています。` : ''}</p></section>
        ${last ? `<section><h2>前回の学び</h2><p class="pre">${esc(last.lesson)}</p><p class="sub"><a href="#e-${esc(last.id)}">${esc(TF.titleOf(last))}</a></p></section>` : ''}
      </div></div>`;
  }

  // ---- 入力 ----
  const picks = (name, attrs, c, value) => `<fieldset class="picks"><legend>${esc(c.label)}</legend>${c.options.map((o, i) => `<label><input type="radio" id="${name}-${i}" name="${name}" value="${esc(o)}" ${attrs}${o === value ? ' checked' : ''}><span>${esc(o)}</span></label>`).join('')}</fieldset>`;
  const area = (id, attrs, label, ph, value, rows) => `<label class="f"><span>${esc(label)}</span><textarea id="${id}" ${attrs} rows="${rows}" placeholder="${esc(ph)}">${esc(value)}</textarea></label>`;

  function fieldHtml(f) {
    const d = entry.data;
    if (f.type === 'text') return area(`f-${f.k}`, `data-k="${f.k}"`, f.label, f.ph, d[f.k], f.rows);
    if (f.type === 'items') {
      const list = f.fixed ? d[f.k].filter(it => TF.filled(it[f.head])) : d[f.k];
      if (!list.length) return `<p class="note">先に「${esc(f.from)}」を記入すると、ここに項目が並びます。</p>`;
      return list.map(it => {
        const n = d[f.k].indexOf(it) + 1;
        const inputs = f.fields.map(c => {
          const id = `f-${f.k}-${it.id}-${c.k}`, attrs = `data-k="${f.k}" data-item="${it.id}" data-c="${c.k}"`;
          return c.options ? picks(id, attrs, c, it[c.k]) : area(id, attrs, c.label, c.ph, it[c.k], 2);
        }).join('');
        return `<div class="item"><header><h2>${esc(f.noun)}${n}${f.fixed ? `：${esc(it[f.head])}` : ''}</h2>${!f.fixed && list.length > 1 ? `<button class="quiet" data-del="${f.k}" data-item="${it.id}" aria-label="${esc(f.noun)}${n}を削除">削除</button>` : ''}</header>${inputs}</div>`;
      }).join('') + (f.fixed ? '' : `<button data-add="${f.k}">${esc(f.noun)}を追加</button>`);
    }
    const m = TF.matrix(entry, f);
    if (!m.rows.length || !m.cols.length) return '<p class="note">先に「選択肢」と「判断基準」を記入すると、採点表ができます。</p>';
    return `<div class="scroll"><table><thead><tr><th>選択肢</th>${m.cols.map(c => `<th>${esc(c.name)}<br><span class="sub">重み${c.weight || 1}</span></th>`).join('')}<th>合計</th></tr></thead><tbody>${m.rows.map(r => `<tr data-row="${r.id}"><th scope="row">${esc(r.name)}</th>${m.cols.map((c, i) => `<td><select id="s-${r.id}-${c.id}" data-k="${f.k}" data-r="${r.id}" data-s="${c.id}" aria-label="${esc(r.name)}の${esc(c.name)}"><option value="">-</option>${[5, 4, 3, 2, 1].map(n => `<option${n === r.scores[i] ? ' selected' : ''}>${n}</option>`).join('')}</select></td>`).join('')}<td class="total"></td></tr>`).join('')}</tbody></table></div><p class="sub">5点が最も良い。満点は${m.max}点です。すべて採点すると、最高点の選択肢に色がつきます。</p>`;
  }

  function paintTotals() {
    const f = TF.framework(entry.fw).steps[step]?.fields.find(x => x.type === 'matrix');
    if (!f) return;
    const { rows } = TF.matrix(entry, f);
    const top = rows.every(r => r.complete) ? Math.max(...rows.map(r => r.total)) : null;
    for (const r of rows) {
      const tr = main.querySelector(`[data-row="${r.id}"]`);
      if (!tr) continue;
      tr.querySelector('.total').textContent = r.total;
      tr.classList.toggle('best', r.total === top);
    }
  }

  const preview = s => { const b = TF.blocks(entry, s)[0]; return b ? (b.text || (b.table ? '採点済み' : b.rows[0][1])).split('\n')[0] : ''; };
  function paintRail() {
    TF.framework(entry.fw).steps.forEach((s, i) => {
      const b = main.querySelector(`[data-step="${i}"]`);
      const ok = TF.stepFilled(entry, s);
      b.classList.toggle('ok', ok);
      b.querySelector('small').textContent = preview(s);
      b.querySelector('.dot').setAttribute('aria-label', ok ? `${i + 1} 記入済み` : `${i + 1} 未記入`);
    });
  }

  const fit = t => { t.style.height = 'auto'; t.style.height = `${t.scrollHeight + 2}px`; };

  function viewEdit(focus) {
    const fw = TF.framework(entry.fw), n = fw.steps.length, s = fw.steps[step];
    main.innerHTML = `<div class="edit">
      <nav class="rail" aria-label="ステップ"><p>${esc(fw.name)}</p><ol>
        ${fw.steps.map((x, i) => `<li><button data-step="${i}"${i === step ? ' aria-current="step"' : ''}><span class="dot" role="img">${i + 1}</span><span>${esc(x.title)}</span><small></small></button></li>`).join('')}
        <li><button data-step="${n}"${step === n ? ' aria-current="step"' : ''}><span></span><span>全体を見る</span></button></li></ol></nav>
      <div class="sheet">
        <div class="row"><input id="title" class="title" value="${esc(entry.title)}" placeholder="テーマ（例：問い合わせを増やす）" aria-label="テーマ" autocomplete="off"><span id="saved" class="sub" role="status">${store.get(entry.id) ? '保存済み' : '入力すると自動で保存'}</span></div>
        ${s ? stepHtml(fw, s) : allHtml(fw)}
      </div></div>`;
    paintRail(); paintTotals();
    main.querySelectorAll('textarea').forEach(fit);
    main.querySelector('.rail [aria-current]').scrollIntoView({ block: 'nearest', inline: 'center' });
    if (focus) { window.scrollTo(0, 0); $('#step-title').focus({ preventScroll: true }); }
  }

  function stepHtml(fw, s) {
    const times = store.all().filter(e => e.fw === fw.id && e.doneAt).length;
    const faded = times >= GUIDE_FADE;
    return `<div class="ask"><p>${esc(s.title)}</p><h1 id="step-title" tabindex="-1">${esc(s.ask)}</h1></div>
      <details class="hint"${faded ? '' : ' open'}><summary>${faded ? `ヒント（${times}回完了したので、まず自力で）` : 'ヒント'}</summary><div>
        <section><h3>書けたら確かめる</h3><ul>${s.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></section>
        <section><h3>記入例</h3><p class="pre">${esc(s.ex)}</p></section></div></details>
      ${s.fields.map(fieldHtml).join('')}
      <div class="steps-nav">${step ? `<button data-step="${step - 1}">戻る</button>` : ''}<button class="main-btn" data-step="${step + 1}">${step + 1 < fw.steps.length ? `次へ：${esc(fw.steps[step + 1].title)}` : '全体を見直す'}</button></div>`;
  }

  function blockHtml(b) {
    if (b.table) return `<div class="b scroll"><table><thead><tr><th>選択肢</th>${b.table.cols.map(c => `<th>${esc(c.name)} ×${c.weight || 1}</th>`).join('')}<th>合計</th></tr></thead><tbody>${b.table.rows.map(r => `<tr><th scope="row">${esc(r.name)}</th>${r.scores.map(x => `<td>${x || '-'}</td>`).join('')}<td class="total">${r.total}</td></tr>`).join('')}</tbody></table></div>`;
    if (b.head) return `<div class="b"><h3>${esc(b.head)}</h3>${b.rows.map(([l, v]) => `<p class="pre">${l ? `<span class="sub">${esc(l)}：</span>` : ''}${esc(v)}</p>`).join('')}</div>`;
    return `<div class="b">${b.label ? `<h3>${esc(b.label)}</h3>` : ''}<p class="pre">${esc(b.text)}</p></div>`;
  }

  function allHtml(fw) {
    const empty = fw.steps.filter(s => !TF.stepFilled(entry, s));
    return `<div class="ask"><h1 id="step-title" tabindex="-1">${entry.doneAt ? '完了した記録' : '最初から最後まで、筋は通っている？'}</h1></div>
      ${empty.length ? `<p class="sub noprint">未記入：${empty.map(s => esc(s.title)).join('、')}</p>` : ''}
      <div class="all">${fw.steps.map((s, i) => `<section><h2>${esc(s.title)}</h2><div>${TF.blocks(entry, s).map(blockHtml).join('') || `<button class="noprint" data-step="${i}">記入する</button>`}</div></section>`).join('')}</div>
      <div class="lesson"><label class="f"><span>今回の学び（任意）</span><textarea id="lesson" rows="2" placeholder="この考え方で、次も使いたいこと。仮説が外れたなら、その理由">${esc(entry.lesson)}</textarea></label>
        <div class="row noprint">${entry.doneAt ? `<span class="grow">${TF.dayLabel(entry.doneAt)}に完了</span><button data-act="reopen">進行中に戻す</button>` : '<button class="main-btn" data-act="done">完了にする</button>'}</div></div>
      <div class="row noprint"><button data-act="copy">文章としてコピー</button>${embedded ? '' : '<button data-act="print">印刷</button>'}<button class="quiet" data-delete="${entry.id}">この記録を削除</button></div>`;
  }

  // ---- 記録 ----
  function viewRecords() {
    main.innerHTML = `<div class="wrap"><h1>記録</h1>
      <div class="filters"><input id="q" type="search" placeholder="記録の中身から探す" aria-label="検索" value="${esc(filter.q)}">
        <select id="ffw" aria-label="フレームワーク"><option value="">すべての型</option>${TF.frameworks.map(f => `<option value="${f.id}"${f.id === filter.fw ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
        <select id="fst" aria-label="状態">${[['', 'すべての状態'], ['open', '進行中'], ['done', '完了']].map(([v, l]) => `<option value="${v}"${v === filter.state ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      <div id="hits"></div>
      <section style="margin-top:44px"><h2>バックアップ</h2><p class="sub">記録はこのブラウザの中だけに保存されます。別の端末へ移すときや、念のための控えに使ってください。</p>
        <div class="row" style="margin-top:12px">${embedded ? '' : '<button data-act="export">ファイルに保存</button>'}<button data-act="copy-all">データをコピー</button><button data-act="import">ファイルから読み込む</button><button data-act="paste">貼り付けて読み込む</button><input id="file" type="file" accept=".json,application/json" hidden></div>
        <div id="paste" hidden style="margin-top:12px"><label class="f"><span>コピーしたデータ</span><textarea id="paste-text" rows="4"></textarea></label><button class="main-btn" data-act="paste-go">読み込む</button></div></section></div>`;
    paintHits();
  }
  function paintHits() {
    const all = store.all(), q = filter.q.trim().normalize('NFKC').toLowerCase();
    const hits = all.filter(e => (!filter.fw || e.fw === filter.fw) && (!filter.state || !!e.doneAt === (filter.state === 'done')) && (!q || TF.toMarkdown(e).normalize('NFKC').toLowerCase().includes(q)));
    $('#hits').innerHTML = hits.length
      ? `<p class="sub">${hits.length}件</p><ul class="list">${hits.map(e => `<li>${entryLink(e)}<button class="quiet" data-delete="${e.id}" aria-label="${esc(TF.titleOf(e))}を削除">削除</button></li>`).join('')}</ul>`
      : `<p class="note">${all.length ? '条件に合う記録はありません。' : 'まだ記録がありません。<a href="#start">考えたいことを選んで始める</a>'}</p>`;
  }
  function runImport(json) {
    try {
      const n = store.importJson(json);
      viewRecords();
      toast(`追加${n.added}件、更新${n.updated}件、変更なし${n.kept}件${n.invalid ? `、読み込めないデータ${n.invalid}件` : ''}`);
    } catch (e) { toast(e instanceof SyntaxError ? 'データの形式が正しくありません' : e.name === 'QuotaExceededError' ? '容量不足で、一部を読み込めませんでした' : e.message); }
  }

  // ---- 振り返り ----
  function viewReview() {
    const all = store.all(), s = TF.stats(all), max = Math.max(1, ...s.weeks.map(w => w.count)), maxUse = Math.max(1, ...s.use.map(u => u.count));
    const judged = s.verdicts.支持 + s.verdicts.棄却, hyps = Object.values(s.verdicts).reduce((a, b) => a + b, 0);
    const lessons = all.filter(e => TF.filled(e.lesson));
    main.innerHTML = `<div class="week"><div class="wrap"><div><h1>${s.streak === 1 ? '最後まで考える習慣が始まりました' : s.streak ? `${s.streak}週続けて、最後まで考えています` : 'まずは今週、1件を最後まで'}</h1><p>完了した記録は合計${s.done}件です。</p></div>
      <ul class="chart" aria-label="週ごとの完了件数">${s.weeks.map(w => `<li><b>${w.count}</b><i style="height:${Math.round(110 * w.count / max)}px"></i>${w.start.getMonth() + 1}/${w.start.getDate()}</li>`).join('')}</ul></div></div>
      <div class="wrap"><div class="cols" style="margin-top:0">
        <section><h2>型ごとの完了回数</h2><ul class="use">${s.use.map(u => `<li><span>${esc(u.fw.name)}</span><div class="bar"><i style="width:${100 * u.count / maxUse}%"></i></div><span>${u.count}</span></li>`).join('')}</ul><p class="sub">${GUIDE_FADE}回完了した型は、ヒントが閉じた状態で始まります。</p></section>
        <section><h2>仮説の結果</h2>${hyps ? `<p>立てた仮説${hyps}件のうち、支持${s.verdicts.支持}件、棄却${s.verdicts.棄却}件、保留${s.verdicts.保留}件、未検証${s.verdicts.未検証}件。</p>${judged >= 5 && !s.verdicts.棄却 ? '<p style="margin-top:10px">棄却が一つもありません。確かめる前から答えが分かっている仮説に偏っていないか、見直してみてください。</p>' : ''}` : '<p class="note">「仮説思考」で仮説を書くと、検証の結果がここにまとまります。</p>'}</section>
      </div>
      <section class="cols" style="display:block"><h2>これまでの学び</h2>${lessons.length ? `<ul class="lessons">${lessons.map(e => `<li><p class="pre">${esc(e.lesson)}</p><p class="sub"><a href="#e-${esc(e.id)}">${esc(TF.titleOf(e))}</a>・${esc(TF.framework(e.fw).name)}</p></li>`).join('')}</ul>` : '<p class="note">記録の最後に「今回の学び」を書くと、ここで読み返せます。</p>'}</section></div>`;
  }

  // ---- 画面の切り替え ----
  function route() {
    const h = location.hash.slice(1);
    const m = /^e-([a-z0-9]+)$/i.exec(h);
    if (m) {
      if (entry?.id !== m[1]) { entry = store.get(m[1]); step = 0; if (entry) step = entry.doneAt ? TF.framework(entry.fw).steps.length : Math.max(0, TF.framework(entry.fw).steps.findIndex(s => !TF.stepFilled(entry, s))); }
      if (entry) viewEdit(); else { viewStart(); toast('この記録は見つかりませんでした'); }
    } else { entry = null; ({ records: viewRecords, review: viewReview }[h] || viewStart)(); }
    const cur = m && entry ? '' : ['records', 'review'].includes(h) ? h : 'start';
    document.querySelectorAll('.top nav a').forEach(a => a.getAttribute('href') === `#${cur}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
    window.scrollTo(0, 0);
  }
  const go = h => { if (location.hash === h) route(); else location.hash = h; };

  function removeEntry(id) {
    const old = store.get(id);
    store.remove(id);
    if (location.hash === '#records') paintHits(); else go('#records');
    if (old) toast('削除しました', () => { store.put(old); if (!entry) route(); });
  }

  const actions = {
    done() { entry.doneAt = new Date().toISOString(); save(); viewEdit(true); toast('完了にしました'); },
    reopen() { entry.doneAt = ''; save(); viewEdit(true); },
    copy: () => copy(TF.toMarkdown(entry), 'コピーしました。チャットや資料に貼り付けられます'),
    print: () => window.print(),
    'copy-all': () => copy(store.exportJson(), '全記録のデータをコピーしました'),
    export() {
      const d = new Date(), a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([store.exportJson()], { type: 'application/json' }));
      a.download = `思考の型-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    import: () => $('#file').click(),
    paste() { $('#paste').hidden = false; $('#paste-text').focus(); },
    'paste-go': () => runImport($('#paste-text').value),
  };

  main.addEventListener('click', ev => {
    const b = ev.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.new) { entry = TF.newEntry(d.new); step = 0; go(`#e-${entry.id}`); }
    else if (d.step) { step = Number(d.step); viewEdit(true); }
    else if (d.add) {
      const id = TF.uid();
      const k = d.add;
      entry.data[k].push(TF.normalize({ ...entry, data: { [k]: [{ id }] } }).data[k][0]);
      save(); viewEdit();
      main.querySelector(`textarea[data-item="${id}"]`).focus();
    } else if (d.del) {
      const list = entry.data[d.del], i = list.findIndex(it => it.id === d.item), [gone] = list.splice(i, 1), target = entry;
      save(); viewEdit();
      toast('削除しました', () => {
        // 別の記録へ移動した後でも、削除した記録に戻す
        const e = entry?.id === target.id ? entry : store.get(target.id);
        if (!e) return;
        e.data[d.del].splice(i, 0, gone);
        if (e === entry) { save(); viewEdit(); } else store.put(e);
      });
    } else if (d.delete) removeEntry(d.delete);
    else if (d.act) actions[d.act]();
  });

  main.addEventListener('input', ev => {
    const t = ev.target, d = t.dataset;
    if (t.tagName === 'TEXTAREA') fit(t);
    if (t.id === 'q') { filter.q = t.value; return paintHits(); }
    if (t.id === 'ffw') { filter.fw = t.value; return paintHits(); }
    if (t.id === 'fst') { filter.state = t.value; return paintHits(); }
    if (!entry) return;
    if (t.id === 'title') entry.title = t.value;
    else if (t.id === 'lesson') entry.lesson = t.value;
    else if (d.s) { const row = entry.data[d.k][d.r] ||= {}; if (t.value) row[d.s] = Number(t.value); else delete row[d.s]; paintTotals(); }
    else if (d.item) entry.data[d.k].find(it => it.id === d.item)[d.c] = t.value;
    else if (d.k) entry.data[d.k] = t.value;
    else return;
    save(); paintRail();
  });

  main.addEventListener('change', async ev => {
    if (ev.target.id !== 'file' || !ev.target.files[0]) return;
    runImport(await ev.target.files[0].text());
  });

  window.addEventListener('hashchange', route);
  // 別タブでの変更を反映する。同じ記録を両方で開いている場合は、後から保存した内容に合わせる
  window.addEventListener('storage', ev => {
    if (ev.key && !ev.key.startsWith(TF.PREFIX)) return;
    if (!entry) { if (!main.contains(document.activeElement)) route(); return; }
    if (ev.key === TF.PREFIX + entry.id) {
      const e = store.get(entry.id);
      if (e) { entry = e; viewEdit(); toast('別のタブでの変更を反映しました'); } else { entry = null; go('#records'); toast('この記録は別のタブで削除されました'); }
    }
  });
  window.claude?.hot?.snapshot?.(() => ({ step, id: entry?.id }));
  const start = d => { route(); if (entry && d?.id === entry.id && d.step <= TF.framework(entry.fw).steps.length) { step = d.step; viewEdit(); } };
  if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data);
})();
