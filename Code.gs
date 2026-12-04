/**
 * ระบบแจ้งตารางทำงานและโอทีผ่าน LINE (วันทำงานลงตารางทันที โอทีอนุมัติโดย CEO)
 * วางไฟล์นี้ใน Google Sheets > ส่วนขยาย > Apps Script
 *
 * โครงสร้างข้อมูล 3 ชั้น
 *   พนักงาน    ทะเบียนคน ไม่เคยลบใคร คนลาออกใส่ "วันที่ออก"
 *   บันทึกเวร  แหล่งข้อมูลจริง 1 แถว = 1 คน 1 วัน ต่อท้ายลงล่างไปเรื่อย ๆ
 *   รอบ xxxx   ตารางแนวกว้างสำหรับดู/พิมพ์ สร้างใหม่จากบันทึกเวรได้ตลอด ลบทิ้งได้
 * โอทีใช้โครงเดียวกัน: บันทึกโอที (แหล่งข้อมูลจริง) -> โอที xxxx (ตารางแนวกว้าง) ผู้อนุมัติคือ CEO
 *
 * Script properties ที่ต้องตั้ง (Project Settings > Script properties):
 *   CHANNEL_ACCESS_TOKEN  = Channel access token (long-lived) ของ Messaging API
 *   LOGIN_CHANNEL_ID      = Channel ID ของ LINE Login channel (ที่มี LIFF)
 *   LIFF_ID               = LIFF ID เช่น 1234567890-AbCdEfGh
 */

const CFG = {
  BOT_NAME: 'จำปี',                                  // ชื่อที่ใช้เรียกบอทในกลุ่ม
  BOT_ALIASES: ['จำปี', 'จําปี', 'jampee'],          // คำขึ้นต้นที่ถือว่าเรียกบอท (สระอำมี 2 แบบ ใส่ไว้ทั้งคู่)

  EMP_SHEET: 'พนักงาน',
  LOG_SHEET: 'บันทึกเวร',
  REQ_SHEET: 'คำขอ',
  USER_SHEET: 'ผู้ใช้ระบบ',
  VIEW_PREFIX: 'รอบ ',          // ชีทตารางแนวกว้าง เช่น "รอบ 2569-09"
  LEGACY_SHEET: 'รหัสพนักงาน',   // ชีทเดิมแนวกว้าง ใช้ตอนย้ายข้อมูลครั้งเดียว

  OT_LOG_SHEET: 'บันทึกโอที',    // แหล่งข้อมูลจริงของโอที 1 แถว = 1 คน 1 วัน
  OT_REQ_SHEET: 'คำขอโอที',
  OT_VIEW_PREFIX: 'โอที ',       // ชีทตารางโอทีแนวกว้าง เช่น "โอที 2569-09"

  CUT_DAY: 26,                  // รอบสรุป = วันที่ 26 เดือนก่อน ถึง 25 เดือนนี้
  BACK_DAYS: 14,                // ฟอร์มให้แจ้งย้อนหลังได้กี่วัน
  AHEAD_PERIODS: 1,             // ฟอร์มให้แจ้งล่วงหน้าอีกกี่รอบ

  SHIFTS: ['8.00-17.00', '10.00-19.00', '14.00-22.00', '18.00-02.00',
           '19.00-03.00', '20.00-04.00', '21.00-05.00'],
  STATUSES: ['หยุด', 'ลากิจ', 'ลาป่วย', 'ขาดงาน'],

  ROLE_LEAD: 'หัวหน้างาน',
  ROLE_HR: 'HR',
  ROLE_CEO: 'CEO',              // ผู้อนุมัติโอที

  ST_PENDING: 'รออนุมัติ',
  ST_OK: 'อนุมัติ',
  AUTO_BY: 'อัตโนมัติ',         // ผู้พิจารณาของรายการที่ลงตารางโดยไม่ต้องขออนุมัติ (เวรทุกกรณี และโอทีย้อนหลังที่ยังไม่เคยมี)
  ST_NO: 'ไม่อนุมัติ',
  ST_OLD: 'แทนที่',             // ถูกคำขอที่อนุมัติทีหลังเขียนทับ
  PENDING: '(รอ) '
};

const EMP_HEADERS = ['รหัส', 'ชื่อ - สกุล', 'ชื่อเล่น', 'แผนก', 'ชื่อในกลุ่มไลน์',
  'วันเริ่มงาน', 'วันที่ออก', 'หมายเหตุ'];
const EMP_COL = { code: 1, name: 2, nick: 3, dept: 4, lineName: 5, from: 6, to: 7 };

const LOG_HEADERS = ['วันที่', 'รหัส', 'ชื่อ', 'กะ', 'สถานะ', 'เลขคำขอ', 'ผู้แจ้ง', 'ผู้พิจารณา', 'เวลาอัปเดต'];
const LOG_COL = { ymd: 1, code: 2, label: 3, shift: 4, status: 5, reqId: 6, by: 7, approver: 8, at: 9 };

const REQ_HEADERS = ['เลขคำขอ', 'เวลาส่ง', 'userId ผู้แจ้ง', 'ผู้แจ้ง', 'วันที่ทำงาน',
  'สรุป', 'รายการ (JSON)', 'คำเตือน (JSON)', 'สถานะ', 'ผู้พิจารณา', 'เวลาพิจารณา', 'เหตุผล/หมายเหตุ'];

const VIEW_HEAD = ['รหัส', 'ชื่อ - สกุล', 'แผนก', 'ชื่อเล่น'];   // คอลัมน์ข้อมูลคนในชีทรอบและชีทโอที (ตรึงไว้ทั้งหมด)

const OT_HEADERS = ['วันที่', 'รหัส', 'ชื่อ', 'ชั่วโมง', 'ทำงานวันหยุด', 'สถานะ', 'เลขคำขอ', 'ผู้แจ้ง', 'ผู้พิจารณา', 'เวลาอัปเดต'];
const OT_COL = { ymd: 1, code: 2, label: 3, hours: 4, holiday: 5, status: 6, reqId: 7, by: 8, approver: 9, at: 10 };
const OT_TAIL = ['รวม OT', 'ทำงานวันหยุด'];

/* ================= เมนูในชีท ================= */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('ตารางทำงาน')
    .addItem('สร้าง/รีเฟรชตารางรอบปัจจุบัน', 'buildCurrentPeriod')
    .addItem('สร้าง/รีเฟรชตารางรอบถัดไป', 'buildNextPeriod')
    .addItem('สร้าง/รีเฟรชตารางรอบก่อนหน้า', 'buildPreviousPeriod')
    .addSeparator()
    .addItem('สร้าง/รีเฟรชตารางโอทีรอบปัจจุบัน', 'buildCurrentOt')
    .addItem('สร้าง/รีเฟรชตารางโอทีรอบถัดไป', 'buildNextOt')
    .addItem('สร้าง/รีเฟรชตารางโอทีรอบก่อนหน้า', 'buildPreviousOt')
    .addSeparator()
    .addItem('ตรวจการตั้งค่า', 'checkSetup')
    .addItem('เปิดโหมดตอบเร็ว (ปลุกเซิร์ฟเวอร์ทุก 5 นาที)', 'installKeepWarm')
    .addItem('ปิดโหมดตอบเร็ว', 'removeKeepWarm')
    .addItem('ย้ายข้อมูลจากชีทเดิม (ครั้งเดียว)', 'migrateFromLegacy')
    .addToUi();
  // เมนู "รอบเงินเดือน" อยู่ใน Round.gs · โปรเจกต์ที่ยังไม่มีไฟล์นั้นก็เปิดชีตได้ปกติ
  if (typeof addRoundMenu_ === 'function') addRoundMenu_();
}

/* ================= ตั้งค่าครั้งแรก ================= */

/** กด Run ฟังก์ชันนี้ 1 ครั้งหลังวางโค้ด */
function setup() {
  const ss = ss_();

  if (!ss.getSheetByName(CFG.EMP_SHEET)) {
    const sh = ss.insertSheet(CFG.EMP_SHEET);
    sh.getRange(1, 1, 1, EMP_HEADERS.length).setValues([EMP_HEADERS]).setFontWeight('bold');
    sh.getRange('A:A').setNumberFormat('@');
    sh.getRange('F:G').setNumberFormat('yyyy-mm-dd');
    sh.setFrozenRows(1);
    sh.setColumnWidth(2, 180);
  }
  markDuplicateCodes_();

  if (!ss.getSheetByName(CFG.LOG_SHEET)) {
    const sh = ss.insertSheet(CFG.LOG_SHEET);
    sh.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS]).setFontWeight('bold');
    sh.getRange('A:A').setNumberFormat('yyyy-mm-dd');
    sh.getRange('B:B').setNumberFormat('@');
    sh.getRange('I:I').setNumberFormat('yyyy-mm-dd hh:mm');
    sh.setFrozenRows(1);
  }

  if (!ss.getSheetByName(CFG.REQ_SHEET)) {
    const sh = ss.insertSheet(CFG.REQ_SHEET);
    sh.getRange(1, 1, 1, REQ_HEADERS.length).setValues([REQ_HEADERS]).setFontWeight('bold');
    sh.getRange('A:A').setNumberFormat('@');
    sh.getRange('E:E').setNumberFormat('@');
    sh.setFrozenRows(1);
  }

  if (!ss.getSheetByName(CFG.USER_SHEET)) {
    const sh = ss.insertSheet(CFG.USER_SHEET);
    sh.getRange(1, 1, 1, 4).setValues([['userId', 'ชื่อ', 'บทบาท (หัวหน้างาน / HR / CEO)',
      'แผนกที่ดูแล (คั่นด้วย , ว่าง = ทุกแผนก)']]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  // ตั้งหัวคอลัมน์และรายการบทบาทใหม่ทุกครั้ง ชีทที่สร้างไว้ก่อนมีระบบโอทีจะได้เลือก CEO ได้ด้วย
  ss.getSheetByName(CFG.USER_SHEET).getRange(1, 3).setValue('บทบาท (หัวหน้างาน / HR / CEO)');
  ss.getSheetByName(CFG.USER_SHEET).getRange('C2:C200').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList([CFG.ROLE_LEAD, CFG.ROLE_HR, CFG.ROLE_CEO], true).build());

  if (!ss.getSheetByName(CFG.OT_LOG_SHEET)) {
    const sh = ss.insertSheet(CFG.OT_LOG_SHEET);
    sh.getRange(1, 1, 1, OT_HEADERS.length).setValues([OT_HEADERS]).setFontWeight('bold');
    sh.getRange('A:A').setNumberFormat('yyyy-mm-dd');
    sh.getRange('B:B').setNumberFormat('@');
    sh.getRange('J:J').setNumberFormat('yyyy-mm-dd hh:mm');
    sh.setFrozenRows(1);
  }

  if (!ss.getSheetByName(CFG.OT_REQ_SHEET)) {
    const sh = ss.insertSheet(CFG.OT_REQ_SHEET);
    sh.getRange(1, 1, 1, REQ_HEADERS.length).setValues([REQ_HEADERS]).setFontWeight('bold');
    sh.getRange('A:A').setNumberFormat('@');
    sh.getRange('E:E').setNumberFormat('@');
    sh.setFrozenRows(1);
  }

  checkSetup();
}

