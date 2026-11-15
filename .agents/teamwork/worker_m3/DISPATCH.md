# DISPATCH — Worker M3 (Core Aesthetic Logic Engine & 8 Test Scenarios)

## Task Description
Implement the complete Core Aesthetic Logic Engine in `src/aesthetics/` and write the test suite `tests/aesthetic_logic_engine.test.ts` covering all 8 mandatory acceptance scenarios.

## Mandatory Files to Implement
1. `src/aesthetics/AestheticRules.ts`:
   - Weights A1=8, A2=10, A3=10, A4=12, A5=12, A6=8, A7=22, A8=8, A9=5, A10=5 (Total = 100).
   - Numerical bounds, default parameters, data structures, and literature citation comments.
2. `src/aesthetics/FacadeFeatures.ts`:
   - Feature extraction per side (North, South, East, West) and whole building.
   - NOTE: To prevent naming conflict with `src/buildings/CustomBuildingModel.ts`'s `FacadeFeatures`, export `FacadeSideFeature` and `BuildingAestheticFeatures` (do not export a conflicting type named `FacadeFeatures` or alias it carefully).
   - Extract: bay widths, CV, window size classes, glazing area, WWR, 60-30-10 color/material area percentages, dominant & secondary elements, visual center of mass cx and deviation d, overhang depth, sun louvers/secondary skin, ground floor eye-level elements.
3. `src/aesthetics/AestheticScorer.ts`:
   - Sub-scores A1 to A10 (each 0-100) and weighted total score (0-100).
   - Rating tiers: 0-59 "Perlu diperbaiki" (1 bintang), 60-79 "Baik" (2 bintang), 80-100 "Sangat baik" (3 bintang).
   - Rules:
     * A1: Visual Balance (cx center of mass, d = |cx - center| / width. 100 if d <= 0.05, linear drop to 0 at d = 0.25).
     * A2: Rhythm & Grouping (3.0m base module, bay width CV <= 0.10 or A-B-A. Max 3 window size classes. Spacing within group <= 0.5x width, between groups >= 1.5x).
     * A3: Hierarchy & Focal Point (Exactly 1 dominant element >= 1.5x secondary + 0-2 secondary. Legible entrance. >= 4 equal emphases triggers warning).
     * A4: Proportion & Human Scale (3.0m module, rational ratios 3:2, 4:3, 5:8. Window H:W 1.0-2.0, floor height 2.8-4.2m, plinth 0.3-0.6m, sill 0.8-1.1m, door ~2.1m, residential facade H:W 0.4-1.6. STRICTLY NO 1.618!).
     * A5: Palette & Materials (60-30-10 with ~10% tolerance, accent <= 12%, max 3 primary materials, 12 tropical neutral palettes + max 1 accent hue).
     * A6: Controlled Complexity (ideal 4-7 element types, > 9 penalized. Random scattered windows penalized).
     * A7: Tropical Climate (weight 22: glazing protected 10:00-15:00 WIB >= 70%, horizontal overhangs N/S, vertical louvers E/W (west strictest), WWR N/S max 30%, E/W max 20% unless vertical louvers present. Cross ventilation. Roof pitch pelana/limasan 30-35°, Joglo 45-50°, keliling 25-30°, flat roof requires parapet & drainage. Long axis N-S preferred).
     * A8: Human Scale Details (ground floor >= 3 eye-level elements, blank wall > 8m penalized).
     * A9: Street Context (H/W residential 0.33-0.67, commercial 0.5-1.0; commercial wall continuity >= 75%; height variation <= 1 floor and no rows of >= 10 identical buildings; uniform setback ~0.5m).
     * A10: Landscape (East/West trees, welcoming entrance, canopy <= 50% window coverage, no tree/building over water).
   - Performance: memoized by building hash/ID, execution time <= 5ms per building. Strictly NO golden ratio constant (1.618).
4. `src/aesthetics/StreetAnalyzer.ts`:
   - Corridor analysis: H/W ratio (0.5 'baik', 1.5 'terlalu sempit', 0.1 without trees 'terlalu terbuka'), wall continuity, height variation, setback consistency, trees. Row of 10 identical buildings decreases variation score.
5. `src/aesthetics/StylePacks.ts`:
   - 6 Building Types: Rumah tinggal, Ruko, Apartemen & kantor, Sekolah, Masjid/ibadah, Puskesmas & pasar.
   - 5 Architectural Styles: Jawa Joglo & Limasan, Modern Tropis, Kolonial Indische, Minimalis, Industrial.
   - 12 Tropical Neutral Palettes: Putih Kapur (#F8FAFC), Abu Semen Terang (#E2E8F0), Abu Beton Sedang (#94A3B8), Abu Arang Gelap (#334155), Hitam Andesit (#1E293B), Krem Pasir Tropis (#FEF3C7), Batu Paras Yogya (#F5F5DC), Bata Merah Bakar (#9A3412), Kayu Jati Matang (#78350F), Cokelat Bambu Tua (#B45309), Abu Candi Merapi (#475569), Hijau Sage Tropis (#4D7C0F), plus max 1 accent hue.
6. `src/aesthetics/AestheticAdvisor.ts`:
   - Analyzes lowest sub-scores, generates top 3 actionable 1-click advice items with state changes that can be applied and undone.
7. `src/aesthetics/index.ts`:
   - Clean barrel re-export of all aesthetic types, rules, scorers, analyzers, style packs, and advisors.
8. `tests/aesthetic_logic_engine.test.ts`:
   - Must cover all 8 required scenarios:
     1. Fasad simetris 5 bay dengan pintu masuk berkanopi mendapat skor total >= 85.
     2. Jendela tersebar acak dengan 5 ukuran berbeda mendapat skor ritme dan kompleksitas < 60.
     3. Lima warna aksen besar (> 25%) membuat skor palet < 50.
     4. WWR 60% di sisi barat tanpa peneduh memicu peringatan tropis (skor A7 rendah).
     5. Rasio H/W jalan untuk kasus 0.5 (baik), 1.5 (terlalu sempit), dan 0.1 tanpa pohon (terlalu terbuka) menghasilkan status yang benar.
     6. Deretan 10 bangunan identik menurunkan skor variasi jalan.
     7. 200 desain acak berbenih dari generator memiliki rata-rata skor >= 75, tidak ada yang < 60, dan seluruhnya lolos validator bentuk serta Building Code.
     8. Waktu hitung skor satu bangunan <= 5 ms dan kalkulasi tidak menggunakan angka rasio emas (1.618).

## Mandatory Integrity Warning
DO NOT CHEAT. All implementations must be genuine. DO NOT hardcode test results, create dummy/facade implementations, or circumvent the intended task. A teamwork_auditor will independently verify your work. Integrity violations WILL be detected and your work WILL be rejected.

## Verification Requirements
- Run `npx tsc --noEmit` to ensure 0 TypeScript compilation errors.
- Run `npx vitest run tests/aesthetic_logic_engine.test.ts` to ensure 100% test pass.
- Run `Select-String -Path "src\aesthetics\*.ts" -Pattern "1\.618"` to ensure zero occurrences of 1.618.
- Document commands and results in `handoff.md`.
