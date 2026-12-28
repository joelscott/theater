'use strict';
/* Heating & Cooling. Loaded after index.html's main script and uses its helpers ($, esc, sb, me, cur, toast, day, localDay, rGuard…).
   Only logins given the Heating & Cooling tab can read; of those, managers log filter work and admins edit units. The database enforces the same. */
const H = {units:[], log:[], todos:[], stock:[], key:null, pics:new Map()};
const H_COIL = {none:{label:'Not checked', color:'#7a8b99'}, clean:{label:'Clean', color:'#2e7d32'}, low:{label:'Light cleaning', color:'#1e88e5'}, medium:{label:'Needs cleaning', color:'#b45309'}, high:{label:'Clean first', color:'#c62828'}};
const H_KIND = {changed:'Filters changed', checked:'Checked, still good', note:'Note'};
const H_TIPS = '<ul class="htips"><li><b>Label each filter</b> with the date where you can read it from outside the unit with the cover off.</li><li><b>Shut off each unit</b> before you work on it.</li><li><b>Don’t leave</b> until you’ve confirmed every unit is running properly.</li></ul>';
const hAdmin = () => me.role === 'admin';
const hLog = () => canFix();
const plusMonths = (d, n) => { const x = new Date(d + 'T12:00:00'), t = x.getDate(); x.setMonth(x.getMonth() + n); if (x.getDate() !== t) x.setDate(0); return x.toISOString().slice(0, 10); };
const daysTo = d => Math.round((new Date(d + 'T12:00:00') - new Date(localDay() + 'T12:00:00')) / 864e5);
function hDue(u){
  if (!u.next_check) return {cls:'', color:'#7a8b99', text:'No check scheduled'};
  const n = daysTo(u.next_check);
  if (n < 0) return {cls:'bad', color:'#c62828', text:'Filter check overdue by ' + -n + (n === -1 ? ' day' : ' days')};
  if (n === 0) return {cls:'bad', color:'#c62828', text:'Check filters today'};
  return {cls:n <= 7 ? 'wait' : 'good', color:n <= 7 ? '#b45309' : '#2e7d32', text:'Check filters ' + day(u.next_check)};
}
const hFilters = u => u.filter_size ? (u.filter_qty ? u.filter_qty + ' × ' : '') + u.filter_size : 'Size not recorded';

async function hLoad(){
  const [u, s, t, k, f] = await Promise.all([
    sb.from('hvac_units').select('*').eq('theater_id', cur.id).order('num'),
    hAdmin() ? sb.from('hvac_todos').select('*').eq('theater_id', cur.id).order('created_at') : {data:[]},
    api.listTickets(),
    sb.from('hvac_settings').select('*').eq('theater_id', cur.id).maybeSingle(),
    sb.from('hvac_stock').select('*').eq('theater_id', cur.id)]);
  H.units = ok(u); H.todos = ok(s); tickets = t; H.stock = ok(f); H.key = (ok(k) || {}).photo_key || null;
  H.log = H.units.length ? ok(await sb.from('hvac_log').select('*').in('unit_id', H.units.map(x => x.id)).order('done_on', {ascending:false}).order('created_at', {ascending:false})) : [];
}
async function hRefresh(){
  const box = $('#hvacSec');
  try { await hLoad(); hRender(); }
  catch (e) { box.innerHTML = '<div class="empty">Could not load Heating &amp; Cooling: ' + esc(errMsg(e)) + '</div>'; }
}
/* Photos are either in private storage, or shipped encrypted with the site; the key is only given to signed-in users. */
async function hPic(path){
  if (H.pics.has(path)) return H.pics.get(path);
  if (!path.startsWith('enc:')) return signed('photos', path);
  if (!H.key) return '';
  const raw = new Uint8Array(await (await fetch(path.slice(4))).arrayBuffer());
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(H.key.match(/../g), h => parseInt(h, 16)), 'AES-GCM', false, ['decrypt']);
  const url = URL.createObjectURL(new Blob([await crypto.subtle.decrypt({name:'AES-GCM', iv:raw.slice(0, 12)}, key, raw.slice(12))], {type:'image/jpeg'}));
  H.pics.set(path, url); return url;
}
const hTickets = u => tickets.filter(t => t.category === 'hvac' && t.status === 'open' && new RegExp('\\bUnit ' + u.num + '\\b', 'i').test(t.title));