/**
 * รหัสพนักงานที่ซ้ำกันในคอลัมน์ A ของชีทพนักงาน ขึ้นพื้นแดงทุกช่องที่ซ้ำ
 * เทียบแบบข้อความหลังตัดช่องว่าง เหมือนที่ readEmployees_ อ่าน (013 กับ 13 ไม่ถือว่าซ้ำ) รันซ้ำได้ ไม่เพิ่มกฎซ้อน
 */
function markDuplicateCodes_() {
  const sh = need_(CFG.EMP_SHEET);
  const formula = '=AND($A2<>"",SUMPRODUCT(--(TRIM($A$2:$A)=TRIM($A2)))>1)';
  const rules = sh.getConditionalFormatRules().filter(r => {
    const b = r.getBooleanCondition();
    return !(b && b.getCriteriaType() === SpreadsheetApp.BooleanCriteria.CUSTOM_FORMULA && b.getCriteriaValues()[0] === formula);
  });
  rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(formula)
    .setBackground('#EA4335').setFontColor('#FFFFFF').setRanges([sh.getRange('A2:A')]).build());
  sh.setConditionalFormatRules(rules);
}

/** ตรวจว่าอ่านชีทได้ถูกต้อง ดูผลใน Execution log */
function checkSetup() {
  const log = [];
  const say = m => { log.push(m); console.log(m); };
  const warn = m => { log.push('! ' + m); console.warn(m); };

  say('เขตเวลาชีท: ' + tz_() + (tz_() === 'Asia/Bangkok' ? ' (ถูกต้อง)' : ' <-- ควรเป็น Asia/Bangkok'));

  [CFG.EMP_SHEET, CFG.LOG_SHEET, CFG.REQ_SHEET, CFG.USER_SHEET, CFG.OT_LOG_SHEET, CFG.OT_REQ_SHEET].forEach(n => {
    if (!ss_().getSheetByName(n)) warn('ยังไม่มีชีท "' + n + '" (กด Run ฟังก์ชัน setup)');
  });
  if (!ss_().getSheetByName(CFG.EMP_SHEET)) return log.join('\n');

  const today = ymd_(new Date());
  const p = period_(today);
  say('วันนี้ ' + today + ' อยู่ในรอบ ' + p.key + ' (' + p.label + ')');

  const emps = readEmployees_();
  const active = emps.filter(e => activeOn_(e, today));
  say('พนักงานในทะเบียน: ' + emps.length + ' คน  ทำงานอยู่วันนี้: ' + active.length + ' คน');
  active.forEach(e => say('  ' + e.code + '  ' + e.label + '  [' + e.dept + ']'));

  const left = emps.filter(e => e.to && e.to < today);
  if (left.length) say('ลาออกแล้ว (ไม่แสดงในฟอร์ม แต่ประวัติยังอยู่): ' + left.map(e => e.label).join(', '));

  const dupCode = {};
  emps.forEach(e => (dupCode[e.code] = (dupCode[e.code] || 0) + 1));
  Object.keys(dupCode).filter(k => dupCode[k] > 1).forEach(k => warn('รหัสพนักงานซ้ำ: ' + k + ' มี ' + dupCode[k] + ' แถว (ช่องที่ซ้ำขึ้นสีแดงในชีท ต้องแก้ให้ไม่ซ้ำ)'));

  const dup = {};
  active.forEach(e => (dup[e.label] = (dup[e.label] || 0) + 1));
  Object.keys(dup).filter(k => dup[k] > 1).forEach(k => warn('ชื่อแสดงซ้ำกัน: ' + k + ' (ควรแก้ชื่อเล่นให้ไม่ซ้ำ)'));

  const badDate = emps.filter(e => (e.from && !/^\d{4}-\d{2}-\d{2}$/.test(e.from)) || (e.to && !/^\d{4}-\d{2}-\d{2}$/.test(e.to)));
  badDate.forEach(e => warn('วันเริ่มงาน/วันที่ออกของ ' + e.code + ' ไม่ใช่วันที่ที่อ่านได้ (ต้องเป็นวันที่จริง ไม่ใช่ข้อความ)'));

  const rows = readLog_();
  say('บันทึกเวรทั้งหมด: ' + rows.length + ' แถว');
  const pend = rows.filter(r => r.status === CFG.ST_PENDING).length;
  if (pend) say('มีเวรที่ยังรออนุมัติ: ' + pend + ' รายการ');

  if (ss_().getSheetByName(CFG.OT_LOG_SHEET)) {
    const ot = readOtLog_();
    say('บันทึกโอทีทั้งหมด: ' + ot.length + ' แถว');
    const otPend = ot.filter(r => r.status === CFG.ST_PENDING).length;
    if (otPend) say('มีโอทีที่ยังรออนุมัติ: ' + otPend + ' รายการ');
  }
  if (ss_().getSheetByName(CFG.USER_SHEET) && !usersByRole_(CFG.ROLE_CEO).length) {
    warn('ยังไม่มีผู้ใช้บทบาท ' + CFG.ROLE_CEO + ' ในชีท "' + CFG.USER_SHEET + '" จึงยังไม่มีใครอนุมัติโอทีได้');
  }

  ['CHANNEL_ACCESS_TOKEN', 'LOGIN_CHANNEL_ID', 'LIFF_ID'].forEach(k => {
    if (!prop_(k)) warn('ยังไม่ได้ตั้ง Script property: ' + k);
  });
  return log.join('\n');
}

/* ================= จุดรับข้อมูล ================= */

function doGet() {
  return ContentService.createTextOutput('KB schedule API is running');
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad request' }); }
  // มาจากระบบ hrsupport (HrSync.gs) · โปรเจกต์ที่ยังไม่มีไฟล์นั้นไหลไปทางเดิม
  if (body && body.hrsync && typeof hsHandle_ === 'function') return json_(hsHandle_(body));
  if (body && body.events) { // มาจาก LINE webhook
    handleLine_(body.events);
    return ContentService.createTextOutput('OK');
  }
  return json_(handleApi_(body || {})); // มาจากหน้าฟอร์ม LIFF
}

/* ================= โหมดตอบเร็ว ================= */
/*
 * เว็บแอป Apps Script ที่ไม่มีคนเรียกสักพักจะ "หลับ" คำขอแรกหลังจากนั้นใช้เวลา 5-10 วินาที
 * โหมดนี้ตั้ง trigger ให้เรียก /exec ของตัวเองทุก 5 นาที เพื่อให้คำขอจริงตอบใน 1-2 วินาที
 * ใช้เวลารัน trigger ราว 10 นาทีต่อวัน (โควตาบัญชีฟรี 90 นาทีต่อวัน) ไม่ใช้โควตาข้อความ LINE
 */
function keepWarm() {
  try { UrlFetchApp.fetch(ScriptApp.getService().getUrl(), { muteHttpExceptions: true }); } catch (e) { console.error(e); }
}

function installKeepWarm() {
  removeKeepWarm();
  ScriptApp.newTrigger('keepWarm').timeBased().everyMinutes(5).create();
  console.log('เปิดโหมดตอบเร็วแล้ว');
}

function removeKeepWarm() {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'keepWarm') ScriptApp.deleteTrigger(t); });
}

/* ================= API สำหรับหน้าฟอร์ม ================= */

