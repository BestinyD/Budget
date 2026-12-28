/**
 * @OnlyCurrentDoc
 * Apps Script สำหรับกรอกยอดเบิกจ่ายจากเว็บงบประมาณ
 * 1. เปิดชีตงบประมาณ > ส่วนขยาย > Apps Script > วางโค้ดนี้แทนของเดิม แล้วบันทึก
 * 2. การตั้งค่าโปรเจ็กต์ > คุณสมบัติของสคริปต์ > เพิ่ม ADMIN_PIN (อย่างน้อย 8 ตัว)
 * 3. การทำให้ใช้งานได้ > รายการใหม่ > เว็บแอป: ดำเนินการในฐานะ = ฉัน, ผู้มีสิทธิ์เข้าถึง = ทุกคน
 *    ถ้าแก้โค้ดภายหลัง: จัดการการทำให้ใช้งานได้ > แก้ไข > เวอร์ชันใหม่ (URL จะเหมือนเดิม)
 * 4. นำ URL ที่ลงท้ายด้วย /exec ไปใส่ที่ scriptUrl ใน config.js
 */
const VERSION = '2026-12-28-private';
const PLAN_GID = 0;
// คอลัมน์นับจาก A = 0 | cats: ประเภทค่าใช้จ่าย | total: รวมของแถวรายการ
// acts: คอลัมน์ "ได้รับจัดสรร" (ถัดไปคือ เบิก และ คงเหลือ) | balance: คงเหลือทั้งโครงการในแถวจัดสรรงบ
const LEDGERS = {
  1062123031: { cats: [3, 4, 5, 6], total: 7, acts: [8, 11, 14, 17], balance: [7, 20] },
  1251573078: { cats: [3, 4, 5, 6], total: 7, acts: [8, 11, 14, 17], balance: [7, 20] },
  425452128: { cats: [3, 4, 5, 6, 7], total: 8, acts: [9], balance: [8] }
};

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function sheet_(gid) {
  const ss = SpreadsheetApp.getActive();
  if (!ss) throw new Error('สคริปต์นี้ไม่ได้ผูกกับชีต กรุณาสร้างจากเมนู ส่วนขยาย > Apps Script ในชีตงบประมาณ');
  const sh = ss.getSheets().find(s => s.getSheetId() === Number(gid));
  if (!sh) throw new Error('ไม่พบชีตของโครงการนี้');
  return sh;
}
// ตัดเว้นวรรคและอักขระที่มองไม่เห็น และแปลงเลขไทยเป็นเลขอารบิก ก่อนเทียบรหัส
function pin_(v) {
  return String(v == null ? '' : v).normalize('NFKC').replace(/[\s\u200B-\u200F\u2060\uFEFF]/g, '')
    .replace(/[๐-๙]/g, d => String(d.charCodeAt(0) - 0x0E50));
}
// เลือกฟังก์ชันนี้แล้วกด "เรียกใช้" เพื่อตรวจการติดตั้ง และปลดล็อกเมื่อใส่รหัสผิดหลายครั้ง (ไม่แสดงรหัส)
function checkSetup() {
  const raw = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN'), pin = pin_(raw);
  if (!raw) Logger.log('❌ ไม่พบ ADMIN_PIN ในคุณสมบัติของสคริปต์');
  else if (pin.length < 8) Logger.log('❌ ADMIN_PIN มี ' + pin.length + ' ตัว ต้องมีอย่างน้อย 8 ตัว');
  else Logger.log('✅ ADMIN_PIN มี ' + pin.length + ' ตัว' + (raw === pin ? '' : ' (มีเว้นวรรคหรือเลขไทยปนอยู่ ระบบจัดการให้แล้ว)'));
  [PLAN_GID].concat(Object.keys(LEDGERS)).forEach(g => {
    try { Logger.log('✅ พบชีต ' + sheet_(g).getName()); } catch (err) { Logger.log('❌ gid ' + g + ': ' + err.message); }
  });
  CacheService.getScriptCache().remove('fails');
  Logger.log('ปลดล็อกการใส่รหัสแล้ว');
}
// ข้อมูลที่แสดงบนเว็บ อ่านผ่านสคริปต์ จึงตั้งชีตเป็นส่วนตัวได้ (ตัดคอลัมน์ว่างด้านขวาออก)
function data_() {
  const sheets = {};
  [PLAN_GID].concat(Object.keys(LEDGERS)).forEach(g => {
    sheets[g] = sheet_(g).getDataRange().getDisplayValues().map(r => r.slice(0, 24));
  });
  return sheets;
}
// ทุกคนดูตัวเลขได้ แต่ไม่ส่งลิงก์ชีต
function doGet() {
  try { return json_({ ok: true, version: VERSION, sheets: data_() }); }
  catch (err) { return json_({ ok: false, version: VERSION, error: String(err && err.message || err) }); }
}

