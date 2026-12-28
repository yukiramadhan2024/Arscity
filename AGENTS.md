---
description: Aturan permanen pengembangan Desktop-Only Arscity (wajib rebuild penuh, nol downgrade kualitas, dan keamanan lingkungan Windows/Electron).
---

# Arscity Workspace Rules

Aturan berikut WAJIB dipatuhi pada setiap pekerjaan pengembangan di `c:\Projects\Arscity`.

## 1. Fokus Aplikasi Desktop & Wajib Rebuild Penuh
- **Target utama adalah aplikasi Desktop Windows (`Arscity.exe`)**, bukan deployment Web.
- **Jangan pernah memindahkan** `dist-desktop/win-unpacked/Arscity.exe` keluar dari `c:\Projects\Arscity\dist-desktop\win-unpacked\`, dan jaga agar shortcut `C:\Users\Yuki\Desktop\Arscity.lnk` tetap mengarah ke lokasi tersebut.
- **Setiap kali ada perkembangan atau perubahan kode baru**, WAJIB jalankan build penuh hingga tuntas agar seluruh kode dan `.exe` langsung terbarui:
  1. Jika ada perubahan di `cpp/`, jalankan `npm.cmd run build:wasm` dan `npm.cmd run test:cpp`.
  2. Sebelum rebuild `.exe`, periksa apakah `Arscity.exe` sedang berjalan (`Get-Process -Name Arscity -ErrorAction SilentlyContinue`); jika masih terbuka, beri tahu pengguna agar menutupnya terlebih dahulu (jangan paksa matikan jendela aktif pengguna tanpa izin).
  3. Jalankan `npm.cmd run desktop:build` (yang otomatis menjalankan `tsc`, `vite build`, `electron-builder --win --dir`, lalu membersihkan folder duplikat `dist/`).
  4. Jalankan verifikasi `npx.cmd tsc --noEmit` dan tes terkait (`npx.cmd vitest run ...`).
- **Smoke Test `Arscity.exe` di Windows**: Saat menjalankan `dist-desktop/win-unpacked/Arscity.exe` (mis. dengan `ARSCITY_ELECTRON_SMOKE=1`), WAJIB hapus `ELECTRON_RUN_AS_NODE` dari environment proses anak dan gunakan folder temporer terpisah pada `ARSCITY_DOCUMENTS_DIR` (lalu hapus folder temporer tersebut setelah selesai).

## 2. Larangan Downgrade Kualitas
- **DILARANG menurunkan kualitas** aplikasi desktop, visual 3D, aset tekstur PBR 2K/1K di `public/assets/textures/`, maupun kualitas kode demi meringankan ukuran atau mempercepat performa.
- Peringanan ukuran hanya boleh menggunakan cara zero-downgrade (mis. menjaga `electronLanguages: ["en-US", "id"]`, `!node_modules/**/*` di `package.json`, auto-clean `dist/`, dan menghapus cache sementara git-ignored seperti `.audit-screenshots/`, `cpp/build/`, `node_modules/.vite/`).

## 3. Kebersihan Workspace, Desain, & Keamanan SSD
- **Komunikasi**: Gunakan Bahasa Indonesia dan tautan file klik (`file:///...`) saat merujuk berkas.
- **Desain HUD (`DESIGN.md`)**: Pertahankan tema Dark Navy Archviz Glass (`.arscity-hud-panel`), palet Matte Pastel, `0` emoji Unicode di `src/` dan `electron/`, `0` neon glow, dan maksimal 2 font (`Plus Jakarta Sans` & `JetBrains Mono`).
- **Lindungi SSD & Proses**: Jangan pernah meninggalkan dev server, test watcher, atau proses `Arscity.exe` menyala di latar belakang setelah selesai dipakai.
- **Berkas Pribadi Pengguna**: Jangan pernah menyunting, men-stage, meng-commit, atau mengembalikan `DOKUMENTASI_ARSCITY_V6.md` kecuali diminta secara eksplisit.
