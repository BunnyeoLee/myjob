/**
 * 미래행 열차 - 학생 기록 저장 서버 (Google Apps Script)
 *
 * 구글 시트의 [확장 프로그램 > Apps Script]에 이 파일 전체를 붙여 넣어 사용합니다.
 * 관리자 아이디와 비밀번호는 이 코드에 적지 않습니다.
 * 시트 메뉴 [미래행 열차 > 관리자 계정 설정]에서 입력하면 암호화된 값만 보관됩니다.
 */
var STUDENT_SHEET = '학생';
var LOG_SHEET = '활동기록';
var STUDENT_HEAD = ['이름(아이디)', '전화번호', '가입일', '최근 접속', '접속 횟수', '활동 시간(분)', '진행률(%)', '진로 유형', '선생님 한마디', 'salt', 'hash', '기록(JSON)'];
var LOG_HEAD = ['시각', '이름(아이디)', '종류', '내용'];
var COL = { id: 0, phone: 1, created: 2, seen: 3, logins: 4, minutes: 5, progress: 6, type: 7, note: 8, salt: 9, hash: 10, state: 11 };
var MAX_STUDENTS = 1000;
var MAX_STATE = 45000;
var STUDENT_HOURS = 12;
var ADMIN_HOURS = 4;

/* ---------- 시트 메뉴 ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('미래행 열차')
    .addItem('관리자 계정 설정', 'setupAdmin')
    .addItem('모든 기기에서 로그아웃', 'logoutAll')
    .addToUi();
}

function setupAdmin() {
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('관리자 계정 설정 (1/2)', '관리자 아이디를 입력하세요.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  var b = ui.prompt('관리자 계정 설정 (2/2)', '관리자 비밀번호를 입력하세요. 학생 연락처를 지키는 열쇠이니 길수록 안전합니다.', ui.ButtonSet.OK_CANCEL);
  if (b.getSelectedButton() !== ui.Button.OK) return;
  var id = a.getResponseText().trim(), pw = b.getResponseText().trim();
  if (!id || !pw) { ui.alert('아이디와 비밀번호를 모두 입력해야 합니다. 다시 실행해 주세요.'); return; }
  setAdmin_(id, pw);
  ui.alert('설정했습니다. 이제 [배포 > 새 배포]로 웹 앱을 배포하세요.');
}

function setAdmin_(id, pw) {
  var salt = Utilities.getUuid();
  props_().setProperties({ ADMIN_ID: id, ADMIN_SALT: salt, ADMIN_HASH: hash_(pw, salt) });
  sheet_(STUDENT_SHEET, STUDENT_HEAD);
  sheet_(LOG_SHEET, LOG_HEAD);
}

function logoutAll() {
  props_().setProperty('TOKEN_KEY', Utilities.getUuid() + Utilities.getUuid());
  SpreadsheetApp.getUi().alert('모든 학생과 관리자가 로그아웃되었습니다.');
}

/* ---------- 요청 처리 ---------- */
function doGet() {
  return json_({ ok: true, app: 'future-train', adminReady: !!props_().getProperty('ADMIN_HASH') });
}

function doPost(e) {
  try {
    var q = JSON.parse(e.postData.contents);
    var fn = Object.prototype.hasOwnProperty.call(ACTIONS, q.action) ? ACTIONS[q.action] : null;
    if (!fn) fail_('BAD', '알 수 없는 요청입니다.');
    var out = fn(q) || {};
    out.ok = true;
    return json_(out);
  } catch (err) {
    if (err && err.code) return json_({ ok: false, code: err.code, message: err.message });
    console.error(err && err.stack || err);
    return json_({ ok: false, code: 'SERVER', message: '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' });
  }
}

