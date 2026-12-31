'use strict';
/* Renovation tracker. Loaded after index.html's main script and uses its helpers ($, esc, sb, me, cur, toast…).
   Only admins and the theater's owner can read this data; only admins can change it. The database enforces both. */
const R = {projects:[], id:null, items:[], log:[], costs:[], docs:[], mats:[], matOpen:new Set(), tab:'items'};
const R_STATUS = {
  not_started:{label:'Not started', color:'#5b6873'}, in_progress:{label:'In progress', color:'#1558a0'},
  on_hold:{label:'On hold', color:'#96400a'}, done:{label:'Done', color:'#2e7d32'}
};
const R_COST = {labor:'Labor', materials:'Materials', outside:'Outside contractor', other:'Other'};
const R_DOC = {estimate:'Estimate', invoice:'Invoice or receipt', drawing:'Drawing', permit:'Permit', other:'Other'};
const R_KIND = {note:'Note', issue:'Issue', comment:'Comment', system:'Update'};
const rAdmin = () => me.role === 'admin';
const rProject = () => R.projects.find(p => p.id === R.id);
const money = n => n == null ? 'Not priced' : (n < 0 ? '−' : '') + '$' + Math.abs(+n).toLocaleString('en-US', {minimumFractionDigits: +n % 1 ? 2 : 0, maximumFractionDigits:2});
const sum = (list, f) => list.reduce((a, x) => a + (+f(x) || 0), 0);
const day = d => new Date(d + 'T12:00:00').toLocaleDateString([], {month:'short', day:'numeric', year:'numeric'});
const opts = (map, sel) => Object.entries(map).map(([v, n]) => '<option value="' + v + '"' + (v === sel ? ' selected' : '') + '>' + esc(n.label || n) + '</option>').join('');
const localDay = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const ok = r => { if (r.error) throw r.error; return r.data; };
const changed = r => { const d = ok(r); if (!d || !d.length) throw new Error('Nothing was changed. Your login may not have permission.'); return d; };
const rGuard = fn => async e => { try { await fn(e); } catch (err) { toast('That didn’t work. ' + errMsg(err)); } };
function parseMoney(v, blankOk){
  const s = String(v).replace(/[$,\s]/g, '');
  if (!s && blankOk) return null;
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error('Type the amount as a number, like 1250 or 1250.50');
  return +s;
}

/* ---------- data ---------- */
async function rLoad(){
  R.projects = ok(await sb.from('projects').select('*').eq('theater_id', cur.id).order('created_at'));
  if (!rProject()) R.id = (R.projects.find(p => !p.archived_at) || R.projects[0] || {}).id || null;
  if (!R.id){ R.items = R.log = R.costs = R.docs = R.mats = []; return; }
  const get = (t, col, asc) => sb.from(t).select('*').eq('project_id', R.id).order(col, {ascending:asc});
  const [i, l, c, d, m] = await Promise.all([get('project_items', 'sort', true), get('project_log', 'created_at', false), get('project_costs', 'spent_on', false), get('project_docs', 'created_at', false), get('project_materials', 'sort', true)]);
  R.items = ok(i); R.log = ok(l); R.costs = ok(c); R.docs = ok(d); R.mats = ok(m);
}
async function rRefresh(){
  const box = $('#renoSec');
  try { await rLoad(); await rRender(); }
  catch (e){ box.innerHTML = '<div class="empty">Could not load the renovation: ' + esc(errMsg(e)) + '</div>'; }
}
async function rUpload(file, blob){
  const ext = blob ? 'jpg' : ((file.name.match(/\.([A-Za-z0-9]{1,8})$/) || [])[1] || 'bin').toLowerCase();
  const path = R.id + '/' + uid() + '.' + ext;
  ok(await sb.storage.from('project-files').upload(path, blob || file, {contentType: blob ? 'image/jpeg' : (file.type || 'application/octet-stream')}));
  return path;
}
const rItem = id => R.items.find(i => i.id === id);
const rItemName = id => { const i = rItem(id); return i ? i.area + ': ' + i.title : ''; };
const openIssues = id => R.log.filter(l => l.kind === 'issue' && !l.resolved_at && (!id || l.item_id === id));

