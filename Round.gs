/**
 * ตารางรอบเงินเดือนให้ทีมกรอก แล้ว hrsupport ดึงไปคำนวณเวลาทำงาน + ค่าจ้าง
 *
 * เมนู "รอบเงินเดือน" สร้าง 4 แท็บต่อรอบ (ตัวอย่างรอบ 2569-11):
 *   ชม. 2569-11       ชั่วโมงทำงานต่อวัน ไม่รวมพัก (8 = เต็มวัน) หรือคำลา/หยุด · ทุกคน
 *   วันหยุด 2569-11   ชั่วโมงที่มาทำงานวันหยุด (อนุมัติแล้ว) · เฉพาะรายเดือน (รายวันไม่มีวันหยุด มาวันไหน = วันทำงานปกติ)
 *   OT 2569-11        ชั่วโมง OT ที่อนุมัติแล้ว (เอกสารอนุมัติอยู่นอกระบบ) · ทุกคน
 *   ปุ๋ย-IPM 2569-11  งานเสริมของวันนั้น เลือกจากรายการ · ทุกคน
 * ประวัติแท็บวันหยุด: เดิมแยก → 3 ธ.ค. 2569 รวมเข้าแท็บ ชม. เป็น "8 วันหยุด" → 4 ธ.ค. 2569 ที่ประชุมให้แยกกลับ
 * (คนกรอกหาคนที่มาวันหยุดในแท็บรวมยาก และคำว่า "หยุด" กับ "8 วันหยุด" สับสนกันง่าย)
 * วันหยุดที่มาทำงานจึงกรอกในแท็บวันหยุดเท่านั้น ช่องวันนั้นในแท็บ ชม. ปล่อยว่าง
 *
 * รายชื่อ แผนก ประเภทจ้าง และรายการงานเสริม อ่านจากไฟล์ "ข้อมูลพนักงาน KAMBIS" (แชร์ให้ HR เท่านั้น)
 * แท็บที่สร้างมีแค่ รหัส · ชื่อ · แผนก · ชื่อเล่น · ประเภทจ้าง (รายวัน/รายเดือน) ไม่มีอัตราค่าจ้าง
 *
 * กติกาสำคัญ: **สร้างครั้งเดียว ไม่ล้าง** ต่างจากแท็บ "รอบ xxxx" ของบอตที่ลบแล้วสร้างใหม่จากบันทึกเวร
 * แท็บพวกนี้คือตัวข้อมูลจริงที่คนพิมพ์ลงไปเอง กดซ้ำ = เพิ่มเฉพาะคนที่ยังไม่มีแถว ช่องที่กรอกไว้ไม่ถูกแตะ
 *
 * ไฟล์นี้ไม่พึ่งฟังก์ชันใน Code.gs (ชื่อทุกอย่างขึ้นต้น RD / rd) เลิกใช้บอตแล้วไฟล์นี้ยังทำงานได้
 * Code.gs แค่เรียก addRoundMenu_() ใน onOpen
 */

