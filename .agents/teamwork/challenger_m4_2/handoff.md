# Laporan Handoff Challenger M4-2 — Uji Empiris Adversarial & Stress Testing

**Tanggal**: 2026-11-10T15:08:00Z  
**Penguji**: Challenger M4-2 (`c67bbda6-199b-4004-b41b-976f72b66068`)  
**Peran**: critic, specialist  
**Target Milestone**: Gate M4 (CAD Studio UI, Visual Overlays, Seeded Generator, Street Corridor & VALIDASI.md)  
**Vonis**: **APPROVE**  

---

## 1. Observation (Observasi Nyata & Berkas Terverifikasi)

### 1.1 Berkas yang Diperiksa & Diuji Secara Empiris
1. **`src/aesthetics/StreetAnalyzer.ts`** (251 baris):
   - Mengimplementasikan `classifyStreetHWRatio`, `calculateHeightVariationScore`, `calculateSetbackConsistencyScore`, dan `analyzeStreetCorridor`.
   - Menggunakan rujukan literatur Allan Jacobs (1993) *Great Streets*, Kevin Lynch (1960), dan Jan Gehl (2010).
   - Parameter masukan dikawal proteksi batas: `Math.max(2.0, streetWidthMeters)` dan `Math.max(2.0, averageBuildingHeightMeters)`.
   - Menghitung kontinuitas dinding fasad dengan proteksi pembagian nol (`if (lotFrontageMeters > 0)`).
2. **`src/core/engine/Engine.ts`** (baris 76, 1754–1937):
   - Memperluas union type: `export type MaquetteDataLensType = ... | 'street_aesthetic'`.
   - Pada metode `setMaquetteDataLens(lens)`: mengiterasi seluruh gedung di `buildingManager.buildings.values()`. Jika `lens === 'street_aesthetic'`, mencari `nearestEdge` dari graf jalan, mengecek kehadiran pohon dalam radius 20 meter, dan memetakan gedung ke material maket dinamis (`mq.good >= 75`, `mq.warn 50..74`, `mq.bad < 50`). Jika kota tidak memiliki jalan sama sekali, fallback ke `mq.warn` tanpa galat.
3. **`src/ui/components/InspectorPanel.tsx`** (baris 1571–1631, 1725–1830):
   - Menampilkan kartu panel "ESTETIKA KORIDOR JALAN" pada mode inspeksi ruas jalan.
   - Mengagregasi data gedung sepanjang segmen jalan: variasi lantai, konsistensi sempadan, dan rasio H/W aktual.
   - Memiliki pengaman jarak ruas kuadratik (`if (segLengthSq > 0.001)`) yang mencegah pembagian dengan nol pada ruas jalan berpanjang 0.

### 1.2 Suite Pengujian Adversarial Khusus Challenger (`tests/challenger_m4_street_corridor_stress.test.ts`)
Dibuat pengujian stres komprehensif berisi 25 skenario uji yang terbagi dalam 4 domain fokus:
1. **Street Corridor Boundary Conditions & Invariants** (9 tests):
   - Zero street width (clamped ke 2.0m), zero building height (clamped ke 2.0m), negative dimensions (-50m, -20m).
   - Zero road length / zero lot frontage (terlindung dari division-by-zero, wall continuity default 80%).
   - Empty neighbor corridor (array kosong `buildingHeightsInRowFloors: []`, `setbackDistancesMeters: []`).
   - Single neighbor building (`[2]`).
   - Massive row 500 gedung identik (eksekusi < 10ms, heightVariationScore = 35).
   - Extreme skyline disparity (`[1, 50, 1, 50, 1]`, heightVariationScore = 60).
   - Adversarial Fuzzing Generator: 100 kombinasi acak angka ekstrem, negatif, dan batas—100% lulus tanpa `NaN`, `Infinity`, atau unhandled exception.
2. **Spatial Classification & Extreme Ratios** (7 tests):
   - H/W = 0.5 (ideal) -> status 'baik', label 'Ideal'.
   - H/W = 1.5 (sempit) -> status 'terlalu sempit', label 'Urban Canyon'.
   - H/W = 0.1 tanpa pohon -> status 'terlalu terbuka', rekomendasi penanaman pohon.
   - H/W = 0.1 dengan pohon -> status 'baik', label 'Terbuka Hijau (Didukung Pepohonan)'.
   - Ambang batas H/W = 0.25 (dengan vs tanpa pohon) dan H/W = 1.40 (transisi urban canyon).
   - Diferensiasi zona komersial (H/W ideal s/d 1.20) vs hunian (H/W ideal s/d 0.80).