const hTixList = () => tickets.filter(t => t.category === 'hvac' && t.status === view).sort((a, b) => view === 'fixed' ? new Date(b.fixedAt) - new Date(a.fixedAt) : prio(a.priority).rank - prio(b.priority).rank || a.title.localeCompare(b.title));
const hTixBox = () => '<h3>Tickets</h3><nav class="tabs">' + ['open', 'fixed'].map(v => '<button data-hv="' + v + '"' + (view === v ? ' class="on"' : '') + '>' + (v === 'open' ? 'Open' : 'Archive') + ' <b>' + tickets.filter(t => t.category === 'hvac' && t.status === v).length + '</b></button>').join('') + '</nav><div class="hcards" id="hTix">' + (hTixList().map(card).join('') || '<div class="empty">' + (view === 'open' ? 'No open heating and cooling tickets.' : 'No fixed tickets yet.') + '</div>') + '</div>';
function hTixWire(box){
  $('#hTix').onclick = onTicketClick;
  box.querySelectorAll('[data-hv]').forEach(b => b.onclick = () => { view = b.dataset.hv; hRender(); });
}
function hRender(){
  const box = $('#hvacSec'), us = H.units;
  if (!us.length){
    box.innerHTML = '<div class="empty">No heating and cooling units yet.' + (hAdmin() ? '<br><br><button class="btn" id="hAdd">+ Add unit</button>' : '') + '</div>' + hTixBox();
    hTixWire(box);
    if (hAdmin()) $('#hAdd').onclick = () => hUnitForm(); return;
  }
  const buy = {}; us.forEach(u => { if (u.filter_size && u.filter_qty) (buy[u.filter_size] = buy[u.filter_size] || {n:0, by:[]}, buy[u.filter_size].n += u.filter_qty, buy[u.filter_size].by.push(u.num)); });
  const total = Object.values(buy).reduce((a, b) => a + b.n, 0);
  const groups = {}; us.filter(u => u.next_check).forEach(u => (groups[u.next_check] = groups[u.next_check] || []).push(u));
  const unitList = l => (l.length === 1 ? 'Unit ' : 'Units ') + l.map(u => u.num).join(', ');
  const todo = Object.keys(groups).sort().map(d => { const n = daysTo(d); return '<li><span class="grow">Check filters: ' + unitList(groups[d]) + '<div class="nm ' + (n <= 0 ? 'badtxt' : '') + '">' + (n < 0 ? 'Overdue, was due ' : n === 0 ? 'Due today, ' : '') + day(d) + '</div></span></li>'; }).join('') +
    H.todos.filter(t => !t.done_at).map(t => '<li><label class="hck"><input type="checkbox" data-done="' + t.id + '"><span>' + esc(t.text) + (t.due ? '<div class="nm ' + (daysTo(t.due) <= 0 ? 'badtxt' : '') + '">Due ' + day(t.due) + '</div>' : '') + '</span></label></li>').join('');
  box.innerHTML =
    '<div class="rhead"><div><h2>Rooftop units</h2><p class="hint">Tap a unit for its details.</p></div><div class="inline">' + (hLog() ? '<button class="btn primary" id="hMulti">Log filters</button>' : '') + '</div></div>' +
    '<div class="roof"><div class="rmap" style="--n:' + us.length + '">' + us.map(u => '<button class="ru" data-u="' + u.id + '" style="--c:' + hDue(u).color + '" aria-label="Unit ' + u.num + ', ' + esc(hDue(u).text) + '"><small>Unit</small><b>' + u.num + '</b></button>').join('') + '</div><div class="rdir"><span>← West</span><span>Roof, not to scale</span><span>East →</span></div></div>' +
    '<div class="stat"><span class="good">● On schedule</span><span class="wait">● Due within a week</span><span class="bad">● Due or overdue</span></div>' +
    (hAdmin() ? '<h3>My to-do list</h3><ul class="rrows">' + (todo || '<li>Nothing to do.</li>') + '</ul><form class="addnote" id="hTodo"><input id="hTxt" placeholder="Add something to do" aria-label="New to-do" maxlength="300"><input id="hTDue" type="date" aria-label="Due date" style="max-width:150px"><button class="btn">Add</button></form><p class="hint">Filter checks and anything with a date are sent to your phone when due.</p>' : '') +
    hTixBox() +
    '<h3>All units</h3><div class="hcards">' + us.map(u => { const d = hDue(u), c = H_COIL[u.coil], n = hTickets(u).length; return '<article class="card" data-u="' + u.id + '" style="--pc:' + d.color + '"><div class="bar"></div><div class="body"><div class="row1"><h3>Unit ' + u.num + '</h3>' + (u.serves ? '<span class="meta">' + esc(u.serves) + (u.serves_confirmed ? '' : ' (not confirmed)') + '</span>' : '') + '</div><div class="meta">' + esc([u.model, hFilters(u)].filter(Boolean).join(' · ')) + '</div><div class="stat"><span class="' + d.cls + '">' + d.text + '</span>' + (u.last_changed ? '<span>Changed ' + day(u.last_changed) + '</span>' : '') + '<span style="color:' + c.color + '">Indoor coil: ' + c.label.toLowerCase() + '</span>' + (n ? '<span>' + n + ' open ticket' + (n > 1 ? 's' : '') + '</span>' : '') + '</div></div></article>'; }).join('') + '</div>' +
    '<h3>Filter stock</h3><p class="hint">One full change for every unit takes ' + total + ' filters.</p><ul class="rrows">' + Object.entries(buy).sort((a, b) => b[1].n - a[1].n).map(([size, b]) => {
      const st = H.stock.find(x => x.size === size) || {}, has = st.on_hand != null, low = has && st.on_hand < b.n;
      return '<li><span class="grow"><b>' + esc(size) + '</b><div class="nm">Unit' + (b.by.length > 1 ? 's ' : ' ') + b.by.join(', ') + ' · full change takes ' + b.n + (st.supplier ? ' · from ' + esc(st.supplier) : '') + '</div>' + (st.note ? '<div class="nm">' + esc(st.note) + '</div>' : '') + '</span><span class="amt ' + (low ? 'badtxt' : '') + '">' + (has ? st.on_hand + ' on hand' + (low ? ', order ' + (b.n - st.on_hand) : '') : 'Not counted') + '</span>' + (hAdmin() ? '<button class="btn small" data-stock="' + esc(size) + '">Edit</button>' : '') + '</li>'; }).join('') + '</ul>' +
    (hAdmin() ? '<div class="rfoot"><button class="btn small" id="hAdd">+ Add unit</button></div>' : '');
  box.querySelectorAll('[data-u]').forEach(e => e.onclick = () => hOpen(e.dataset.u));
  hTixWire(box);
  if (hLog()) $('#hMulti').onclick = () => hFilterForm(null);
  if (!hAdmin()) return;
  $('#hAdd').onclick = () => hUnitForm();
  box.querySelectorAll('[data-stock]').forEach(b => b.onclick = () => hStockForm(b.dataset.stock));
  $('#hTodo').onsubmit = rGuard(async e => { e.preventDefault(); const text = $('#hTxt').value.trim(); if (!text) return; ok(await sb.from('hvac_todos').insert({theater_id:cur.id, text, due:$('#hTDue').value || null})); await hRefresh(); });
  box.querySelectorAll('[data-done]').forEach(c => c.onchange = rGuard(async () => { ok(await sb.from('hvac_todos').update({done_at:now()}).eq('id', c.dataset.done)); await hRefresh(); toast('Done'); }));
}

