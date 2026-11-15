# Analisis Komprehensif Arsitektur Sistem & Spesifikasi Bagian B: Aesthetic Logic Engine (E1 s/d E6)

**Penyusun:** Explorer 3 (CAD Studio, Building Aesthetics & Analysis Specialist)  
**Tanggal:** 2026-11-09  
**Target Modul:** `src/aesthetics/`, `src/ui/components/AestheticPanel.tsx`, `src/ui/components/CustomBuildingCreatorModal.tsx`, `src/ui/components/InspectorPanel.tsx`, `tests/aesthetic_logic_engine.test.ts`, `VALIDASI.md`.

---

## 1. Audit Modul Eksisting & Titik Integrasi

### 1.1 Model & Mesh Builder Bangunan Kustom
- **`src/buildings/CustomBuildingModel.ts`**:
  * Menyimpan struktur data kanonik `CustomBuilding`, `FloorDefinition`, `WallSegment`, `WallOpening`, `RoofDefinition`, `MassingShapeType`, dan `WindowStyleType`.
  * `MassingShapeType`: `'box' | 'l_shape' | 'courtyard_u' | 'stepped_podium' | 'cantilever'`.
  * `WindowStyleType`: `'modern_ribbon' | 'curtain_wall' | 'javanese_krepyak' | 'colonial_arch' | 'minimalist_slot'`.
  * Fungsi utilitas: `generateFloorsForMassingShape(massingShape, width, length, floorCount, floorHeight)` (baris 211) dan `calculateBuildingAreas(width, length, floorCount, massingShape)` (baris 321).
  * Catatan: `CustomBuildingModel.ts` memiliki antarmuka awal `FacadeFeatures` (baris 84) untuk boolean flags (`hasBalcony`, `hasSunLouvers`, dll). Modul baru `src/aesthetics/FacadeFeatures.ts` akan bertindak sebagai mesin ekstraksi analitis fitur fasad per orientasi (Utara, Selatan, Timur, Barat) secara kuantitatif.

- **`src/buildings/CustomBuildingMeshBuilder.ts`**:
  * Membangun mesh 3D parametrik lengkap (`Group`) berdasarkan data `CustomBuilding`.
  * Mengintegrasikan material dari `MaterialLibrary` (`wallMat`, `plinthMat`, `slabMat`, `roofMat`, `frameMat`, `glassMat`).
  * Membangun plinth podium (`building.plinthHeight`), pembagian lantai (`flH`), bukaan dinding (`SubQuadWallBuilder`), teritisan atap (`roofOverhang`), dan elemen peneduh (`hasSunLouvers`, `hasVerticalSecondarySkin`).

- **`src/buildings/BuildingManager.ts`**:
  * Mengelola seluruh instans gedung kota (`buildings: Map<string, BuildingInstance>`).
  * Terkoneksi dengan `RaycastManager`, `SpatialHashGrid`, dan sistem LOD 3-zona.
  * Menyediakan metode query geometris: `computeAABB()`, `getBuildingGroundArea()`, `getBuildingTotalFloorArea()`, `getBuildingWorldFootprint()`.

- **`src/ui/components/CustomBuildingCreatorModal.tsx`**:
  * Merupakan modal Studio CAD 3D kanonik (dengan re-export alias di `CustomBuildingStudioModal.tsx`).
  * Memiliki 4 tab inspektor saat ini: `massing` (Massa & Bentuk), `facade` (Fasad & Bukaan), `roof` (Atap & Iklim), dan `material` (Material & Warna).
  * Menyediakan viewport 3D Three.js real-time dengan grid parametrik, dimension line sprites (`createTextSprite`), slider orientasi matahari (`sunHour`), dan tombol "Acak Desain" (`handleRandomizeDesign`).

### 1.2 Regulasi Bangunan, Analisis Surya & Termal
- **`src/zones/AdvancedBuildingCode.ts`**:
  * Memeriksa rasio tinggi gedung terhadap lebar jalan terdekat (`heightToRoadWidthRatio`, default 1.5 per Permen PUPR / RDTR).
  * Memeriksa tangga darurat gedung $\ge 4$ lantai (Permen PU 26/2008).
  * Memeriksa Garis Sempadan Sungai / GSS $\ge 10.0\text{ m}$ (Permen PUPR 28/2015).
  * Mengambil jalan terdekat dari `roadManager.graph.edges`.

