# NIVORA API — Foundation

Hasil pemeriksaan terbaru dan batas implementasi tersedia pada [audit fitur](../docs/FEATURE_AUDIT.md). Setelah `npm run build`, command `npm run verify:features` menjalankan integrasi eksplisit pada MongoDB disposable milik script, tanpa membaca `.env` proyek. Binary `mongod` lokal diperlukan; jangan mengarahkannya ke database aplikasi.

> **Build & deploy produksi?** Lihat [DEPLOYMENT.md](DEPLOYMENT.md) — langkah build, menjalankan dengan PM2/systemd, setup database satu perintah (`npm run db:setup`), Nginx reverse proxy, dan Cloudflare Tunnel.

Fondasi NestJS 12 + TypeScript 6 + Mongoose, mengikuti [arsitektur](../docs/BACKEND_ARCHITECTURE.md) dan [kontrak database](../docs/DATABASE_DESIGN.md). Gunakan Node 24.15+ dalam jalur 24, atau Node 26+. Versi dependency aktual dikunci di package-lock.json; TypeScript tetap 6 agar cocok dengan peer dependency Swagger.

## Yang sudah dibuat

- Bootstrap ESM, konfigurasi environment tervalidasi, graceful shutdown dan banner listening setelah `app.listen` berhasil.
- Prefix `/api/v1`, response/error envelope, request ID, validation whitelist, batas body 256 KB, Helmet, CORS allowlist dan rate-limit process-local.
- Koneksi MongoDB dengan timeout, autoCreate/autoIndex nonaktif dan tanpa Redis/BullMQ.
- `GET /api/v1/health/live`, `GET /api/v1/health/ready`; Swagger opsional pada `/api/v1/docs`.
- Registry nama collection/field/code/reference mengikuti dictionary desain, dengan mapper document/query/projection, flat schema factory, helper scope workspace dan counter kode bisnis atomik satu nomor.
- Unit test memakai object fake/schema lokal; tidak membutuhkan MongoDB, API listener atau provider.
- `GET /api/v1/reports/dashboard?month=YYYY-MM` mengembalikan ringkasan Home read-only dari transaksi milik workspace akun. Akun baru tanpa workspace mendapat `workspaceReady: false` dan nilai kosong; tidak ada data contoh yang disisipkan.
- Modul Penitipan awal menyediakan options toko/produk/harga efektif, filtered list + aggregate summary, create draft/confirmed dengan idempotency, edit draft API, dan confirm dengan perubahan stok/ledger atomik. Query selalu mengambil workspace dari owner terautentikasi. Ringkasan hanya menghitung confirmed (usulan DEC-035).

**Autentikasi sudah ditambahkan:** login email/nomor HP + password, registrasi API, me, refresh satu kali pakai dan logout; lihat [AUTHENTICATION.md](../docs/AUTHENTICATION.md) untuk setup index dan pembuatan akun.

**Sudah tersedia pada menu Lainnya:** CRUD Mitra Toko, edit profil usaha/struk, ubah password dengan pencabutan sesi, daftar Pengingat dari jadwal tersimpan dan expiry batch, pembacaan status/invoice Langganan, serta penghapusan akun/data usaha aktif dengan verifikasi password. **Masih pending:** harga titip per toko lengkap, pembuatan jadwal/push, pencatatan pembayaran, checkout/provider, printer Bluetooth dan retensi backup final. Modul Penitipan saat ini belum menghasilkan audit/reminder kunjungan secara otomatis. `src/modules/README.md` adalah petunjuk penambahan fitur.

## Struktur

```text
src/
├── main.ts                       # entry/error boundary
├── bootstrap.ts                  # HTTP setup, Swagger, listener
├── app.module.ts                 # config, database, throttle, health, auth
├── config/environment.ts
├── common/                       # envelope, middleware, filter, interceptors, DTO
├── database/
│   ├── database.module.ts
│   ├── workspace-scope.ts
│   └── persistence/              # registry, mapper, schema factory, code allocator
├── health/                       # controller/service/module
├── modules/auth/                  # DTO/controller/service/rules/repository/schemas/guard
├── modules/consignments/          # store options, list/filter, draft, confirm, void/reversal, receipt
└── scripts/                       # auth/catalog/consignment index maintenance; manual only
test/                             # unit/source-only fakes
scripts/dev.mjs                   # compile watch + node watch
scripts/sync-contracts.mjs         # sinkronisasi nama dari dictionary, tanpa DB
```

## Setup development manual

Perintah berikut disediakan untuk pengguna; server/Docker/database tidak dijalankan dalam pembuatan foundation ini.

```sh
npm ci --ignore-scripts
cp .env.example .env
```

Konfigurasi contoh untuk instalasi baru: API `3200`, MongoDB lokal `27018`, database `nivora`. Database aktif pada `.env` yang sudah ada tidak diganti otomatis; pertahankan URI lama sampai data dimigrasi terencana. Jangan menyalin `.env`/database NALARA. Tidak ada credential provider yang diperlukan untuk base ini.

