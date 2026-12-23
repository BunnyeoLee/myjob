(() => {
  'use strict';
  const S = window.STORY, A = window.ART, API = window.API;
  const NEED = 3; // 종착역에 가려면 탐험해야 하는 역의 수
  const app = document.getElementById('app'), dialog = document.getElementById('dialog'), toastEl = document.getElementById('toast');
  const TR = Object.keys(S.traits), STN = Object.fromEntries(S.stations.map(s => [s.id, s]));
  const JOBS = S.stations.flatMap(s => s.jobs.map(j => ({ ...j, st: s })));
  const esc = v => String(v ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const josa = (w, a, b) => { const c = w.charCodeAt(w.length - 1) - 0xac00; return w + (c >= 0 && c <= 11171 && c % 28 ? a : b); };
  // 이야기 속 {name} 뒤의 조사(이/가, 을/를, 은/는)를 이름에 맞춥니다.
  const story = t => esc(t.replace(/\{name\}(이|은|을)(?=[\s,.])/g, (_, p) => josa(user.id, p, { 이: '가', 은: '는', 을: '를' }[p])).replace(/\{name\}/g, user.id));
  const store = { get: k => { try { return JSON.parse(sessionStorage.getItem('ft-' + k)); } catch { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem('ft-' + k) : sessionStorage.setItem('ft-' + k, JSON.stringify(v)); } catch { /* 저장 불가 환경 */ } } };
  const dt = s => { const d = new Date(s); return isNaN(d) ? '-' : d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  let toastT;
  const toast = m => { toastEl.textContent = m; toastEl.className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => toastEl.className = '', 4200); };

  /* ---------- 학생 기록 ---------- */
  const txt = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
  const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max ? v : null;
  // 저장된 기록을 믿지 않고, 아는 모양만 골라 씁니다.
  function norm(x) {
    x = x && typeof x === 'object' ? x : {};
    const src = x.ch && typeof x.ch === 'object' ? x.ch : {}, ch = {};
    for (const id of ['start', ...Object.keys(STN), 'end']) {
      const c = src[id];
      if (!c || typeof c !== 'object') continue;
      ch[id] = { step: int(c.step, 20) || 0, done: c.done === true, choice: int(c.choice, 3), ask: txt(c.ask, 1000), mission: c.mission && typeof c.mission === 'object' ? { v: Array.isArray(c.mission.v) ? c.mission.v.slice(0, 10).map(n => int(n, 100) ?? 0) : null, ok: c.mission.ok === true } : null };
    }
    return { ch, fav: Array.isArray(x.fav) ? x.fav.filter(n => JOBS.some(j => j.name === n)) : [], minutes: Math.max(0, Math.min(100000, Number(x.minutes) || 0)), plan: Array.isArray(x.plan) ? [0, 1, 2].map(i => txt(x.plan[i], 300)) : ['', '', ''], letter: txt(x.letter, 2000) };
  }
  const steps = id => id === 'start' ? [...S.prologue.scenes.map((_, i) => ['scene', i]), ['choice']] : id === 'end' ? [...S.epilogue.scenes.map((_, i) => ['scene', i]), ['plan'], ['letter']] : [...STN[id].scenes.map((_, i) => ['scene', i]), ['choice'], ['mission'], ['card'], ['jobs']];
  function analyze(st) {
    const score = Object.fromEntries(TR.map(t => [t, 0]));
    const add = (def, c) => { const o = c && c.choice != null && def.choice.opts[c.choice]; if (o) for (const k in o.s) score[k] += o.s[k]; };
    add(S.prologue, st.ch.start); S.stations.forEach(s => add(s, st.ch[s.id]));
    st.fav.forEach(n => JOBS.find(j => j.name === n).t.forEach(t => score[t]++));
    const total = TR.reduce((a, t) => a + score[t], 0), rank = [...TR].sort((a, b) => score[b] - score[a]);
    const part = id => { const c = st.ch[id]; return !c ? 0 : c.done ? 1 : Math.min(c.step / steps(id).length, 1); };
    const progress = Math.round(part('start') * 10 + S.stations.reduce((a, s) => a + part(s.id), 0) * 12.5 + part('end') * 15);
    const jobs = JOBS.map(j => ({ ...j, m: j.t.reduce((a, t, i) => a + score[t] * (i ? .7 : 1), 0) + (st.fav.includes(j.name) ? 3 : 0) })).sort((a, b) => b.m - a.m);
    return { score, total, rank, top: total ? rank[0] : null, progress, stamps: S.stations.filter(s => st.ch[s.id]?.done).length, jobs, finished: !!st.ch.end?.done };
  }

  let user = null, st = norm(), note = '', view = {}, admin = null;
  let queue = [], dirty = false, saving = null, timer = 0, lastAct = Date.now(), lastSave = 0, failN = 0;

  const event = (type, detail = '') => { queue.push({ at: Date.now(), type, detail }); changed(1200); };
  function changed(ms = 4000) { if (!user) return; dirty = true; persist(); status('저장 중…'); clearTimeout(timer); timer = setTimeout(flush, ms); }
  const persist = () => store.set('pending', { id: user.id, st, queue });
  const status = t => { const e = document.getElementById('save'); if (e) e.textContent = t; };
  const payload = ev => { const a = analyze(st); return { token: user.token, state: st, events: ev, summary: { minutes: Math.round(st.minutes), progress: a.progress, type: a.top ? S.traits[a.top].name : '' } }; };
  function flush() {
    if (saving) return saving.then(() => dirty ? flush() : undefined);
    if (!user || !dirty) return Promise.resolve();
    clearTimeout(timer);
    const ev = queue.slice(0, 40), me = user.id;
    dirty = false; lastSave = Date.now();
    saving = API.call('save', payload(ev)).then(o => {
      if (user?.id !== me) return;
      queue = queue.slice(ev.length); failN = 0;
      if (queue.length) dirty = true;
      if (o.note !== note) { note = o.note; if (view.name === 'map') render(); }
      if (dirty) { persist(); timer = setTimeout(flush, 500); } else { store.set('pending', null); status('저장됨'); }
    }, e => {
      if (user?.id !== me) return;
      dirty = true; persist();
      if (e.code === 'EXPIRED') { user = null; store.set('session', null); go('auth', { tab: 'login' }); return toast(e.message + ' 기록은 이 창에 남아 있어요.'); }
      failN++; status('저장 대기 중'); toast(e.message);
      if (failN < 6) timer = setTimeout(flush, Math.min(60000, 5000 * 2 ** failN));
    }).finally(() => { saving = null; });
    return saving;
  }
  addEventListener('pagehide', () => {
    if (!user || !dirty || saving) return;
    API.call('save', payload(queue.slice(0, 40)), { keepalive: true }).catch(() => {});
    store.set('pending', { id: user.id, st, queue: [] });
  });
  for (const e of ['pointerdown', 'keydown', 'scroll']) addEventListener(e, () => lastAct = Date.now(), { passive: true });
  setInterval(() => {
    if (!user || document.hidden || Date.now() - lastAct > 120000) return;
    st.minutes = Math.round((st.minutes + .25) * 100) / 100;
    if (Date.now() - lastSave > 120000 && !dirty) changed(500);
  }, 15000);

  function enter(o) {
    const p = store.get('pending');
    user = { id: o.id, token: o.token }; note = o.note || ''; queue = []; dirty = false;
    st = norm(o.state);
    if (p && p.id === o.id && p.st) { st = norm(p.st); queue = Array.isArray(p.queue) ? p.queue : []; dirty = true; }
    store.set('session', user);
    if (dirty) flush();
    go(st.ch.start?.done ? 'map' : 'chapter', { id: 'start' });
  }

  /* ---------- 화면 ---------- */
  function go(name, o = {}) { view = { name, ...o }; render(); scrollTo(0, 0); const h = app.querySelector('[data-focus]'); if (h) h.focus({ preventScroll: true }); }
  const demoBar = () => API.demo ? `<p class="demo">체험 모드예요. 기록이 이 브라우저에만 저장되고 다른 기기의 선생님 화면에는 보이지 않아요. 실제 연락처는 넣지 마세요.</p>` : '';
  const head = () => `<header class="top"><button class="brand" data-act="home">미래행 열차</button><span id="save" class="save" role="status">${dirty ? '저장 중…' : ''}</span><button class="ghost" data-act="result">진로 여권</button><button class="ghost" data-act="logout">로그아웃</button></header>`;
  function render() { app.className = 'v-' + view.name; app.innerHTML = VIEWS[view.name](); }

  const VIEWS = {
    auth() {
      const t = view.tab || 'signup', adm = t === 'admin', up = t === 'signup';
      return `${demoBar()}<main class="gate">${A.hero()}
        <div class="gate-in"><div class="intro"><h1>미래행 열차</h1><p>여섯 개의 역에서 AI가 바꾼 세상을 만나고, 나에게 어울리는 진로를 찾아 돌아오는 여행.</p></div>
        <form class="ticket" data-form="${t}">
          <div class="ticket-head"><strong>${adm ? '선생님 확인' : up ? '새 탑승권' : '탑승권 확인'}</strong><span>${adm ? '관제실' : '현재 → 20년 뒤'}</span></div>
          ${adm ? '' : `<div class="tabs"><button type="button" data-act="tab" data-v="signup" aria-pressed="${up}">회원가입</button><button type="button" data-act="tab" data-v="login" aria-pressed="${!up}">로그인</button></div>`}
          <label for="f-id">${adm ? '관리자 아이디' : '이름(아이디)'}</label><input id="f-id" name="id" autocomplete="username" maxlength="20" required ${up ? 'placeholder="예: 김하늘"' : ''}>
          ${up ? `<label for="f-phone">전화번호</label><input id="f-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="14" required placeholder="010-0000-0000">` : ''}
          <label for="f-pw">비밀번호</label><input id="f-pw" name="pw" type="password" autocomplete="${up ? 'new-password' : 'current-password'}" maxlength="100" required ${up ? 'minlength="6" placeholder="6자 이상"' : ''}>
          ${up ? `<label for="f-pw2">비밀번호 확인</label><input id="f-pw2" name="pw2" type="password" autocomplete="new-password" maxlength="100" required>
          <label class="agree"><input type="checkbox" name="agree" required><span>이름, 전화번호, 활동 기록을 진로 수업 운영을 위해 수집하고 선생님이 보는 것에 동의해요. 만 14세 미만이라면 보호자의 동의도 받았어요.</span></label>` : ''}
          <p class="err" role="alert"></p>
          <button class="go">${adm ? '관제실 들어가기' : up ? '탑승하기' : '이어서 여행하기'}</button>
          ${adm && API.demo ? '<p class="tip">체험 모드에서는 처음 입력한 아이디와 비밀번호가 이 브라우저의 관리자 계정이 돼요.</p>' : ''}
          ${t === 'login' ? '<p class="tip">비밀번호를 잊었다면 선생님께 새로 정해 달라고 부탁하세요.</p>' : ''}
          <button type="button" class="link" data-act="tab" data-v="${adm ? 'login' : 'admin'}">${adm ? '학생 로그인으로 돌아가기' : '선생님 로그인'}</button>
        </form></div></main>`;
    },

    map() {
      const a = analyze(st), end = st.ch.end?.done, open = a.stamps >= NEED;
      return `${head()}${demoBar()}<main class="map"><section class="band yellow"><div class="wide split"><div><h1 tabindex="-1" data-focus>${esc(user.id)}의 노선도</h1>
        <p>${a.stamps === 6 ? '여섯 역을 모두 지났어요. 편지의 마지막 칸이 기다리고 있어요.' : open ? '종착역이 열렸어요. 남은 역까지 들르면 편지가 완성돼요.' : `마음이 끌리는 역부터 들러 보세요. ${NEED - a.stamps}곳을 더 지나면 종착역이 열려요.`}</p></div>
        <div class="letter-strip" aria-label="되찾은 편지 문장">${S.stations.map(s => `<span class="${st.ch[s.id]?.done ? 'got' : ''}">${st.ch[s.id]?.done ? s.word : '?'}</span>`).join('')}<span class="${end ? 'got' : ''}">${end ? S.epilogue.lastWord : '?'}</span></div></div></section>
        ${note ? `<section class="band note"><div class="wide"><strong>선생님 한마디</strong><p>${esc(note)}</p></div></section>` : ''}
        <section class="wide stations">${S.stations.map((s, i) => { const c = st.ch[s.id]; return `<button class="station" style="--c:${s.color}" data-act="open" data-id="${s.id}"><span class="pic">${A.scene(s.art)}${c?.done ? '<span class="stamp">탐험<br>완료</span>' : ''}</span><span class="plate"><b>${s.name}</b><small>${s.tech}</small></span><span class="sub">${s.title}<em>${c?.done ? '다시 보기' : c ? '이어 하기' : '내리기'}</em></span></button>`; }).join('')}</section>
        <section class="wide last"><button class="station wide-st" style="--c:${S.epilogue.color}" data-act="open" data-id="end" ${open ? '' : 'disabled'}><span class="pic">${A.scene('end')}${end ? '<span class="stamp">여행<br>완료</span>' : ''}</span><span class="plate"><b>종착역</b><small>나의 진로 계획</small></span><span class="sub">${open ? S.epilogue.title : `역 ${NEED}곳을 탐험하면 열려요`}<em>${end ? '다시 보기' : open ? '내리기' : '잠김'}</em></span></button>
        <button class="link" data-act="open" data-id="start">프롤로그 다시 읽기</button></section></main>`;
    },

    chapter() {
      const id = view.id, def = id === 'start' ? S.prologue : id === 'end' ? S.epilogue : STN[id], list = steps(id);
      const c = st.ch[id] ||= { step: 0, done: false, choice: null, ask: '', mission: null };
      view.i ??= c.done ? 0 : Math.min(c.step, list.length - 1);
      const [kind, k] = list[view.i];
      return `${head()}<main class="chapter" style="--c:${def.color}"><div class="scene">${A.scene(def.art)}<div class="plate big"><b>${def.name}</b><small>${def.tech || def.title}</small></div></div>
        <div class="page"><div class="dots" role="img" aria-label="${list.length}단계 중 ${view.i + 1}단계">${list.map((_, i) => `<i class="${i <= view.i ? 'on' : ''}"></i>`).join('')}</div>
        ${PARTS[kind](def, c, k)}
        <p class="err" role="alert"></p>
        <div class="nav">${view.i || st.ch.start?.done ? `<button class="ghost" data-act="back">${view.i ? '이전' : '노선도로'}</button>` : '<span></span>'}<button class="go" data-act="next">${view.i < list.length - 1 ? '다음' : id === 'start' ? '열차 출발' : id === 'end' ? '여행 마치기' : '도장 받기'}</button></div></div></main>`;
    },

    stamp() {
      const s = STN[view.id], a = analyze(st);
      return `${head()}<main class="chapter" style="--c:${s.color}"><div class="page center"><div class="bigstamp"><b>${s.name}</b><span>탐험 완료</span></div>
        <h1 tabindex="-1" data-focus>편지의 단어를 찾았어요</h1><p class="word">${s.word}</p>
        <div class="letter-strip">${S.stations.map(x => `<span class="${st.ch[x.id]?.done ? 'got' : ''}">${st.ch[x.id]?.done ? x.word : '?'}</span>`).join('')}<span>?</span></div>
        <p>${a.stamps === NEED ? '종착역으로 가는 길이 열렸어요. 남은 역을 더 들러도 좋아요.' : a.stamps === 6 ? '여섯 단어를 모두 모았어요. 종착역으로 가 볼까요?' : '열차가 다음 역으로 떠날 준비를 마쳤어요.'}</p>
        <button class="go" data-act="home">노선도로 돌아가기</button></div></main>`;
    },

    result() { return `${head()}<main class="result">${passport(user.id, st)}<div class="wide actions noprint"><button class="go" data-act="print">인쇄하거나 PDF로 저장</button><button class="ghost" data-act="home">노선도로</button></div></main>`; },

    admin() {
      if (!admin.list) return `<header class="top"><button class="brand" data-act="refresh">관제실</button><span class="save"></span><button class="ghost" data-act="logout">로그아웃</button></header><p class="loading">학생 기록을 불러오는 중이에요…</p>`;
      return `<header class="top"><button class="brand" data-act="refresh">관제실</button><span id="save" class="save">${admin.err ? esc(admin.err) : '갱신 ' + new Date().toLocaleTimeString('ko-KR')}</span><button class="ghost" data-act="refresh">새로고침</button><button class="ghost" data-act="logout">로그아웃</button></header>${demoBar()}
        <main class="wide admin"><h1 tabindex="-1" data-focus>학생 탐험 현황</h1><div id="stats"></div>
        <div class="filters"><label for="q">학생 찾기</label><input id="q" type="search" placeholder="이름 또는 전화번호" value="${esc(admin.q)}"><label for="flt">상태</label><select id="flt">${[['all', '전체'], ['on', '접속 중'], ['stuck', '아직 역 탐험 전'], ['done', '여행 완료']].map(([v, t]) => `<option value="${v}" ${admin.flt === v ? 'selected' : ''}>${t}</option>`).join('')}</select><label for="sort">정렬</label><select id="sort">${[['seen', '최근 접속순'], ['name', '이름순'], ['high', '진행률 높은 순'], ['low', '진행률 낮은 순']].map(([v, t]) => `<option value="${v}" ${admin.sort === v ? 'selected' : ''}>${t}</option>`).join('')}</select><button class="ghost" data-act="csv">엑셀용 파일(CSV) 받기</button></div>
        <div class="scroll" id="table"></div>
        <h2>최근 활동</h2><div id="feed">${admin.logs ? '' : '<p class="tip">불러오는 중…</p>'}</div></main>`;
    }
  };

  /* ---------- 이야기 단계 ---------- */
  const PARTS = {
    scene: (d, c, k) => `${k ? '' : `<h1 tabindex="-1" data-focus>${d.title}</h1>`}<div class="talk ${d.scenes[k].who ? 'said' : ''}">${d.scenes[k].who ? `<h2 ${k ? 'tabindex="-1" data-focus' : ''}>${d.scenes[k].who}</h2>` : ''}${d.scenes[k].text.map(t => `<p>${story(t)}</p>`).join('')}</div>`,
    choice: (d, c) => `<h1 class="q" tabindex="-1" data-focus>${story(d.choice.q)}</h1><div class="opts">${d.choice.opts.map((o, i) => `<button data-act="choose" data-v="${i}" aria-pressed="${c.choice === i}">${esc(o.t)}</button>`).join('')}</div>${c.choice != null && d.choice.opts[c.choice] ? `<div class="talk after" id="after">${story(d.choice.opts[c.choice].r)}</div>` : ''}`,
    mission: (d, c) => `<h1 tabindex="-1" data-focus>${d.mission.title}</h1><p>${d.mission.intro}</p><div class="mission">${MISSIONS[d.mission.type].draw(d.mission, mv(d, c), c.mission?.ok)}</div>${c.mission?.ok ? `<div class="talk after">${d.mission.done}</div>` : '<button class="ghost" data-act="check">이렇게 결정하기</button>'}`,
    card: d => `<h1 tabindex="-1" data-focus>현실 속 ${d.tech}</h1><dl class="facts"><dt>어떻게 작동할까</dt><dd>${d.card.how}</dd><dt>지금 어디에 쓰일까</dt><dd>${d.card.now}</dd><dt>무엇을 조심해야 할까</dt><dd>${d.card.limit}</dd></dl>`,
    jobs: (d, c) => `<h1 tabindex="-1" data-focus>이 역에서 만난 직업</h1><p>끌리는 직업을 골라 여권에 담아 보세요. 여러 개도 좋아요.</p><div class="jobs">${d.jobs.map(j => `<button data-act="fav" data-v="${j.name}" aria-pressed="${st.fav.includes(j.name)}"><b>${j.name}</b><span>${j.desc}</span><small>도움이 되는 공부: ${j.study}</small><em>${st.fav.includes(j.name) ? '여권에 담음' : '담기'}</em></button>`).join('')}</div>
      <label class="ask" for="ask">${d.ask}</label><textarea id="ask" data-bind="ask" rows="4" maxlength="1000" placeholder="떠오르는 대로 적어도 좋아요.">${esc(c.ask)}</textarea>`,
    plan: () => { const a = analyze(st); return `<h1 tabindex="-1" data-focus>나의 진로 계획</h1><p>지금까지의 선택을 보면 ${esc(josa(user.id, '은', '는'))} <strong>${a.top ? S.traits[a.top].title : '아직 탐색 중인 여행자'}</strong>에 가까워요. 여권에 담은 직업은 ${st.fav.length ? st.fav.map(esc).join(', ') : '아직 없어요'}.</p>
      ${['지금 가장 궁금한 직업과 그 이유', '이번 달 안에 해 볼 작은 일 하나', 'AI와 함께 일할 때 내가 꼭 지키고 싶은 것'].map((q, i) => `<label class="ask" for="p${i}">${q}</label><textarea id="p${i}" data-plan="${i}" rows="2" maxlength="300">${esc(st.plan[i])}</textarea>`).join('')}`; },
    letter: () => `<h1 tabindex="-1" data-focus>20년 뒤의 나에게 보내는 답장</h1><div class="letter-strip">${S.stations.map(s => `<span class="${st.ch[s.id]?.done ? 'got' : ''}">${st.ch[s.id]?.done ? s.word : '?'}</span>`).join('')}<span class="got">${S.epilogue.lastWord}</span></div>
      <label class="ask" for="letter">미래의 나는 어디에서 누구와 무슨 일을 하고 있을까? 궁금한 점과 응원을 담아 써 보자.</label><textarea id="letter" data-letter rows="8" maxlength="2000">${esc(st.letter)}</textarea>`
  };

  const mv = (d, c) => { const m = d.mission, def = MISSIONS[m.type].init(m), v = c.mission?.v; return Array.isArray(v) && MISSIONS[m.type].valid(m, v) ? v : def; };
  const bar = (label, val, max, text, cls = '') => `<div class="bar ${cls}"><span>${label}</span><i><b style="width:${Math.max(0, Math.min(100, val / max * 100))}%"></b></i><em>${text}</em></div>`;
  const MISSIONS = {
    slider: {
      init: () => [50], valid: (m, v) => v.length === 1 && v[0] >= 10 && v[0] <= 90,
      calc: t => { const miss = Math.round(10 * (t / 100) ** 1.6), alarm = Math.round(90 * (1 - t / 100) ** 2.4); return { miss, alarm }; },
      draw(m, [t]) { const { miss, alarm } = this.calc(t); return `<label for="sl">경고 기준: <b id="slv">${t}%</b> 이상이면 경고</label><input id="sl" type="range" min="10" max="90" step="5" value="${t}" data-slide><div class="ends"><span>조금만 의심돼도 경고</span><span>아주 확실할 때만 경고</span></div><div id="slout">${this.out(t)}</div><p class="tip">환자 10명, 건강한 사람 90명을 가정한 단순한 모형이에요.</p>`; },
      out(t) { const { miss, alarm } = this.calc(t); return bar('놓친 환자', miss, 10, miss + '명', 'bad') + bar('헛걱정한 사람', alarm, 90, alarm + '명'); },
      say: (m, [t]) => { const r = MISSIONS.slider.calc(t); return `경고 기준 ${t}% (놓친 환자 ${r.miss}명, 헛걱정 ${r.alarm}명)`; }
    },
    order: {
      init: m => m.start, valid: (m, v) => v.length === m.items.length && new Set(v).size === v.length && v.every(i => i < m.items.length),
      draw: (m, v, ok) => `<ol class="order">${v.map((i, n) => `<li class="${ok ? 'ok' : ''}"><span>${m.items[i]}</span>${ok ? '' : `<button data-act="move" data-n="${n}" data-d="-1" ${n ? '' : 'disabled'} aria-label="${m.items[i]}, 위로">▲</button><button data-act="move" data-n="${n}" data-d="1" ${n < v.length - 1 ? '' : 'disabled'} aria-label="${m.items[i]}, 아래로">▼</button>`}</li>`).join('')}</ol>`,
      check: (m, v) => { const n = v.filter((x, i) => x === i).length; return n === v.length ? '' : `${v.length}개 중 ${n}개가 제자리에 있어요. 로봇이 '보기' 전에 움직이면 어떻게 될지 생각해 보세요.`; },
      say: () => '로봇의 생각 순서를 바르게 맞춤'
    },
    allocate: {
      init: () => [0, 0, 0], valid: (m, v) => v.length === 3 && v.reduce((a, b) => a + b, 0) <= 10,
      draw: (m, v) => `<p class="left">남은 물 <b>${10 - v[0] - v[1] - v[2]}</b>통</p>${m.fields.map((f, i) => `<div class="field"><div><b>${f.name}</b><small>${f.why}, 필요한 물 ${f.need}통</small></div><button data-act="water" data-n="${i}" data-d="-1" ${v[i] ? '' : 'disabled'} aria-label="${f.name} 물 줄이기">−</button><output>${v[i]}</output><button data-act="water" data-n="${i}" data-d="1" ${v[0] + v[1] + v[2] < 10 ? '' : 'disabled'} aria-label="${f.name} 물 늘리기">+</button>${bar('', v[i], f.need, v[i] >= f.need ? '잘 자람' : v[i] / f.need >= .6 ? '버티는 중' : v[i] ? '시들시들' : '마름', v[i] / f.need < .6 ? 'bad' : '')}</div>`).join('')}`,
      check: (m, v) => v[0] + v[1] + v[2] === 10 ? '' : '물 10통을 모두 나눠 주세요.',
      say: (m, v) => m.fields.map((f, i) => `${f.name} ${v[i]}통`).join(', ')
    },
    prompt: {
      init: () => [9, 9, 9], valid: (m, v) => v.length === 3 && v.every(x => x < 2 || x === 9),
      draw: (m, v) => `${m.groups.map((g, i) => `<fieldset><legend>${g.key}</legend>${g.opts.map((o, k) => `<button data-act="pick" data-n="${i}" data-v="${k}" aria-pressed="${v[i] === k}">${o}</button>`).join('')}</fieldset>`).join('')}<div class="chat"><p><b>내 부탁</b>${v.every(x => x === 9) ? '포스터 문구 써 줘.' : `${m.groups.map((g, i) => v[i] < 2 ? g.opts[v[i]] : '').filter(Boolean).join(' ')} ${'알리는 포스터 문구를 써 줘.'}`}</p><p><b>AI의 답</b>${v.every(x => x < 2) ? m.outs[`${v[0]}${v[1]}`][v[2]] : v.some(x => x < 2) ? '축제가 열립니다. 많은 참여 바랍니다. (정보가 더 필요해요.)' : '축제가 열립니다. 많은 참여 바랍니다.'}</p></div>`,
      check: (m, v) => v.every(x => x < 2) ? '' : '세 줄에서 카드를 하나씩 골라 주세요.',
      say: (m, v) => m.groups.map((g, i) => g.opts[v[i]]).join(' / ')
    },
    data: {
      init: () => [], valid: (m, v) => v.length <= 4 && new Set(v).size === v.length && v.every(i => i < m.packs.length),
      acc: (m, v) => m.groups.map((_, g) => Math.min(95, 30 + v.reduce((a, i) => a + m.packs[i].g[g], 0) * 11)),
      draw(m, v) { return `<div class="packs">${m.packs.map((x, i) => `<button data-act="pack" data-v="${i}" aria-pressed="${v.includes(i)}" ${v.length === 4 && !v.includes(i) ? 'disabled' : ''}>${x.t}</button>`).join('')}</div><p class="left">고른 자료 <b>${v.length}</b>/4</p>${this.acc(m, v).map((a, g) => bar(m.groups[g], a, 100, a + '%', a < 60 ? 'bad' : '')).join('')}<p class="tip">알아듣는 정도를 보여 주는 가상의 수치예요.</p>`; },
      check: (m, v) => v.length === 4 ? '' : '자료 4묶음을 골라 주세요.',
      say: (m, v) => v.map(i => m.packs[i].t).join(', ')
    },
    sort: {
      init: m => m.items.map(() => 9), valid: (m, v) => v.length === m.items.length && v.every(x => x < 2 || x === 9),
      draw: (m, v, ok) => m.items.map((x, i) => `<div class="msg"><p>${x.t}</p><div><button data-act="judge" data-n="${i}" data-v="0" aria-pressed="${v[i] === 0}">믿어도 좋아</button><button data-act="judge" data-n="${i}" data-v="1" aria-pressed="${v[i] === 1}">확인이 필요해</button></div>${ok ? `<small>${v[i] === x.a ? '잘 판단했어요.' : `다시 생각해 봐요. 답은 "${x.a ? '확인이 필요해' : '믿어도 좋아'}"예요.`} ${x.why}</small>` : ''}</div>`).join(''),
      check: (m, v) => v.every(x => x < 2) ? '' : '모든 소식에 판단을 내려 주세요.',
      say: (m, v) => `${m.items.length}개 중 ${v.filter((x, i) => x === m.items[i].a).length}개를 바르게 판단`
    }
  };

  function passport(id, s) {
    const a = analyze(s);
    if (!a.top) return `<section class="wide empty"><h1 tabindex="-1" data-focus>진로 여권이 아직 비어 있어요</h1><p>역에서 선택을 하고 직업을 담으면 이곳에 기록돼요.</p></section>`;
    const T = S.traits[a.top], T2 = S.traits[a.rank[1]], max = a.score[a.top];
    return `<section class="band yellow"><div class="wide"><p class="owner">${esc(id)}의 진로 여권</p><h1 tabindex="-1" data-focus>${T.title}</h1><p>${T.desc}${a.score[a.rank[1]] ? ` 두 번째로 두드러진 힘은 <b>${T2.name}</b>이에요.` : ''}</p></div></section>
      <section class="wide two"><div><h2>나의 여섯 가지 힘</h2>${a.rank.map(t => bar(S.traits[t].name, a.score[t], max, a.score[t] + '점')).join('')}<p class="tip">여행 중 고른 선택과 담은 직업으로 계산했어요. 능력 검사가 아니라 생각을 여는 참고 자료예요.</p><h2>지금 해 볼 일</h2><p>${T.now}</p></div>
      <div><h2>어울리는 미래 직업</h2><ul class="match">${a.jobs.slice(0, 5).map(j => `<li><b>${j.name}</b>${s.fav.includes(j.name) ? '<em>내가 담음</em>' : ''}<span>${j.desc}</span><small>${j.study}</small></li>`).join('')}</ul><p>더 알아보기: <a href="https://www.career.go.kr" target="_blank" rel="noopener">커리어넷</a>, <a href="https://www.work24.go.kr" target="_blank" rel="noopener">고용24</a></p></div></section>
      <section class="wide"><h2>탐험 도장</h2><div class="stamps">${S.stations.map(x => `<span class="${s.ch[x.id]?.done ? 'on' : ''}" style="--c:${x.color}">${x.name}</span>`).join('')}</div>
      ${s.plan.some(Boolean) ? `<h2>나의 계획</h2><ol class="plans">${['가장 궁금한 직업', '이번 달에 할 일', '지키고 싶은 것'].map((q, i) => `<li><b>${q}</b>${esc(s.plan[i]) || '-'}</li>`).join('')}</ol>` : ''}${s.letter ? `<h2>20년 뒤의 나에게</h2><p class="pre">${esc(s.letter)}</p>` : ''}</section>`;
  }

  /* ---------- 관리자 ---------- */
  const online = s => new Date(admin.now) - new Date(s.seen) < 180000;
  async function refresh(quiet) {
    if (!admin) return;
    try {
      const [l, g] = await Promise.all([API.call('adminList', { token: admin.token }), API.call('adminLogs', { token: admin.token })]);
      if (!admin) return;
      const first = !admin.list;
      Object.assign(admin, { now: l.now, logs: g.logs, err: '', list: l.students.map(s => { const n = norm(s.state); return { ...s, st: n, a: analyze(n) }; }) });
      if (view.name === 'admin') { if (first) render(); drawAdmin(); const e = document.getElementById('save'); if (e) e.textContent = '갱신 ' + new Date().toLocaleTimeString('ko-KR'); }
    } catch (e) {
      if (!admin) return;
      if (e.code === 'EXPIRED') { logoutAdmin(); return toast(e.message); }
      admin.err = '갱신 실패'; if (!quiet) toast(e.message);
      const el = document.getElementById('save'); if (el) el.textContent = '갱신 실패, 다시 시도할게요';
      if (!admin.list) app.querySelector('.loading').textContent = e.message;
    }
  }
  setInterval(() => { if (admin && !document.hidden) refresh(true); }, 30000);
  function logoutAdmin() { admin = null; store.set('admin', null); if (dialog.open) dialog.close(); go('auth', { tab: 'admin' }); }
  function shown() {
    const q = admin.q.trim(), f = { all: () => 1, on: online, stuck: s => !s.a.stamps, done: s => s.a.finished }[admin.flt];
    const by = { seen: (a, b) => b.seen.localeCompare(a.seen), name: (a, b) => a.id.localeCompare(b.id, 'ko'), high: (a, b) => b.a.progress - a.a.progress, low: (a, b) => a.a.progress - b.a.progress }[admin.sort];
    const d = q.replace(/\D/g, '');
    return admin.list.filter(s => f(s) && (!q || s.id.includes(q) || (d && s.phone.replace(/\D/g, '').includes(d)))).sort(by);
  }
  function drawAdmin() {
    const L = admin.list, n = L.length, avg = n ? Math.round(L.reduce((a, s) => a + s.a.progress, 0) / n) : 0;
    const types = TR.map(t => [S.traits[t].name, L.filter(s => s.a.top === t).length]), stn = S.stations.map(s => [s.name, L.filter(x => x.st.ch[s.id]?.done).length]);
    document.getElementById('stats').innerHTML = `<div class="figs"><p><b>${n}</b>가입한 학생</p><p><b>${L.filter(online).length}</b>지금 접속 중</p><p><b>${avg}%</b>평균 진행률</p><p><b>${L.filter(s => s.a.finished).length}</b>여행 완료</p></div>${n ? `<div class="two"><div><h2>역별 탐험 완료</h2>${stn.map(([k, v]) => bar(k, v, n, v + '명')).join('')}</div><div><h2>진로 유형 분포</h2>${types.map(([k, v]) => bar(k, v, n, v + '명')).join('')}</div></div>` : ''}`;
    const rows = shown();
    document.getElementById('table').innerHTML = !n ? '<p class="empty">아직 가입한 학생이 없어요. 학생들에게 이 페이지 주소를 알려 주세요.</p>' : !rows.length ? '<p class="empty">조건에 맞는 학생이 없어요.</p>' : `<table><thead><tr><th>이름(아이디)</th><th>전화번호</th><th>진행률</th><th>도장</th><th>진로 유형</th><th>활동 시간</th><th>최근 접속</th></tr></thead><tbody>${rows.map(s => `<tr><td><button class="link" data-act="detail" data-id="${esc(s.id)}">${esc(s.id)}</button></td><td>${esc(s.phone)}</td><td>${s.a.progress}%</td><td>${s.a.stamps}/6</td><td>${s.a.top ? S.traits[s.a.top].name : '-'}</td><td>${Math.round(s.st.minutes)}분</td><td>${online(s) ? '<mark>접속 중</mark>' : dt(s.seen)}</td></tr>`).join('')}</tbody></table>`;
    document.getElementById('feed').innerHTML = logList(admin.logs.slice(0, 30), true);
  }
  const logList = (logs, who) => logs.length ? `<ul class="logs">${logs.map(l => `<li><time>${dt(l.at)}</time>${who ? `<b>${esc(l.id)}</b>` : ''}<span>${esc(l.type)}</span><p>${esc(l.detail)}</p></li>`).join('')}</ul>` : '<p class="tip">아직 활동이 없어요.</p>';
  function answers(s) {
    const out = [], add = (d, c) => { if (!c) return; const r = []; if (c.choice != null && d.choice?.opts[c.choice]) r.push(['선택', d.choice.opts[c.choice].t]); if (c.mission?.ok && d.mission && MISSIONS[d.mission.type].valid(d.mission, c.mission.v || [])) r.push([d.mission.title, MISSIONS[d.mission.type].say(d.mission, c.mission.v)]); if (c.ask) r.push([d.ask, c.ask]); out.push([d.name, c.done, r]); };
    add(S.prologue, s.ch.start); S.stations.forEach(x => add(x, s.ch[x.id])); return out;
  }
  async function detail(id) {
    const s = admin.list.find(x => x.id === id); if (!s) return;
    admin.open = id;
    dialog.innerHTML = `<div class="d-head"><h1>${esc(id)}</h1><button class="ghost" data-act="close">닫기</button></div>
      <dl class="info"><div><dt>전화번호</dt><dd>${esc(s.phone)}</dd></div><div><dt>가입일</dt><dd>${dt(s.created)}</dd></div><div><dt>접속 횟수</dt><dd>${s.logins}회</dd></div><div><dt>활동 시간</dt><dd>${Math.round(s.st.minutes)}분</dd></div><div><dt>진행률</dt><dd>${s.a.progress}%</dd></div><div><dt>담은 직업</dt><dd>${s.st.fav.map(esc).join(', ') || '-'}</dd></div></dl>
      <form data-form="note"><label class="ask" for="note">선생님 한마디 (학생의 노선도에 보여요)</label><textarea id="note" name="note" rows="3" maxlength="500">${esc(s.note)}</textarea><button class="go">보내기</button></form>
      <h2>역별 선택과 답변</h2>${answers(s.st).map(([n, done, r]) => `<section class="ans"><h3>${n} <small>${done ? '완료' : '진행 중'}</small></h3>${r.map(([q, a]) => `<p><b>${esc(q)}</b>${esc(a)}</p>`).join('') || '<p>아직 답변이 없어요.</p>'}</section>`).join('') || '<p class="tip">아직 시작하지 않았어요.</p>'}
      <details><summary>진로 여권 보기</summary><div class="pass">${passport(id, s.st).replace(/ data-focus/g, '')}</div></details>
      <h2>활동 기록</h2><div id="dlogs"><p class="tip">불러오는 중…</p></div>
      <h2>계정 관리</h2><p class="tip">비밀번호는 암호화되어 선생님도 볼 수 없어요. 잊은 학생에게는 새 비밀번호를 정해 주세요.</p>
      <form data-form="reset" class="line"><label for="npw">새 비밀번호</label><input id="npw" name="pw" minlength="6" maxlength="100" required autocomplete="off"><button class="ghost">바꾸기</button></form>
      <form data-form="del" class="line"><label for="dn">삭제하려면 학생 이름을 똑같이 입력</label><input id="dn" name="name" required autocomplete="off"><button class="danger">학생과 모든 기록 삭제</button></form>`;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    try { const g = await API.call('adminLogs', { token: admin.token, id }); if (admin?.open === id) document.getElementById('dlogs').innerHTML = logList(g.logs); } catch (e) { const el = document.getElementById('dlogs'); if (el && admin?.open === id) el.textContent = e.message; }
  }
  function csv() {
    const cell = v => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; };
    const headR = ['이름(아이디)', '전화번호', '가입일', '최근 접속', '접속 횟수', '활동 시간(분)', '진행률(%)', '진로 유형', '담은 직업', ...S.stations.flatMap(s => [s.name + ' 선택', s.name + ' 미션', s.name + ' 생각']), '궁금한 직업', '이번 달에 할 일', '지키고 싶은 것', '미래의 나에게', '선생님 한마디'];
    const rows = shown().map(s => [s.id, s.phone, dt(s.created), dt(s.seen), s.logins, Math.round(s.st.minutes), s.a.progress, s.a.top ? S.traits[s.a.top].name : '', s.st.fav.join(', '), ...S.stations.flatMap(x => { const c = s.st.ch[x.id], M = MISSIONS[x.mission.type]; return [c?.choice != null ? x.choice.opts[c.choice]?.t : '', c?.mission?.ok && M.valid(x.mission, c.mission.v || []) ? M.say(x.mission, c.mission.v) : '', c?.ask]; }), ...s.st.plan, s.st.letter, s.note]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + [headR, ...rows].map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
    a.download = '미래행열차_학생기록.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  /* ---------- 동작 ---------- */
  const err = m => { const e = app.querySelector('.err'); if (e) { e.textContent = m; if (m) e.scrollIntoView({ block: 'center' }); } };
  const chapterDef = () => view.id === 'start' ? S.prologue : view.id === 'end' ? S.epilogue : STN[view.id];
  function setMission(fn) {
    const d = STN[view.id], c = st.ch[view.id], v = [...mv(d, c)]; c.mission = { v: fn(v) || v, ok: false }; changed(); redraw();
  }
  function redraw() { // 다시 그려도 누르던 단추에 초점이 남게 합니다.
    const f = document.activeElement, key = f?.dataset?.act && JSON.stringify(f.dataset), y = scrollY; render(); scrollTo(0, y);
    if (key) { const b = [...app.querySelectorAll('button[data-act]')].find(x => JSON.stringify(x.dataset) === key); if (b) b.focus({ preventScroll: true }); }
  }
  const ACT = {
    tab: b => go('auth', { tab: b.dataset.v }),
    home: () => go(st.ch.start?.done ? 'map' : 'chapter', { id: 'start' }),
    result: () => { event('진로 여권 열람'); go('result'); },
    print: () => print(),
    open: b => { event('역 입장', (b.dataset.id === 'start' ? S.prologue : b.dataset.id === 'end' ? S.epilogue : STN[b.dataset.id]).name); go('chapter', { id: b.dataset.id }); },
    back: () => view.i ? go('chapter', { id: view.id, i: view.i - 1 }) : go('map'),
    choose: b => { const d = chapterDef(), c = st.ch[view.id], v = +b.dataset.v; if (c.choice !== v) { c.choice = v; event('선택', `${d.name}: ${d.choice.opts[v].t}`); } redraw(); document.getElementById('after')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); },
    fav: b => { const n = b.dataset.v, on = st.fav.includes(n); st.fav = on ? st.fav.filter(x => x !== n) : [...st.fav, n]; event(on ? '직업 빼기' : '직업 담기', n); redraw(); },
    move: b => setMission(v => { const n = +b.dataset.n, k = n + +b.dataset.d; [v[n], v[k]] = [v[k], v[n]]; }),
    water: b => setMission(v => { v[+b.dataset.n] += +b.dataset.d; }),
    pick: b => setMission(v => { v[+b.dataset.n] = +b.dataset.v; }),
    judge: b => setMission(v => { v[+b.dataset.n] = +b.dataset.v; }),
    pack: b => setMission(v => { const i = +b.dataset.v; return v.includes(i) ? v.filter(x => x !== i) : [...v, i]; }),
    check: () => {
      const d = STN[view.id], c = st.ch[view.id], M = MISSIONS[d.mission.type], v = mv(d, c), bad = M.check?.(d.mission, v);
      if (bad) return err(bad);
      c.mission = { v, ok: true }; event('미션 완료', `${d.name}: ${M.say(d.mission, v)}`); redraw();
    },
    next: () => {
      const id = view.id, d = chapterDef(), c = st.ch[id], list = steps(id), kind = list[view.i][0];
      if (kind === 'choice' && c.choice == null) return err('마음이 가는 쪽을 하나 골라 주세요.');
      if (kind === 'mission' && !c.mission?.ok) return err("'이렇게 결정하기'를 눌러 미션을 마쳐 주세요.");
      if (kind === 'jobs' && c.ask.trim().length < 5) return err('질문에 대한 생각을 한 줄이라도 적어 주세요.');
      if (kind === 'plan' && st.plan.some(p => p.trim().length < 2)) return err('세 가지 계획을 모두 적어 주세요.');
      if (kind === 'letter' && st.letter.trim().length < 10) return err('미래의 나에게 조금만 더 길게 써 볼까요?');
      if (kind === 'jobs') event('생각 쓰기', `${d.name}: ${c.ask}`);
      if (kind === 'plan') event('진로 계획', st.plan.join(' / '));
      if (kind === 'letter') event('미래의 나에게', st.letter);
      if (view.i < list.length - 1) { c.step = Math.max(c.step, view.i + 1); changed(); return go('chapter', { id, i: view.i + 1 }); }
      if (!c.done) { c.done = true; c.step = list.length; event(id === 'end' ? '여행 완료' : '역 탐험 완료', d.name); }
      if (id === 'start') go('map'); else if (id === 'end') go('result'); else go('stamp', { id });
    },
    logout: async b => {
      if (admin) return logoutAdmin();
      b.disabled = true; await flush();
      if (dirty) { b.disabled = false; return toast('아직 저장하지 못한 기록이 있어요. 인터넷을 확인하고 다시 눌러 주세요.'); }
      clearTimeout(timer); user = null; st = norm(); note = ''; store.set('session', null); store.set('pending', null); go('auth', { tab: 'login' });
    },
    refresh: () => refresh(), csv, detail: b => detail(b.dataset.id), close: () => dialog.close()
  };
  document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) ACT[b.dataset.act](b); });
  dialog.addEventListener('close', () => { if (admin) admin.open = null; });
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.bind) { st.ch[view.id][t.dataset.bind] = t.value; changed(); }
    else if (t.dataset.plan) { st.plan[+t.dataset.plan] = t.value; changed(); }
    else if ('letter' in t.dataset) { st.letter = t.value; changed(); }
    else if ('slide' in t.dataset) { const c = st.ch[view.id], was = c.mission?.ok; c.mission = { v: [+t.value], ok: false }; changed(); if (was) { redraw(); document.getElementById('sl').focus(); } else { document.getElementById('slv').textContent = t.value + '%'; document.getElementById('slout').innerHTML = MISSIONS.slider.out(+t.value); } }
    else if (t.id === 'f-phone') { const d = t.value.replace(/\D/g, '').slice(0, 11); if (t.selectionStart === t.value.length && d.startsWith('01')) t.value = d.replace(/^(\d{3})(\d{1,4})(\d{0,4})$/, (_, a, b, c) => a + '-' + b + (c ? '-' + c : '')); }
    else if (admin && ['q', 'flt', 'sort'].includes(t.id)) { admin[t.id] = t.value; drawAdmin(); }
  });
  document.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, k = f.dataset.form, v = Object.fromEntries(new FormData(f)), btn = f.querySelector('button:not([type=button])'), label = btn.textContent;
    if (k === 'signup' && v.pw !== v.pw2) return err('비밀번호가 서로 달라요.');
    err(''); btn.disabled = true; btn.textContent = '잠시만요…';
    try {
      if (k === 'signup') enter(await API.call('signup', { id: v.id, phone: v.phone, pw: v.pw, agree: !!v.agree }));
      else if (k === 'login') enter(await API.call('login', { id: v.id, pw: v.pw }));
      else if (k === 'admin') { const o = await API.call('adminLogin', { id: v.id, pw: v.pw }); startAdmin(o.token); }
      else {
        const id = admin.open, call = (a, d) => API.call(a, { token: admin.token, id, ...d });
        if (k === 'note') { await call('adminNote', { note: v.note }); toast('한마디를 남겼어요.'); }
        if (k === 'reset') { await call('adminResetPw', { pw: v.pw }); f.reset(); toast('비밀번호를 바꿨어요. 학생에게 알려 주세요.'); }
        if (k === 'del') { if (v.name !== id) toast('이름이 일치하지 않아 삭제하지 않았어요.'); else { await call('adminDelete'); dialog.close(); toast('학생과 기록을 삭제했어요.'); } }
        refresh(true);
      }
    } catch (x) { if (admin && x.code === 'EXPIRED') logoutAdmin(); if (dialog.open || admin) toast(x.message); else err(x.message); if (!x.code) console.error(x); }
    if (btn.isConnected) { btn.disabled = false; btn.textContent = label; }
  });

  function startAdmin(token) { admin = { token, q: '', flt: 'all', sort: 'seen', list: null, logs: null }; store.set('admin', token); go('admin'); refresh(); }
  (async () => {
    const t = store.get('admin'), s = store.get('session');
    if (t) return startAdmin(t);
    if (!s) return go('auth');
    try { enter({ ...await API.call('me', { token: s.token }), token: s.token }); }
    catch (e) { if (e.code === 'EXPIRED') store.set('session', null); go('auth', { tab: 'login' }); toast(e.message); }
  })();
})();