function handleApi_(b) {
  try {
    const who = verifyIdToken_(b.idToken);
    const user = getUser_(who.userId);
    switch (b.action) {
      case 'init': return apiInit_(who, user);
      case 'submit': return apiSubmit_(needRole_(user, [CFG.ROLE_LEAD, CFG.ROLE_HR]), b);
      case 'pending': needRole_(user, [CFG.ROLE_HR]); return { ok: true, pending: listPending_() };
      case 'approve': return apiApprove_(needRole_(user, [CFG.ROLE_HR]), b);
      case 'reject': return apiReject_(needRole_(user, [CFG.ROLE_HR]), b);
      case 'otSubmit': return apiOtSubmit_(needRole_(user, [CFG.ROLE_LEAD, CFG.ROLE_HR, CFG.ROLE_CEO]), b);
      case 'otPending': needRole_(user, [CFG.ROLE_CEO]); return { ok: true, pending: listOtPending_() };
      case 'otApprove': return apiOtApprove_(needRole_(user, [CFG.ROLE_CEO]), b);
      case 'otReject': return apiOtReject_(needRole_(user, [CFG.ROLE_CEO]), b);
      default: throw new Error('ไม่รู้จักคำสั่ง ' + b.action);
    }
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** ช่วงวันที่ที่ฟอร์มให้เลือกได้: ย้อนหลัง BACK_DAYS วัน ถึงสิ้นรอบถัดไป */
function formRange_() {
  const today = ymd_(new Date());
  let p = period_(today);
  for (let i = 0; i < CFG.AHEAD_PERIODS; i++) p = nextPeriod_(p);
  return { from: addDays_(today, -CFG.BACK_DAYS), to: p.end };
}

function apiInit_(who, user) {
  const out = { ok: true, me: who, user: user };
  if (!user) return out;

  const rng = formRange_();
  const today = ymd_(new Date());
  const dates = datesBetween_(rng.from, rng.to);
  // แสดงเฉพาะคนที่ยังทำงานอยู่ตั้งแต่วันนี้เป็นต้นไป คนลาออกแล้วจะหายจากฟอร์ม
  const emps = readEmployees_().filter(e => activeBetween_(e, today, rng.to));

  out.employees = emps.map(e => ({ code: e.code, label: e.label, name: e.name, dept: e.dept }));
  out.dates = dates.map(d => ({ ymd: d, label: thDate_(d, true) }));
  out.shifts = CFG.SHIFTS;
  out.statuses = CFG.STATUSES;

  const tomorrow = addDays_(today, 1);
  out.defaultDate = dates.indexOf(tomorrow) >= 0 ? tomorrow : (dates.indexOf(today) >= 0 ? today : dates[0] || null);

  if (user.role === CFG.ROLE_HR) {
    out.pending = listPending_();
    out.noCode = readEmployeeWarnings_();
  }
  if (user.role === CFG.ROLE_CEO) out.otPending = listOtPending_();
  return out;
}

function apiSubmit_(user, p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const rng = formRange_();
    if (!p.date || p.date < rng.from || p.date > rng.to) {
      throw new Error('วันที่ ' + p.date + ' อยู่นอกช่วงที่แจ้งได้ (' + rng.from + ' ถึง ' + rng.to + ')');
    }

    const byCode = indexBy_(readEmployees_().filter(e => activeOn_(e, p.date)));
    const seen = {};
    const entries = [];
    (p.groups || []).forEach(g => {
      const shift = normShift_(g.shift);
      (g.codes || []).forEach(c => {
        const e = byCode[c];
        if (!e) throw new Error('ไม่พบรหัสพนักงาน ' + c + ' ที่ทำงานอยู่ในวันที่ ' + p.date);
        if (seen[c]) throw new Error(e.label + ' ถูกเลือกมากกว่า 1 กะ');
        seen[c] = 1;
        entries.push({ code: c, label: e.label, shift: shift });
      });
    });
    if (!entries.length) throw new Error('ยังไม่ได้เลือกพนักงาน');

    // แจ้งวันทำงานไม่ต้องขออนุมัติแล้ว ทั้งล่วงหน้าและย้อนหลัง ลงตารางเป็นอนุมัติทันที และไม่ push หาใคร
    // เวรเดิมของคน-วันเดียวกัน (ที่อนุมัติแล้ว และที่ค้างรออนุมัติจากระบบเดิม) ถือว่าถูกแทนที่
    const log = readLog_();
    const by = user.role === CFG.ROLE_HR ? user.name : CFG.AUTO_BY;
    const now = new Date();
    const stale = {};
    log.forEach(r => {
      if (r.ymd !== p.date || !seen[r.code]) return;
      if (r.status !== CFG.ST_OK && r.status !== CFG.ST_PENDING) return;
      if (r.status === CFG.ST_PENDING) stale[r.reqId] = 1;
      setLogStatus_(r.row, CFG.ST_OLD, by, now);
      r.status = CFG.ST_OLD;
    });
    // คำขอค้างที่ไม่เหลือรายการรออนุมัติแล้ว ปิดไปเลย
    const reqs = Object.keys(stale).length ? readReqRows_() : [];
    Object.keys(stale).forEach(id => {
      if (log.some(r => r.reqId === id && r.status === CFG.ST_PENDING)) return;
      const req = reqs.find(x => x.id === id);
      if (req && req.status === CFG.ST_PENDING) updateReq_(req, CFG.ST_OLD, by, 'ถูกแทนที่ด้วยการแจ้งทีหลัง');
    });

    const sid = saveReq_(user, p.date, entries, [], CFG.ST_OK, by, 'แจ้งวันทำงาน ไม่ต้องขออนุมัติ');
    SpreadsheetApp.flush();
    return { ok: true, id: null, dateLabel: thDate_(p.date, true), groups: [], warnings: [],
             saved: { id: sid, groups: groupByShift_(entries) } };
  } finally {
    lock.releaseLock();
  }
}

/** เขียนใบแจ้ง 1 ใบลงบันทึกเวรและชีทคำขอ คืนเลขคำขอ */
function saveReq_(user, date, entries, warnings, status, approver, note) {
  const id = nextId_();
  const now = new Date();
  appendLog_(entries.map(en => {
    const row = [];
    row[LOG_COL.ymd - 1] = date;
    row[LOG_COL.code - 1] = en.code;
    row[LOG_COL.label - 1] = en.label;
    row[LOG_COL.shift - 1] = en.shift;
    row[LOG_COL.status - 1] = status;
    row[LOG_COL.reqId - 1] = id;
    row[LOG_COL.by - 1] = user.name;
    row[LOG_COL.approver - 1] = approver;
    row[LOG_COL.at - 1] = now;
    return row;
  }));
  ss_().getSheetByName(CFG.REQ_SHEET).appendRow([
    id, now, user.userId, user.name, date, summaryText_(entries),
    JSON.stringify(entries), JSON.stringify(warnings), status,
    approver, approver ? now : '', note
  ]);
  return id;
}

/* approve / reject / pending ของเวร เหลือไว้เคลียร์คำขอที่ค้างรออนุมัติจากก่อนยกเลิกขั้นตอนอนุมัติ การแจ้งใหม่ไม่ผ่านทางนี้แล้ว */
function apiApprove_(user, p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const req = findReq_(p.id);
    if (req.status !== CFG.ST_PENDING) throw new Error('คำขอ #' + req.id + ' ถูกพิจารณาไปแล้ว (' + req.status + ')');

    const edits = p.edits || {};
    const changed = [];
    req.entries.forEach(en => {
      if (edits[en.code] && normShift_(edits[en.code]) !== en.shift) {
        changed.push(en.label + ' ' + en.shift + ' → ' + normShift_(edits[en.code]));
        en.shift = normShift_(edits[en.code]);
      }
    });

    const log = readLog_();
    const mine = {};
    log.forEach(r => { if (r.reqId === req.id && r.status === CFG.ST_PENDING) mine[r.code] = r; });

    const skipped = [];
    const now = new Date();
    const ok = [];
    req.entries.forEach(en => {
      const row = mine[en.code];
      if (!row) { skipped.push(en.label); return; }
      // เวรที่อนุมัติไว้ก่อนหน้าของคน-วันเดียวกัน ถือว่าถูกแทนที่
      log.forEach(r => {
        if (r.row !== row.row && r.ymd === row.ymd && r.code === row.code && r.status === CFG.ST_OK) {
          setLogStatus_(r.row, CFG.ST_OLD, user.name, now);
        }
      });
      setLogShift_(row.row, en.shift);
      setLogStatus_(row.row, CFG.ST_OK, user.name, now);
      ok.push(en.label);
    });

    const note = [changed.length ? 'แก้ไข: ' + changed.join(', ') : '',
                  skipped.length ? 'ข้าม (ไม่พบรายการรออนุมัติ): ' + skipped.join(', ') : ''].filter(String).join(' | ');
    updateReq_(req, CFG.ST_OK, user.name, note);
    SpreadsheetApp.flush();

    let msg = 'คำขอ #' + req.id + ' ตาราง ' + thDate_(req.date, true) + ' อนุมัติแล้ว\n' + summaryText_(req.entries);
    if (changed.length) msg += '\n\nHR แก้ไข: ' + changed.join(', ');
    if (skipped.length) msg += '\n\nไม่ได้ลงตาราง: ' + skipped.join(', ');
    safePush_(req.fromUserId, [text_(msg)]);
    return { ok: true, id: req.id, skipped: skipped };
  } finally {
    lock.releaseLock();
  }
}

function apiReject_(user, p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const req = findReq_(p.id);
    if (req.status !== CFG.ST_PENDING) throw new Error('คำขอ #' + req.id + ' ถูกพิจารณาไปแล้ว (' + req.status + ')');

    const now = new Date();
    readLog_().forEach(r => {
      if (r.reqId === req.id && r.status === CFG.ST_PENDING) setLogStatus_(r.row, CFG.ST_NO, user.name, now);
    });

    const reason = String(p.reason || '').trim();
    updateReq_(req, CFG.ST_NO, user.name, reason);
    SpreadsheetApp.flush();

    safePush_(req.fromUserId, [text_('คำขอ #' + req.id + ' ตาราง ' + thDate_(req.date, true) +
      ' ไม่อนุมัติ' + (reason ? '\nเหตุผล: ' + reason : '') + '\n\nตารางยังเป็นค่าเดิม')]);
    return { ok: true, id: req.id };
  } finally {
    lock.releaseLock();
  }
}

/* ================= LINE webhook ================= */

