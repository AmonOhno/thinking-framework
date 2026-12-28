// 選んだフォルダの中のファイルへ自動保存する。ブラウザの中のデータが消えても、同じフォルダを選び直せば戻る。
// 書く前に必ずファイルを読んで合わせるので、別のタブや別の端末で書いた内容を消さない。
(() => {
  const TF = globalThis.TF;
  const FILE = '思考の型.json', SPARE = '思考の型_前日まで.json';
  const RW = { mode: 'readwrite' };

  // フォルダの記憶。localStorage には入れられないので IndexedDB に置く
  const handles = () => {
    const run = (mode, f) => new Promise((ok, ng) => {
      const open = indexedDB.open('thinking-framework', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('handles');
      open.onerror = () => ng(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction('handles', mode), q = f(tx.objectStore('handles'));
        tx.oncomplete = () => { db.close(); ok(q.result); };
        tx.onabort = tx.onerror = () => { db.close(); ng(tx.error); };
      };
    });
    return { get: () => run('readonly', s => s.get('folder')), set: h => run('readwrite', s => s.put(h, 'folder')), clear: () => run('readwrite', s => s.delete('folder')) };
  };

  // state: off（未設定） / paused（許可待ち） / on / error
  function createSync({ store, pick, memory = handles(), onState = () => {}, onMerge = () => {}, delay = 700 }) {
    let dir = null, state = 'off', message = '', savedAt = null, timer = null, queue = Promise.resolve();
    const set = (s, m = '') => { state = s; message = m; onState(); };

    async function readFile(name) {
      try { return await (await (await dir.getFileHandle(name)).getFile()).text(); } catch (e) { if (e.name === 'NotFoundError') return ''; throw e; }
    }
    async function writeFile(name, text) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      try { await w.write(text); } catch (e) { await w.abort().catch(() => {}); throw e; }
      await w.close();
    }
    async function pass() {
      if (!dir) return null;
      if (await dir.queryPermission(RW) !== 'granted') { set('paused'); return null; }
      try {
        const before = await readFile(FILE);
        let n = null;
        if (before.trim()) {
          n = store.importJson(before, { sync: true });
          if (n.added || n.updated || n.removed) onMerge(n);
        }
        const now = store.exportJson();
        if (now !== before) {
          // 日付が変わって最初の保存では、直前までの内容を控えに残す
          const day = new Date().toDateString();
          if (before.trim() && savedAt?.toDateString() !== day) {
            const f = await (await dir.getFileHandle(FILE)).getFile();
            if (new Date(f.lastModified).toDateString() !== day) await writeFile(SPARE, before);
          }
          await writeFile(FILE, now);
        }
        savedAt = new Date();
        set('on');
        return n || { added: 0, updated: 0, removed: 0 };
      } catch (e) {
        set('error', e.name === 'NotFoundError' ? '保存先のフォルダが見つかりません' : e instanceof SyntaxError || e.app ? `保存先の「${FILE}」を読めないため、上書きせずに止めています` : e.name === 'QuotaExceededError' ? '容量が足りません' : '保存先のファイルに書き込めません');
        return null;
      }
    }
    // 同時に2つ走らせない。複数のタブの間でも順番を守る
    const lock = f => (globalThis.navigator?.locks ? navigator.locks.request('thinking-framework-file', f) : f());
    const sync = () => { clearTimeout(timer); timer = null; return (queue = queue.then(() => lock(pass)).catch(() => { set('error', '保存先のファイルに書き込めません'); return null; })); };

    return {
      FILE, SPARE, sync,
      get state() { return state; }, get message() { return message; }, get savedAt() { return savedAt; }, get folder() { return dir?.name || ''; },
      async start() {
        try { dir = await memory.get() || null; } catch { dir = null; }
        if (dir) await sync();
      },
      // フォルダを選ぶ。やめたときは null
      async connect() {
        let h;
        try { h = await pick(); } catch (e) { if (e.name === 'AbortError') return null; throw e; }
        dir = h;
        try { await memory.set(h); } catch { /* 覚えられなくても、閉じるまでは保存できる */ }
        return sync();
      },
      async resume() { if (dir && await dir.requestPermission(RW) === 'granted') return sync(); return null; },
      async disconnect() { dir = null; clearTimeout(timer); timer = null; try { await memory.clear(); } catch { /* 次に開いたとき、また外せる */ } set('off'); },
      touch() { if (dir && state !== 'paused') { clearTimeout(timer); timer = setTimeout(sync, delay); } },
      flush() { if (timer) sync(); },
    };
  }
  Object.assign(TF, { createSync });
})();
