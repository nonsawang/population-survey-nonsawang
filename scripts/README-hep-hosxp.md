# คู่มือเชื่อมต่อ HBV / HCV Screening → HOSxP (ระยะที่ 2)

เอกสารนี้สรุปขั้นตอนติดตั้ง ตรวจสอบ ทดลองเขียน 1 ราย และเปิดใช้การส่งข้อมูลคัดกรองไวรัสตับอักเสบ B (HBV) / C (HCV) จากหน้า `/hosxp-review#hep-queue` เข้า HOSxP บนเครื่อง LAN ของ รพ.สต. อย่างปลอดภัย

---

## 1. ภาพรวมค่าตั้งต้น (Catalog รพ.สต.บ้านโนนสว่าง)

- **แผนก / คลินิก / แพทย์ / โรคหลัก / สิทธิ**:
  - แผนก (`main_dep`): `048` (ฝ่ายส่งเสริมสุขภาพ)
  - ความเชี่ยวชาญ (`spclty`): `15` (อื่นๆ)
  - ผู้ตรวจ (`doctor`): `0029` (กฤตพล)
  - รหัสวินิจฉัย (`icd10` / `pdx`): `Z115`
  - สิทธิการรักษา (`pttype`): `PP` (`pcode = UC`, `paidst = 02`)
  - รหัสสถานบริการ (`dest_hospcode`): `05080`
- **HBV (ไวรัสตับอักเสบ B)**:
  - `lab_items_code = 10215` (`07HBsAg Rapid test`)
  - `opitemrece.icode = '3905559'` (`billcode = 36318`, `nhso_adp_type_id = 15`, `nhso_adp_code = 36318`, ราคา `50` บาท)
  - `pp_special_code`: **ผลบวก (`Positive`) = `1B0100`** | **ผลลบ (`Negative`) = `1B0101`**
- **HCV (ไวรัสตับอักเสบ C)**:
  - `lab_items_code = 10216` (`07HCV Rapid test`)
  - `opitemrece.icode = '3905560'` (`billcode = 351425`, `nhso_adp_type_id = 15`, `nhso_adp_code = 351425`, ราคา `50` บาท)
  - `pp_special_code`: **ผลบวก (`Positive`) = `1B0110`** | **ผลลบ (`Negative`) = `1B0111`**
- **กติกาตรวจซ้ำตลอดชีพ (All-time Duplicate Protection)**:
  - ระบบตรวจ `lab_order` (`10215`/`10216`), `opitemrece` (`3905559`/`3905560`), `pp_special JOIN ovst JOIN pp_special_type` (`1B0100/101/110/111`) และ `survey_hep_import_ledger` ทุกวันที่ย้อนหลังตลอดชีพ
  - หากเคยมี HBV ใน HOSxP แล้ว → ระบบจะ **ข้าม HBV และเขียนเฉพาะ HCV (50 บาท)** และในทางกลับกัน; หากมีครบทั้งคู่แล้วจะแจ้ง `ALL_HEP_ALREADY_EXIST` (ไม่สร้าง Visit ซ้ำ)

---

## 2. ขั้นตอนติดตั้งตาราง Ledger (ครั้งเดียวบน HOSxP)

เปิดโปรแกรม **HOSxP PCU → SQL Query** คัดลอกคำสั่งด้านล่างทั้งหมด (ไม่มี comment `--` และไม่มี `;`) วางแล้วกดปุ่ม **`Exec`** (หากมีหน้าต่างแจ้ง `Invalid data packet` สำหรับคำสั่ง DDL ให้กด `OK` แล้วตรวจต่อในขั้นตอนที่ 3):

```sql
CREATE TABLE IF NOT EXISTS survey_hep_import_ledger (
  ledger_key VARCHAR(64) NOT NULL PRIMARY KEY,
  person_id VARCHAR(32) NOT NULL,
  virus_type VARCHAR(8) NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  vn VARCHAR(13) NOT NULL,
  hn VARCHAR(9) NOT NULL,
  screen_date DATE NOT NULL,
  lab_order_number INT NOT NULL,
  lab_result VARCHAR(20) NOT NULL,
  pp_special_code VARCHAR(16) NOT NULL,
  fee_code VARCHAR(20) NOT NULL,
  imported_at DATETIME NOT NULL,
  policy_version VARCHAR(40) NOT NULL,
  UNIQUE KEY survey_hep_hn_virus (hn, virus_type),
  KEY survey_hep_person (person_id),
  KEY survey_hep_vn (vn)
) ENGINE=InnoDB
```