const RD = {
  EMP_FILE_ID: '1setFoJzCsWxmVJxO2i1FS2dGEMX4u_sF5oefKKrWAoY',   // ข้อมูลพนักงาน KAMBIS
  // ทดสอบกับรอบเดิม 26–25 ก่อน · เทสผ่านแล้วเปลี่ยนเป็น 25 (รอบ 25–24) พร้อม hrsupport (to-do-list.md หมวด 4)
  CUT_DAY: 26,
  // คอลัมน์ข้อมูลคนหน้าวันที่ · ความกว้างคู่กัน · ค่าจาก rdPersonCell_()
  // ประเภทจ้างเพิ่ม 4 ธ.ค. 2569 (คนกรอกต้องรู้ว่าแถวไหนรายวัน/รายเดือน) — แท็บที่สร้างก่อนนั้นมี 4 คอลัมน์
  // rdEnsureTab_ อ่านหัวของแท็บจริงทุกครั้ง แท็บเก่าจึงยังเพิ่มคนได้โดยไม่เขียนทับช่องวันแรก
  HEAD: ['รหัส', 'ชื่อ - สกุล', 'แผนก', 'ชื่อเล่น', 'ประเภทจ้าง'],
  // ความกว้างตามชื่อหัว (แท็บแต่ละชนิดเรียงหัวไม่เหมือนกันได้ ดู t.head)
  HEAD_WIDTH: { 'รหัส': 70, 'ชื่อ - สกุล': 190, 'แผนก': 90, 'ชื่อเล่น': 80, 'ประเภทจ้าง': 80, 'งานเสริม': 110 },
  // หัวคอลัมน์ที่ต้องมีในแท็บพนักงานของไฟล์ข้อมูลพนักงาน (หาจากชื่อ ลำดับไม่สำคัญ)
  // งานเสริม เพิ่ม 4 ธ.ค. 2569 · หลายงานคั่นด้วยจุลภาค · ว่าง = ไม่มี
  EMP_COLS: ['รหัส', 'ชื่อ - สกุล', 'ชื่อเล่น', 'แผนก', 'วันเริ่มงาน', 'วันที่ออก', 'งานเสริม'],
  FIRST_ROW: 4,             // แถว 1 หัวเรื่อง · 2 หัวตาราง+วันที่ · 3 ชื่อวัน · 4 เป็นต้นไป = คน
  RULE_ROWS: 400,           // validation คลุมถึงแถวนี้ คนที่เพิ่มทีหลังได้กติกาเดียวกัน
  LEAVE_WORDS: ['หยุด', 'ขาดงาน', 'ลาป่วย', 'ลากิจ', 'ลาพักร้อน', 'ลาคลอด',
                'ลาป่วยครึ่งวัน', 'ลากิจครึ่งวัน', 'ลาพักร้อนครึ่งวัน'],
  // ต่อท้ายตัวเลขชั่วโมงได้ เช่น "4 ลาป่วยครึ่งวัน" · "8 ลืมสแกนออก"
  SUFFIX_WORDS: ['ลาป่วยครึ่งวัน', 'ลากิจครึ่งวัน', 'ลาพักร้อนครึ่งวัน', 'ลืมสแกนเข้า', 'ลืมสแกนออก'],
  TABS: [
    { kind: 'hours', prefix: 'ชม. ', title: 'ชั่วโมงทำงาน (ไม่รวมพัก)', color: '#4A86E8',
      help: 'ใส่ชั่วโมงที่ทำงาน ไม่รวมพัก เช่น 8 = เต็มวัน · 4 = ครึ่งวัน\n' +
            'หรือเลือกคำ: หยุด · ขาดงาน · ลาป่วย · ลากิจ · ลาพักร้อน · ลาคลอด · ลา…ครึ่งวัน\n' +
            'ทำครึ่งวันลาครึ่งวัน: "4 ลาป่วยครึ่งวัน" · ลืมสแกน: "8 ลืมสแกนออก"\n' +
            'มาทำงานวันหยุด (รายเดือน) ไม่ต้องกรอกที่นี่ ไปกรอกที่แท็บ วันหยุด\n' +
            'ช่องว่าง = ไม่มีงาน (รายวันที่สแกนครบ ระบบยังนับให้) · วิธีกรอกเต็มอยู่ที่แท็บ วิธีกรอก' },
    { kind: 'holiday', prefix: 'วันหยุด ', title: 'มาทำงานวันหยุด (ชั่วโมง) · เฉพาะรายเดือน', color: '#CC4125',
      monthlyOnly: true,
      help: 'ใส่ชั่วโมงที่มาทำงานในวันหยุดที่อนุมัติแล้ว เช่น 8 = เต็มวัน · 4 = ครึ่งวัน\n' +
            'มีแต่พนักงานรายเดือน (รายวันไม่มีวันหยุด มาวันไหนกรอกในแท็บ ชม. ตามปกติ)\n' +
            'วันที่กรอกที่นี่ ไม่ต้องกรอกในแท็บ ชม. ซ้ำ · OT ของวันหยุดยังกรอกในแท็บ OT' },
    { kind: 'ot', prefix: 'OT ', title: 'OT ที่อนุมัติแล้ว (ชั่วโมง)', color: '#E69138', total: true,
      help: 'ใส่เฉพาะชั่วโมง OT ที่มีเอกสารอนุมัติแล้ว · ระบบจ่ายตามตัวเลขนี้ ไม่ใช่ตามเวลาสแกน' },
    // มีแต่คนที่แท็บพนักงานระบุงานเสริมไว้ (ผู้ใช้ขอ 4 ธ.ค. 2569 — ทั้งบริษัทเลื่อนหาไม่กี่คนที่ทำงานเสริมยาก)
    { kind: 'duty', prefix: 'ปุ๋ย-IPM ', title: 'งานเสริม (ผสมปุ๋ย · ฉีด IPM)', color: '#6AA84F',
      dutyOnly: true, head: ['รหัส', 'ชื่อ - สกุล', 'แผนก', 'งานเสริม', 'ชื่อเล่น', 'ประเภทจ้าง'],   // งานเสริมต่อจากแผนก (ผู้ใช้ขอ 4 ธ.ค. 2569)
      help: 'มีแต่คนที่ระบุงานเสริมไว้ในแท็บพนักงานของไฟล์ข้อมูลพนักงาน (ใครยังไม่มี ให้ HR เติมแล้วกดรีเฟรชรายชื่อ)\n' +
            'เลือกงานเสริมในวันที่คนนั้นมาทำ เวลาเริ่มงานของวันนั้นจะใช้ของงานเสริมแทนของแผนก\n' +
            'คอลัมน์พื้นเขียว = วันพุธ/พฤหัส (วันฉีด IPM)' }
  ]
};

