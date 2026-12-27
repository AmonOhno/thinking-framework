// 画面に依存しないロジック: 記録の整形、保存、集計、Markdown出力。
(() => {
  const TF = globalThis.TF;
  const PREFIX = 'thinking-framework:entry:';
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const str = v => (typeof v === 'string' ? v : '');
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const validId = v => typeof v === 'string' && /^[a-z0-9]{1,40}$/i.test(v);
  const date = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : '');

  const newEntry = (fw, now = new Date()) => {
    const at = now.toISOString();
    return normalize({ id: uid(), fw, createdAt: at, updatedAt: at });
  };

  // 保存データや読み込んだファイルを信用せず、定義にある項目だけの正しい形にする。扱えなければ null。
  function normalize(raw) {
    const fw = isObj(raw) && TF.framework(raw.fw);
    if (!fw || !validId(raw.id)) return null;
    const src = isObj(raw.data) ? raw.data : {};
    const data = {};
    const itemKeys = {};
    for (const f of fw.steps.flatMap(s => s.fields)) {
      if (f.type === 'text') data[f.k] = str(src[f.k]);
      if (f.type === 'items') (itemKeys[f.k] ||= []).push(...f.fields);
    }
    for (const [k, cols] of Object.entries(itemKeys)) {
      const list = (Array.isArray(src[k]) ? src[k] : []).filter(isObj);
      data[k] = (list.length ? list : [{}]).map(it => {
        const out = { id: validId(it.id) ? it.id : uid() };
        for (const c of cols) out[c.k] = c.options && !c.options.includes(it[c.k]) ? '' : str(it[c.k]);
        return out;
      });
    }
    for (const f of fw.steps.flatMap(s => s.fields).filter(f => f.type === 'matrix')) {
      const from = isObj(src[f.k]) ? src[f.k] : {};
      data[f.k] = {};
      for (const r of data[f.rows]) for (const c of data[f.cols]) {
        const n = isObj(from[r.id]) ? Number(from[r.id][c.id]) : 0;
        if (n >= 1 && n <= 5) (data[f.k][r.id] ||= {})[c.id] = Math.round(n);
      }
    }
    const createdAt = date(raw.createdAt) || new Date().toISOString();
    return {
      id: raw.id, fw: fw.id, title: str(raw.title), lesson: str(raw.lesson),
      createdAt, updatedAt: date(raw.updatedAt) || createdAt, doneAt: date(raw.doneAt), data,
    };
  }

  const filled = v => str(v).trim() !== '';
  const stepFilled = (e, step) => step.fields.some(f => {
    if (f.type === 'text') return filled(e.data[f.k]);
    if (f.type === 'items') return e.data[f.k].some(it => f.fields.some(c => filled(it[c.k])));
    return Object.values(e.data[f.k]).some(row => Object.keys(row).length);
  });
  const isBlank = e => !filled(e.title) && !TF.framework(e.fw).steps.some(s => stepFilled(e, s));
  const titleOf = e => e.title.trim() || '無題の記録';

  // 採点表。重み未設定は1として数え、名前のない行と列は除く。
  function matrix(e, f) {
    const cols = e.data[f.cols].filter(c => filled(c.name));
    const max = cols.reduce((s, c) => s + 5 * (Number(c.weight) || 1), 0);
    const rows = e.data[f.rows].filter(r => filled(r.name)).map(r => {
      const scores = cols.map(c => e.data[f.k][r.id]?.[c.id] || 0);
      return { id: r.id, name: r.name, scores, total: scores.reduce((s, n, i) => s + n * (Number(cols[i].weight) || 1), 0), complete: scores.every(Boolean) };
    });
    return { cols, rows, max };
  }

  // 全体表示とMarkdownの共通の中間表現
  function blocks(e, step) {
    return step.fields.flatMap(f => {
      if (f.type === 'text') return filled(e.data[f.k]) ? [{ label: step.fields.length > 1 ? f.label : '', text: e.data[f.k].trim() }] : [];
      if (f.type === 'items') {
        return e.data[f.k].flatMap((it, i) => {
          const cols = f.fields.filter(c => filled(it[c.k]));
          if (!cols.length) return [];
          const single = f.fields.length === 1;
          const head = `${f.noun}${i + 1}` + (f.head && filled(it[f.head]) ? `：${it[f.head].trim()}` : '');
          return [{ head, rows: cols.map(c => [single ? '' : c.label, it[c.k].trim()]) }];
        });
      }
      const m = matrix(e, f);
      return stepFilled(e, step) && m.rows.length && m.cols.length ? [{ table: m }] : [];
    });
  }

  function toMarkdown(e) {
    const fw = TF.framework(e.fw);
    const cell = s => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
    const out = [`# ${titleOf(e)}`, `${fw.name} / ${dayLabel(e.doneAt || e.updatedAt)}${e.doneAt ? ' 完了' : ' 進行中'}`];
    for (const step of fw.steps) {
      out.push(`## ${step.title}`);
      const bs = blocks(e, step);
      if (!bs.length) out.push('(未記入)');
      for (const b of bs) {
        if (b.table) {
          const { cols, rows, max } = b.table;
          out.push([
            `| 選択肢 | ${cols.map(c => `${cell(c.name)}(×${c.weight || 1})`).join(' | ')} | 合計(満点${max}) |`,
            `|${' --- |'.repeat(cols.length + 2)}`,
            ...rows.map(r => `| ${cell(r.name)} | ${r.scores.map(n => n || '-').join(' | ')} | ${r.total} |`),
          ].join('\n'));
        } else if (b.head) {
          out.push(`### ${b.head.replace(/\s*\n\s*/g, ' ')}`);
          for (const [label, v] of b.rows) out.push(label ? `**${label}**\n${v}` : v);
        } else out.push(b.label ? `**${b.label}**\n${b.text}` : b.text);
      }
    }
    if (filled(e.lesson)) out.push('## 今回の学び', e.lesson.trim());
    return out.join('\n\n') + '\n';
  }

  // 日付は端末の現地時間で扱う。週は月曜始まり。
  const dayLabel = iso => { const d = new Date(iso); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };
  const weekStart = (d, back = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) - 7 * back);

  function stats(entries, now = new Date(), span = 8) {
    const done = entries.filter(e => e.doneAt);
    const inWeek = back => { const a = weekStart(now, back), b = weekStart(now, back - 1); return done.filter(e => { const d = new Date(e.doneAt); return d >= a && d < b; }).length; };
    const weeks = Array.from({ length: span }, (_, i) => span - 1 - i).map(back => ({ start: weekStart(now, back), count: inWeek(back) }));
    // 今週まだ完了がなくても、先週まで続いていれば途切れた扱いにしない
    let streak = 0;
    for (let b = inWeek(0) ? 0 : 1; inWeek(b); b++) streak++;
    const verdicts = { 支持: 0, 棄却: 0, 保留: 0, 未検証: 0 };
    for (const e of entries) if (e.fw === 'hypothesis') for (const h of e.data.hypotheses) if (filled(h.claim)) verdicts[h.verdict || '未検証']++;
    const use = TF.frameworks.map(fw => ({ fw, count: done.filter(e => e.fw === fw.id).length }));
    return { done: done.length, weeks, streak, verdicts, use };
  }

  // 1記録を1キーに保存するので、複数タブで別々の記録を編集しても上書きし合わない。
  function createStore(storage) {
    const all = () => {
      const out = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key.startsWith(PREFIX)) continue;
        try { const e = normalize(JSON.parse(storage.getItem(key))); if (e) out.push(e); } catch { /* 壊れた記録は飛ばす(消さない) */ }
      }
      return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    };
    const get = id => { try { return normalize(JSON.parse(storage.getItem(PREFIX + id))); } catch { return null; } };
    const put = e => storage.setItem(PREFIX + e.id, JSON.stringify(e));
    const remove = id => storage.removeItem(PREFIX + id);
    const exportJson = () => JSON.stringify({ app: 'thinking-framework', version: 1, entries: all() }, null, 2);
    // 同じ記録があるときは更新日時の新しい方を残す
    const importJson = json => {
      const raw = JSON.parse(json);
      if (!isObj(raw) || raw.app !== 'thinking-framework' || !Array.isArray(raw.entries)) throw new Error('このアプリのバックアップではありません');
      const n = { added: 0, updated: 0, kept: 0, invalid: 0 };
      for (const r of raw.entries) {
        const e = normalize(r);
        if (!e) { n.invalid++; continue; }
        const old = get(e.id);
        if (old && Date.parse(old.updatedAt) >= Date.parse(e.updatedAt)) { n.kept++; continue; }
        put(e);
        n[old ? 'updated' : 'added']++;
      }
      return n;
    };
    return { all, get, put, remove, exportJson, importJson };
  }

  Object.assign(TF, { PREFIX, uid, newEntry, normalize, filled, stepFilled, isBlank, titleOf, matrix, blocks, toMarkdown, dayLabel, weekStart, stats, createStore });
})();
