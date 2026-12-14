# ตัวเชื่อมนำเข้าผลคัดกรองภาวะสุขภาพประจำปี 2570 ลง HOSxP (ระยะที่ 2)

เอกสารนี้สรุปขั้นตอนการติดตั้ง ตรวจสอบสิทธิ์ ใช้งานจริง และข้อควรระวังสำหรับตัวเชื่อม LAN ระหว่างระบบสำรวจประชากรโนนสว่างกับฐานข้อมูล HOSxP (`ovst`, `ovst_seq`, `opdscreen`, `ovstdiag`, `vn_stat`, `visit_pttype`, `pp_special`, และ `survey_screening2570_ledger`)

---

## 1. ภาพรวมความปลอดภัย (Safety Design)

- **Explicit Approval Only**: ตัวเชื่อมจะดึงเฉพาะรายชื่อที่เจ้าหน้าที่กด **"🚀 อนุมัติส่ง LAN"** ในหน้า **ตรวจสอบก่อนส่ง HOSxP** → แท็บ **คัดกรอง 2570 (1B / DMHT)** (`/hosxp-review#screening-2570`) แล้วเท่านั้น (`status = approved_for_lan`) และปฏิเสธรหัสชั่วคราว `P-...` หรือเลขบัตรประชาชนไม่ครบ/ไม่ถูกหลักเกณฑ์ตั้งแต่หน้าเว็บ
- **Strict Identity Guard & Row Lock**: ใน HOSxP จะล็อกแถว `patient` และ `person` ด้วย `CID` (`FOR UPDATE`), ตรวจชื่อ–นามสกุล วันเกิด และ `HN` ตรงกัน 1:1, ตรวจสถานะไม่เสียชีวิต/ไม่จำหน่าย
- **Duplicate `pp_special` Protection**: ตรวจรหัส `1B` ที่มีอยู่แล้วใน HOSxP ตลอดปีงบประมาณ 2570 โดย JOIN `pp_special -> ovst -> pp_special_type` (เพราะใน HOSxP จริงบางรายการไม่ได้เก็บ `pp_special_code` ไว้ในตาราง `pp_special` โดยตรง) และข้ามรหัสที่มีแล้ว (โหมด `skip_existing_codes`)
- **Write Gate 3 ชั้น**: ค่าเริ่มต้นเป็นโหมดอ่านอย่างเดียว (`dry_run`) หากจะเขียนจริงต้องครบทั้ง `HOSXP_IMPORT_ENABLED=true` ใน `.env.sync`, แฟล็ก `--write`, แฟล็ก `--confirm-screening2570-write` และติดตั้งตาราง Ledger แล้ว

---

## 2. การติดตั้งครั้งแรก (One-Time Setup)

