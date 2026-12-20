import { createHash, createCipheriv, createDecipheriv, createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

const url = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis(...cmd) {
  const r = await fetch(url(), { method: 'POST', headers: { Authorization: `Bearer ${token()}` }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error || 'redis ' + r.status);
  return j.result;
}
/* 데이터베이스 화면을 열어도 짝과 편지가 바로 읽히지 않게 암호로 바꿔 저장해요 */
const aes = () => createHash('sha256').update('manito:' + token()).digest();
const pack = v => {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', aes(), iv), d = Buffer.concat([c.update(JSON.stringify(v), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64');
};
const unpack = s => {
  const b = Buffer.from(s, 'base64'), d = createDecipheriv('aes-256-gcm', aes(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
};
async function all(KEY) {
  const flat = (await redis('HGETALL', KEY)) || [], o = {};
  for (let i = 0; i < flat.length; i += 2) o[flat[i]] = unpack(flat[i + 1]);
  return o;
}
class Bad extends Error { constructor(status, code) { super(code); this.status = status; } }
const str = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');
const list = (a, ok) => (Array.isArray(a) ? a.filter(ok).slice(0, 400) : []);
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s);
function settings(b) {
  const budget = Math.round(Number(b.budget));
  if (!(budget >= 0 && budget <= 20000) || !isDay(b.reveal)) throw new Bad(400, 'bad-settings');
  return { budget, reveal: b.reveal };
}
/* 자기 자신은 뽑히지 않는 무작위 짝 */
function draw(n) {
  let p;
  do {
    p = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) { const j = randomInt(i + 1); [p[i], p[j]] = [p[j], p[i]]; }
  } while (p.some((x, i) => x === i));
  return p;
}

/* 미리 만들어 둔 초대 코드예요. 나머지는 첫 화면에서 누구나 만들어요. 코드마다 기록이 완전히 따로 저장돼요 */
const ROOMS = [], MAX = 8;
const today = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);

/* ---------- 로그인 ----------
   비밀번호는 저장하지 않고 scrypt로 바꾼 값만 둬요. 로그인 표시는 서버가 서명한 HttpOnly 쿠키예요 */