/* ---------- pieces ---------- */
const bar = (pct, color) => '<div class="rbar" role="img" aria-label="' + pct + ' percent complete"><i style="width:' + pct + '%;background:' + (color || 'var(--accent)') + '"></i></div>';
const statusBadge = s => '<span class="badge" style="background:' + R_STATUS[s].color + '">' + R_STATUS[s].label + '</span>';
async function logList(list, showItem){
  if (!list.length) return '<p class="hint">Nothing logged yet.</p>';
  const rows = await Promise.all(list.map(async l => {
    const urls = await Promise.all((l.photos || []).map(p => signed('project-files', p)));
    const isIssue = l.kind === 'issue';
    return '<li class="' + (l.kind === 'system' ? 'sys' : '') + (isIssue && !l.resolved_at ? ' iss' : '') + '">' +
      '<div class="nt">' + (l.kind === 'system' ? '' : '<b>' + (isIssue ? (l.resolved_at ? 'Resolved issue' : 'Open issue') : R_KIND[l.kind]) + '</b> ') + esc(l.body) + '</div>' +
      (urls.length ? '<div class="photos">' + urls.map((u, i) => '<div class="ph"><img data-big src="' + esc(u) + '" alt="Progress photo ' + (i + 1) + '"></div>').join('') + '</div>' : '') +
      '<div class="nm">' + (showItem && l.item_id ? '<a class="ilink" data-open="' + l.item_id + '">' + esc(rItemName(l.item_id)) + '</a> · ' : '') + (l.author_name ? esc(l.author_name) + ' · ' : '') + fmt(l.created_at) +
      (l.resolved_at ? ' · resolved ' + fmt(l.resolved_at) + (l.resolved_by_name ? ' by ' + esc(l.resolved_by_name) : '') : '') +
      (rAdmin() && isIssue ? ' · <a class="ilink" data-resolve="' + l.id + '">' + (l.resolved_at ? 'Reopen' : 'Mark resolved') + '</a>' : '') +
      (rAdmin() && l.kind !== 'system' ? ' · <a class="ilink" data-dellog="' + l.id + '">Delete</a>' : '') + '</div></li>';
  }));
  return '<ul class="notes">' + rows.join('') + '</ul>';
}
function costTable(list, showItem){
  if (!list.length) return '<p class="hint">No costs logged yet.</p>';
  return '<ul class="rrows">' + list.map(c => '<li><div class="grow"><b>' + esc(c.description || R_COST[c.kind]) + '</b><div class="nm">' + R_COST[c.kind] + ' · ' + day(c.spent_on) +
    (showItem && c.item_id ? ' · ' + esc(rItemName(c.item_id)) : '') + '</div></div><span class="amt">' + money(c.amount) + '</span>' +
    (rAdmin() ? '<button class="x" data-delcost="' + c.id + '" aria-label="Delete this cost">✕</button>' : '') + '</li>').join('') + '</ul>';
}
async function docList(list, showItem){
  if (!list.length) return '<p class="hint">No documents yet.</p>';
  const urls = await Promise.all(list.map(d => signed('project-files', d.path)));   // signed first, so taps open right away on phones
  return '<ul class="rrows">' + list.map((d, i) => '<li><div class="grow"><a class="ilink" target="_blank" rel="noopener" href="' + esc(urls[i]) + '">' + esc(d.title) + '</a><div class="nm">' + R_DOC[d.kind] + ' · ' + fmt(d.created_at) +
    (showItem && d.item_id ? ' · ' + esc(rItemName(d.item_id)) : '') + '</div></div>' +
    (rAdmin() ? '<button class="btn small ghost" data-archdoc="' + d.id + '">' + (d.archived_at ? 'Restore' : 'Archive') + '</button>' + (d.archived_at ? '<button class="btn small danger" data-deldoc="' + d.id + '">Delete forever</button>' : '') : '') + '</li>').join('') + '</ul>';
}
/* ---------- materials ---------- */
const cents = n => Math.round(n * 100) / 100;
const matAmt = m => cents((+m.unit_price || 0) * m.qty);
const matTotals = (list, taxPct) => { const sub = cents(sum(list, matAmt)), tax = cents(sub * taxPct / 100); return {sub, tax, total:cents(sub + tax)}; };
function matRows(list){
  return '<ul class="rrows">' + list.map(m => '<li><div class="grow"><b>' + esc(m.name) + '</b><div class="nm">' + (+m.qty).toLocaleString('en-US') + ' × ' + money(m.unit_price) + (m.unit ? ' per ' + esc(m.unit) : '') + (m.source ? ' · ' + esc(m.source) : '') + '</div>' +
    (m.detail ? '<div class="nm">' + esc(m.detail) + '</div>' : '') + '</div><span class="amt">' + (m.unit_price == null ? 'Not priced' : money(matAmt(m))) + '</span>' +
    (rAdmin() ? '<button class="btn small ghost" data-editmat="' + m.id + '" aria-label="Edit ' + esc(m.name) + '">Edit</button>' : '') + '</li>').join('') + '</ul>';
}
function matGroups(list){
  return [...new Set(list.map(m => m.grp))].map(g => {
    const x = list.filter(m => m.grp === g);
    return '<details class="mgrp" data-grp="' + esc(g) + '"' + (R.matOpen.has(g) ? ' open' : '') + '><summary><span class="grow"><b>' + esc(g) + '</b><small>' + x.length + (x.length === 1 ? ' item' : ' items') + '</small></span><span class="amt">' + money(cents(sum(x, matAmt))) + '</span></summary>' + matRows(x) + '</details>';
  }).join('');
}
function matPage(p, labor){
  const main = R.mats.filter(m => !m.optional), opt = R.mats.filter(m => m.optional), t = matTotals(main, p.materials_tax), o = matTotals(opt, p.materials_tax);
  const bought = sum(R.costs.filter(c => c.kind === 'materials'), c => c.amount), un = main.filter(m => m.unit_price == null).length;
  return '<p class="hint">Estimated cost of materials. Tap a group to see what’s in it. Prices may change depending on when we order.' + (main.length ? ' <a class="ilink" data-act="estimate" role="button" tabindex="0">Print or save this estimate</a>' : '') + '</p>' +
    (main.length ? matGroups(main) + '<dl class="mtot"><div><dt>Materials</dt><dd>' + money(t.sub) + '</dd></div><div><dt>Sales tax (' + +p.materials_tax + '%)</dt><dd>' + money(t.tax) + '</dd></div>' +
      '<div class="big"><dt>Materials total' + (un ? ' (' + un + ' not priced yet)' : '') + '</dt><dd>' + money(t.total) + '</dd></div><div><dt>Labor quoted</dt><dd>' + money(labor) + '</dd></div><div class="big"><dt>Labor and materials</dt><dd>' + money(cents(labor + t.total)) + '</dd></div>' +
      (bought ? '<div><dt>Spent on materials so far</dt><dd>' + money(bought) + '</dd></div>' : '') + '</dl>' : '<div class="empty">No materials listed yet.</div>') +
    (opt.length ? '<h3>Optional, not in the total</h3>' + matGroups(opt) + '<p class="hint">Adding ' + (opt.length === 1 ? 'this' : 'these') + ' would add ' + money(o.total) + ' with tax.</p>' : '') +
    (rAdmin() ? '<p><button class="btn primary" data-act="newMat">+ Add material</button></p>' : '');
}
/* A work item's share of its materials group, with tax. Always worked out from the Materials list, so prices live in one place. */
function itemMat(i){
  const list = i.mat_grp ? R.mats.filter(m => m.grp === i.mat_grp) : [];
  if (!list.length || list.every(m => m.unit_price == null)) return null;
  const main = list.filter(m => !m.optional), use = main.length ? main : list;
  return {amt:cents(sum(use, matAmt) * i.mat_share / 100 * (1 + rProject().materials_tax / 100)), optional:!main.length};
}
/* Estimates as documents: read, print or save as PDF. Both are made from the live lists. */
function rDocument(title, ref, body){
  const p = rProject(), dlg = $('#estDlg');
  dlg.innerHTML = '<div class="dlgform est"><div class="dhead noprint"><button class="btn primary small" id="estPrint">Print or save as PDF</button><button class="x" data-close aria-label="Close">✕</button></div>' +
    '<h2>' + title + '</h2><p><b>' + esc(cur.name) + '</b><br>' + esc(p.name) + (ref ? '<br>' + esc(ref) : '') + '</p>' + body + '</div>';
  $('[data-close]', dlg).onclick = () => dlg.close();
  $('#estPrint', dlg).onclick = () => window.print();
  dlg.showModal(); dlg.scrollTop = 0;
}
function rLaborEstimate(){
  const p = rProject(), live = R.items.filter(i => !i.archived_at), base = live.filter(i => !i.optional), opt = live.filter(i => i.optional);
  const table = list => '<table class="lab"><thead><tr><th>Work</th><th class="n">Price</th></tr></thead>' + [...new Set(list.map(i => i.area))].sort((a, b) => a.localeCompare(b, undefined, {numeric:true})).map(a => { const x = list.filter(i => i.area === a);
    return '<tbody><tr class="eg"><th>' + esc(a) + '</th><th class="n">' + money(sum(x, i => i.quoted)) + '</th></tr>' + x.map(i => '<tr><td>' + esc(i.title) + (i.is_added && !i.optional ? ' <small class="u">(added after the original quote)</small>' : '') + (i.scope ? '<small>' + esc(i.scope) + '</small>' : '') + '</td><td class="n">' + money(i.quoted) + '</td></tr>').join('') + '</tbody>'; }).join('') +
    '<tbody class="tot"><tr class="et"><td>' + (list === opt ? 'Optional total' : 'Labor total') + '</td><td class="n">' + money(sum(list, i => i.quoted)) + '</td></tr></tbody></table>';
  rDocument('Labor estimate', p.labor_ref, table(base) + (opt.length ? '<h3>Optional, not in the total</h3>' + table(opt) : '') + '<p class="hint">' + (R.mats.length ? 'This estimate is for labor only; materials are in a separate estimate. ' : '') + esc(p.cost_note) + '</p>');
}
function rEstimate(){
  const p = rProject(), main = R.mats.filter(m => !m.optional), opt = R.mats.filter(m => m.optional), t = matTotals(main, p.materials_tax), o = matTotals(opt, p.materials_tax);
  const table = list => [...new Set(list.map(m => m.grp))].map(g => { const x = list.filter(m => m.grp === g);
    return '<tbody><tr class="eg"><th colspan="3">' + esc(g) + '</th><th class="n">' + money(cents(sum(x, matAmt))) + '</th></tr>' + x.map(m => '<tr class="ir"><td>' + esc(m.name) + (m.detail || m.source ? '<small>' + esc([m.detail, m.source].filter(Boolean).join(' · ')) + '</small>' : '') + '</td><td>' + (+m.qty).toLocaleString('en-US') + ' <small class="u">' + esc(m.unit) + '</small></td><td class="n">' + money(m.unit_price) + '</td><td class="n">' + (m.unit_price == null ? '' : money(matAmt(m))) + '</td></tr>').join('') + '</tbody>'; }).join('');
  const head = '<thead><tr><th>Item</th><th>Quantity</th><th class="n">Unit price</th><th class="n">Amount</th></tr></thead>';
  rDocument('Materials estimate', p.materials_ref, '<table>' + head + table(main) + '<tbody class="tot"><tr><td colspan="3">Materials</td><td class="n">' + money(t.sub) + '</td></tr><tr><td colspan="3">Sales tax (' + +p.materials_tax + '%)</td><td class="n">' + money(t.tax) + '</td></tr><tr class="et"><td colspan="3">Total</td><td class="n">' + money(t.total) + '</td></tr></tbody></table>' +
    (opt.length ? '<h3>Optional, not in the total</h3><table>' + head + table(opt) + '<tbody class="tot"><tr><td colspan="3">With tax, this would add</td><td class="n">' + money(o.total) + '</td></tr></tbody></table>' : '') +
    '<p class="hint">This estimate is for materials only; labor is quoted separately. Prices may change depending on when we order.</p>');
}
function rMatForm(m){
  const x = m || {grp:'', name:'', detail:'', qty:1, unit:'each', unit_price:null, source:'', optional:false};
  const dlg = rFormDlg(m ? 'Edit material' : 'Add a material', '<label class="f" for="mName">Material</label><input id="mName" maxlength="140" value="' + esc(x.name) + '" placeholder="e.g. Drywall, 1/2 in">' +
    '<div class="inline"><div><label class="f" for="mQty">Quantity</label><input id="mQty" inputmode="decimal" value="' + +x.qty + '"></div><div><label class="f" for="mUnit">Unit</label><input id="mUnit" value="' + esc(x.unit) + '" placeholder="sheet, box, tube"></div>' +
    '<div><label class="f" for="mPrice">Price per unit, before tax</label><input id="mPrice" inputmode="decimal" value="' + (x.unit_price == null ? '' : x.unit_price) + '" placeholder="Blank if not priced yet"></div></div>' +
    '<div class="inline"><div><label class="f" for="mGrp">Group</label><input id="mGrp" list="mGrps" value="' + esc(x.grp) + '" placeholder="What it’s for"><datalist id="mGrps">' + [...new Set(R.mats.map(y => y.grp))].map(g => '<option value="' + esc(g) + '">').join('') + '</datalist></div>' +
    '<div><label class="f" for="mSrc">Store or source</label><input id="mSrc" value="' + esc(x.source) + '"></div><div><label class="f" for="mOpt">Counts toward the total?</label><select id="mOpt"><option value="">Yes</option><option value="1"' + (x.optional ? ' selected' : '') + '>No, optional</option></select></div></div>' +
    '<label class="f" for="mDet">Details (optional)</label><input id="mDet" value="' + esc(x.detail) + '">', m ? 'Save' : 'Add material', async d => {
    const v = {name:$('#mName', d).value.trim(), qty:parseMoney($('#mQty', d).value), unit:$('#mUnit', d).value.trim(), unit_price:parseMoney($('#mPrice', d).value, true), grp:$('#mGrp', d).value.trim() || 'General', source:$('#mSrc', d).value.trim(), optional:!!$('#mOpt', d).value, detail:$('#mDet', d).value.trim()};
    if (!v.name) throw new Error('Give the material a name');
    if (v.qty < 0 || v.unit_price < 0) throw new Error('Quantity and price can’t be negative');
    if (m) changed(await sb.from('project_materials').update(v).eq('id', m.id).select('id'));
    else ok(await sb.from('project_materials').insert({...v, project_id:R.id, sort:Math.max(0, ...R.mats.map(y => y.sort)) + 10}));
    R.matOpen.add(v.grp);
  }, m ? '<button class="btn danger" id="mDel">Delete</button>' : '');
  if (m) $('#mDel', dlg).onclick = rGuard(async () => {
    if (!confirm('Delete “' + m.name + '” from the materials list? This cannot be undone.')) return;
    changed(await sb.from('project_materials').delete().eq('id', m.id).select('id')); dlg.close(); await rRefresh(); toast('Deleted');
  });
}
const costForm = () => !rAdmin() ? '' : '<div class="box rform"><div class="inline"><div><label class="f" for="cDesc">What was it for?</label><input id="cDesc" data-keep placeholder="e.g. Drywall, 40 sheets"></div>' +
  '<div><label class="f" for="cKind">Type</label><select id="cKind" data-keep>' + opts(R_COST, 'materials') + '</select></div><div><label class="f" for="cAmt">Amount</label><input id="cAmt" data-keep inputmode="decimal" placeholder="$"></div>' +
  '<div><label class="f" for="cDay">Date</label><input id="cDay" data-keep type="date" value="' + localDay() + '"></div><button class="btn" data-act="addCost">Add cost</button></div></div>';