function handleLine_(events) {
  events.forEach(ev => {
    try {
      if (ev.type === 'join' || ev.type === 'memberJoined') {
        reply_(ev.replyToken, [text_('สวัสดีครับ ผมชื่อ ' + CFG.BOT_NAME +
          ' ดูแลเรื่องตารางทำงานและโอที\nพิมพ์ "' + CFG.BOT_NAME + '" เมื่อไหร่ก็ได้ เดี๋ยวผมส่งปุ่มให้กดครับ'), menuFlex_()]);
        return;
      }
      if (ev.type !== 'message' || ev.message.type !== 'text') return;

      const raw = ev.message.text.trim();
      const cmd = botCommand_(raw);
      const isDirect = ev.source && ev.source.type === 'user';

      if (cmd === null && !isDirect) return;   // ข้อความอื่นในกลุ่ม บอทจะเงียบ
      // ข้อความสรุปที่ฟอร์มส่งในนามผู้ใช้หลังบันทึก (liff.sendMessages ใน index.html) ไม่ใช่การเรียกบอท
      if (cmd === null && /^(บันทึก|ขออนุมัติ)(ตาราง|โอที) /.test(raw)) return;

      const t = (cmd === null ? raw : cmd).trim();
      if (!t || t === 'เมนู' || t === 'แจ้งงาน' || t === 'โอที' || t === 'แจ้งโอที') reply_(ev.replyToken, [menuFlex_()]);
      else if (t === 'ดูตารางวันนี้' || t === 'ตารางวันนี้' || t === 'วันนี้') replyQ_(ev.replyToken, scheduleText_(0));
      else if (t === 'ดูตารางพรุ่งนี้' || t === 'ตารางพรุ่งนี้' || t === 'พรุ่งนี้') replyQ_(ev.replyToken, scheduleText_(1));
      else if (t.toLowerCase() === 'myid') {
        replyQ_(ev.replyToken, 'userId ของคุณ:\n' + (ev.source.userId || '(ไม่พบ ลองพิมพ์ในแชทส่วนตัวกับบอท)'));
      }
      else reply_(ev.replyToken, [menuFlex_()]);   // เรียกชื่อแล้วสั่งอะไรไม่รู้จัก ส่งเมนูให้กด
    } catch (err) {
      console.error(err);
    }
  });
}

/**
 * ตัดชื่อบอทออกจากต้นข้อความ
 * คืนคำสั่งที่เหลือ (อาจเป็นสตริงว่าง = เรียกชื่อเฉย ๆ) หรือ null ถ้าไม่ได้เรียกบอท
 */
function botCommand_(raw) {
  const s = raw.replace(/^@/, '').trim();
  const low = s.toLowerCase();
  for (let i = 0; i < CFG.BOT_ALIASES.length; i++) {
    const a = CFG.BOT_ALIASES[i].toLowerCase();
    if (low === a) return '';
    if (low.indexOf(a) === 0) return s.slice(a.length).replace(/^[\s,:：]+/, '');
  }
  return null;
}

function scheduleText_(offsetDays) {
  const ymd = addDays_(ymd_(new Date()), offsetDays);
  const state = dayState_(readLog_(), ymd);
  const groups = {};
  Object.keys(state).forEach(code => {
    const s = state[code];
    const v = s.pending ? CFG.PENDING + s.pending.shift : (s.ok ? s.ok.shift : '');
    if (!v) return;
    const label = (s.pending || s.ok).label || code;
    (groups[v] = groups[v] || []).push(label);
  });
  const keys = Object.keys(groups).sort((a, b) => shiftSortKey_(a) - shiftSortKey_(b));
  if (!keys.length) return 'ตาราง ' + thDate_(ymd, true) + '\nยังไม่มีข้อมูล';
  return 'ตาราง ' + thDate_(ymd, true) + '\n\n' + keys.map(k => k + '\n' + groups[k].join(', ')).join('\n\n');
}

/* ================= ข้อความ LINE ================= */

function liffUrl_(query) {
  return 'https://liff.line.me/' + prop_('LIFF_ID') + (query ? '?' + query : '');
}

function menuFlex_() {
  const btn = (label, action, primary) => ({
    type: 'button', style: primary ? 'primary' : 'secondary', color: primary ? '#2F6B45' : undefined,
    height: 'sm', margin: 'sm', action: Object.assign({ label: label }, action)
  });
  return {
    type: 'flex', altText: 'เมนูตารางทำงาน', quickReply: quickReply_(),
    contents: {
      type: 'bubble', size: 'kilo',
      body: {
        type: 'box', layout: 'vertical', contents: [
          { type: 'text', text: CFG.BOT_NAME + ' · ตารางทำงานและโอที', weight: 'bold', size: 'lg' },
          { type: 'text', text: 'กดปุ่มได้เลย ไม่ต้องพิมพ์', size: 'sm', color: '#5E6B61', margin: 'xs' },
          btn('แจ้งวันทำงาน', { type: 'uri', uri: liffUrl_() }, true),
          btn('แจ้งโอที', { type: 'uri', uri: liffUrl_('page=ot') }, true),
          btn('โอทีรออนุมัติ (CEO)', { type: 'uri', uri: liffUrl_('page=otapprove') }),
          btn('ดูตารางวันนี้', { type: 'message', text: CFG.BOT_NAME + ' ตารางวันนี้' }),
          btn('ดูตารางพรุ่งนี้', { type: 'message', text: CFG.BOT_NAME + ' ตารางพรุ่งนี้' })
        ]
      }
    }
  };
}

function otCard_(req) {
  const edit = req.entries.some(en => en.old);
  return reqCard_(req, otGroups_(req.entries), edit ? 'ขอแก้โอทีที่อนุมัติแล้ว' : 'คำขอโอที', 'otapprove');
}

/** การ์ดแจ้งผู้อนุมัติ groups = [{ shift: หัวข้อกลุ่ม, names: [] }] */
function reqCard_(req, groups, title, page) {
  const rows = [];
  groups.forEach(g => {
    rows.push({ type: 'text', text: g.shift, weight: 'bold', size: 'sm', margin: 'md' });
    rows.push({ type: 'text', text: g.names.join(', '), size: 'sm', wrap: true, color: '#1D2B21' });
  });
  (req.warnings || []).forEach(w => rows.push({ type: 'text', text: '⚠ ' + w, size: 'xs', wrap: true, color: '#B8741A', margin: 'sm' }));
  return {
    type: 'flex', altText: title + ' #' + req.id + ' รออนุมัติ',
    contents: {
      type: 'bubble', size: 'kilo',
      body: {
        type: 'box', layout: 'vertical', contents: [
          { type: 'box', layout: 'horizontal', contents: [
            { type: 'text', text: title + ' #' + req.id, weight: 'bold', flex: 1 },
            { type: 'text', text: 'รออนุมัติ', size: 'xs', color: '#B8741A', align: 'end', gravity: 'center' }
          ] },
          { type: 'text', text: 'จาก ' + req.fromName, size: 'xs', color: '#5E6B61' },
          { type: 'text', text: 'วันที่ ' + thDate_(req.date, true) + ' · ' + req.entries.length + ' คน', size: 'sm', margin: 'md' }
        ].concat(rows)
      },
      footer: {
        type: 'box', layout: 'vertical', contents: [
          { type: 'button', style: 'primary', color: '#2F6B45', height: 'sm',
            action: { type: 'uri', label: 'ตรวจและอนุมัติ', uri: liffUrl_('page=' + page + '&id=' + req.id) } }
        ]
      }
    }
  };
}

function text_(t) { return { type: 'text', text: String(t).slice(0, 4900) }; }

/** ปุ่มลัดใต้ช่องพิมพ์ กดต่อได้เลยโดยไม่ต้องพิมพ์ชื่อบอทซ้ำ */
function quickReply_() {
  const item = (label, action) => ({ type: 'action', action: Object.assign({ label: label }, action) });
  return { items: [
    item('แจ้งวันทำงาน', { type: 'uri', uri: liffUrl_() }),
    item('แจ้งโอที', { type: 'uri', uri: liffUrl_('page=ot') }),
    item('ตารางวันนี้', { type: 'message', text: CFG.BOT_NAME + ' ตารางวันนี้' }),
    item('ตารางพรุ่งนี้', { type: 'message', text: CFG.BOT_NAME + ' ตารางพรุ่งนี้' }),
    item('เมนู', { type: 'message', text: CFG.BOT_NAME })
  ] };
}

/** ตอบข้อความพร้อมปุ่มลัด */
function replyQ_(token, t) {
  const m = text_(t);
  m.quickReply = quickReply_();
  return reply_(token, [m]);
}

function reply_(token, messages) { return lineApi_('message/reply', { replyToken: token, messages: messages }); }
function push_(to, messages) { return lineApi_('message/push', { to: to, messages: messages }); }
function safePush_(to, messages) { try { if (to) push_(to, messages); } catch (e) { console.error(e); } }

function lineApi_(path, payload) {
  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/' + path, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + prop_('CHANNEL_ACCESS_TOKEN') },
    payload: JSON.stringify(payload)
  });
  if (res.getResponseCode() >= 300) console.error('LINE ' + path + ' ' + res.getResponseCode() + ': ' + res.getContentText());
  return res;
}

/** ตรวจ ID token จาก LIFF ว่าเป็นผู้ใช้จริง */
function verifyIdToken_(token) {
  if (!token) throw new Error('ไม่พบข้อมูลยืนยันตัวตน กรุณาเปิดฟอร์มจากในแอป LINE');
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post', muteHttpExceptions: true,
    payload: { id_token: token, client_id: prop_('LOGIN_CHANNEL_ID') }
  });
  if (res.getResponseCode() !== 200) throw new Error('ยืนยันตัวตนไม่สำเร็จ กรุณาปิดแล้วเปิดฟอร์มใหม่');
  const d = JSON.parse(res.getContentText());
  return { userId: d.sub, name: d.name || '' };
}

/* ================= ชีทพนักงาน ================= */

function readEmployees_() {
  const sh = need_(CFG.EMP_SHEET);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const v = sh.getRange(2, 1, last - 1, EMP_HEADERS.length).getValues();
  const out = [];
  v.forEach((r, i) => {
    const code = String(r[EMP_COL.code - 1]).trim();
    if (!code) return;
    const name = String(r[EMP_COL.name - 1]).trim();
    const nick = String(r[EMP_COL.nick - 1]).trim();
    out.push({
      row: i + 2, code: code, name: name, nick: nick,
      label: nick || shortName_(name) || code,
      dept: String(r[EMP_COL.dept - 1]).trim() || 'ไม่ระบุแผนก',
      lineName: String(r[EMP_COL.lineName - 1]).trim(),
      from: toYmd_(r[EMP_COL.from - 1]), to: toYmd_(r[EMP_COL.to - 1])
    });
  });
  return out;
}

