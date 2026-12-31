'use strict';
/* Heating & Cooling. Loaded after index.html's main script and uses its helpers ($, esc, sb, me, cur, toast, day, localDay, rGuard…).
   Only logins given the Heating & Cooling tab can read; of those, managers log filter work and admins edit units. The database enforces the same. */
const H = {units:[], log:[], todos:[], stock:[], key:null, tab:'units', pics:new Map()};
const H_COIL = {none:{label:'Not checked', color:'var(--mute)'}, clean:{label:'Clean', color:'#2e7d32'}, low:{label:'Light cleaning', color:'var(--mute)'}, medium:{label:'Needs cleaning', color:'#96400a'}, high:{label:'Clean this one first', color:'#b3261e'}};
const H_KIND = {changed:'Filters changed', checked:'Checked, still good', note:'Note'};
const H_TIPS = '<ul class="htips"><li><b>Label each filter</b> with the date where you can read it from outside the unit with the cover off.</li><li><b>Shut off each unit</b> before you work on it.</li><li><b>Don’t leave</b> until you’ve confirmed every unit is running properly.</li></ul>';
const hAdmin = () => me.role === 'admin';
const hLog = () => canFix();
const plusMonths = (d, n) => { const x = new Date(d + 'T12:00:00'), t = x.getDate(); x.setMonth(x.getMonth() + n); if (x.getDate() !== t) x.setDate(0); return x.toISOString().slice(0, 10); };
const daysTo = d => Math.round((new Date(d + 'T12:00:00') - new Date(localDay() + 'T12:00:00')) / 864e5);
function hDue(u){
  if (!u.next_check) return {cls:'', color:'#7a8b99', text:'No check scheduled'};
  const n = daysTo(u.next_check);
  if (n < 0) return {cls:'bad', color:'#c62828', text:'Filter check is late by ' + -n + (n === -1 ? ' day' : ' days')};
  if (n === 0) return {cls:'bad', color:'#c62828', text:'Check the filters today'};
  return {cls:n <= 7 ? 'wait' : 'good', color:n <= 7 ? '#b45309' : '#2e7d32', text:'Filters good until ' + shortDay(u.next_check)};
}
const shortDay = d => new Date(d + 'T12:00:00').toLocaleDateString([], {month:'short', day:'numeric'});
const longDay = d => new Date(d + 'T12:00:00').toLocaleDateString([], {month:'long', day:'numeric'});
/* The one-sentence answer for the whole roof. */
function hAnswer(){
  const us = H.units.filter(u => u.next_check), due = us.filter(u => daysTo(u.next_check) <= 0), nums = l => (l.length === 1 ? 'Unit ' : 'Units ') + l.map(u => u.num).join(', ').replace(/, (\d+)$/, ' and $1');
  if (due.length) return {big:due.length === H.units.length ? 'Every rooftop unit is due for a filter check.' : nums(due) + (due.length === 1 ? ' is' : ' are') + ' due for a filter check.', small:'', short:plural(due.length, 'filter check') + ' due', ok:false};
  if (!us.length) return {big:'No filter checks are scheduled.', small:'', short:'No checks scheduled', ok:true};
  const next = us.map(u => u.next_check).sort()[0];
  return {big:'Rooftop filters are good until ' + longDay(next) + '.', small:'', short:'Filters good until ' + day(next).replace(/, \d+$/, ''), ok:true};
}
const hFilters = u => u.filter_size ? (u.filter_qty ? u.filter_qty + ' × ' : '') + u.filter_size : 'Size not recorded';

