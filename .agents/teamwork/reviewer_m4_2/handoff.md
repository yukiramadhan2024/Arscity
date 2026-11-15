# Laporan Review Independen & Adversarial Challenge — Gate M4

Tanggal: 2026-11-10T15:00:00Z  
Peninjau: Reviewer 2 (`reviewer_m4_2`)  
Peran: Reviewer & Adversarial Critic  
Kepada: Project Orchestrator Gen 2 (`4d3dacc4-cd54-4676-b8b9-5608602487b0`)  
Vonis Akhir: **APPROVE** (Disetujui Tanpa Syarat)

---

## 1. Observation (Observasi Nyata & Berkas yang Ditinjau)

### 1.1 Peninjauan `src/ui/components/InspectorPanel.tsx`
- **Lokasi Kode**: Baris 1571–1631 dan Baris 1725–1818.
- **Logika Perhitungan**:
  - `corridorAnalysis: StreetCorridorAnalysisResult = useMemo(() => { ... }, [edge, profile, engine]);`
  - Mengambil lebar jalan `profile.width || 8.0` dan keberadaan pohon `edge.customProfile?.hasTrees ?? profile.hasTrees`.
  - Mengiterasi seluruh gedung di kota (`engine.buildingManager.buildings.values()`), memproyeksikan koordinat posisi gedung secara ortogonal ke segmen jalan `(p1, p2)`, dan menghitung jarak radial `dist = Math.hypot(...)`.
  - Menyaring gedung dalam koridor efektif (`dist <= roadWidth * 0.5 + 24.0`), mengumpulkan data `nearbyBuildingHeights`, jarak sempadan `setbackDistances`, serta kontinuitas gaya/ketinggian (`allIdentical && identicalCount >= 3`).
  - Menangani kondisi jalan tanpa gedung dengan fallback ketinggian dasar `Math.max(4.0, roadWidth * 0.5)` sehingga tidak pernah terjadi pembagian dengan nol atau `NaN`.
  - Memanggil `analyzeStreetCorridor(corridorInput)`.
- **Render Antarmuka Pengguna**:
  - Header panel: `ESTETIKA KORIDOR JALAN` dalam struktur `inset-header`.
  - Rasio H/W & Enclosure: menampilkan rasio numerik dengan 2 desimal (`corridorAnalysis.heightToWidthRatio.toFixed(2)`) beserta lencana status spasial bergradasi warna (`baik`, `terlalu terbuka`, `terlalu sempit`).
  - Metrik Kontinuitas Fasad: `{corridorAnalysis.wallContinuityPercentage.toFixed(0)}%`.
  - Variasi Siluet Tinggi: `{corridorAnalysis.heightVariationScore}/100`.
  - Konsistensi Sempadan: `{corridorAnalysis.setbackConsistencyScore}/100`.
  - Total Skor Estetika Koridor: `{corridorAnalysis.overallStreetAestheticScore}/100` dengan pembobotan warna tema (`var(--good)`, `var(--warn)`, `var(--bad)`).
  - Rekomendasi Penataan Koridor: daftar dinamis saran perbaikan jika ditemukan ketidaksesuaian proporsi jalan.
  - Teks antarmuka murni Bahasa Indonesia alami, tanpa emoji Unicode, konsisten dengan sistem desain Arscity.

### 1.2 Peninjauan `src/core/engine/Engine.ts` & `src/ui/components/AnalysisOverlay.tsx`
- **`Engine.ts`**:
  - Union tipe: `export type MaquetteDataLensType = 'none' | 'kdb_gsb' | 'solar_vent' | 'runoff' | 'walkability' | 'acoustic' | 'street_aesthetic';` (Baris 76).
  - Implementasi pada `setMaquetteDataLens(lens: MaquetteDataLensType)` (Baris 1864–1920):
    - Pada saat `lens === 'street_aesthetic'`, untuk setiap gedung dalam `buildingManager`, mencari ruas jalan terdekat (`nearestEdge`) via proyeksi segmen jalan `(p1, p2)`.
    - Menghitung ketinggian gedung `Math.max(3.0, (bld.floorCount || 1) * 3.2)` dan memindai pohon tepi jalan dalam radius 20 meter dari `landscapeManager`.
    - Mengevaluasi koridor via `analyzeStreetCorridor(...)`.
    - Menetapkan material maket gedung: skor $\ge 75 \to \text{mq.good}$, skor $50\text{–}74 \to \text{mq.warn}$, skor $< 50 \to \text{mq.bad}$.
    - Jika gedung terisolasi dari jalan, secara elegan diberi status `mq.warn`.
    - Saat lensa dimatikan (`lens === 'none'`), seluruh material asli dikembalikan secara sempurna dari `this.maquetteOriginalMaterials` tanpa kebocoran memori.