/** คนที่กรอกชื่อไว้แต่ยังไม่มีรหัส จะไม่แสดงในฟอร์ม */
function readEmployeeWarnings_() {
  const sh = need_(CFG.EMP_SHEET);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 2).getValues()
    .filter(r => !String(r[0]).trim() && String(r[1]).trim())
    .map(r => String(r[1]).trim());
}

function activeOn_(e, ymd) {
  return (!e.from || e.from <= ymd) && (!e.to || e.to >= ymd);
}
function activeBetween_(e, a, b) {
  return (!e.from || e.from <= b) && (!e.to || e.to >= a);
}

/* ================= ชีทบันทึกเวร ================= */

function readLog_() {
  const sh = need_(CFG.LOG_SHEET);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const v = sh.getRange(2, 1, last - 1, LOG_HEADERS.length).getValues();
  const out = [];
  v.forEach((r, i) => {
    const code = String(r[LOG_COL.code - 1]).trim();
    const ymd = toYmd_(r[LOG_COL.ymd - 1]);
    if (!code || !ymd) return;
    out.push({
      row: i + 2, ymd: ymd, code: code, label: String(r[LOG_COL.label - 1]).trim(),
      shift: String(r[LOG_COL.shift - 1]).trim(), status: String(r[LOG_COL.status - 1]).trim(),
      reqId: String(r[LOG_COL.reqId - 1]).trim(), by: String(r[LOG_COL.by - 1]).trim(),
      approver: String(r[LOG_COL.approver - 1]).trim(), at: r[LOG_COL.at - 1]
    });
  });
  return out;
}

/** สถานะล่าสุดของแต่ละคนในวันหนึ่ง { code: { ok: row, pending: row } } */
function dayState_(log, ymd) {
  const m = {};
  log.forEach(r => {
    if (r.ymd !== ymd) return;
    const s = m[r.code] = m[r.code] || {};
    if (r.status === CFG.ST_OK) s.ok = r;
    else if (r.status === CFG.ST_PENDING) s.pending = r;
  });
  return m;
}

function appendLog_(rows) {
  if (!rows.length) return [];
  const sh = need_(CFG.LOG_SHEET);
  const start = Math.max(sh.getLastRow(), 1) + 1;
  sh.getRange(start, 1, rows.length, LOG_HEADERS.length).setValues(rows);
  return rows.map((_, i) => start + i);
}

function setLogShift_(row, shift) {
  need_(CFG.LOG_SHEET).getRange(row, LOG_COL.shift).setValue(shift);
}

function setLogStatus_(row, status, approver, at) {
  const sh = need_(CFG.LOG_SHEET);
  sh.getRange(row, LOG_COL.status).setValue(status);
  sh.getRange(row, LOG_COL.approver, 1, 2).setValues([[approver || '', at || new Date()]]);
}

/* ================= ชีทคำขอ / ผู้ใช้ระบบ ================= */

function getUser_(userId) {
  const sh = ss_().getSheetByName(CFG.USER_SHEET);
  if (!sh) return null;
  const v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][0]).trim() === userId) {
      return {
        userId: userId, name: String(v[i][1]).trim() || 'ไม่ระบุชื่อ', role: String(v[i][2]).trim(),
        depts: String(v[i][3]).split(',').map(x => x.trim()).filter(String)
      };
    }
  }
  return null;
}

function usersByRole_(role) {
  const sh = ss_().getSheetByName(CFG.USER_SHEET);
  return sh.getDataRange().getValues().slice(1)
    .filter(r => String(r[2]).trim() === role && String(r[0]).trim())
    .map(r => ({ userId: String(r[0]).trim(), name: String(r[1]) }));
}

function needRole_(user, roles) {
  if (!user) throw new Error('บัญชีนี้ยังไม่มีสิทธิ์ใช้งาน');
  if (roles.indexOf(user.role) < 0) throw new Error('เมนูนี้สำหรับ ' + roles.join(' / ') + ' เท่านั้น');
  return user;
}

function nextId_() {
  const sh = need_(CFG.REQ_SHEET);
  return 'R' + ('000' + sh.getLastRow()).slice(-4);
}

function readReqRows_(sheetName) {
  const sh = need_(sheetName || CFG.REQ_SHEET);
  const v = sh.getDataRange().getValues();
  const out = [];
  for (let i = 1; i < v.length; i++) {
    const r = v[i];
    if (!r[0]) continue;
    out.push({
      row: i + 1, id: String(r[0]), createdAt: r[1], fromUserId: String(r[2]), fromName: String(r[3]),
      date: toYmd_(r[4]), summary: String(r[5]),
      entries: safeJson_(r[6], []), warnings: safeJson_(r[7], []), status: String(r[8])
    });
  }
  return out;
}

function findReq_(id, sheetName) {
  const r = readReqRows_(sheetName).find(x => x.id === id);
  if (!r) throw new Error('ไม่พบคำขอ #' + id);
  return r;
}

function updateReq_(req, status, by, note) {
  need_(CFG.REQ_SHEET).getRange(req.row, 6, 1, 7).setValues([[summaryText_(req.entries),
    JSON.stringify(req.entries), JSON.stringify(req.warnings), status, by, new Date(), note || '']]);
}

function listPending_() {
  return readReqRows_().filter(r => r.status === CFG.ST_PENDING).map(r => ({
    id: r.id, fromName: r.fromName, date: r.date, dateLabel: thDate_(r.date, true),
    createdLabel: r.createdAt instanceof Date ? Utilities.formatDate(r.createdAt, tz_(), 'd/M HH:mm') : '',
    entries: r.entries.map(e => ({ code: e.code, label: e.label, shift: e.shift, old: e.old || '' })),
    warnings: r.warnings
  }));
}

/* ================= ตารางแนวกว้างของแต่ละรอบ ================= */

function buildCurrentPeriod() { buildPeriodSheet_(period_(ymd_(new Date()))); }
function buildPreviousPeriod() { buildPeriodSheet_(prevPeriod_(period_(ymd_(new Date())))); }
function buildNextPeriod() { buildPeriodSheet_(nextPeriod_(period_(ymd_(new Date())))); }

/** สร้าง/รีเฟรชชีท "รอบ xxxx" จากบันทึกเวร ลบทิ้งแล้วสร้างใหม่ได้เสมอ */
function buildPeriodSheet_(p) {
  const dates = periodDates_(p);
  const emps = readEmployees_().filter(e => activeBetween_(e, p.start, p.end));
  const log = readLog_();
  const state = {};
  dates.forEach(d => (state[d] = dayState_(log, d)));

  const sh = freshSheet_(CFG.VIEW_PREFIX + p.key);

  const nCol = VIEW_HEAD.length + dates.length;

  // แถว 1 หัวเรื่อง ไม่ merge เพราะจะตรึงคอลัมน์ไม่ได้ ปล่อยให้ข้อความล้นไปช่องว่างข้าง ๆ เอง
  sh.getRange(1, 1).setValue('ตารางทำงาน วันที่ ' + p.label)
    .setFontWeight('bold').setFontSize(12).setHorizontalAlignment('left');

  // แถว 2 หัวตาราง + วันที่
  sh.getRange(2, 1, 1, VIEW_HEAD.length).setValues([VIEW_HEAD]);
  const dateCells = dates.map(d => { const q = ymdParts_(d); return new Date(q[0], q[1] - 1, q[2]); });
  const dateRange = sh.getRange(2, VIEW_HEAD.length + 1, 1, dates.length);
  dateRange.setValues([dateCells]).setNumberFormat('d-mmm');
  sh.getRange(2, 1, 1, nCol).setFontWeight('bold').setHorizontalAlignment('center');

  // คอลัมน์วันอาทิตย์ = พื้นเหลือง (ของเดิมใช้สีนี้แทนวันหยุด)
  dates.forEach((d, i) => {
    if (dateCells[i].getDay() === 0) sh.getRange(2, VIEW_HEAD.length + 1 + i).setBackground('#FFF2B2');
  });

  // แถว 4 เป็นต้นไป
  const body = emps.map(e => {
    const head = viewHead_(e);
    const cells = dates.map(d => {
      const s = (state[d] || {})[e.code] || {};
      if (s.pending) return CFG.PENDING + s.pending.shift;
      return s.ok ? s.ok.shift : '';
    });
    return head.concat(cells);
  });
  if (body.length) {
    codeAsText_(sh, body.length);
    sh.getRange(4, 1, body.length, nCol).setValues(body);
  }

  // โน้ตเลขคำขอบนช่องที่ยังรออนุมัติ
  emps.forEach((e, r) => dates.forEach((d, c) => {
    const s = (state[d] || {})[e.code] || {};
    if (s.pending) sh.getRange(4 + r, VIEW_HEAD.length + 1 + c).setNote('รออนุมัติ #' + s.pending.reqId + ' โดย ' + s.pending.by);
  }));

  // สีตามความหมาย ใช้การจัดรูปแบบตามเงื่อนไข ไม่ใช่สีที่ระบายมือ
  if (body.length) {
    const area = sh.getRange(4, VIEW_HEAD.length + 1, body.length, dates.length);
    const rules = [
      SpreadsheetApp.newConditionalFormatRule().whenTextStartsWith(CFG.PENDING)
        .setBackground('#FFE4C4').setFontColor('#8A4B08').setRanges([area]).build()
    ];
    CFG.STATUSES.forEach(s => rules.push(
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(s)
        .setBackground('#FFF2B2').setRanges([area]).build()));
    sh.setConditionalFormatRules(rules);
  }

  sh.setFrozenRows(3);
  sh.setFrozenColumns(VIEW_HEAD.length);
  sh.setColumnWidth(2, 180);
  SpreadsheetApp.flush();
  return sh.getName();
}

/** ข้อมูลคน 1 แถวของตารางแนวกว้าง เรียงตาม VIEW_HEAD */
function viewHead_(e) { return [e.code, e.name, e.dept, e.nick]; }

