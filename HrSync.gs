/**
 * ทางเข้าของระบบ hrsupport → ตารางรอบเงินเดือน (แท็บที่ Round.gs สร้าง)
 *
 * hrsupport ไม่มี service account ของ Google Cloud (บริษัทไม่มี) จึงคุยกับชีตผ่านเว็บแอปของโปรเจกต์นี้แทน
 * Code.gs ส่งต่อคำขอที่มี {hrsync: true} มาที่ hsHandle_() · ต้องมีรหัสลับตรงกับ Script property HR_SYNC_SECRET
 *
 * read   อ่านทุกแท็บของรอบ + รายชื่อ/แผนก/งานเสริมจากไฟล์ข้อมูลพนักงาน (ใช้ rdReadSource_ ของ Round.gs)
 * write  เติมชั่วโมงลงแท็บ ชม. **เฉพาะช่องที่ยังว่าง** + ใส่โน้ตเวลาสแกน
 *        ช่องที่ทีมกรอกไว้แล้วไม่ถูกแตะเลย (คืนรายการกลับไปให้ hrsupport รายงานแทน)
 *        โน้ตเขียนทับได้เฉพาะโน้ตที่ระบบเขียนเอง (ขึ้นต้น "Log scan" หรือ "สแกนครั้งเดียว") · โน้ตที่คนเขียนไม่แตะ
 *
 * ตั้งค่าครั้งแรก (ทำในโปรเจกต์ Apps Script ของชีตที่ใช้จริง):
 *   1. Project Settings → Script properties → เพิ่ม HR_SYNC_SECRET = รหัสเดียวกับ HR_SHEET_SECRET ใน .env ของ hrsupport
 *   2. Deploy → New deployment → Web app · Execute as: Me · Who has access: Anyone
 *      แล้วเอา URL ที่ลงท้าย /exec ไปใส่ HR_SHEET_URL ใน .env ของ hrsupport
 *   (ไฟล์นี้พึ่ง Round.gs · ไม่พึ่งฟังก์ชันอื่นใน Code.gs นอกจากจุดส่งต่อใน doPost)
 */

const HS = {
  SYSTEM_NOTE: /^(Log scan|สแกนครั้งเดียว)/,   // โน้ตที่ระบบเขียนเอง เขียนทับได้
  MAX_CELLS: 5000
};