const RD_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const RD_DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

/* ================= เมนู ================= */

function addRoundMenu_() {
  SpreadsheetApp.getUi().createMenu('รอบเงินเดือน')
    .addItem('สร้างตารางรอบปัจจุบัน', 'rdBuildCurrent')
    .addItem('สร้างตารางรอบถัดไป', 'rdBuildNext')
    .addItem('สร้างตารางรอบที่เลือก…', 'rdBuildAsk')
    .addSeparator()
    .addItem('รีเฟรชรายชื่อ (ข้อมูลที่กรอกไม่หาย)', 'rdRefreshActive')
    .addToUi();
}

/**
 * รีเฟรชรอบของแท็บที่เปิดอยู่ (เปิดแท็บอื่นอยู่ = รอบปัจจุบัน) จากไฟล์ข้อมูลพนักงาน
 * แตะได้แค่: คอลัมน์ข้อมูลคน (ชื่อ · แผนก · ชื่อเล่น · ประเภทจ้าง) ของแถวที่รหัสตรงกัน · ต่อท้ายคนใหม่ · สร้างแท็บที่ขาด
 * **ไม่แตะช่องวันที่เลยสักช่อง และไม่ลบแถว** คนที่หายจากรายชื่อแค่ถูกรายงาน (แถวนั้นอาจมีชั่วโมงที่ต้องจ่ายอยู่)
 * มีเมนูนี้เพราะคนกรอกกลัวกดสร้างซ้ำแล้วข้อมูลหาย (4 ธ.ค. 2569) — ชื่อเมนูกับกล่องยืนยันจึงบอกตรง ๆ ว่าไม่หาย
 */