/** คอลัมน์รหัสต้องเป็นข้อความก่อนใส่ค่า ไม่งั้น Sheets จะแปลง 018 เป็นเลข 18 */
function codeAsText_(sh, nRows) { sh.getRange(4, 1, nRows, 1).setNumberFormat('@'); }

/** คืนชีทเปล่าพร้อมสร้างตารางแนวกว้างใหม่ทั้งใบ (ถ้ามีอยู่แล้วจะล้างทิ้ง) */
function freshSheet_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) return ss_().insertSheet(name);
  sh.clear();
  sh.clearConditionalFormatRules();
  sh.getDataRange().clearNote();
  sh.setFrozenRows(0);
  sh.setFrozenColumns(0);
  // ปลด merge เก่าออกก่อน ไม่งั้น setFrozenColumns จะผ่ากลางเซลล์ที่ merge ไว้แล้ว error
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  return sh;
}

/* ================= โอที ================= */
/*
 * โครงเดียวกับเวร: "บันทึกโอที" คือแหล่งข้อมูลจริง ต่อท้ายลงล่างอย่างเดียว
 * ค่าจริงของ (วัน, คน) = แถวสถานะ "อนุมัติ" ที่อยู่ล่างสุด
 * ที่ต่างจากเวร: โอทีต้องให้ CEO อนุมัติ (เวรไม่ต้องขออนุมัติแล้ว) ซึ่ง CEO จะกดทีหลังวันทำงานก็ได้
 * ยกเว้นแจ้งวันย้อนหลังในวันที่คนนั้นยังไม่เคยมีโอทีและไม่มีคำขอค้าง ถือเป็นการบันทึกเข้าระบบ ลงได้เลย
 * ส่วนการแก้โอทีที่อนุมัติไว้แล้วต้องกลับไปหา CEO เสมอ พร้อมบอกว่าเดิมอนุมัติไว้เท่าไรและใครเป็นคนขอแก้
 */

function normHours_(v) {
  const n = Number(v);
  if (v === '' || v == null || !isFinite(n) || n < 0 || n > 24 || (n * 2) % 1) {
    throw new Error('จำนวนชั่วโมงโอทีไม่ถูกต้อง "' + v + '" (ใส่ได้ทีละครึ่งชั่วโมง เช่น 2 หรือ 2.5)');
  }
  return n;
}

/** ข้อความสั้นของโอที 1 รายการ เช่น "3 ชม.", "3 ชม. (วันหยุด)", "ทำงานวันหยุด" (ต้องตรงกับ hLabel ใน index.html) */
function otLabel_(en) {
  if (!en.hours) return en.holiday ? 'ทำงานวันหยุด' : '0 ชม.';
  return en.hours + ' ชม.' + (en.holiday ? ' (วันหยุด)' : '');
}

/** จัดกลุ่มแบบเดียวกับ groupByShift_ คืน [{ shift: ข้อความโอที, names: [] }] เพื่อใช้การ์ดและหน้าฟอร์มร่วมกับเวรได้ */
function otGroups_(entries) {
  const g = {}, key = {};
  entries.forEach(e => {
    const k = otLabel_(e);
    (g[k] = g[k] || []).push(e.label);
    key[k] = e.hours * 2 + (e.holiday ? 1 : 0);
  });
  return Object.keys(g).sort((a, b) => key[a] - key[b]).map(k => ({ shift: k, names: g[k] }));
}

function otSummary_(entries) {
  return otGroups_(entries).map(g => g.shift + ': ' + g.names.join(', ')).join('\n');
}

function apiOtSubmit_(user, p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const rng = formRange_();
    if (!p.date || p.date < rng.from || p.date > rng.to) {
      throw new Error('วันที่ ' + p.date + ' อยู่นอกช่วงที่แจ้งได้ (' + rng.from + ' ถึง ' + rng.to + ')');
    }

    const byCode = indexBy_(readEmployees_().filter(e => activeOn_(e, p.date)));
    const seen = {};
    const entries = [];
    (p.groups || []).forEach(g => {
      const hours = normHours_(g.hours);
      const holiday = !!g.holiday;
      if (!hours && !holiday) throw new Error('ยังไม่ได้ใส่ชั่วโมงโอที');
      (g.codes || []).forEach(c => {
        const e = byCode[c];
        if (!e) throw new Error('ไม่พบรหัสพนักงาน ' + c + ' ที่ทำงานอยู่ในวันที่ ' + p.date);
        if (seen[c]) throw new Error(e.label + ' ถูกเลือกมากกว่า 1 กลุ่ม');
        seen[c] = 1;
        entries.push({ code: c, label: e.label, hours: hours, holiday: holiday });
      });
    });
    if (!entries.length) throw new Error('ยังไม่ได้เลือกพนักงาน');

    const log = readOtLog_();
    const state = dayState_(log, p.date);
    entries.forEach(en => { en.old = (state[en.code] || {}).ok ? otLabel_(state[en.code].ok) : ''; });

    // CEO แจ้งเอง ลงได้เลยทุกกรณี
    // หัวหน้างานแจ้งย้อนหลังในวันที่คนนั้นยังไม่มีโอทีและไม่มีคำขอค้าง ถือเป็นการบันทึกเข้าระบบ ลงได้เลย
    // นอกนั้น (วันนี้เป็นต้นไป และการแก้โอทีที่อนุมัติไว้แล้ว) ต้องให้ CEO อนุมัติ
    const isCeo = user.role === CFG.ROLE_CEO;
    const retro = p.date < ymd_(new Date());
    const fresh = en => !en.old && !(state[en.code] || {}).pending;
    const direct = isCeo ? entries : (retro ? entries.filter(fresh) : []);
    const wait = entries.filter(en => direct.indexOf(en) < 0);
    const out = { ok: true, id: null, dateLabel: thDate_(p.date, true), groups: [], warnings: [], saved: null };

    if (direct.length) {
      const by = isCeo ? user.name : CFG.AUTO_BY;
      // โอทีของคน-วันเดียวกันที่อนุมัติไว้หรือยังรออยู่ ถือว่าถูกแทนที่ (เกิดได้เฉพาะตอน CEO แจ้งเอง)
      const now = new Date();
      const stale = {};
      log.forEach(r => {
        if (r.ymd !== p.date || !direct.some(en => en.code === r.code)) return;
        if (r.status !== CFG.ST_OK && r.status !== CFG.ST_PENDING) return;
        if (r.status === CFG.ST_PENDING) stale[r.reqId] = 1;
        setOtStatus_(r.row, CFG.ST_OLD, by, now);
        r.status = CFG.ST_OLD;
      });
      // คำขอที่ไม่เหลือรายการรออนุมัติแล้ว ปิดไปเลย CEO จะได้ไม่เห็นค้าง
      const reqs = Object.keys(stale).length ? readReqRows_(CFG.OT_REQ_SHEET) : [];
      Object.keys(stale).forEach(id => {
        if (log.some(r => r.reqId === id && r.status === CFG.ST_PENDING)) return;
        const req = reqs.find(x => x.id === id);
        if (req && req.status === CFG.ST_PENDING) updateOtReq_(req, CFG.ST_OLD, by, 'ถูกแทนที่ด้วยการบันทึกทีหลัง');
      });
      const sid = saveOtReq_(user, p.date, direct, [], CFG.ST_OK, by,
        isCeo ? 'CEO แจ้งเอง ไม่ต้องขออนุมัติ' : 'แจ้งย้อนหลังในวันที่ยังไม่มีโอที บันทึกเข้าระบบโดยไม่ต้องขออนุมัติ');
      out.saved = { id: sid, groups: otGroups_(direct) };
    }

    if (wait.length) {
      wait.forEach(en => {
        const s = state[en.code] || {};
        // CEO ต้องเห็นว่าเดิมอนุมัติไว้เท่าไร ถูกขอแก้เป็นเท่าไร และใครเป็นคนแก้
        if (en.old) out.warnings.push(en.label + ': อนุมัติไว้แล้ว ' + en.old + ' แต่ ' + user.name + ' ขอแก้เป็น ' + otLabel_(en));
        if (s.pending) out.warnings.push(en.label + ': มีคำขออื่นรออยู่ (#' + s.pending.reqId + ') คำขอนี้จะแทนที่เมื่ออนุมัติ');
      });
      out.id = saveOtReq_(user, p.date, wait, out.warnings, CFG.ST_PENDING, '', '');
      out.groups = otGroups_(wait);
    }
    SpreadsheetApp.flush();

    if (wait.length) {
      const req = { id: out.id, fromName: user.name, date: p.date, entries: wait, warnings: out.warnings };
      try {
        usersByRole_(CFG.ROLE_CEO).forEach(c => push_(c.userId, [otCard_(req)]));
      } catch (err) {
        console.error('แจ้ง CEO ไม่สำเร็จ', err);
      }
    }
    return out;
  } finally {
    lock.releaseLock();
  }
}

/** เขียนคำขอโอที 1 ใบลงบันทึกโอทีและชีทคำขอโอที คืนเลขคำขอ ถ้ามี approver แปลว่าลงเป็นอนุมัติทันที */
function saveOtReq_(user, date, entries, warnings, status, approver, note) {
  const sh = need_(CFG.OT_REQ_SHEET);
  const id = 'T' + ('000' + sh.getLastRow()).slice(-4);
  const now = new Date();
  const rows = entries.map(en => {
    const row = [];
    row[OT_COL.ymd - 1] = date;
    row[OT_COL.code - 1] = en.code;
    row[OT_COL.label - 1] = en.label;
    row[OT_COL.hours - 1] = en.hours;
    row[OT_COL.holiday - 1] = en.holiday ? 'ใช่' : '';
    row[OT_COL.status - 1] = status;
    row[OT_COL.reqId - 1] = id;
    row[OT_COL.by - 1] = user.name;
    row[OT_COL.approver - 1] = approver;
    row[OT_COL.at - 1] = now;
    return row;
  });
  const log = need_(CFG.OT_LOG_SHEET);
  log.getRange(Math.max(log.getLastRow(), 1) + 1, 1, rows.length, OT_HEADERS.length).setValues(rows);
  sh.appendRow([
    id, now, user.userId, user.name, date, otSummary_(entries),
    JSON.stringify(entries), JSON.stringify(warnings), status,
    approver, approver ? now : '', note
  ]);
  return id;
}