function hsHandle_(body) {
  const secret = PropertiesService.getScriptProperties().getProperty('HR_SYNC_SECRET');
  if (!secret) return { ok: false, error: 'ชีตยังไม่ได้ตั้ง Script property HR_SYNC_SECRET' };
  if (String(body.secret || '') !== secret) return { ok: false, error: 'รหัสลับไม่ตรงกับที่ตั้งไว้ในชีต' };
  const key = String(body.key || '');
  if (!/^25\d\d-(0[1-9]|1[0-2])$/.test(key)) return { ok: false, error: 'รอบต้องเป็นปี พ.ศ.-เดือน เช่น 2569-11' };
  try {
    if (body.action === 'read') return hsRead_(key);
    if (body.action === 'write') return hsWrite_(key, body.cells || []);
    return { ok: false, error: 'ไม่รู้จักคำสั่ง ' + body.action };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

/* ================= อ่าน ================= */

function hsRead_(key) {
  const p = rdPeriod_(key);
  const src = rdReadSource_(p);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tabs = {};
  RD.TABS.forEach(t => {
    const sh = ss.getSheetByName(t.prefix + key);
    tabs[t.kind] = sh ? hsReadTab_(sh, t.kind === 'hours') : null;
  });
  const book = SpreadsheetApp.openById(RD.EMP_FILE_ID);
  return {
    ok: true, key: key, start: p.start, end: p.end, label: p.label,
    emps: src.emps.map(e => ({ code: e.code, name: e.name, nick: e.nick, dept: e.dept, pay: e.pay,
                                rate: e.rate, deduct: e.deduct, vacation: e.vacation,
                                duty: e.duty, from: e.from, to: e.to, work: e.work, off: e.off })),
    depts: hsTimes_(book, 'แผนก'),
    duties: hsTimes_(book, 'งานเสริม'),
    tabs: tabs,
    warnings: (src.noPay.length ? ['ยังไม่มีประเภทจ้าง: ' + src.noPay.join(', ')] : [])
      .concat(src.badDuty.length ? ['งานเสริมสะกดไม่ตรง: ' + src.badDuty.join(', ')] : [])
  };
}

/** แท็บหนึ่งของรอบ → หัว · วันที่ (yyyy-MM-dd) · แถวคน (ค่าที่แสดงบนจอ + โน้ตถ้าขอ) */
function hsReadTab_(sh, withNotes) {
  const head = rdHeadOf_(sh);
  const nHead = head.length;
  const lastCol = sh.getLastColumn();
  const row2 = sh.getRange(2, 1, 1, lastCol).getValues()[0];
  const tz = sh.getParent().getSpreadsheetTimeZone();
  const dates = [];
  for (let c = nHead; c < lastCol && row2[c] instanceof Date; c++) {
    dates.push(Utilities.formatDate(row2[c], tz, 'yyyy-MM-dd'));
  }
  const last = sh.getLastRow();
  const rows = [];
  if (last >= RD.FIRST_ROW && dates.length) {
    const n = last - RD.FIRST_ROW + 1;
    const range = sh.getRange(RD.FIRST_ROW, 1, n, nHead + dates.length);
    const vals = range.getDisplayValues();
    const notes = withNotes ? range.getNotes() : null;
    vals.forEach((r, i) => {
      const code = String(r[0]).trim();
      if (!code) return;
      const person = {};
      head.forEach((h, j) => { person[h] = r[j]; });
      rows.push({ row: RD.FIRST_ROW + i, code: code, person: person, cells: r.slice(nHead),
                  notes: notes ? notes[i].slice(nHead) : undefined });
    });
  }
  return { name: sh.getName(), head: head, dates: dates, rows: rows };
}

/** แท็บแผนก/งานเสริม → { ชื่อ: { start: 'HH:mm', hours, break } } (ช่องเวลาว่าง = start '') */
function hsTimes_(book, name) {
  const sh = book.getSheetByName(name);
  if (!sh) throw new Error('ไฟล์ข้อมูลพนักงานไม่มีแท็บ "' + name + '"');
  const v = sh.getDataRange().getDisplayValues();
  const out = {};
  v.slice(1).forEach(r => {
    const k = String(r[0]).trim();
    if (!k) return;
    out[k] = { start: String(r[1] || '').trim(), hours: Number(r[2]) || 0, break: Number(r[3]) || 0 };
  });
  return out;
}

/* ================= เขียน ================= */

/**
 * cells: [{code, date: 'yyyy-MM-dd', value: number|null, note: string|null}]
 * อ่านแท็บสดตอนเริ่มเขียน แล้วตัดสินทีละช่องจากค่าที่อยู่ในชีตตอนนั้น ไม่ใช่จากที่ hrsupport เห็นตอนตรวจ
 */
function hsWrite_(key, cells) {
  if (!Array.isArray(cells) || cells.length > HS.MAX_CELLS) return { ok: false, error: 'จำนวนช่องที่ส่งมาไม่ถูกต้อง' };
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(RD.TABS[0].prefix + key);
  if (!sh) return { ok: false, error: 'ไม่พบแท็บ ' + RD.TABS[0].prefix + key + ' — สร้างตารางรอบก่อน' };
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);   // กดเขียนซ้อนกันสองเครื่อง = รอคิว ไม่เขียนทับกันเอง
  try {
    const tab = hsReadTab_(sh, true);
    const nHead = tab.head.length;
    const rowOf = {}, colOf = {};
    tab.rows.forEach((r, i) => { rowOf[r.code] = i; });
    tab.dates.forEach((d, j) => { colOf[d] = j; });
    const out = { ok: true, filled: 0, noted: 0, kept: [], missing: [] };
    cells.forEach(c => {
      const i = rowOf[String(c.code)], j = colOf[String(c.date)];
      if (i === undefined || j === undefined) { out.missing.push(c.code + ' ' + c.date); return; }
      const r = tab.rows[i];
      const range = sh.getRange(r.row, nHead + 1 + j);
      if (c.value !== null && c.value !== undefined) {
        const cur = String(r.cells[j]).trim();
        if (cur === '') { range.setValue(Number(c.value)); out.filled++; }
        else if (cur !== String(c.value)) out.kept.push({ code: c.code, date: c.date, sheet: cur, scan: c.value });
      }
      if (c.note) {
        const curNote = String(r.notes[j] || '');
        if (curNote === '' || HS.SYSTEM_NOTE.test(curNote)) {
          if (curNote !== c.note) { range.setNote(c.note); out.noted++; }
        }
      }
    });
    SpreadsheetApp.flush();
    return out;
  } finally {
    lock.releaseLock();
  }
}