function rdRefreshActive() {
  const ui = SpreadsheetApp.getUi();
  const m = SpreadsheetApp.getActiveSheet().getName().match(/(25\d\d-(0[1-9]|1[0-2]))$/);
  const key = m && RD.TABS.some(t => SpreadsheetApp.getActiveSheet().getName() === t.prefix + m[1])
    ? m[1] : rdKeyOf_(new Date());
  const p = rdPeriod_(key);
  const ok = ui.alert('รีเฟรชรายชื่อ รอบ ' + p.label,
    'ระบบจะทำ 3 อย่าง:\n' +
    '• แก้ชื่อ แผนก ชื่อเล่น ประเภทจ้าง ให้ตรงกับไฟล์ข้อมูลพนักงาน\n' +
    '• เพิ่มพนักงานใหม่ต่อท้ายตาราง\n' +
    '• สร้างแท็บของรอบนี้ที่ยังไม่มี\n\n' +
    'ชั่วโมง OT วันหยุด งานเสริม ที่กรอกไว้ จะไม่ถูกแตะเลย และไม่มีแถวไหนถูกลบ\n\nทำต่อไหม?',
    ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;

  const src = rdReadSource_(p);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const byCode = {};
  src.emps.forEach(e => { byCode[e.code] = e; });
  const lines = [];
  RD.TABS.forEach(t => {
    const people = rdPeopleFor_(t, src.emps);
    const r = rdEnsureTab_(ss, t, p, people, src.duties);
    const s = r.created ? { changed: [], gone: [] } : rdSyncPeople_(ss.getSheetByName(r.name), byCode, people);
    const bits = [];
    if (r.created) bits.push('สร้างใหม่ ' + r.added + ' คน');
    else if (r.added) bits.push('เพิ่มคนใหม่ ' + r.added + ' คน');
    if (s.changed.length) bits.push('แก้ข้อมูลคน ' + s.changed.length + ' แถว (' + s.changed.join(', ') + ')');
    if (s.gone.length) bits.push('ไม่อยู่ในรายชื่อ' + (t.dutyOnly ? ' (หรือไม่ได้ระบุงานเสริมแล้ว)' : (t.monthlyOnly ? ' (หรือไม่ใช่รายเดือนแล้ว)' : '')) + ' แต่ยังเก็บแถวไว้: ' + s.gone.join(', '));
    lines.push(r.name + ': ' + (bits.length ? bits.join(' · ') : 'ตรงกับไฟล์ข้อมูลพนักงานแล้ว ไม่ได้แตะ'));
  });
  if (src.badDuty.length) {
    lines.push('', 'งานเสริมในแท็บพนักงานที่ไม่มีในแท็บงานเสริม (ไม่ถูกนับ แก้ชื่อให้ตรงก่อน): ' + src.badDuty.join(', '));
  }
  if (src.noPay.length) {
    lines.push('', 'ยังไม่มีประเภทจ้างในแท็บค่าจ้างของไฟล์ข้อมูลพนักงาน (คิดเงินไม่ได้จนกว่าจะเติม): ' +
      src.noPay.join(', '));
  }
  ui.alert('รีเฟรชเสร็จ · รอบ ' + p.label, lines.join('\n'), ui.ButtonSet.OK);
}

/** แก้คอลัมน์ข้อมูลคน (ยกเว้นรหัส) ของแถวที่มีอยู่ให้ตรงกับไฟล์ข้อมูลพนักงาน · อ่าน/เขียนแค่คอลัมน์ 1..nHead */
function rdSyncPeople_(sh, byCode, people) {
  const belong = {};
  people.forEach(e => { belong[e.code] = true; });
  const head = rdHeadOf_(sh);
  const last = sh.getLastRow();
  const out = { changed: [], gone: [] };
  if (last < RD.FIRST_ROW) return out;
  const range = sh.getRange(RD.FIRST_ROW, 1, last - RD.FIRST_ROW + 1, head.length);
  const rows = range.getValues();
  let dirty = false;
  rows.forEach(row => {
    const code = String(row[0]).trim();
    if (!code) return;
    const e = byCode[code];
    if (!belong[code]) out.gone.push(code);   // แถวยังอยู่ แต่ไม่ควรอยู่แท็บนี้แล้ว · รายงานอย่างเดียว
    if (!e) return;
    let diff = false;
    head.forEach((h, i) => {
      if (i === 0) return;
      const want = rdPersonCell_(e, h);
      if (String(row[i]).trim() !== want) { row[i] = want; diff = true; }
    });
    if (diff) { out.changed.push(code); dirty = true; }
  });
  if (dirty) range.setValues(rows);   // รหัสเขียนค่าเดิมกลับ คอลัมน์ A ตั้งเป็นข้อความไว้แล้ว 013 จึงไม่กลายเป็น 13
  return out;
}

function rdBuildCurrent() { rdBuild_(rdKeyOf_(new Date())); }
function rdBuildNext() { rdBuild_(rdShiftKey_(rdKeyOf_(new Date()), 1)); }

function rdBuildAsk() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('สร้างตารางรอบที่เลือก',
    'พิมพ์ปี พ.ศ.-เดือน ของเดือนที่รอบสิ้นสุด เช่น 2569-11 = ' + rdPeriod_('2569-11').label,
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const key = r.getResponseText().trim();
  if (!/^25\d\d-(0[1-9]|1[0-2])$/.test(key)) {
    ui.alert('รูปแบบไม่ถูก ต้องเป็นปี พ.ศ.-เดือน สองหลัก เช่น 2569-11');
    return;
  }
  rdBuild_(key);
}

/* ================= สร้างตาราง ================= */

function rdBuild_(key) {
  const p = rdPeriod_(key);
  const src = rdReadSource_(p);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const lines = [];
  RD.TABS.forEach(t => {
    const people = rdPeopleFor_(t, src.emps);
    const r = rdEnsureTab_(ss, t, p, people, src.duties);
    lines.push(r.name + ': ' + (r.created ? 'สร้างใหม่ ' + r.added + ' คน'
      : (r.added ? 'เพิ่มคนใหม่ ' + r.added + ' คน' : 'มีครบแล้ว ไม่ได้แตะ')));
  });
  if (src.badDuty.length) {
    lines.push('', 'งานเสริมในแท็บพนักงานที่ไม่มีในแท็บงานเสริม (ไม่ถูกนับ แก้ชื่อให้ตรงก่อน): ' + src.badDuty.join(', '));
  }
  if (src.noPay.length) {
    lines.push('', 'ยังไม่มีประเภทจ้างในแท็บค่าจ้างของไฟล์ข้อมูลพนักงาน (คิดเงินไม่ได้จนกว่าจะเติม): ' +
      src.noPay.join(', '));
  }
  ss.setActiveSheet(ss.getSheetByName(RD.TABS[0].prefix + key));
  SpreadsheetApp.getUi().alert('ตารางรอบ ' + p.label, lines.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
}

/** สร้างแท็บถ้ายังไม่มี แล้วต่อท้ายคนที่ยังไม่มีแถว · ไม่เคยลบหรือเขียนทับช่องที่มีอยู่ */
function rdEnsureTab_(ss, t, p, people, duties) {
  const name = t.prefix + p.key;
  let sh = ss.getSheetByName(name);
  const created = !sh;
  if (created) {
    // วางต่อจากแท็บก่อนหน้าใน RD.TABS ของรอบเดียวกัน (แท็บวันหยุดที่เพิ่มทีหลังจึงอยู่ถัดจาก ชม. ไม่ใช่ท้ายสุด)
    const i = RD.TABS.indexOf(t);
    const prev = i > 0 ? ss.getSheetByName(RD.TABS[i - 1].prefix + p.key) : null;
    sh = ss.insertSheet(name, prev ? prev.getIndex() : ss.getNumSheets());
    rdLayout_(sh, t, p, duties);
  }
  const head = rdHeadOf_(sh);
  const nHead = head.length;
  const last = sh.getLastRow();
  const have = {};
  if (last >= RD.FIRST_ROW) {
    sh.getRange(RD.FIRST_ROW, 1, last - RD.FIRST_ROW + 1, 1).getValues()
      .forEach(r => { const c = String(r[0]).trim(); if (c) have[c] = true; });
  }
  const fresh = people.filter(e => !have[e.code]);
  if (fresh.length) {
    const row0 = Math.max(last + 1, RD.FIRST_ROW);
    sh.getRange(row0, 1, fresh.length, 1).setNumberFormat('@');   // 013 ต้องไม่กลายเป็น 13
    sh.getRange(row0, 1, fresh.length, nHead).setValues(fresh.map(e => head.map(h => rdPersonCell_(e, h))));
    if (t.total) {
      const first = rdCol_(nHead + 1), lastCol = rdCol_(nHead + p.dates.length);
      sh.getRange(row0, nHead + p.dates.length + 1, fresh.length, 1)
        .setFormulas(fresh.map((_, i) => ['=SUM(' + first + (row0 + i) + ':' + lastCol + (row0 + i) + ')']));
    }
  }
  return { name: name, created: created, added: fresh.length };
}

/** หัวคอลัมน์ข้อมูลคนของแท็บนี้ = ช่องในแถว 2 ก่อนช่องวันที่ช่องแรก (แท็บเก่ามี 4 · ใหม่มี 5) */
function rdHeadOf_(sh) {
  const row = sh.getRange(2, 1, 1, Math.min(sh.getLastColumn(), RD.HEAD.length + 4)).getValues()[0];
  const head = [];
  for (const v of row) {
    if (v instanceof Date || String(v).trim() === '') break;
    head.push(String(v).trim());
  }
  if (!head.length || head[0] !== RD.HEAD[0]) throw new Error('แท็บ ' + sh.getName() + ' แถว 2 ไม่ได้ขึ้นต้นด้วย "รหัส"');
  return head;
}

/** ค่าของคนหนึ่งในคอลัมน์ตามชื่อหัว · หัวที่ไม่รู้จัก = ว่าง (ไม่เดา) */
function rdPersonCell_(e, h) {
  return ({ 'รหัส': e.code, 'ชื่อ - สกุล': e.name, 'แผนก': e.dept, 'ชื่อเล่น': e.nick, 'ประเภทจ้าง': e.pay,
            'งานเสริม': (e.duty || []).join(', ') })[h] || '';
}

/** คนที่ต้องมีแถวในแท็บนี้ · วันหยุด = รายเดือน · ปุ๋ย-IPM = มีงานเสริม · ที่เหลือ = ทุกคน */
function rdPeopleFor_(t, emps) {
  return emps.filter(e => (!t.monthlyOnly || e.pay === 'รายเดือน') && (!t.dutyOnly || e.duty.length > 0));
}

/** หัวคอลัมน์ข้อมูลคนของแท็บชนิดนี้ตอนสร้างใหม่ */
function rdHeadFor_(t) {
  return t.head || RD.HEAD;
}

/** หัวตาราง สี กติกาการกรอก · ทำครั้งเดียวตอนสร้างแท็บ */
function rdLayout_(sh, t, p, duties) {
  const headCols = rdHeadFor_(t);
  const nHead = headCols.length, nDay = p.dates.length;
  const nCol = nHead + nDay + (t.total ? 1 : 0);
  if (sh.getMaxColumns() < nCol) sh.insertColumnsAfter(sh.getMaxColumns(), nCol - sh.getMaxColumns());
  if (sh.getMaxRows() < RD.RULE_ROWS) sh.insertRowsAfter(sh.getMaxRows(), RD.RULE_ROWS - sh.getMaxRows());
  sh.setTabColor(t.color);

  sh.getRange(1, 1).setValue(t.title + ' · รอบ ' + p.label)
    .setFontWeight('bold').setFontSize(12).setNote(t.help);

  const head = headCols.concat(p.dates).concat(t.total ? ['รวม'] : []);
  sh.getRange(2, 1, 1, nCol).setValues([head]).setFontWeight('bold').setHorizontalAlignment('center')
    .setBackground('#D9E2F3');
  sh.getRange(2, nHead + 1, 1, nDay).setNumberFormat('d mmm');
  sh.getRange(3, nHead + 1, 1, nDay).setValues([p.dates.map(d => RD_DAYS[d.getDay()])])
    .setHorizontalAlignment('center').setFontColor('#666666');
  sh.getRange(3, 1).setValue('วัน').setFontColor('#666666');

  // วันอาทิตย์พื้นเหลืองเหมือนแท็บรอบของบอต · แท็บงานเสริมไฮไลต์ พุธ/พฤหัส แทน
  p.dates.forEach((d, i) => {
    const wd = d.getDay();
    const col = nHead + 1 + i;
    if (t.kind === 'duty' && (wd === 3 || wd === 4)) sh.getRange(2, col, 2, 1).setBackground('#D9EAD3');
    else if (wd === 0) sh.getRange(2, col, 2, 1).setBackground('#FFF2B2');
  });

  const area = sh.getRange(RD.FIRST_ROW, nHead + 1, RD.RULE_ROWS - RD.FIRST_ROW + 1, nDay);
  area.setHorizontalAlignment('center');
  let rule;
  if (t.kind === 'hours') {
    const a1 = rdCol_(nHead + 1) + RD.FIRST_ROW;
    const words = RD.LEAVE_WORDS.join('|'), suffix = RD.SUFFIX_WORDS.join('|');
    const re = '^(' + words + ')$|^[0-9]+([.][0-9]+)? *(' + suffix + ')$';
    // เตือนเฉย ๆ ไม่ปฏิเสธ (allowInvalid) — คำที่ไม่รู้จักขึ้นสามเหลี่ยมแดง ระบบฝั่ง hrsupport จะหยุดบอกอีกชั้น
    rule = SpreadsheetApp.newDataValidation()
      .requireFormulaSatisfied('=OR(' + a1 + '="",AND(ISNUMBER(' + a1 + '),' + a1 + '>0,' + a1 + '<=16),' +
        'REGEXMATCH(TO_TEXT(' + a1 + '),"' + re + '"))')
      .setAllowInvalid(true)
      .setHelpText('ชั่วโมง (เช่น 8) หรือคำลา/หยุด · ดูวิธีกรอกที่โน้ตช่อง A1').build();
    sh.setConditionalFormatRules(RD.LEAVE_WORDS.map(w => SpreadsheetApp.newConditionalFormatRule()
      .whenTextEqualTo(w).setBackground('#FFF2B2').setRanges([area]).build()));
  } else if (t.kind === 'holiday') {
    rule = SpreadsheetApp.newDataValidation().requireNumberBetween(0.5, 16).setAllowInvalid(false)
      .setHelpText('ชั่วโมงที่มาทำงานวันหยุด เช่น 8 หรือ 4').build();
    sh.setConditionalFormatRules([SpreadsheetApp.newConditionalFormatRule()
      .whenCellNotEmpty().setBackground('#F4CCCC').setRanges([area]).build()]);
  } else if (t.kind === 'duty') {
    rule = SpreadsheetApp.newDataValidation().requireValueInList(duties, true).setAllowInvalid(false).build();
    sh.setConditionalFormatRules([SpreadsheetApp.newConditionalFormatRule()
      .whenCellNotEmpty().setBackground('#D9EAD3').setRanges([area]).build()]);
  } else {
    rule = SpreadsheetApp.newDataValidation().requireNumberBetween(0.5, 16).setAllowInvalid(false)
      .setHelpText('ชั่วโมงที่อนุมัติ เช่น 2 หรือ 1.5').build();
  }
  area.setDataValidation(rule);

  sh.setFrozenRows(3);
  sh.setFrozenColumns(nHead);
  headCols.forEach((h, i) => sh.setColumnWidth(i + 1, RD.HEAD_WIDTH[h] || 90));
  sh.setColumnWidths(nHead + 1, nDay, t.kind === 'hours' ? 62 : 52);

  // หัวตารางกับคอลัมน์ชื่อห้ามแก้โดยไม่ตั้งใจ (เตือนก่อน ไม่ล็อกตาย)
  sh.getRange(1, 1, 3, nCol).protect().setDescription('หัวตาราง').setWarningOnly(true);
  sh.getRange(RD.FIRST_ROW, 1, RD.RULE_ROWS - RD.FIRST_ROW + 1, nHead).protect()
    .setDescription('รายชื่อ (มาจากไฟล์ข้อมูลพนักงาน)').setWarningOnly(true);
}

/* ================= อ่านไฟล์ข้อมูลพนักงาน ================= */

function rdReadSource_(p) {
  const book = SpreadsheetApp.openById(RD.EMP_FILE_ID);
  const tz = book.getSpreadsheetTimeZone();
  const ymd = v => (v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : '');

  const deptOrder = {};
  rdRows_(book, 'แผนก').forEach((r, i) => { const d = String(r[0]).trim(); if (d) deptOrder[d] = i; });
  const duties = rdRows_(book, 'งานเสริม').map(r => String(r[0]).trim()).filter(Boolean);

  // ประเภทจ้าง + อัตรา ณ รอบนี้: แถวรายคนชนะแถวแผนก · หลายแถว = เอาแถวที่ "มีผลตั้งแต่รอบ" ล่าสุดที่ไม่เกินรอบนี้
  // อัตรา (คอลัมน์ D) ส่งให้ hrsupport คิดเงิน — ชีตนี้เป็นที่เดียวที่ HR แก้ค่าจ้าง (8 ธ.ค. 2569)
  const byKey = {};
  rdRows_(book, 'ค่าจ้าง').forEach(r => {
    const who = String(r[0]).trim(), type = String(r[2]).trim(), since = String(r[4]).trim();
    if (!who || !type || !since || since > p.key) return;
    const rate = typeof r[3] === 'number' ? r[3] : String(r[3]).replace(/,/g, '').trim();
    if (!byKey[who] || byKey[who].since <= since) byKey[who] = { type: type, rate: rate, since: since };
  });

  const emps = [], noPay = [], badDuty = [];
  // แท็บพนักงานอ่านตามชื่อหัวคอลัมน์ ไม่ใช่ตำแหน่ง — HR ย้ายคอลัมน์ได้ (งานเสริมย้ายมาหลังแผนก 4 ธ.ค. 2569)
  const empSheet = book.getSheetByName('พนักงาน');
  if (!empSheet) throw new Error('ไฟล์ข้อมูลพนักงานไม่มีแท็บ "พนักงาน"');
  const empAll = empSheet.getDataRange().getValues();
  const empShown = empSheet.getDataRange().getDisplayValues();   // เวลา "14:00-23:00" ต้องได้ตามที่เห็น
  const WORK_COL = 'เวลางาน (เฉพาะคน)', OFF_COL = 'วันหยุดประจำ';
  // คอลัมน์ไม่บังคับ (8 ธ.ค. 2569) · ว่าง = ค่าตั้งต้นของ hrsupport (ประกันสังคม · พักร้อน 6 วัน)
  const DEDUCT_COL = 'การหักเงิน', VAC_COL = 'สิทธิ์ลาพักร้อน (วัน)';
  const col = {};
  empAll[0].forEach((h, i) => { col[String(h).trim()] = i; });
  RD.EMP_COLS.forEach(h => {
    if (!(h in col)) throw new Error('แท็บพนักงานไม่มีคอลัมน์ "' + h + '" (ห้ามเปลี่ยนชื่อหัวคอลัมน์)');
  });
  const cell = (r, h) => r[col[h]];
  empAll.slice(1).forEach((r, i) => {
    const code = String(cell(r, 'รหัส')).trim();
    if (!code) return;
    const e = { code: code, name: String(cell(r, 'ชื่อ - สกุล')).trim(), nick: String(cell(r, 'ชื่อเล่น')).trim(),
                dept: String(cell(r, 'แผนก')).trim(), from: ymd(cell(r, 'วันเริ่มงาน')), to: ymd(cell(r, 'วันที่ออก')),
                order: i,
                duty: String(cell(r, 'งานเสริม') || '').split(',').map(x => x.trim()).filter(Boolean),
                // คอลัมน์ไม่บังคับ (เพิ่ม 7 ธ.ค. 2569 สำหรับ Manager): เวลาของคนนี้ชนะเวลาแผนก · วันหยุดประจำสัปดาห์
                work: (WORK_COL in col) ? String(empShown[i + 1][col[WORK_COL]]).trim() : '',
                off: (OFF_COL in col) ? String(empShown[i + 1][col[OFF_COL]]).trim() : '',
                deduct: (DEDUCT_COL in col) ? String(cell(r, DEDUCT_COL)).trim() : '',
                vacation: (VAC_COL in col) ? String(cell(r, VAC_COL)).trim() : '' };
    e.duty.filter(d => duties.indexOf(d) < 0).forEach(d => badDuty.push(code + ' "' + d + '"'));
    e.duty = e.duty.filter(d => duties.indexOf(d) >= 0);
    if ((e.from && e.from > p.end) || (e.to && e.to < p.start)) return;   // ไม่ได้เป็นพนักงานในรอบนี้สักวัน
    const pay = byKey[code] || byKey[e.dept];
    e.pay = pay ? pay.type : '';
    e.rate = pay ? pay.rate : '';
    if (!e.pay) noPay.push(code);
    emps.push(e);
  });
  const rank = d => (d in deptOrder ? deptOrder[d] : 999);
  emps.sort((a, b) => rank(a.dept) - rank(b.dept) || a.order - b.order);
  return { emps: emps, duties: duties, noPay: noPay, badDuty: badDuty };
}

function rdRows_(book, name) {
  const sh = book.getSheetByName(name);
  if (!sh) throw new Error('ไฟล์ข้อมูลพนักงานไม่มีแท็บ "' + name + '"');
  const v = sh.getDataRange().getValues();
  return v.slice(1);
}

/* ================= รอบ ================= */

/** รอบที่ครอบวันนี้ → key "2569-11" (ปี พ.ศ.-เดือนที่รอบสิ้นสุด) */
function rdKeyOf_(date) {
  let y = date.getFullYear(), m = date.getMonth() + 1;
  if (date.getDate() >= RD.CUT_DAY) { m++; if (m > 12) { m = 1; y++; } }
  return (y + 543) + '-' + ('0' + m).slice(-2);
}

function rdShiftKey_(key, n) {
  const q = key.split('-').map(Number);
  const d = new Date(q[0] - 543, q[1] - 1 + n, 1);
  return (d.getFullYear() + 543) + '-' + ('0' + (d.getMonth() + 1)).slice(-2);
}

/** key → วันแรก/วันสุดท้าย (yyyy-MM-dd) · รายการวันที่ · ป้ายภาษาไทย */
function rdPeriod_(key) {
  const q = key.split('-').map(Number);
  const ey = q[0] - 543, em = q[1];
  const end = new Date(ey, em - 1, RD.CUT_DAY - 1);
  const start = new Date(ey, em - 2, RD.CUT_DAY);
  const dates = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) dates.push(new Date(d));
  const f = d => d.getDate() + ' ' + RD_MONTHS[d.getMonth()] + ' ' + (d.getFullYear() + 543);
  const iso = d => d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  return { key: key, start: iso(start), end: iso(end), dates: dates, label: f(start) + ' – ' + f(end) };
}

function rdCol_(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}