const docForm = () => !rAdmin() ? '' : '<div class="box rform"><div class="inline"><div><label class="f" for="dKind">Type</label><select id="dKind" data-keep>' + opts(R_DOC, 'estimate') + '</select></div>' +
  '<div><label class="f" for="dTitle">Name (optional)</label><input id="dTitle" data-keep placeholder="Uses the file name if blank"></div>' +
  '<label class="btn">Upload document<input type="file" data-docfile hidden></label></div><p class="hint">PDF, photo, Word or Excel, up to 25 MB.</p></div>';
const entryForm = () => rAdmin()
  ? '<div class="box rform"><div class="inline"><div style="flex:0 1 130px"><label class="f" for="eKind">Type</label><select id="eKind" data-keep><option value="note">Note</option><option value="issue">Issue</option></select></div>' +
    '<div style="flex:3 1 220px"><label class="f" for="eText">What happened?</label><textarea id="eText" data-keep rows="2"></textarea></div></div><div class="photos" id="ePhotos"></div>' +
    '<div class="inline" style="margin-top:8px"><label class="btn small">+ Add photos<input type="file" accept="image/*" multiple data-ephotos hidden></label><button class="btn small primary" data-act="addEntry">Add to log</button></div></div>'
  : '<div class="addnote"><input id="eText" data-keep placeholder="Leave a comment or question…"><button class="btn" data-act="addEntry">Send</button></div>';