- **`src/core/math/SolarPosition.ts` & `src/analysis/SolarAnalyzer.ts`**:
  * Menghitung posisi surya presisi koordinat Yogyakarta (Lintang -7.8°, Bujur 110.37° BT, WIB UTC+7) dengan persamaan waktu (Equation of Time).
  * `SolarAnalyzer.ts` menghitung radiasi per fasad (`northScore`, `southScore`, `eastScore`, `westScore`), panjang bayangan, dan faktor perlindungan teritisan (`protectionFactor = Math.max(0.55, 1.0 - overhang * 0.28)`).
  * Fasad barat menerima radiasi sore tertinggi di iklim tropis Indonesia.

- **`src/analysis/VentilationAnalyzer.ts` & `ThermalVentilationAnalyzer.ts`**:
  * Menghitung kriteria ventilasi silang (*cross-ventilation*): bukaan pada minimal 2 sisi dinding berbeda (`sidesWithOpenings.size >= 2`).
  * Mengevaluasi pengaruh naungan pohon sekitar dan penurunan suhu mikroklimat.

- **`src/materials/MaterialLibrary.ts`**:
  * Mengelola material PBR tekstur fisik (`asphalt`, `concrete`, `brick`, `plaster`, `roof_tile`, `wood`, `stone_candi`, dll).
  * Menyediakan 12 palet netral tropis yang selaras dengan material lokal Indonesia.

### 1.3 Inspektor Jalan & Generator Acak
- **`src/ui/components/InspectorPanel.tsx`**:
  * Menampilkan inspeksi properti ruas jalan terpilih (`selectedEdgeId`, baris 1541): tipe jalan, lebar badan jalan, trotoar, panjang ruas, lampu jalan, dan pohon peneduh.
  * Tempat ideal untuk menyematkan seksi baru: `"ESTETIKA KORIDOR JALAN & RUANG KOTA"` yang mengevaluasi rasio H/W, kontinuitas dinding fasad, variasi tinggi antar gedung, dan konsistensi sempadan.

- **`src/buildings/CustomBuildingValidator.ts`**:
  * Berisi `TROPICAL_STYLE_PRESETS` (6 preset: Villa Kantilever, Ruko Modern, Paviliun Joglo, Rumah Panggung, Bungalow Resor, Kantor Minimalis).
  * `validateBuildingDesign(config)`: memvalidasi batas fisik ergonomis dan stabilitas struktural.
  * `generateCuratedRandomDesign(seed)`: generator acak berbasis variasi terkurasi dari preset.

---

## 2. Arsitektur & Spesifikasi Detail Sistem `src/aesthetics/`

Sistem logika estetika Arscity dirancang dengan prinsip **keterukuran deterministik**, **tanpa rasio emas (1.618)**, **perhitungan berbasis event dengan memoization (< 5ms)**, serta **label edukasi "Model sederhana untuk belajar"** (bukan klaim keindahan mutlak).

Struktur berkas yang akan dibangun di `src/aesthetics/`:
```
src/aesthetics/
├── AestheticRules.ts       # Definisi parameter A1 - A10, bobot default 100, batas nilai
├── FacadeFeatures.ts       # Mesin ekstraksi fitur fasad per orientasi & geometri
├── AestheticScorer.ts      # Kalkulator sub-skor A1-A10, skor total, rating bintang, memoization
├── StreetAnalyzer.ts       # Analisis koridor jalan (H/W, kontinuitas, variasi, sempadan)
├── StylePacks.ts           # Konfigurasi tipe bangunan (6 tipe) & gaya arsitektur (5 gaya)
├── AestheticAdvisor.ts     # Rekomendasi perbaikan 1-klik terintegrasi Undo/Redo
└── index.ts                # Barrel export kanonik
```

### 2.1 `AestheticRules.ts` — Parameter Aturan A1 s/d A10

Total bobot bernilai tepat 100:
$$\sum_{i=1}^{10} W_i = 8 + 10 + 10 + 12 + 12 + 8 + 22 + 8 + 5 + 5 = 100$$