const hDlg = html => { const d = $('#hvacDlg'); d.oninput = null; d.innerHTML = '<div class="dlgform">' + html + '</div>'; d.querySelectorAll('[data-close]').forEach(b => b.onclick = () => d.close()); if (!d.open) d.showModal(); d.scrollTop = 0; return d; };
const hHead = t => '<div class="dhead"><h2>' + t + '</h2><button class="x" data-close aria-label="Close">✕</button></div>';

function hOpen(id){
  const u = H.units.find(x => x.id === id); if (!u) return;
  const d = hDue(u), c = H_COIL[u.coil], tix = hTickets(u), log = H.log.filter(l => l.unit_id === id);
  const row = (k, v) => v ? '<div><dt>' + k + '</dt><dd>' + esc(v) + '</dd></div>' : '';
  const dlg = hDlg(hHead('Unit ' + u.num) +
    '<div class="hdue" style="--c:' + d.color + '"><b>' + d.text + '</b><span>' + (u.last_changed ? 'Filters last changed ' + day(u.last_changed) : 'No filter change recorded') + '</span></div>' +
    (hLog() ? '<div class="inline hbtns"><button class="btn primary" data-log="changed">Changed filters</button><button class="btn" data-log="checked">Checked, still good</button></div>' : '') +
    '<details class="hmore" style="margin-top:10px" open><summary><b>Before you service this unit</b></summary>' + H_TIPS + '</details>' +
    '<dl class="hspec">' + row('Filters', hFilters(u)) + row('Filter in use', u.filter_type) + row('Fitting tip', u.fit_note) + row('Serves', u.serves ? u.serves + (u.serves_confirmed ? '' : ' (not confirmed)') : '') + row('Model', u.model) + row('Serial', u.serial) + row('Size', u.tons) + row('Heat', u.heat) + row('Refrigerant', u.refrigerant) + row('Built', u.built) + row('Air source', u.air_source) +
    '<div><dt>Indoor coil</dt><dd><b style="color:' + c.color + '">' + c.label + '</b>' + (u.coil_note ? '<br>' + esc(u.coil_note) : '') + '</dd></div>' + row('Notes', u.notes) + '</dl>' +
    (tix.length ? '<h3>Open tickets</h3><ul class="rrows">' + tix.map(t => '<li><span class="badge" style="background:' + prio(t.priority).color + '">' + prio(t.priority).label + '</span><a class="ilink grow" data-tix="' + t.id + '">' + esc(t.title) + '</a></li>').join('') + '</ul>' : '') +
    (u.photos.length || hAdmin() ? '<h3>Photos</h3><div class="photos hph">' + u.photos.map((p, i) => '<figure><div class="ph"><img data-i="' + i + '" alt="' + esc(p.caption || 'Photo') + '">' + (hAdmin() ? '<button data-rm="' + i + '" aria-label="Remove photo">✕</button>' : '') + '</div><figcaption>' + esc(p.caption || '') + '</figcaption></figure>').join('') + '</div>' + (hAdmin() ? '<label class="btn small">+ Add photos<input type="file" id="hFiles" accept="image/*" multiple hidden></label>' : '') : '') +
    '<h3>Filter history</h3><ul class="rrows">' + (log.map(l => '<li><span class="grow"><b>' + day(l.done_on) + (l.created_by && new Date(l.created_at).toDateString() === new Date(l.done_on + 'T12:00:00').toDateString() ? ', ' + new Date(l.created_at).toLocaleTimeString([], {hour:'numeric', minute:'2-digit'}) : '') + '</b> · ' + H_KIND[l.kind] + (l.by_name ? ' by ' + esc(l.by_name) : '') + (l.note ? '<div class="nm nt">' + esc(l.note) + '</div>' : '') + '</span>' + (hAdmin() ? '<button class="x" data-dl="' + l.id + '" aria-label="Delete entry">✕</button>' : '') + '</li>').join('') || '<li>Nothing logged yet.</li>') + '</ul>' +
    '<div class="foot">' + (hAdmin() ? '<button class="btn" id="hEdit">Edit unit</button>' : '') + '<span class="grow"></span><button class="btn ghost" data-close>Close</button></div>');
  dlg.querySelectorAll('[data-log]').forEach(b => b.onclick = () => hFilterForm(u, b.dataset.log));
  dlg.querySelectorAll('[data-tix]').forEach(a => a.onclick = () => { dlg.close(); openTicket(a.dataset.tix); });
  dlg.querySelectorAll('img[data-i]').forEach(async im => { try { im.src = await hPic(u.photos[im.dataset.i].path); } catch (e) { im.alt = 'Photo could not be loaded'; } im.onclick = () => { if (im.src){ $('#bigPhoto').src = im.src; $('#photoDlg').showModal(); } }; });
  if (!hAdmin()) return;
  const savePhotos = async list => { changed(await sb.from('hvac_units').update({photos:list}).eq('id', id).select('id')); await hRefresh(); hOpen(id); };
  $('#hEdit', dlg).onclick = () => hUnitForm(u);
  dlg.querySelectorAll('[data-rm]').forEach(b => b.onclick = rGuard(async () => { if (!confirm('Remove this photo?')) return; const p = u.photos[b.dataset.rm]; await savePhotos(u.photos.filter(x => x !== p)); if (!p.path.startsWith('enc:')) await sb.storage.from('photos').remove([p.path]); }));
  dlg.querySelectorAll('[data-dl]').forEach(b => b.onclick = rGuard(async () => { if (!confirm('Delete this history entry? The dates on the unit stay as they are; change those under Edit unit.')) return; ok(await sb.from('hvac_log').delete().eq('id', b.dataset.dl)); await hRefresh(); hOpen(id); }));
  $('#hFiles', dlg).onchange = rGuard(async e => {
    const add = [];
    for (const f of e.target.files){ toast('Uploading…'); const path = cur.id + '/hvac/' + uid() + '.jpg'; ok(await sb.storage.from('photos').upload(path, await photoToBlob(f), {contentType:'image/jpeg'})); add.push({path, caption:day(localDay())}); }
    if (add.length){ await savePhotos(u.photos.concat(add)); toast('Photos added'); }
  });
}