async function hLoad(noTickets){
  const [u, s, t, k, f] = await Promise.all([
    sb.from('hvac_units').select('*').eq('theater_id', cur.id).order('num'),
    hAdmin() ? sb.from('hvac_todos').select('*').eq('theater_id', cur.id).order('created_at') : {data:[]},
    noTickets ? null : api.listTickets(),
    sb.from('hvac_settings').select('*').eq('theater_id', cur.id).maybeSingle(),
    sb.from('hvac_stock').select('*').eq('theater_id', cur.id)]);
  H.units = ok(u); H.todos = ok(s); if (t) tickets = t; H.stock = ok(f); H.key = (ok(k) || {}).photo_key || null;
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
  const raw = new Uint8Array(await (await fetch('../' + path.slice(4))).arrayBuffer());
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(H.key.match(/../g), h => parseInt(h, 16)), 'AES-GCM', false, ['decrypt']);
  const url = URL.createObjectURL(new Blob([await crypto.subtle.decrypt({name:'AES-GCM', iv:raw.slice(0, 12)}, key, raw.slice(12))], {type:'image/jpeg'}));
  H.pics.set(path, url); return url;
}
const hTickets = u => tickets.filter(t => t.category === 'hvac' && t.status === 'open' && new RegExp('\\bUnit ' + u.num + '\\b', 'i').test(t.title));

const hTixList = () => tickets.filter(t => t.category === 'hvac' && t.status === view).sort((a, b) => view === 'fixed' ? new Date(b.fixedAt) - new Date(a.fixedAt) : prio(a.priority).rank - prio(b.priority).rank || a.title.localeCompare(b.title));
const hJobs = () => (me.role === 'owner' ? '' : '<button class="btn wide" id="hNewJob">' + ic('plus-circle') + 'Add a job</button>') +
  '<div class="seg" role="group">' + ['open', 'fixed'].map(v => '<button data-hv="' + v + '" aria-pressed="' + (view === v) + '"' + (view === v ? ' class="on"' : '') + '>' + (v === 'open' ? 'Waiting ' : 'Done ') + tickets.filter(t => t.category === 'hvac' && t.status === v).length + '</button>').join('') + '</div>' +
  '<div class="hcards" id="hTix">' + (hTixList().map(card).join('') || '<div class="empty">' + (view === 'open' ? 'No jobs waiting.' : 'Nothing done yet.') + '</div>') + '</div>';
const hUnits = us => '<div class="roof"><div class="rmap" style="--n:' + us.length + '">' + us.map(u => '<button class="ru" data-u="' + u.id + '" style="--c:' + hDue(u).color + '" aria-label="Unit ' + u.num + '. ' + esc(hDue(u).text) + '"><small>Unit</small><b>' + u.num + '</b></button>').join('') + '</div><div class="rdir"><span>← West</span><span>The roof</span><span>East →</span></div></div>' +
  '<p class="hint">Tap a unit to see it or log work on it.</p><div class="hcards">' + us.map(u => { const d = hDue(u), c = H_COIL[u.coil], n = hTickets(u).length; return '<button class="tile row" data-u="' + u.id + '"><span class="num" style="--c:' + d.color + '">' + u.num + '</span><span class="tt"><b>' + esc(u.serves || 'Unit ' + u.num) + '</b><span class="' + (d.cls === 'bad' ? 'badtxt' : '') + '">' + d.text + '</span>' + (u.coil === 'high' || u.coil === 'medium' ? '<span>Coil: ' + c.label.toLowerCase() + '</span>' : '') + (n ? '<span>' + plural(n, 'job') + ' waiting</span>' : '') + '</span>' + ic('caret-right') + '</button>'; }).join('') + '</div>' +
  (hAdmin() ? '<button class="btn wide" id="hAdd">' + ic('plus-circle') + 'Add a unit</button>' : '');