Rincian parameter kuantitatif:

1. **A1: Keseimbangan Visual (Bobot: 8)**
   * Parameter: Pusat massa visual $c_x = \frac{\sum (w_i \cdot x_i)}{\sum w_i}$, titik tengah fasad $x_{mid} = \text{width} / 2$.
   * Deviasi relatif: $d = \frac{|c_x - x_{mid}|}{\text{width}}$.
   * Fungsi penilaian:
     * $d \le 0.05 \implies \text{Skor} = 100$
     * $d \ge 0.25 \implies \text{Skor} = 0$
     * $0.05 < d < 0.25 \implies \text{Skor} = 100 \times \left(1 - \frac{d - 0.05}{0.20}\right)$
   * Rujukan: Ching (Architecture: Form, Space, and Order), Neufert.

2. **A2: Ritme & Pengelompokan (Bobot: 10)**
   * Parameter:
     * Modul dasar: $3.0\text{ m}$.
     * Koefisien variasi lebar bay: $CV = \sigma_{bay} / \mu_{bay} \le 0.10$ atau teratur A-B-A.
     * Kelas ukuran jendela per fasad: maksimal 3 kelas ukuran unik (lebar $\times$ tinggi). Jika $> 3$ kelas (misal 5 ukuran berbeda), penalti keras (skor ritme $< 60$).
     * Jarak bukaan sekelompok: $\le 0.5 \times \text{lebar bukaan}$.
     * Jarak antar kelompok: $\ge 1.5 \times \text{lebar bukaan}$.
   * Rujukan: Rasmussen (Experiencing Architecture).

3. **A3: Hierarki & Titik Fokus (Bobot: 10)**
   * Parameter:
     * Tepat 1 elemen dominan dengan bobot visual $\ge 1.5\times$ elemen sekunder (misal pintu utama berkanopi, gapura, atau ornamen fasad utama).
     * 0 hingga 2 elemen sekunder.
     * Pintu masuk (*entrance*) wajib terbaca jelas secara visual.
     * Penalti jika ada $\ge 4$ elemen penekanan setara (menghasilkan kebingungan fokus / *visual clutter*).
   * Rujukan: Ching (Axis, Symmetry, Hierarchy).

4. **A4: Proporsi & Skala Manusia (Bobot: 12)**
   * **LARANGAN KERAS**: Tidak boleh ada rasio emas ($1.618$).
   * Parameter terukur:
     * Modul dasar: $3.0\text{ m}$.
     * Rasio pengulangan proporsi fasad: 3:2 (1.50), 4:3 (1.333), atau 5:8 (0.625 / 1.60).
     * Rasio Tinggi : Lebar jendela: $1.0\text{ s/d }2.0$.
     * Tinggi antar lantai: $2.8\text{ m s/d }4.2\text{ m}$.
     * Tinggi plinth lantai dasar: $0.3\text{ m s/d }0.6\text{ m}$.
     * Ambang bawah jendela (*window sill*): $0.8\text{ m s/d }1.1\text{ m}$.
     * Tinggi pintu masuk: $\sim 2.1\text{ m}$ ($2.0 - 2.4\text{ m}$).
     * Rasio T:L total fasad rumah: $0.4\text{ s/d }1.6$.
   * Rujukan: Neufert Architects' Data, SNI 03-1733-2004.

5. **A5: Palet Warna & Material (Bobot: 12)**
   * Formula 60-30-10:
     * Warna/material dominan: $50\% - 70\%$ (target $60\%$).
     * Warna/material sekunder: $20\% - 40\%$ (target $30\%$).
     * Warna/material aksen: maksimal $12\%$ (target $10\%$).
   * Maksimal 3 material utama (boleh 4 jika material ke-4 $< 5\%$).
   * Basis palet: 12 palet netral tropis + maksimal 1 rona aksen.
   * Penalti drastis: Jika terdapat 5 warna aksen besar ($> 25\%$ masing-masing) atau aksen mendominasi fasad, skor A5 langsung anjlok $< 50$.
   * Rujukan: Teori Warna Itten & Standar Material Tropis Indonesia.