Sebelum memakai aplikasi, setelah MongoDB tersedia, jalankan satu perintah setup untuk menyiapkan seluruh index, katalog langganan, dan koleksi pemeliharaan pada database yang sama:

```sh
npm run db:setup
```

`db:setup` menjalankan build lalu secara berurutan: `db:auth-indexes` (registrasi/login/reset), `db:catalog-indexes` (workspace/produk), `db:consignment-indexes` (penitipan), `db:inspection-indexes` (pengecekan), `db:subscription-setup` (katalog paket langganan), `db:store-payment-indexes` (pembayaran toko), dan `db:push-indexes` (FCM). Perintah ini idempoten dan non-destructive — aman dijalankan ulang (misalnya saat deployment atau setelah menambah fitur), dan berhenti pada langkah pertama yang gagal. Setiap setup juga dapat dijalankan satu per satu lewat `npm run db:<nama>`; semuanya manual dan tidak berjalan saat startup. Form Daftar Flutter telah memakai endpoint register.

Jika memakai MongoDB Docker lokal yang disertakan, jalankan dan inisialisasi replica set sekali:

```sh
docker compose up -d mongodb
docker compose exec mongodb mongosh --quiet --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"localhost:27017"}]})'
```

Compose hanya untuk development, port terikat ke loopback dan volume terpisah. Ia tidak menyediakan auth/TLS database produksi. Jangan menghapus volume sebagai cara memperbaiki koneksi. Jika sudah mempunyai replica set/Atlas khusus NIVORA, isi URI sendiri dan lewati Docker.

```sh
npm run start:dev
```

Mode development melakukan build awal lalu menjalankan compiler watch dan Node watch. Untuk menjalankan hasil build:

```sh
npm run build
npm start
```

Konfirmasi yang diharapkan setelah MongoDB dan listener siap:

```text
API listening on port 3200
API: http://localhost:3200/api/v1
Health: http://localhost:3200/api/v1/health/ready
Swagger: http://localhost:3200/api/v1/docs
```

Baris sukses tidak dicetak sebelum listen berhasil. Initial connection MongoDB wajib dan bounded; bila database belum tersedia, startup gagal alih-alih mengaku siap. Setelah startup, liveness tidak mem-ping database; readiness memeriksa connection state dan ping dengan deadline 1,5 detik/cache 5 detik.

## Konfigurasi

| Variable | Arti |
|---|---|
| `NODE_ENV` | development/test/production |
| `HOST`, `PORT` | bind listener; development `0.0.0.0:3200` agar bisa diakses device LAN |
| `MONGODB_URI` | wajib, database khusus NIVORA; replica set untuk transaksi fitur berikutnya |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | batas startup/server selection; default 5000 ms |
| `LOG_LEVEL` | log/warn/error/debug; banner listening menggunakan logger terpisah |
| `SWAGGER_ENABLED` | default non-production; pada production default false bila tidak diisi |
| `CORS_ORIGINS` | origin browser persis, dipisahkan koma; kosong tidak mengizinkan cross-origin browser; bukan kontrol auth native |
| `TRUST_PROXY_HOPS` | 0 secara default; sesuaikan hanya dengan reverse proxy yang benar-benar digunakan |

HTTPS produksi ditangani ingress/reverse proxy. Jangan mengaktifkan trust proxy tanpa mengetahui topologi atau mengizinkan wildcard CORS untuk mengatasi error auth.

## Contract HTTP

Sukses JSON dibungkus satu kali sebagai `{ "data": ... }`. Error memakai `{ "error": { "code", "message", "requestId" } }`; pesan validasi bisa array. Request ID juga ada di header `X-Request-Id`. Error tak terduga tidak membocorkan stack/credential.

Contoh readiness setelah layanan hidup:

```json
{"data":{"status":"ok","service":"nivora-api","checkedAt":"2026-12-21T00:00:00.000Z","database":"connected"}}
```

Timestamp contoh bukan nilai runtime tetap. `/api/v1/health` tanpa suffix tidak tersedia. Endpoint auth dan katalog produk pada [kontrak API](../docs/API_CONTRACT.md) sudah tersedia; endpoint operasional lain masih draft. Client tidak menganggap token tersimpan valid sebelum server memverifikasi sesi.

## Batas persistence foundation