function hFilterForm(u, kind = 'changed'){
  const t = localDay();
  const dlg = hDlg(hHead(u ? 'Unit ' + u.num + ' filters' : 'Log filters') +
    (u ? '' : '<label class="f">Which units?</label><div class="hpick">' + H.units.map(x => '<label><input type="checkbox" value="' + x.id + '" checked> Unit ' + x.num + '</label>').join('') + '</div>') +
    H_TIPS +
    '<label class="f" for="hKind">What did you do?</label><select id="hKind"><option value="changed">Changed filters</option><option value="checked"' + (kind === 'checked' ? ' selected' : '') + '>Checked, still good</option></select>' +
    '<p class="hint" id="hSum"></p><details class="hmore"><summary>Change the date, next check or add a note</summary><label class="f" for="hOn">Date</label><input id="hOn" type="date" max="' + t + '" value="' + t + '">' +
    '<label class="f" for="hNext">Check again on</label><input id="hNext" type="date" value="' + plusMonths(t, 1) + '"><div class="inline hq" style="margin-top:8px">' + [1, 2, 3, 6].map(n => '<button type="button" class="btn small" data-m="' + n + '">' + n + (n > 1 ? ' months' : ' month') + '</button>').join('') + '</div>' +
    '<label class="f" for="hNote">Note (optional)</label><textarea id="hNote" rows="2" placeholder="How they looked, brand used…"></textarea></details><div class="err" id="hErr" role="alert"></div>' +
    '<div class="foot"><span class="grow"></span><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="hSave"></button></div>');
  const upd = () => { const on = $('#hOn', dlg).value, nx = $('#hNext', dlg).value; $('#hSum', dlg).textContent = 'Logs ' + (on === t ? 'today’s date and time' : on ? day(on) : 'the date') + (nx ? '. Next check: ' + day(nx) + '.' : '. No next check set.'); $('#hSave', dlg).textContent = $('#hKind', dlg).value === 'changed' ? 'Log filters changed' : 'Log check'; };
  dlg.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { $('#hNext', dlg).value = plusMonths($('#hOn', dlg).value || t, +b.dataset.m); upd(); });
  dlg.oninput = upd; upd();
  $('#hSave', dlg).onclick = async e => {
    const b = e.currentTarget, ids = u ? [u.id] : [...dlg.querySelectorAll('.hpick input:checked')].map(x => x.value);
    try {
      if (!ids.length) throw new Error('Pick at least one unit');
      if (!$('#hOn', dlg).value) throw new Error('Pick the date');
      b.disabled = true;
      ok(await sb.rpc('log_filters', {p_units:ids, p_kind:$('#hKind', dlg).value, p_on:$('#hOn', dlg).value, p_next:$('#hNext', dlg).value || null, p_note:$('#hNote', dlg).value.trim()}));
      dlg.close(); await hRefresh(); toast('Saved');
    } catch (err) { $('#hErr', dlg).textContent = errMsg(err); b.disabled = false; }
  };
}

