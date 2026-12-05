const TROOP_FILTERS = ['馬','赤備え隊','弓','三河弓兵隊','甲斐弓騎兵','鉄砲','鉄砲僧兵','槍','僧兵'];
const TROOP_TYPES = ['馬','弓','鉄砲','槍'];
const TACTIC_TYPES = ['突','能','受','指','兵'];
const RANKS = ['S','A','B'];
const CONVEX = ['無凸','1凸','2凸','3凸','4凸','完凸'];

let me = { role: 'guest', username: '', canInput: false };
let formations = [];
let selectedOpponent = '';
let activeFilters = new Set();
let editingId = null;

const $ = id => document.getElementById(id);

async function api(path, opts = {}) {
  const r = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'エラー');
  return data;
}

function heiTacticName(f) {
  for (const s of f.slots || []) for (const t of s.tactics || []) {
    if (t.type === '兵' && t.name) return t.name;
  }
  return '';
}
function heading(f) {
  const h = heiTacticName(f);
  return h ? `${f.opponent} / ${f.troopType} / ${h}` : `${f.opponent} / ${f.troopType}`;
}
function dateLabel(d) {
  if (!d) return '';
  const [y, m, dd] = d.split('-').map(Number);
  return `${y}年${m}月${dd}日時点`;
}
function canEdit(f) {
  if (!me.canInput) return false;
  if (me.role === 'owner') return true;
  return (f.author || '') === me.username && me.username !== '';
}

function cardHtml(f) {
  const slots = (f.slots || []).map(s => `
    <div class="slot">
      <div class="slot-head">${s.role} Lv.${s.level} <span class="convex">${s.convex || ''}</span></div>
      <div class="general">${s.general || ''}</div>
      ${(s.tactics || []).map(t => `
        <div class="tactic"><span class="ticon">${t.type || ''}</span><span class="trank">${t.rank || ''}</span><span>${t.name || '-'}</span></div>`).join('')}
    </div>`).join('');
  const actions = canEdit(f) ? `<div class="card-actions">
      <button class="btn-small" onclick="startEdit(${f.id})">編集</button>
      <button class="btn-small" onclick="delFormation(${f.id})">削除</button>
    </div>` : '';
  return `<div class="card"><h3>${heading(f)}</h3>
    <div class="date">${dateLabel(f.recordedDate)}</div>
    <div class="slots">${slots}</div>
    <div class="author">登録：${f.author ? f.author : 'オーナー'}</div>${actions}</div>`;
}

function renderList() {
  const opponents = [...new Set(formations.map(f => f.opponent))];
  $('chips').innerHTML = opponents.map(o =>
    `<button class="chip ${selectedOpponent === o ? 'active' : ''}" onclick="selectOpponent('${o.replace(/'/g, "\\'")}')">${o}</button>`).join('');
  const rows = selectedOpponent ? formations.filter(f => f.opponent === selectedOpponent) : formations;
  $('list-cards').innerHTML = rows.length ? rows.map(cardHtml).join('') : '<div class="notice">該当する記録はありません。</div>';
}
function selectOpponent(o) {
  selectedOpponent = selectedOpponent === o ? '' : o;
  renderList();
}

function matchesFilter(f) {
  if (activeFilters.size === 0) return true;
  const h = heiTacticName(f);
  for (const t of activeFilters) if (f.troopType === t || h === t) return true;
  return false;
}
function renderInput() {
  $('filters').innerHTML = TROOP_FILTERS.map(t =>
    `<button class="chip ${activeFilters.has(t) ? 'active' : ''}" onclick="toggleFilter('${t}')">${t}</button>`).join('');
  const q = $('search').value.trim();
  const rows = formations.filter(f => (!q || f.opponent.includes(q)) && matchesFilter(f));
  $('search-count').textContent = rows.length + '件';
  $('input-cards').innerHTML = rows.length ? rows.map(cardHtml).join('') : '<div class="notice">0件<br>該当する記録はありません。</div>';
  renderFormArea();
}
function toggleFilter(t) {
  activeFilters.has(t) ? activeFilters.delete(t) : activeFilters.add(t);
  renderInput();
}