const DAYS = 60, sign = t => createHmac('sha256', 'manito-session:' + token()).update(t).digest('base64url');
const same = (x, y) => { const p = Buffer.from(x), q = Buffer.from(y); return p.length === q.length && timingSafeEqual(p, q); };
const cookie = (v, age) => `manito=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const session = uid => { const t = `${uid}.${Date.now() + DAYS * 864e5}`; return cookie(`${t}.${sign(t)}`, DAYS * 86400); };
const whoIs = header => {
  const v = /(?:^|;\s*)manito=([^;]+)/.exec(header || '')?.[1], m = /^([a-z0-9]{4,32})\.(\d+)\.([\w-]+)$/.exec(v || '');
  return m && same(m[3], sign(`${m[1]}.${m[2]}`)) && Number(m[2]) > Date.now() ? m[1] : '';
};
const hashPw = (pw, salt) => scryptSync(pw.normalize('NFC'), salt, 32).toString('base64');
/* 소셜 로그인 아이디는 25자라서 직접 만든 아이디(최대 16자)와 겹치지 않아요 */
const social = uid => uid.length > 16, label = uid => (social(uid) ? { k: '카카오 계정', g: '구글 계정', n: '네이버 계정' }[uid[0]] : uid);
const SITE = () => process.env.SITE_URL || 'https://family-manito.vercel.app', BACK = () => SITE() + '/api';
const PROVIDERS = {
  kakao: { tag: 'k', id: 'KAKAO_REST_KEY', secret: 'KAKAO_CLIENT_SECRET', auth: 'https://kauth.kakao.com/oauth/authorize', token: 'https://kauth.kakao.com/oauth/token', who: async t => (await bearer('https://kapi.kakao.com/v2/user/me', t.access_token)).id },
  naver: { tag: 'n', id: 'NAVER_CLIENT_ID', secret: 'NAVER_CLIENT_SECRET', auth: 'https://nid.naver.com/oauth2.0/authorize', token: 'https://nid.naver.com/oauth2.0/token', who: async t => (await bearer('https://openapi.naver.com/v1/nid/me', t.access_token)).response?.id },
  google: { tag: 'g', id: 'GOOGLE_CLIENT_ID', secret: 'GOOGLE_CLIENT_SECRET', scope: 'openid', auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', who: async t => JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url')).sub },
};
const bearer = async (u, t) => (await fetch(u, { headers: { Authorization: 'Bearer ' + t } })).json();
const providers = () => Object.keys(PROVIDERS).filter(k => process.env[PROVIDERS[k].id]);
/* 이름이나 이메일은 받지 않고, 같은 사람인지 알아볼 번호만 받아서 바꿔 저장해요 */
async function oauth(q, cookies) {
  const temp = (v, age) => `manito_oauth=${v}; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
  if (q.login) {
    const p = Object.hasOwn(PROVIDERS, q.login) && providers().includes(q.login) ? PROVIDERS[q.login] : null;
    if (!p) return { to: '/?login=fail' };
    const room = /^[a-z0-9-]{6,24}$/.test(q.room || '') ? q.room : '', nonce = randomBytes(16).toString('hex'), body = `${q.login}.${room}.${nonce}.${Date.now() + 6e5}`;
    const u = new URL(p.auth);
    u.search = new URLSearchParams({ response_type: 'code', client_id: process.env[p.id], redirect_uri: BACK(), state: `${body}.${sign('oauth:' + body)}`, ...(p.scope ? { scope: p.scope } : {}) });
    return { to: u.href, cookies: [temp(nonce, 600)] };
  }
  const m = /^(\w+)\.([a-z0-9-]*)\.([a-f0-9]{32})\.(\d+)\.([\w-]+)$/.exec(q.state || ''), nonce = /(?:^|;\s*)manito_oauth=([a-f0-9]{32})/.exec(cookies || '')?.[1];
  if (!m || !same(m[5], sign('oauth:' + m.slice(1, 5).join('.')))) return { to: '/?login=fail' };
  const room = m[2] ? '#' + m[2] : '', fail = { to: '/?login=fail' + room, cookies: [temp('', 0)] };
  if (m[3] !== nonce || Number(m[4]) < Date.now() || !q.code) return fail;
  try {
    const p = PROVIDERS[m[1]], r = await fetch(p.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', client_id: process.env[p.id], ...(process.env[p.secret] ? { client_secret: process.env[p.secret] } : {}), redirect_uri: BACK(), code: q.code, state: q.state }).toString() });
    const t = await r.json(), who = r.ok && !t.error ? await p.who(t) : null;
    if (!who) { console.error('oauth', m[1], r.status, t.error); return fail; }
    const uid = p.tag + createHmac('sha256', 'manito-social:' + token()).update(m[1] + ':' + who).digest('hex').slice(0, 24);
    return { to: '/?login=ok' + room, cookies: [temp('', 0), session(uid)] };
  } catch (e) { console.error('oauth', m[1], e.message); return fail; }
}
const USER = uid => 'manito-user:' + uid;
const addRoom = (uid, code) => redis('HSET', USER(uid), 'r/' + code, pack(Date.now()));
async function limit(key, max, sec) {
  const k = 'manito-limit:' + createHash('sha256').update(token() + key).digest('hex').slice(0, 24), n = await redis('INCR', k);
  if (n === 1) await redis('EXPIRE', k, sec);
  if (n > max) throw new Bad(429, 'too-many');
  return k;
}
async function account(b, ip, me, out) {
  if (b.op === 'logout') { out.cookie = cookie('', 0); return { ok: true }; }
  if (b.op === 'me') {
    if (!me) return { user: '', providers: providers() };
    const codes = Object.keys(await all(USER(me))).filter(k => k.startsWith('r/')).map(k => k.slice(2)).slice(0, 20), rooms = [];
    for (const code of codes) {
      const o = await all('manito:' + code);
      if (Object.keys(o).some(k => k.startsWith('p/') && o[k].uid === me)) rooms.push({ code, title: o.cfg?.title || '우리 가족' });
    }
    return { user: label(me), rooms };
  }
  const pw = typeof b.pw === 'string' ? b.pw : '';
  if (b.op === 'password') {
    if (!me || social(me)) throw new Bad(401, 'login');
    if (pw.length < 6 || pw.length > 64) throw new Bad(400, 'bad-pw');
    const salt = randomBytes(16).toString('base64');
    await redis('HSET', USER(me), 'auth', pack({ salt, hash: hashPw(pw, salt) }));
    return { ok: true };
  }
  const uid = str(b.uid, 40).trim().toLowerCase();
  if (b.op === 'signup') {
    if (!/^[a-z0-9]{4,16}$/.test(uid)) throw new Bad(400, 'bad-id');
    if (pw.length < 6 || pw.length > 64) throw new Bad(400, 'bad-pw');
    await limit('signup' + ip, 20, 3600);
    const salt = randomBytes(16).toString('base64');
    if (!(await redis('HSETNX', USER(uid), 'auth', pack({ salt, hash: hashPw(pw, salt) })))) throw new Bad(409, 'id-taken');
  } else {
    await limit('login-ip' + ip, 60, 600);
    const k = await limit('login' + uid, 10, 600), a = /^[a-z0-9]{4,16}$/.test(uid) ? (await all(USER(uid))).auth : null;
    /* 없는 아이디도 같은 시간이 걸리고 같은 안내가 나와요 */
    const ok = same(hashPw(pw.slice(0, 64), a?.salt || 'none'), a?.hash || '') && !!a;
    if (!ok) throw new Bad(401, 'wrong');
    await redis('DEL', k);
  }
  out.cookie = session(uid);
  return { user: uid };
}