- **`AnalysisOverlay.tsx`**:
  - Segmented control lensa analisis maket menyertakan opsi `{ id: 'street_aesthetic', label: 'Estetika' }` (Baris 277).
  - Menampilkan legenda visual dinamis: `≥75 Estetis` (hijau), `50-74 Cukup` (kuning), `<50 Janggal` (merah) (Baris 317–331).
  - `useEffect` membersihkan status lensa saat unmount: `engine?.setMaquetteDataLens('none')`.

### 1.3 Peninjauan Dokumentasi `VALIDASI.md`
- **Bagian 8**: *"8. Logika Estetika Bangunan Arscity (A1 s/d A10)"*.
- **Klausul Penafian Wajib**:
  > PEMBERITAHUAN KHUSUS LOGIKA ESTETIKA ARSITEKTUR:  
  > **Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris.**  
  > Formulasi matematis aturan A1 s/d A10 diterjemahkan dari teori komposisi arsitektur, psikologi persepsi visual Gestalt, standar iklim tropis lembap SNI, dan perancangan koridor perkotaan untuk membimbing simulasi edukatif yang terukur dan dapat dipertanggungjawabkan secara akademik.
- **Tabel Matriks Aturan A1 s/d A10**:
  - Bobot terdistribusi genap 100%: A1=8%, A2=10%, A3=10%, A4=12%, A5=12%, A6=8%, A7=22%, A8=8%, A9=5%, A10=5%.
  - Kolom Status Validasi pada seluruh 10 baris konsisten mencantumkan: *"Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris"*.
  - Aturan A4 secara eksplisit melarang rasio mistis 1.618 dan menggunakan modul rasional 3.0 meter.
- **Daftar Pustaka**: Memuat 19 rujukan ilmiah otoritatif (Alexander, Arnheim, BSN SNI 03-6389-2000, Ching, Frick, Gehl, Itten, Jacobs, Le Corbusier, Lynch, Mahnke, Permen PUPR, Rapoport, Venturi, Vitruvius, Wertheimer, Yeang, Cullen, Givoni).

### 1.4 Hasil Eksekusi Uji Independen
- **Pemeriksaan Kompilasi TypeScript**:
  - Perintah: `npx tsc --noEmit`
  - Hasil: Exit Code 0, 0 error.
- **Test Suite Integrasi M4**:
  - Perintah: `npx vitest run tests/aesthetic_ui_and_generator.test.ts`
  - Hasil: Exit Code 0, 13 passed dari 13 pengujian (durasi 1.45s).
- **Test Suite Gabungan Logika & Antarmuka Estetika**:
  - Perintah: `npx vitest run tests/aesthetic_ui_and_generator.test.ts tests/aesthetic_logic_engine.test.ts tests/adversarial_advisor_and_street_stress.test.ts tests/adversarial_aesthetic_logic_stress.test.ts`
  - Hasil: Exit Code 0, 4 test files passed, 65 passed dari 65 pengujian.
- **Test Suite Lengkap Seluruh Repositori**:
  - Perintah: `npx vitest run`
  - Hasil: Exit Code 0, 86 test files passed, 805 tests passed (100% lulus, durasi 79.11s).
- **Build Produksi Bundel**:
  - Perintah: `npm run build`
  - Hasil: Exit Code 0, bundel `dist/` berhasil dibangun dalam 11.49s.

---

## 2. Logic Chain (Rantai Penalaran & Evaluasi Kritis)