function tacticRow(t = {}) {
  return `<div class="tactic-row">
    <select class="t-type">${TACTIC_TYPES.map(x => `<option ${t.type === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
    <select class="t-rank">${RANKS.map(x => `<option ${t.rank === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
    <input class="t-name" type="text" placeholder="戦法名" value="${(t.name || '').replace(/"/g, '&quot;')}">
  </div>`;
}
function slotForm(s = {}, role) {
  const tactics = [...(s.tactics || []), {}, {}, {}].slice(0, 3);
  return `<div class="slot-form"><h4>${role}</h4>
    <div class="tactic-row">
      <input class="s-general" type="text" placeholder="武将名" value="${(s.general || '').replace(/"/g, '&quot;')}">
      <input class="s-level" type="number" min="1" max="50" value="${s.level || 50}" style="width:64px">
      <select class="s-convex">${CONVEX.map(x => `<option ${s.convex === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
    </div>
    ${tactics.map(tacticRow).join('')}
  </div>`;
}
function renderFormArea() {
  const area = $('form-area');
  if (!me.canInput) {
    area.innerHTML = '<div class="notice">入力権限がありません。オーナーに権限をもらってください</div>';
    return;
  }
  const f = editingId ? formations.find(x => x.id === editingId) : null;
  const slots = f ? f.slots : [{}, {}, {}];
  const roles = ['大将', '副将', '副将'];
  area.innerHTML = `<div class="form-card">
    <h3>${f ? '編成を編集' : '編成を登録'}</h3>
    <div class="tactic-row">
      <input id="f-opponent" type="text" placeholder="対戦相手名" value="${f ? f.opponent.replace(/"/g, '&quot;') : ''}">
      <select id="f-troop">${TROOP_TYPES.map(x => `<option ${f && f.troopType === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
      <input id="f-date" type="date" value="${f ? f.recordedDate : new Date().toISOString().slice(0, 10)}">
    </div>
    <div class="form-grid">${slots.map((s, i) => slotForm(s, roles[i])).join('')}</div>
    <div class="card-actions">
      <button class="btn-dark" onclick="saveFormation()">${f ? '上書き保存' : '登録'}</button>
      ${f ? '<button class="btn-small" onclick="cancelEdit()">キャンセル</button>' : ''}
    </div>
    <div id="form-error" class="error"></div>
  </div>`;
}
function collectForm() {
  const slotEls = document.querySelectorAll('.slot-form');
  const roles = ['大将', '副将', '副将'];
  const slots = [...slotEls].map((el, i) => ({
    role: roles[i],
    general: el.querySelector('.s-general').value.trim(),
    level: Number(el.querySelector('.s-level').value) || 50,
    convex: el.querySelector('.s-convex').value,
    tactics: [...el.querySelectorAll('.slot-form > .tactic-row, .tactic-row')].slice(1).map(r => ({
      type: r.querySelector('.t-type').value,
      rank: r.querySelector('.t-rank').value,
      name: r.querySelector('.t-name').value.trim(),
    })).filter(t => t.name),
  }));
  return {
    opponent: $('f-opponent').value.trim(),
    troopType: $('f-troop').value,
    recordedDate: $('f-date').value,
    slots,
  };
}
async function saveFormation() {
  const data = collectForm();
  if (!data.opponent) { $('form-error').textContent = '対戦相手名を入力してください'; return; }
  try {
    if (editingId) await api('/api/formations/' + editingId, { method: 'PUT', body: JSON.stringify(data) });
    else await api('/api/formations', { method: 'POST', body: JSON.stringify(data) });
    editingId = null;
    await refresh();
  } catch (e) { $('form-error').textContent = e.message; }
}
function startEdit(id) {
  editingId = id;
  switchTab('input');
  renderInput();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function cancelEdit() { editingId = null; renderInput(); }
async function delFormation(id) {
  if (!confirm('この編成を削除しますか？')) return;
  await api('/api/formations/' + id, { method: 'DELETE' });
  if (editingId === id) editingId = null;
  await refresh();
}

async function renderPerms() {
  const d = await api('/api/permissions');
  $('perm-list').innerHTML = d.permissions.length
    ? d.permissions.map(u => `<div class="perm-item"><span>${u}</span><button class="btn-small" onclick="revokePerm('${u.replace(/'/g, "\\'")}')">取り消し</button></div>`).join('')
    : '<div class="notice">権限を付与したユーザーはいません</div>';
}
async function revokePerm(u) {
  await api('/api/permissions/' + encodeURIComponent(u), { method: 'DELETE' });
  await renderPerms();
}

function switchTab(name) {
  document.querySelectorAll('.tab[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $('pane-list').classList.toggle('hidden', name !== 'list');
  $('pane-input').classList.toggle('hidden', name !== 'input');
  $('pane-perms').classList.toggle('hidden', name !== 'perms');
  if (name === 'perms') renderPerms();
}

async function refresh() {
  const d = await api('/api/formations');
  formations = d.formations;
  renderList();
  renderInput();
}

async function enterApp() {
  me = await api('/api/me');
  $('login-view').classList.add('hidden');
  $('app-view').classList.remove('hidden');
  $('who').textContent = me.role === 'guest' ? 'ゲスト' : `${me.username}（${me.role === 'owner' ? 'オーナー' : 'ユーザー'}）`;
  $('tab-perms').classList.toggle('hidden', me.role !== 'owner');
  switchTab('list');
  await refresh();
}

$('login-btn').onclick = async () => {
  try {
    await api('/api/login', { method: 'POST', body: JSON.stringify({ username: $('login-username').value, password: $('login-password').value }) });
    await enterApp();
  } catch (e) { $('login-error').textContent = e.message; }
};
$('guest-btn').onclick = async () => { await api('/api/logout', { method: 'POST' }); await enterApp(); };
$('logout-btn').onclick = async () => { await api('/api/logout', { method: 'POST' }); location.reload(); };
document.querySelectorAll('.tab[data-tab]').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
$('search').oninput = renderInput;
$('search-clear').onclick = () => { $('search').value = ''; renderInput(); };
$('back-btn').onclick = () => { selectedOpponent = ''; switchTab('list'); renderList(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
$('perm-grant').onclick = async () => {
  const u = $('perm-username').value.trim();
  if (!u) return;
  await api('/api/permissions', { method: 'POST', body: JSON.stringify({ username: u }) });
  $('perm-username').value = '';
  await renderPerms();
};

(async () => {
  me = await api('/api/me');
  if (me.role !== 'guest' || document.cookie.includes('session=')) await enterApp();
})();