function hTodoList(us){
  const groups = {}; us.filter(u => u.next_check).forEach(u => (groups[u.next_check] = groups[u.next_check] || []).push(u.num));
  return '<ul class="rrows">' + (Object.keys(groups).sort().map(d => { const n = daysTo(d); return '<li>' + ic('calendar-check') + '<span class="grow"><b>Check filters: ' + (groups[d].length === us.length ? 'every unit' : 'Unit ' + groups[d].join(', ')) + '</b><div class="nm' + (n <= 0 ? ' badtxt' : '') + '">' + (n < 0 ? 'Was due ' : n === 0 ? 'Today, ' : '') + day(d) + '</div></span></li>'; }).join('') +
    H.todos.filter(t => !t.done_at).map(t => '<li><label class="hck"><input type="checkbox" data-done="' + t.id + '"><span><b>' + esc(t.text) + '</b>' + (t.due ? '<div class="nm' + (daysTo(t.due) <= 0 ? ' badtxt' : '') + '">' + day(t.due) + '</div>' : '') + '</span></label></li>').join('') || '<li>Nothing to do.</li>') + '</ul>' +
    '<form id="hTodo"><label class="f" for="hTxt">Add something to do</label><input id="hTxt" maxlength="300"><label class="f" for="hTDue">Remind me on (optional)</label><input id="hTDue" type="date"><button class="btn wide">' + ic('plus-circle') + 'Add it</button></form><p class="hint">Only you see this list. Anything with a date comes to your phone that morning.</p>';
}
function hSupplies(us){
  const buy = {}; us.forEach(u => { if (u.filter_size && u.filter_qty){ const b = buy[u.filter_size] = buy[u.filter_size] || {n:0, by:[]}; b.n += u.filter_qty; b.by.push(u.num); } });
  return '<p class="hint">What one full change of every unit takes, and what you have.</p><ul class="rrows">' + Object.entries(buy).sort((a, b) => b[1].n - a[1].n).map(([size, b]) => {
    const st = H.stock.find(x => x.size === size) || {}, has = st.on_hand != null, low = has && st.on_hand < b.n;
    return '<li><span class="grow"><b>' + esc(size) + '</b><div class="nm' + (low ? ' badtxt' : '') + '">' + (has ? 'You have ' + st.on_hand + '. ' + (low ? 'Order ' + (b.n - st.on_hand) + ' more' : 'Enough') + ' for a full change of ' + b.n + '.' : 'Not counted yet. A full change takes ' + b.n + '.') + '</div><div class="nm">Unit ' + b.by.join(', ') + (st.supplier ? '. From ' + esc(st.supplier) : '') + '</div>' + (st.note ? '<div class="nm">' + esc(st.note) + '</div>' : '') + '</span>' + (hAdmin() ? '<button class="btn" data-stock="' + esc(size) + '">' + (has ? 'Update' : 'Count') + '</button>' : '') + '</li>'; }).join('') + '</ul>';
}
function hRender(){
  const box = $('#hvacSec'), us = H.units, jobs = tickets.filter(t => t.category === 'hvac' && t.status === 'open').length;
  const tabs = [['units', 'Units'], ['jobs', 'Jobs' + (jobs ? ' <b>' + jobs + '</b>' : '')], hAdmin() && ['todo', 'To do'], ['stock', 'Filters']].filter(Boolean);
  if (!tabs.some(t => t[0] === H.tab)) H.tab = 'units';
  box.innerHTML = (us.length ? '<div class="answer">' + answerBox(hAnswer()) + '</div>' : '') +
    (hLog() && us.length ? '<button class="btn primary go" id="hMulti">' + ic('check-circle') + 'Log filter work</button>' : '') +
    '<nav class="tabs">' + tabs.map(t => '<button data-ht="' + t[0] + '"' + (H.tab === t[0] ? ' class="on"' : '') + '>' + t[1] + '</button>').join('') + '</nav>' +
    (H.tab === 'jobs' ? hJobs() : H.tab === 'todo' ? hTodoList(us) : H.tab === 'stock' ? hSupplies(us) : us.length ? hUnits(us) : '<div class="empty">No units yet.</div>' + (hAdmin() ? '<button class="btn wide" id="hAdd">' + ic('plus-circle') + 'Add a unit</button>' : ''));
  const on = (s, fn) => { const e = $(s, box); if (e) e.onclick = fn; };
  box.querySelectorAll('[data-ht]').forEach(b => b.onclick = () => { H.tab = b.dataset.ht; view = 'open'; hRender(); });
  box.querySelectorAll('[data-hv]').forEach(b => b.onclick = () => { view = b.dataset.hv; hRender(); });
  box.querySelectorAll('[data-u]').forEach(b => b.onclick = () => hOpen(b.dataset.u));
  box.querySelectorAll('[data-stock]').forEach(b => b.onclick = () => hStockForm(b.dataset.stock));
  on('#hTix', onTicketClick); on('#hNewJob', () => openTicket(null)); on('#hMulti', () => hFilterForm(null)); on('#hAdd', () => hUnitForm());
  const f = $('#hTodo', box); if (f) f.onsubmit = rGuard(async e => { e.preventDefault(); const text = $('#hTxt').value.trim(); if (!text) return; ok(await sb.from('hvac_todos').insert({theater_id:cur.id, text, due:$('#hTDue').value || null})); await hRefresh(); toast('Added'); });
  box.querySelectorAll('[data-done]').forEach(c => c.onchange = rGuard(async () => {
    const id = c.dataset.done; ok(await sb.from('hvac_todos').update({done_at:now()}).eq('id', id)); await hRefresh();
    toast('Done.', async () => { ok(await sb.from('hvac_todos').update({done_at:null}).eq('id', id)); await hRefresh(); });
  }));
}

