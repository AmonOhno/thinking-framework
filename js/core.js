// 画面に依存しないロジック: チケットの整形、テンプレート、保存、Markdown出力。
(() => {
  const TF = globalThis.TF;
  const PREFIX = 'thinking-framework:ticket:';
  const OLD = 'thinking-framework:entry:';
  const ARCHIVE = 'thinking-framework:v1:'; // 変換済みの旧データの控え
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const str = v => (typeof v === 'string' ? v : '');
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const validId = v => typeof v === 'string' && /^[a-z0-9]{1,40}$/i.test(v);
  const date = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : '');
  const filled = v => str(v).trim() !== '';

  const newCard = type => ({ id: uid(), type, name: TF.types[type].name, text: '' });

  // 保存データや読み込んだファイルを信用せず、正しい形にそろえる。扱えなければ null。
  function normalize(raw) {
    if (!isObj(raw) || !validId(raw.id) || !Array.isArray(raw.cards)) return null;
    const seen = new Set();
    const cards = raw.cards.filter(isObj).map(c => {
      const type = Object.hasOwn(TF.types, str(c.type)) ? c.type : 'memo';
      const id = validId(c.id) && !seen.has(c.id) ? c.id : uid();
      seen.add(id);
      return { id, type, name: typeof c.name === 'string' ? c.name : TF.types[type].name, text: str(c.text) };
    });
    const createdAt = date(raw.createdAt) || new Date().toISOString();
    return { id: raw.id, title: str(raw.title), ref: str(raw.ref), view: TF.templates.some(t => t.id === raw.view) || raw.view === 'flow' ? raw.view : '', createdAt, updatedAt: date(raw.updatedAt) || createdAt, doneAt: date(raw.doneAt), cards };
  }
  const newTicket = title => normalize({ id: uid(), title, cards: [] });

  // すでにある種類のカードは使い回し、足りない分だけを返す
  function missingCards(ticket, template) {
    const have = ticket.cards.map(c => c.type);
    return template.cards.filter(t => { const i = have.indexOf(t); if (i < 0) return true; have.splice(i, 1); return false; }).map(newCard);
  }

  const titleOf = t => t.title.trim() || '無題のチケット';
  const nameOf = c => c.name.trim() || TF.types[c.type].name;
  const link = ref => (/^https?:\/\/\S+$/i.test(ref.trim()) ? ref.trim() : '');

  // 未記入のカードは出力しない
  const toMarkdown = t => [
    `# ${titleOf(t)}`, t.ref.trim(),
    ...t.cards.filter(c => filled(c.text)).map(c => `## ${nameOf(c)}\n\n${c.text.trim()}`),
  ].filter(Boolean).join('\n\n') + '\n';

  // 1チケットを1キーに保存するので、複数タブで別々のチケットを編集しても上書きし合わない。
  function createStore(storage) {
    const read = key => { try { return JSON.parse(storage.getItem(key)); } catch { return null; } };
    const keys = p => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(k => k.startsWith(p));
    const all = () => keys(PREFIX).map(k => normalize(read(k))).filter(Boolean).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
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

    const exportJson = () => JSON.stringify({ app: 'thinking-framework', version: 2, tickets: all() }, null, 2);
    // 同じチケットがあるときは更新日時の新しい方を残す
    const importJson = json => {
      const raw = JSON.parse(json);
      const list = isObj(raw) && raw.app === 'thinking-framework' && (Array.isArray(raw.tickets) ? raw.tickets : Array.isArray(raw.entries) && raw.entries.map(TF.fromLegacy));
      if (!list) throw new Error('このアプリのバックアップではありません');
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
    return { all, get, put, remove, migrate, exportJson, importJson };
  }

  Object.assign(TF, { PREFIX, OLD, newCard, newTicket, normalize, missingCards, filled, titleOf, nameOf, link, toMarkdown, createStore });
})();