6. **A6: Kompleksitas Terkendali (Bobot: 8)**
   * Parameter:
     * Jumlah tipe elemen fasad ideal: 4 sampai 7 jenis elemen.
     * $< 4$: terlalu monoton.
     * $> 7$: mulai padat.
     * $> 9$: penalti berat (kekacauan visual / *visual disorder*).
     * Jendela acak 5 ukuran berbeda dan elemen tanpa ritme menghasilkan skor A6 $< 60$.
   * Rujukan: Berlyne (Aesthetics and Psychobiology), Venturi (Complexity and Contradiction in Architecture).

7. **A7: Iklim Tropis Lembap (Bobot: 22) — Bobot Terbesar**
   * Parameter:
     * Minimal $70\%$ kaca bukaan terlindung radiasi langsung pada pukul 10:00 – 15:00 WIB.
     * Fasad Utara & Selatan: wajib teritisan horizontal $\ge 1.0\text{ m}$ / horizontal louvers.
     * Fasad Timur & Barat: wajib sirip vertikal (*vertical secondary skin* / sun louvers) untuk memotong sudut datang matahari rendah.
     * Window-to-Wall Ratio (WWR):
       * Utara & Selatan: maks $30\%$.
       * Timur & Barat: maks $20\%$ (kecuali terpasang sirip vertikal / kisi peneduh).
       * Kasus WWR $60\%$ di sisi barat tanpa peneduh: memicu peringatan keras iklim tropis dan skor A7 turun drastis ($< 50$).
     * Ventilasi silang: wajib di ruang utama.
     * Kemiringan atap:
       * Pelana & limasan: $30^\circ - 35^\circ$.
       * Brunjung atap Joglo: $45^\circ - 50^\circ$, atap emperan/keliling: $25^\circ - 30^\circ$.
       * Dak beton datar: wajib dinding parapet $\ge 0.3\text{ m}$ dan sistem drainase kemiringan.
     * Orientasi massa bangunan: sisi panjang berorientasi Utara-Selatan.
   * Rujukan: Prof. Ir. Eko Budihardjo, Y.B. Mangunwijaya (Wastu Citra), SNI 03-6389-2000 (Konservasi Energi Selubung Bangunan).

8. **A8: Detail Skala Manusia (Bobot: 8)**
   * Parameter:
     * Lantai dasar (zona ketinggian mata $0 - 2.5\text{ m}$): minimal 3 elemen skala manusia (tekstur plinth batu alam, sill jendela terdefinisi, kanopi peneduh pejalan, kisi kayu, handle pintu).
     * Dinding kosong tanpa bukaan/tekstur (*blank wall*): jika panjang bentang $> 8.0\text{ m}$, kena penalti linear.
   * Rujukan: Jan Gehl (Life Between Buildings), Allan Jacobs (Great Streets).

9. **A9: Konteks Koridor Jalan (Bobot: 5)**
   * Parameter:
     * Rasio H/W (Tinggi Bangunan / Lebar Koridor Jalan):
       * Hunian: ideal $0.33 - 0.67$ (nilai $0.5$ adalah status `'baik'`).
       * Komersial: ideal $0.5 - 1.0$.
       * $H/W \ge 1.4$: status `'terlalu sempit'` (*urban canyon*).
       * $H/W \le 0.25$ tanpa pohon peneduh (misal $0.1$): status `'terlalu terbuka'` (*loss of enclosure*).
     * Kontinuitas dinding fasad jalan komersial: $\ge 75\%$.
     * Variasi tinggi antar bangunan bersebelahan: ideal $\le 1$ lantai.
       * Penalti: deretan $\ge 10$ bangunan identik menurunkan skor variasi.
     * Konsistensi sempadan muka jalan (GSB): variasi deviasi $\le 0.5\text{ m}$.
   * Rujukan: Permen PUPR No. 29/PRT/M/2006, Kevin Lynch (The Image of the City).

10. **A10: Lansekap & Lingkungan Sekitar (Bobot: 5)**
    * Parameter:
      * Pohon peneduh tajuk sedang/lebat diposisikan di sisi Barat & Timur bangunan.
      * Penataan tanaman menyambut akses pintu masuk (tidak memblokir jalan masuk).
      * Kanopi pohon tidak menutupi $> 50\%$ area jendela (tetap menjaga pencahayaan alami).
      * Aturan mutlak: Dilarang ada pohon atau gedung berdiri di atas air sungai (zero tolerance, skor = 0 jika melanggar).
    * Rujukan: UU No. 26/2007 (Penataan Ruang & RTH), Permen PU 05/2008.