---

## 3. ตรวจสอบ Read-Only Preflight (ไม่แก้ไขข้อมูลใดๆ)

เปิด PowerShell ในโฟลเดอร์โปรเจกต์ `C:\Users\tie_k\population-survey-nonsawang`:

```powershell
Set-Location 'C:\Users\tie_k\population-survey-nonsawang'
node scripts/hosxp-hep-preflight.cjs
```

ผลลัพธ์ที่พร้อมใช้งานต้องแสดง:
- `"catalogVerified": true`
- `"ledgerInstalled": true`
- `"readyToWrite": true`
- `"issues": []`

---

## 4. ทดสอบ Dry-Run และทดลองเขียนจริง 1 ราย

1. บนหน้าเว็บ **`/hosxp-review#hep-queue`** เลือกรายชื่อที่แยกผล HBV/HCV และตรวจ CID ถูกต้องแล้ว กดปุ่ม **🚀 อนุมัติส่ง LAN**
2. ทดสอบ Dry-Run (อ่านอย่างเดียว):

```powershell
node scripts/hosxp-hep-import.cjs --all-approved --limit=5
```

3. ทดลองเขียนจริง 1 ราย (Triple Gate — ล้างตัวแปรสภาพแวดล้อมหลังรันทุกครั้ง):

```powershell
$env:HOSXP_IMPORT_ENABLED='true'
node scripts/hosxp-hep-import.cjs --person=<person_id> --write --confirm-hep-write
Remove-Item Env:HOSXP_IMPORT_ENABLED
```

---

## 5. จุดตรวจสอบในโปรแกรม HOSxP GUI หลังเขียนสำเร็จ

เปิดผู้รับบริการใน HOSxP PCU ตามวันที่คัดกรอง (`vstdate`) และเลข `VN` ที่ได้:
1. **OPD Visit**: แผนก `048` (ฝ่ายส่งเสริมสุขภาพ), แพทย์ `0029`, สิทธิ `PP`, รหัสโรคหลัก `Z115`
2. **ห้องปฏิบัติการ (Lab)**: ใบสั่ง 1 ใบ มีรายการ `10215` (HBsAg) / `10216` (HCV) และผล `Negative` / `Positive` ตรงตามที่บันทึก
3. **ค่าบริการ (Item / Money)**: มี `3905559` (50 บ.) และ/หรือ `3905560` (50 บ.) รวมยอดสิทธิ `PP` เท่ากับ 50 หรือ 100 บาท
4. **บัญชีพิเศษ (PP Special)**: มีรหัส `1B0100`/`1B0101` (HBV) และ/หรือ `1B0110`/`1B0111` (HCV) ตรงขั้วผลบวก/ผลลบ และสถานที่บริการ `1` หรือ `2` ถูกต้อง
5. **การปิดสิทธิ / Authen**: ปิดสิทธิ PPFS ตามรอบปกติของ รพ.สต. (ระบบจะ sync auth/finance status ในรอบอัตโนมัติถัดไป)

---

## 6. การส่งอัตโนมัติทุก 1 นาที บน LAN

- ตัวรันอัตโนมัติ Windows Task Scheduler `\Nonsawang-FIT-AutoImport` (`scripts/hosxp-fit-auto.cjs`) จะเรียก `scripts/hosxp-hep-auto.cjs` ต่อจากคิว FIT และ Screening 2570 ทุก 1 นาที (รอบละไม่เกิน 5 คน)
- หากต้องการปิดการส่ง HBV/HCV อัตโนมัติชั่วคราว (โดยไม่กระทบ FIT หรือ Screening 2570) ให้เพิ่ม `"hepEnabled": false` ลงในไฟล์ `lan-runtime/auto.json`

---