function apiOtApprove_(user, p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const req = findReq_(p.id, CFG.OT_REQ_SHEET);
    if (req.status !== CFG.ST_PENDING) throw new Error('คำขอโอที #' + req.id + ' ถูกพิจารณาไปแล้ว (' + req.status + ')');

    const edits = p.edits || {};
    const changed = [];
    req.entries.forEach(en => {
      const v = edits[en.code];
      if (v === undefined || v === null || v === '' || normHours_(v) === en.hours) return;
      changed.push(en.label + ' ' + en.hours + ' → ' + normHours_(v) + ' ชม.');
      en.hours = normHours_(v);
    });

    const log = readOtLog_();
    const mine = {};
    log.forEach(r => { if (r.reqId === req.id && r.status === CFG.ST_PENDING) mine[r.code] = r; });

    const skipped = [];
    const ok = [];
    const now = new Date();
    req.entries.forEach(en => {
      const row = mine[en.code];
      if (!row) { skipped.push(en.label); return; }
      // โอทีที่อนุมัติไว้ก่อนหน้าของคน-วันเดียวกัน ถือว่าถูกแทนที่
      log.forEach(r => {
        if (r.row !== row.row && r.ymd === row.ymd && r.code === row.code && r.status === CFG.ST_OK) {
          setOtStatus_(r.row, CFG.ST_OLD, user.name, now);
        }
      });
      need_(CFG.OT_LOG_SHEET).getRange(row.row, OT_COL.hours).setValue(en.hours);
      setOtStatus_(row.row, CFG.ST_OK, user.name, now);
      ok.push(en);
    });

    const note = [changed.length ? 'แก้ไข: ' + changed.join(', ') : '',
                  skipped.length ? 'ข้าม (ไม่พบรายการรออนุมัติ): ' + skipped.join(', ') : ''].filter(String).join(' | ');
    updateOtReq_(req, CFG.ST_OK, user.name, note);
    SpreadsheetApp.flush();

    let msg = 'คำขอโอที #' + req.id + ' วันที่ ' + thDate_(req.date, true) + ' อนุมัติแล้ว\n' + otSummary_(ok);
    if (changed.length) msg += '\n\nCEO แก้ไข: ' + changed.join(', ');
    if (skipped.length) msg += '\n\nไม่ได้บันทึก: ' + skipped.join(', ');
    safePush_(req.fromUserId, [text_(msg)]);
    return { ok: true, id: req.id, skipped: skipped };
  } finally {
    lock.releaseLock();
  }
}

function apiOtReject_(user, p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const req = findReq_(p.id, CFG.OT_REQ_SHEET);
    if (req.status !== CFG.ST_PENDING) throw new Error('คำขอโอที #' + req.id + ' ถูกพิจารณาไปแล้ว (' + req.status + ')');

    const now = new Date();
    readOtLog_().forEach(r => {
      if (r.reqId === req.id && r.status === CFG.ST_PENDING) setOtStatus_(r.row, CFG.ST_NO, user.name, now);
    });

    const reason = String(p.reason || '').trim();
    updateOtReq_(req, CFG.ST_NO, user.name, reason);
    SpreadsheetApp.flush();

    safePush_(req.fromUserId, [text_('คำขอโอที #' + req.id + ' วันที่ ' + thDate_(req.date, true) +
      ' ไม่อนุมัติ' + (reason ? '\nเหตุผล: ' + reason : ''))]);
    return { ok: true, id: req.id };
  } finally {
    lock.releaseLock();
  }
}

function readOtLog_() {
  const sh = need_(CFG.OT_LOG_SHEET);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const out = [];
  sh.getRange(2, 1, last - 1, OT_HEADERS.length).getValues().forEach((r, i) => {
    const code = String(r[OT_COL.code - 1]).trim();
    const ymd = toYmd_(r[OT_COL.ymd - 1]);
    if (!code || !ymd) return;
    out.push({
      row: i + 2, ymd: ymd, code: code, label: String(r[OT_COL.label - 1]).trim(),
      hours: Number(r[OT_COL.hours - 1]) || 0, holiday: !!String(r[OT_COL.holiday - 1]).trim(),
      status: String(r[OT_COL.status - 1]).trim(), reqId: String(r[OT_COL.reqId - 1]).trim(),
      by: String(r[OT_COL.by - 1]).trim()
    });
  });
  return out;
}

function setOtStatus_(row, status, approver, at) {
  const sh = need_(CFG.OT_LOG_SHEET);
  sh.getRange(row, OT_COL.status).setValue(status);
  sh.getRange(row, OT_COL.approver, 1, 2).setValues([[approver || '', at || new Date()]]);
}

function updateOtReq_(req, status, by, note) {
  need_(CFG.OT_REQ_SHEET).getRange(req.row, 6, 1, 7).setValues([[otSummary_(req.entries),
    JSON.stringify(req.entries), JSON.stringify(req.warnings), status, by, new Date(), note || '']]);
}

function listOtPending_() {
  return readReqRows_(CFG.OT_REQ_SHEET).filter(r => r.status === CFG.ST_PENDING).map(r => ({
    id: r.id, fromName: r.fromName, date: r.date, dateLabel: thDate_(r.date, true),
    createdLabel: r.createdAt instanceof Date ? Utilities.formatDate(r.createdAt, tz_(), 'd/M HH:mm') : '',
    entries: r.entries.map(e => ({ code: e.code, label: e.label, hours: e.hours, holiday: !!e.holiday, old: e.old || '' })),
    warnings: r.warnings
  }));
}

/* ================= ตารางโอทีแนวกว้างของแต่ละรอบ ================= */

function buildCurrentOt() { buildOtSheet_(period_(ymd_(new Date()))); }
function buildPreviousOt() { buildOtSheet_(prevPeriod_(period_(ymd_(new Date())))); }
function buildNextOt() { buildOtSheet_(nextPeriod_(period_(ymd_(new Date())))); }

/** สร้าง/รีเฟรชชีท "โอที xxxx" จากบันทึกโอที ทั้งรอบอยู่ในตารางเดียว ลบทิ้งแล้วสร้างใหม่ได้เสมอ */
function buildOtSheet_(p) {
  const dates = periodDates_(p);
  const emps = readEmployees_().filter(e => activeBetween_(e, p.start, p.end));
  const log = readOtLog_();
  const shiftLog = readLog_();
  const state = {}, shift = {};
  dates.forEach(d => { state[d] = dayState_(log, d); shift[d] = dayState_(shiftLog, d); });

  const sh = freshSheet_(CFG.OT_VIEW_PREFIX + p.key);
  const H = VIEW_HEAD.length;
  const nCol = H + dates.length + OT_TAIL.length;
  const HOLIDAY = '#FFF2B2', OFF = '#E3E6E1';

  // ไม่ merge หัวเรื่อง ด้วยเหตุผลเดียวกับชีทรอบ (ตรึงคอลัมน์ไม่ได้)
  sh.getRange(1, 1).setValue('รวม OT วันที่ ' + p.label)
    .setFontWeight('bold').setFontSize(12).setHorizontalAlignment('left');

  sh.getRange(2, 1, 1, H).setValues([VIEW_HEAD]);
  const dateCells = dates.map(d => { const q = ymdParts_(d); return new Date(q[0], q[1] - 1, q[2]); });
  sh.getRange(2, H + 1, 1, dates.length).setValues([dateCells]).setNumberFormat('d-mmm');
  sh.getRange(2, H + dates.length + 1, 1, OT_TAIL.length).setValues([OT_TAIL]);
  sh.getRange(2, 1, 1, nCol).setFontWeight('bold').setHorizontalAlignment('center');
  dates.forEach((d, i) => {
    if (dateCells[i].getDay() === 0) sh.getRange(2, H + 1 + i).setBackground(HOLIDAY);
  });

  // ช่อง = ชั่วโมงที่อนุมัติแล้ว (ตัวเลข) หรือ "(รอ) n" ผลรวมนับเฉพาะที่อนุมัติแล้ว
  const colors = [];
  const body = emps.map(e => {
    let sum = 0, holidays = 0;
    const bg = [];
    const cells = dates.map(d => {
      const s = (state[d] || {})[e.code] || {};
      const off = ((shift[d] || {})[e.code] || {}).ok;
      bg.push(s.ok && s.ok.holiday ? HOLIDAY : (!s.ok && off && off.shift === 'หยุด' ? OFF : null));
      if (s.ok) { sum += s.ok.hours; if (s.ok.holiday) holidays++; }
      if (s.pending) return CFG.PENDING + otLabel_(s.pending);
      // วันหยุดเขียนเป็นข้อความด้วย ("3 ชม. (วันหยุด)" / "ทำงานวันหยุด") ไม่พึ่งสีอย่างเดียว:
      // ระบบ hrsupport อ่านไฟล์ .xlsx ที่ดาวน์โหลดจากชีทนี้ไปคิดเงิน สีเป็นข้อมูลที่หายง่ายเกินไป
      if (!s.ok) return '';
      return s.ok.holiday ? otLabel_(s.ok) : s.ok.hours;
    });
    colors.push(bg);
    return viewHead_(e).concat(cells, [sum, holidays || '']);
  });

  if (body.length) {
    codeAsText_(sh, body.length);
    sh.getRange(4, 1, body.length, nCol).setValues(body);
    const area = sh.getRange(4, H + 1, body.length, dates.length);
    // สีวันหยุดมาจากข้อมูลในบันทึก สคริปต์ลงสีให้ใหม่ทุกครั้งที่สร้างชีท จึงไม่หายเหมือนสีที่ระบายมือ
    area.setBackgrounds(colors).setHorizontalAlignment('center');
    sh.getRange(4, H + dates.length + 1, body.length, OT_TAIL.length).setFontWeight('bold').setHorizontalAlignment('center');
    sh.setConditionalFormatRules([
      SpreadsheetApp.newConditionalFormatRule().whenTextStartsWith(CFG.PENDING)
        .setBackground('#FFE4C4').setFontColor('#8A4B08').setRanges([area]).build()
    ]);
    emps.forEach((e, r) => dates.forEach((d, c) => {
      const s = (state[d] || {})[e.code] || {};
      if (s.pending) sh.getRange(4 + r, H + 1 + c).setNote('รออนุมัติ #' + s.pending.reqId + ' โดย ' + s.pending.by);
    }));
  }

  // หมายเหตุสีใต้ตาราง
  const noteRow = 4 + body.length + 1;
  sh.getRange(noteRow, 1, 3, 2).setValues([['หมายเหตุ', ''], ['', 'วันหยุดที่มาทำงาน'], ['', 'วันหยุดไม่มาทำงาน']]);
  sh.getRange(noteRow + 1, 1).setBackground(HOLIDAY);
  sh.getRange(noteRow + 2, 1).setBackground(OFF);

  sh.setFrozenRows(3);
  sh.setFrozenColumns(VIEW_HEAD.length);
  sh.setColumnWidth(2, 180);
  SpreadsheetApp.flush();
  return sh.getName();
}