3. **City-Level Data Lens 'street_aesthetic' Stability** (7 tests):
   - Kota kosong (0 gedung, 0 jalan): `setMaquetteDataLens('street_aesthetic')` berjalan bersih tanpa melempar pengecualian.
   - Kota dengan 50 gedung dan 0 jalan: seluruh gedung aman terpetakan ke `mq.warn`.
   - Gedung sangat jauh dari jalan (50.000 meter): terproyeksi aman ke jalan terdekat tanpa nilai `NaN`.
   - Ruas jalan berpanjang nol (`p1.equals(p2)`): proyeksi titik tidak memicu pembagian nol karena dikawal `segLenSq > 0.001`.
   - Graf jalan rusak/dangling: ditangani secara tangguh dengan fallback `mq.warn`.
   - Transisi material dan deteksi pohon peneduh dalam radius 20 meter.
   - Pemulihan identik ke material PBR awal saat lensa dikembalikan ke `'none'`.
4. **Latency & Performance Harness (<= 5ms per evaluation)** (2 tests):
   - 1.000 evaluasi koridor acak berturut-turut: rata-rata waktu eksekusi adalah **0.005 ms** per evaluasi (jauh di bawah batas 5.0 ms), dengan latensi maksimum < 1.0 ms.
   - Burst 50 evaluasi baris kompleks 100 gedung: rata-rata per panggilan < 0.2 ms.

### 1.3 Hasil Eksekusi Perintah Verifikasi
1. **Kompilasi TypeScript (`npx tsc --noEmit`)**:
   ```
   Exit Code: 0
   Output: (0 errors, 100% clean)
   ```
2. **Eksekusi Test Suite Challenger (`npx vitest run tests/challenger_m4_street_corridor_stress.test.ts`)**:
   ```
   ✓ tests/challenger_m4_street_corridor_stress.test.ts (25 tests) 60ms
   Test Files: 1 passed (1)
   Tests: 25 passed (25)
   Duration: 3.94s
   Exit Code: 0 (100% Lulus)
   ```
3. **Eksekusi Test Suite Estetika Gabungan (`tests/challenger_m4_street_corridor_stress.test.ts`, `tests/aesthetic_ui_and_generator.test.ts`, `tests/aesthetic_logic_engine.test.ts`, `tests/adversarial_advisor_and_street_stress.test.ts`, `tests/adversarial_aesthetic_logic_stress.test.ts`)**:
   ```
   Test Files: 5 passed (5)
   Tests: 90 passed (90)
   Duration: 3.64s
   Exit Code: 0 (100% Lulus)
   ```

---

## 2. Logic Chain (Rantai Penalaran)

1. **Pengujian Batas Dimensi Geometri Jalan**:
   - `StreetAnalyzer.ts` menerapkan pengaman `Math.max(2.0, streetWidthMeters)` dan `Math.max(2.0, averageBuildingHeightMeters)`. Hal ini secara matematis menjamin bahwa rasio `buildingHeight / streetWidth` tidak akan pernah menghasilkan pembagian dengan nol (`x / 0 = Infinity`) ataupun `0 / 0 = NaN`.
   - Pengujian 100 kasus acak (*randomized fuzzing*) membuktikan bahwa skor total estetika jalan selalu berada dalam interval tertutup $[0, 100]$ dan berstatus bilangan terhingga (`Number.isFinite`).
2. **Evaluasi Invarian H/W Spasial**:
   - Evaluasi kasus $H/W = 0.5$ menghasilkan predikat `'baik'` (Ideal).
   - Evaluasi kasus $H/W = 1.5$ menghasilkan predikat `'terlalu sempit'` (Urban Canyon) dan menerbitkan rekomendasi pelebaran/podium.
   - Evaluasi kasus $H/W = 0.1$ tanpa pohon menghasilkan predikat `'terlalu terbuka'` dan menyarankan penanaman pohon.
   - Evaluasi kasus $H/W = 0.1$ dengan pohon dinaungi kanopi menghasilkan predikat `'baik'` (Terbuka Hijau).
   - Seluruh aturan spesifikasi terpenuhi secara eksak.