function hUnitForm(u){
  const x = u || {num:Math.max(0, ...H.units.map(v => v.num)) + 1, coil:'none', serves_confirmed:false};
  const inp = (k, label, type) => '<div><label class="f" for="u_' + k + '">' + label + '</label><input id="u_' + k + '"' + (type ? ' type="' + type + '"' : '') + ' value="' + esc(x[k]) + '"></div>';
  const area = (k, label) => '<label class="f" for="u_' + k + '">' + label + '</label><textarea id="u_' + k + '" rows="2">' + esc(x[k]) + '</textarea>';
  const text = ['model', 'serial', 'tons', 'heat', 'refrigerant', 'built', 'serves', 'air_source', 'filter_size', 'filter_type', 'fit_note', 'coil_note', 'notes'], nums = ['num', 'filter_qty'], dates = ['last_changed', 'next_check'];
  const dlg = hDlg(hHead(u ? 'Edit Unit ' + u.num : 'Add unit') + '<div class="grid3">' + inp('num', 'Unit number', 'number') + inp('serves', 'Serves') + '</div><label class="hck" style="margin-top:8px"><input type="checkbox" id="u_conf"' + (x.serves_confirmed ? ' checked' : '') + '><span>I’ve confirmed what it serves</span></label>' +
    '<div class="grid3">' + inp('filter_size', 'Filter size') + inp('filter_qty', 'How many', 'number') + inp('filter_type', 'Filter in use') + inp('last_changed', 'Last changed', 'date') + inp('next_check', 'Next check', 'date') + '</div>' + area('fit_note', 'Fitting tip') +
    '<div class="grid3">' + inp('model', 'Model') + inp('serial', 'Serial') + inp('tons', 'Size') + inp('heat', 'Heat') + inp('refrigerant', 'Refrigerant') + inp('built', 'Built') + '</div>' + area('air_source', 'Air source') +
    '<label class="f" for="u_coil">Indoor coil</label><select id="u_coil">' + opts(H_COIL, x.coil) + '</select>' + area('coil_note', 'Coil note') + area('notes', 'Notes') +
    '<div class="err" id="hErr" role="alert"></div><div class="foot"><span class="grow"></span><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="hSave">Save</button></div>');
  $('#hSave', dlg).onclick = async () => {
    try {
      const v = {coil:$('#u_coil', dlg).value, serves_confirmed:$('#u_conf', dlg).checked};
      text.forEach(k => v[k] = $('#u_' + k, dlg).value.trim()); nums.forEach(k => v[k] = $('#u_' + k, dlg).value ? +$('#u_' + k, dlg).value : null); dates.forEach(k => v[k] = $('#u_' + k, dlg).value || null);
      if (!v.num) throw new Error('Give the unit a number');
      if (u && v.next_check !== u.next_check) v.last_notified = null;
      if (u) changed(await sb.from('hvac_units').update(v).eq('id', u.id).select('id')); else ok(await sb.from('hvac_units').insert({...v, theater_id:cur.id}));
      dlg.close(); await hRefresh(); toast('Saved');
    } catch (err) { $('#hErr', dlg).textContent = errMsg(err); }
  };
}

