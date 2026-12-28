(function () {
  const CFG = window.BUDGET_CONFIG, app = document.getElementById('app'), statusEl = document.getElementById('status'), reload = document.getElementById('reload');
  let projects = null, editing = false, sheetUrl = '';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const baht = n => n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
  const total = (list, k) => list.reduce((t, x) => t + x[k], 0);
  function pct(a, b) {
    const v = b ? a / b * 100 : 0;
    return (v === 0 || v === 100 ? v : v.toFixed(1)) + '%';
  }

  async function live() {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 25000);
    try {
      const res = await fetch(CFG.scriptUrl, { credentials: 'omit', cache: 'no-store', signal: ctl.signal });
      const j = await res.json();
      if (!j.ok || !j.sheets) throw new Error(j.error || 'Apps Script ไม่ได้ส่งข้อมูลมา');
      return j.sheets;
    } finally { clearTimeout(timer); }
  }
  async function load() {
    if (editing) return window.BudgetEdit.reload();
    reload.disabled = true; statusEl.textContent = 'กำลังโหลดข้อมูล…';
    try {
      let sheets = {}, snap = null, failed = 0;
      try { sheets = await live(); } catch (e) { console.warn(e); }
      const list = [];
      for (const p of CFG.projects) {
        try { list.push(BudgetParser.parseProject(sheets[p.gid] || '', p)); }
        catch (e) {
          failed++;
          snap = snap || await (await fetch('snapshot.json')).json();
          list.push(Object.assign(BudgetParser.parseProject(snap.sheets[p.gid], p), { stale: snap.date }));
        }
      }
      if (editing) return;
      projects = list;
      const now = new Date().toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
      statusEl.textContent = failed ? `เชื่อมต่อ Google Sheets ไม่ได้ ${failed} โครงการ จึงแสดงข้อมูลสำรอง ณ ${snap.date}` : `ข้อมูลจาก Google Sheets เมื่อ ${now}`;
      render();
    } catch (e) {
      console.error(e); statusEl.textContent = 'โหลดข้อมูลไม่สำเร็จ';
      if (!projects) app.innerHTML = '<p class="loading">โหลดข้อมูลไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วกด “โหลดข้อมูลใหม่”</p>';
    } finally { reload.disabled = false; }
  }

  const meter = (used, budget, label) => `<div class="meter${used > budget ? ' over' : ''}" role="img" aria-label="${esc(label)} เบิกจ่ายแล้ว ${pct(used, budget)}"><i style="width:${budget ? Math.min(100, used / budget * 100) : 0}%"></i></div>`;
  const summary = (budget, used, label) => `
    <section class="summary">
      <div class="hero"><span>${label}</span><strong>${baht(budget)}</strong> <em>บาท</em></div>
      <dl><div><dt>เบิกจ่ายแล้ว</dt><dd>${baht(used)}</dd></div><div><dt>คงเหลือ</dt><dd>${baht(budget - used)}</dd></div><div><dt>เบิกจ่ายคิดเป็น</dt><dd>${pct(used, budget)}</dd></div></dl>
      ${meter(used, budget, label)}
    </section>`;
  const stale = p => p.stale ? `<p class="note">แสดงข้อมูลสำรอง ณ ${esc(p.stale)} เพราะเชื่อมต่อ Google Sheets ไม่ได้</p>` : '';
  const warn = p => p.warnings.map(w => `<p class="note">ตัวเลขในชีตไม่ตรงกัน: ${esc(w.what)} ${baht(w.got)} บาท แต่ควรเป็น ${baht(w.expected)} บาท</p>`).join('');
  const txRows = (list, withProject) => list.map(t => `<tr>
      <td data-l="วันที่" class="nowrap">${esc(t.date || '–')}</td>
      <td class="main">${esc(t.name)}${withProject ? `<small><a href="#/${t.p.cfg.id}">${esc(t.p.cfg.short)}</a></small>` : t.acts.length ? `<small>กิจกรรม ${t.acts.map(a => esc(a.no + ' ' + a.name)).join(', ')}</small>` : ''}${editing && !withProject ? `<button type="button" class="small" data-tx="${t.row}">แก้ไข</button>` : ''}</td>
      <td data-l="ประเภท">${t.parts.map(x => `<span class="part">${esc(x.name)} <b>${baht(x.amount)}</b></span>`).join('')}</td>
      <td data-l="รวม (บาท)" class="n">${baht(t.total)}</td></tr>`).join('');
  const txTable = (list, withProject) => list.length ? `<table class="tx"><thead><tr><th>วันที่</th><th>รายการ</th><th>ประเภทค่าใช้จ่าย (บาท)</th><th class="n">รวม (บาท)</th></tr></thead><tbody>${txRows(list, withProject)}</tbody></table>` : '<p class="empty">ยังไม่มีการเบิกจ่าย</p>';

  function homePage() {
    const budget = total(projects, 'budget'), used = total(projects, 'used');
    const tx = projects.flatMap(p => p.transactions.map(t => Object.assign({ p }, t)));
    return `<h1>งบประมาณรวมทุกโครงการ</h1>
      ${projects.some(p => p.stale) ? stale(projects.find(p => p.stale)) : ''}
      ${summary(budget, used, `งบที่ได้รับจัดสรร ${projects.length} โครงการ`)}
      <section><h2>แยกตามโครงการ</h2><div class="cards">${projects.map(p => `
        <a class="card" href="#/${p.cfg.id}">
          <h3>${esc(p.cfg.name)}</h3>
          <p class="amount">${baht(p.budget)} <em>บาท</em></p>
          ${meter(p.used, p.budget, p.cfg.short)}
          <p class="pair"><span>เบิกจ่าย <b>${baht(p.used)}</b> (${pct(p.used, p.budget)})</span><span>คงเหลือ <b>${baht(p.balance)}</b></span></p>
          <p class="more">ดูรายละเอียด ${p.activities.length} กิจกรรม</p>
        </a>`).join('')}</div></section>
      <section><h2>รายการเบิกจ่ายทั้งหมด</h2>${txTable(tx, true)}</section>`;
  }

  function planBody(p) {
    return `<section><h2>กิจกรรมและรายการค่าใช้จ่าย</h2>${p.activities.map(a => {
      let section = '';
      const detail = a.items.some(i => i.qty || i.unit), span = detail ? 6 : 4;
      const rows = a.items.map(i => {
        const head = i.section !== section ? `<tr class="sec"><td colspan="${span}">${esc(i.section)}</td></tr>` : '';
        section = i.section;
        const name = `${i.no ? esc(i.no) + '. ' : ''}${esc(i.name)}${i.notes.map(n => `<small>${esc(n)}</small>`).join('')}${editing && !i.heading ? `<button type="button" class="small" data-item="${i.row}">บันทึกยอดเบิก</button>` : ''}`;
        if (i.heading) return head + `<tr class="group"><td colspan="${span}">${name}</td></tr>`;
        return head + `<tr><td class="main${i.no ? '' : ' sub'}">${name}</td>${detail ? `<td data-l="จำนวน" class="nowrap${i.qty ? '' : ' none'}">${esc(i.qty || '–')}</td><td data-l="หน่วยละ" class="n${i.unit === null ? ' none' : ''}">${i.unit === null ? '–' : baht(i.unit)}</td>` : ''}<td data-l="งบ (บาท)" class="n"><b>${baht(i.total)}</b></td><td data-l="เบิกจ่าย" class="n">${baht(i.used)}</td><td data-l="คงเหลือ" class="n">${baht(i.total - i.used)}</td></tr>`;
      }).join('');
      return `<details class="act"><summary><span class="t">กิจกรรมที่ ${a.no}: ${esc(a.name)}</span><span class="v">${baht(a.budget)} <em>บาท</em></span>${meter(a.used, a.budget, 'กิจกรรมที่ ' + a.no)}<span class="s">เบิกจ่าย ${baht(a.used)} (${pct(a.used, a.budget)}) · คงเหลือ ${baht(a.budget - a.used)} · ${a.items.filter(i => !i.heading).length} รายการ</span></summary>
        <table class="items"><thead><tr><th>รายการ</th>${detail ? '<th>จำนวน</th><th class="n">หน่วยละ</th>' : ''}<th class="n">งบ (บาท)</th><th class="n">เบิกจ่าย</th><th class="n">คงเหลือ</th></tr></thead><tbody>${rows}</tbody></table></details>`;
    }).join('')}</section>`;
  }
  function ledgerBody(p) {
    let group = '';
    const max = Math.max(...p.categories.map(c => c.amount));
    return `<section><h2>งบแยกตามกิจกรรม</h2><div class="acts">${p.activities.map(a => {
      const head = a.group && a.group !== group ? `<h3 class="grp">${esc(a.group)}</h3>` : ''; group = a.group;
      return head + `<div class="act flat"><span class="t">${esc(a.no)} ${esc(a.name)}</span><span class="v">${baht(a.budget)} <em>บาท</em></span>${meter(a.used, a.budget, a.name)}<span class="s">เบิกจ่าย ${baht(a.used)} (${pct(a.used, a.budget)}) · คงเหลือ ${baht(a.budget - a.used)}</span></div>`;
    }).join('')}</div></section>
      ${max ? `<section><h2>เบิกจ่ายแยกตามประเภท (บาท)</h2><div class="bars">${p.categories.map(c => `<div data-tip="${esc(c.name)}: ${baht(c.amount)} บาท (${pct(c.amount, p.used)} ของที่เบิก)" tabindex="0"><span>${esc(c.name)}</span><span class="track">${c.amount ? `<i style="width:${c.amount / max * 100}%"></i>` : ''}<b>${baht(c.amount)}</b></span></div>`).join('')}</div></section>` : ''}
      <section><h2>รายการเบิกจ่าย</h2>${editing ? '<p class="add"><button type="button" class="primary" data-add>เพิ่มรายการเบิกจ่าย</button></p>' : ''}${txTable(p.transactions)}</section>`;
  }
  function detailPage(p) {
    return `<nav class="crumb"><a href="#/">← ทุกโครงการ</a></nav><h1>${esc(p.cfg.name)}</h1>${stale(p)}${warn(p)}
      ${summary(p.budget, p.used, 'งบที่ได้รับจัดสรร')}
      ${p.cfg.type === 'plan' ? planBody(p) : ledgerBody(p)}
      ${editing && /^https:\/\/docs\.google\.com\//.test(sheetUrl) ? `<p><a href="${esc(sheetUrl.split('#')[0])}#gid=${p.cfg.gid}" target="_blank" rel="noopener">เปิดชีตต้นฉบับใน Google Sheets</a></p>` : ''}`;
  }
  function render() {
    if (!projects) return;
    const p = projects.find(x => x.cfg.id === location.hash.replace(/^#\//, ''));
    const open = [...app.querySelectorAll('details')].map(d => d.open), same = app.dataset.page === (p ? p.cfg.id : '');
    app.innerHTML = p ? detailPage(p) : homePage();
    app.dataset.page = p ? p.cfg.id : '';
    app.querySelectorAll('details').forEach((d, i) => { d.open = same && open.length ? !!open[i] : i === 0; });
    document.title = (p ? p.cfg.short + ' - ' : '') + 'งบประมาณโครงการ สนง.กษ.นครพนม';
    tip.hidden = true;
  }

  const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; document.body.append(tip);
  function show(el, x, y) {
    tip.textContent = el.dataset.tip; tip.hidden = false;
    tip.style.left = Math.max(8, Math.min(x + 12, innerWidth - tip.offsetWidth - 8)) + 'px';
    tip.style.top = Math.max(8, y - tip.offsetHeight - 10) + 'px';
  }
  app.addEventListener('pointermove', e => { const el = e.target.closest('[data-tip]'); if (el) show(el, e.clientX, e.clientY); else tip.hidden = true; });
  app.addEventListener('pointerleave', () => { tip.hidden = true; });
  app.addEventListener('focusin', e => { const el = e.target.closest('[data-tip]'); if (el) { const r = el.getBoundingClientRect(); show(el, r.left, r.top); } });
  app.addEventListener('focusout', () => { tip.hidden = true; });
  addEventListener('hashchange', () => { render(); scrollTo(0, 0); app.focus({ preventScroll: true }); });
  // ให้ edit.js ใช้: แสดงข้อมูลที่ Apps Script ส่งกลับมา และเปิด/ปิดโหมดกรอกข้อมูล
  window.BudgetApp = {
    esc, baht,
    current: () => projects && projects.find(x => x.cfg.id === location.hash.replace(/^#\//, '')),
    show(data) {
      projects = CFG.projects.map(p => BudgetParser.parseProject(data.sheets[p.gid], p)); editing = true; sheetUrl = data.sheetUrl || '';
      statusEl.textContent = 'โหมดกรอกข้อมูล: ข้อมูลจากชีตเมื่อ ' + new Date().toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
      render();
    },
    leave() { editing = false; sheetUrl = ''; render(); load(); }
  };
  reload.addEventListener('click', load);
  load();
})();
