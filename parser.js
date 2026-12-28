// แปลงข้อมูล CSV จาก Google Sheets เป็นโครงสร้างงบประมาณ (ใช้ได้ทั้งในเบราว์เซอร์และ Node)
(function (root) {
  function parseCSV(text) {
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (ch !== '\r') cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  // คืน null เมื่อช่องว่างหรือไม่ใช่ตัวเลข
  function num(v) {
    const s = String(v == null ? '' : v).replace(/[,\s฿]/g, '');
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
  }
  const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const sum = (list, f) => Math.round(list.reduce((t, x) => t + (f(x) || 0), 0) * 100) / 100;

  // ชีตแผนงบ (ลุ่มน้ำโขง): หลายกิจกรรมเรียงต่อกัน แต่ละกิจกรรมมีรายการค่าใช้จ่าย
  function parsePlan(rows, cfg) {
    // ชื่อโครงการคือข้อความในช่อง A ก่อนถึงกิจกรรมแรก
    const first = rows.findIndex(r => /^กิจกรรมที่/.test(clean(r[0])));
    const title = rows.slice(0, Math.max(first, 0)).map(r => clean(r[0])).find(Boolean) || '';
    const activities = []; let act = null, section = '', items = [], wide = false;
    const amounts = r => wide
      ? { qty: clean(r[2]), unit: num(r[3]), total: num(r[4]), used: num(r[5]) }
      : { qty: '', unit: null, total: num(r[2]), used: num(r[3]) };
    for (const [index, r] of rows.entries()) {
      const no = clean(r[0]), text = clean(r[1]);
      if (text === 'รายการ') { wide = clean(r[2]) === 'จำนวน'; continue; }
      if (!text) {
        const amount = num(r[4]);
        if (amount === null) continue;
        // แถวที่มีแต่ตัวเลข: มีรายการค้างอยู่ = แถวรวม, ไม่มี = หัวกิจกรรมใหม่
        if (items.length || /^รวม/.test(no)) { items = []; continue; }
        act = { no: String(activities.length + 1), name: no.replace(/^กิจกรรมที่\s*\d+\s*:?\s*/, '') || cfg.activities[activities.length] || 'กิจกรรมที่ ' + (activities.length + 1), budget: amount, items: [] };
        activities.push(act); section = '';
        continue;
      }
      if (!act) continue;
      if (!no && /^\d+\.\d+\s/.test(text)) { section = text; continue; }
      const a = amounts(r);
      if (a.total !== null) {
        const item = { row: index + 1, no, name: text, section, notes: [], qty: a.qty, unit: a.unit, total: a.total, used: a.used || 0 };
        act.items.push(item); items.push(item);
      } else if (no) {
        act.items.push({ no, name: text, section, notes: [], heading: true });
      } else if (act.items.length) act.items[act.items.length - 1].notes.push(text);
    }
    const warnings = [];
    for (const a of activities) {
      a.used = sum(a.items, i => i.used);
      const total = sum(a.items, i => i.total);
      if (total !== a.budget) warnings.push({ what: 'กิจกรรมที่ ' + a.no + ': ผลรวมรายการ', got: total, expected: a.budget });
    }
    return { title, budget: sum(activities, a => a.budget), used: sum(activities, a => a.used), activities, transactions: [], categories: [], warnings };
  }

  // ชีตทะเบียนคุมรายรับ-รายจ่าย
  function parseLedger(rows, cfg) {
    const cols = Object.keys(cfg.categories).map(Number);
    let budget = null, stated = null, activities = []; const transactions = [];
    for (const [index, r] of rows.entries()) {
      const text = clean(r[2]);
      if (budget === null) {
        // ยอดจัดสรรอยู่ที่หัวชีต หรือในแถว "ได้รับจัดสรรงบประมาณ"
        const m = (clean(r[0]) + ' ' + text).match(/ได้รับจัดสรร(?:งบประมาณ)?\s*([\d,.]+)/);
        if (m) stated = num(m[1]);
        if (!text.startsWith('ได้รับจัดสรรงบประมาณ')) continue;
        activities = cfg.activities.map(a => ({ col: a.col, no: a.no, name: a.name, group: a.group || '', budget: num(r[a.col]) || 0, used: num(r[a.col + 1]) || 0 }));
        budget = stated === null ? sum(activities, a => a.budget) : stated;
        continue;
      }
      if (/^รวม/.test(text)) break;
      const parts = cols.map(c => ({ col: c, name: cfg.categories[c], amount: num(r[c]) || 0 })).filter(p => p.amount);
      if (!parts.length) continue;
      const acts = activities.filter(a => num(r[a.col + 1]));
      transactions.push({ row: index + 1, raw: text, acts, date: clean(r[1]), name: text || 'ไม่ระบุรายการ', parts, total: sum(parts, p => p.amount) });
    }
    const used = sum(transactions, t => t.total);
    const categories = cols.map(c => ({ name: cfg.categories[c], amount: sum(transactions, t => sum(t.parts.filter(p => p.name === cfg.categories[c]), p => p.amount)) }));
    const warnings = [];
    const allocated = sum(activities, a => a.budget), actUsed = sum(activities, a => a.used);
    if (allocated !== budget) warnings.push({ what: 'ผลรวมงบรายกิจกรรม', got: allocated, expected: budget });
    if (actUsed !== used) warnings.push({ what: 'ยอดเบิกรายกิจกรรม', got: actUsed, expected: used });
    return { budget: budget || 0, used, activities, transactions, categories, warnings };
  }

  // data เป็นข้อความ CSV หรือแถวข้อมูลจาก Apps Script
  function parseProject(data, cfg) {
    const rows = typeof data === 'string' ? parseCSV(data) : data;
    const p = cfg.type === 'plan' ? parsePlan(rows, cfg) : parseLedger(rows, cfg);
    if (!p.budget) throw new Error('อ่านงบประมาณไม่ได้: ' + cfg.short);
    p.balance = Math.round((p.budget - p.used) * 100) / 100;
    return Object.assign({ cfg: p.title ? Object.assign({}, cfg, { name: p.title }) : cfg }, p);
  }
  root.BudgetParser = { parseCSV, num, parseProject };
  if (typeof module !== 'undefined') module.exports = root.BudgetParser;
})(typeof window !== 'undefined' ? window : globalThis);