/* Percent done, weighted by quoted price; optional work never counts. */
function rTotals(){
  const live = R.items.filter(i => !i.archived_at), base = live.filter(i => !i.optional), quoted = sum(base, i => i.quoted), p = rProject();
  const pct = quoted ? Math.round(sum(base.filter(i => +i.quoted > 0), i => i.quoted * i.percent) / quoted) : (base.length ? Math.round(sum(base, i => i.percent) / base.length) : 0);
  return {live, base, quoted, pct, mat:p ? matTotals(R.mats.filter(m => !m.optional), p.materials_tax).total : 0, spent:sum(R.costs, c => c.amount), done:base.filter(i => i.status === 'done').length};
}
function rAnswer(){
  if (!rProject()) return {short:'No projects yet'};
  const t = rTotals(); return {short:t.pct + '% done'};
}
/* ---------- main page ---------- */
async function rRender(){
  const box = $('#renoSec'), p = rProject();
  const pick = R.projects.length > 1 ? '<select id="rPick" aria-label="Project">' + R.projects.map(x => '<option value="' + x.id + '"' + (x.id === R.id ? ' selected' : '') + '>' + esc(x.name) + (x.archived_at ? ' (archived)' : '') + '</option>').join('') + '</select>' : '';
  const tools = rAdmin() ? '<button class="btn small ghost" data-act="newProject">+ New project</button>' : '';
  if (!p){ box.innerHTML = '<div class="empty">No renovation projects yet.</div><p>' + tools + '</p>'; rWire(box, null); return; }

  const live = R.items.filter(i => !i.archived_at), base = live.filter(i => !i.optional), priced = base.filter(i => +i.quoted > 0), optSum = sum(live.filter(i => i.optional), i => i.quoted);   // optional work stays out of every total
  const orig = sum(base.filter(i => !i.is_added), i => i.quoted), extra = sum(base.filter(i => i.is_added), i => i.quoted), quoted = orig + extra;
  const pct = quoted ? Math.round(sum(priced, i => i.quoted * i.percent) / quoted) : (base.length ? Math.round(sum(base, i => i.percent) / base.length) : 0);
  const spent = sum(R.costs, c => c.amount), iss = openIssues().filter(l => !l.item_id || (rItem(l.item_id) && !rItem(l.item_id).archived_at));
  const by = Object.keys(R_COST).map(k => [k, sum(R.costs.filter(c => c.kind === k), c => c.amount)]).filter(x => x[1]);
  const n = s => base.filter(i => i.status === s).length;

  const mt = matTotals(R.mats.filter(m => !m.optional), p.materials_tax), hasMat = R.mats.some(m => !m.optional);
  const matText = i => { const e = itemMat(i); return e ? ' · materials about ' + money(e.amt) + (e.optional ? ' (optional)' : '') : ''; };
  let body = '';
  if (R.tab === 'items'){
    const areas = [...new Set(live.map(i => i.area))].sort((a, b) => a.localeCompare(b, undefined, {numeric:true}));
    body = (live.length ? '<p class="hint"><a class="ilink" data-act="laborEst" role="button" tabindex="0">Print or save the ' + (hasMat ? 'labor ' : '') + 'estimate</a></p>' : '') + (iss.length ? '<div class="rissues"><h3>Open issues</h3>' + await logList(iss, true) + '</div>' : '') + areas.map(a => {
      const list = live.filter(i => i.area === a);
      return '<h3 class="rarea">' + esc(a) + ' <small>' + money(sum(list.filter(i => !i.optional), i => i.quoted)) + (hasMat ? ' labor' : ' quoted') + '</small></h3>' + list.map(i => {
        const c = R.costs.filter(x => x.item_id === i.id), k = openIssues(i.id).length;
        return '<article class="card" data-open="' + i.id + '" tabindex="0" role="button" style="--pc:' + R_STATUS[i.status].color + '"><div class="body"><div class="row1"><h3>' + esc(i.title) + '</h3>' + statusBadge(i.status) + '</div>' +
          '<div class="rprog">' + bar(i.percent, R_STATUS[i.status].color) + '<span>' + i.percent + '%</span></div>' +
          '<div class="meta">' + (hasMat ? 'Labor ' : 'Quoted ') + money(i.quoted) + matText(i) + (i.optional ? ' · <b>optional, not in the total</b>' : i.is_added ? ' · added work' : '') + (c.length ? ' · spent ' + money(sum(c, x => x.amount)) : '') + (k ? ' · <b class="badtxt">' + k + (k === 1 ? ' open issue' : ' open issues') + '</b>' : '') + '</div></div></article>';
      }).join('');
    }).join('') + (live.length ? '' : '<div class="empty">No items yet.</div>') + (rAdmin() ? '<p><button class="btn primary" data-act="newItem">+ Add item</button></p>' : '');
  } else if (R.tab === 'updates') body = entryForm() + await logList(R.log, true);
  else if (R.tab === 'money') body = '<h3>Spent so far: ' + money(spent) + '</h3>' + costTable(R.costs, true) + (rAdmin() ? '<details class="more"><summary>' + ic('caret-right') + 'Add something you spent</summary>' + costForm() + '</details>' : '') + '<h3>Materials estimate</h3>' + matPage(p, quoted);
  else if (R.tab === 'docs') {
    const auto = [live.length ? ['laborEst', 'Labor estimate', 'Work'] : 0, hasMat ? ['estimate', 'Materials estimate', 'Money'] : 0].filter(Boolean), up = R.docs.filter(d => !d.archived_at);
    body = (auto.length ? '<ul class="rrows">' + auto.map(x => '<li><div class="grow"><a class="ilink" data-act="' + x[0] + '" role="button" tabindex="0">' + x[1] + '</a><div class="nm">Print or save as PDF · always matches the ' + x[2] + ' tab</div></div></li>').join('') + '</ul>' : '') + (auto.length && !up.length ? '' : await docList(up, true)) + (rAdmin() ? '<details class="more"><summary>' + ic('caret-right') + 'Upload a document</summary>' + docForm() + '</details>' : '') + '<p><button class="btn" data-rtab="archive">See archived items</button></p>';
  }
  else {
    const old = R.items.filter(i => i.archived_at), od = R.docs.filter(d => d.archived_at);
    body = '<p><button class="btn" data-rtab="docs">Back to documents</button></p><h3>Archived items</h3>' + (old.length ? old.map(i => '<article class="card" data-open="' + i.id + '" tabindex="0" role="button" style="--pc:#5b6873"><div class="bar"></div><div class="body"><div class="row1">' + statusBadge(i.status) + '<h3>' + esc(i.area + ': ' + i.title) + '</h3></div><div class="meta">Quoted ' + money(i.quoted) + '</div></div></article>').join('') : '<p class="hint">None.</p>') +
      '<h3>Archived documents</h3>' + await docList(od, true);
  }

  const keep = rSnapshot(box), grand = cents(quoted + mt.total);
  const fact = (k, v, s) => '<li><span class="grow">' + k + (s ? '<div class="nm">' + s + '</div>' : '') + '</span><b class="amt">' + v + '</b></li>';
  box.innerHTML = (pick ? '<label class="f" for="rPick">Project</label>' + pick : '') +
    '<div class="answer"><div class="prog"><p>' + esc(p.name) + (p.archived_at ? ' (archived)' : '') + '</p><h2>' + pct + '% done</h2>' + bar(pct) + '<p>' + n('done') + ' of ' + base.length + ' jobs finished' + (n('in_progress') ? ', ' + n('in_progress') + ' under way' : '') + (n('on_hold') ? ', ' + n('on_hold') + ' on hold' : '') + '.</p></div></div>' +
    '<ul class="rrows facts">' + fact(hasMat ? 'Expected cost' : 'Labor quoted', money(grand), hasMat ? money(quoted) + ' labor and ' + money(mt.total) + ' materials' : '') + fact('Spent so far', money(spent), by.map(x => R_COST[x[0]] + ' ' + money(x[1])).join(', ')) + (iss.length ? fact('<span class="badtxt">Open issues</span>', iss.length) : '') + '</ul>' +
    '<nav class="tabs">' + [['items', 'Work'], ['money', 'Money'], ['updates', 'Updates'], ['docs', 'Papers']].map(t => '<button data-rtab="' + t[0] + '"' + (R.tab === t[0] || (t[0] === 'docs' && R.tab === 'archive') ? ' class="on"' : '') + '>' + t[1] + '</button>').join('') + '</nav><div>' + body + '</div>' +
    '<details class="more"><summary>' + ic('caret-right') + 'About this project and its numbers</summary>' + (p.summary ? '<p>' + esc(p.summary) + '</p>' : '') + (p.cost_note ? '<p>' + esc(p.cost_note) + '</p>' : '') + '<p>Labor: ' + money(orig) + ' original quote' + (extra ? ' plus ' + money(extra) + ' added work' : '') + '.' + (optSum ? ' ' + money(optSum) + ' of optional work isn’t included.' : '') + ' The percent done counts bigger jobs for more.</p>' +
    (rAdmin() ? '<p class="inline"><button class="btn" data-act="editProject">Change project details</button><button class="btn" data-act="newProject">Start a new project</button></p>' : '') + '</details>';
  rRestore(box, keep);
  rWire(box, null);
}