// ทุกคำสั่งต้องส่งรหัส ADMIN_PIN มาด้วย
function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'คำขอไม่ถูกต้อง' }); }
  const pin = pin_(PropertiesService.getScriptProperties().getProperty('ADMIN_PIN'));
  if (pin.length < 8) return json_({ ok: false, error: 'ยังไม่ได้ตั้ง ADMIN_PIN อย่างน้อย 8 ตัวใน Apps Script' });
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    // กันการเดารหัส: ผิดครบ 10 ครั้ง ต้องรอ 10 นาที
    const cache = CacheService.getScriptCache(), fails = Number(cache.get('fails') || 0);
    if (fails >= 10) return json_({ ok: false, auth: true, error: 'ใส่รหัสผิดหลายครั้ง กรุณารอ 10 นาที' });
    if (pin_(b.pin) !== pin) {
      cache.put('fails', String(fails + 1), 600);
      return json_({ ok: false, auth: true, error: 'รหัสผ่านไม่ถูกต้อง' });
    }
    if (fails) cache.remove('fails');
    if (b.action === 'plan') savePlan_(b);
    else if (b.action === 'save') saveEntry_(b);
    else if (b.action === 'delete') deleteEntry_(b);
    else if (b.action !== 'load') throw new Error('ไม่รู้จักคำสั่ง');
    SpreadsheetApp.flush();
    // ส่งลิงก์ชีตเฉพาะผู้ที่ใส่รหัสถูก
    return json_({ ok: true, version: VERSION, sheets: data_(), sheetUrl: SpreadsheetApp.getActive().getUrl() });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

const text_ = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
const num_ = v => typeof v === 'number' ? v : (Number(String(v == null ? '' : v).replace(/[,\s]/g, '')) || 0);
const round_ = n => Math.round(n * 100) / 100;
function amount_(v) {
  const n = v === '' || v == null ? 0 : Number(v);
  if (!isFinite(n) || n < 0 || n > 1e9) throw new Error('จำนวนเงินไม่ถูกต้อง');
  return round_(n);
}
function grid_(sh) {
  const r = sh.getDataRange();
  return { v: r.getValues(), f: r.getFormulas() };
}
// ปรับยอดรวมเฉพาะช่องที่พิมพ์เป็นตัวเลขไว้ ช่องที่เป็นสูตรปล่อยให้คำนวณเอง
function fix_(sh, g, row, col, value) {
  if (g.f[row][col] || typeof g.v[row][col] !== 'number') return;
  sh.getRange(row + 1, col + 1).setValue(round_(value));
}
const CHANGED = 'ข้อมูลในชีตเปลี่ยนไปแล้ว กด "โหลดข้อมูลใหม่" แล้วลองอีกครั้ง';