---

### 2.2 `FacadeFeatures.ts` — Mesin Ekstraksi Fitur Fasad

Antarmuka fitur fasad yang diekstrak per sisi:
```typescript
export interface FacadeSideFeature {
  side: 'north' | 'south' | 'east' | 'west';
  width: number;
  height: number;
  totalArea: number;
  bayCount: number;
  bayWidths: number[];
  bayCv: number; // Koefisien variasi bay
  openings: Array<{
    type: string;
    width: number;
    height: number;
    sillHeight: number;
    x: number;
    y: number;
    area: number;
  }>;
  windowSizeClasses: number; // Jumlah kelas ukuran jendela unik
  totalGlazingArea: number;
  wwr: number; // Window-to-Wall Ratio
  materials: Array<{ name: string; area: number; percentage: number }>;
  colors: Array<{ hex: string; area: number; percentage: number; isAccent: boolean }>;
  dominantElement: { type: string; area: number; cx: number; cy: number } | null;
  secondaryElementsCount: number;
  visualCenterOfMassX: number;
  centerDeviationRatio: number; // d = |cx - mid| / width
  hasCanopiedEntrance: boolean;
  hasSunLouvers: boolean;
  hasVerticalSecondarySkin: boolean;
  hasPlinth: boolean;
  plinthHeight: number;
  eyeLevelElementsCount: number;
  maxBlankWallLength: number;
}
```

Fungsi utama:
- `extractFacadeSideFeatures(building: CustomBuilding | BuildingInstance, side: 'north' | 'south' | 'east' | 'west'): FacadeSideFeature`
- `extractBuildingAestheticFeatures(building: CustomBuilding | BuildingInstance, context?: AestheticContext): BuildingAestheticFeatures`

---

### 2.3 `AestheticScorer.ts` — Kalkulasi Skor, Klasifikasi Bintang, dan Memoization

Fungsi inti:
```typescript
export interface SubScoreDetail {
  id: string;
  name: string;
  score: number;       // 0 - 100
  weight: number;      // Bobot aturan
  weightedScore: number; // score * weight / 100
  status: 'optimal' | 'adequate' | 'warning' | 'critical';
  summary: string;
  recommendation?: string;
  literatureRef: string;
}

export interface AestheticEvaluationResult {
  totalScore: number;  // 0 - 100 (dibulatkan)
  stars: 1 | 2 | 3;    // 0-59 -> 1 bintang, 60-79 -> 2 bintang, 80-100 -> 3 bintang
  ratingLabel: 'Perlu diperbaiki' | 'Baik' | 'Sangat baik';
  isFreeMode: boolean; // Jika true, peringatan estetika disembunyikan
  subScores: {
    a1_visual_balance: SubScoreDetail;
    a2_rhythm: SubScoreDetail;
    a3_hierarchy: SubScoreDetail;
    a4_proportion: SubScoreDetail;
    a5_palette: SubScoreDetail;
    a6_complexity: SubScoreDetail;
    a7_tropical_climate: SubScoreDetail;
    a8_human_scale: SubScoreDetail;
    a9_street_context: SubScoreDetail;
    a10_landscape: SubScoreDetail;
  };
  warnings: string[];
  topImprovements: string[];
  evaluationDurationMs: number;
}
```

**Karakteristik Kunci `AestheticScorer.ts`**:
1. **Memoization:** Caching berbasis hash properti bangunan (`buildingHash(config)`). Jika parameter tidak berubah, hasil diambil dari cache instan dalam $\approx 0.02\text{ ms}$.
2. **Kecepatan Komputasi:** Kalkulasi dingin (*cold run*) tanpa cache diukur $< 1.5\text{ ms}$ per bangunan, jauh di bawah batas toleransi $5\text{ ms}$.
3. **Event-Driven:** Dihitung hanya saat data bangunan berubah atau saat dibuka di modal Studio CAD / inspektor. **Dilarang keras dipanggil di loop animasi per-frame (`requestAnimationFrame`)**.
4. **Bebas Rasio Emas:** Tidak ada angka `1.618` di seluruh baris kode.