/* Keep half-typed text when something else causes a redraw. */
function rSnapshot(box){
  const s = {};
  box.querySelectorAll('[data-keep]').forEach(e => { s[e.id] = e.value; });
  const d = $('details.redit', box); if (d) s._open = d.open;
  return s;
}
function rRestore(box, s){
  box.querySelectorAll('[data-keep]').forEach(e => { if (s[e.id] !== undefined) e.value = s[e.id]; });
  const d = $('details.redit', box); if (d && s._open) d.open = true;
}

/* ---------- shared buttons (main page and item window) ---------- */
function rWire(box, itemId){
  const pending = box._pending = box._pending || [];
  const redraw = async () => { await rRefresh(); if (itemId && $('#renoDlg').open) await rDrawItem(itemId); };
  const drawPending = () => {
    const g = $('#ePhotos', box); if (!g) return;
    g.innerHTML = pending.map((x, i) => '<div class="ph"><img src="' + x.url + '" alt="Photo to add"><button data-unph="' + i + '" aria-label="Remove photo">✕</button></div>').join('');
  };
  drawPending();
  box.querySelectorAll('details.mgrp').forEach(g => { g.ontoggle = () => { g.open ? R.matOpen.add(g.dataset.grp) : R.matOpen.delete(g.dataset.grp); }; });
  box.onclick = rGuard(async e => {
    const t = e.target, d = t.dataset, act = d.act;
    if (d.big !== undefined){ $('#bigPhoto').src = t.src; $('#photoDlg').showModal(); return; }
    if (d.unph !== undefined){ URL.revokeObjectURL(pending.splice(+d.unph, 1)[0].url); drawPending(); return; }
    if (d.rtab){ R.tab = d.rtab; await rRender(); return; }
    if (d.resolve){
      const l = R.log.find(x => x.id === d.resolve);
      changed(await sb.from('project_log').update({resolved_at: l.resolved_at ? null : now()}).eq('id', l.id).select('id')); await redraw(); return;
    }
    if (d.dellog){
      const l = R.log.find(x => x.id === d.dellog);
      if (!confirm('Permanently delete this entry' + (l.photos.length ? ' and its photos' : '') + '? This cannot be undone.')) return;
      changed(await sb.from('project_log').delete().eq('id', l.id).select('id'));
      if (l.photos.length) await sb.storage.from('project-files').remove(l.photos);
      await redraw(); return;
    }
    if (d.delcost){
      if (!confirm('Delete this cost? This cannot be undone.')) return;
      changed(await sb.from('project_costs').delete().eq('id', d.delcost).select('id')); await redraw(); return;
    }
    if (d.archdoc){
      const x = R.docs.find(y => y.id === d.archdoc);
      changed(await sb.from('project_docs').update({archived_at: x.archived_at ? null : now()}).eq('id', x.id).select('id')); await redraw(); return;
    }
    if (d.deldoc){
      const x = R.docs.find(y => y.id === d.deldoc);
      if (!confirm('Permanently delete “' + x.title + '”? This cannot be undone.')) return;
      changed(await sb.from('project_docs').delete().eq('id', x.id).select('id'));
      await sb.storage.from('project-files').remove([x.path]); await redraw(); return;
    }
    if (act === 'addEntry'){
      const txt = $('#eText', box).value.trim(), kind = rAdmin() ? $('#eKind', box).value : 'comment';
      if (!txt && !pending.length){ toast('Type something first'); return; }
      t.disabled = true;
      const up = [];
      try {
        for (const x of pending) up.push(await rUpload(null, x.blob));
        ok(await sb.from('project_log').insert({project_id:R.id, item_id:itemId, kind, body:txt, photos:up}));
      } catch (err) { if (up.length) await sb.storage.from('project-files').remove(up); t.disabled = false; throw err; }
      pending.splice(0).forEach(x => URL.revokeObjectURL(x.url)); $('#eText', box).value = '';
      await redraw(); toast(kind === 'comment' ? 'Comment sent' : 'Added to the log'); return;
    }
    if (act === 'addCost'){
      const amount = parseMoney($('#cAmt', box).value), spent_on = $('#cDay', box).value || localDay();
      ok(await sb.from('project_costs').insert({project_id:R.id, item_id:itemId, kind:$('#cKind', box).value, description:$('#cDesc', box).value.trim(), amount, spent_on}));
      $('#cAmt', box).value = ''; $('#cDesc', box).value = ''; await redraw(); toast('Cost added'); return;
    }
    if (d.editmat) return rMatForm(R.mats.find(m => m.id === d.editmat));
    if (act === 'estimate') return rEstimate();
    if (act === 'laborEst') return rLaborEstimate();
    if (act === 'newMat') return rMatForm(null);
    if (act === 'newItem') return rItemForm();
    if (act === 'newProject') return rProjectForm(null);
    if (act === 'editProject') return rProjectForm(rProject());
    const o = t.closest('[data-open]');
    if (o) await rOpenItem(o.dataset.open);
  });
  box.onkeydown = e => { if (e.key === 'Enter' && e.target.matches('article[data-open]')) rOpenItem(e.target.dataset.open); else if (e.key === 'Enter' && e.target.matches('a[data-act]')) e.target.click(); };
  const pk = $('#rPick', box); if (pk) pk.onchange = () => { R.id = pk.value; R.tab = 'items'; rRefresh(); };
  const ep = $('[data-ephotos]', box);
  if (ep) ep.onchange = rGuard(async () => {
    const files = [...ep.files]; ep.value = '';
    for (const f of files){ try { const blob = await photoToBlob(f); pending.push({blob, url:URL.createObjectURL(blob)}); } catch (err) { toast('Could not read ' + f.name); } }
    drawPending();
  });
  const df = $('[data-docfile]', box);
  if (df) df.onchange = rGuard(async () => {
    const f = df.files[0]; if (!f) return; df.value = '';
    if (f.size > 25 * 1024 * 1024) throw new Error('That file is over 25 MB');
    toast('Uploading…');
    const path = await rUpload(f);
    const r = await sb.from('project_docs').insert({project_id:R.id, item_id:itemId, title:$('#dTitle', box).value.trim() || f.name, kind:$('#dKind', box).value, path, size:f.size});
    if (r.error){ await sb.storage.from('project-files').remove([path]); throw r.error; }
    $('#dTitle', box).value = ''; await redraw(); toast('Document uploaded');
  });
}

