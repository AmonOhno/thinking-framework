// 画面に依存しないロジック: チケットの整形、テンプレート、保存、Markdown出力。
(() => {
  const TF = globalThis.TF;
  const PREFIX = 'thinking-framework:ticket:';
  const FOLDERS = 'thinking-framework:folders';
  const OLD = 'thinking-framework:entry:';
  const ARCHIVE = 'thinking-framework:v1:'; // 変換済みの旧データの控え
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const str = v => (typeof v === 'string' ? v : '');
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const validId = v => typeof v === 'string' && /^[a-z0-9]{1,40}$/i.test(v);
  const date = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : '');
  const filled = v => str(v).trim() !== '';

  const newCard = type => ({ id: uid(), type, name: TF.types[type].name, text: '', parents: null });

  // 型ごとの専用の図。それ以外は自由な形（free）で描く
  const FORMS = TF.templates.map(t => t.id);
  const viewFor = id => (FORMS.includes(id) ? id : 'free');

  // 保存データや読み込んだファイルを信用せず、正しい形にそろえる。扱えなければ null。
  function normalize(raw) {
    if (!isObj(raw) || !validId(raw.id) || !Array.isArray(raw.cards)) return null;
    const seen = new Set();
    const cards = raw.cards.filter(isObj).map(c => {
      const type = Object.hasOwn(TF.types, str(c.type)) ? c.type : 'memo';
      const id = validId(c.id) && !seen.has(c.id) ? c.id : uid();
      seen.add(id);
      return { id, type, name: typeof c.name === 'string' ? c.name : TF.types[type].name, text: str(c.text), parents: Array.isArray(c.parents) ? c.parents.filter(validId) : null };
    });
    const createdAt = date(raw.createdAt) || new Date().toISOString();
    const isTemplate = v => TF.templates.some(t => t.id === v);
    const t = { id: raw.id, title: str(raw.title), ref: str(raw.ref), folder: validId(raw.folder) ? raw.folder : '', base: isTemplate(raw.base) ? raw.base : '', view: viewFor(raw.view), createdAt, updatedAt: date(raw.updatedAt) || createdAt, doneAt: date(raw.doneAt), cards };
    // つながりを持たない以前の形式は、図の型と親の指定から起こす
    if (cards.some(c => !c.parents)) {
      if (raw.view === 'flow') cards.forEach((c, i) => { c.parents = i ? [cards[i - 1].id] : []; });
      else {
        t.base ||= isTemplate(raw.view) ? raw.view : TF.guess(cards);
        t.view = raw.view === 'free' ? 'free' : viewFor(t.base);
        const old = new Map(raw.cards.filter(isObj).map(c => [c.id, c.parent]));
        for (const c of cards) if (!c.parents && validId(old.get(c.id))) c.parents = [old.get(c.id)];
        TF.link(t);
      }
    }
    return TF.clean(t);
  }
  const newTicket = title => normalize({ id: uid(), title, cards: [] });

  // すでにある種類のカードは使い回し、足りない分だけを返す
  function missingCards(ticket, template) {
    const have = ticket.cards.map(c => c.type);
    return template.cards.filter(t => { const i = have.indexOf(t); if (i < 0) return true; have.splice(i, 1); return false; }).map(newCard);
  }

  const titleOf = t => t.title.trim() || '無題のチケット';
  const nameOf = c => c.name.trim() || TF.types[c.type].name;
  // 同じ種類が複数あれば番号をつける
  const labelOf = (t, c) => { const same = t.cards.filter(x => x.type === c.type); return nameOf(c) + (same.length > 1 ? ` ${same.indexOf(c) + 1}` : ''); };
  // 文章にしたとき、どの枝の話か分かるようにする
  const headingOf = (t, c) => {
    const ps = ['free', 'hypothesis'].includes(t.view) ? TF.shown(t).cards.find(x => x.id === c.id).parents : [];
    const p = ps.length === 1 && t.cards.find(x => x.id === ps[0]);
    return labelOf(t, c) + (p && p.type !== c.type && t.cards.filter(x => x.type === p.type).length > 1 ? `（${labelOf(t, p)}について）` : '');
  };
  // 文章をURLとそれ以外に分ける。末尾の句読点や閉じかっこはURLに含めない
  function linkify(text) {
    const out = [];
    let end = 0;
    for (const m of text.matchAll(/https?:\/\/[^\s<>"'`「」『』（）【】、。，]+/gi)) {
      let url = m[0].replace(/[.,;:!?\]}]+$/, '');
      while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1);
      if (!/^https?:\/\/./i.test(url)) continue;
      if (m.index > end) out.push({ text: text.slice(end, m.index) });
      out.push({ text: url, url });
      end = m.index + url.length;
    }
    if (end < text.length) out.push({ text: text.slice(end) });
    return out;
  }
  const refUrl = ref => (/^https?:\/\/\S+$/i.test(ref.trim()) ? ref.trim() : '');

  // 未記入のカードは出力しない
  const toMarkdown = t => [
    `# ${titleOf(t)}`, t.ref.trim(),
    ...t.cards.filter(c => filled(c.text)).map(c => `## ${headingOf(t, c)}\n\n${c.text.trim()}`),
  ].filter(Boolean).join('\n\n') + '\n';

  // 1チケットを1キーに保存するので、複数タブで別々のチケットを編集しても上書きし合わない。
  function createStore(storage) {
    const read = key => { try { return JSON.parse(storage.getItem(key)); } catch { return null; } };
    const keys = p => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(k => k.startsWith(p));
    const all = () => keys(PREFIX).map(k => normalize(read(k))).filter(Boolean);
    const get = id => normalize(read(PREFIX + id));
    const put = t => storage.setItem(PREFIX + t.id, JSON.stringify(t));
    const remove = id => storage.removeItem(PREFIX + id);

    // 旧データは変換して保存できたものだけ控えに移す。変換できないものは触らない
    const migrate = () => {
      let n = 0;
      for (const key of keys(OLD)) {
        const raw = storage.getItem(key), t = normalize(TF.fromLegacy(read(key)));
        if (!t) continue;
        if (!get(t.id)) { put(t); n++; }
        storage.removeItem(key);
        try { storage.setItem(ARCHIVE + t.id, raw); } catch { /* 控えは容量があるときだけ */ }
      }
      return n;
    };

    const folders = () => { const v = read(FOLDERS); return (Array.isArray(v) ? v : []).filter(f => isObj(f) && validId(f.id) && filled(f.name)).map(f => ({ id: f.id, name: f.name.trim() })); };
    const putFolders = list => storage.setItem(FOLDERS, JSON.stringify(list));

    const exportJson = () => JSON.stringify({ app: 'thinking-framework', version: 3, folders: folders(), tickets: all() }, null, 2);
    // 同じチケットがあるときは更新日時の新しい方を残す
    const importJson = json => {
      const raw = JSON.parse(json);
      const list = isObj(raw) && raw.app === 'thinking-framework' && (Array.isArray(raw.tickets) ? raw.tickets : Array.isArray(raw.entries) && raw.entries.map(TF.fromLegacy));
      if (!list) throw new Error('このアプリのバックアップではありません');
      const mine = folders(), extra = (Array.isArray(raw.folders) ? raw.folders : []).filter(f => isObj(f) && validId(f.id) && filled(f.name) && !mine.some(x => x.id === f.id));
      if (extra.length) putFolders([...mine, ...extra.map(f => ({ id: f.id, name: f.name.trim() }))]);
      const n = { added: 0, updated: 0, kept: 0, invalid: 0 };
      for (const r of list) {
        const t = normalize(r);
        if (!t) { n.invalid++; continue; }
        const old = get(t.id);
        if (old && Date.parse(old.updatedAt) >= Date.parse(t.updatedAt)) { n.kept++; continue; }
        put(t);
        n[old ? 'updated' : 'added']++;
      }
      return n;
    };
    return { all, get, put, remove, migrate, folders, putFolders, exportJson, importJson };
  }

  // key: updated / created / name。asc は古い順、名前では あ→ん の順
  const collator = new Intl.Collator('ja', { numeric: true });
  const sortTickets = (list, key, asc) => [...list].sort((a, b) => (key === 'name' ? collator.compare(titleOf(a), titleOf(b)) : Date.parse(a[`${key}At`]) - Date.parse(b[`${key}At`])) * (asc ? 1 : -1));

  Object.assign(TF, { PREFIX, FOLDERS, OLD, FORMS, uid, viewFor, newCard, newTicket, normalize, missingCards, labelOf, headingOf, linkify, sortTickets, filled, titleOf, nameOf, refUrl, toMarkdown, createStore });
})();