var ACTIONS = {
  signup: function (q) {
    var id = str_(q.id, 40).trim(), phone = phone_(q.phone), pw = str_(q.pw, 100);
    if (!/^[가-힣a-zA-Z0-9_]{2,20}$/.test(id) || /^[0-9_]+$/.test(id)) fail_('BAD', '이름(아이디)은 한글이나 영문을 넣어 2~20자로 적어 주세요. 띄어쓰기는 쓸 수 없어요.');
    if (pw.length < 6) fail_('BAD', '비밀번호는 6자 이상으로 정해 주세요.');
    if (q.agree !== true) fail_('BAD', '개인정보 수집에 동의해야 가입할 수 있어요.');
    if (id === props_().getProperty('ADMIN_ID')) fail_('TAKEN', '이미 쓰고 있는 이름이에요. 뒤에 숫자를 붙여 보세요.');
    var salt = Utilities.getUuid(), hash = hash_(pw, salt), now = now_();
    locked_(function () {
      var sh = sheet_(STUDENT_SHEET, STUDENT_HEAD);
      if (sh.getLastRow() > MAX_STUDENTS) fail_('FULL', '가입할 수 있는 인원이 가득 찼어요. 선생님께 알려 주세요.');
      if (findRow_(sh, id)) fail_('TAKEN', '이미 쓰고 있는 이름이에요. 뒤에 숫자를 붙여 보세요.');
      sh.appendRow([id, phone, now, now, 1, 0, 0, '', '', salt, hash, '{}']);
      log_(id, [{ type: '회원가입', detail: '탑승권을 발급받음' }]);
    });
    return { token: token_('S', id, hash, STUDENT_HOURS), id: id, state: {}, note: '' };
  },

  login: function (q) {
    var id = str_(q.id, 40).trim();
    guard_('s:' + id, 8);
    var sh = sheet_(STUDENT_SHEET, STUDENT_HEAD), r = findRow_(sh, id), v = r && row_(sh, r);
    if (!v || hash_(str_(q.pw, 100), v[COL.salt]) !== v[COL.hash]) {
      miss_('s:' + id);
      fail_('AUTH', '이름(아이디)이나 비밀번호가 맞지 않아요.');
    }
    clear_('s:' + id);
    locked_(function () {
      r = findRow_(sh, id);
      if (!r) fail_('AUTH', '이름(아이디)이나 비밀번호가 맞지 않아요.');
      sh.getRange(r, COL.seen + 1, 1, 2).setValues([[now_(), Number(v[COL.logins]) + 1]]);
      log_(id, [{ type: '로그인', detail: '' }]);
    });
    return { token: token_('S', id, v[COL.hash], STUDENT_HOURS), id: id, state: parse_(v[COL.state]), note: v[COL.note] };
  },

  me: function (q) {
    var s = student_(q.token);
    return { id: s.id, state: parse_(s.v[COL.state]), note: s.v[COL.note] };
  },

  save: function (q) {
    var s = student_(q.token);
    if (!q.state || typeof q.state !== 'object' || Array.isArray(q.state)) fail_('BAD', '저장할 내용이 올바르지 않아요.');
    var state = JSON.stringify(q.state), sum = q.summary || {};
    if (state.length > MAX_STATE) fail_('BIG', '기록이 너무 길어서 저장하지 못했어요. 글을 조금 줄여 주세요.');
    var ev = (Array.isArray(q.events) ? q.events : []).slice(0, 40);
    locked_(function () {
      var r = findRow_(s.sh, s.id);
      if (!r) fail_('AUTH', '계정을 찾을 수 없어요.');
      s.sh.getRange(r, COL.seen + 1).setValue(now_());
      s.sh.getRange(r, COL.minutes + 1, 1, 3).setValues([[num_(sum.minutes, 100000), num_(sum.progress, 100), safe_(str_(sum.type, 20))]]);
      s.sh.getRange(r, COL.state + 1).setValue(state);
      if (ev.length) log_(s.id, ev);
    });
    return { note: s.v[COL.note] };
  },

  adminLogin: function (q) {
    var p = props_();
    if (!p.getProperty('ADMIN_HASH')) fail_('SETUP', '관리자 계정이 아직 없습니다. 구글 시트 메뉴 [미래행 열차 > 관리자 계정 설정]을 먼저 실행하세요.');
    guard_('admin', 5);
    var ok = hash_(str_(q.pw, 100), p.getProperty('ADMIN_SALT')) === p.getProperty('ADMIN_HASH');
    if (!ok || str_(q.id, 40).trim() !== p.getProperty('ADMIN_ID')) {
      miss_('admin');
      fail_('AUTH', '관리자 아이디나 비밀번호가 맞지 않습니다.');
    }
    clear_('admin');
    return { token: token_('A', 'admin', p.getProperty('ADMIN_HASH'), ADMIN_HOURS) };
  },

  adminList: function (q) {
    admin_(q.token);
    var sh = sheet_(STUDENT_SHEET, STUDENT_HEAD), n = sh.getLastRow() - 1;
    var rows = n > 0 ? sh.getRange(2, 1, n, STUDENT_HEAD.length).getValues() : [];
    return {
      now: now_(),
      students: rows.map(clean_).filter(function (v) { return v[COL.id]; }).map(function (v) {
        return { id: v[COL.id], phone: v[COL.phone], created: v[COL.created], seen: v[COL.seen], logins: Number(v[COL.logins]) || 0, note: v[COL.note], state: parse_(v[COL.state]) };
      })
    };
  },

  adminLogs: function (q) {
    admin_(q.token);
    var sh = sheet_(LOG_SHEET, LOG_HEAD), n = sh.getLastRow() - 1, id = q.id ? str_(q.id, 40) : '';
    var take = Math.min(n, id ? 20000 : 300);
    if (take < 1) return { logs: [] };
    var rows = sh.getRange(n - take + 2, 1, take, 4).getValues().map(clean_);
    if (id) rows = rows.filter(function (v) { return v[1] === id; });
    return { logs: rows.slice(-300).reverse().map(function (v) { return { at: v[0], id: v[1], type: v[2], detail: v[3] }; }) };
  },

  adminNote: function (q) {
    admin_(q.token);
    edit_(q.id, function (sh, r) { sh.getRange(r, COL.note + 1).setValue(safe_(str_(q.note, 500))); });
  },

  adminResetPw: function (q) {
    admin_(q.token);
    var pw = str_(q.pw, 100);
    if (pw.length < 6) fail_('BAD', '새 비밀번호는 6자 이상이어야 합니다.');
    var salt = Utilities.getUuid(), hash = hash_(pw, salt);
    edit_(q.id, function (sh, r, id) {
      sh.getRange(r, COL.salt + 1, 1, 2).setValues([[salt, hash]]);
      log_(id, [{ type: '비밀번호 재설정', detail: '관리자가 새 비밀번호를 지정함' }]);
    });
    clear_('s:' + str_(q.id, 40));
  },

  adminDelete: function (q) {
    admin_(q.token);
    edit_(q.id, function (sh, r, id) {
      sh.deleteRow(r);
      var lg = sheet_(LOG_SHEET, LOG_HEAD), n = lg.getLastRow() - 1;
      if (n < 1) return;
      var all = lg.getRange(2, 1, n, 4).getValues();
      var keep = all.filter(function (v) { return String(v[1]) !== id; });
      if (keep.length === all.length) return;
      lg.getRange(2, 1, n, 4).clearContent();
      if (keep.length) lg.getRange(2, 1, keep.length, 4).setValues(keep);
    });
  }
};

