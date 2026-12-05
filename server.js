// 風林火山専用 攻略サイト - サーバー
// データ保存先: DATABASE_URL があれば Neon (PostgreSQL)、なければローカルの data.json
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const OWNER_USERNAME = process.env.OWNER_USERNAME || 'owner';
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || 'change-me';
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-secret-change-me';
const DATABASE_URL = process.env.DATABASE_URL || '';

// ---------- ストレージ層 ----------
let pool = null;
if (DATABASE_URL) {
  const { Pool } = require('pg');
  pool = new Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } });
}

const DATA_FILE = path.join(__dirname, 'data.json');
function loadLocal() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return { formations: [], permissions: [], seq: 0 }; }
}
function saveLocal(d) { fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2)); }

const SEED = [{
  opponent: '不破信行', recordedDate: '2026-12-04', troopType: '弓', author: '',
  slots: [
    { role: '大将', level: 50, convex: '無凸', general: '豊臣秀吉', tactics: [
      { type: '指', rank: 'S', name: '千成瓢箪' }, { type: '能', rank: 'S', name: '回転天運' }, { type: '兵', rank: 'S', name: '三河弓兵隊' } ] },
    { role: '副将', level: 50, convex: '無凸', general: '竹中半兵衛', tactics: [
      { type: '能', rank: 'S', name: '十面埋伏' }, { type: '能', rank: 'S', name: '嚢砂ノ計' }, { type: '受', rank: 'S', name: '運勝の鼻' } ] },
    { role: '副将', level: 50, convex: '無凸', general: 'ねね', tactics: [
      { type: '指', rank: 'S', name: '比翼連理' }, { type: '指', rank: 'S', name: '罵詈雑言' }, { type: '受', rank: 'S', name: '沈魚落雁' } ] },
  ],
}];

let seeded = false;
async function ensureSeed() {
  if (seeded) return; seeded = true;
  const rows = await dbListFormations();
  if (rows.length === 0) {
    for (const f of SEED) await dbAddFormation(f);
  }
}

async function dbListFormations() {
  if (pool) {
    const r = await pool.query('SELECT id, data, author FROM formations ORDER BY id DESC');
    return r.rows.map(row => ({ id: row.id, ...row.data, author: row.author || '' }));
  }
  const d = loadLocal();
  return [...d.formations].sort((a, b) => b.id - a.id);
}
async function dbAddFormation(f) {
  if (pool) {
    const r = await pool.query('INSERT INTO formations (data, author) VALUES ($1, $2) RETURNING id',
      [JSON.stringify({ opponent: f.opponent, recordedDate: f.recordedDate, troopType: f.troopType, slots: f.slots }), f.author || '']);
    return r.rows[0].id;
  }
  const d = loadLocal(); const id = ++d.seq;
  d.formations.push({ id, opponent: f.opponent, recordedDate: f.recordedDate, troopType: f.troopType, slots: f.slots, author: f.author || '' });
  saveLocal(d); return id;
}
async function dbUpdateFormation(id, f) {
  if (pool) {
    await pool.query('UPDATE formations SET data = $1 WHERE id = $2',
      [JSON.stringify({ opponent: f.opponent, recordedDate: f.recordedDate, troopType: f.troopType, slots: f.slots }), id]);
    return;
  }
  const d = loadLocal(); const row = d.formations.find(x => x.id === id);
  if (row) { row.opponent = f.opponent; row.recordedDate = f.recordedDate; row.troopType = f.troopType; row.slots = f.slots; }
  saveLocal(d);
}
async function dbDeleteFormation(id) {
  if (pool) { await pool.query('DELETE FROM formations WHERE id = $1', [id]); return; }
  const d = loadLocal(); d.formations = d.formations.filter(x => x.id !== id); saveLocal(d);
}
async function dbGetFormation(id) {
  const all = await dbListFormations();
  return all.find(x => x.id === id) || null;
}
async function dbListPermissions() {
  if (pool) {
    const r = await pool.query('SELECT username FROM input_permissions ORDER BY username');
    return r.rows.map(x => x.username);
  }
  return [...loadLocal().permissions].sort();
}
async function dbGrant(username) {
  if (pool) { await pool.query('INSERT INTO input_permissions (username) VALUES ($1) ON CONFLICT DO NOTHING', [username]); return; }
  const d = loadLocal(); if (!d.permissions.includes(username)) d.permissions.push(username); saveLocal(d);
}
async function dbRevoke(username) {
  if (pool) { await pool.query('DELETE FROM input_permissions WHERE username = $1', [username]); return; }
  const d = loadLocal(); d.permissions = d.permissions.filter(x => x !== username); saveLocal(d);
}