const hDlg = html => { const d = $('#hvacDlg'); d.oninput = null; d.innerHTML = '<div class="dlgform">' + html + '</div>'; d.querySelectorAll('[data-close]').forEach(b => b.onclick = () => d.close()); if (!d.open) d.showModal(); d.scrollTop = 0; return d; };
const hHead = t => '<div class="dhead"><h2>' + t + '</h2><button class="x" data-close aria-label="Close">✕</button></div>';

function hOpen(id){
  const u = H.units.find(x => x.id === id); if (!u) return;
  const d = hDue(u), c = H_COIL[u.coil], tix = hTickets(u), log = H.log.filter(l => l.unit_id === id);
  const row = (k, v) => v ? '<div><dt>' + k + '</dt><dd>' + esc(v) + '</dd></div>' : '', fold = (t, b) => '<details class="more"><summary>' + ic('caret-right') + t + '</summary>' + b + '</details>';
  const facts = row('Model', u.model) + row('Serial', u.serial) + row('Size', u.tons) + row('Heat', u.heat) + row('Refrigerant', u.refrigerant) + row('Built', u.built) + row('Air source', u.air_source);
  const dlg = hDlg(hHead('Unit ' + u.num + (u.serves ? '<small>' + esc(u.serves) + (u.serves_confirmed ? '' : ' (not confirmed)') + '</small>' : '')) +
    answerBox({big:d.text, small:u.last_changed ? 'Last changed ' + day(u.last_changed) + '.' : 'No filter change recorded.', ok:d.cls !== 'bad'}) +
    (hLog() ? '<div class="acts"><button class="btn primary go" data-log="changed">' + ic('check-circle') + 'I changed the filters</button><button class="btn wide" data-log="checked">' + ic('eye') + 'I checked them, still good</button></div>' : '') +
    '<dl class="hspec">' + row('Filters', hFilters(u)) + row('Filter in use', u.filter_type) + row('Fitting tip', u.fit_note) + '<div><dt>Indoor coil</dt><dd><b style="color:' + c.color + '">' + c.label + '</b>' + (u.coil_note ? '<br>' + esc(u.coil_note) : '') + '</dd></div>' + row('Notes', u.notes) + '</dl>' +
    '<h3>Before you service it</h3>' + H_TIPS +
    (tix.length ? '<h3>Jobs waiting</h3><div class="hcards">' + tix.map(t => '<button class="tile row" data-tix="' + t.id + '"><span class="tt"><b>' + esc(t.title.replace(/^Rooftop Unit \d+( \([^)]*\))?: /, '').replace(/^./, x => x.toUpperCase())) + '</b></span>' + badge(t) + ic('caret-right') + '</button>').join('') + '</div>' : '') +
    '<h3>Filter history</h3><ul class="rrows">' + (log.map(l => '<li><span class="grow"><b>' + H_KIND[l.kind] + '</b><div class="nm">' + day(l.done_on) + (l.created_by && new Date(l.created_at).toDateString() === new Date(l.done_on + 'T12:00:00').toDateString() ? ', ' + new Date(l.created_at).toLocaleTimeString([], {hour:'numeric', minute:'2-digit'}) : '') + (l.by_name ? ', by ' + esc(l.by_name) : '') + '</div>' + (l.note ? '<div class="nm nt">' + esc(l.note) + '</div>' : '') + '</span>' + (hAdmin() ? '<button class="x" data-dl="' + l.id + '" aria-label="Delete entry">✕</button>' : '') + '</li>').join('') || '<li>Nothing logged yet.</li>') + '</ul>' +
    (u.photos.length || hAdmin() ? '<h3>Photos</h3><div class="photos hph">' + u.photos.map((p, i) => '<figure><div class="ph"><img data-i="' + i + '" alt="' + esc(p.caption || 'Photo') + '">' + (hAdmin() ? '<button data-rm="' + i + '" aria-label="Remove photo">✕</button>' : '') + '</div><figcaption>' + esc(p.caption || '') + '</figcaption></figure>').join('') + '</div>' + (hAdmin() ? '<label class="btn wide">' + ic('camera') + 'Add a photo<input type="file" id="hFiles" accept="image/*" multiple hidden></label>' : '') : '') +
    (facts ? fold('Model, serial and details', '<dl class="hspec">' + facts + '</dl>') : '') +
    (hAdmin() ? '<div class="foot"><button class="btn" id="hEdit">' + ic('pencil-simple') + 'Change unit details</button></div>' : ''));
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
  const dlg = hDlg(hHead(u ? 'Unit ' + u.num + ' filters' : 'Log filter work') +
    (u ? '' : '<label class="f">Which units?</label><div class="hpick">' + H.units.map(x => '<label><input type="checkbox" value="' + x.id + '" checked> Unit ' + x.num + '</label>').join('') + '</div>') +
    H_TIPS +
    '<label class="f" for="hKind">What did you do?</label><select id="hKind"><option value="changed">Changed filters</option><option value="checked"' + (kind === 'checked' ? ' selected' : '') + '>Checked, still good</option></select>' +
    '<p class="hint" id="hSum"></p><details class="more"><summary>' + ic('caret-right') + 'Change the date, next check or add a note</summary><label class="f" for="hOn">Date</label><input id="hOn" type="date" max="' + t + '" value="' + t + '">' +
    '<label class="f" for="hNext">Check again on</label><input id="hNext" type="date" value="' + plusMonths(t, 1) + '"><div class="inline hq" style="margin-top:8px">' + [1, 2, 3, 6].map(n => '<button type="button" class="btn small" data-m="' + n + '">' + n + (n > 1 ? ' months' : ' month') + '</button>').join('') + '</div>' +
    '<label class="f" for="hNote">Note (optional)</label><textarea id="hNote" rows="2" placeholder="How they looked, brand used…"></textarea></details><div class="err" id="hErr" role="alert"></div>' +
    '<button class="btn primary go" id="hSave"></button>');
  const upd = () => { const on = $('#hOn', dlg).value, nx = $('#hNext', dlg).value; $('#hSum', dlg).textContent = 'Logs ' + (on === t ? 'today’s date and time' : on ? day(on) : 'the date') + (nx ? '. Next check: ' + day(nx) + '.' : '. No next check set.'); $('#hSave', dlg).textContent = $('#hKind', dlg).value === 'changed' ? 'Save: filters changed' : 'Save: checked, still good'; };
  dlg.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { $('#hNext', dlg).value = plusMonths($('#hOn', dlg).value || t, +b.dataset.m); upd(); });
  dlg.oninput = upd; upd();
  $('#hSave', dlg).onclick = async e => {
    const b = e.currentTarget, ids = u ? [u.id] : [...dlg.querySelectorAll('.hpick input:checked')].map(x => x.value);
    try {
      if (!ids.length) throw new Error('Pick at least one unit');
      if (!$('#hOn', dlg).value) throw new Error('Pick the date');
      b.disabled = true;
      ok(await sb.rpc('log_filters', {p_units:ids, p_kind:$('#hKind', dlg).value, p_on:$('#hOn', dlg).value, p_next:$('#hNext', dlg).value || null, p_note:$('#hNote', dlg).value.trim()}));
      dlg.close(); await hRefresh(); const nx = $('#hNext', dlg).value; toast('Saved.' + (nx ? ' Next check is ' + longDay(nx) + '.' : ''));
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