/* ---------- 인증 ---------- */
function hmac_(text, key) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, key, Utilities.Charset.UTF_8));
}
function secret_(name) {
  var p = props_(), v = p.getProperty(name);
  if (v) return v;
  return locked_(function () {
    v = p.getProperty(name);
    if (!v) { v = Utilities.getUuid() + Utilities.getUuid(); p.setProperty(name, v); }
    return v;
  });
}
/** 비밀번호는 원문을 저장하지 않고, 시트에 없는 비밀 키를 섞어 반복 해시한 값만 남깁니다. */
function hash_(pw, salt) {
  var key = secret_('PEPPER'), h = salt + ':' + pw;
  for (var i = 0; i < 200; i++) h = hmac_(salt + h, key);
  return h;
}
function token_(role, id, hash, hours) {
  var body = Utilities.base64EncodeWebSafe(JSON.stringify([role, id, Date.now() + hours * 3600000]), Utilities.Charset.UTF_8);
  return body + '.' + hmac_(body + hash, secret_('TOKEN_KEY'));
}
function open_(token, role) {
  try {
    var body = str_(token, 1000).split('.')[0];
    var d = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(body)).getDataAsString());
    if (d[0] === role && d[2] > Date.now()) return { id: String(d[1]), body: body };
  } catch (err) { /* 아래에서 처리 */ }
  fail_('EXPIRED', '로그인 시간이 끝났어요. 다시 로그인해 주세요.');
}
function verify_(token, t, hash) {
  if (token !== t.body + '.' + hmac_(t.body + hash, secret_('TOKEN_KEY'))) fail_('EXPIRED', '다시 로그인해 주세요.');
}
function student_(token) {
  var t = open_(token, 'S'), sh = sheet_(STUDENT_SHEET, STUDENT_HEAD), r = findRow_(sh, t.id);
  if (!r) fail_('EXPIRED', '계정을 찾을 수 없어요.');
  var v = row_(sh, r);
  verify_(token, t, v[COL.hash]);
  return { id: t.id, sh: sh, v: v };
}
function admin_(token) {
  verify_(token, open_(token, 'A'), props_().getProperty('ADMIN_HASH'));
}
/* 비밀번호를 연속으로 틀리면 10분 동안 잠급니다. */
function guard_(key, max) {
  if (Number(CacheService.getScriptCache().get('miss:' + key) || 0) >= max) fail_('LOCKED', '비밀번호를 여러 번 틀려서 잠시 잠겼어요. 10분 뒤에 다시 시도해 주세요.');
}
function miss_(key) {
  var c = CacheService.getScriptCache();
  c.put('miss:' + key, String(Number(c.get('miss:' + key) || 0) + 1), 600);
}
function clear_(key) { CacheService.getScriptCache().remove('miss:' + key); }

