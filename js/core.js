// 画面に依存しないロジック: チケットの整形、テンプレート、保存、Markdown出力。
(() => {
  const TF = globalThis.TF;
  const PREFIX = 'thinking-framework:ticket:';
  const FOLDERS = 'thinking-framework:folders';
  const DELETED = 'thinking-framework:deleted', VERSION = 6;
  const OLD = 'thinking-framework:entry:';
  const ARCHIVE = 'thinking-framework:v1:'; // 変換済みの旧データの控え
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const str = v => (typeof v === 'string' ? v : '');
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const validId = v => typeof v === 'string' && /^[a-z0-9]{1,40}$/i.test(v);
  const date = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : '');
  const filled = v => str(v).trim() !== '';

  const newCard = type => ({ id: uid(), type, name: TF.types[type].name, text: '', parents: null, to: [] });
  // card.to は、結んだ相手のカード { ticket, card } の配列。名前と、結ばれている元は、画面側が保存データから引く
  const targetOf = () => null; // to → { name, hash, missing }
  const sourcesOf = () => []; // カードの id → [{ name, hash }]
  const bodyOf = c => [c.text.trim(), ...c.to.map(to => TF.targetOf(to)?.name).filter(Boolean).map(name => `→ ${name}`)].filter(Boolean).join('\n');
  // 版5までは相手が1つだけで、配列ではなかった
  const cleanTo = (to, self) => {
    const list = (Array.isArray(to) ? to : [to]).filter(x => isObj(x) && validId(x.ticket) && x.ticket !== self).map(x => ({ ticket: x.ticket, card: validId(x.card) ? x.card : '' }));
    return list.filter((x, i) => list.findIndex(y => y.ticket === x.ticket && y.card === x.card) === i);
  };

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
      return { id, type, name: typeof c.name === 'string' ? c.name : TF.types[type].name, text: str(c.text), parents: Array.isArray(c.parents) ? c.parents.filter(validId) : null, to: cleanTo(c.to, raw.id) };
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
    ...t.cards.filter(c => bodyOf(c)).map(c => `## ${headingOf(t, c)}\n\n${bodyOf(c)}`),
  ].filter(Boolean).join('\n\n') + '\n';

  // 1チケットを1キーに保存するので、複数タブで別々のチケットを編集しても上書きし合わない。
  function createStore(storage, changed = () => {}) {
    const read = key => { try { return JSON.parse(storage.getItem(key)); } catch { return null; } };
    const keys = p => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(k => k.startsWith(p));
    const all = () => keys(PREFIX).map(k => normalize(read(k))).filter(Boolean);
    const get = id => normalize(read(PREFIX + id));
    // 削除の記録。ファイルと合わせるときに、消したものが戻るのを防ぐ
    const deleted = () => { const v = read(DELETED); return isObj(v) ? Object.fromEntries(Object.entries(v).filter(([id, at]) => validId(id) && date(at))) : {}; };
    const putDeleted = d => storage.setItem(DELETED, JSON.stringify(d));
    const revive = ids => { const d = deleted(), hit = ids.filter(id => d[id]); if (hit.length) { for (const id of hit) delete d[id]; putDeleted(d); } };
    const put = t => {
      const at = deleted()[t.id];
      if (at && at >= t.updatedAt) t.updatedAt = new Date().toISOString(); // 削除より後に戻したことを示す
      storage.setItem(PREFIX + t.id, JSON.stringify(t));
      if (at) revive([t.id]);
      changed();
    };
    const bury = ids => { try { putDeleted({ ...deleted(), ...Object.fromEntries(ids.map(id => [id, new Date().toISOString()])) }); } catch { /* 記録できなくても、削除そのものは済んでいる */ } };
    const remove = id => { storage.removeItem(PREFIX + id); bury([id]); changed(); };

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
    const putFolders = list => {
      const gone = folders().filter(f => !list.some(x => x?.id === f.id)).map(f => f.id);
      storage.setItem(FOLDERS, JSON.stringify(list));
      if (gone.length) bury(gone);
      revive(list.map(f => f?.id).filter(Boolean));
      changed();
    };

    const exportJson = () => JSON.stringify({ app: 'thinking-framework', version: VERSION, folders: folders(), tickets: all().sort((a, b) => (a.id < b.id ? -1 : 1)), deleted: deleted() }, null, 2);
    // 同じチケットがあるときは更新日時の新しい方を残す。
    // sync: 自動保存のファイルと合わせる。削除も反映する（控えの読み込みでは、消したチケットも戻す）
    const importJson = (json, { sync = false } = {}) => {
      const raw = JSON.parse(json);
      const list = isObj(raw) && raw.app === 'thinking-framework' && (Array.isArray(raw.tickets) ? raw.tickets : Array.isArray(raw.entries) && raw.entries.map(TF.fromLegacy));
      const refuse = m => { throw Object.assign(new Error(m), { app: true }); };
      if (!list) refuse('このアプリのデータではありません');
      if (raw.version > VERSION) refuse('新しい版のアプリで保存されたデータです。アプリを最新版にしてから読み込んでください');
      const dead = sync ? deleted() : {}, theirs = sync && isObj(raw.deleted) ? raw.deleted : {};
      const mine = folders(), extra = (Array.isArray(raw.folders) ? raw.folders : []).filter(f => isObj(f) && validId(f.id) && filled(f.name) && !dead[f.id] && !mine.some(x => x.id === f.id));
      if (extra.length) putFolders([...mine, ...extra.map(f => ({ id: f.id, name: f.name.trim() }))]);
      const n = { added: 0, updated: 0, kept: 0, invalid: 0, removed: 0 };
      for (const t of sync ? all() : []) if (date(theirs[t.id]) && theirs[t.id] > t.updatedAt) { storage.removeItem(PREFIX + t.id); dead[t.id] = theirs[t.id]; n.removed++; }
      for (const r of list) {
        const t = normalize(r);
        if (!t) { n.invalid++; continue; }
        if (dead[t.id] > t.updatedAt) continue;
        const old = get(t.id);
        if (old && Date.parse(old.updatedAt) >= Date.parse(t.updatedAt)) { n.kept++; continue; }
        put(t);
        n[old ? 'updated' : 'added']++;
      }
      if (sync) {
        const living = new Set([...all(), ...folders()].map(x => x.id)), d = { ...deleted(), ...dead };
        for (const [id, at] of Object.entries(theirs)) if (validId(id) && date(at) && !living.has(id) && !(d[id] > at)) d[id] = at;
        if (JSON.stringify(d) !== JSON.stringify(deleted())) putDeleted(d);
      }
      return n;
    };
    return { all, get, put, remove, migrate, folders, putFolders, exportJson, importJson };
  }

  // key: updated / created / name。asc は古い順、名前では あ→ん の順
  const collator = new Intl.Collator('ja', { numeric: true });
  const sortTickets = (list, key, asc) => [...list].sort((a, b) => (key === 'name' ? collator.compare(titleOf(a), titleOf(b)) : Date.parse(a[`${key}At`]) - Date.parse(b[`${key}At`])) * (asc ? 1 : -1));

  Object.assign(TF, { PREFIX, FOLDERS, OLD, FORMS, uid, targetOf, sourcesOf, bodyOf, viewFor, newCard, newTicket, normalize, missingCards, labelOf, headingOf, linkify, sortTickets, filled, titleOf, nameOf, refUrl, toMarkdown, createStore });
})();