## 7. ปิดสิทธิ์ สปสช. (Close Rights & Authen Writeback — ระยะที่ 3)

ระบบปิดสิทธิ์ HBV/HCV ใช้รหัสบริการ **`PG0060001`** (`nhso-claim-detail`) ยอด **`50.00` บาท** (ตรวจ 1 ตัว หรือกรณีข้ามตัวเดิม) หรือ **`100.00` บาท** (ตรวจคู่ HBV + HCV) โดยตรวจสอบยอดจริงจาก `survey_hep_import_ledger`, `opitemrece` และ `vn_stat` ก่อนยิง API สปสช. และเขียน `authen_code` กลับ `visit_pttype.auth_code` อัตโนมัติ

### 7.1 ติดตั้งตาราง `survey_hep_close_ledger` (ครั้งเดียวบน HOSxP)

เปิด **HOSxP PCU → SQL Query** วางคำสั่งจาก [hosxp-hep-close-ledger.sql](./hosxp-hep-close-ledger.sql) ด้านล่าง (ไม่มี `--` และไม่มี `;`) แล้วกด **`Exec`**:

```sql
CREATE TABLE IF NOT EXISTS survey_hep_close_ledger (
  id CHAR(36) NOT NULL PRIMARY KEY,
  intent_id CHAR(36) NOT NULL,
  person_id VARCHAR(32) NOT NULL,
  zone VARCHAR(16) NOT NULL,
  hcode VARCHAR(5) NOT NULL,
  vn VARCHAR(13) NOT NULL,
  service_code VARCHAR(32) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  transaction_id CHAR(36) NOT NULL,
  owner_id CHAR(36) NOT NULL,
  state VARCHAR(24) NOT NULL,
  total_amount INT NOT NULL,
  seq VARCHAR(100) NULL,
  authen_code VARCHAR(100) NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY survey_hep_close_intent (intent_id),
  UNIQUE KEY survey_hep_close_tx (transaction_id),
  UNIQUE KEY survey_hep_close_visit (zone, hcode, vn, service_code),
  KEY survey_hep_close_person (person_id),
  KEY survey_hep_close_state (state)
) ENGINE=InnoDB
```

จากนั้นรัน `node scripts/hosxp-hep-preflight.cjs` เพื่อตรวจว่า `"closeLedgerInstalled": true` และ `"readyToClose": true`

### 7.2 ขั้นตอนใช้งานสำหรับเจ้าหน้าที่ (วันเดียวกันกับที่คัดกรอง)

1. บนหน้า **`/screening`** (แท็บ `ไวรัสตับอักเสบ B/C`) บันทึกผลแยก HBV/HCV ของวันนี้
2. ในกล่อง **ปิดสิทธิ์โดยเจ้าหน้าที่ (สปสช.)** กด **⚡ อนุมัติผลและส่งเข้าคิวสร้าง VN (HOSxP) ทันที**
3. รอตัวเชื่อม LAN สร้าง VN ภายใน ~1 นาที แล้วกด **รีเฟรชสถานะความพร้อม / เลข VN**
4. เสียบบัตรประชาชนผู้รับบริการ กด **1. อ่านบัตรเพื่อตรวจผู้รับบริการ** → ตรวจสอบผลและยอดเงิน (`50.00` หรือ `100.00` บาท) → ติ๊กยืนยัน → กด **3. ยืนยันเข้าคิวปิดสิทธิ์ HBV/HCV**
5. ตัวเชื่อม LAN จะยิง API สปสช. และเขียน `authen_code` กลับ `visit_pttype.auth_code` ใน HOSxP อัตโนมัติ (หรือหากปิดสิทธิ์ด้วยมือใน HOSxP GUI ระบบจะตรวจพบและอัปเดตสถานะ `🔐 ปิดสิทธิ์แล้ว` บนเว็บให้อัตโนมัติเช่นกัน)

### 7.3 ปิดระบบปิดสิทธิ์ HBV/HCV อัตโนมัติชั่วคราว

- เพิ่ม `"hepCloseEnabled": false` ลงในไฟล์ `lan-runtime/auto.json` (ไม่กระทบ FIT หรือการนำเข้า HBV/HCV Visit)

