/* 저장소 연결: 서버 주소가 있으면 구글 시트, 없으면 이 브라우저(체험 모드) */
window.API = (() => {
  const url = (window.API_URL || '').trim();
  class ApiError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const wait = ms => new Promise(f => setTimeout(f, ms));

  async function remote(action, data = {}, opt = {}) {
    // 한 반이 동시에 접속해도 버티도록, 혼잡할 때만 간격을 늘려 다시 시도합니다.
    for (let i = 0; ; i++) {
      let out;
      try {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 45000);
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, ...data }), signal: ctl.signal, keepalive: !!opt.keepalive });
        clearTimeout(t);
        out = await res.json();
      } catch (e) {
        // 가입 요청은 서버에 닿았는지 알 수 없으므로 자동으로 되풀이하지 않습니다.
        if (i < 2 && action !== 'signup' && !opt.keepalive) { await wait(1000 * 2 ** i + Math.random() * 1000); continue; }
        throw new ApiError('NET', '서버에 연결하지 못했어요. 인터넷을 확인하고 다시 시도해 주세요.');
      }
      if (out.ok) return out;
      if (out.code === 'BUSY' && i < 2) { await wait(1500 * 2 ** i + Math.random() * 1500); continue; }
      throw new ApiError(out.code, out.message);
    }
  }

  const KEY = 'future-train-demo';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { students: {}, logs: [] }; } catch { return { students: {}, logs: [] }; } };
  const keep = db => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { throw new ApiError('FULL', '이 브라우저에 저장할 수 없어요.'); } };
  const hash = async (pw, salt) => {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
    const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, k, 256);
    return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
  };
  const no = (code, message) => { throw new ApiError(code, message); };
  const log = (db, id, events) => { for (const e of events) db.logs.push({ at: new Date(e.at || Date.now()).toISOString(), id, type: e.type, detail: String(e.detail || '').slice(0, 600) }); db.logs = db.logs.slice(-5000); };
  const own = (db, id) => Object.hasOwn(db.students, id) ? db.students[id] : null;
  const me = (db, token) => { const id = String(token).replace(/^S:/, ''), s = own(db, id); return s ? [id, s] : no('EXPIRED', '다시 로그인해 주세요.'); };

  const local = {
    async signup({ id, phone, pw, agree }) {
      id = id.trim();
      if (!/^[가-힣a-zA-Z0-9_]{2,20}$/.test(id) || /^[0-9_]+$/.test(id)) no('BAD', '이름(아이디)은 한글이나 영문을 넣어 2~20자로 적어 주세요. 띄어쓰기는 쓸 수 없어요.');
      const d = phone.replace(/\D/g, '');
      if (!/^0\d{8,10}$/.test(d)) no('BAD', '전화번호를 다시 확인해 주세요. 예: 010-0000-0000');
      if (pw.length < 6) no('BAD', '비밀번호는 6자 이상으로 정해 주세요.');
      if (!agree) no('BAD', '개인정보 수집에 동의해야 가입할 수 있어요.');
      const salt = crypto.randomUUID(), h = await hash(pw, salt), db = load(), now = new Date().toISOString();
      if (own(db, id) || db.admin?.id === id) no('TAKEN', '이미 쓰고 있는 이름이에요. 뒤에 숫자를 붙여 보세요.');
      db.students[id] = { phone: d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}` : d, salt, hash: h, created: now, seen: now, logins: 1, note: '', state: {} };
      log(db, id, [{ type: '회원가입', detail: '탑승권을 발급받음' }]); keep(db);
      return { token: 'S:' + id, id, state: {}, note: '' };
    },
    async login({ id, pw }) {
      id = id.trim();
      const s0 = own(load(), id);
      if (!s0 || await hash(pw, s0.salt) !== s0.hash) no('AUTH', '이름(아이디)이나 비밀번호가 맞지 않아요.');
      const db = load(), s = own(db, id);
      s.logins++; s.seen = new Date().toISOString(); log(db, id, [{ type: '로그인' }]); keep(db);
      return { token: 'S:' + id, id, state: s.state, note: s.note };
    },
    async me({ token }) { const [id, s] = me(load(), token); return { id, state: s.state, note: s.note }; },
    async save({ token, state, events = [] }) {
      const db = load(), [id, s] = me(db, token);
      s.state = state; s.seen = new Date().toISOString(); log(db, id, events); keep(db);
      return { note: s.note };
    },
    async adminLogin({ id, pw }) {
      const db = load();
      if (!id.trim() || !pw) no('BAD', '아이디와 비밀번호를 입력하세요.');
      if (!db.admin) { const salt = crypto.randomUUID(); db.admin = { id: id.trim(), salt, hash: await hash(pw, salt) }; keep(db); }
      else if (db.admin.id !== id.trim() || await hash(pw, db.admin.salt) !== db.admin.hash) no('AUTH', '관리자 아이디나 비밀번호가 맞지 않습니다.');
      return { token: 'A' };
    },
    async adminList() { const db = load(); return { now: new Date().toISOString(), students: Object.entries(db.students).map(([id, s]) => ({ id, phone: s.phone, created: s.created, seen: s.seen, logins: s.logins, note: s.note, state: s.state })) }; },
    async adminLogs({ id }) { return { logs: load().logs.filter(x => !id || x.id === id).slice(-300).reverse() }; },
    async adminNote({ id, note }) { const db = load(); (own(db, id) || no('NONE', '학생을 찾을 수 없습니다.')).note = note.slice(0, 500); keep(db); },
    async adminResetPw({ id, pw }) {
      if (pw.length < 6) no('BAD', '새 비밀번호는 6자 이상이어야 합니다.');
      const salt = crypto.randomUUID(), h = await hash(pw, salt), db = load();
      Object.assign(own(db, id) || no('NONE', '학생을 찾을 수 없습니다.'), { salt, hash: h });
      log(db, id, [{ type: '비밀번호 재설정', detail: '관리자가 새 비밀번호를 지정함' }]); keep(db);
    },
    async adminDelete({ id }) { const db = load(); delete db.students[id]; db.logs = db.logs.filter(x => x.id !== id); keep(db); }
  };
  return { demo: !url, call: (action, data, opt) => url ? remote(action, data, opt) : local[action](data || {}) };
})();