function hStockForm(size){
  const st = H.stock.find(x => x.size === size) || {};
  const dlg = hDlg(hHead(esc(size) + ' filters') + '<label class="f" for="sHand">How many on hand</label><input id="sHand" type="number" min="0" inputmode="numeric" value="' + (st.on_hand == null ? '' : st.on_hand) + '"><p class="hint">Once this is filled in, logging a filter change subtracts what was used.</p>' +
    '<label class="f" for="sSup">Buy from</label><input id="sSup" value="' + esc(st.supplier) + '"><label class="f" for="sNote">Note</label><textarea id="sNote" rows="2">' + esc(st.note) + '</textarea><div class="err" id="hErr" role="alert"></div>' +
    '<div class="foot"><span class="grow"></span><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="hSave">Save</button></div>');
  $('#hSave', dlg).onclick = async () => {
    try {
      const n = $('#sHand', dlg).value;
      if (n !== '' && !/^\d+$/.test(n)) throw new Error('Type a whole number');
      ok(await sb.from('hvac_stock').upsert({theater_id:cur.id, size, on_hand:n === '' ? null : +n, supplier:$('#sSup', dlg).value.trim(), note:$('#sNote', dlg).value.trim()}));
      dlg.close(); await hRefresh(); toast('Saved');
    } catch (err) { $('#hErr', dlg).textContent = errMsg(err); }
  };
}