- Physical collection/field memakai Indonesia, logical/API tetap camelCase. Registry dihasilkan melalui `npm run contracts:sync`; test membandingkannya dengan JSON desain.
- Pada resource berkode, `_id` logical adalah kode bisnis, `_id` MongoDB UUID privat. Projection harus memilih `_id` logical bila memerlukan kode. Unknown field/operator ditolak.
- Document mapper mendukung flat fields serta embedded receipt profile/plan limits yang sudah terdaftar. Opaque audit/outbox payload memerlukan mapper fitur eksplisit; tidak ada fallback Mixed bebas.
- Flat schema factory menjaga required/validation yang didefinisikan fitur, timestamp/nama fisik, kode immutable dan unique index primer. Ia menolak nested schema yang belum didukung. Seluruh validasi domain dan index desain lainnya belum otomatis dikompilasi/diterapkan.
- Query mapper mendukung comparison, in/nin/exists dan and/or terbatas. Regex, `$where`, `$expr`, aggregation dan generic repository/update mapper belum didukung; jangan menyisipkan raw operator sebagai workaround.
- `workspaceFilter` hanya menerima principal yang nanti diverifikasi auth server; helper ini bukan autentikasi. Semua lookup/transaksi fitur tetap harus memverifikasi ownership/scope pada kedua sisi dan meneruskan session yang sama.
- BusinessCodes menyediakan alokasi satu nomor per operasi memakai `$inc`, namespace global user/workspace/paket serta namespace per-workspace. Jangan memakai count+1, mengubah kode saat rename atau mereset counter global. Range allocation dan race/rollback dengan MongoDB nyata belum diuji.
- Tidak ada index sync/migration/seed otomatis saat startup. Setiap database baru memerlukan setup maintenance secara manual — cukup `npm run db:setup` untuk menyiapkan seluruh index dan katalog langganan sekaligus, atau command `db:<nama>` per fitur. Semua command tidak menghapus data/index dan dapat dijalankan ulang; pemeriksaan fitur gagal tertutup bila index belum tersedia. Jangan memakai `syncIndexes()` pada database pengguna sebagai pemeriksaan.

## Katalog produk

Modul `products/` menyediakan workspace owner sederhana, daftar/cari/tambah/edit/arsip produk, serta unggah/baca foto privat. Stok awal positif dan dokumen produk masuk satu transaksi MongoDB; deployment memerlukan replica set. Foto JPG/PNG maksimal 5 MB disimpan di `backend/uploads/products` (diabaikan Git). Jika server memakai container atau beberapa instance, pasang volume persisten bersama sebelum memakai foto di produksi. Penyimpanan Firebase belum diaktifkan. Lihat [kontrak API](../docs/API_CONTRACT.md) untuk request dan batas field.

## Pemeriksaan

```sh
npm run build
npm run typecheck
npm run format:check
npm test
```

Script test mengompilasi ke `.test-dist` lalu menjalankan Node test runner. Test hanya memakai fake connection, local schema dan import bootstrap tanpa memanggilnya. Ini bukan bukti MongoDB transaction/race, HTTP listener, Docker image atau provider sudah diuji. Lihat [VERIFICATION.md](../docs/VERIFICATION.md) untuk hasil aktual.

Untuk menambah fitur, ikuti root AGENTS dan pemisahan controller → service/rules → repository. Registrasikan schema fitur ketika benar-benar ada; jangan membuat endpoint sukses palsu. Sumber API framework: [Nest first steps](https://docs.nestjs.com/first-steps), [configuration](https://docs.nestjs.com/techniques/configuration), [version compatibility](https://docs.nestjs.com/faq/versions).

### Reset password melalui Resend

Konfigurasi `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, dan opsional `RESEND_TEST_RECIPIENT` di environment backend. Development dapat mengirim ke inbox uji; production hanya mengirim ke email akun dan mewajibkan sender domain terverifikasi. Jalankan maintenance `npm run db:auth-indexes` setelah build untuk menyiapkan koleksi/index reset. Lihat [AUTHENTICATION.md](../docs/AUTHENTICATION.md).

Setel `PASSWORD_RESET_OTP_TTL_MINUTES=5` dan `PASSWORD_RESET_RESEND_COOLDOWN_SECONDS=60` di `.env` bila ingin mengubah masa berlaku kode atau countdown kirim ulang. Contoh: `PASSWORD_RESET_RESEND_COOLDOWN_SECONDS=90` menampilkan 1:30 di aplikasi. Nilai default berlaku saat variabel tidak diisi; restart backend setelah mengubah `.env`. Backend mengirim kedua durasi dalam respons agar countdown Flutter sesuai aturan server.

## Laporan analitik

GET /api/v1/reports/analytics/:kind?month=YYYY-MM&storeId=...&productId=... membaca data workspace owner. Jenis dan definisi metrik tersedia di [API_CONTRACT](../docs/API_CONTRACT.md). Data penjualan dan tagihan kini berasal dari posting modul inspections.

## Penjualan, pengecekan dan penarikan

Modul inspections menyediakan daftar toko dan batch, posting pengecekan, serta penerimaan barang kembali. Tagihan dihasilkan dari jumlah terjual dan harga snapshot. Pencatatan pembayaran dan printer settlement masih terpisah dari modul ini. Setelah build jalankan `npm run db:inspection-indexes` secara manual pada database yang sama. Tidak ada setup index otomatis saat startup. Posting membutuhkan replica set atau layanan MongoDB yang mendukung transaksi. Lihat [kontrak endpoint](../docs/API_CONTRACT.md).
