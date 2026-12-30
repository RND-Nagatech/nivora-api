# Modul fitur

Modul auth sudah aktif: registrasi API, login, me, refresh dan logout. Baca docs/AUTHENTICATION.md dari root repository untuk kontrak/setup index. Workspace dan modul operasional berikutnya mengikuti IMPLEMENTATION_PLAN.md.
Gunakan controller → service/rules → repository/mapper. Logical schema/DTO dimiliki fitur.
Semua repository bisnis harus memverifikasi principal/workspace dan meneruskan session transaksi.
Registry 21 model adalah kamus nama, bukan alasan mengaktifkan 21 modul kosong atau route dummy.
