# จุดอ่านบัตรกลาง (Remote Card Reader Station)

ช่วยให้เจ้าหน้าที่ที่ใช้ **มือถือ / แท็บเล็ต / iPad** สามารถอ่านบัตรประชาชนจากเครื่องอ่าน USB ที่เสียบไว้กับ PC/โน้ตบุ๊ก 1 เครื่องผ่านระบบเว็บ HTTPS ได้ทันที (ทั้งโหมดกดอ่านตามสั่ง และโหมด **Auto-listen** เสียบบัตรปุ๊บเด้งเข้าจอปั๊บ) โดยไม่ติด Mixed Content / Local Network block

## ขั้นตอนติดตั้ง (ทำครั้งเดียว)

1. **ติดตั้งตารางใน Supabase SQL Editor**
   - เปิดไฟล์ `migrations/20261221_remote_card_station.sql`
   - กด **Run** ใน Supabase SQL Editor (รันซ้ำได้ปลอดภัย)

2. **เตรียมเครื่อง PC/โน้ตบุ๊กที่จุดลงทะเบียน**
   - เสียบเครื่องอ่านบัตรประชาชน USB **เพียง 1 เครื่อง**
   - เปิดโปรแกรม **NHSO SmartCard Agent** (`http://127.0.0.1:8189`) หรือ **E-Form Agent** (`http://127.0.0.1:8444`) อย่างใดอย่างหนึ่งทิ้งไว้ (ตัวเชื่อมรองรับทั้ง 2 โปรแกรมอัตโนมัติ)
   - ตรวจสอบว่าไฟล์ `.env.sync` ในโฟลเดอร์โปรเจกต์มี `SUPABASE_URL` (https) และ `SUPABASE_SERVICE_ROLE_KEY` อยู่แล้ว

3. **เปิดโปรแกรมตัวเชื่อมจุดอ่านบัตร** (เลือกแบบใดแบบหนึ่ง — **ไม่ต้องแก้ PowerShell ExecutionPolicy**):
   - **แบบแนะนำ — เปิดอัตโนมัติแบบซ่อนหน้าต่างทุกครั้งที่เปิดเครื่อง Windows (ไม่ต้อง Admin):**
     ```powershell
     cd C:\Users\tie_k\population-survey-nonsawang
     node scripts/card-station-autostart.cjs install --station=desk-1 --label="จุดลงทะเบียน 1"
     ```
     คำสั่งจัดการเพิ่มเติม:
     - ตรวจสถานะ & log ล่าสุด: `node scripts/card-station-autostart.cjs status`
     - สั่งเริ่ม/หยุดทันที: `node scripts/card-station-autostart.cjs start` / `stop`
     - ยกเลิกการเปิดอัตโนมัติ: `node scripts/card-station-autostart.cjs uninstall`
   - **แบบเปิดดูหน้าต่างเอง (ชั่วคราว/ออกหน่วย):**
     ```powershell
     node scripts/remote-card-station.cjs --station=desk-1 --label="จุดลงทะเบียน 1"
     ```
     หรือดับเบิลคลิกไฟล์ `scripts\start-card-station.cmd` *(ถ้าต้องการปิดโหมดส่งอัตโนมัติ ให้เติม `--no-auto-push`)*

## วิธีใช้งานบนมือถือ / แท็บเล็ต / iPad

1. เปิดเว็บระบบที่หน้า **สำรวจครัวเรือน**, **คัดกรอง**, หรือ **ปิดสิทธิ์** (บัญชี `staff` / `admin`)
2. ตรงกล่อง **📡 แหล่งอ่านบัตร** เลือกจุดอ่านบัตรที่ออนไลน์อยู่ (เช่น `จุดลงทะเบียน 1`)
3. เลือกใช้งานได้ 2 แบบ:
   - **กดอ่านตามสั่ง:** เสียบบัตรที่ PC → กดปุ่ม **อ่านบัตรจากจุดกลาง** บนมือถือ
   - **Auto-listen (รับผลอัตโนมัติ):** เปิดสวิตช์ `⚡ รับผลอัตโนมัติเมื่อเสียบบัตร` → พอเสียบบัตรใบใหม่ที่ PC ข้อมูลจะเด้งเข้ามือถือภายใน ~1–2 วินาที
4. ผลอ่านบัตรจะหมดอายุอัตโนมัติภายใน **90 วินาที** (ปรับได้ 60–120 วินาทีด้วย `-Ttl`) และเมื่อถอดบัตรออกระบบจะล้างข้อมูลบัตรล่าสุดทิ้งทันที

## ความปลอดภัย
- ข้อมูลส่งผ่าน HTTPS + API ของระบบ (ตรวจสอบ session และสิทธิ์ `staff`/`admin`)
- ตาราง `remote_card_stations` และ `remote_card_requests` เปิด RLS และเข้าถึงได้เฉพาะ `service_role`
- รายการจุดอ่าน (`GET ?action=stations`) ไม่ส่งเลขบัตรหรือชื่อ-สกุลผู้ป่วย
- ตัวเชื่อมบน PC เชื่อมต่อเฉพาะ `http://127.0.0.1:8444` / `http://127.0.0.1:8189` (loopback) และ **ไม่พิมพ์เลขบัตร/ชื่อผู้ป่วยลงหน้าจอ log**

## ชุดไฟล์พกพา (Portable ZIP สำหรับแฟลชไดรฟ์ / เพิ่มเครื่องใหม่)

สร้างชุดติดตั้งแบบไม่ต้องก๊อปทั้งโปรเจกต์ ไม่ต้อง `npm install` และมี `runtime/node.exe` ติดมาในตัว:

```powershell
node scripts/build-portable-card-station.cjs
```

จะได้ไฟล์ `lan-runtime/portable-card-station/Nonsawang-CardStation-Portable.zip` (ตัดรหัสผ่าน HOSxP และตัวแปรอื่นที่ไม่เกี่ยวข้องออก เหลือเฉพาะ `SUPABASE_URL` กับ `SUPABASE_SERVICE_ROLE_KEY`)

วิธีใช้บนเครื่องใหม่:
1. แตกไฟล์ ZIP ไปไว้ที่ `C:\NonsawangCardStation`
2. ดับเบิลคลิก `1-Install-CardStation.cmd` แล้วกรอกรหัสจุด (เช่น `desk-2`) และชื่อจุด (เช่น `จุดลงทะเบียน 2`)
3. ตรวจสถานะได้ด้วย `2-Check-Status.cmd`, รีสตาร์ทด้วย `3-Restart-CardStation.cmd`, และถอนด้วย `4-Uninstall-CardStation.cmd`