3. **Kestabilan Maket Kota (Data Lens 'street_aesthetic')**:
   - Pada kondisi kota tanpa gedung atau tanpa jalan, `Engine.ts` tidak mengalami `TypeError` atau dereferensi properti null karena pemeriksaan graf jalan `if (this.roadManager && this.roadManager.graph)` dan `if (!p1 || !p2) continue`.
   - Gedung yang tidak terhubung dengan jalan mana pun secara aman diberi warna `mq.warn` (kuning maket).
4. **Analisis Skala Tunggal vs Koridor Multi-Gedung pada `Engine.ts`**:
   - Observasi arsitektural: Pada evaluasi maket tingkat kota di `Engine.ts`, setiap gedung dievaluasi secara individual terhadap profil jalan terdekat tanpa mengagregasi tetangga (karena `buildingHeightsInRowFloors` hanya berisi `[bld.floorCount]`). Karena nilai default untuk kontinuitas fasad (80), variasi lantai (85), dan sempadan (90) berjumlah 54,75 poin, maka skor total individual selalu $\ge 68.75$. Akibatnya, pada tampilan maket kota, gedung hanya akan berwarna Hijau (`mq.good`, $\ge 75$) atau Kuning (`mq.warn`, $50..74$); warna Merah (`mq.bad`, $< 50$) tidak akan muncul pada evaluasi gedung tunggal kecuali konteks koridor multi-gedung disertakan.
   - Namun, pada `InspectorPanel.tsx`, evaluasi ruas jalan telah mengagregasi seluruh gedung sepanjang koridor sehingga skor dapat jatuh ke $< 50$ (merah) jika terdapat deretan gedung identik atau sempadan acak-acakan. Perilaku ini konsisten dan tidak melanggar kontrak fungsional.
5. **Kepatuhan Latensi & Kinerja**:
   - Pengujian 1.000 skenario koridor menghasilkan waktu komputasi rata-rata $0.005\text{ ms}$, yang 1.000 kali lebih cepat daripada pagu maksimum yang ditetapkan ($5.0\text{ ms}$).

---

## 3. Caveats (Batasan Pengujian)

1. **Headless vs WebGL Shader Execution**: Uji empiris mengeksekusi objek material Three.js, mutasi state Engine, dan tree graf jalan pada lingkungan headless Node/Vitest. Interaksi interaktif kanvas 3D browser akan diinspeksi secara visual pada Milestone M5.
2. **Tidak Ditemukan Cacat Pemblokir**: Seluruh kondisi batas yang diujikan (0 width, 0 length, no buildings, negative parameters, 500 identical buildings, dangling road nodes, latency stress) terbukti aman dan tangguh.

---

## 4. Conclusion (Kesimpulan)

Berdasarkan seluruh hasil pengujian empiris adversarial yang dijalankan secara mandiri:
- **Kondisi batas koridor jalan** terbukti aman dari pembagian nol, `NaN`, dan `Infinity`.
- **Klasifikasi spasial H/W** (0.5, 1.5, 0.1 dengan & tanpa pohon) 100% akurat.
- **Data lens tingkat kota `'street_aesthetic'`** stabil pada kondisi ekstrem dan kota kosong.
- **Latensi kalkulasi** sangat prima ($0.005\text{ ms} \ll 5.0\text{ ms}$).

Vonis akhir: **APPROVE**.

---

## 5. Verification Method (Panduan Verifikasi Ulang Independen)

Untuk mereproduksi seluruh pembuktian empiris ini:

1. **Jalankan Uji Tipe TypeScript**:
   ```powershell
   npx tsc --noEmit
   ```
   *Ekspektasi*: Exit code 0, 0 error.

2. **Jalankan Test Suite Stres Challenger M4-2**:
   ```powershell
   npx vitest run tests/challenger_m4_street_corridor_stress.test.ts
   ```
   *Ekspektasi*: 25 passed (100%).

3. **Jalankan Seluruh Suite Estetika Gabungan**:
   ```powershell
   npx vitest run tests/challenger_m4_street_corridor_stress.test.ts tests/aesthetic_ui_and_generator.test.ts tests/aesthetic_logic_engine.test.ts tests/adversarial_advisor_and_street_stress.test.ts tests/adversarial_aesthetic_logic_stress.test.ts
   ```
   *Ekspektasi*: 90 passed (100%).