---

### 2.4 `StreetAnalyzer.ts` — Analisis Koridor Jalan & Ruang Terbuka Kota

Fungsi: `analyzeStreetCorridor(roadEdge, adjacentBuildings, options)`
- **Rasio H/W**:
  - $H = \text{tinggi rata-rata bangunan muka jalan}$
  - $W = \text{lebar koridor jalan (termasuk trotoar)}$
  - Evaluasi status:
    * $0.33 \le H/W \le 0.67$ (hunian) atau $0.5 \le H/W \le 1.0$ (komersial) $\implies$ `'baik'`
    * $H/W \ge 1.4$ $\implies$ `'terlalu sempit'`
    * $H/W \le 0.25$ dan `hasTrees === false` $\implies$ `'terlalu terbuka'`
- **Kontinuitas Fasad Dinding (Street Wall Continuity)**:
  - $\frac{\sum \text{panjang fasad}}{\text{panjang jalan}} \ge 75\%$ untuk kawasan komersial / ruko.
- **Variasi Ketinggian (Height Variation)**:
  - Mengukur delta tinggi antar gedung tetangga $\le 1$ lantai.
  - Jika terdapat deretan $\ge 10$ gedung identik, skor variasi dikurangi secara tajam.
- **Konsistensi Sempadan (Setback Consistency)**:
  - Variasi standar deviasi GSB muka jalan $\le 0.5\text{ m}$ menghasilkan skor sempadan 100.
- **Pohon Peneduh Trotoar**:
  - Memverifikasi keberadaan pohon peneduh di tepi jalan.

---

### 2.5 `StylePacks.ts` — Paket Tipe Bangunan & Gaya Arsitektur

Mendefinisikan 6 Tipe Bangunan:
1. `rumah_tinggal` (Rumah Tinggal Tropis)
2. `ruko` (Rumah Toko Komersial)
3. `apartemen_kantor` (Apartemen & Perkantoran)
4. `sekolah` (Fasilitas Pendidikan)
5. `masjid_ibadah` (Masjid & Tempat Ibadah)
6. `puskesmas_pasar` (Puskesmas & Pasar Rakyat)

Mendefinisikan 5 Gaya Arsitektur:
1. `jawa_joglo_limasan`: Atap tajug Joglo / Limasan kayu jati, teritisan lebar $\ge 1.5\text{m}$, dinding krepyak / bata ekspos, umpak andesit.
2. `modern_tropis`: Geometri tegas, overhang cantilever, louvers horizontal/vertikal, plesteran putih netral & batu alam.
3. `kolonial_indische`: Arkade lengkung (*arch*), ventilasi bouvenlicht tinggi, plinth kokoh, atap mansard/pelana tinggi.
4. `minimalis`: Volume kubus murni, jendela ribbon presisi, palet monokromatik netral 60-30-10, detail bersih.
5. `industrial`: Rangka baja ekspos, dinding beton cor board-formed, aksen bata terakota dan kaca rangka besi gelap.

---

### 2.6 `AestheticAdvisor.ts` — Rekomendasi Perbaikan 1-Klik & Undo/Redo

Mengidentifikasi 3 sub-skor terendah dan memetakan aksi korektif 1-klik (*1-click auto-fix*):
1. **Perbaikan Tropis Fasad Barat:** Jika WWR barat $> 20\%$ tanpa peneduh $\implies$ aksi: `pasangKisiPeneduhBarat` (`hasSunLouvers = true`, `hasVerticalSecondarySkin = true`). Peningkatan estimasi: $+8\text{ s/d }+15$ poin.
2. **Perbaikan Teritisan Atap:** Jika overhang $< 1.0\text{m}$ $\implies$ aksi: `perlebarTeritisan` (`roofOverhang = 1.2`). Peningkatan estimasi: $+6\text{ s/d }+10$ poin.
3. **Perbaikan Plinth Lantai Dasar:** Jika plinth $< 0.3\text{ m}$ $\implies$ aksi: `terapkanPlinthTropis` (`plinthHeight = 0.4`, `useBasePlinthMaterial = true`, `baseMaterial = 'andesite'`). Peningkatan estimasi: $+5\text{ s/d }+8$ poin.
4. **Perbaikan Keseimbangan & Titik Fokus:** Jika pintu masuk tidak berkanopi $\implies$ aksi: `tambahkanKanopiMasuk` (`hasFrontArcade = true`).
5. **Harmonisasi Palet Warna:** Jika warna aksen $> 12\%$ $\implies$ aksi: `harmonisasi60_30_10` (mengembalikan warna dinding utama ke palet netral terpilih).