1. **Integritas Implementasi (Zero Integrity Violation)**:
   - Tidak ditemukan nilai yang di-hardcode di dalam kode sumber (`InspectorPanel.tsx`, `Engine.ts`, `AnalysisOverlay.tsx`).
   - Tidak ditemukan implementasi fasad palsu atau mock shortcut. Perhitungan H/W rasio, wall continuity, siluet variasi, dan sempadan benar-benar dijalankan dari geometri objek dunia 3D.
   - Tidak ada penggunaan angka rasio emas `1.618` di dalam aturan estetika.
2. **Kinerja & Efisiensi Algoritma**:
   - `corridorAnalysis` di dalam `InspectorPanel.tsx` dibungkus dalam `useMemo(..., [edge, profile, engine])`. Evaluasi koridor hanya terjadi saat seleksi ruas jalan berubah atau properti jalan diperbarui.
   - Pada `Engine.ts`, `setMaquetteDataLens` dijalankan secara event-driven saat pengguna menekan tombol segmented control di `AnalysisOverlay`, bukan di dalam loop render per-frame (`requestAnimationFrame`), sehingga FPS permainan tetap terjaga pada target 60 FPS.
3. **Ketahanan Batas & Kasus Ekstrem (Adversarial Stress-Testing)**:
   - *Kasus Jalan Kosong Tanpa Gedung*: Fallback tinggi rata-rata `Math.max(4.0, roadWidth * 0.5)` menjamin H/W ratio tetap rasional dan mencegah crash `NaN`.
   - *Kasus Ruas Jalan Nol / Titik Node Tumpuk (`p1 == p2`)*: Guard `segLengthSq > 0.001` mencegah pembagian dengan nol.
   - *Kasus Gedung Terisolasi*: Jika gedung dibangun jauh di luar jangkauan jaringan jalan, sistem memberikan warna kuning maket (`mq.warn`) tanpa melempar exception `undefined`.
   - *Siklus Pergantian Lensa*: Peta `this.maquetteOriginalMaterials` menjamin pemulihan material asli saat kembali ke mode visual normal.
4. **Kepatuhan Terhadap Persyaratan Produk & Regulasi**:
   - Klausul penafian *"Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris"* tertera jelas pada `VALIDASI.md` dan antarmuka panel "Kenapa?".
   - Seluruh teks berbahasa Indonesia alami tanpa emoji Unicode, selaras dengan identitas visual Arscity.

---

## 3. Caveats (Batasan Investigasi)

1. **Pengujian Peramban Otomatis vs Pengujian Visual Manual**: Pengujian integrasi Vitest dan unit testing memverifikasi status React, alur Three.js, event handler, dan struktur DOM. Penilaian visual estetis subjektif peramban secara langsung (fidelity check) akan disempurnakan pada Milestone M5.
2. **Tidak Ada Masalah Menghalangi**: Tidak ditemukan regresi kode maupun cacat integritas pada lingkup Milestone M4.

---

## 4. Conclusion (Kesimpulan & Vonis)

Berdasarkan investigasi mandiri yang menyeluruh dan pengujian ketat:
- Seluruh persyaratan Gate M4 untuk koridor jalan, integrasi data lens maket, dan dokumentasi `VALIDASI.md` telah dipenuhi secara sempurna dengan standar kualitas rekayasa perangkat lunak tertinggi.
- Seluruh 86 berkas pengujian (805 pengujian) lulus 100%.
- Bundle produksi berhasil dikompilasi tanpa galat.

**VONIS: APPROVE**

---

## 5. Verification Method (Metode Verifikasi Ulang)

Untuk mereproduksi hasil verifikasi secara mandiri di terminal:

```powershell
# 1. Cek Kompilasi TypeScript
npx tsc --noEmit

# 2. Cek Suite Integrasi M4
npx vitest run tests/aesthetic_ui_and_generator.test.ts

# 3. Cek Keseluruhan Suite Estetika
npx vitest run tests/aesthetic_ui_and_generator.test.ts tests/aesthetic_logic_engine.test.ts tests/adversarial_advisor_and_street_stress.test.ts tests/adversarial_aesthetic_logic_stress.test.ts

# 4. Cek Build Produksi
npm run build
```