// ลุ่มน้ำโขง: บันทึกยอดเบิกจ่ายสะสมของรายการ
function savePlan_(b) {
  const sh = sheet_(PLAN_GID), g = grid_(sh), v = g.v, row = Number(b.row) - 1, used = amount_(b.used);
  if (!v[row] || !text_(v[row][1]) || text_(v[row][1]) !== text_(b.match)) throw new Error(CHANGED);
  let wide = null;
  for (let i = row - 1; i >= 0 && wide === null; i--) if (text_(v[i][1]) === 'รายการ') wide = text_(v[i][2]) === 'จำนวน';
  const T = wide ? 4 : 2, U = T + 1, B = T + 2;
  if (typeof v[row][T] !== 'number') throw new Error('แถวนี้ไม่มีงบประมาณ');
  sh.getRange(row + 1, U + 1).setValue(used || '');
  v[row][U] = used;
  if (!g.f[row][B]) sh.getRange(row + 1, B + 1).setValue(round_(v[row][T] - used));

  // หาขอบเขตของชุดรายการนี้ แล้วปรับแถวรวม (หรือแถวหัวกิจกรรม ถ้าไม่มีแถวรวม)
  const isTotal = i => /^รวม/.test(text_(v[i][0])), isHead = i => /^กิจกรรมที่/.test(text_(v[i][0]));
  let start = row, end = row;
  while (start > 0 && !isTotal(start - 1) && !isHead(start - 1)) start--;
  while (end + 1 < v.length && !isTotal(end + 1) && !isHead(end + 1)) end++;
  let sumT = 0, sumU = 0;
  for (let i = start; i <= end; i++) {
    // หัวข้อย่อย เช่น "3.1 ..." มียอดรวมของตัวเอง ไม่นับซ้ำ
    if (!text_(v[i][1]) || (!text_(v[i][0]) && /^\d+\.\d+\s/.test(text_(v[i][1]))) || typeof v[i][T] !== 'number') continue;
    sumT += v[i][T]; sumU += num_(v[i][U]);
  }
  const sumRow = end + 1 < v.length && isTotal(end + 1) ? end + 1 : start - 1;
  if (sumRow >= 0) { fix_(sh, g, sumRow, U, sumU); fix_(sh, g, sumRow, B, sumT - sumU); }
}

