# Dispatch: Worker M3 (Aesthetic Logic Engine Core & Unit Tests)

You are dispatched as `teamwork_worker` for Milestone M3 of the Arscity Production Integration.
Read `c:\Projects\Arscity\.agents\teamwork\ORIGINAL_REQUEST.md` and `c:\Projects\Arscity\.agents\teamwork\orchestrator_1\PROJECT.md` before starting work.

## Mission
Build and verify the core Aesthetic Logic Engine (`src/aesthetics/`) and its comprehensive unit test suite (`tests/aesthetic_logic_engine.test.ts`).

## File Ownership
You exclusively own:
- `src/aesthetics/AestheticRules.ts`
- `src/aesthetics/FacadeFeatures.ts`
- `src/aesthetics/AestheticScorer.ts`
- `src/aesthetics/StreetAnalyzer.ts`
- `src/aesthetics/StylePacks.ts`
- `src/aesthetics/AestheticAdvisor.ts`
- `src/aesthetics/index.ts`
- `tests/aesthetic_logic_engine.test.ts`

Do NOT modify UI components in `src/ui/` or `VALIDASI.md` — those belong to Milestone M4.

## Detailed Requirements

1. `src/aesthetics/AestheticRules.ts`:
   - Exact rule weights summing to 100:
     * A1 Keseimbangan visual: 8
     * A2 Ritme & pengelompokan bukaan: 10
     * A3 Hierarki & titik fokus: 10
     * A4 Proporsi & skala manusia: 12
     * A5 Palet warna & material: 12
     * A6 Kompleksitas terkendali: 8
     * A7 Keselarasan iklim tropis: 22
     * A8 Detail & artikulasi skala manusia: 8
     * A9 Konteks koridor jalan: 5
     * A10 Lansekap terintegrasi: 5
     Total = 100.
   - Clean parameter definitions with editable ranges, mathematical defaults, and literature citations in comments.

2. `src/aesthetics/FacadeFeatures.ts`:
   - Extraction of architectural features per side (North, South, East, West) and whole building from `CustomBuildingConfig` (or mock config in tests):
     * Bays: width list, module CV (coefficient of variation).
     * Openings: count, width, height, aspect ratio (H:W), sill height, header height, window size classes (<= 3 classes ideal).
     * Entrance: presence, width, canopy/porch presence, visual dominance.
     * Areas: gross wall area, glazing area, WWR (Window-to-Wall Ratio).
     * Colors & materials: percentages of primary, secondary, and accent colors/materials (evaluating 60-30-10 pattern).
     * Shading: overhang eave depth, horizontal sunshades (North/South), vertical fins/louvers/secondary skin (East/West).
     * Visual center of mass ($c_x$) and deviation $d = |c_x - \text{center}| / \text{width}$.
     * Ground floor eye-level elements (<= 3m elevation): plinth, canopy, door, decorative louvers, planter box, textured base.