/* ================= ย้ายข้อมูลจากชีทเดิม (ครั้งเดียว) ================= */

/**
 * อ่านชีท "รหัสพนักงาน" แบบกว้าง แล้วเติมลงชีท พนักงาน + บันทึกเวร
 * รันซ้ำได้ ระบบจะข้ามคนและวันที่ที่ย้ายไปแล้ว
 */
function migrateFromLegacy() {
  const ss = ss_();
  const sh = ss.getSheetByName(CFG.LEGACY_SHEET);
  if (!sh) throw new Error('ไม่พบชีท "' + CFG.LEGACY_SHEET + '" (ถ้าย้ายเสร็จแล้วไม่ต้องรันซ้ำ)');
  setup();

  const lastCol = sh.getLastColumn();
  const lastRow = sh.getLastRow();

  // แถว 2 ตั้งแต่คอลัมน์ F (ถัดจากชื่อเล่น): เก็บทุกช่องที่เป็นวันที่ ข้ามช่องว่างระหว่างบล็อกได้
  const head = sh.getRange(2, 6, 1, Math.max(lastCol - 5, 1)).getValues()[0];
  const cols = [];
  head.forEach((v, i) => { if (v instanceof Date) cols.push({ ymd: ymd_(v), col: 6 + i }); });
  if (!cols.length) throw new Error('ไม่พบวันที่ในแถว 2 ของชีท "' + CFG.LEGACY_SHEET + '"');

  const grid = sh.getRange(4, 1, Math.max(lastRow - 3, 1), lastCol).getDisplayValues();

  const existing = {};
  readEmployees_().forEach(e => (existing[e.code] = e));
  const done = {};
  readLog_().forEach(r => (done[r.ymd + '|' + r.code] = 1));

  const newEmps = [];
  const newLogs = [];
  const now = new Date();

  for (let i = 0; i < grid.length; i++) {
    const r = grid[i];
    const code = String(r[0]).trim();
    if (code === 'หมายเหตุ') break;
    if (!code) continue;

    if (!existing[code]) {
      const row = [];
      row[EMP_COL.code - 1] = code;
      row[EMP_COL.name - 1] = String(r[1]).trim();
      row[EMP_COL.nick - 1] = String(r[4]).trim();
      row[EMP_COL.dept - 1] = String(r[3]).trim();
      row[EMP_COL.lineName - 1] = String(r[2]).trim();
      row[EMP_COL.from - 1] = '';
      row[EMP_COL.to - 1] = '';
      row[EMP_HEADERS.length - 1] = 'ย้ายจากชีทเดิม';
      newEmps.push(row);
      existing[code] = { code: code, label: String(r[4]).trim() || shortName_(String(r[1])) || code };
    }
    const label = existing[code].label || code;

    cols.forEach(c => {
      const v = String(r[c.col - 1] || '').trim().replace(CFG.PENDING, '');
      if (!v || done[c.ymd + '|' + code]) return;
      const row = [];
      row[LOG_COL.ymd - 1] = c.ymd;
      row[LOG_COL.code - 1] = code;
      row[LOG_COL.label - 1] = label;
      row[LOG_COL.shift - 1] = v;
      row[LOG_COL.status - 1] = CFG.ST_OK;
      row[LOG_COL.reqId - 1] = '';
      row[LOG_COL.by - 1] = 'ย้ายจากชีทเดิม';
      row[LOG_COL.approver - 1] = '';
      row[LOG_COL.at - 1] = now;
      newLogs.push(row);
    });
  }

  if (newEmps.length) {
    const es = need_(CFG.EMP_SHEET);
    es.getRange(Math.max(es.getLastRow(), 1) + 1, 1, newEmps.length, EMP_HEADERS.length).setValues(newEmps);
  }
  appendLog_(newLogs);
  SpreadsheetApp.flush();

  const msg = 'ย้ายข้อมูลแล้ว: พนักงานใหม่ ' + newEmps.length + ' คน, บันทึกเวร ' + newLogs.length + ' แถว' +
    ' (ช่วง ' + cols[0].ymd + ' ถึง ' + cols[cols.length - 1].ymd + ')';
  console.log(msg);
  return msg;
}

/* ================= รอบวันที่ ================= */

/** รอบที่ครอบคลุมวันนี้: 26 เดือนก่อน ถึง 25 เดือนนี้ */
function period_(ymd) {
  const q = ymdParts_(ymd);
  let ey = q[0], em = q[1];
  if (q[2] >= CFG.CUT_DAY) { em++; if (em > 12) { em = 1; ey++; } }
  let sy = ey, sm = em - 1;
  if (sm < 1) { sm = 12; sy--; }
  return {
    key: (ey + 543) + '-' + p2_(em),
    start: mkYmd_(sy, sm, CFG.CUT_DAY),
    end: mkYmd_(ey, em, CFG.CUT_DAY - 1),
    label: CFG.CUT_DAY + ' ' + TH_MONTHS_FULL[sm - 1] + ' ' + (sy + 543) +
           ' - ' + (CFG.CUT_DAY - 1) + ' ' + TH_MONTHS_FULL[em - 1] + ' ' + (ey + 543)
  };
}
function nextPeriod_(p) { return period_(addDays_(p.end, 1)); }
function prevPeriod_(p) { return period_(addDays_(p.start, -1)); }
function periodDates_(p) { return datesBetween_(p.start, p.end); }

function datesBetween_(a, b) {
  const out = [];
  for (let d = a; d <= b; d = addDays_(d, 1)) out.push(d);
  return out;
}

/* ================= เครื่องมือย่อย ================= */

function normShift_(s) {
  s = String(s || '').trim().replace(/:/g, '.').replace(/\s+/g, '');
  if (CFG.STATUSES.indexOf(s) >= 0) return s;
  const m = s.match(/^(\d{1,2})\.(\d{2})-(\d{1,2})\.(\d{2})$/);
  if (!m || +m[1] > 23 || +m[3] > 23 || +m[2] > 59 || +m[4] > 59) {
    throw new Error('รูปแบบเวลาไม่ถูกต้อง "' + s + '" (ตัวอย่าง 21.00-05.00)');
  }
  return (+m[1]) + '.' + m[2] + '-' + ('0' + (+m[3])).slice(-2) + '.' + m[4]; // เช่น 8.00-17.00, 21.00-05.00
}

function shiftSortKey_(s) {
  const m = String(s).replace(CFG.PENDING, '').match(/^(\d{1,2})\.(\d{2})/);
  return m ? (+m[1]) * 60 + (+m[2]) : 10000;
}

function groupByShift_(entries) {
  const g = {};
  entries.forEach(e => (g[e.shift] = g[e.shift] || []).push(e.label));
  return Object.keys(g).sort((a, b) => shiftSortKey_(a) - shiftSortKey_(b)).map(k => ({ shift: k, names: g[k] }));
}

function summaryText_(entries) {
  return groupByShift_(entries).map(g => g.shift + ': ' + g.names.join(', ')).join('\n');
}

function shortName_(name) {
  return String(name).replace(/^(น\.ส\.|นางสาว|นาย|นาง)\s*/, '').split(/\s+/)[0];
}

const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const TH_DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

function thDate_(ymd, withDay) {
  const p = ymdParts_(ymd);
  const d = new Date(p[0], p[1] - 1, p[2]);
  return (withDay ? TH_DAYS[d.getDay()] + ' ' : '') + p[2] + ' ' + TH_MONTHS[p[1] - 1] + ' ' + String(p[0] + 543).slice(-2);
}

function ymdParts_(s) { return String(s).split('-').map(Number); }
function p2_(n) { return ('0' + n).slice(-2); }
function mkYmd_(y, m, d) { return y + '-' + p2_(m) + '-' + p2_(d); }
function addDays_(ymd, n) {
  const q = ymdParts_(ymd);
  const t = new Date(q[0], q[1] - 1, q[2] + n);
  return mkYmd_(t.getFullYear(), t.getMonth() + 1, t.getDate());
}
function toYmd_(v) { return v instanceof Date ? ymd_(v) : String(v == null ? '' : v).trim(); }

function indexBy_(list) { const o = {}; list.forEach(e => (o[e.code] = e)); return o; }
function safeJson_(v, dflt) { try { return JSON.parse(v); } catch (e) { return dflt; } }
function need_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('ไม่พบชีท "' + name + '" (กด Run ฟังก์ชัน setup ก่อน)');
  return sh;
}
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function tz_() { return ss_().getSpreadsheetTimeZone(); }
function ymd_(d) { return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd'); }
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
