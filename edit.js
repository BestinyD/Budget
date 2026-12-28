// โหมดกรอกข้อมูล: ส่งยอดเบิกจ่ายไปบันทึกใน Google Sheets ผ่าน Apps Script
(function () {
  const CFG = window.BUDGET_CONFIG, { esc, baht, current, show, leave } = window.BudgetApp;
  const btn = document.getElementById('edit'), dlg = document.getElementById('dlg'), app = document.getElementById('app'), reloadBtn = document.getElementById('reload');
  if (!CFG.scriptUrl) return;
  let pin = '', busy = false; // รหัสอยู่ในหน่วยความจำเท่านั้น ปิดหน้าเว็บแล้วต้องใส่ใหม่
  btn.hidden = false;

  async function post(body) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 45000);
    let j;
    try {
      // text/plain ทำให้เบราว์เซอร์ไม่ส่ง preflight ซึ่ง Apps Script ไม่รองรับ
      const r = await fetch(CFG.scriptUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ pin }, body)), signal: ctl.signal });
      j = await r.json();
    } catch (e) {
      throw new Error(body.action === 'load' ? 'ติดต่อ Google Sheets ไม่ได้ กรุณาลองใหม่' : 'ไม่ได้รับคำตอบจาก Google Sheets ข้อมูลอาจบันทึกไปแล้ว กรุณาปิดหน้าต่างนี้ กด “โหลดข้อมูลใหม่” และตรวจดูก่อนกรอกซ้ำ');
    } finally { clearTimeout(timer); }
    if (!j.ok) throw new Error(j.error || 'บันทึกไม่สำเร็จ');
    return j.sheets;
  }
  const field = (label, input) => `<label class="field"><span>${label}</span>${input}</label>`;
  const money = v => `type="number" inputmode="decimal" min="0" max="1000000000" step="0.01" value="${v || ''}"`;

  // เปิดหน้าต่างฟอร์ม: submit ต้องคืนคำสั่งที่จะส่ง
  function open(title, body, submitLabel, submit, after) {
    dlg.innerHTML = `<form><h2 id="dlgTitle">${title}</h2>${body}<p class="err" role="alert"></p>
      <div class="foot"><button type="button" data-close>ยกเลิก</button><button class="primary">${submitLabel}</button></div></form>`;
    const form = dlg.querySelector('form');
    form.addEventListener('submit', e => { e.preventDefault(); send(submit(form), after); });
    dlg.showModal();
    return form;
  }
  async function send(body, after) {
    if (busy) return;
    const err = dlg.querySelector('.err'), buttons = dlg.querySelectorAll('button');
    busy = true; buttons.forEach(b => { b.disabled = true; }); err.textContent = ''; dlg.classList.add('busy');
    try {
      const sheets = await post(body);
      dlg.close(); if (after) after(); show(sheets);
    } catch (e) { err.textContent = e.message; }
    finally { busy = false; buttons.forEach(b => { b.disabled = false; }); dlg.classList.remove('busy'); }
  }
  dlg.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  dlg.addEventListener('click', e => { if (e.target.closest('[data-close]')) dlg.close(); });

  btn.addEventListener('click', () => {
    if (pin) { pin = ''; btn.textContent = 'กรอกข้อมูล'; return leave(); }
    open('เข้าโหมดกรอกข้อมูล', field('รหัสผ่าน', '<input name="pin" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" required>') + '<label class="check"><input type="checkbox" name="reveal"> แสดงรหัส</label>', 'เข้าสู่ระบบ',
      f => ({ action: 'load', pin: f.pin.value }), () => { pin = dlg.querySelector('[name=pin]').value; btn.textContent = 'ออกจากโหมดกรอก'; })
      .reveal.addEventListener('change', e => { dlg.querySelector('[name=pin]').type = e.target.checked ? 'text' : 'password'; });
  });

  // "2 ธ.ค. 69" -> 2026-12-02
  const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  function iso(s) {
    const m = String(s).match(/^(\d{1,2})\s+(\S+)\s+(\d{2}|\d{4})$/), k = m ? MONTHS.indexOf(m[2]) : -1;
    if (k < 0) return '';
    const y = Number(m[3]);
    return `${(y < 100 ? y + 2500 : y) - 543}-${String(k + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

  function entryForm(p, t) {
    const amounts = {}; if (t) t.parts.forEach(x => { amounts[x.col] = x.amount; });
    const selected = t ? t.acts[0] : p.activities.length === 1 ? p.activities[0] : null;
    const form = open(t ? 'แก้ไขรายการเบิกจ่าย' : 'เพิ่มรายการเบิกจ่าย', `<p class="sub-title">${esc(p.cfg.short)}</p>
      ${field('วันที่เบิก/ยืม', `<input name="date" type="date" value="${t ? iso(t.date) : today()}"${t ? '' : ' required'}>`)}
      ${field('รายการ', `<textarea name="name" rows="3" maxlength="1000" required>${esc(t ? t.raw : '')}</textarea>`)}
      ${field('กิจกรรมที่ใช้งบ', `<select name="act" required><option value="">เลือกกิจกรรม</option>${p.activities.map(a => `<option value="${a.col}"${a === selected ? ' selected' : ''}>${esc(a.no + ' ' + a.name)}</option>`).join('')}</select>`)}
      <fieldset><legend>จำนวนเงิน (บาท)</legend>${Object.keys(p.cfg.categories).map(c => field(esc(p.cfg.categories[c]), `<input name="c${c}" ${money(amounts[c])}>`)).join('')}</fieldset>
      <p class="calc" aria-live="polite"></p>`, 'บันทึก', f => ({
      action: 'save', gid: p.cfg.gid, row: t ? t.row : 0, match: t ? t.raw : '', date: f.date.value, name: f.name.value, act: Number(f.act.value),
      amounts: Object.fromEntries(Object.keys(p.cfg.categories).map(c => [c, f['c' + c].value]))
    }));
    const calc = () => {
      const total = Math.round(Object.keys(p.cfg.categories).reduce((s, c) => s + (Number(form['c' + c].value) || 0), 0) * 100) / 100;
      const a = p.activities.find(x => x.col === Number(form.act.value)), el = form.querySelector('.calc');
      const left = a ? a.budget - a.used + (t && t.acts[0] === a ? t.total : 0) - total : 0;
      el.textContent = `รวม ${baht(total)} บาท` + (a ? left < 0 ? ` เกินงบกิจกรรมนี้ ${baht(-left)} บาท` : ` กิจกรรมนี้จะคงเหลือ ${baht(left)} บาท` : '');
      el.classList.toggle('over', !!a && left < 0);
    };
    form.addEventListener('input', calc); calc();
    if (t) {
      const del = document.createElement('button'); del.type = 'button'; del.className = 'danger'; del.textContent = 'ลบรายการ';
      let sure = false;
      del.addEventListener('click', () => {
        if (!sure) { sure = true; del.textContent = 'ยืนยันลบรายการนี้'; return; }
        send({ action: 'delete', gid: p.cfg.gid, row: t.row, match: t.raw });
      });
      form.querySelector('.foot').prepend(del);
    }
  }
  function planForm(i) {
    const form = open('บันทึกยอดเบิกจ่าย', `<p class="sub-title">${esc(i.name)}</p><p>งบ ${baht(i.total)} บาท</p>
      ${field('เบิกจ่ายแล้วสะสม (บาท)', `<input name="used" ${money(i.used)}>`)}<p class="calc" aria-live="polite"></p>`, 'บันทึก',
      f => ({ action: 'plan', row: i.row, match: i.name, used: f.used.value }));
    const calc = () => {
      const left = i.total - (Number(form.used.value) || 0), el = form.querySelector('.calc');
      el.textContent = left < 0 ? `เกินงบ ${baht(-left)} บาท` : `คงเหลือ ${baht(left)} บาท`; el.classList.toggle('over', left < 0);
    };
    form.addEventListener('input', calc); calc();
  }
  app.addEventListener('click', e => {
    const b = e.target.closest('button'), p = current();
    if (!b || !p || !pin) return;
    if ('add' in b.dataset) entryForm(p);
    else if (b.dataset.tx) entryForm(p, p.transactions.find(t => t.row === Number(b.dataset.tx)));
    else if (b.dataset.item) planForm(p.activities.flatMap(a => a.items).find(i => i.row === Number(b.dataset.item)));
  });
  window.BudgetEdit = {
    async reload() {
      reloadBtn.disabled = true;
      try { show(await post({ action: 'load' })); } catch (e) { document.getElementById('status').textContent = e.message; }
      finally { reloadBtn.disabled = false; }
    }
  };
})();