/* ---------- one item ---------- */
async function rOpenItem(id){
  const dlg = $('#renoDlg'); dlg.innerHTML = ''; dlg._pending = [];
  await rDrawItem(id);
  if (!dlg.open) dlg.showModal();
}
async function rDrawItem(id){
  const dlg = $('#renoDlg'), i = rItem(id); if (!i){ dlg.close(); return; }
  const log = R.log.filter(l => l.item_id === id), costs = R.costs.filter(c => c.item_id === id), docs = R.docs.filter(d => d.item_id === id && !d.archived_at);
  const logHtml = await logList(log), docHtml = await docList(docs), spent = sum(costs, c => c.amount), keep = rSnapshot(dlg), em = itemMat(i);
  dlg.innerHTML = '<div class="dlgform"><div class="dhead"><div><h2>' + esc(i.title) + '</h2><span class="meta">' + esc(i.area) + (i.optional ? ' · optional, not in the total' : i.is_added ? ' · added work' : '') + (i.archived_at ? ' · archived' : '') + '</span></div><button class="x" data-close aria-label="Close">✕</button></div>' +
    (i.scope ? '<p>' + esc(i.scope) + '</p>' : '') +
    (rAdmin() ? '<div class="inline"><div><label class="f" for="iStatus">Status</label><select id="iStatus">' + opts(R_STATUS, i.status) + '</select></div>' +
      '<div style="flex:2 1 220px"><label class="f" for="iPct">Percent complete: <span id="iPctN">' + i.percent + '%</span></label><input id="iPct" type="range" min="0" max="100" step="5" value="' + i.percent + '"></div></div>'
      : '<div class="rprog">' + statusBadge(i.status) + bar(i.percent, R_STATUS[i.status].color) + '<span>' + i.percent + '%</span></div>') +
    '<p class="rmoney"><span>' + (R.mats.length ? 'Labor quoted' : 'Quoted') + ' <b>' + money(i.quoted) + '</b></span>' + (em ? '<span>Estimated materials <b>' + money(em.amt) + '</b>' + (em.optional ? ' (optional, not in the total)' : '') + '</span>' : '') + '<span>Spent <b>' + money(spent) + '</b></span></p>' +
    (em ? '<p class="hint">Estimated materials include tax' + (+i.mat_share < 100 ? ' and are this item’s share (' + +i.mat_share + '%) of “' + esc(i.mat_grp) + '”' : '') + '. <a class="ilink" data-act="estimate" role="button" tabindex="0">See the materials estimate</a></p>' : '') +
    '<h3>Notes and issues</h3>' + entryForm() + logHtml +
    '<h3>Money spent</h3>' + costForm() + costTable(costs) + '<h3>Documents</h3>' + docForm() + docHtml +
    (rAdmin() ? '<details class="redit"><summary>Edit item details</summary>' + rItemFields(i) + '<p><button class="btn primary small" data-act="saveItem">Save details</button></p></details>' +
      '<div class="foot"><button class="btn" id="iArch">' + (i.archived_at ? '↩ Restore' : 'Archive item') + '</button>' + (i.archived_at ? '<button class="btn danger" id="iDel">Delete forever</button>' : '') + '<span class="grow"></span><button class="btn ghost" data-close>Close</button></div>' : '') + '</div>';
  rRestore(dlg, keep);
  rWire(dlg, id);
  dlg.querySelectorAll('[data-close]').forEach(b => b.onclick = e => { e.stopPropagation(); dlg.close(); });
  if (!rAdmin()) return;
  const save = async (patch, msg) => { changed(await sb.from('project_items').update(patch).eq('id', id).select('id')); await rRefresh(); await rDrawItem(id); toast(msg); };
  $('#iStatus', dlg).onchange = rGuard(async e => { const s = e.target.value; await save(s === 'in_progress' && i.percent === 100 ? {status:s, percent:90} : {status:s}, 'Status saved'); });
  $('#iPct', dlg).oninput = e => { $('#iPctN', dlg).textContent = e.target.value + '%'; };
  $('#iPct', dlg).onchange = rGuard(async e => {
    const v = +e.target.value;
    await save({percent:v, status: v === 100 ? 'done' : (v > 0 && i.status !== 'on_hold' ? 'in_progress' : (v === 0 && i.status === 'done' ? 'not_started' : i.status))}, 'Progress saved');
  });
  $('[data-act=saveItem]', dlg).onclick = rGuard(async e => { e.stopPropagation(); const v = rReadItem(dlg); dlg.querySelectorAll('.redit [data-keep]').forEach(x => x.removeAttribute('data-keep')); await save(v, 'Details saved'); });
  $('#iArch', dlg).onclick = rGuard(async e => { e.stopPropagation(); await save({archived_at: i.archived_at ? null : now()}, i.archived_at ? 'Restored' : 'Moved to archive'); dlg.close(); });
  const del = $('#iDel', dlg);
  if (del) del.onclick = rGuard(async e => {
    e.stopPropagation();
    if (!confirm('Permanently delete “' + i.title + '” with its notes and photos? Its costs and documents stay with the project. This cannot be undone.')) return;
    const photos = log.flatMap(l => l.photos || []);
    changed(await sb.from('project_items').delete().eq('id', id).select('id'));
    if (photos.length) await sb.storage.from('project-files').remove(photos);
    dlg.close(); await rRefresh(); toast('Deleted');
  });
}
const rItemFields = i => '<label class="f" for="nTitle">Item</label><input id="nTitle" data-keep maxlength="140" value="' + esc(i.title) + '" placeholder="e.g. Sound wall">' +
  '<div class="inline"><div><label class="f" for="nArea">Area</label><input id="nArea" data-keep list="rAreas" value="' + esc(i.area) + '"><datalist id="rAreas">' + [...new Set(R.items.map(x => x.area))].map(a => '<option value="' + esc(a) + '">').join('') + '</datalist></div>' +
  '<div><label class="f" for="nQuote">Quoted price</label><input id="nQuote" data-keep inputmode="decimal" value="' + (i.quoted == null ? '' : i.quoted) + '" placeholder="Blank if not priced yet"></div>' +
  '<div><label class="f" for="nAdded">Part of</label><select id="nAdded" data-keep><option value="">Original quote</option><option value="1"' + (i.is_added && !i.optional ? ' selected' : '') + '>Added work</option><option value="opt"' + (i.optional ? ' selected' : '') + '>Optional, not in the total</option></select></div></div>' +
  '<div class="inline"><div><label class="f" for="nMat">Estimated materials come from</label><select id="nMat" data-keep><option value="">None</option>' + [...new Set(R.mats.map(m => m.grp).concat(i.mat_grp || []))].map(g => '<option' + (g === i.mat_grp ? ' selected' : '') + '>' + esc(g) + '</option>').join('') + '</select></div>' +
  '<div><label class="f" for="nShare">Share of that group (%)</label><input id="nShare" data-keep inputmode="decimal" value="' + (i.mat_share == null ? 100 : +i.mat_share) + '"></div></div>' +
  '<label class="f" for="nScope">What the work includes</label><textarea id="nScope" data-keep rows="3">' + esc(i.scope) + '</textarea>';