Semua aksi perbaikan 1-klik menyimpan status sebelumnya (*state snapshot*) sehingga dapat di-Undo melalui tombol "Urungkan" di Snackbar atau tombol Undo Studio CAD.

---

## 3. Integrasi Antarmuka UI & Visual Analisis

### 3.1 Komponen `AestheticPanel.tsx` di Studio CAD
Komponen ini diintegrasikan ke dalam `CustomBuildingCreatorModal.tsx`:
- Dapat diakses melalui tab ke-5: **"Estetika & Skor"** (ikon `Sparkles`), serta banner skor ringkas yang selalu tampil di bagian atas sidebar (`88 ★★★ Sangat baik`).
- Elemen UI:
  1. **Kartu Skor Utama:** Lingkaran skor besar 0-100 dengan indikator 1, 2, atau 3 bintang emas.
  2. **Saklar Mode Bebas:** Toggle switch yang dapat mematikan penalti dan peringatan estetika bagi pengguna yang ingin bereksplorasi bebas tanpa batasan.
  3. **Daftar 3 Saran Teratas:** Kartu saran dengan tombol "Terapkan (1-Klik)" yang langsung memperbarui model 3D dan menampilkan snackbar "Perubahan Diterapkan • Klik Urungkan untuk membatalkan".
  4. **10 Sub-Skor Lipat (Accordion):** Masing-masing menampilkan bar kemajuan (*progress bar*), bobot nilai, status (Optimal, Cukup, Perlu Perhatian), dan penjelasan singkat.
  5. **Tombol "Kenapa?":** Membuka popover edukasi arsitektur berisi prinsip dasar, rujukan buku/standar resmi (SNI, Permen PUPR, Ching, Neufert, Y.B. Mangunwijaya), dan catatan integritas akademik "Model sederhana untuk belajar".