3. `src/aesthetics/AestheticScorer.ts`:
   - Scoring formulas for A1 to A10:
     * A1: Visual center of mass deviation $d$. If $d \le 0.05 \implies 100$. Linear drop to 0 at $d = 0.25$.
     * A2: 3.0m base module, CV of bay width $\le 0.10$ or A-B-A rhythm. Max 3 window size classes. Opening gap in group $\le 0.5\times$ window width, between groups $\ge 1.5\times$.
     * A3: Exactly 1 dominant element ($\ge 1.5\times$ secondary or clear contrast) + 0-2 secondary elements. Entrance must be legible. Penalty if $\ge 4$ equal emphases.
     * A4: Modul 3.0m and repeating rational proportions (3:2, 4:3, 5:8). Window H:W ratio 1.0-2.0, floor height 2.8-4.2m, plinth 0.3-0.6m, window sill 0.8-1.1m, door height ~2.1m, house facade H:W ratio 0.4-1.6. DILARANG menggunakan angka rasio emas (1.618)!
     * A5: 60-30-10 rule (tolerance $\pm 10\%$, accent max 12%). Max 3 primary materials (allow 4th only if $< 5\%$). Basis 12 tropical neutral palettes + max 1 accent hue.
     * A6: Controlled complexity: 4-7 element types is ideal (100). Penalty if $> 9$ types or $< 3$ types.
     * A7: Tropical climate (weight 22): Shaded glass 10:00-15:00 WIB $\ge 70\%$. Horizontal shading on North/South, vertical fins on East/West (West most critical). WWR North/South max 30%, East/West max 20% unless vertical fins present. Cross-ventilation in main spaces. Sloped roof 30-35 deg (pelana/limasan), 45-50 deg (Joglo brunjung), or flat roof with parapet & drainage. Long axis North-South orientation preferred.
     * A8: Human scale details: Ground floor has $\ge 3$ eye-level elements. Blank wall $> 8\text{m}$ penalized.
     * A9: Street corridor context: evaluated via `StreetAnalyzer`.
     * A10: Integrated landscape: shade trees East/West, welcoming entrance, tree canopy not covering $> 50\%$ windows, no trees/buildings in water.
   - Aggregate score (0-100), Star rating:
     * 0-59: "Perlu diperbaiki" (1 bintang)
     * 60-79: "Baik" (2 bintang)
     * 80-100: "Sangat baik" (3 bintang)
   - Performance: Event-driven calculation with memoization cache (< 5ms per building). NEVER computed per animation frame.
   - NO golden ratio: Zero instances of 1.618 in calculations.

4. `src/aesthetics/StreetAnalyzer.ts`:
   - Evaluates street corridors:
     * Street H/W ratio: residential ideal 0.33-0.67, commercial ideal 0.5-1.0. If $H/W \ge 1.4 \implies$ `'terlalu sempit'`, if $H/W \le 0.25$ without trees $\implies$ `'terlalu terbuka'`, otherwise `'baik'`.
     * Street wall continuity: commercial $\ge 75\%$.
     * Height variation: gentle variation $\le 1$ floor, penalty for $\ge 10$ identical buildings in a row.
     * Setback consistency: uniform within $\pm 0.5\text{m}$.
     * Tree shading presence.

5. `src/aesthetics/StylePacks.ts`:
   - 6 Building Types: Rumah tinggal, Ruko, Apartemen & kantor, Sekolah, Masjid/ibadah, Puskesmas & pasar.
   - 5 Architectural Styles: Jawa Joglo & Limasan, Modern Tropis, Kolonial Indische, Minimalis, Industrial.
   - 12 Tropical Neutral Palettes + 1 accent hue: Putih Kapur (#F8FAFC), Abu Semen Terang (#E2E8F0), Abu Beton Sedang (#94A3B8), Abu Arang Gelap (#334155), Hitam Andesit (#1E293B), Krem Pasir Tropis (#FEF3C7), Batu Paras Yogya (#F5F5DC), Bata Merah Bakar (#9A3412), Kayu Jati Matang (#78350F), Cokelat Bambu Tua (#B45309), Abu Candi Merapi (#475569), Hijau Sage Tropis (#4D7C0F).

6. `src/aesthetics/AestheticAdvisor.ts`:
   - Returns top 3 1-click advice items with actionable diffs for Undo/Redo:
     * e.g., "Pasang sirip peneduh vertikal pada fasad barat untuk mengurangi silau & panas", "Perlebar teritisan atap menjadi 1.2m", "Tambahkan plinth 0.4m di lantai dasar".

7. `src/aesthetics/index.ts`:
   - Clean public re-exports of all types, rules, scorer, analyzers, and style packs.

8. `tests/aesthetic_logic_engine.test.ts`:
   - 8 mandatory test scenarios from Acceptance Criteria R2:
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

## Completion Criteria
1. `src/aesthetics/` modules created and cleanly typed.
2. `tests/aesthetic_logic_engine.test.ts` created and passing 100%.
3. `npx tsc --noEmit` exits with 0 errors.
4. `npx vitest run tests/aesthetic_logic_engine.test.ts` passes 100%.
5. Existing test suites continue to pass without regressions.
6. Write a detailed `handoff.md` in your state folder and send a completion message to the orchestrator.
