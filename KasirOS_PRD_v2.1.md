# KASIROS — Product Requirements Document (PRD)
## AI-Driven Business Operating System for Restaurant & Café
### Version 2.1.0 | Mei 2026 | CONFIDENTIAL

---

## METADATA DOKUMEN

| Field | Value |
|-------|-------|
| Nama Produk | KasirOS |
| Versi PRD | 2.1.0 |
| Target Platform | Web App (Next.js PWA), Mobile App (Flutter) |
| Deployment Target | Google Cloud Run — asia-southeast2 (Jakarta) |
| Klasifikasi | CONFIDENTIAL — Internal Use Only |
| Author | Tim Produk KasirOS |
| Last Updated | Mei 2026 |
| Status | FINAL — Ready for Development |

---

## DAFTAR ISI

1. [Pendahuluan & Visi Produk](#1-pendahuluan--visi-produk)
2. [Arsitektur Sistem & Technology Stack](#2-arsitektur-sistem--technology-stack)
3. [Engine 1 — POS Core Engine](#3-engine-1--pos-core-engine)
4. [Engine 2 — Inventory Intelligence Engine](#4-engine-2--inventory-intelligence-engine)
5. [Engine 3 — Master Barang Enterprise](#5-engine-3--master-barang-enterprise)
6. [Engine 4 — Procurement Engine](#6-engine-4--procurement-engine)
7. [Engine 5 — CRM + Sales Engine](#7-engine-5--crm--sales-engine)
8. [Engine 6 — Finance Engine](#8-engine-6--finance-engine)
9. [Engine 7 — Executive Engine (CEO Dashboard)](#9-engine-7--executive-engine-ceo-dashboard)
10. [Engine 8 — Defense Engine (Anti-Fraud)](#10-engine-8--defense-engine-anti-fraud)
11. [Engine 9 — Knowledge Lock Engine](#11-engine-9--knowledge-lock-engine)
12. [Modul HR & Payroll](#12-modul-hr--payroll)
13. [Modul Supplier Management](#13-modul-supplier-management)
14. [Integration Hub (Engine 10)](#14-integration-hub-engine-10)
15. [AI Layer — 9 Modul AI Proprietary](#15-ai-layer--9-modul-ai-proprietary)
16. [Sistem Metode Pembayaran Indonesia Lengkap](#16-sistem-metode-pembayaran-indonesia-lengkap)
17. [Sistem Laporan Komprehensif](#17-sistem-laporan-komprehensif)
18. [Fitur Offline-First Architecture](#18-fitur-offline-first-architecture)
19. [Sistem Backup Database](#19-sistem-backup-database)
20. [Keamanan & Compliance](#20-keamanan--compliance)
21. [Performa & SLA](#21-performa--sla)
22. [User Roles & Access Control](#22-user-roles--access-control)
23. [Notifikasi & Komunikasi](#23-notifikasi--komunikasi)
24. [Onboarding & Setup](#24-onboarding--setup)
25. [Roadmap & Milestone](#25-roadmap--milestone)
26. [Non-Negotiable Rules](#26-non-negotiable-rules)
27. [Appendix](#27-appendix)

---

# 1. PENDAHULUAN & VISI PRODUK

## 1.1 Ringkasan Eksekutif

KasirOS adalah **AI-driven Business Operating System** yang dirancang khusus untuk industri Food & Beverage Indonesia, mencakup restoran fine dining, café multi-outlet, food court, cloud kitchen, dan franchise F&B. Sistem ini menggabungkan **10 engine bisnis terintegrasi** + **9 modul AI proprietary** dalam satu platform yang sulit ditiru kompetitor.

KasirOS bukan sekadar aplikasi kasir. Ini adalah **sistem operasi bisnis lengkap** yang mengelola seluruh aspek operasional dari transaksi kasir, inventory intelligence, keuangan setara software akuntansi profesional, CRM, HR, hingga competitive intelligence — semua dalam satu dashboard yang bisa diakses owner dari mana saja.

## 1.2 Problem Statement

Bisnis restoran dan café di Indonesia menghadapi 7 masalah utama yang belum terpecahkan secara terintegrasi:

1. **Kebocoran kas** tidak terdeteksi — refund palsu, void curang, diskon tidak sah
2. **Bahan baku boros** — tidak ada tracking konsumsi vs penjualan yang akurat
3. **Owner buta data** — tidak ada laporan real-time yang mudah dipahami tanpa akuntan
4. **Staff tidak termonitor** — kinerja, kehadiran, dan risiko fraud tidak terukur
5. **Multi-outlet chaos** — tidak ada konsolidasi data antar cabang yang real-time
6. **Supplier tidak terkelola** — tidak ada scoring, comparison, dan kontrak terpusat
7. **Customer tidak diretain** — tidak ada sistem loyalitas dan churn prevention yang cerdas

## 1.3 Value Proposition

| Untuk Siapa | Pain yang Diatasi | Value KasirOS |
|-------------|-------------------|---------------|
| Owner/Founder | Buta kondisi bisnis real-time | CEO Dashboard + Daily War Report AI |
| Manager Operasional | Multi-outlet sulit dikontrol | Konsolidasi multi-cabang 1 dashboard |
| Chef/Head Kitchen | Stok bahan tidak terprediksi | AI Inventory Predictor + Auto PO |
| Finance/Akuntan | Laporan manual memakan waktu | Auto P&L, Cashflow, Export PDF |
| HR Manager | Payroll rumit, absensi manual | Payroll otomatis + BPJS + PPh 21 |
| Kasir | Transaksi lambat, banyak error | POS cepat, offline-first, anti-fraud |

## 1.4 Target Market Utama

- **Restoran Fine Dining** — manajemen menu kompleks, reservasi, table management
- **Café Chain** — multi-outlet, loyalty program, delivery integration
- **Food Court** — multi-tenant, split billing, cashier pooling
- **Cloud Kitchen** — order aggregator, inventory ketat, zero waste target
- **Franchise F&B** — standardisasi SOP, royalty tracking, central reporting
- **Restoran Keluarga/UMKM** — simplifikasi tanpa mengorbankan fitur penting

## 1.5 Competitive Moat (Sulit Ditiru)

| Fitur | Kompetitor Terbaik | KasirOS | Keunggulan |
|-------|--------------------|---------|------------|
| AI Fraud Score per Staff | Tidak ada | ✅ | Butuh 2 tahun data untuk copy |
| Knowledge Lock Engine | Tidak ada | ✅ | Private AI dari data bisnis sendiri |
| 3-Way Matching + Kolusi Detect | Hanya ERP besar | ✅ | Pertama di aplikasi kasir Indonesia |
| Daily War Report AI | Tidak ada | ✅ | Proprietary AI model |
| Margin Leak Root Cause | Tidak ada | ✅ | Bukan laporan biasa — WHY analysis |
| Offline-First PWA | Moka/Majoo butuh internet | ✅ | POS tetap jalan saat internet mati |
| Competitor Intelligence | Tidak ada | ✅ | Weekly automated intel report |

---

# 2. ARSITEKTUR SISTEM & TECHNOLOGY STACK

## 2.1 Technology Stack

| Layer | Teknologi | Justifikasi |
|-------|-----------|-------------|
| Frontend Web | Next.js 15 + React 19 + Tailwind CSS | SSR/SSG, SEO, PWA support penuh |
| Mobile App | Flutter 3.x (iOS & Android) | Single codebase, native performance |
| Backend API | Node.js + Fastify + TypeScript | High throughput, type-safe, fast |
| Database Primary | Cloud SQL PostgreSQL 16 (HA) | ACID compliance, managed, backup otomatis |
| Vector/AI Memory | Supabase pgvector | RAG pipeline, knowledge base, semantic search |
| Cache Layer | Cloud Memorystore Redis 7 | Session, POS real-time cache, rate limiting |
| File Storage | Google Cloud Storage (GCS) | Media upload, PDF laporan, backup files |
| AI Engine | Vertex AI + OpenAI GPT-4.1 | Fraud detection, forecasting, advisor AI |
| Automation | Cloud Workflows + Cloud Scheduler | Backup terjadwal, PO auto-generate, report kiriman |
| Realtime | Cloud Pub/Sub + WebSocket | Live dashboard, multi-device sync, KDS |
| Auth | Self-hosted email+password (scrypt, HS256 JWT) + Cloud IAM for infra | Multi-tenant, RBAC, future SSO/MFA |
| Offline | PWA + IndexedDB + Service Worker | POS tetap operasi tanpa internet |
| CDN | Cloud CDN + Firebase Hosting | Asset delivery, global edge, caching |
| Monitoring | Cloud Monitoring + Error Reporting | SLA 99.9%, alert otomatis, log terpusat |
| PDF Engine | Puppeteer + Chromium (Cloud Run) | Server-side PDF generation berkualitas tinggi |
| Background Jobs | Cloud Tasks + Cloud Run Jobs | Import massal, backup, report generation |

## 2.2 Google Cloud Services

| Service GCP | Fungsi | Region |
|-------------|--------|--------|
| Cloud Run | Container hosting API & frontend | asia-southeast2 (Jakarta) |
| Cloud SQL PostgreSQL | Database utama HA + automated backup | asia-southeast2 |
| Cloud Storage (GCS) | Media, PDF, backup dump | asia-southeast2 |
| Cloud Memorystore | Redis cache, session store | asia-southeast2 |
| Cloud Pub/Sub | Event streaming, realtime sync | asia-southeast2 |
| Cloud Scheduler | Backup terjadwal, report otomatis | asia-southeast2 |
| Cloud Workflows | Orchestrasi proses kompleks multi-step | asia-southeast2 |
| Cloud CDN | Static asset delivery | Global edge + Jakarta POP |
| Vertex AI | AI inference, embedding, forecasting | asia-southeast1 (Singapore) |
| Self-hosted auth (apps/api/.../auth) | Autentikasi multi-tenant — email+password, scrypt, HS256 JWT | Co-located dengan API |
| Cloud Armor | WAF, DDoS protection | Global |
| Secret Manager | API keys, credentials, enkripsi keys | asia-southeast2 |
| Cloud Logging | Audit trail, monitoring, debug | asia-southeast2 |
| Artifact Registry | Docker image registry | asia-southeast2 |
| Cloud Tasks | Async job queue | asia-southeast2 |
| Cloud Run Jobs | Batch processing (import, export) | asia-southeast2 |

## 2.3 Multi-Tenant Architecture

- **Isolasi Data**: Row Level Security (RLS) PostgreSQL — setiap query otomatis di-inject `WHERE tenant_id = :current_tenant`
- **Schema**: Single database, multi-tenant dengan tenant_id di setiap tabel
- **Superadmin**: Akses hanya via Cloud IAM service account terpisah — tidak melalui aplikasi
- **Tenant Provisioning**: Otomatis saat registrasi merchant baru — buat schema, seed data default, setup GCS bucket

## 2.4 CI/CD Pipeline

| Stage | Tool | Trigger | SLA |
|-------|------|---------|-----|
| Build | Cloud Build + Docker | Push to main | < 3 menit |
| Unit Test | Jest + Supertest | Pre-build | Coverage > 85% |
| Integration Test | Playwright + Postman | Post-build | < 5 menit |
| Security Scan | Container Analysis + Trivy | Pre-deploy | Zero CRITICAL vuln |
| Deploy Staging | Cloud Run (staging) | Auto post-test | < 2 menit |
| Smoke Test | Playwright E2E | Post-staging | < 5 menit |
| Deploy Production | Cloud Run — Traffic split 10%→100% | Manual approval | < 5 menit |

---

# 3. ENGINE 1 — POS CORE ENGINE

## 3.1 Deskripsi
Mesin utama transaksi kasir yang dirancang untuk kecepatan, keandalan, dan anti-fraud. Beroperasi penuh offline tanpa kehilangan data. Mendukung semua skenario transaksi restoran dan café dari yang sederhana hingga paling kompleks.

## 3.2 Manajemen Meja & Ruangan (Table Management)

### 3.2.1 Setup Layout
- Buat dan edit layout ruangan secara visual dengan drag-and-drop (Ruang Dalam, Teras, VIP, Bar, Rooftop)
- Setiap ruangan dapat memiliki denah meja berbentuk persegi, lingkaran, atau custom
- Kapasitas per meja (jumlah kursi) dapat diset
- Label meja bebas: "Meja 1", "VIP-A", "Bar-1", dll
- QR Code unik per meja — customer scan untuk order mandiri (opsional)
- Status meja real-time: Available (hijau), Occupied (merah), Reserved (kuning), Dirty (abu)

### 3.2.2 Operasional Meja
- Buka meja baru — pilih jumlah tamu (pax)
- Split meja — 1 meja → 2+ bill terpisah untuk tamu berbeda
- Merge meja — gabung 2+ meja menjadi 1 bill
- Pindah meja — transfer order aktif ke meja lain tanpa kehilangan data
- Tambah tamu ke meja yang sudah aktif
- Timer per meja — tampil berapa lama meja sudah digunakan
- Riwayat meja — siapa kasir yang buka, jam buka, jam tutup, total transaksi

## 3.3 Proses Transaksi POS

### 3.3.1 Alur Order
1. Pilih tipe order: **Dine-in** (pilih meja), **Take Away**, **Delivery** (pilih platform), **Pre-order**
2. Tambah item ke cart — via touchscreen, barcode scan, PLU code, atau pencarian nama
3. Modifikasi item: pilih variant, catatan khusus per item ("tanpa bawang", "pedas level 3")
4. Kirim ke dapur (Kitchen Display System / Kitchen Printer) per station
5. Proses pembayaran dengan metode apa pun
6. Cetak struk / kirim struk digital (email, WhatsApp)
7. Tutup transaksi — stok otomatis terkurang, laporan terupdate

### 3.3.2 Fitur Transaksi Lengkap
- **Multi-item cart** — tambah, kurangi, hapus item dengan mudah
- **Split bill** — bagi tagihan per orang atau per item tertentu
- **Split payment** — bayar 1 tagihan dengan 2–5 metode berbeda sekaligus
- **Partial payment** — bayar sebagian dulu, sisa bayar nanti (untuk catering/event)
- **Hold order** — simpan pesanan sementara, lanjutkan nanti (max 50 hold order aktif)
- **Open item** — input nama dan harga manual untuk item tidak ada di master
- **Void item** — batalkan 1 item dari order (butuh approval supervisor)
- **Void transaksi** — batalkan seluruh transaksi (butuh PIN supervisor)
- **Refund** — kembalikan uang ke customer (partial atau full), pilih metode kembalian
- **Return item** — terima barang kembali, tambah stok, kembalikan uang
- **Diskon per item** — diskon nominal atau persentase per item
- **Diskon per transaksi** — diskon keseluruhan tagihan
- **Custom tax** — PPN 11% default, bisa override per item atau per outlet
- **Service charge** — biaya layanan % dari subtotal (bisa diaktifkan per outlet)
- **Gratuity** — tip opsional dari customer
- **Multi-currency** — terima USD, SGD, MYR (kurs manual)
- **Rounding** — pembulatan ke kelipatan 100 atau 500 rupiah (konfigurasi)
- **Customer note** — catatan untuk keseluruhan order
- **Priority order** — tandai order sebagai prioritas untuk dapur

### 3.3.3 Fitur Khusus Kasir
- **Quick Add** — tombol shortcut 8 produk favorit di layar utama POS
- **Search** — cari produk by nama, SKU, barcode
- **Barcode Scanner** — USB, Bluetooth, dan kamera smartphone
- **Cash Calculator** — hitung kembalian otomatis dengan numpad
- **Recent Orders** — akses 10 transaksi terakhir kasir ini
- **Print** — cetak struk via ESC/POS thermal printer, Bluetooth printer
- **Struk Digital** — kirim PDF via email atau WhatsApp
- **Receipt Customization** — logo, alamat, pesan footer, no. telepon, media sosial
- **Duplicate Receipt** — cetak ulang struk transaksi lama

### 3.3.4 Shift Management
- Buka shift — input uang awal (float) di cash drawer
- Monitor transaksi real-time selama shift berjalan
- Tutup shift — hitung uang kas fisik vs sistem, cetak laporan shift
- Laporan shift: total penjualan, per metode bayar, void, refund, diskon diberikan
- Transfer shift — serah terima ke kasir berikutnya
- Multi-kasir 1 shift — beberapa kasir aktif bersamaan di outlet yang sama

## 3.4 Kitchen Display System (KDS) & Kitchen Printer

### 3.4.1 Kitchen Display
- Tampilan order per station dapur: **Grill, Cold Kitchen, Bar, Bakery, Hot Kitchen, Pastry**
- Setiap order tampil dengan: nomor meja, nomor order, item, catatan khusus, waktu masuk
- Timer per order: hijau (< 5 mnt), kuning (5–10 mnt), merah (> 10 mnt)
- Tandai item selesai dimasak (item by item atau sekaligus)
- Bump order — tandai order siap disajikan, notifikasi ke kasir/waiter
- Recall — tampilkan kembali order yang sudah di-bump
- Sound alert untuk order baru
- Konfigurasi tampilan: ukuran font, warna tema, jumlah kolom

### 3.4.2 Kitchen Printer
- Cetak tiket dapur otomatis saat order dikirim ke kitchen
- Multi-printer per station (max 5 kitchen printer per outlet)
- Format tiket: nomor meja, nomor order, kasir, item + catatan, waktu
- Re-print tiket jika ada perubahan order

## 3.5 Multi-Outlet & Multi-Device

### 3.5.1 Multi-Outlet
- Satu akun dapat mengelola 1–unlimited outlet
- Setiap outlet memiliki: konfigurasi pajak sendiri, harga sendiri (opsional override), printer sendiri, kasir sendiri
- Transfer stok antar outlet
- Laporan per outlet atau konsolidasi semua outlet
- Owner dapat melihat semua outlet dari 1 dashboard

### 3.5.2 Multi-Device
- Satu outlet dapat diakses dari banyak device sekaligus (unlimited)
- Sinkronisasi real-time: order di device A langsung tampil di device B
- Device role: Kasir Terminal, KDS, Customer Display, Manager View
- Tablet, laptop, PC, smartphone — semua platform didukung
- Concurrent session management — tidak saling konflik

---

# 4. ENGINE 2 — INVENTORY INTELLIGENCE ENGINE

## 4.1 Deskripsi
Sistem manajemen inventori cerdas yang dirancang untuk restoran besar dengan ratusan hingga ribuan SKU bahan baku. Menggabungkan tracking fisik akurat dengan prediksi AI untuk mencegah kehabisan stok dan pemborosan.

## 4.2 Master Bahan Baku

### 4.2.1 Data Identifikasi Bahan Baku
| Field | Tipe | Keterangan |
|-------|------|------------|
| SKU Bahan Baku | VARCHAR(50) | Auto-generate atau manual, unik per tenant |
| Nama Bahan | VARCHAR(200) | Nama standar bahan baku |
| Nama Alias / Nama Dapur | VARCHAR(200) | Nama yang digunakan di dapur |
| Kategori Bahan | FK → Kategori | Nabati, Hewani, Bumbu, Minuman, Packaging, Kimia, dll |
| Sub-Kategori | FK → SubKategori | Pengelompokan lebih detail |
| Unit Stok | FK → Unit | Satuan penyimpanan (kg, liter, pcs, pak, bal, botol) |
| Unit Beli | FK → Unit | Satuan pembelian (karung 25kg, krat 12 btl) |
| Conversion Factor | DECIMAL(10,4) | Konversi unit beli → unit stok |
| Supplier Utama | FK → Supplier | Supplier default untuk reorder |
| Supplier Alternatif | FK[] → Supplier | Backup supplier jika utama tidak available |
| Kode Supplier | VARCHAR(50) | Kode item di katalog supplier |
| Halal Certified | BOOLEAN | Flag sertifikasi halal MUI |
| BPOM Registered | VARCHAR(50) | Nomor registrasi BPOM jika ada |
| Barcode / QR | VARCHAR(100) | Barcode kemasan untuk penerimaan barang |
| Tags | TEXT[] | Label bebas: #kritis #prioritas #seasonal |

### 4.2.2 Data Stok & Reorder
| Field | Tipe | Keterangan |
|-------|------|------------|
| Min Stock Level | DECIMAL(10,2) | Batas minimum — trigger reorder alert |
| Max Stock Level | DECIMAL(10,2) | Batas maksimum — trigger stop-order alert |
| Reorder Point | DECIMAL(10,2) | Titik reorder berbasis average daily usage |
| Reorder Quantity | DECIMAL(10,2) | Jumlah default saat buat PO reorder |
| Lead Time | INTEGER (hari) | Waktu pengiriman dari supplier |
| Safety Stock | DECIMAL(10,2) | Buffer stok untuk antisipasi keterlambatan supplier |
| Average Daily Usage | DECIMAL(10,2) | Dihitung otomatis dari historis 30 hari |

### 4.2.3 Data Penyimpanan
| Field | Tipe | Keterangan |
|-------|------|------------|
| Shelf Life | INTEGER (hari) | Masa simpan bahan baku |
| Storage Condition | ENUM | Suhu ruang / Chiller 2–8°C / Freezer -18°C / Kering |
| Storage Location | FK → Gudang | Gudang/rak default penyimpanan |
| FEFO Enabled | BOOLEAN | Wajib FEFO (First Expired First Out) atau tidak |
| Min Temperature | DECIMAL(5,1) | Suhu minimum penyimpanan (°C) |
| Max Temperature | DECIMAL(5,1) | Suhu maksimum penyimpanan (°C) |
| Humidity Requirement | VARCHAR(50) | Persyaratan kelembaban (opsional) |

## 4.3 Manajemen Gudang (Multi-Warehouse)

### 4.3.1 Setup Gudang
- Buat unlimited gudang/lokasi penyimpanan per outlet:
  - Gudang Utama
  - Walk-in Cooler / Chiller
  - Freezer
  - Dry Storage / Rak Kering
  - Bar Storage
  - Gudang Minuman
  - Cold Room
  - Chemical Storage (sabun, sanitizer)
- Setiap gudang memiliki: nama, tipe (ambient/chiller/freezer), kapasitas (volume/berat), lokasi fisik, PIC
- Zone → Rack → Bin — lokasi spesifik dalam gudang (opsional untuk akurasi tinggi)
- Transfer antar gudang dengan dokumentasi lengkap
- Transfer antar outlet dengan approval workflow

### 4.3.2 IoT Integration (Opsional)
- Integrasi sensor suhu IoT (Bluetooth/WiFi) per gudang chiller/freezer
- Alert otomatis jika suhu keluar dari range yang ditetapkan
- Log suhu per jam untuk audit HACCP
- Dashboard monitoring suhu real-time

## 4.4 Mutasi Stok

### 4.4.1 Tipe Mutasi
| Tipe Mutasi | Trigger | Dokumen Referensi |
|-------------|---------|-------------------|
| Stock In — PO Received | Goods Receipt dari Purchase Order | GRN Number |
| Stock In — Manual | Input langsung oleh staf inventory | Manual IN Ref |
| Stock In — Production | Output produksi dapur (semi-finished goods) | Prod Order No |
| Stock Out — Penjualan | Auto dari resep saat transaksi POS dikonfirmasi | Transaction ID |
| Stock Out — Manual | Pemakaian langsung bukan dari resep | Manual OUT Ref |
| Stock Out — Production | Konsumsi bahan baku untuk produksi | Prod Order No |
| Adjustment (+) | Koreksi positif dari opname | Opname Session ID |
| Adjustment (-) | Koreksi negatif dari opname | Opname Session ID |
| Transfer In | Menerima dari gudang/outlet lain | Transfer Order ID |
| Transfer Out | Mengirim ke gudang/outlet lain | Transfer Order ID |
| Waste / Disposal | Pembuangan bahan kadaluarsa atau rusak | Waste Log ID |
| Opening Stock | Input stok awal setup pertama | Setup Session ID |
| Return to Supplier | Kembalikan barang ke supplier | Return PO ID |

### 4.4.2 Validasi Mutasi
- Tidak bisa keluar lebih dari stok yang tersedia (configurable: bisa block atau warning)
- Setiap mutasi wajib ada referensi dokumen
- Mutasi Void/Adjustment membutuhkan approval supervisor
- Immutable audit trail — setiap mutasi tercatat permanen dengan hash

## 4.5 Batch & Lot Tracking

### 4.5.1 Sistem Batch
- Setiap Goods Receipt otomatis membuat **Batch** dengan:
  - Nomor batch unik (auto-generate: BT-YYYYMMDD-XXXX)
  - Nomor LOT dari supplier (input manual)
  - Tanggal produksi / manufacturing date
  - Tanggal penerimaan (GRD — Goods Receipt Date)
  - Tanggal expired
  - Supplier yang mengirim
  - Harga beli per unit
  - Gudang penyimpanan
  - Quantity yang diterima
  - Status: Active, Consumed, Expired, Disposed
- **FEFO** (First Expired First Out) — sistem otomatis alokasikan batch dengan expired paling dekat untuk digunakan pertama
- **FIFO** (First In First Out) — alternatif metode jika tidak ada expiry date
- Trace batch: bisa lacak dari bahan baku → produk jadi yang terjual (farm-to-fork traceability)
- Batch recall — tandai batch tertentu sebagai recalled, block dari penggunaan, notifikasi outlet terdampak

### 4.5.2 Expiry Management
- Alert expiry: 30 hari, 14 hari, 7 hari, 3 hari, 1 hari sebelum expired (konfigurasi)
- Dashboard expiry: tampilkan semua batch yang akan expired dikelompokkan per range waktu
- Rekomendasi AI: "Nasi Matang batch BT-001 habis besok — jual segera atau disposal"
- Workflow disposal: log pembuangan + alasan + foto (opsional) + nilai kerugian
- Laporan waste: ringkasan nilai bahan yang terbuang per periode

## 4.6 Stock Opname

### 4.6.1 Alur Stock Opname
1. **Buat Session** — tentukan tanggal, gudang target, PIC, metode (full/partial/cycle count)
2. **Lock Stok** — freeze mutasi stok selama opname berlangsung (opsional)
3. **Print Count Sheet** — cetak daftar item beserta stok sistem sebagai panduan hitung
4. **Input Hasil Hitung** — input qty aktual per item (bisa via barcode scan)
5. **Perbandingan Otomatis** — sistem tampilkan variansi: sistem vs fisik per item
6. **Review Variansi** — highlight item dengan selisih > threshold (configurable)
7. **Approval Supervisor** — supervisor review dan setujui atau reject adjustment
8. **Commit Adjustment** — mutation stok otomatis sesuai variansi yang disetujui
9. **Laporan Opname** — PDF laporan lengkap dengan variansi, nilai selisih, tanda tangan

### 4.6.2 Fitur Tambahan Opname
- **Cycle Count** — opname per kategori secara bergilir tanpa perlu tutup dapur
- **Blind Count** — hitung tanpa melihat angka sistem (mencegah bias)
- **Multiple Counter** — 2 orang hitung terpisah, sistem bandingkan hasilnya
- **Photo Evidence** — upload foto kondisi stok saat opname
- **History Opname** — riwayat semua opname sebelumnya dengan trend variansi

## 4.7 Resep & Bill of Materials (BOM)

### 4.7.1 Struktur Resep
Setiap produk jadi dapat memiliki resep multi-level:
- **Level 1** — resep utama: daftar bahan baku + kuantitas per 1 porsi
- **Level 2** — resep semi-finished: bahan baku → produk setengah jadi → produk jadi
- **Level 3** — resep kompleks: multi-step production dengan intermediate product

| Field Resep | Tipe | Keterangan |
|-------------|------|------------|
| Ingredient | FK → Bahan Baku | Bahan yang digunakan |
| Quantity | DECIMAL(10,4) | Jumlah bahan per 1 unit produk jual |
| Unit | FK → Unit | Unit bahan (gram, ml, lembar, dll) |
| Waste Factor | DECIMAL(5,2) % | Faktor susut/trimming (contoh: 5% untuk daging) |
| Actual Qty | DECIMAL(10,4) | Qty efektif = Qty × (1 + Waste Factor) |
| Alt Ingredient | FK → Bahan Baku | Bahan pengganti jika stok darurat |
| Is Optional | BOOLEAN | Bahan opsional — tidak block jika habis |
| Notes | TEXT | Instruksi: "cincang halus", "goreng tersendiri" |
| Station | FK → Kitchen Station | Diproses di station mana |

### 4.7.2 HPP Otomatis
- HPP per porsi = Σ (harga_beli_terbaru × qty_actual per ingredient)
- Update otomatis setiap ada perubahan harga beli bahan baku
- Tampilkan margin per produk: (harga jual - HPP) / harga jual × 100%
- Alert jika margin produk turun di bawah threshold yang ditetapkan
- History HPP — tracking perubahan biaya produksi dari waktu ke waktu

## 4.8 AI Inventory Intelligence

| Fitur AI | Deskripsi Detail |
|----------|-----------------|
| Predictive Stock-out | Prediksi hari stok habis per item berbasis rata-rata pemakaian 7/14/30 hari. Konfidensitas ditampilkan (%). Alert otomatis H-3 sebelum prediksi habis |
| Seasonal Demand Forecast | Adjust prediksi berdasarkan pola musiman: Lebaran, akhir tahun, liburan sekolah, hari hujan, event lokal |
| Auto PO Generation | Saat stok mencapai reorder point, generate draft PO otomatis ke supplier default dengan qty optimal |
| Waste Pattern Analysis | Identifikasi bahan baku dengan waste rate tinggi. Rekomendasi: kurangi stok max, ubah resep, ganti supplier |
| Ghost Inventory Detection | Deteksi item ada di sistem tapi tidak pernah bergerak > 30 hari. Bisa indikasi pencatatan salah atau item discontinue |
| Shrinkage Anomaly | Deteksi kehilangan stok yang tidak wajar dibanding penjualan. Flag per shift untuk investigasi |
| Ingredient Substitution | Saat stok darurat, AI sarankan bahan pengganti berdasarkan resep database dan kompatibilitas nutrisi |
| COGS Real-time | Update HPP semua produk secara real-time setiap ada perubahan harga beli bahan baku |
| Optimal Order Qty | Hitung jumlah pemesanan optimal (EOQ — Economic Order Quantity) untuk minimasi biaya pesan + simpan |

---

# 5. ENGINE 3 — MASTER BARANG ENTERPRISE

## 5.1 Deskripsi
Modul manajemen produk grade enterprise yang dirancang untuk restoran besar dengan ratusan hingga ribuan SKU. Mendukung variant produk kompleks, upload multi-media, resep bertingkat, import/export massal, dan integrasi menu digital. Standar template menyamai Qasir.id dengan penambahan fitur profesional untuk bisnis F&B skala besar.

## 5.2 Hierarki Produk

### 5.2.1 Struktur Kategori
```
Department (Level 1)
  └── Kategori (Level 2)
        └── Sub-Kategori (Level 3)
              └── Produk / SKU (Level 4)
                    └── Variant (Level 5) [opsional]
```

Contoh hierarki restoran:
```
FOOD (Department)
  └── Main Course (Kategori)
        └── Noodle (Sub-Kategori)
              └── Mie Ayam Bakso (SKU-001)
                    └── Regular, Large, Extra Large (Variants)
BEVERAGE (Department)
  └── Hot Drinks (Kategori)
        └── Coffee (Sub-Kategori)
              └── Kopi Susu Signature (SKU-002)
                    └── Hot/Iced × Regular/Large (Variants)
```

## 5.3 Atribut Master Produk Lengkap

### 5.3.1 Data Identifikasi
| Field | Tipe | Wajib | Keterangan |
|-------|------|-------|------------|
| SKU | VARCHAR(50) | Ya | Auto-generate (P-XXXX) atau manual, unik per tenant |
| Barcode / QR Code | VARCHAR(100) | Tidak | EAN-13, Code128, QR, manual input |
| PLU Code | VARCHAR(20) | Tidak | Price Look-Up untuk POS touchscreen |
| Nama Produk | VARCHAR(200) | Ya | Nama tampil di POS, struk, menu digital |
| Nama Alias | VARCHAR(200) | Tidak | Nama singkat / nama dapur (KDS) |
| Nama Bahasa Inggris | VARCHAR(200) | Tidak | Untuk restoran internasional / menu bilingual |
| Deskripsi Singkat | TEXT | Tidak | Tampil di menu digital & customer display (max 150 char) |
| Deskripsi Lengkap | TEXT | Tidak | Untuk website/app menu, marketing |
| Department | FK → Department | Ya | Hierarki Level 1 |
| Kategori | FK → Category | Ya | Hierarki Level 2 |
| Sub-Kategori | FK → SubCategory | Tidak | Hierarki Level 3 |
| Tags | TEXT[] | Tidak | #bestseller #vegan #spicy #new #seasonal |
| Internal Notes | TEXT | Tidak | Catatan internal, tidak tampil ke customer |

### 5.3.2 Data Harga
| Field | Tipe | Keterangan |
|-------|------|------------|
| Harga Jual Default | DECIMAL(15,2) | Harga standar berlaku di semua outlet |
| Harga Modal (HPP) | DECIMAL(15,2) | Manual override jika tidak pakai resep |
| Harga Modal Auto | DECIMAL(15,2) | Kalkulasi otomatis dari resep (read-only) |
| Multi-Level Pricing | JSON | Harga berbeda per outlet / zone / customer tier |
| Harga Member | DECIMAL(15,2) | Override untuk member loyalty |
| Harga Happy Hour | DECIMAL(15,2) + schedule | Berlaku pada jadwal tertentu |
| Harga Grosir | DECIMAL(15,2) + min qty | Harga khusus untuk pembelian di atas qty tertentu |
| Currency | ENUM(IDR) | Default IDR — multi-currency opsional |
| Include Tax | BOOLEAN | PPN 11% sudah termasuk (inclusive) atau belum (exclusive) |
| Tax Rate Override | DECIMAL(5,2) | Override PPN per produk jika berbeda dari default outlet |
| Service Charge Override | BOOLEAN | Exclude produk tertentu dari service charge |

### 5.3.3 Data Operasional
| Field | Tipe | Keterangan |
|-------|------|------------|
| Unit Jual | FK → Unit | Satuan saat transaksi POS (pcs, porsi, gelas, botol, kg) |
| Unit Produksi | FK → Unit | Satuan dalam resep |
| Conversion Factor | DECIMAL(10,4) | Konversi unit jual → unit produksi |
| Preparation Time | INTEGER (menit) | Estimasi waktu masak untuk KDS timer |
| Kitchen Station | FK → Station | Printer/KDS yang menerima order (Grill, Bar, Cold Kitchen) |
| Printer Struk | FK → Printer | Printer kasir untuk item ini |
| Min Order Qty | DECIMAL(10,2) | Minimum pemesanan (untuk catering/pre-order) |
| Max Order Qty | DECIMAL(10,2) | Batas maksimum per transaksi |
| Serving Size | VARCHAR(50) | "200 gram", "300 ml", "2 pcs" |
| Calorie Count | INTEGER | Untuk restoran health-conscious (per serving) |
| Allergen Info | TEXT[] | Array: gluten, lactose, nuts, shellfish, egg, soy, wheat |
| Spice Level | ENUM(0–5) | 0=tidak pedas, 1=mild, 2=medium, 3=hot, 4=xhot, 5=extreme |
| Is Halal Certified | BOOLEAN | Sertifikasi halal MUI |
| Is Vegetarian | BOOLEAN | Cocok untuk vegetarian |
| Is Vegan | BOOLEAN | Cocok untuk vegan |
| Is Gluten Free | BOOLEAN | Bebas gluten |
| Sort Order | INTEGER | Urutan tampil di POS dan menu digital |
| Display Color | HEX | Warna background item di POS grid view |
| Emoji / Icon | VARCHAR(10) | Emoji untuk tampilan cepat di POS |

### 5.3.4 Data Status & Availability
| Field | Tipe | Keterangan |
|-------|------|------------|
| Status | ENUM | Active, Inactive, Draft, Discontinued, Seasonal |
| Available Outlets | FK[] → Outlet | Produk hanya tersedia di outlet tertentu |
| Available Schedule | JSON | Hari + jam ketersediaan (contoh: hanya Senin-Jumat 11–14) |
| Is Soldout | BOOLEAN (per outlet) | Flag habis sementara, reset saat restock |
| Out of Stock Behavior | ENUM | Hide / Show (unavailable) / Notify customer |
| Pre-Order Only | BOOLEAN | Harus pesan H-1 atau lebih |
| Min Notice Hours | INTEGER | Minimal jam sebelumnya untuk pre-order |

### 5.3.5 Data SEO & Digital
| Field | Tipe | Keterangan |
|-------|------|------------|
| SEO Title | VARCHAR(60) | Judul untuk menu online |
| Meta Description | VARCHAR(160) | Deskripsi untuk menu online |
| Permalink / Slug | VARCHAR(100) | URL untuk menu digital (auto-generate dari nama) |
| Is Featured | BOOLEAN | Tampil di halaman utama menu digital |
| Display Order Online | INTEGER | Urutan di menu digital |

## 5.4 Sistem Variant Produk

### 5.4.1 Konsep Variant
Variant dibentuk dari kombinasi **Attribute Group** + **Attribute Values**. Mendukung hingga **5 Attribute Group** per produk dengan kombinasi tidak terbatas.

### 5.4.2 Attribute Group
Attribute Group adalah kelompok pilihan. Contoh untuk Kopi Susu:
- **Ukuran**: Regular, Large, Extra Large
- **Suhu**: Hot, Iced, Blended
- **Level Manis**: No Sugar, Less Sugar, Normal, Extra Sweet
- **Jenis Susu**: Fresh Milk, Oat Milk (+Rp 5.000), Soy Milk (+Rp 3.000)
- **Topping** (multi-select): Espresso Shot, Boba, Whipped Cream

### 5.4.3 Properti Attribute Group
| Property | Keterangan |
|----------|------------|
| Nama | Nama group (Ukuran, Suhu, Topping, Level Pedas) |
| Wajib Dipilih | Boolean — apakah customer harus memilih |
| Multi-Select | Boolean — bisa pilih lebih dari 1 (untuk topping) |
| Min Selection | Integer — minimum pilihan jika multi-select |
| Max Selection | Integer — maksimum pilihan jika multi-select |
| Default Value | Nilai default yang sudah terpilih |
| Display Order | Urutan tampil di POS |

### 5.4.4 Properti Setiap Variant SKU
| Field | Keterangan |
|-------|------------|
| Variant SKU | Kode unik per kombinasi (auto-generate: SKU-PARENT-V001) |
| Variant Name | Label kombinasi: "Large - Iced - Oat Milk" |
| Price Override | Harga khusus variant ini (atau null = pakai harga default) |
| Price Modifier | Tambah/kurang harga dari default: +Rp 5.000, -Rp 2.000 |
| Stock Track | Boolean — apakah stok di-track terpisah per variant |
| Stock Quantity | Qty stok khusus variant (jika Stock Track = true) |
| Barcode | Barcode khusus variant |
| Weight | Berat untuk pengiriman (gram) |
| HPP Override | Harga pokok khusus variant |
| Status | Active / Inactive per variant |
| Media | Foto/video khusus variant (inherit dari produk induk jika tidak diset) |

## 5.5 Media Management

### 5.5.1 Spesifikasi Upload
| Aspek | Spesifikasi |
|-------|-------------|
| **Jumlah Maksimal** | **5 media per produk (kombinasi foto dan/atau video)** |
| Format Foto | JPG, JPEG, PNG, WebP — max **10MB** per file |
| Format Video | MP4, MOV, WebM — max **100MB**, durasi max **60 detik** |
| Resolusi Foto Minimum | 800×600 pixel |
| Resolusi Foto Rekomendasi | 1920×1080 (16:9) atau 1080×1080 (1:1) |
| Thumbnail Auto-Generate | 3 ukuran: 80×80 (thumb), 400×300 (card), 800×600 (detail) |
| Format Thumb | WebP (lebih kecil, kualitas tinggi) |
| Storage | GCS bucket: `kasiros-media-{tenant_id}` |
| CDN Delivery | Cloud CDN — HTTPS, cache 30 hari, brotli compression |
| Kompresi Otomatis | Cloud Functions: WebP conversion, quality 85%, strip metadata |
| Primary Media | Media urutan pertama = gambar utama di POS, struk, menu digital |
| Alt Text | Wajib diisi untuk aksesibilitas dan SEO menu digital |
| Reorder | Drag-and-drop untuk atur urutan media |
| Preview | Preview langsung setelah upload |
| Hapus | Soft delete — file GCS tidak langsung dihapus (retention 30 hari) |
| Virus Scan | Scan otomatis via Cloud Functions sebelum disimpan |

### 5.5.2 Media per Variant
- Setiap variant dapat memiliki media sendiri (opsional)
- Jika tidak diset, inherit media dari produk induk
- Contoh: Kopi Susu ukuran "Large" punya foto berbeda dari "Regular"

### 5.5.3 Penggunaan Media
- Tampil di **POS** sebagai gambar produk di grid
- Tampil di **struk digital** (opsional, aktifkan per setting)
- Tampil di **menu digital** customer-facing
- Tampil di **KDS** sebagai referensi visual untuk dapur
- Tampil di **laporan PDF** (menu cetak)

## 5.6 Import & Export Master Barang

### 5.6.1 Import Massal

#### Format Didukung
- Excel (.xlsx, .xls)
- CSV (.csv)
- JSON (.json)

#### Template Import (Setara Qasir.id + Enhancement)
Template Excel terdiri dari **4 sheet**:

**Sheet 1 — DATA** (kolom wajib merah, opsional biru):
```
SKU | Barcode | PLU | Nama Produk | Nama Alias | Department | Kategori | Sub-Kategori |
Harga Jual | Harga Modal | Unit Jual | Unit Produksi | Conversion Factor |
Status | Is Active | Available Outlets | Preparation Time | Kitchen Station |
Serving Size | Calorie | Allergen | Spice Level | Is Halal | Is Vegetarian |
Min Stock | Include Tax | Tax Rate | Sort Order | Description | Tags
```

**Sheet 2 — REFERENSI** (daftar valid value untuk setiap field ENUM)

**Sheet 3 — CONTOH** (5 baris data valid sebagai panduan)

**Sheet 4 — PETUNJUK** (panduan format, FAQ, troubleshooting)

#### Fitur Import Lengkap
| Fitur | Keterangan |
|-------|------------|
| Max Rows | 5.000 produk per file |
| Validasi Pre-Import | Cek duplikat SKU, format harga, referensi kategori, field wajib |
| Preview Sebelum Simpan | Tabel preview + highlight error (merah) + warning (kuning) |
| Error Report | Download Excel dengan kolom error description per baris |
| Partial Import | Import baris valid, skip error — tampilkan ringkasan hasil |
| Import Mode | **NEW** (insert only) / **UPSERT** (update jika SKU exist) / **REPLACE** |
| Progress Real-time | Progress bar via WebSocket + estimasi waktu selesai |
| Background Processing | Import besar diproses di background, notifikasi saat selesai |
| Rollback | Jika mode REPLACE gagal di tengah jalan, data lama tetap intact |
| Audit Log | Setiap import tercatat: siapa, kapan, berapa produk, mode, hasil |
| Variant Import | Sheet terpisah untuk import data variant produk |
| Resep Import | Sheet terpisah untuk import resep/BOM |

### 5.6.2 Export Master Barang

| Tipe Export | Format | Isi | Keterangan |
|-------------|--------|-----|------------|
| Export Lengkap | Excel (.xlsx) | Semua field semua produk | Termasuk variant dan resep |
| Export Filter | Excel (.xlsx) | Berdasarkan filter: kategori, status, outlet, tanggal | Filter fleksibel |
| Export Template Kosong | Excel (.xlsx) | Template siap pakai dengan validasi | Untuk import ulang |
| Export Resep / BOM | Excel (.xlsx) | Semua resep dengan ingredient dan kuantitas | Untuk audit HPP |
| Export Price List | Excel (.xlsx) | Daftar harga semua produk | Format rapi, siap share ke supplier |
| Export Menu Digital | PDF (.pdf) | Menu buku digital dengan foto, deskripsi, harga | Siap cetak, branded |
| Export Barcode Sheet | PDF (.pdf) | Label barcode semua produk, grid A4 | Siap cetak di sticker |
| Export JSON | JSON (.json) | Data lengkap semua produk | Backup integrasi sistem lain |
| Export CSV | CSV (.csv) | Data bersih tanpa formatting | Integrasi akuntansi |

---

# 6. ENGINE 4 — PROCUREMENT ENGINE

## 6.1 Deskripsi
Manajemen pembelian end-to-end dari pembuatan Purchase Order hingga pembayaran ke supplier, dengan 3-way matching otomatis untuk pencegahan fraud pengadaan.

## 6.2 Master Supplier

### 6.2.1 Data Supplier
| Field | Keterangan |
|-------|------------|
| Kode Supplier | Auto-generate atau manual, unik |
| Nama Perusahaan | Nama lengkap supplier |
| Nama PIC | Nama contact person |
| No. Telepon / WhatsApp | Kontak utama |
| Email | Email untuk PO digital |
| Alamat Lengkap | Alamat fisik |
| Kota / Provinsi | Lokasi supplier |
| NPWP | Nomor Pokok Wajib Pajak supplier |
| Nomor PKP | Untuk keperluan e-Faktur |
| Bank Account | Rekening untuk pembayaran |
| Payment Terms | COD / NET-7 / NET-14 / NET-30 / NET-60 |
| Credit Limit | Batas kredit yang disetujui |
| Min Order Value | Minimum nilai pemesanan |
| Lead Time Default | Standar waktu pengiriman (hari) |
| Status | Active / Inactive / Blacklisted |
| Rating | 1–5 bintang berdasarkan kinerja historis |
| Tags | #reliable #murah #premium #lokal |
| Notes Internal | Catatan khusus tentang supplier |

### 6.2.2 Supplier Scoring (AI-Powered)
Setiap supplier mendapat **Supplier Score** berdasarkan:
- Ketepatan waktu pengiriman (delivery accuracy %)
- Kesesuaian kualitas barang (quality consistency %)
- Kestabilan harga (price volatility %)
- Responsif komunikasi (response time)
- History fraud/masalah (fraud score)

Score ditampilkan dalam dashboard supplier untuk perbandingan dan negosiasi.

## 6.3 Purchase Order (PO)

### 6.3.1 Alur Pembuatan PO
1. **Draft PO** — buat manual atau dari auto-reorder AI
2. **Review** — verifikasi item, qty, harga
3. **Approval** — approval 1 level (supervisor) atau 2 level (supervisor + owner) sesuai nilai PO
4. **Send to Supplier** — kirim via email otomatis dengan PDF PO terlampir
5. **Supplier Confirmation** — konfirmasi supplier (manual input atau email reply tracking)
6. **Goods Receipt (GRN)** — terima barang, input qty aktual yang diterima
7. **Invoice Matching** — cocokkan invoice supplier dengan PO dan GRN (3-way matching)
8. **Payment** — proses pembayaran, update hutang supplier

### 6.3.2 Fitur PO
- Auto-generate PO dari reorder point AI
- Template PO per supplier (sudah terisi item, harga, terms)
- Multi-item dalam 1 PO
- Partial receipt — terima sebagian dulu, sisa menyusul
- PO Amendment — ubah PO yang sudah dikirim (dengan notifikasi supplier)
- PO Cancellation — batalkan PO dengan alasan
- PDF PO branded dengan logo perusahaan
- Kirim PO via email atau WhatsApp ke supplier
- Tracking status PO di dashboard
- PO Number auto-increment: PO-2025-XXXXX

### 6.3.3 Approval Matrix
| Nilai PO | Approval Required |
|----------|-------------------|
| < Rp 500.000 | Supervisor |
| Rp 500.000 – Rp 5.000.000 | Supervisor → Manager |
| > Rp 5.000.000 | Supervisor → Manager → Owner |

### 6.3.4 3-Way Matching
Sistem otomatis cocokkan:
1. **Purchase Order** — item yang dipesan, qty, harga agreed
2. **Goods Receipt Note (GRN)** — item yang benar-benar diterima, qty aktual
3. **Supplier Invoice** — tagihan dari supplier

Anomali yang ter-detect:
- Invoice qty > GRN qty (tagih lebih dari yang diterima)
- Invoice price > PO price (harga berbeda dari kesepakatan)
- Invoice without PO (tagih tanpa ada PO)
- Duplicate invoice (invoice yang sama dikirim 2x)
- GRN without PO (terima barang tanpa PO resmi)

## 6.4 Hutang Supplier (Accounts Payable)

- Tracking semua hutang ke supplier per invoice
- Aging schedule: 0–30, 31–60, 61–90, > 90 hari
- Payment scheduling — rencanakan pembayaran
- Partial payment — bayar sebagian hutang
- Rekonsiliasi otomatis saat payment dikonfirmasi
- Alert hutang jatuh tempo (H-7, H-3, H-0)
- Laporan AP (Accounts Payable) dengan aging

---

# 7. ENGINE 5 — CRM + SALES ENGINE

## 7.1 Database Pelanggan

### 7.1.1 Master Customer
| Field | Keterangan |
|-------|------------|
| Customer ID | Auto-generate, unik |
| Nama Lengkap | Nama pelanggan |
| No. Telepon | Primary contact, unik |
| Email | Secondary contact |
| Tanggal Lahir | Untuk birthday promo |
| Jenis Kelamin | L/P/Other |
| Alamat | Untuk delivery |
| Customer Since | Tanggal pertama transaksi |
| Referred By | ID customer yang merujuk |
| Tier Member | Bronze / Silver / Gold / Platinum / Diamond |
| Total Lifetime Value | Total belanja sejak pertama |
| Avg Transaction Value | Rata-rata nilai per transaksi |
| Visit Frequency | Rata-rata kunjungan per bulan |
| Last Visit | Tanggal transaksi terakhir |
| Favorite Items | Produk yang paling sering dipesan |
| Notes | Catatan khusus: "alergi kacang", "suka meja sudut" |
| Tags | #VIP #reguler #corporate #influencer |
| GDPR Consent | Izin penggunaan data |

### 7.1.2 Identifikasi Customer di POS
- Cari by nomor telepon, nama, atau email
- Scan membership card (barcode/QR)
- NFC tap membership card
- Daftar customer baru langsung dari POS

## 7.2 Program Membership & Loyalty

### 7.2.1 Tier System
- Definisikan tier: nama, syarat masuk (total belanja/kunjungan), benefit
- Upgrade/downgrade tier otomatis berdasarkan aktivitas
- Notifikasi saat customer naik tier
- Benefit per tier: diskon %, poin multiplier, akses menu eksklusif, priority service

### 7.2.2 Poin Reward
- Earn rate: X poin per Rp 1.000 transaksi (konfigurasi per tier)
- Poin multiplier pada produk/kategori tertentu
- Poin expiry: tidak expired / 6 bulan / 1 tahun (konfigurasi)
- Redeem poin: tukar dengan diskon, produk gratis, voucher
- Poin bonus: birthday, anniversary, first visit, referral
- Poin transfer: kirim poin ke member lain (opsional)
- Statement poin: history earn dan redeem

### 7.2.3 Membership Card
- Kartu fisik dengan barcode/QR
- Digital membership card via app / WhatsApp link
- Custom design per tier

## 7.3 Promo Engine

### 7.3.1 Tipe Promo
| Tipe | Deskripsi |
|------|-----------|
| Diskon % | Potongan persentase dari total/item |
| Diskon Nominal | Potongan nilai tetap: -Rp 20.000 |
| Beli X Gratis Y | Beli 2 Kopi gratis 1 Kopi |
| Bundle / Paket | Beli item A+B = harga spesial |
| Happy Hour | Harga khusus pada jam/hari tertentu |
| Flash Sale | Diskon terbatas waktu (countdown timer) |
| Minimum Purchase | Diskon jika belanja di atas nominal tertentu |
| Free Ongkir | Bebas biaya delivery di atas minimum order |
| Birthday Promo | Diskon otomatis pada bulan ulang tahun customer |
| Voucher Code | Kode diskon manual di-input kasir atau customer |
| Cashback Poin | Dapat poin extra untuk produk/periode tertentu |
| Early Bird | Diskon untuk order sebelum jam tertentu |
| BOGO | Buy One Get One |
| Combo Discount | Diskon jika beli kombinasi produk tertentu |

### 7.3.2 Konfigurasi Promo
- Periode berlaku (tanggal mulai–selesai)
- Jam berlaku (contoh: 14:00–17:00)
- Hari berlaku (Senin–Jumat / weekend)
- Outlet berlaku (semua atau tertentu)
- Customer segment berlaku (semua / member tier tertentu)
- Max penggunaan total
- Max penggunaan per customer
- Tidak bisa digabung dengan promo lain (opsional)
- Minimum order untuk aktifkan promo

### 7.3.3 A/B Testing Promo
- Jalankan 2 versi promo berbeda ke segment customer berbeda
- Ukur: utilisasi, revenue impact, margin impact, repeat purchase
- Auto-select winner setelah periode test selesai
- Laporan perbandingan A vs B

## 7.4 CRM Campaign

### 7.4.1 Channel Komunikasi
- WhatsApp Blast (via WA Business API resmi)
- Email Marketing (via SendGrid/Mailgun)
- SMS Blast (via Twilio/Vonage)
- Push Notification (via Firebase FCM)
- In-app notification

### 7.4.2 Segmentasi Customer
- By tier member
- By RFM score (Recency, Frequency, Monetary)
- By favorite category/produk
- By lokasi/domisili
- By tanggal lahir (birthday campaign)
- By last visit (re-engagement)
- By total lifetime value
- Custom segment dengan filter builder drag-drop

### 7.4.3 Automation Campaign
- Trigger: tanggal lahir → kirim birthday voucher otomatis
- Trigger: tidak transaksi X hari → kirim "kami rindu kamu" + voucher
- Trigger: naik tier → selamat + notifikasi benefit baru
- Trigger: poin hampir expired → reminder redeem
- Trigger: setelah transaksi → kirim survey kepuasan
- Trigger: X hari setelah kunjungan pertama → follow-up campaign

## 7.5 AI CRM Intelligence

| Fitur | Deskripsi |
|-------|-----------|
| Churn Prediction | Prediksi customer berisiko churn 10 hari ke depan, dengan skor risiko 0–100% |
| CLV Prediction | Estimasi Customer Lifetime Value per customer berbasis behavior historis |
| Next Purchase Prediction | Prediksi kapan dan apa yang akan dibeli customer berikutnya |
| VIP Detection | Identifikasi customer dengan potensi CLV tinggi yang belum di-tier atas |
| Upsell Recommendation | Saat kasir input customer, tampil rekomendasi upsell berbasis habit customer |
| Promo Personalization | Rekomendasi jenis promo yang paling efektif per customer segment |
| RFM Auto-Segmentation | Segmentasi otomatis: Champions, Loyal, Potential, At-Risk, Lost |

---

# 8. ENGINE 6 — FINANCE ENGINE

## 8.1 Modul Akuntansi

### 8.1.1 Chart of Accounts
- Standar akun berbasis PSAK dan SAK ETAP
- Customizable — tambah akun baru sesuai kebutuhan bisnis
- Hierarki akun: Kelompok → Golongan → Sub-Golongan → Akun
- Import chart of accounts dari Excel

### 8.1.2 Journal Entry
- Auto-journal dari semua transaksi (POS, pembelian, pengeluaran, payroll)
- Manual journal entry untuk penyesuaian
- Recurring journal untuk biaya tetap bulanan
- Journal approval workflow
- Immutable — setelah periode ditutup, journal tidak bisa diubah

### 8.1.3 Laporan Keuangan Standar
| Laporan | Standar | Update |
|---------|---------|--------|
| Laporan Laba Rugi (P&L) | PSAK / SAK ETAP | Real-time |
| Neraca (Balance Sheet) | PSAK | Real-time |
| Laporan Arus Kas | PSAK 2 | Real-time |
| Laporan Perubahan Ekuitas | PSAK | Bulanan |

## 8.2 Manajemen Kas & Bank

### 8.2.1 Cash Management
- Multi-rekening kas (petty cash per outlet, kas besar, rekening tabungan, giro)
- Transaksi kas: penerimaan, pengeluaran, transfer antar rekening
- Cash flow tracking real-time
- Petty cash per shift kasir

### 8.2.2 Bank Reconciliation
- Import mutasi rekening dari CSV bank statement (format BCA, Mandiri, BNI, BRI, dll)
- Auto-match transaksi sistem vs mutasi bank
- Flag transaksi tidak cocok untuk review manual
- Laporan rekonsiliasi bulanan

### 8.2.3 Open Banking API (Future)
- Koneksi langsung ke rekening bank via Open Banking API
- Auto-import mutasi harian
- Instant payment verification

## 8.3 Pengeluaran & Beban

### 8.3.1 Expense Management
- Kategori pengeluaran: Gaji, Sewa, Listrik, Air, Gas, Telepon, Internet, Marketing, Maintenance, Transportasi, dll
- Input pengeluaran manual atau import dari bank statement
- Upload bukti pembayaran (foto/scan nota)
- Approval workflow untuk pengeluaran di atas threshold
- Recurring expense untuk biaya tetap (sewa bulanan, berlangganan software)
- Laporan pengeluaran per kategori, per periode, per outlet

### 8.3.2 Asset Management
- Register aset tetap: peralatan dapur, furniture, kendaraan, elektronik
- Kalkulasi penyusutan: Garis Lurus (Straight-Line), Saldo Menurun
- Jadwal penyusutan otomatis
- Alert maintenance aset
- Disposal aset dengan pencatatan untung/rugi

## 8.4 Hutang & Piutang

### 8.4.1 Accounts Receivable (AR)
- Invoice untuk corporate customer / catering / event
- Aging schedule: 0–30, 31–60, 61–90, > 90 hari
- Reminder payment otomatis via email/WA
- Partial payment tracking
- Write-off piutang tidak tertagih

### 8.4.2 Accounts Payable (AP)
- Dari Purchase Order → GRN → Invoice matching
- Aging schedule
- Payment scheduling
- Laporan AP

## 8.5 Perpajakan

### 8.5.1 PPN (Pajak Pertambahan Nilai)
- Kalkulasi PPN otomatis per transaksi (inclusive atau exclusive)
- Pemisahan PPN keluaran (dari penjualan) dan PPN masukan (dari pembelian)
- Generate e-Faktur sesuai format DJP
- Upload e-Faktur ke DJP Online
- Laporan SPT Masa PPN siap e-Filing
- Laporan PPN ringkasan bulanan

### 8.5.2 PPh (Pajak Penghasilan)
- PPh 21 karyawan (dengan PTKP, bracket tarif progresif)
- PPh 23 (withholding tax dari supplier jasa)
- PPh 25 (angsuran PPh badan)
- PPh Final PP 23/2018 (UMKM omzet < Rp 4,8 miliar)
- Laporan PPh 21 per karyawan (1721-A1 / 1721-A2)
- Export format e-SPT

### 8.5.3 BPJS
- Kalkulasi BPJS Ketenagakerjaan (JKK, JKM, JHT, JP)
- Kalkulasi BPJS Kesehatan
- Laporan iuran BPJS per karyawan per bulan
- Rekap pembayaran BPJS

## 8.6 AI Finance Intelligence

| Fitur AI | Deskripsi |
|----------|-----------|
| Margin Leak Detector | Identifikasi root cause mengapa margin lebih rendah dari target. Bukan laporan biasa — ini WHY analysis per outlet, produk, dan periode |
| Suspicious Expense | Deteksi pengeluaran tidak wajar: duplikat, tidak ada PO, di luar pola historis |
| Invoice Fraud Detection | Deteksi invoice palsu dari supplier: nomor duplikat, format aneh, harga tidak wajar |
| Cashflow Projection | Prediksi saldo kas 30/60/90 hari ke depan berbasis AI (akurasi 79–94%) |
| Revenue Forecasting | Prediksi revenue per outlet/produk/periode ke depan |
| Budget Variance Alert | Alert jika pengeluaran aktual jauh di atas anggaran yang ditetapkan |

---

# 9. ENGINE 7 — EXECUTIVE ENGINE (CEO DASHBOARD)

## 9.1 Dashboard CEO

### 9.1.1 Overview Real-time
- Revenue hari ini vs kemarin vs minggu lalu (delta dan %)
- Total transaksi, rata-rata per transaksi
- Gross margin hari ini
- Top 5 produk terlaris saat ini
- Alert kritis: stok habis, fraud detected, transaksi anomali
- Status semua outlet: online/offline, transaksi aktif, kasir bertugas

### 9.1.2 Multi-Outlet Scorecard
- Tabel perbandingan semua outlet: revenue, transaksi, margin, fraud risk
- Map view — tampilkan semua outlet di peta Indonesia
- Rank outlet: terbaik, terburuk, most improved
- Drill-down ke data per outlet

### 9.1.3 KPI Tracking
- Set target per outlet per bulan (revenue, transaksi, margin)
- Progress gauge per KPI
- Trend line: actual vs target
- Alert jika actual jauh di bawah target (< 80%)

## 9.2 Daily War Report (AI CEO Briefing)

### 9.2.1 Format Laporan
Dikirim otomatis setiap hari jam 07:00 WIB via WhatsApp dan email:
- **3 Masalah Terbesar** yang perlu tindakan hari ini (prioritized by AI)
- **Highlight Positif** — pencapaian kemarin
- **Alert Kritis** — jika ada fraud, stok habis, atau anomali
- **Rekomendasi AI** — 3 langkah yang bisa dilakukan owner hari ini
- **Link** — klik untuk lihat detail di dashboard

### 9.2.2 AI Insight Categories
- Operasional: outlet bermasalah, kasir curang, stok kritis
- Keuangan: margin turun, pengeluaran melonjak, hutang jatuh tempo
- Customer: churn meningkat, rating turun, keluhan meningkat
- Bisnis: produk declining, kompetitor bergerak, peluang pricing

## 9.3 Mobile CEO App

### 9.3.1 Fitur Mobile
- Native mobile app (Flutter) — bukan web yang dibuka di browser
- Push notification untuk alert kritis
- Quick view: revenue hari ini, status outlet, top issue
- Approve PO dari smartphone
- Lihat laporan dalam format mobile-optimized
- Voice query (opsional): "Berapa revenue hari ini?" → jawaban teks/suara

### 9.3.2 Offline Mobile
- Dashboard dan laporan tersedia offline (cache terakhir)
- Notifikasi tetap masuk via push notification

## 9.4 OKR & Target Tracking

- Set OKR (Objective & Key Results) per divisi/outlet
- Cascade OKR dari perusahaan → outlet → individu
- Progress tracking otomatis dari data sistem
- Update mingguan otomatis ke stakeholder
- Riwayat OKR per kuartal

## 9.5 Branch Expansion Intelligence

- Readiness score per outlet (apakah sudah layak buka cabang baru)
- Analisis lokasi: daya beli area, kompetitor, jam ramai
- ROI proyeksi untuk lokasi potensial baru
- Benchmark vs outlet existing

---

# 10. ENGINE 8 — DEFENSE ENGINE (ANTI-FRAUD)

## 10.1 AI Fraud Detection System

### 10.1.1 Pola Fraud yang Dideteksi
| Tipe Fraud | Sinyal yang Dimonitor | Action Otomatis |
|------------|----------------------|-----------------|
| Fake Refund | Refund tanpa alasan jelas, refund ke orang yang sama berulang | Flag + alert supervisor, suspend sementara hak refund |
| Fake Void | Void transaksi yang sudah dibayar, pola void di jam tertentu | Alert + require approval + lock kasir |
| Fake Discount | Diskon di luar kewenangan, diskon ke orang yang sama berulang | Suspend hak diskon + alert |
| Cash Manipulation | Penerimaan cash berbeda dari transaksi sistem | Flag untuk rekonsiliasi ketat |
| Collusion Pattern | Kasir + customer yang sama bertransaksi anomali berulang | Alert investigasi + flag keduanya |
| Abnormal Sales | Penjualan jauh di atas/bawah pola historis tanpa alasan | Alert + monitor ketat |
| Inventory Theft | Stok keluar tidak sesuai penjualan | Alert shrinkage + opname mendadak |
| Supplier Collusion | Harga beli tiba-tiba naik, invoice anomali | Alert + 3-way matching flag |
| Data Exfiltration | Download data massal tidak normal | Alert + log + posible lock account |

### 10.1.2 Fraud Risk Score
- Setiap kasir/staff mendapat **Fraud Risk Score** 0–100%
- Dihitung dari: pola refund, void, diskon, transaksi anomali, absensi, behavior
- Update real-time setelah setiap shift
- Trending: naik/turun dari periode sebelumnya
- Threshold alert: kuning (> 50%), merah (> 70%)

### 10.1.3 Immutable Audit Trail
- **Setiap aksi** dalam sistem dicatat di audit log yang tidak bisa diedit
- Hash chain (blockchain-style) — setiap log punya hash dari log sebelumnya
- Deteksi modifikasi: jika ada upaya edit log, sistem alert
- Disimpan di Cloud Storage terpisah dari database utama
- Retention 5 tahun sesuai ketentuan perpajakan Indonesia
- Export audit trail untuk keperluan audit eksternal/pajak

## 10.2 CCTV Integration (Opsional)

- Integrasi dengan sistem CCTV IP Camera yang ada
- Cross-validate aktivitas POS dengan rekaman CCTV (by timestamp)
- Alert anomali: kasir input transaksi tapi tidak ada aktivitas di depan kasir
- Facial recognition untuk identifikasi customer/staff (dengan izin)
- Tidak diperlukan ganti CCTV lama — cukup CCTV yang support RTSP stream

## 10.3 Geo-fencing

- Kasir mobile hanya bisa akses POS dari lokasi yang ditentukan (radius dari outlet)
- Alert jika ada login dari lokasi tidak dikenal
- Block akses dari IP/lokasi yang di-blacklist
- Log semua akses beserta koordinat GPS

## 10.4 Access Control

- Role-based: Owner, Admin, Supervisor, Kasir, Inventory, Finance, Report-only, API
- Permission granular: per modul, per aksi (view/create/edit/delete/approve)
- IP whitelist per role/user
- MFA wajib untuk Owner dan Admin
- Session timeout konfigurasi per role
- Concurrent session limit per user

---

# 11. ENGINE 9 — KNOWLEDGE LOCK ENGINE

## 11.1 Deskripsi
Engine paling sulit ditiru kompetitor. Membangun "institutional memory" bisnis — AI yang benar-benar memahami bisnis spesifik merchant karena dilatih dari data internal mereka sendiri. Menciptakan **switching cost tertinggi** — merchant tidak bisa pindah ke sistem lain karena knowledge AI mereka tertinggal di KasirOS.

## 11.2 SOP Digitalization

### 11.2.1 SOP Builder
- Editor drag-and-drop untuk membuat SOP operasional
- Tipe konten: teks, gambar, video embed, checklist, decision tree
- Versioning SOP: setiap perubahan tersimpan dengan changelog
- Approval workflow untuk penerbitan SOP baru
- SOP terstruktur: Kategori → Sub-Kategori → Langkah
- Contoh SOP: Buka Toko, Tutup Kasir, Respon Keluhan, Prosedur Kebersihan

### 11.2.2 SOP Compliance Monitoring
- Checklist digital yang harus di-centang staff setiap shift
- Monitoring otomatis: siapa yang comply, siapa yang skip
- Alert jika SOP kritis tidak dilakukan > threshold tertentu
- Laporan compliance rate per staff per periode

## 11.3 Training Module

### 11.3.1 Auto-Generated Training
- Sistem auto-generate kuis dari konten SOP yang ada
- Tipe soal: pilihan ganda, benar/salah, essay singkat
- Bank soal diperbarui setiap SOP di-update
- Onboarding track untuk staff baru: sequence modul training

### 11.3.2 Knowledge Assessment
- Test staff baru sebelum akses penuh ke sistem
- Skor minimal untuk lulus per modul
- Retake jika gagal (max 3x)
- Sertifikat digital setelah lulus
- History nilai per staff

### 11.3.3 Incident-Based Learning
- Setiap insiden (fraud, keluhan customer, kerusakan aset) → auto-generate training case
- "Belajar dari kesalahan nyata di bisnis sendiri"

## 11.4 Private AI Fine-tuning

### 11.4.1 Konsep
KasirOS membangun **private AI brain** untuk setiap merchant berbasis:
- Historis transaksi 1–3 tahun terakhir
- SOP dan knowledge base internal
- Pola fraud dan keluhan
- Data supplier dan inventory

### 11.4.2 Use Cases Private AI
- Owner tanya: "Produk mana yang harus kita stop?" → AI jawab berbasis DATA BISNIS SENDIRI
- "Kenapa revenue Cabang 2 turun?" → Analisis berbasis pattern internal
- "Kapan waktu terbaik promo?" → Berbasis pola historis bisnis ini
- "Supplier mana yang paling reliable?" → Berbasis track record internal

## 11.5 Knowledge Graph

- Visualisasi koneksi antar entitas dalam bisnis: produk ↔ bahan ↔ supplier ↔ outlet ↔ customer
- Insight relasional: "Produk A dan B sering dibeli bersamaan oleh customer tier Gold"
- Unik per bisnis — tidak bisa di-copy ke sistem lain

---

# 12. MODUL HR & PAYROLL

## 12.1 Master Employee

| Field | Keterangan |
|-------|------------|
| Employee ID | Auto-generate, unik |
| Nama Lengkap | Nama karyawan |
| NIK (KTP) | Nomor Induk Kependudukan |
| NPWP Pribadi | Untuk PPh 21 |
| No. BPJS Ketenagakerjaan | Untuk iuran BPJS |
| No. BPJS Kesehatan | Untuk iuran BPJS |
| Jabatan / Position | Role dalam organisasi |
| Departemen | Divisi/departemen |
| Outlet | Outlet penugasan |
| Tanggal Mulai Kerja | Untuk kalkulasi masa kerja |
| Tipe Kontrak | Tetap / PKWT / Harian / Part-time / Outsource |
| Status | Aktif / Cuti / Resigned / PHK |
| Rekening Bank | Untuk transfer gaji |
| Kontak Darurat | Nama + nomor telepon |
| Foto Profil | Upload foto |
| Akses Sistem | Link ke user account sistem |
| Catatan HR | Catatan internal |

## 12.2 Attendance Management

### 12.2.1 Metode Absensi
- **PIN** — input PIN di terminal kasir/tablet absensi
- **QR Code** — scan QR card dengan kamera
- **Face Recognition** — via kamera tablet (opsional)
- **Fingerprint** — integrasi mesin absensi fingerprint via API
- **GPS** — absen dari smartphone dengan verifikasi lokasi (geo-fence)
- **Manual** — input oleh supervisor jika metode lain gagal

### 12.2.2 Fitur Attendance
- Check-in dan check-out per shift
- Break time tracking
- Overtime detection — lebih dari jam normal
- Late arrival alert — notifikasi ke supervisor
- Absensi multi-outlet (jika karyawan bertugas di lebih dari 1 outlet)
- Laporan kehadiran: hadir, terlambat, izin, sakit, alpha, cuti
- Cuti management: pengajuan, approval, saldo cuti

## 12.3 Payroll

### 12.3.1 Komponen Gaji
| Komponen | Tipe | Keterangan |
|----------|------|------------|
| Gaji Pokok | Fixed | Gaji dasar per bulan |
| Tunjangan Jabatan | Fixed | Tunjangan sesuai posisi |
| Tunjangan Transport | Fixed/Variable | Flat atau per hari hadir |
| Tunjangan Makan | Fixed/Variable | Flat atau per hari hadir |
| Tunjangan Komunikasi | Fixed | Untuk posisi yang butuh telepon |
| Overtime | Variable | Jam lembur × tarif lembur |
| Komisi | Variable | Berdasarkan target penjualan |
| Bonus | Variable | Bonus kinerja/hari raya |
| BPJS Ketenagakerjaan | Potongan | Sesuai tarif yang berlaku |
| BPJS Kesehatan | Potongan | Sesuai tarif yang berlaku |
| PPh 21 | Potongan | Otomatis kalkulasi progressive |
| Potongan Absensi | Potongan | Ketidakhadiran tanpa izin |
| Kasbon | Potongan | Utang karyawan |

### 12.3.2 Proses Payroll
1. **Lock Period** — tutup periode absensi untuk payroll
2. **Kalkulasi Otomatis** — sistem hitung semua komponen
3. **Review & Koreksi** — HR review dan koreksi jika perlu
4. **Approval** — owner/finance approve payroll
5. **Slip Gaji** — generate PDF slip gaji per karyawan
6. **Transfer** — export format transfer bank (BCA, Mandiri, dll)
7. **Posting** — jurnal otomatis ke akuntansi

## 12.4 Performance & Commission

- KPI per posisi: kasir (target transaksi, revenue), supervisor (target outlet), dll
- Dashboard performa per karyawan
- Komisi otomatis berdasarkan pencapaian target
- Peringkat karyawan (ranking leaderboard)
- 360-degree review (opsional)

---

# 13. MODUL SUPPLIER MANAGEMENT

## 13.1 Fitur Lengkap

| Fitur | Deskripsi |
|-------|-----------|
| Master Supplier | Database lengkap supplier dengan semua atribut bisnis |
| Supplier Scoring | Score otomatis: delivery accuracy, quality, price stability, responsiveness |
| Price Comparison | Bandingkan harga item yang sama dari beberapa supplier |
| Contract Management | Simpan kontrak digital, reminder expired kontrak |
| Lead Time Tracking | Monitor akurasi pengiriman: dijanjikan vs aktual |
| Supplier Portal | Portal self-service untuk supplier: terima PO, konfirmasi, upload invoice |
| Communication Log | Riwayat komunikasi dengan supplier |
| Supplier Evaluation | Evaluasi periodik dengan scoring form |
| Blacklist Management | Blacklist supplier bermasalah dengan alasan |
| Category Mapping | Setiap supplier dikaitkan dengan kategori bahan yang mereka suplai |
| Alternative Supplier | Mapping supplier utama + alternatif per bahan baku |

## 13.2 AI Supplier Intelligence

| Fitur AI | Deskripsi |
|----------|-----------|
| Supplier Risk Score | Skor risiko berdasarkan: harga volatile, sering terlambat, pernah ada masalah kualitas |
| Price Trend | Prediksi tren harga bahan baku dari supplier 30 hari ke depan |
| Supplier Recommendation | Rekomendasi supplier terbaik untuk bahan baku tertentu |
| Collusion Detection | Deteksi kolusi antara staff internal dan supplier: harga mendadak naik tanpa alasan pasar |
| Optimal Order Timing | Rekomendasikan kapan waktu terbaik order berdasarkan harga historis |

---

# 14. INTEGRATION HUB (ENGINE 10)

## 14.1 Delivery Platform Integration

| Platform | Tipe Integrasi | Fitur |
|----------|----------------|-------|
| GoFood (Gojek) | Official API | Sinkronisasi menu, terima order, update status, konfirmasi |
| GrabFood | Official API | Sinkronisasi menu, terima order, update status |
| ShopeeFood | Official API | Sinkronisasi menu, terima order, update status |
| Traveloka Eats | Official API | Sinkronisasi menu, terima order |
| Tokopedia NOW | Official API | Sinkronisasi menu, terima order |

### 14.1.1 Aggregator Hub
- 1 dashboard untuk semua order dari semua platform
- Otomatis masuk ke queue KDS
- Stok otomatis terkurang dari semua platform sekaligus
- Laporan per platform: revenue, transaksi, rata-rata order

## 14.2 Marketplace B2B

| Platform | Keterangan |
|----------|------------|
| Tokopedia B2B | Beli bahan baku dari Tokopedia langsung ke PO |
| Lazada B2B | Integrasi procurement |
| Blibli B2B | Pembelian kebutuhan bisnis |
| Indotrading | B2B marketplace lokal |

## 14.3 Accounting Software Bridge

| Software | Tipe | Keterangan |
|----------|------|------------|
| Accurate Online | Bi-directional | Sync jurnal, invoice, customer, supplier |
| Jurnal.id | Bi-directional | Sync semua transaksi akuntansi |
| Zahir | One-way export | Export data ke format Zahir |
| Beecloud | Bi-directional | Sync transaksi kasir |
| Kledo | Bi-directional | Sync laporan keuangan |

## 14.4 HRIS Integration

| Platform | Keterangan |
|----------|------------|
| Talenta (HR) | Sinkronisasi data karyawan, kehadiran, payroll |
| Gadjian | Sinkronisasi payroll dan absensi |
| Sleekr | Sinkronisasi HR data |
| Mekari | Integrasi ekosistem |

## 14.5 Hardware Integration

| Hardware | Protokol | Keterangan |
|----------|---------|------------|
| Thermal Printer ESC/POS | USB / Serial / Bluetooth / Network | Struk, KDS ticket, barcode label |
| Cash Drawer | Via printer (kick signal) | Buka otomatis saat transaksi tunai |
| Barcode Scanner | USB HID / Bluetooth | Scan produk dan bahan baku |
| QR Scanner | USB HID / Kamera | Scan QR membership, QRIS |
| EDC (Card Reader) | Serial / USB | BCA, Mandiri, BNI, standalone atau integrated |
| Weighing Scale | RS-232 / USB | Produk yang dijual per berat |
| Customer Display | USB / Serial | Tampilkan order ke customer |
| KDS Screen | Network / HDMI | Kitchen Display System |
| NFC Reader | USB | Tap membership card |
| CCTV IP Camera | RTSP Stream | Cross-validate dengan POS (Defense Engine) |

## 14.6 Public REST API & Webhook

### 14.6.1 API Endpoints
| Endpoint Group | Base Path | Method | Keterangan |
|----------------|-----------|--------|------------|
| Authentication | /api/v2/auth | POST | Login, refresh, revoke token |
| Products | /api/v2/products | GET/POST/PUT/DELETE | CRUD master barang + variant |
| Categories | /api/v2/categories | GET/POST/PUT/DELETE | CRUD kategori |
| Transactions | /api/v2/transactions | GET/POST | Buat dan query transaksi |
| Inventory | /api/v2/inventory | GET/POST | Stok, mutasi, opname |
| Customers | /api/v2/customers | GET/POST/PUT | CRM, loyalty |
| Suppliers | /api/v2/suppliers | GET/POST/PUT | Master supplier |
| Purchase Orders | /api/v2/purchase-orders | GET/POST/PUT | PO lifecycle |
| Reports | /api/v2/reports/{type} | GET | Generate laporan on-demand |
| Employees | /api/v2/employees | GET/POST/PUT | HR data |
| Outlets | /api/v2/outlets | GET | Daftar outlet |
| Webhooks | /api/v2/webhooks | POST/DELETE | Register/unregister webhook endpoint |
| Backup | /api/v2/backup | POST (admin only) | Trigger backup via API |
| Media | /api/v2/media | POST/DELETE | Upload/hapus media produk |

### 14.6.2 Webhook Events
| Event | Trigger |
|-------|---------|
| transaction.created | Transaksi baru |
| transaction.voided | Transaksi divoid |
| inventory.low_stock | Stok item mencapai minimum |
| inventory.stockout | Stok item habis |
| inventory.expiry_alert | Batch akan expired |
| fraud.alert | Fraud terdeteksi |
| customer.churn_risk | Customer berisiko churn |
| po.approved | PO disetujui |
| po.received | PO diterima |
| backup.completed | Backup selesai |
| backup.failed | Backup gagal |

---

# 15. AI LAYER — 9 MODUL AI PROPRIETARY

## 15.1 Modul A — AI Owner Advisor

### Fungsi
AI yang berfungsi sebagai business advisor personal untuk owner/CEO. Memberikan insight operasional real-time yang actionable, bukan sekadar data mentah.

### Contoh Insight
- "Outlet Menteng revenue turun 23% minggu ini. Root cause: kasir Budi void 8 transaksi tanpa alasan. Perlu investigasi."
- "Margin Es Kopi Susu turun dari 62% → 54% bulan ini. Penyebab: harga beli kopi arabika naik 18% dari supplier PT. Nusa. Rekomendasikan negosiasi kontrak atau cari supplier alternatif."
- "Promo 'Beli 2 Gratis 1' untuk Croissant merugikan. Revenue naik 5% tapi margin turun 12%. Hentikan promo ini."

### Kapabilitas
- Chat interface — owner bisa tanya bebas dalam Bahasa Indonesia
- Context aware — AI tahu seluruh data bisnis merchant ini
- Proactive insight — kirim insight tanpa diminta jika ada anomali
- Actionable recommendation — setiap insight disertai langkah konkret yang bisa dilakukan
- Memory — ingat konteks percakapan sebelumnya
- Dashboard widget — 3 insight terbaru tampil di CEO Dashboard

### Output
- **Owner Decision Engine** — AI membantu owner membuat keputusan berbasis data, bukan intuisi

---

## 15.2 Modul B — AI Fraud Detection

### Fungsi
Deteksi manipulasi transaksi secara real-time sebelum kerugian membesar.

### Pola yang Dideteksi
| Pola Fraud | Sinyal | Threshold Alert |
|------------|--------|----------------|
| Fake Refund | Refund > X% dari total, refund ke customer sama berulang | > 3x dalam 2 jam |
| Fake Void | Void setelah payment, pola void di jam sepi | Fraud score > 70% |
| Fake Discount | Diskon di luar kewenangan, diskon ke orang sama | Otomatis flag + alert |
| Cash Skimming | Cash diterima tidak sesuai sistem | Selisih > Rp 50.000 |
| Collusion | Kasir X selalu layani Customer Y yang sering refund | Pattern analysis 30 hari |
| Abnormal Sales | Penjualan terlalu tinggi/rendah vs historis | ±3 standar deviasi |
| Inventory Shrinkage | Stok keluar > penjualan + pemakaian resep normal | Threshold konfigurasi |

### Output
- **Fraud Risk Score per Staff**: 0–100%, update real-time per shift
- **Alert System**: notifikasi langsung ke supervisor dan owner
- **Auto-Lock**: suspend sementara hak tertentu (refund, void, diskon) jika score > threshold
- **Investigation Queue**: daftar kasus yang perlu diinvestigasi dengan evidence

---

## 15.3 Modul C — AI Inventory Predictor

### Fungsi
Prediksi stok habis dan otomasi pembelian untuk zero stockout dan zero waste.

### Sinyal yang Dianalisis
| Sinyal | Bobot Analisis |
|--------|----------------|
| Rata-rata pemakaian 7/14/30 hari | 40% |
| Tren pemakaian (naik/turun) | 20% |
| Pola musiman (hari besar, musim hujan) | 20% |
| Lead time supplier | 10% |
| Variance historis demand | 10% |

### Output
- **Prediksi Stok Habis**: tanggal prediksi habis per item dengan konfidensitas
- **Reorder Alert**: notifikasi H-{lead_time} sebelum prediksi habis
- **Auto Purchase Intelligence**: draft PO otomatis saat reorder point tercapai
- **Waste Alert**: item mendekati expired dengan stok masih banyak → rekomendasi action

---

## 15.4 Modul D — AI Smart Pricing

### Fungsi
Rekomendasi harga jual optimal untuk memaksimalkan revenue dan margin tanpa kehilangan customer.

### Faktor Analisis
| Faktor | Sumber Data |
|--------|-------------|
| HPP Real-time | Resep × harga beli bahan baku terkini |
| Target Margin | Setting per produk/kategori oleh owner |
| Kompetitor | Web scraping + data publik kompetitor |
| Market Sensitivity | Elastisitas harga berbasis historis transaksi |
| Lokasi Merchant | Daya beli area dari Domisili Market Predictor |
| Waktu | Peak hour, happy hour, seasonal |
| Customer Tier | Harga berbeda per tier member |

### Output
- **Dynamic Pricing Recommendation**: rekomendasi harga per produk per konteks
- **Alert Margin Danger**: jika HPP naik tapi harga jual tidak di-adjust, margin terancam
- **Price Testing**: A/B test harga baru vs lama
- **Competitor Price Alert**: jika kompetitor jual lebih murah > threshold tertentu

---

## 15.5 Modul E — Kompetitor Radar AI

### Fungsi
Memantau gerakan kompetitor secara otomatis dan memberi rekomendasi respon strategis.

### Target Kompetitor yang Dipantau
- Qasir, Moka, Majoo, Pawoon, Olsera, Jubelio, Vyapar (level nasional)
- Kompetitor lokal restoran/café di area merchant (tambah manual)
- Franchise nasional F&B yang beroperasi di area merchant

### Aspek yang Dipantau
| Aspek | Sumber Data | Frekuensi |
|-------|-------------|-----------|
| Fitur produk baru | Website, App Store, blog | Harian |
| Perubahan harga | Web scraping, laporan merchant | Mingguan |
| Campaign & promo | Social media, website | Harian |
| Funding & investasi | Crunchbase, media bisnis | Mingguan |
| Strategic partnership | Press release, media | Mingguan |
| Keluhan merchant | App store review, forum | Mingguan |
| Lokasi buka baru | Google Maps, media sosial | Mingguan |

### Output
- **Weekly Competitor Intelligence Report**: PDF/dashboard ringkasan pergerakan kompetitor
- **Alert Kritis**: notifikasi segera jika ada pergerakan signifikan (funding besar, harga turun drastis)
- **Rekomendasi Respon**: "Moka turunkan harga 15% — pertimbangkan counter-promo atau highlight fitur yang tidak dimiliki Moka"

---

## 15.6 Modul F — AI Bahan Baku Price Predictor

### Fungsi
Prediksi harga bahan baku utama F&B Indonesia dalam 14–30 hari ke depan untuk bantu keputusan pembelian.

### Komoditas yang Diprediksi
- Telur ayam, beras, ayam potong, minyak goreng, gula pasir, tepung terigu
- Kopi arabika/robusta, susu full cream, daging sapi, cabai merah, bawang
- Dan komoditas lain sesuai resep merchant

### Sumber Data Analisis
| Sumber | Keterangan |
|--------|------------|
| Harga pasar historis | Database harga 2 tahun dari pasar induk nasional |
| Kalender musiman | Ramadan, Lebaran, Natal, panen raya |
| Supply chain news | Media bisnis, kebijakan impor, cuaca ekstrem |
| Wilayah merchant | Variasi harga per kota/provinsi |
| Data permintaan lokal | Pola demand spike dari event lokal |

### Output
- **Buy Now / Wait Recommendation**: saran beli sekarang atau tunda berdasarkan prediksi harga
- **Supplier Strategy**: rekomendasikan negosiasi kontrak jangka panjang jika harga diprediksi naik
- **Margin Protection Alert**: jika harga bahan baku diprediksi naik lebih dari X%, alert untuk review harga jual

---

## 15.7 Modul G — Domisili Market Predictor AI

### Fungsi
Prediksi kondisi pasar di area spesifik merchant berdasarkan data hiperlokal untuk strategi pertumbuhan yang tepat sasaran.

### Analisis yang Dilakukan
| Analisis | Keterangan |
|----------|------------|
| Daya Beli Area | Estimasi income per kapita, pengeluaran F&B per area |
| Kompetitor Lokal | Peta kompetitor dalam radius 1–5 km |
| Jam Ramai | Pola traffic kendaraan/pejalan kaki per jam per hari |
| Customer Profile | Demografi dominan area: usia, pekerjaan, preferensi |
| Produk Favorit Wilayah | Produk F&B paling laris di area berdasarkan data agregat |
| Promo Sensitif Area | Jenis promo yang paling efektif di area ini |
| Event Kalender | Event lokal (bazaar, pertandingan, konser) yang bisa boost revenue |

### Output
- **Hyperlocal Growth Strategy**: rekomendasi: produk apa yang perlu ditambah, promo apa yang cocok, jam buka yang optimal
- **Expansion Readiness Score**: apakah area tertentu potensial untuk buka cabang baru
- **Seasonal Calendar**: kalender event lokal yang berpotensi meningkatkan revenue

---

## 15.8 Modul H — Merchant Churn Prevention AI

> **Catatan**: Modul ini beroperasi di dua level:
> - **Level 1** — Churn customer restoran/café (customer yang jarang datang lagi)
> - **Level 2** — Churn merchant KasirOS (bisnis yang mau berhenti berlangganan KasirOS)

### Level 1 — Customer Churn Prevention

#### Sinyal yang Dipantau
| Sinyal | Bobot |
|--------|-------|
| Tidak transaksi > 30 hari | 35% |
| Frekuensi kunjungan turun dibanding rata-rata | 25% |
| Nilai transaksi turun | 20% |
| Rating/review negatif | 10% |
| Tidak buka push notification 7 hari | 10% |

#### Output
- **Churn Risk Score per Customer**: 0–100%
- **Save-Before-Churn Action**: otomatis kirim voucher / personal message sebelum customer churn
- **Win-back Campaign**: campaign untuk customer yang sudah lama tidak datang

### Level 2 — Merchant Retention (KasirOS Internal)

#### Sinyal yang Dipantau
- Penurunan fitur usage (tidak pakai laporan, tidak buka AI advisor)
- Keterlambatan pembayaran langganan
- Keluhan support yang tidak terselesaikan
- Login inactivity
- Tidak onboard fitur baru

#### Output
- **Merchant Health Score**: kesehatan penggunaan KasirOS per tenant
- **Customer Success Alert**: notifikasi ke tim CS untuk proaktif hubungi merchant berisiko
- **Save Offer**: trigger penawaran khusus (diskon, fitur gratis sementara) untuk merchant berisiko churn

---

## 15.9 Modul I — Merchant Lock-In Engine

### Fungsi
Membangun **high switching cost** sehingga merchant merasa sulit dan rugi jika pindah ke sistem lain. Ini adalah moat bisnis paling strategis KasirOS.

### 6 Pilar Lock-In
| Pilar | Mekanisme | Switching Cost |
|-------|-----------|----------------|
| **Payroll Dependency** | Seluruh data gaji, BPJS, PPh 21 ada di KasirOS. Pindah = restart payroll dari nol | Sangat Tinggi |
| **Supplier Dependency** | Hubungan supplier, harga negosiasi, kontrak, history PO ada di KasirOS | Tinggi |
| **Customer Data Dependency** | Database member, poin loyalty, CLV, habit customer ada di KasirOS | Sangat Tinggi |
| **Reporting Dependency** | Owner sudah terbiasa dengan format laporan KasirOS. Laporan pajak juga diproses sini | Tinggi |
| **Owner Decision Dependency** | AI Owner Advisor sudah "kenal" bisnis ini. Pindah = mulai belajar dari nol lagi | Sangat Tinggi |
| **Finance Dependency** | Jurnal, rekonsiliasi bank, PPN, neraca — semua ada di sini | Sangat Tinggi |

### Output
- **Switching Cost Score**: skor seberapa "terikat" merchant ke KasirOS (target > 85 setelah 6 bulan)
- **Dependency Depth Report**: laporan internal untuk tim KasirOS: di pilar mana merchant paling engaged
- **High-value Feature Adoption**: tracking adopsi fitur kritis yang menciptakan lock-in tertinggi

---

# 16. SISTEM METODE PEMBAYARAN INDONESIA LENGKAP

## 16.1 Tunai (Cash)
| Fitur | Detail |
|-------|--------|
| Hitung Kembalian | Otomatis: uang diterima − total tagihan |
| Quick Cash | Tombol shortcut: Rp 5.000, 10.000, 20.000, 50.000, 100.000, 200.000 |
| Numpad | Numpad virtual untuk input jumlah uang |
| Cash Drawer | Trigger buka laci kasir otomatis via ESC/POS |
| Foreign Currency | USD, SGD, MYR, JPY — kurs manual yang diset owner |
| Round Down | Pembulatan ke bawah ke kelipatan 100 atau 500 (konfigurasi) |
| Safe Count | Rekonsiliasi uang fisik vs sistem di akhir shift |

## 16.2 QRIS (Quick Response Code Indonesian Standard)

| Aspek | Keterangan |
|-------|------------|
| Standar | Bank Indonesia QRIS — interoperable semua bank dan e-wallet |
| Provider | Midtrans, Xendit, Duitku, Faspay, iPaymu, SPIN, NICEPAY |
| Static QR | QR tetap per outlet — customer scan |
| Dynamic QR | QR per transaksi — auto-expire 5 menit — lebih aman |
| Auto-verify | Webhook callback → transaksi dikonfirmasi otomatis |
| MDR | 0.7% (usaha kecil) / 0.3% (usaha mikro) sesuai BI |
| QRIS TT | QRIS Transfer Tunai (opsional) |
| Timeout Handling | Jika QR expire, otomatis generate QR baru |
| Sound Alert | Suara konfirmasi "Pembayaran diterima" saat sukses |

## 16.3 Transfer Bank

### Bank Umum (Virtual Account)
| Bank | Keterangan |
|------|------------|
| Bank Central Asia (BCA) | Virtual Account real-time, BCA KlikPay |
| Bank Mandiri | Virtual Account, Mandiri Online |
| Bank BRI | Virtual Account, BRImo |
| Bank BNI | Virtual Account |
| Bank CIMB Niaga | Virtual Account |
| Bank Permata | Virtual Account |
| Bank Danamon | Virtual Account |

### Bank Digital
| Bank | Keterangan |
|------|------------|
| Bank Jago | Transfer real-time |
| Jenius (BTPN) | Transfer real-time |
| LINE Bank | Transfer real-time |
| Allo Bank | Transfer real-time |
| SeaBank | Transfer real-time |

### BI-FAST
- Transfer real-time antar semua bank peserta BI-FAST (< 10 detik, 24/7)
- Mendukung QR code untuk BI-FAST

### SKN & RTGS
- SKN: transfer nominal sedang, hari kerja
- RTGS: transfer nominal besar (> Rp 100 juta), untuk corporate/catering

## 16.4 Dompet Digital (E-Wallet)

| E-Wallet | Provider | Metode |
|----------|----------|--------|
| GoPay | Gojek Business API | QR Code / Deeplink |
| OVO | OVO for Business | QR Code / Deeplink |
| DANA | DANA Business | QR Code / Deeplink |
| ShopeePay | Shopee Business | QR Code / Deeplink |
| LinkAja | LinkAja Merchant | QR Code |
| Blu by BCA Digital | BCA Open Banking | QR Code |
| Sakuku (BCA) | BCA Open Banking | QR Code |
| iSaku | iSaku Merchant | QR Code |
| DOKU Wallet | DOKU API | QR Code / Payment Link |
| TrueMoney | TrueMoney Indonesia | QR Code |

## 16.5 Kartu Debit & Kredit

| Tipe | Keterangan |
|------|------------|
| Visa | Via EDC atau payment gateway |
| Mastercard | Via EDC atau payment gateway |
| JCB | Via EDC atau payment gateway |
| UnionPay | Via EDC atau payment gateway |
| GPN (Gerbang Pembayaran Nasional) | Kartu debit bank Indonesia — wajib support GPN |
| EDC Integration | BCA EDC, Mandiri EDC, BNI EDC — koneksi via serial/USB/network |
| Soft EDC (mPOS) | Kartu via smartphone + card reader (Moka, iReap, dll) |
| Tap to Pay (NFC) | Contactless via NFC reader |
| Cicilan 0% | Installment kartu kredit via gateway (3/6/12 bulan) |

## 16.6 BNPL (Buy Now Pay Later)

| Provider | Limit Kredit | Tenor | Keterangan |
|----------|-------------|-------|------------|
| Kredivo | Hingga Rp 30 juta | 3/6/12 bulan | 0% atau berbunga |
| Akulaku | Hingga Rp 20 juta | 3/6/12 bulan | 0% atau berbunga |
| GoPay Later | Hingga Rp 2 juta | Akhir bulan / cicilan | Bayar akhir bulan |
| SPayLater | Hingga Rp 10 juta | Cicilan | Via Shopee |
| PayLater OVO | Hingga Rp 10 juta | Cicilan | Via OVO |
| Indodana | Hingga Rp 25 juta | 3/6/12 bulan | Untuk pembelian besar |
| Atome | Hingga Rp 10 juta | 3 kali cicilan | 3x bayar, 0% |

## 16.7 Pembayaran Kasbon & Kredit Internal

| Fitur | Keterangan |
|-------|------------|
| House Account | Kredit untuk corporate customer — ditagih bulanan |
| Tab / Kasbon Customer | Customer makan dulu, bayar nanti |
| Deposit Customer | Pelanggan titip deposit, dipotong setiap transaksi |

## 16.8 Voucher, Loyalty & Gift Card

| Tipe | Keterangan |
|------|------------|
| Voucher Internal | Voucher nilai/diskon yang diterbitkan outlet sendiri |
| Gift Card | Kartu hadiah prabayar nominal tertentu (fisik/digital) |
| Loyalty Point Redeem | Tukar poin member dengan diskon atau produk gratis |
| Voucher Aggregator | Integrasi Tokopedia Deal, Shopee Voucher, Traveloka Xperience |
| Promo Code | Kode diskon manual di-input kasir atau customer |
| Voucher Cashback | Cashback dalam bentuk voucher untuk transaksi berikutnya |

## 16.9 Split Payment (Pembayaran Campuran)

| Fitur | Detail |
|-------|--------|
| Multi-Method | Hingga 5 metode pembayaran berbeda dalam 1 transaksi |
| Auto Calculate | Sisa tagihan dihitung otomatis setelah setiap pembayaran partial |
| Partial Payment | Bayar sebagian dulu, sisa belakangan (DP + Pelunasan) |
| Refund ke Sumber | Refund dikembalikan ke metode asal masing-masing |
| Minimum per Method | Set minimum pembayaran per metode untuk efisiensi |

## 16.10 Payment Gateway Integration

| Gateway | Metode Didukung | Kelebihan |
|---------|-----------------|-----------|
| Midtrans | VA semua bank, Kartu, QRIS, E-wallet, Indomaret/Alfamart, BNPL | Paling lengkap, reliable |
| Xendit | VA, Kartu, QRIS, E-wallet, OTC, BNPL | Fee kompetitif, API mudah |
| DOKU | VA, Kartu, QRIS, E-wallet | Gateway lokal terpercaya |
| iPaymu | VA, Kartu, QRIS, E-wallet | Fokus UMKM Indonesia |
| Faspay | QRIS, E-wallet, VA | Khusus merchant fisik |
| NICEPAY | Kartu, VA, E-wallet | Solusi enterprise |

---

# 17. SISTEM LAPORAN KOMPREHENSIF

## 17.1 Fitur Universal Semua Laporan

| Fitur | Keterangan |
|-------|------------|
| **Filter Periode** | Hari ini, kemarin, 7 hari, 30 hari, bulan ini, bulan lalu, kuartal, tahun ini, custom range |
| **Filter Outlet** | Semua outlet, outlet tertentu, grup outlet, komparasi antar outlet |
| **Filter Detail** | Setiap laporan punya filter kontekstual (kasir, kategori, produk, supplier, dll) |
| **Preview PDF In-App** | Render PDF di browser — tidak perlu download dulu, zoomable, scroll, printable |
| **Download PDF** | One-click download PDF branded dengan logo, nomor halaman, tanggal cetak, nama user |
| **Export Excel (.xlsx)** | Data mentah dengan formatting, formula, pivot-ready |
| **Export CSV** | Data bersih untuk integrasi sistem lain |
| **Email Laporan** | Kirim langsung ke email dengan PDF attachment — pilih penerima |
| **WhatsApp Report** | Kirim PDF via WA Business API |
| **Schedule Laporan** | Set jadwal otomatis: harian/mingguan/bulanan → email/WA |
| **Komparasi Periode** | Bandingkan 2 periode: delta angka + % perubahan |
| **Grafik Interaktif** | Line, bar, pie, area chart interaktif dalam preview |
| **AI Insight Per Laporan** | Summary otomatis + rekomendasi AI di setiap laporan |
| **Watermark PDF** | "CONFIDENTIAL — [Nama Tenant]" semi-transparan |
| **Audit Trail** | Setiap laporan yang didownload tercatat: siapa, kapan, filter |
| **Password PDF** | Opsional: lock PDF dengan password untuk laporan sensitif |
| **History Laporan** | Riwayat semua laporan yang pernah di-generate — download ulang |
| **Batch Report** | Generate banyak laporan sekaligus untuk periode yang sama |
| **Custom Header/Footer PDF** | Tambah tanda tangan digital, cap perusahaan di PDF |

## 17.2 Spesifikasi Engine PDF

| Aspek | Spesifikasi |
|-------|-------------|
| Engine | Puppeteer + Chromium (headless) di Cloud Run |
| Format Kertas | A4 (default), F4, Letter — pilih saat export |
| Orientasi | Portrait (default) atau Landscape |
| Header PDF | Logo tenant, nama laporan, nama outlet, periode filter |
| Footer PDF | Nama user yang export, tanggal cetak, nomor halaman (X dari Y) |
| Grafik | Chart dirender sebagai gambar dalam PDF (server-side) |
| Tabel Panjang | Header tabel repeat otomatis di setiap halaman |
| File Naming | `kasiros_[laporan]_[outlet]_[periode]_[timestamp].pdf` |
| Preview Engine | PDF.js embed — tidak perlu Adobe Reader |
| Storage PDF | GCS — tersimpan 90 hari, bisa download ulang |
| Generation Time | Simple report < 3 detik, complex report < 10 detik |

## 17.3 Laporan Penjualan

| Nama Laporan | Isi Detail | Filter |
|-------------|------------|--------|
| Ringkasan Penjualan | Revenue, transaksi, avg ticket, refund, void, margin per periode | Outlet, kasir, periode |
| Detail Transaksi | Semua transaksi dengan item, metode bayar, kasir, meja, status | Tanggal, outlet, kasir, metode, status |
| Penjualan per Produk | Qty terjual, revenue, HPP, margin per produk, rank | Kategori, outlet, periode |
| Penjualan per Kategori | Revenue dan margin per kategori/department | Outlet, periode |
| Penjualan per Kasir | Total transaksi, revenue, refund, void, diskon per kasir | Outlet, shift, periode |
| Penjualan per Outlet | Komparasi antar cabang dengan semua KPI | Periode, grup outlet |
| Penjualan per Jam | Revenue per jam — heatmap peak hours | Outlet, hari, periode |
| Penjualan per Hari | Revenue per hari dalam periode — tampilkan hari terbaik/terburuk | Outlet, periode |
| Penjualan per Tipe Order | Dine-in, take away, delivery — revenue, margin, frekuensi | Outlet, periode |
| Refund & Void | Semua refund dan void: siapa, kapan, alasan, nilai | Kasir, outlet, periode |
| Diskon & Promo | Nilai diskon per promo, utilisasi, revenue impact, ROI | Promo, outlet, periode |
| Metode Pembayaran | Split per metode bayar: nominal, %, transaksi count | Outlet, periode |
| Laporan Pajak Penjualan | PPN yang dikumpulkan dari penjualan, siap rekap | Outlet, periode |
| Ringkasan Shift | Revenue, transaksi, metode bayar per shift kasir | Kasir, outlet, tanggal |
| Closing Kasir | Laporan tutup kasir: float, penerimaan, setoran, selisih | Kasir, tanggal |
| Peak Hours Analysis | Heatmap jam × hari intensitas penjualan | Outlet, periode |
| Penjualan vs Target | Actual vs target per outlet per periode | Outlet, periode |
| Flash Sale Performance | Performa setiap flash sale: revenue spike, conversion | Event, outlet |
| Delivery Platform | Revenue per platform: GoFood, GrabFood, ShopeeFood | Platform, outlet, periode |

## 17.4 Laporan Inventori

| Nama Laporan | Isi Detail |
|-------------|------------|
| Stok Saat Ini | Snapshot stok semua item di semua gudang/outlet, nilai total |
| Mutasi Stok | Semua pergerakan stok dengan detail: tipe, qty, referensi, pelaku |
| Kartu Stok | History lengkap per item: semua mutasi, saldo berjalan |
| Stock Opname | Variansi sistem vs fisik per item, nilai selisih, tanda tangan |
| Batch & Expiry | Semua batch aktif dengan expiry date, sisa hari, status |
| Waste & Disposal | Pembuangan: item, qty, nilai, alasan, yang bertanggung jawab |
| Reorder Alert | Item yang perlu di-reorder sekarang berdasarkan stok vs reorder point |
| Slow Moving | Item tidak bergerak > 14/30/60 hari — volume dan nilai |
| Valuation Stok | Nilai total stok per item, kategori, gudang, outlet (FIFO/Average) |
| COGS Report | HPP per produk berbasis resep + harga beli terkini |
| Konsumsi Bahan Baku | Pemakaian teori (dari resep × penjualan) vs aktual (mutasi fisik) — variance |
| Purchase History | Riwayat pembelian per item: harga, supplier, tanggal |
| Penerimaan Barang | Detail GRN per periode: item, qty, supplier, harga |
| Transfer Stok | Semua transfer antar gudang/outlet |
| Item Below Min | Semua item di bawah minimum stok |
| Item Above Max | Semua item di atas maksimum stok (overstok) |
| Shrinkage Report | Selisih stok tidak terjelaskan — potensi pencurian |
| Expiry Cost | Nilai bahan yang expired/dibuang per periode |

## 17.5 Laporan Keuangan (Standar Akunting)

| Nama Laporan | Standar | Update | Keterangan |
|-------------|---------|--------|------------|
| Laporan Laba Rugi (P&L) | PSAK / SAK ETAP | Real-time | Revenue, HPP, Beban, EBIT, Net Profit |
| Neraca (Balance Sheet) | PSAK | Real-time | Aset, Liabilitas, Ekuitas |
| Laporan Arus Kas | PSAK 2 | Real-time | Operasional, Investasi, Pendanaan |
| Perubahan Ekuitas | PSAK | Bulanan | Perubahan modal per periode |
| Gross Margin Report | Internal | Real-time | Margin per produk, kategori, outlet |
| Breakdown Pengeluaran | Internal | Real-time | Per kategori biaya dengan trend |
| Rekonsiliasi Bank | Internal | Setelah import | Sistem vs mutasi rekening |
| Hutang Supplier (AP) | PSAK | Real-time | Aging schedule, jatuh tempo |
| Piutang Customer (AR) | PSAK | Real-time | Aging schedule, overdue |
| Neraca Saldo (Trial Balance) | PSAK | Real-time | Semua akun dengan saldo debit/kredit |
| Buku Besar (General Ledger) | PSAK | Real-time | Detail transaksi per akun |
| Jurnal Umum | PSAK | Real-time | Semua jurnal entry |
| Proyeksi Cashflow 30/60/90 hari | Internal AI | Daily | Prediksi berbasis AI |
| Budget vs Actual | Internal | Bulanan | Anggaran vs realisasi |
| Multi-Outlet P&L | Internal | Real-time | Konsolidasi + per outlet side-by-side |

## 17.6 Laporan Pajak

| Nama Laporan | Keterangan |
|-------------|------------|
| Laporan PPN Keluaran | PPN dari penjualan per periode — dasar SPT Masa PPN |
| Laporan PPN Masukan | PPN dari pembelian supplier — kredit pajak |
| Rekap SPT Masa PPN | Format siap untuk e-Filing DJP Online |
| Data e-Faktur | Generate CSV e-Faktur sesuai format DJP — upload langsung |
| Laporan PPh 21 Karyawan | Per karyawan per bulan — breakdown komponen, PTKP, pajak |
| Laporan PPh 21 (1721-A1) | Format resmi akhir tahun per karyawan |
| Laporan PPh 23 | Withholding tax dari pembayaran ke vendor jasa |
| Laporan PPh 25 | Angsuran pajak badan bulanan |
| Laporan PPh Final (PP 23) | UMKM omzet < Rp 4,8 miliar — 0.5% dari omzet |
| Rekap BPJS Ketenagakerjaan | Iuran JKK, JKM, JHT, JP per karyawan |
| Rekap BPJS Kesehatan | Iuran per karyawan |
| Kalender Pajak | Deadline pelaporan semua jenis pajak — reminder otomatis |
| Summary Pajak Tahunan | Rekap semua kewajiban pajak dalam 1 tahun fiskal |

## 17.7 Laporan Pelanggan (CRM)

| Nama Laporan | Keterangan |
|-------------|------------|
| Member Baru | Pendaftaran member baru per periode, sumber referral |
| Top Customer | Ranking by total belanja, frekuensi, CLV |
| Customer Lifetime Value (CLV) | Estimasi nilai jangka panjang per customer dan per segment |
| Retensi Pelanggan | Cohort analysis: % customer yang kembali per bulan |
| Churn Analysis | Customer yang tidak transaksi > 30/60/90 hari |
| RFM Analysis | Segmentasi otomatis: Champions, Loyal, At-Risk, Lost, New |
| Loyalty Point | Poin yang diperoleh, digunakan, expired, saldo aktif |
| Promo Performance | Utilisasi, revenue impact, margin impact, ROI per promo |
| Member by Tier | Distribusi member per tier — jumlah dan nilai kontribusi |
| Birthday Campaign | Laporan efektivitas promo ulang tahun |
| Re-engagement | Laporan efektivitas campaign untuk customer yang hilang |
| Survey & Rating | Kepuasan customer per outlet, per produk, per periode |
| Referral Program | Tracking referral: siapa merujuk siapa, reward yang diberikan |

## 17.8 Laporan HR & Payroll

| Nama Laporan | Keterangan |
|-------------|------------|
| Absensi Harian | Detail kehadiran semua karyawan hari ini |
| Rekap Absensi Bulanan | Rangkuman: hadir, terlambat, izin, sakit, alpha, cuti |
| Kinerja Kasir | Transaksi, revenue, void, refund, fraud risk per kasir per shift |
| Laporan Shift | Rekap per shift: kasir bertugas, revenue, issues |
| Slip Gaji | PDF per karyawan dengan semua komponen |
| Payroll Massal | Rekap gaji semua karyawan — format transfer bank |
| Komisi | Komisi per karyawan berdasarkan pencapaian |
| Overtime | Lembur per karyawan per periode |
| Fraud Risk Staff | Staff dengan risk score tinggi + history anomali |
| Turnover Staff | Karyawan masuk, keluar, resign per periode |
| Performance Ranking | Ranking karyawan berdasarkan KPI |

## 17.9 Laporan Procurement

| Nama Laporan | Keterangan |
|-------------|------------|
| Purchase Order | Semua PO: status, nilai, supplier |
| GRN (Goods Receipt) | Penerimaan barang: sesuai PO atau tidak |
| Hutang Supplier | Aging schedule, jatuh tempo, total outstanding |
| Supplier Performance | Delivery accuracy, quality score, price trend per supplier |
| Spending per Supplier | Total pembelian per supplier per periode |
| Spending per Kategori | Breakdown pembelian per kategori bahan |
| Price Comparison | Harga item yang sama dari berbagai supplier |
| 3-Way Matching | PO vs GRN vs Invoice — flag discrepancy |
| Payment History | History pembayaran ke supplier |

## 17.10 Laporan AI & Intelligence (Eksklusif KasirOS)

| Nama Laporan | Keterangan |
|-------------|------------|
| Daily War Report | 3 masalah terbesar harian — otomatis WA/email jam 07:00 |
| AI Fraud Summary | Semua fraud yang terdeteksi AI dalam periode |
| Fraud Risk History | Trend fraud risk score per staff dari waktu ke waktu |
| Margin Leak Analysis | Root cause mengapa margin lebih rendah dari target |
| AI Pricing Recommendation | Rekomendasi harga per produk berbasis AI |
| Competitor Intelligence | Pergerakan kompetitor mingguan |
| Revenue Forecast | Prediksi revenue 7/14/30 hari ke depan |
| Cashflow Forecast | Prediksi cashflow 30/60/90 hari |
| Customer Churn Forecast | Prediksi customer yang akan churn |
| Bahan Baku Price Forecast | Prediksi harga bahan baku utama |
| AI Owner Advisor Log | Riwayat semua insight yang diberikan AI Advisor |

---

# 18. FITUR OFFLINE-FIRST ARCHITECTURE

## 18.1 Filosofi Offline-First

KasirOS dirancang dengan prinsip **"offline by default"** — bukan "online dengan offline sebagai fallback". Artinya:
- POS **beroperasi penuh** tanpa koneksi internet
- Data tersimpan lokal terlebih dahulu, lalu sync ke server
- User **tidak merasakan perbedaan** saat offline vs online
- Tidak ada transaksi yang gagal karena internet bermasalah

## 18.2 Teknologi Offline

| Komponen | Teknologi | Fungsi |
|----------|-----------|--------|
| Local Database | IndexedDB (browser) | Simpan semua data operasional lokal |
| Sync Engine | Custom sync middleware | Queue mutations, resolve conflicts |
| Service Worker | Workbox | Cache aset, intercept network request |
| PWA | Web App Manifest | Install di device seperti native app |
| Background Sync | Background Sync API | Sync data saat koneksi kembali |
| Cache Strategy | Network-first dengan fallback ke cache | Untuk aset statis |

## 18.3 Fitur yang Beroperasi Penuh Offline

| Fitur | Offline | Keterangan |
|-------|---------|------------|
| Transaksi POS | ✅ Penuh | Semua jenis transaksi |
| Menu & Produk | ✅ Penuh | Tampil dari cache lokal |
| Customer Lookup | ✅ Penuh | Data customer di-cache lokal |
| Loyalty Point | ✅ Penuh | Akumulasi poin — sync saat online |
| KDS (Kitchen Display) | ✅ Penuh | Via LAN lokal tanpa internet |
| Kitchen Printer | ✅ Penuh | Via USB/Bluetooth/LAN |
| Cash Drawer | ✅ Penuh | Via koneksi printer |
| Barcode Scanner | ✅ Penuh | Input lokal |
| Void & Refund | ✅ Penuh | Require supervisor PIN |
| Diskon & Promo | ✅ Penuh | Rules di-cache lokal |

## 18.4 Fitur Terdegradasi Saat Offline

| Fitur | Status Offline | Keterangan |
|-------|----------------|------------|
| QRIS Payment | ❌ Tidak bisa | Butuh koneksi ke bank/gateway |
| E-Wallet Payment | ❌ Tidak bisa | Butuh koneksi ke gateway |
| Realtime Dashboard | ⚠️ Data terakhir | Tampilkan data cache |
| Laporan Terbaru | ⚠️ Data terakhir | Laporan berdasarkan data sebelum offline |
| AI Features | ⚠️ Terbatas | Fitur AI yang butuh cloud compute |
| Multi-device Sync | ⚠️ Tertunda | Sync saat online kembali |

## 18.5 Sync Queue & Conflict Resolution

### 18.5.1 Sync Queue
- Setiap mutasi data saat offline masuk ke **sync queue** di IndexedDB
- Queue diproses FIFO saat koneksi kembali
- Progress sync ditampilkan di topbar: "Menyinkronkan 127 transaksi..."
- Notifikasi saat sync selesai atau ada error

### 18.5.2 Conflict Resolution
| Tipe Conflict | Resolusi |
|---------------|---------|
| Stok negatif setelah sync | Alert ke supervisor — manual resolution |
| Transaksi dengan customer yang sama dari 2 device | Merge berdasarkan timestamp |
| Perubahan harga saat offline | Gunakan harga saat transaksi dibuat |
| Void/Refund saat offline vs online | Flagged untuk review supervisor |

### 18.5.3 Data yang Di-cache Lokal
- Semua master produk + variant + harga terkini
- Semua customer database
- Semua promo aktif
- Stok snapshot (update saat sync)
- Konfigurasi outlet, pajak, printer
- User session

## 18.6 LAN Mode

- Untuk setup multi-device di 1 outlet tanpa internet:
- KDS dan Kasir Terminal berkomunikasi via LAN lokal
- Satu device sebagai "local server" sementara
- Sync ke cloud saat internet tersedia

## 18.7 Offline Indicator

- Topbar indicator: hijau (online), kuning (sync pending), merah (offline)
- Badge di icon navigasi untuk data yang belum tersync
- Auto-notify saat kembali online dan sync dimulai

---

# 19. SISTEM BACKUP DATABASE

## 19.1 Deskripsi & Akses

> ⚠️ **Fitur backup database hanya dapat diakses dan dikonfigurasi oleh user dengan role ADMIN atau OWNER.** User lain tidak memiliki akses ke menu Backup & Recovery. URL langsung jika diakses user biasa akan redirect ke halaman "Unauthorized".

## 19.2 Jenis Backup

| Jenis Backup | Deskripsi | Cakupan |
|-------------|-----------|---------|
| **Full Backup** | Dump lengkap seluruh database tenant | Semua tabel: transaksi, master data, konfigurasi, user, log, media metadata |
| **Incremental Backup** | Hanya data yang berubah sejak backup terakhir | Row-level via PostgreSQL WAL (Write-Ahead Log) |
| **Snapshot Backup** | Point-in-time Cloud SQL snapshot | Seluruh instance — restore ke waktu sangat spesifik |
| **Media Backup** | Backup file media (foto/video produk, PDF laporan) | GCS bucket versioning |
| **Config Backup** | Backup konfigurasi sistem, integrasi, template | JSON export semua setting |

## 19.3 Jadwal Backup Otomatis

### 19.3.1 Opsi Frekuensi
| Frekuensi | Pilihan Jadwal | Retensi Default | Cocok Untuk |
|-----------|----------------|-----------------|-------------|
| **Per Jam** | Setiap 1/2/3/4/6/12 jam | 48 jam terakhir | Bisnis high-transaction |
| **Per Harian** | Jam 00:00 / 02:00 / 03:00 / 04:00 WIB (pilih) | 30 hari terakhir | **Direkomendasikan** untuk semua |
| **Per Mingguan** | Hari + jam pilihan | 12 minggu terakhir | Backup long-term tambahan |
| **Per Bulanan** | Tanggal + jam pilihan | 12 bulan terakhir | Arsip bulanan |
| **Pre-Update** | Otomatis sebelum deploy versi baru | Permanent hingga manual delete | Safety net upgrade |

### 19.3.2 Multi-Schedule
Admin/Owner dapat mengaktifkan **beberapa jadwal sekaligus**. Contoh konfigurasi recommended untuk restoran besar:
```
✅ Backup Per 6 Jam       → retensi 48 jam
✅ Backup Harian 02:00    → retensi 30 hari
✅ Backup Mingguan Minggu → retensi 12 minggu
✅ Backup Bulanan Tgl 1   → retensi 12 bulan
```

### 19.3.3 Konfigurasi Detail Per Jadwal
| Setting | Opsi |
|---------|------|
| Nama Jadwal | Label bebas (contoh: "Backup Malam Harian") |
| Frekuensi | Per jam / harian / mingguan / bulanan |
| Waktu | Jam dan menit (timezone WIB) |
| Jenis Backup | Full / Incremental / Config Only |
| Retensi | 24 jam / 48 jam / 7 hari / 14 hari / 30 hari / 90 hari / 1 tahun / Permanent |
| Notifikasi | Email dan/atau WhatsApp saat sukses/gagal |
| Status | Aktif / Pause |

## 19.4 Backup Manual

| Fitur | Keterangan |
|-------|------------|
| Trigger Manual | Tombol "Backup Sekarang" — langsung dieksekusi |
| Pilih Jenis | Full Backup / Config Only / Media Only |
| Label Custom | Beri nama/deskripsi: "Sebelum Promo Lebaran 2026" |
| Progress | Progress bar real-time via WebSocket + estimasi waktu |
| Notifikasi | Push notification + email saat selesai atau gagal |
| Concurrent Limit | Maks 1 backup aktif per waktu per tenant |
| Estimasi Waktu | Tampil sebelum mulai berdasarkan ukuran database |

## 19.5 Penyimpanan Backup

| Aspek | Spesifikasi |
|-------|-------------|
| Storage | Google Cloud Storage — `kasiros-backup-{tenant_id}` |
| Enkripsi At-Rest | AES-256 — Google-managed keys (default) atau CMEK (enterprise) |
| Kompresi | gzip — rata-rata 70–80% pengurangan ukuran file |
| Regional | asia-southeast2 (Jakarta) — data tidak keluar dari Indonesia |
| Multi-Region | Opsional: replikasi ke asia-east1 (Taiwan) untuk disaster recovery |
| Naming Convention | `kasiros_backup_{tenant}_{type}_{YYYYMMDD_HHMMSS}.dump.gz` |
| Integritas | MD5 + SHA-256 checksum — verifikasi file tidak korup setelah upload |
| Retensi Otomatis | GCS Object Lifecycle Policy — hapus file lama sesuai setting |
| Akses Download | Signed URL via API — berlaku 1 jam per request |
| Ukuran Estimasi | 50–500 MB per full backup tergantung volume data |
| Immutable Backup | Lock backup tertentu agar tidak bisa dihapus siapapun |

## 19.6 Restore Database

> ⚠️ **PERINGATAN KRITIS**: Restore akan menimpa data saat ini. Proses tidak bisa dibatalkan setelah dimulai. Sistem otomatis membuat safety backup sebelum restore dilakukan.

### 19.6.1 Alur Restore
1. **Pilih Backup Point** — pilih dari daftar backup tersedia (tanggal, ukuran, jenis)
2. **Preview Info** — tampilkan: dibuat kapan, oleh siapa, jumlah transaksi saat itu
3. **Pre-Restore Safety Backup** — sistem auto-backup data SAAT INI sebelum lanjut
4. **Konfirmasi Layer 1** — input password admin
5. **Konfirmasi Layer 2** — ketik teks "RESTORE SEKARANG" untuk konfirmasi
6. **Maintenance Mode** — sistem masuk maintenance mode, semua user di-logout
7. **Notifikasi User** — semua user aktif mendapat notifikasi maintenance via push/WA
8. **Proses Restore** — progress bar dengan estimasi waktu
9. **Verifikasi Otomatis** — cek integritas data setelah restore
10. **Sistem Aktif Kembali** — notifikasi ke admin bahwa restore selesai
11. **Audit Log** — tercatat permanen: siapa, kapan, dari backup mana, hasil

### 19.6.2 Fitur Selective Restore
| Opsi | Keterangan |
|------|------------|
| Full Restore | Timpa semua data |
| Transaction Only | Hanya restore tabel transaksi |
| Master Data Only | Hanya restore produk, customer, supplier |
| Config Only | Hanya restore konfigurasi dan setting |
| Custom Table | Pilih tabel spesifik yang ingin di-restore |

## 19.7 Dashboard Backup (Admin/Owner Only)

Halaman **Pengaturan → Backup & Recovery** menampilkan:

| Widget | Isi |
|--------|-----|
| Status Terakhir | Berhasil/Gagal, waktu, ukuran, tombol download |
| Jadwal Berikutnya | Countdown timer ke backup otomatis berikutnya |
| Storage Usage | GCS terpakai vs kuota tenant + grafik trend |
| Health Score | Hijau (backup < 24 jam), Kuning (24–48 jam), Merah (> 48 jam) |
| Daftar Backup | Semua backup tersedia: tanggal, jenis, ukuran, tombol download/restore/hapus |
| Alert History | Log backup yang gagal beserta error message |
| Notification Setting | Atur email/WA untuk terima notifikasi backup |
| Jadwal Manager | Buat, edit, pause, hapus jadwal backup |

## 19.8 Keamanan Backup

| Aspek | Implementasi |
|-------|-------------|
| Enkripsi at-rest | AES-256 — Google-managed default, CMEK opsional enterprise |
| Enkripsi in-transit | TLS 1.3 saat upload/download GCS |
| Access Control | Role ADMIN/OWNER saja — middleware check di setiap endpoint |
| API Authentication | Service Account GCP minimal permission — tidak pakai credential user |
| Signed URL Expiry | Link download expire 1 jam per request |
| IP Restriction | Download dari IP whitelist opsional (enterprise feature) |
| Immutable Lock | Lock backup sebagai write-once — tidak bisa dihapus |
| Audit Trail | Setiap aksi backup/restore/download tercatat di audit log |
| Virus Scan | Scan file sebelum upload ke GCS |

---

# 20. KEAMANAN & COMPLIANCE

## 20.1 Keamanan Aplikasi

| Aspek | Implementasi |
|-------|-------------|
| Autentikasi | Self-hosted email+password (scrypt PHC string, anti-enumeration, per-account lockout) — HS256 JWT signed dengan `JWT_SECRET`, token expire 24 jam |
| Multi-Factor Auth (MFA) | **Wajib** untuk OWNER dan ADMIN — TOTP (Google Authenticator) |
| RBAC | Role granular: OWNER, ADMIN, SUPERVISOR, KASIR, INVENTORY, FINANCE, REPORT_ONLY, API |
| Row-Level Security | PostgreSQL RLS — setiap query otomatis filter per tenant_id |
| Password Policy | Min 8 karakter, 1 huruf besar, 1 angka, 1 simbol — expire 90 hari |
| Session Management | Auto-logout 30 menit idle (konfigurasi per tenant) |
| Immutable Audit Log | Hash chain (blockchain-style) — tidak bisa diedit/hapus |
| Data Encryption | AES-256 untuk data sensitif (no kartu, credentials, backup) |
| SQL Injection | Parameterized queries + ORM — zero raw query user-controlled |
| XSS Protection | CSP headers + input sanitization |
| CSRF Protection | SameSite cookies + CSRF token untuk semua mutations |
| Rate Limiting | 100 req/menit auth, 1.000 req/menit API, 10 upload/menit |
| WAF | Google Cloud Armor — SQL injection, XSS, DDoS rules |
| Secret Management | Google Secret Manager — zero hardcoded credential |
| Dependency Scan | Dependabot + Snyk — update dependency dengan vuln |

## 20.2 Compliance Indonesia

| Regulasi | Status | Keterangan |
|----------|--------|------------|
| UU PDP (Pelindungan Data Pribadi) | Compliant | Data customer Indonesia disimpan di Indonesia |
| Peraturan BI QRIS | Compliant | Menggunakan gateway berlisensi BI |
| Ketentuan DJP e-Faktur | Compliant | Format CSV sesuai spesifikasi DJP |
| SAK ETAP | Compliant | Laporan keuangan mengikuti standar SAK ETAP |
| UU Ketenagakerjaan | Compliant | Payroll, BPJS, PPh 21 sesuai regulasi |
| ISO 27001 | Target | Sertifikasi keamanan informasi (roadmap 2027) |

---

# 21. PERFORMA & SLA

## 21.1 Target Performa

| Metrik | Target | Kritis |
|--------|--------|--------|
| API Response P50 | < 100ms | < 200ms |
| API Response P95 | < 300ms | < 500ms |
| API Response P99 | < 800ms | < 1.500ms |
| POS Transaction Commit | < 500ms | < 1.000ms |
| Report Generation (simple) | < 3 detik | < 5 detik |
| Report Generation (P&L complex) | < 10 detik | < 20 detik |
| PDF Export | < 5 detik | < 10 detik |
| Media Upload 5MB | < 3 detik | < 8 detik |
| Import 1.000 SKU | < 30 detik | < 60 detik |
| Dashboard Load | < 2 detik | < 4 detik |
| Offline → Online Sync | < 10 detik | < 30 detik |

## 21.2 Availability & SLA

| Metrik | Target | Keterangan |
|--------|--------|------------|
| Availability | 99.9% per bulan | Max downtime 43.8 menit/bulan |
| Database HA | 99.95% | Cloud SQL HA — failover < 30 detik |
| Planned Maintenance | < 4 jam/bulan | Senin dini hari 02:00–06:00 WIB |
| RTO | < 1 jam | Recovery setelah major incident |
| RPO | < 6 jam | Max kehilangan data (backup per 6 jam) |
| Backup Execution | < 15 menit | Full backup typical database |
| Support Response | < 4 jam | Business hours WIB |

---

# 22. USER ROLES & ACCESS CONTROL

## 22.1 Daftar Role

| Role | Deskripsi | MFA Wajib |
|------|-----------|-----------|
| **OWNER** | Akses penuh semua fitur, semua outlet, setting global | Ya |
| **ADMIN** | Akses penuh kecuali billing dan beberapa setting kritis | Ya |
| **FINANCE** | Akses penuh modul keuangan, laporan, pajak | Tidak |
| **SUPERVISOR** | Operasional, approval void/refund, laporan penjualan | Tidak |
| **KASIR** | Hanya POS, tidak bisa akses laporan dan setting | Tidak |
| **INVENTORY** | Akses penuh inventori dan procurement | Tidak |
| **HR** | Akses penuh modul HR dan payroll | Tidak |
| **REPORT_ONLY** | Hanya bisa lihat laporan, tidak bisa ubah data | Tidak |
| **API** | Akses via API key, scope terbatas | N/A |

## 22.2 Permission Matrix (Ringkasan)

| Fitur | OWNER | ADMIN | SUPERVISOR | KASIR | FINANCE | INVENTORY |
|-------|-------|-------|------------|-------|---------|-----------|
| POS Transaksi | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Void/Refund | ✅ | ✅ | ✅ Approve | ❌ | ❌ | ❌ |
| Master Barang | ✅ | ✅ | View | ❌ | View | ✅ |
| Inventori | ✅ | ✅ | View | ❌ | View | ✅ |
| Laporan P&L | ✅ | ✅ | Terbatas | ❌ | ✅ | ❌ |
| Laporan Pajak | ✅ | ✅ | ❌ | ❌ | ✅ | ❌ |
| Payroll | ✅ | ✅ | ❌ | ❌ | View | ❌ |
| **Backup DB** | **✅** | **✅** | **❌** | **❌** | **❌** | **❌** |
| Setting Global | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| AI Features | ✅ | ✅ | Terbatas | ❌ | Terbatas | Terbatas |
| User Management | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |

---

# 23. NOTIFIKASI & KOMUNIKASI

## 23.1 Channel Notifikasi

| Channel | Digunakan Untuk |
|---------|----------------|
| **WhatsApp Business API** | Alert fraud, Daily War Report, notifikasi backup, laporan terjadwal, churn alert |
| **Email** (SendGrid) | Laporan PDF, invoice, slip gaji, backup selesai, newsletter bisnis |
| **Push Notification** (FCM) | Alert real-time POS, stok habis, fraud, approval dibutuhkan |
| **In-App Notification** | Semua alert dalam aplikasi, badge counter |
| **SMS** | OTP, alert darurat jika WA tidak terkirim |

## 23.2 Jenis Notifikasi Kritis

| Event | Channel | Penerima |
|-------|---------|---------|
| Fraud terdeteksi | WA + Push + Email | Owner + Supervisor |
| Stok kritis (< min) | Push + In-app | Inventory Manager + Owner |
| Stok habis | WA + Push | Inventory Manager + Owner |
| Bahan baku expired dalam 1 hari | WA + Push | Chef + Manager |
| Backup berhasil/gagal | WA + Email | Admin + Owner |
| PO perlu approval | Push + In-app | Approver |
| Hutang supplier jatuh tempo | WA + Email | Finance + Owner |
| Customer churn prediction | In-app + Email | CRM Manager |
| Shift kasir dimulai/selesai | Push | Supervisor |
| Anomali transaksi | Push + In-app | Supervisor + Owner |
| Laporan terjadwal ready | Email + WA | Sesuai konfigurasi |
| Daily War Report 07:00 WIB | WA + Email | Owner |

---

# 24. ONBOARDING & SETUP

## 24.1 Setup Wizard (Onboarding Baru)

Setelah registrasi, merchant melalui **Setup Wizard 8 langkah**:
1. **Profil Bisnis** — nama bisnis, logo, alamat, NPWP, jenis usaha
2. **Outlet Setup** — setup outlet pertama, pajak, currency
3. **Import Master Barang** — upload dari Excel/CSV atau input manual
4. **Setup Payment** — pilih metode pembayaran yang diterima
5. **Setup Printer & Hardware** — konfigurasi printer struk, KDS
6. **Setup User & Role** — tambah karyawan, assign role
7. **Opening Stock** — input stok awal bahan baku
8. **Test Transaksi** — simulasi transaksi kasir sebelum go-live

## 24.2 Data Migration

- Import data dari Qasir (format sesuai), Moka, Majoo, Accurate, Excel
- Mapping field semi-otomatis dengan preview sebelum import
- Data migration support oleh tim CS KasirOS
- Tidak ada downtime bisnis — setup parallel sebelum cutover

---

# 25. ROADMAP & MILESTONE

## 25.1 Phase Pengembangan

| Phase | Nama | Timeline | Budget Est. | Deliverable Utama | KPI |
|-------|------|----------|-------------|-------------------|-----|
| Phase 0 | Foundation | Bulan 1 | Rp 0–2 Jt | GCP setup, CI/CD, DB schema, Auth, RLS, multi-tenant | Infrastructure siap |
| Phase 1 | Foundation God | Bulan 1–3 | Rp 2–8 Jt | POS Core + Offline, Master Barang + Import/Export, Inventory dasar, Backup Database | Replace kasir manual 100% |
| Phase 2 | Intelligence Layer | Bulan 3–5 | Rp 5–12 Jt | Finance + Laporan Lengkap + PDF Export, AI Fraud, AI Inventory, CRM + Loyalty, Semua Payment Method | Owner lihat P&L real-time |
| Phase 3 | Expansion Engine | Bulan 5–7 | Rp 8–15 Jt | Procurement + 3-way matching, HR + Payroll, Multi-outlet consolidation, AI Smart Pricing | Kelola 5 outlet dari 1 dashboard |
| Phase 4 | AI God Mode | Bulan 7–10 | Rp 10–20 Jt | 9 modul AI aktif, Laporan Pajak + E-Faktur, Knowledge Lock Engine, Competitor Radar, Daily War Report | Fraud detection > 85% |
| Phase 5 | Moat Builder | Bulan 10–12 | Rp 12–25 Jt | Mobile CEO App, Integration Hub (delivery platform), Supplier Portal, CCTV AI opsional | 80% merchant tidak mau pindah |
| Phase 6 | Autonomous Business | Bulan 12+ | Rp 15–30 Jt | Private LLM fine-tuning, Autonomous Procurement, Self-learning pricing, Predictive expansion | 80% operasi otomatis |

---

# 26. NON-NEGOTIABLE RULES

Setiap fitur yang dibangun **wajib** memenuhi 4 kriteria ini tanpa pengecualian:

1. **Jangan bangun fitur tanpa business reason** — setiap fitur harus bisa dijawab "ini mengatasi masalah bisnis nyata apa?"

2. **Setiap fitur harus punya monetization logic** — bagaimana fitur ini berkontribusi pada revenue KasirOS atau retention merchant?

3. **Setiap AI harus punya measurable impact** — AI tidak boleh hanya "kelihatan keren" — harus ada metrik yang bisa diukur: % fraud terdeteksi, % akurasi prediksi, Rp penghematan yang terukur

4. **Setiap automation harus mengurangi biaya atau meningkatkan revenue** — automation demi automation adalah pemborosan; setiap automation harus ada ROI yang jelas

## 26.1 Nilai yang Harus Dijaga

- **Profit First** — setiap keputusan produk harus memprioritaskan profitabilitas merchant
- **Automation over Manual Work** — selalu cari cara otomasi sebelum minta manusia yang kerjakan
- **System > People Dependency** — sistem harus bisa jalan bahkan jika key person tidak ada
- **AI-First Thinking** — setiap problem baru, pertanyaan pertama: "bisakah AI membantu ini?"
- **Retention > Acquisition** — lebih murah mempertahankan merchant yang ada daripada mencari baru
- **High Switching Cost** — setiap fitur yang dibangun harus menambah "lock-in" merchant ke KasirOS
- **Strong Recurring Revenue** — prioritaskan fitur yang mendorong upgrade ke tier berbayar lebih tinggi

---

# 27. APPENDIX

## 27.1 Daftar Singkatan

| Singkatan | Kepanjangan |
|-----------|-------------|
| POS | Point of Sale |
| BOM | Bill of Materials |
| HPP | Harga Pokok Produksi / Harga Pokok Penjualan |
| FEFO | First Expired First Out |
| FIFO | First In First Out |
| KDS | Kitchen Display System |
| ESC/POS | Epson Standard Code for POS (printer protocol) |
| QRIS | Quick Response Code Indonesian Standard |
| MDR | Merchant Discount Rate |
| BNPL | Buy Now Pay Later |
| RLS | Row Level Security (PostgreSQL) |
| RBAC | Role-Based Access Control |
| WAL | Write-Ahead Logging (PostgreSQL) |
| GCS | Google Cloud Storage |
| CDN | Content Delivery Network |
| CMEK | Customer-Managed Encryption Keys |
| RTO | Recovery Time Objective |
| RPO | Recovery Point Objective |
| SLA | Service Level Agreement |
| CI/CD | Continuous Integration / Continuous Deployment |
| CLV | Customer Lifetime Value |
| RFM | Recency, Frequency, Monetary |
| AR | Accounts Receivable (Piutang) |
| AP | Accounts Payable (Hutang) |
| P&L | Profit and Loss Statement |
| PPN | Pajak Pertambahan Nilai |
| PPh | Pajak Penghasilan |
| BPJS | Badan Penyelenggara Jaminan Sosial |
| e-SPT | Electronic Surat Pemberitahuan |
| OKR | Objectives and Key Results |
| GRN | Goods Receipt Note |
| HACCP | Hazard Analysis and Critical Control Points |
| EOQ | Economic Order Quantity |
| MFA | Multi-Factor Authentication |
| PWA | Progressive Web App |
| LAN | Local Area Network |
| SKU | Stock Keeping Unit |
| PLU | Price Look-Up |
| EAN | European Article Number (barcode standard) |

## 27.2 Glossary Bisnis F&B

| Istilah | Definisi dalam Konteks KasirOS |
|---------|-------------------------------|
| Yield | Persentase bahan baku yang bisa digunakan setelah proses (100% - waste factor) |
| Cover | Satu tamu/orang yang makan di restoran |
| PPC | Plate Per Cover — rata-rata item yang dipesan per tamu |
| Shrinkage | Kehilangan stok tidak terjelaskan (potensi pencurian atau kebocoran) |
| Mise en Place | Persiapan bahan baku sebelum service — bisa di-tracking di KasirOS |
| 86 | Kode dapur: item habis/sold out |
| Tab | Tagihan pelanggan yang dibuka dan akan dibayar nanti |
| Check Average | Rata-rata nilai tagihan per meja per transaksi |
| RevPASH | Revenue Per Available Seat Hour — KPI efisiensi restoran |
| Food Cost Percentage | HPP / Revenue × 100% — target ideal < 30-35% |
| Beverage Cost % | Khusus minuman — target ideal < 20-25% |
| Break-even | Titik balik modal — KasirOS bisa hitung per outlet |

## 27.3 Changelog PRD

| Versi | Tanggal | Perubahan |
|-------|---------|-----------|
| 1.0.0 | Jan 2026 | Initial PRD — modul dasar POS, Inventory, Finance |
| 2.0.0 | Mar 2026 | Tambah 9 modul AI, Competitor Radar, Knowledge Lock Engine, 9 Engine architecture |
| 2.1.0 | Mei 2026 | **Master Barang Enterprise** (variant, multi-media 5 file, import/export template setara Qasir), **Semua metode bayar Indonesia**, **Laporan komprehensif + PDF export setara Vyapar**, **Offline-First Architecture**, **Backup Database terjadwal + manual** (admin/owner only), Revisi lengkap semua 9 engine |

---

*Dokumen ini adalah CONFIDENTIAL. Dilarang disebarkan tanpa izin tertulis dari Tim KasirOS.*

*© 2026 KasirOS — AI Business Operating System for Indonesia*

---

**Total Coverage PRD v2.1.0:**
- ✅ 10 Core Engine (9 original + Integration Hub)
- ✅ 9 Modul AI Proprietary
- ✅ Master Barang Enterprise (variant + 5 media + import/export setara Qasir)
- ✅ Core Inventory Intelligence (FEFO, batch, AI predictor)
- ✅ Semua Metode Pembayaran Indonesia (Cash, QRIS, VA, E-wallet, Kartu, BNPL, Voucher, Split)
- ✅ Laporan Komprehensif setara Vyapar + AI (50+ tipe laporan, PDF export, schedule)
- ✅ Offline-First Architecture (IndexedDB, Service Worker, Sync Queue)
- ✅ Backup Database (per jam/harian/bulanan, manual, admin/owner only)
- ✅ HR & Payroll (absensi, slip gaji, BPJS, PPh 21)
- ✅ Finance Engine (P&L, Cashflow, Neraca, Pajak, e-Faktur)
- ✅ Google Cloud Run Deployment Architecture