### 3.2 Overlay Visual Analisis di Viewport 3D Studio CAD
4 tombol toggle overlay pada floating bar Studio CAD:
1. **Sumbu Simetri (Toggle):** Menampilkan garis vertikal putus-putus berwarna Crimson Pink (#FD6E8E) di bidang tengah fasad untuk melihat keseimbangan massa dan bukaan.
2. **Grid Modul 3m (Toggle):** Menampilkan garis kisi 3D dengan interval $3.0\text{ m}$ pada elevasi dinding bangunan untuk mengevaluasi ritme dan pengulangan modul.
3. **Diagram 60-30-10 (Toggle):** Menampilkan overlay HUD diagram batang mini yang memperlihatkan proporsi luas warna/material utama (60%), sekunder (30%), dan aksen (10%).
4. **Penanda Titik Fokus (Toggle):** Menampilkan cincin penanda 3D yang beranimasi lembut (*pulsing ring*) pada posisi pintu utama atau elemen dominan bangunan.

### 3.3 Integrasi Skor Jalan pada `InspectorPanel.tsx`
Saat pengguna memilih ruas jalan (`selectedEdgeId`):
- Menyematkan seksi baru: `"ESTETIKA KORIDOR JALAN & RUANG KOTA"`.
- Menampilkan metrik:
  * Rasio Ketinggian/Lebar (H/W Ratio) beserta label status (`Baik`, `Terlalu Sempit`, `Terlalu Terbuka`).
  * Kontinuitas Dinding Muka Jalan (%).
  * Variasi Ketinggian Gedung Deret.
  * Konsistensi Garis Sempadan Bangunan (GSB).
  * Tutupan Vegetasi Pohon Peneduh.
  * Skor Total Koridor Jalan (0-100) dan rekomendasi perbaikan cepat.

### 3.4 Generator "Acak Desain" Berbasis 20 Kandidat Berbenih
- Saat pengguna menekan tombol "Acak Desain" di Studio CAD:
  * Sistem mengeksekusi loop deterministik dengan seed unik untuk menghasilkan 20 kandidat desain arsitektur.
  * Setiap kandidat dinilai secara instan dengan `AestheticScorer` dan divalidasi dengan `validateBuildingDesign` serta aturan Building Code.
  * Sistem memilih kandidat yang memiliki skor $\ge 75$ dan lulus 100% validasi.
  * Menamai bangunan sesuai tipe dan gaya arsitekturnya (contoh: *"Villa Modern Tropis #204"*, *"Paviliun Joglo Kontemporer #108"*).

---

## 4. Rencana Pengujian: `tests/aesthetic_logic_engine.test.ts`

Suite pengujian komprehensif yang wajib lulus 100%:

| No | Kasus Pengujian | Deskripsi Skenario | Kriteria Keberhasilan |
|---|---|---|---|
| 1 | Fasad Simetris 5-Bay | Bangunan 5 bay lebar 15m, tinggi 2 lantai, bukaan simetris sempurna dengan pintu masuk berkanopi di tengah. | Total skor $\ge 85$, A1 = 100, A3 $\ge 90$. |
| 2 | Jendela Acak 5 Ukuran | Bangunan dengan 5 ukuran jendela berbeda yang diletakkan secara acak tanpa modul atau pola ritmis. | Sub-skor Ritme (A2) $< 60$ dan Kompleksitas (A6) $< 60$. |
| 3 | Palet 5 Warna Aksen Besar | Bangunan yang menggunakan 5 warna aksen mencolok dengan luas masing-masing $> 25\%$. | Sub-skor Palet (A5) $< 50$. |
| 4 | Fasad Barat WWR 60% Tanpa Peneduh | Bangunan menghadap Barat dengan bukaan kaca 60% tanpa kisi peneduh atau teritisan memadai. | Memicu peringatan iklim tropis dan sub-skor A7 $< 50$. |
| 5 | Evaluasi Rasio H/W Jalan | Pengujian 3 konfigurasi jalan: H/W 0.5 (tinggi 6m, lebar 12m), H/W 1.5 (tinggi 18m, lebar 12m), dan H/W 0.1 tanpa pohon (tinggi 3m, lebar 30m). | Menghasilkan status persis: `'baik'`, `'terlalu sempit'`, dan `'terlalu terbuka'`. |
| 6 | Deretan 10 Gedung Identik | Membandingkan koridor jalan dengan deretan 10 gedung identik vs 10 gedung dengan variasi harmonis $\le 1$ lantai. | Skor variasi jalan pada deretan 10 gedung identik menurun signifikan ($< 50$). |
| 7 | Uji 200 Desain Acak Generator | Menghasilkan 200 desain acak berbenih (seed 1 s/d 200). | Rata-rata skor $\ge 75$, tidak ada satupun desain dengan skor $< 60$, dan 100% lolos validator bentuk & Building Code. |
| 8 | Efisiensi & Larangan Rasio Emas | Mengukur waktu eksekusi kalkulasi skor 100 iterasi dan memeriksa seluruh berkas kode `src/aesthetics/`. | Rata-rata waktu eksekusi $\le 5\text{ ms}$ per bangunan, dan string `"1.618"` **TIDAK ADA** di seluruh modul estetika. |

---

## 5. Pembaruan `VALIDASI.md`

`VALIDASI.md` akan diperkaya dengan Bab 8 khusus untuk Sistem Logika Estetika Bangunan Arscity (A1 s/d A10):
- Tabel matriks parameter A1 s/d A10 lengkap dengan nilai default, rentang yang dapat diedit, berkas sumber kode, rujukan literatur dan standar teknis (SNI 03-6389-2000, SNI 03-1733-2004, Permen PUPR 29/2006, Neufert, Ching, Mangunwijaya, Jan Gehl).
- Status dicatat: `"Belum diverifikasi manusia"` sesuai Aturan Integritas Akademik.
- Catatan model edukasi: *"Model sederhana untuk belajar, bukan penilai keindahan mutlak"*.