// ทะเบียนคุม: หาแถวจัดสรรงบ และแถวรวม
function bounds_(v) {
  const top = v.findIndex(r => /^ได้รับจัดสรรงบประมาณ/.test(text_(r[2])));
  const end = v.findIndex((r, i) => i > top && /^รวม/.test(text_(r[2])));
  if (top < 0 || end < 0) throw new Error('ไม่พบแถวจัดสรรงบหรือแถวรวมในชีต');
  return { top: top, end: end };
}
function checkRow_(v, at, b) {
  const row = Number(b.row) - 1;
  if (!(row > at.top && row < at.end) || text_(v[row][2]) !== text_(b.match)) throw new Error(CHANGED);
  return row;
}
function saveEntry_(b) {
  const L = LEDGERS[b.gid];
  if (!L) throw new Error('ไม่พบโครงการ');
  const sh = sheet_(b.gid), g = grid_(sh), v = g.v, at = bounds_(v);
  const name = text_(b.name), act = Number(b.act);
  if (!name || name.length > 1000) throw new Error('กรุณากรอกรายการ');
  if (/^(ได้รับจัดสรรงบประมาณ|รวม)/.test(name)) throw new Error('ชื่อรายการห้ามขึ้นต้นด้วย "รวม" หรือ "ได้รับจัดสรรงบประมาณ"');
  if (L.acts.indexOf(act) < 0) throw new Error('กรุณาเลือกกิจกรรม');
  const amounts = L.cats.map(c => amount_((b.amounts || {})[c]));
  const total = round_(amounts.reduce((t, n) => t + n, 0));
  if (!total) throw new Error('กรุณากรอกจำนวนเงิน');
  const m = String(b.date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (b.date && !m) throw new Error('วันที่ไม่ถูกต้อง');

  let row;
  if (b.row) row = checkRow_(v, at, b);
  else {
    if (!m) throw new Error('กรุณาเลือกวันที่');
    // ใช้แถวว่างแรกหลังรายการสุดท้าย
    const filled = i => text_(v[i][1]) || text_(v[i][2]) || L.cats.some(c => num_(v[i][c])) || L.acts.some(a => num_(v[i][a + 1]));
    let last = at.top;
    for (let i = at.top + 1; i < at.end; i++) if (filled(i)) last = i;
    row = last + 1;
    if (row >= at.end) {
      if (last === at.top) throw new Error('ไม่มีแถวว่างในชีต กรุณาแทรกแถวเหนือแถวรวม');
      // แถวเต็ม: แทรกก่อนรายการสุดท้าย เพื่อให้สูตรรวมขยายช่วงตาม แล้วย้ายรายการสุดท้ายขึ้นไป
      sh.insertRowBefore(last + 1);
      const width = sh.getLastColumn();
      sh.getRange(last + 2, 1, 1, width).copyTo(sh.getRange(last + 1, 1, 1, width));
      row = last + 1;
      if (num_(v[last][0])) sh.getRange(row + 1, 1).setValue(num_(v[last][0]) + 1);
      clearInputs_(sh, L, row);
    }
  }
  if (m) {
    // ชีตนี้พิมพ์ปี พ.ศ. สองหลัก (69) ซึ่ง Google เก็บเป็น 1969 จึงบันทึกแบบเดียวกันให้แสดงผลตรงกัน
    const year = Number(m[1]) + 543 - 600;
    sh.getRange(row + 1, 2).setValue(Utilities.parseDate(year + '-' + m[2] + '-' + m[3], SpreadsheetApp.getActive().getSpreadsheetTimeZone(), 'yyyy-MM-dd')).setNumberFormat('d mmm yy');
  }
  // ใส่ ' นำหน้าเมื่อข้อความอาจถูกอ่านเป็นสูตร
  sh.getRange(row + 1, 3).setValue(/^[=+\-@']/.test(name) ? "'" + name : name);
  L.cats.forEach((c, i) => sh.getRange(row + 1, c + 1).setValue(amounts[i] || ''));
  L.acts.forEach(a => {
    const cell = sh.getRange(row + 1, a + 2);
    if (a === act) cell.setValue(total);
    else if (b.row && num_(v[row][a + 1])) cell.setValue('');
  });
  const totalCell = sh.getRange(row + 1, L.total + 1);
  if (!totalCell.getFormula()) totalCell.setValue(total);
  totals_(sh, L);
}
function clearInputs_(sh, L, row) {
  [1, 2].concat(L.cats, L.acts.map(a => a + 1)).forEach(c => sh.getRange(row + 1, c + 1).setValue(''));
  const cell = sh.getRange(row + 1, L.total + 1);
  if (!cell.getFormula()) cell.setValue('');
}
// ล้างข้อมูลในแถวโดยไม่ลบแถว สูตรในชีตจึงไม่เสีย
function deleteEntry_(b) {
  const L = LEDGERS[b.gid];
  if (!L) throw new Error('ไม่พบโครงการ');
  const sh = sheet_(b.gid), v = grid_(sh).v;
  clearInputs_(sh, L, checkRow_(v, bounds_(v), b));
  totals_(sh, L);
}
function totals_(sh, L) {
  SpreadsheetApp.flush();
  const g = grid_(sh), v = g.v, at = bounds_(v);
  const sum = c => { let t = 0; for (let i = at.top + 1; i < at.end; i++) t += num_(v[i][c]); return t; };
  let budget = 0;
  const spent = L.cats.reduce((t, c) => t + sum(c), 0);
  L.acts.forEach(a => {
    const got = num_(v[at.top][a]), used = sum(a + 1);
    budget += got;
    fix_(sh, g, at.top, a + 1, used);
    fix_(sh, g, at.top, a + 2, got - used);
    fix_(sh, g, at.end, a + 1, used);
  });
  L.balance.forEach(c => fix_(sh, g, at.top, c, budget - spent));
  L.cats.forEach(c => fix_(sh, g, at.end, c, sum(c)));
  fix_(sh, g, at.end, L.total, spent);
}