function rReadItem(box){
  const title = $('#nTitle', box).value.trim(); if (!title) throw new Error('Give the item a name');
  const quoted = parseMoney($('#nQuote', box).value, true); if (quoted < 0) throw new Error('A quoted price can’t be negative');
  const mat_share = parseMoney($('#nShare', box).value); if (mat_share < 0 || mat_share > 100) throw new Error('The share must be between 0 and 100');
  return {title, quoted, mat_grp:$('#nMat', box).value || null, mat_share, area:$('#nArea', box).value.trim() || 'General', is_added:!!$('#nAdded', box).value, optional:$('#nAdded', box).value === 'opt', scope:$('#nScope', box).value.trim()};
}
function rFormDlg(title, fields, saveLabel, onSave, extra){
  const dlg = $('#renoDlg'); dlg._pending = []; dlg.onclick = null; dlg.onkeydown = null;
  dlg.innerHTML = '<div class="dlgform"><div class="dhead"><h2>' + title + '</h2><button class="x" data-close aria-label="Close">✕</button></div>' + fields +
    '<div class="foot">' + (extra || '') + '<span class="grow"></span><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="fSave">' + saveLabel + '</button></div></div>';
  dlg.querySelectorAll('[data-close]').forEach(b => b.onclick = () => dlg.close());
  $('#fSave', dlg).onclick = rGuard(async () => { await onSave(dlg); dlg.close(); await rRefresh(); toast('Saved'); });
  dlg.showModal(); return dlg;
}
function rItemForm(){
  rFormDlg('Add an item', rItemFields({title:'', area:'', quoted:null, is_added:true, scope:''}), 'Add item', async dlg => {
    ok(await sb.from('project_items').insert({...rReadItem(dlg), project_id:R.id, sort:Math.max(0, ...R.items.map(i => i.sort)) + 10}));
  });
}
function rProjectForm(p){
  const x = p || {name:'', summary:'', cost_note:'', materials_tax:6, materials_ref:'', labor_ref:''};
  const dlg = rFormDlg(p ? 'Edit project' : 'New project', '<label class="f" for="pName">Name</label><input id="pName" value="' + esc(x.name) + '"><label class="f" for="pSum">Summary</label><textarea id="pSum" rows="2">' + esc(x.summary) + '</textarea>' +
    '<label class="f" for="pNote">Note about the costs (what is and isn’t included)</label><textarea id="pNote" rows="3">' + esc(x.cost_note) + '</textarea><label class="f" for="pTax">Sales tax on materials (%)</label><input id="pTax" inputmode="decimal" style="max-width:120px" value="' + +x.materials_tax + '"><label class="f" for="pLab">Labor estimate number and date</label><input id="pLab" value="' + esc(x.labor_ref) + '"><label class="f" for="pRef">Materials estimate number and date</label><input id="pRef" value="' + esc(x.materials_ref) + '">', p ? 'Save' : 'Create project', async d => {
    const v = {name:$('#pName', d).value.trim(), summary:$('#pSum', d).value.trim(), cost_note:$('#pNote', d).value.trim(), materials_tax:parseMoney($('#pTax', d).value), materials_ref:$('#pRef', d).value.trim(), labor_ref:$('#pLab', d).value.trim()};
    if (!v.name) throw new Error('Give the project a name');
    if (p) changed(await sb.from('projects').update(v).eq('id', p.id).select('id'));
    else { R.id = ok(await sb.from('projects').insert({...v, theater_id:cur.id}).select('id'))[0].id; R.tab = 'items'; }
  }, p ? '<button class="btn" id="pArch">' + (p.archived_at ? '↩ Restore project' : 'Archive project') + '</button>' : '');
  if (p) $('#pArch', dlg).onclick = rGuard(async () => { changed(await sb.from('projects').update({archived_at: p.archived_at ? null : now()}).eq('id', p.id).select('id')); dlg.close(); await rRefresh(); });
}