async function create(b, ip, uid) {
  if (!uid) throw new Bad(401, 'login');
  const size = Number(b.size), name = str(b.name, 12).trim(), title = str(b.title, 16).trim() || '우리 마니또';
  if (!Number.isInteger(size) || size < 2 || size > MAX) throw new Bad(400, 'size');
  if (!name) throw new Bad(400, 'name');
  const cfg = { title, size, ...settings(b) };
  /* 한 곳에서 너무 많이 만들지 못하게 막아요 */
  await limit('create' + ip, 10, 3600);
  const code = randomBytes(6).toString('hex'), link = randomBytes(12).toString('hex'), KEY = 'manito:' + code;
  cfg.owner = link;
  await redis('HSET', KEY, 'cfg', pack(cfg), 'p/0', pack({ name, link, uid }), 'hint/0', pack({ want: str(b.want, 200).trim(), avoid: str(b.avoid, 200).trim() }));
  await redis('EXPIRE', KEY, 90 * 86400);
  await addRoom(uid, code);
  return { code };
}

async function handle(b, ip, uid, out) {
  if (['me', 'signup', 'login', 'logout', 'password'].includes(b.op)) return account(b, ip, uid, out);
  if (b.op === 'create') return create(b, ip, uid);
  const CODE = /^[a-z0-9-]{6,24}$/.test(b.code) ? b.code : '';
  if (!CODE) throw new Bad(403, 'code');
  const KEY = 'manito:' + CODE, hset = (f, v) => redis('HSET', KEY, f, pack(v));
  const o = await all(KEY), dr = o.draw || { round: 0, to: [], open: false, drawn: '' };
  const { owner: ownerLink, ...saved } = o.cfg || {};
  const cfg = { title: '우리 가족', size: 4, budget: 20000, reveal: '2026-12-19', ...saved }, SIZE = dr.round ? dr.to.length : cfg.size, people = Array.from({ length: SIZE }, (_, i) => o['p/' + i]);
  const me = uid ? people.findIndex(p => p?.uid === uid) : -1, n = SIZE;
  cfg.budget = Math.min(cfg.budget, 20000);
  /* 만든 사람(또는 맨 처음 참여한 사람)만 설정을 바꿔요 */
  let owner = people.findIndex(p => p && p.link === ownerLink);
  if (owner < 0) owner = people.findIndex(Boolean);
  const test = CODE.startsWith('test-'), base = { test, ...cfg, size: SIZE, round: dr.round };
  if (!o.cfg && !ROOMS.includes(CODE)) throw new Bad(403, 'code');
  const okSize = x => { const v = Number(x); if (!Number.isInteger(v) || v < 2 || v > MAX) throw new Bad(400, 'size'); return v; };
  /* 정한 인원이 다 차면 자동으로 뽑아요. 동시에 눌러도 한 번만 정해져요 */
  const drawIfFull = async () => {
    const now = await all(KEY), k = now.cfg?.size || 4;
    if (Array.from({ length: k }, (_, i) => now['p/' + i]).every(Boolean)) await redis('HSETNX', KEY, 'draw', pack({ round: 1, open: false, drawn: today(), to: draw(k) }));
  };
  const checkName = () => {
    const name = str(b.name, 12).trim();
    if (!name) throw new Bad(400, 'name');
    if (people.some((p, i) => i !== me && p?.name === name)) throw new Bad(409, 'same-name');
    return name;
  };
  const hint = { want: str(b.want, 200).trim(), avoid: str(b.avoid, 200).trim() };

  /* 시험용 링크에서만 처음부터 다시 할 수 있어요 */
  if (b.op === 'reset' && test) { await redis('DEL', KEY); return { ok: true }; }
  if (me < 0) {
    if (b.op === 'get') return { ...base, me: -1, user: label(uid), providers: providers(), people: people.map(p => ({ name: p?.name || '', joined: !!p })) };
    if (!uid) throw new Bad(401, 'login');
    /* 로그인 기능이 생기기 전에 참여한 사람: 예전 열쇠를 아이디에 한 번 이어 줘요 */
    if (b.op === 'claim') {
      const at = people.findIndex(p => p && !p.uid && typeof b.link === 'string' && p.link === b.link);
      if (at < 0) throw new Bad(403, 'claim');
      await hset('p/' + at, { ...people[at], uid }); await addRoom(uid, CODE);
      return { ok: true };
    }
    if (b.op !== 'join') throw new Bad(403, 'code');
    /* 처음 들어온 사람이 인원을 정해요 */
    const first = !dr.round && !people.some(Boolean) && b.size !== undefined, size = first ? okSize(b.size) : SIZE;
    const name = checkName(), link = randomBytes(12).toString('hex');
    let at = -1;
    if (!people.some(Boolean)) await hset('cfg', { ...cfg, size, owner: link });
    for (let i = 0; i < size && at < 0; i++) if (!people[i] && (await redis('HSETNX', KEY, 'p/' + i, pack({ name, link, uid })))) at = i;
    if (at < 0) throw new Bad(409, 'full');
    await hset('hint/' + at, hint);
    await addRoom(uid, CODE);
    await drawIfFull();
    return { ok: true };
  }
  if (b.op === 'join' || b.op === 'claim') return { ok: true };
  const from = dr.to.indexOf(me), get = (k, i) => o[k + '/' + i] || null;

  /* 짝이 정해진 날부터 공개일까지 해낸 미션 날짜 */
  const stamps = i => [...new Set(get('mine', i)?.done || [])].filter(d => d >= dr.drawn && d <= cfg.reveal).sort();
  if (b.op === 'get') {
    const t = (dr.round && get('hint', dr.to[me])) || {};
    return {
      ...base, me, user: label(uid), owner: me === owner, ownerName: people[owner]?.name || '', open: dr.open, drawn: dr.drawn, code: CODE,
      people: people.map((p, i) => ({ name: p?.name || '', joined: !!p, letter: !!get('letter', i) })),
      to: dr.to[me] ?? null, hint: { want: t.want || '', avoid: t.avoid || '' }, myHint: get('hint', me) || { want: '', avoid: '' },
      mine: get('mine', me), sent: get('letter', me)?.text ?? null,
      /* 마니또 정체와 편지는 공개를 시작하고 본인이 봉투를 연 뒤에만 내려보내요 */
      ...(dr.open ? { results: people.map((_, i) => get('result', i) && { id: i, from: dr.to.indexOf(i), guess: get('result', i).guess, stamps: stamps(dr.to.indexOf(i)).length }).filter(Boolean) } : {}),
      ...(dr.open && get('result', me) ? { from, letter: get('letter', from)?.text ?? null, missions: stamps(from) } : {}),
    };
  }
  if (b.op === 'hint') { const name = checkName(); await hset('p/' + me, { ...people[me], name }); await hset('hint/' + me, hint); }
  else if (b.op === 'settings') {
    if (me !== owner) throw new Bad(403, 'owner-only');
    if (dr.open) throw new Bad(409, 'opened');
    const size = dr.round ? SIZE : okSize(b.size), next = { title: cfg.title, size, ...settings(b), owner: people[me].link };
    if (size < people.filter(Boolean).length) throw new Bad(409, 'too-small');
    /* 인원을 줄이면 뒤쪽 자리에 있던 사람을 앞쪽 빈자리로 옮겨요 */
    for (let i = size; i < SIZE; i++) if (people[i]) {
      const to = people.findIndex(p => !p);
      await hset('p/' + to, people[i]); await hset('hint/' + to, get('hint', i) || { want: '', avoid: '' });
      await redis('HDEL', KEY, 'p/' + i, 'hint/' + i);
      people[to] = people[i]; people[i] = undefined;
    }
    await hset('cfg', next);
    if (!dr.round) await drawIfFull();
  }
  else if (b.op === 'leave') {
    if (dr.round) throw new Bad(409, 'drawn');
    if (me === owner) await hset('cfg', { ...cfg, owner: people.find((p, i) => p && i !== me)?.link || '' });
    await redis('HDEL', KEY, 'p/' + me, 'hint/' + me);
    await redis('HDEL', USER(uid), 'r/' + CODE);
  } else if (!dr.round) throw new Bad(409, 'waiting');
  else if (b.op === 'mine') {
    const d = b.mine || {}, g = d.guess;
    await hset('mine/' + me, { draft: str(d.draft, 3000), seen: !!d.seen, ready: !!d.ready, done: list(d.done, isDay), guess: Number.isInteger(g) && g >= 0 && g < n && g !== me ? g : null });
  } else if (b.op === 'letter') {
    if (!str(b.text, 3000).trim()) throw new Bad(400, 'empty');
    await hset('letter/' + me, { text: str(b.text, 3000) });
  } else if (b.op === 'open') {
    if (today() < cfg.reveal) throw new Bad(403, 'too-early');
    await hset('draw', { ...dr, open: true });
  } else if (b.op === 'reveal') {
    if (!dr.open) throw new Bad(403, 'not-open');
    if (!Number.isInteger(b.guess) || b.guess < 0 || b.guess >= n || b.guess === me) throw new Bad(400, 'guess');
    await redis('HSETNX', KEY, 'result/' + me, pack({ guess: b.guess }));
  } else throw new Bad(400, 'op');
  return { ok: true };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET' && (req.query?.login || req.query?.state)) {
    const { to, cookies } = await oauth(req.query, req.headers?.cookie);
    if (cookies) res.setHeader('Set-Cookie', cookies);
    res.setHeader('Location', to);
    return res.status(302).end();
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!url() || !token()) return res.status(503).json({ error: 'no-database' });
  const out = {};
  try { const answer = await handle(req.body && typeof req.body === 'object' ? req.body : {}, String(req.headers?.['x-real-ip'] || req.headers?.['x-forwarded-for'] || ''), whoIs(req.headers?.cookie), out);
    if (out.cookie) res.setHeader('Set-Cookie', out.cookie);
    res.status(200).json(answer);
  } catch (e) {
    if (!(e instanceof Bad)) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'server' });
  }
}