1. ให้ผู้ดูแลฐานข้อมูล HOSxP รันไฟล์ [scripts/hosxp-screening2570-ledger.sql](file:///c:/Users/tie_k/population-survey-nonsawang/scripts/hosxp-screening2570-ledger.sql) ในฐานข้อมูล HOSxP (MySQL) จำนวน 1 ครั้ง เพื่อสร้างตาราง `survey_screening2570_ledger` (`ENGINE=InnoDB`)
   - *หมายเหตุ*: ไม่ต้องรัน SQL migration ใด ๆ เพิ่มเติมใน Supabase เพราะตัวเชื่อมใช้โครงสร้างคิวเดิมผ่าน `annual_health_screenings_2570` และ `activity_logs` (`SCREENING_2570_HOSXP_SYNC`)
2. ตรวจสอบไฟล์ตั้งค่า [config/hosxp-screening2570.json](file:///c:/Users/tie_k/population-survey-nonsawang/config/hosxp-screening2570.json) (ตั้งค่าเริ่มต้นให้ตรงบริบท รพ.สต.บ้านโนนสว่าง: แผนก `048`, spclty `15`, แพทย์ `0029`, ICD-10 `Z000`, สถานที่ `2` นอกสถานบริการ, รหัสหน่วย `05080`)

---

## 3. ลำดับคำสั่งรันบนเครื่อง LAN

### ขั้นที่ 1: ตรวจสอบ Catalog และโครงสร้างตาราง (Read-Only)
```powershell
node scripts/hosxp-screening2570-preflight.cjs
```
ผลลัพธ์ต้องได้ `"catalogVerified": true` และ `"ppCodesSummary": { "expected": 61, "active": 61 }` และหลังติดตั้ง SQL แล้วต้องเห็น `"ledgerInstalled": true` และ `"readyToWrite": true`

### ขั้นที่ 2: ทดสอบจับคู่คิวที่อนุมัติแล้วแบบไม่เขียนข้อมูล (Dry-Run)
```powershell
node scripts/hosxp-screening2570-import.cjs --all-approved --limit=5
```
หรือรายบุคคล:
```powershell
node scripts/hosxp-screening2570-import.cjs --person=<person_id>
```

### ขั้นที่ 3: ทดลองนำเข้าจริง 1 รายแรก และตรวจในโปรแกรม HOSxP
ตั้งค่า `HOSXP_IMPORT_ENABLED=true` ใน `.env.sync` (ไม่ต้องใส่ข้อมูลส่วนตัวหรือรหัสผ่านในคำสั่ง) แล้วรัน:
```powershell
node scripts/hosxp-screening2570-import.cjs --person=<person_id> --write --confirm-screening2570-write
```
หลังจบ ให้เปิด HOSxP GUI ตรวจสอบ Visit (`VN`) ของคนไข้รายนั้น:
- ข้อมูลคัดกรอง `opdscreen` (น้ำหนัก ส่วนสูง รอบเอว BMI ความดัน BP1/BP2 ชีพจร `pe`, `smoking_type_id`, `drinking_type_id`)
- วินิจฉัย `Z000` แผนก `048` ฝ่ายส่งเสริมสุขภาพ
- รายการ `PP Special` (`1B...` รวมคัดกรองมะเร็งเต้านม `1B0030`/`1B0031` / `1K...`) ทุกตัวครบถ้วน สถานที่ `2` (นอกสถานบริการ)
- หากตรวจผ่านแล้ว จึงทยอยรันแบบจำกัดจำนวนต่อรอบ:
```powershell
node scripts/hosxp-screening2570-import.cjs --all-approved --limit=5 --write --confirm-screening2570-write
```

### ขั้นที่ 4: การรันอัตโนมัติบนเครื่อง LAN ทุก 1 นาที (`\Nonsawang-FIT-AutoImport`)
- ระบบผูก `scripts/hosxp-screening2570-auto.cjs` (`reconcile()`) เข้ากับรอบการทำงานทุก 1 นาทีของ [scripts/hosxp-fit-auto.cjs](file:///c:/Users/tie_k/population-survey-nonsawang/scripts/hosxp-fit-auto.cjs) เรียบร้อยแล้ว
- เมื่อเจ้าหน้าที่กด **`🚀 อนุมัติส่ง LAN`** บนหน้า `/hosxp-review#screening-2570` เครื่อง LAN จะดึงคิวไปลง HOSxP อัตโนมัติ (รอบละไม่เกิน 5 คน) โดยไม่ต้องตั้ง `HOSXP_IMPORT_ENABLED=true` ทิ้งไว้สำหรับสคริปต์รันมือ
- สามารถตรวจสอบผลลัพธ์ของทุกรอบได้ที่ [lan-runtime/auto.log](file:///c:/Users/tie_k/population-survey-nonsawang/lan-runtime/auto.log) (มองหาฟิลด์ `s2570_imported` / `s2570_conflicts`) และสามารถหยุดชั่วคราวได้ตลอดเวลาด้วยการเพิ่ม `"screening2570Enabled": false` ใน [lan-runtime/auto.json](file:///c:/Users/tie_k/population-survey-nonsawang/lan-runtime/auto.json)

### ขั้นที่ 5: การเขียนคัดกรอง DM/HT บัญชี 1 / PCU อัตโนมัติ (ระยะที่ 3)
- เมื่อ `"writeDmht": true` (ค่าเริ่มต้นใน [config/hosxp-screening2570.json](file:///c:/Users/tie_k/population-survey-nonsawang/config/hosxp-screening2570.json)) ตัวเชื่อมจะบันทึกข้อมูลคัดกรอง DM/HT สำหรับผู้รับบริการอายุ **35 ปีขึ้นไป** ที่มีค่าความดัน (BP) หรือน้ำตาล (DTX) เข้าตาราง `person_dmht_screen_summary`, `person_dmht_risk_screen_head`, `person_dmht_nhso_screen`, `person_ht_risk_bp_screen` และ `person_dm_fgc_screen` ใน Transaction เดียวกัน
- หากผู้รับบริการรายนั้นมีบันทึกคัดกรอง DM/HT ปีงบ 2570 ใน HOSxP อยู่แล้ว (`last_screen_datetime` ไม่ว่าง หรือมีหัวใบคัดกรองแล้ว) ระบบจะ **ข้ามอัตโนมัติ** (`dmhtStatus: skipped_already_screened`) โดยไม่เขียนทับข้อมูลเดิมใน HOSxP
- สามารถปิดเฉพาะส่วน DM/HT ได้ตลอดเวลาด้วยการเปลี่ยน `"writeDmht": false` ใน [config/hosxp-screening2570.json](file:///c:/Users/tie_k/population-survey-nonsawang/config/hosxp-screening2570.json)

---

## 4. หมายเหตุเฉพาะของชุดรหัสใน HOSxP รพ.สต.บ้านโนนสว่าง

1. **รหัสบุหรี่ `1B50` (หัวข้อกระดาษ)** → ในตาราง `pp_special_type` ของ HOSxP ไม่มี `1B50` โดยตรง มีเฉพาะรหัสย่อย `1B501`–`1B506` และ `1B509` (ไม่ระบุรายละเอียด) ตัวเชื่อมจะเรียก `normalizePpCodesForHosxp`:
   - ถ้ามีรหัสย่อย `1B501`–`1B506` อยู่แล้ว → ตัด `1B50` ออกอัตโนมัติ
   - ถ้ามีแต่ `1B50` ไม่มีรหัสย่อย → แปลงเป็น `1B509` ให้อัตโนมัติ
2. **รหัสภาวะขาดสารอาหาร MNA (`1K12` vs `1K14`)**:
   - แบบประเมิน 2570 ใช้ `1K10` (ปกติ), `1K11` (เสี่ยง), `1K12` (ขาดสารอาหารตามคู่มือฟอร์ม) ซึ่งทั้ง `1K10`, `1K11`, `1K12` **เปิดใช้งาน (`is_active='Y'`)** ครบใน HOSxP ของหน่วยบริการ
   - *(ข้อมูลอ้างอิงจาก Catalog จริง)*: ในตาราง `pp_special_type` ของ HOSxP แสดงชื่อ `1K12 = พบเสี่ยงต่อการขาดสารอาหาร ได้จัดทำ Care Plan` และ `1K14 = พบขาดสารอาหาร` ดังนั้นเจ้าหน้าที่สามารถตรวจสอบความสอดคล้องในรายงานกรมอนามัย/HDC ของหน่วยบริการเพิ่มเติมได้ตามดุลยพินิจ โดยตัวเชื่อมจะส่งตรงตามรหัสที่แบบฟอร์ม 2570 คำนวณ (`1K10`/`1K11`/`1K12`) ทั้งหมด active ใน HOSxP 61/61 รหัส
3. **ค่าน้ำตาล `DTX` (`opdscreen.fbs`)**: ค่าเริ่มต้น `"writeFbs": false` เพื่อไม่เขียนค่า DTX ปลายนิ้วลงช่อง `fbs` (Venous Blood Glucose) เว้นแต่หน่วยบริการกำหนดนโยบายเฉพาะ
