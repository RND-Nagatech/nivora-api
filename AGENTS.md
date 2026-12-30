# Backend NIVORA

Ikuti root AGENTS.md, README backend dan docs/BACKEND_ARCHITECTURE.md/API_CONTRACT.md/DATABASE_DESIGN.md.

- Stack foundation: NestJS 12 ESM, TypeScript 6, Mongoose; Node 24.15+ atau 26+. Jangan mengganti versi mayor sebagai efek samping fitur.
- Controller hanya HTTP; aturan/otorisasi/transaksi pada service/rules; persistence pada repository/mapper.
- Health, modul auth (register/login/me/refresh/logout), laporan Home read-only, serta workspace owner/katalog produk aktif. Auth memakai tm_user/ts_sesi_login, kode USR dan mapper; laporan membaca collection bisnis dengan scope workspace milik principal. Index auth dan katalog disiapkan melalui command maintenance eksplisit, bukan startup. Jangan menganggap registry nama adalah seluruh CRUD/stok/billing.
- Tambahkan validasi/schema milik fitur dan index yang diperlukan; mapping parsial harus gagal eksplisit, bukan fallback raw Mongo.
- Scope berasal dari principal yang diverifikasi server, bukan body/query/header. Helper workspaceFilter tidak menggantikan auth.
- Update dictionary dokumentasi lalu jalankan contracts:sync bila nama berubah. Jangan mengedit generated registry tanpa sumbernya.
- Build, typecheck dan test unit sumber/fake tidak menghubungkan database. Jangan menjalankan main/server, Docker, seed, index sync, migrasi atau integrasi database hanya untuk verifikasi.
- Jangan menyalin credential/provider/domain NALARA. Environment error dan logging tidak boleh membocorkan secret.