async function initDb() {
  if (pool) {
    await pool.query('CREATE TABLE IF NOT EXISTS formations (id SERIAL PRIMARY KEY, data JSONB NOT NULL, author TEXT NOT NULL DEFAULT \'\')');
    await pool.query('CREATE TABLE IF NOT EXISTS input_permissions (username TEXT PRIMARY KEY)');
  }
  await ensureSeed();
}

// ---------- セッション ----------
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return body + '.' + mac;
}
function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expect = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
}
function getSession(req) {
  const cookie = req.headers.cookie || '';
  const m = cookie.match(/session=([^;]+)/);
  return m ? verify(decodeURIComponent(m[1])) : null;
}

// ---------- HTTP ----------
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise(resolve => {
    let s = ''; req.on('data', c => s += c); req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { resolve({}); } });
  });
}

async function canInput(session) {
  if (!session) return false;
  if (session.role === 'owner') return true;
  const perms = await dbListPermissions();
  return perms.includes(session.username);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (p === '/api/login' && req.method === 'POST') {
      const b = await readBody(req);
      const username = String(b.username || '').trim();
      if (!username) return sendJson(res, 400, { error: 'ユーザー名を入力してください' });
      let role = 'user';
      if (username === OWNER_USERNAME) {
        if (String(b.password || '') !== OWNER_PASSWORD) return sendJson(res, 401, { error: 'パスワードが違います' });
        role = 'owner';
      }
      const token = sign({ username, role });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': `session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000` });
      return res.end(JSON.stringify({ username, role }));
    }
    if (p === '/api/logout' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': 'session=; HttpOnly; Path=/; Max-Age=0' });
      return res.end('{}');
    }
    if (p === '/api/me' && req.method === 'GET') {
      const s = getSession(req);
      if (!s) return sendJson(res, 200, { role: 'guest', username: '', canInput: false });
      return sendJson(res, 200, { role: s.role, username: s.username, canInput: await canInput(s) });
    }
    if (p === '/api/formations' && req.method === 'GET') {
      return sendJson(res, 200, { formations: await dbListFormations() });
    }
    if (p === '/api/formations' && req.method === 'POST') {
      const s = getSession(req);
      if (!(await canInput(s))) return sendJson(res, 403, { error: '入力権限がありません' });
      const b = await readBody(req);
      const id = await dbAddFormation({ ...b, author: s.role === 'owner' ? '' : s.username });
      return sendJson(res, 200, { id });
    }
    const fm = p.match(/^\/api\/formations\/(\d+)$/);
    if (fm && (req.method === 'PUT' || req.method === 'DELETE')) {
      const s = getSession(req);
      if (!(await canInput(s))) return sendJson(res, 403, { error: '入力権限がありません' });
      const row = await dbGetFormation(Number(fm[1]));
      if (!row) return sendJson(res, 404, { error: '見つかりません' });
      const mine = s.role === 'owner' || (row.author || '') === s.username;
      if (!mine) return sendJson(res, 403, { error: '自分の編成だけ操作できます' });
      if (req.method === 'PUT') { const b = await readBody(req); await dbUpdateFormation(row.id, b); }
      else await dbDeleteFormation(row.id);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/permissions' && req.method === 'GET') {
      const s = getSession(req);
      if (!s || s.role !== 'owner') return sendJson(res, 403, { error: 'オーナー専用です' });
      return sendJson(res, 200, { permissions: await dbListPermissions() });
    }
    if (p === '/api/permissions' && req.method === 'POST') {
      const s = getSession(req);
      if (!s || s.role !== 'owner') return sendJson(res, 403, { error: 'オーナー専用です' });
      const b = await readBody(req);
      const username = String(b.username || '').trim();
      if (!username) return sendJson(res, 400, { error: 'ユーザー名を入力してください' });
      await dbGrant(username);
      return sendJson(res, 200, { permissions: await dbListPermissions() });
    }
    const pm = p.match(/^\/api\/permissions\/(.+)$/);
    if (pm && req.method === 'DELETE') {
      const s = getSession(req);
      if (!s || s.role !== 'owner') return sendJson(res, 403, { error: 'オーナー専用です' });
      await dbRevoke(decodeURIComponent(pm[1]));
      return sendJson(res, 200, { permissions: await dbListPermissions() });
    }

    // 静的ファイル（公開してよいファイルだけ）
    const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' };
    if (!STATIC[p]) { res.writeHead(404); return res.end('not found'); }
    const full = path.join(__dirname, STATIC[p]);
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
    res.writeHead(200, { 'Content-Type': types[path.extname(full)] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: 'サーバーエラー' });
  }
});

initDb().then(() => {
  server.listen(PORT, () => console.log('huurin-site listening on ' + PORT + (pool ? ' (Neon/Postgres)' : ' (local data.json)')));
}).catch(e => { console.error('DB init failed', e); process.exit(1); });