/* ---------- 시트 ---------- */
function props_() { return PropertiesService.getScriptProperties(); }
function sheet_(name, head) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(name);
  if (sh) return sh;
  return locked_(function () {
    sh = ss.getSheetByName(name);
    if (sh) return sh;
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
    SpreadsheetApp.flush();
    return sh;
  });
}
function findRow_(sh, id) {
  var n = sh.getLastRow() - 1;
  if (n < 1 || !id) return 0;
  var ids = sh.getRange(2, 1, n, 1).getValues();
  for (var i = 0; i < n; i++) if (String(ids[i][0]) === id) return i + 2;
  return 0;
}
function row_(sh, r) { return clean_(sh.getRange(r, 1, 1, STUDENT_HEAD.length).getValues()[0]); }
function clean_(v) {
  return v.map(function (x) { return x instanceof Date ? x.toISOString() : String(x).replace(/^'(?=[=+\-@])/, ''); });
}
function edit_(rawId, fn) {
  var id = str_(rawId, 40);
  locked_(function () {
    var sh = sheet_(STUDENT_SHEET, STUDENT_HEAD), r = findRow_(sh, id);
    if (!r) fail_('NONE', '학생을 찾을 수 없습니다.');
    fn(sh, r, id);
  });
}
function log_(id, events) {
  var sh = sheet_(LOG_SHEET, LOG_HEAD), now = Date.now();
  var rows = events.map(function (e) {
    var t = Number(e.at);
    if (!(t > now - 86400000 && t <= now)) t = now;
    return [new Date(t).toISOString(), id, safe_(str_(e.type, 30)), safe_(str_(e.detail, 600))];
  });
  var at = sh.getLastRow() + 1, lack = at + rows.length - 1 - sh.getMaxRows();
  if (lack > 0) sh.insertRowsAfter(sh.getMaxRows(), lack + 500);
  sh.getRange(at, 1, rows.length, 4).setValues(rows);
}
var held_ = false;
function locked_(fn) {
  if (held_) return fn();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) fail_('BUSY', '지금 접속이 몰리고 있어요. 잠시 후 다시 시도해 주세요.');
  held_ = true;
  try { var out = fn(); SpreadsheetApp.flush(); return out; } finally { held_ = false; lock.releaseLock(); }
}

/* ---------- 도구 ---------- */
function fail_(code, message) { var e = new Error(message); e.code = code; throw e; }
function str_(v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; }
function num_(v, max) { v = Math.round(Number(v)); return v > 0 ? Math.min(v, max) : 0; }
/* 시트에서 수식으로 실행되지 않게 막습니다. */
function safe_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }
function now_() { return new Date().toISOString(); }
function parse_(s) { try { return JSON.parse(s) || {}; } catch (err) { return {}; } }
function phone_(v) {
  var d = str_(v, 30).replace(/\D/g, '');
  if (!/^0\d{8,10}$/.test(d)) fail_('BAD', '전화번호를 다시 확인해 주세요. 예: 010-0000-0000');
  return d.length === 11 ? d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7) : d.replace(/^(02|\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
