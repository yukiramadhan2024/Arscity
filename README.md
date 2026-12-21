# Arscity

> **City builder sandbox 3D berbasis browser (WebGL 2.0 + C++20/WASM SIMD128) berfokus pada arsitektur Nusantara, tata kota tropis, dan eksplorasi skala manusia 1:1.**

Arscity (v6.2) dirancang untuk memperkenalkan konsep arsitektur, regulasi tata ruang Indonesia (KDB, KLB, GSB, KDH), dan desain iklim tropis melalui pengalaman membangun dan berjalan langsung di dalam kota (*learning through building*). Menggabungkan **Three.js**, **Hybrid 2K/1K CC0 PBR ArchViz**, **Kota Hidup berbasis GPU Instancing** (lalu lintas lajur kiri, pejalan kaki artikulasi 7-bagian, serta fitur mengemudi kendaraan gaya GTA), **Geografi Multi-Bioma & Perluasan Peta Live (400m–1200m)**, **Studio Foto Arsitektur 4K**, serta akselerasi inti **C++20/WebAssembly (`~15%` codebase)**.

Lihat dokumentasi teknis & riwayat perubahan lengkap di **[DOKUMENTASI_ARSCITY_V6.md](./DOKUMENTASI_ARSCITY_V6.md)** dan sistem desain UI di **[DESIGN.md](./DESIGN.md)**.

---

## Fitur Utama

- **God Eye Camera Kontrol Halus**: Kamera isometrik/perspektif bebas sudut 50° dengan pan WASD/mouse edge, orbit halus, batas anti-tembus tanah, tampak atas ortografis denah kota, dan mode inspeksi fasad objek.
- **Topological Road-Graph Pathfinding & Walkability 400m**:
  - Penelusuran rute terpendek berbasis algoritma Dijkstra pada graf jalan nyata (`RoadGraph`) dengan ruas garis lurus maupun kurva Bezier.
  - Evaluasi keterjangkauan pejalan kaki 400 meter (standar 5 menit jalan kaki Permen PU 03/2014) dari fasilitas umum (Sekolah, Masjid, Puskesmas, Balai Warga) menyusuri koridor jalan riil (bukan garis lurus semu).
  - Pendaran koridor pejalan kaki hijau lembut (`#34C759`) pada *CityScoreOverlay* dan deteksi otomatis bangunan/kavling yang terisolasi dari akses jaringan jalan.
- **Model Bangunan Terpadu (Unified Building Model)**:
  - Rumah Tipe 36/54, Villa 2 Lantai, Rumah Tradisional Joglo & Limasan, Ruko 3 Lantai, Gedung Perkantoran, Apartemen, Sekolah, Masjid, Puskesmas, Balai Warga.
  - Bangunan kustom terintegrasi penuh: footprint poligon bebas, ekstrusi lantai bertingkat, pembagian modular dinding tanpa CSG (jendela tunggal/ganda/jalusi, pintu, balkon, kanopi), dan ragam atap (pelana, limasan, joglo, perisai, dak datar).
- **Simulasi Cellular Automata Mikroklimat & Hidrologi Antar-Kavling**:
  - Difusi spasial radius 25 meter: kavling dengan KDH tinggi (>30%) dan pepohonan peneduh memancarkan efek pendinginan mikro (-1.5°C s/d -3.0°C) dan bantuan serapan air ke kavling di sekitarnya.
  - Kavling dengan KDB tinggi (>75%) dan perkerasan masif memancarkan beban panas *Urban Heat Island* (+0.8°C s/d +2.0°C) serta melimpahkan kelebihan debit air hujan (*runoff overflow*) ke jalan dan kavling tetangga.
  - Umpan balik real-time pada *InspectorPanel* memaparkan kontribusi lingkungan mikro sekitar bangunan.
- **Architectural Data Lenses & Mode Maket Putih 3D**:
  - Mode visualisasi maket studio arsitektur (*White Maquette Data Lens*): permukaan tanah dan bangunan netral dirender dengan material putih gading matte berbayangan lembut.
  - Visualisasi dinamis data tematik: Kepatuhan KDB/GSB, Panas Surya & Ventilasi, Limpasan Banjir Mikro, serta Keterjangkauan Pejalan Kaki 400m dengan palet diredam (`#34C759` Hijau Ideal, `#FF9500` Amber Peringatan, `#FF3B30` Merah Kritis).
  - Transisi instan (0 ms) kembali ke material tekstur PBR asli saat lensa dinonaktifkan.
- **Smart Auto-Zoning / Pengembangan Kawasan Otomatis**:
  - Fitur cerdas **Kembangkan Kawasan Otomatis** untuk kavling kosong berstatus zonasi aktif.
  - Menentukan tipe dan proporsi bangunan yang sesuai dengan zona, memosisikan dan merotasi bangunan tepat di belakang garis GSB Depan menghadap jalan terdekat, membatasi tapak agar tidak melanggar batas maksimum KDB, serta otomatis menanam pohon peneduh dan sumur resapan agar memenuhi KDH >= 25%.
  - Seluruh rangkaian penempatan dibungkus dalam *CompositeCommand* tunggal yang mendukung pembatalan (*Undo/Redo*) dalam satu langkah bersih.
- **Simulasi Biaya Siklus Hidup 10 Tahun (CAPEX vs OPEX Tropis)**:
  - Kalkulasi Rencana Anggaran Biaya konstruksi awal (CAPEX) disandingkan dengan estimasi biaya operasional dan konsumsi energi 10 tahun (OPEX).
  - Beban pendinginan (AC) dihitung berdasarkan efektivitas ventilasi silang, kedalaman teritisan/overstek atap, naungan pohon peneduh, serta material atap.
  - Risiko pemeliharaan kelembapan dan banjir dipengaruhi oleh rasio KDH dan ketersediaan sumur resapan.
  - Peringkat Efisiensi Bangunan Hijau (*Tropical Efficiency Grade A s/d E*) memvisualisasikan penghematan finansial riil dari desain pasif tropis.
- **Kota Hidup Nusantara & Berkendara Gaya GTA (v5.0 – v6.2)**:
  - **Lalu Lintas Kendaraan GPU-Instanced** (`AmbientTrafficSystem.ts` & `ProceduralVehicleBuilder.ts`): 4 arketipe mobil skala 1:1 (*hatchback*, *MPV*, *sedan*, *shuttle bus*) dengan cat `MeshPhysicalMaterial` (*clearcoat* + refleksi HDRI), melaju pada lajur kiri mengikuti kemiringan bukit, dilengkapi anti-tabrakan 3D global, *intersection slot lock*, dan lampu malam otomatis.
  - **Pejalan Kaki Artikulasi 7-Bagian** (`AmbientPedestrianSystem.ts`): Siluet manusia proporsional dengan gerakan pinggul, lutut, dan ayunan lengan nyata di trotoar/plaza serta payung otomatis saat hujan.
  - **Mengemudi Bebas Gaya GTA** (`DrivableVehicleController.ts`): Dekati kendaraan mana pun di Mode Pejalan Kaki lalu tekan **`F`** untuk masuk dan mengendarainya langsung dengan lampu sorot malam otomatis.
- **Hybrid 2K/1K PBR ArchViz, Geografi Multi-Bioma, & Perluasan Peta Live**:
  - **26 Paket Tekstur PBR CC0** (`public/assets/textures/manifest.json`): 13 material dominan 2K JPG + 13 material sekunder/organik 1K JPG (`Bark007`, `Moss002`, `Fabric030`) dengan `anisotropy = 16`, shader anti-tiling, *Contact AO*, *Dynamic Wet-Rain PBR*, dan *Aerial Perspective*.
  - **6 Geografi & 6 Suasana Atmosfer Live**: Daratan, Pantai Pasir, Pulau, Kepulauan, Pegunungan & Lembah, serta Danau Kaldera; dilengkapi *Auto-Biome Flora Spawner* (kelapa pesisir & pinus pegunungan) dan perluasan peta langsung `400m -> 1200m`.
  - **Mode Pejalan Kaki 1:1 & Studio Foto 4K (`P`)**: Mode *Hands-Free* (`H`), X-Ray interior (`N`), tata perabot (`Tab`), serta kamera arsitektur lensa `24mm/35mm/50mm/85mm` dengan ekspor PNG 4K tanpa HUD.
- **Atmosfer Astronomis & Langit 4 Fase (Night Glow & Solar Physics)**:
  - Simulasi posisi matahari astronomis Yogyakarta (-7.8° LS, 110.37° BT vs meridian WIB 105° BT) dengan koreksi bujur dan *Equation of Time* (tengah hari surya riil berkisar 11:20–11:55 WIB).
  - Pendaran otomatis cahaya jendela interior (`emissive` hangat 2700K `#FFE4B5`), papan nama toko `1024x224`, dan lampu jalan dengan *ground light pool* saat memasuki senja hingga fajar (17:45–05:30 WIB).
- **Antarmuka Visionary Intelligence Matte Pastel (v4.0) — Lihat [DESIGN.md](./DESIGN.md)**:
  - Mengusung palet **Matte Pastel 50:50** antara **Seal Blue** (`#DBF2FC` / `#D3EFFA`) dan **Navy Blue** (`#072D59` / `#0A2E5B`) dengan **10% Crimson Pink** (`#FD6E8E` / `#FC8296`) sebagai sorotan fokus utama, bayangan 3D taktil **Seal Blue (`#8CD3F5`)** di atas panel Navy, serta **Kebijakan Nir-Glow** & **Nol-Emoji**.
  - Sistem Desain terdokumentasi penuh di [`DESIGN.md`](./DESIGN.md): 8-Color Token System (`src/app/index.css`), kartu folder *Matte Pastel Solid* tanpa efek blur glassmorphism di `WorldHubModal`, sistem ketat **2 Font** (**Plus Jakarta Sans** & **JetBrains Mono**), serta HUD bebas tabrakan (`TopHeader`, `SideUtilityDock` terpusat vertikal kiri, `BottomToolbar`, dan notifikasi `SnackbarHost` di tengah atas).
- **Aesthetic Logic Engine (A1–A10) & Perbukitan Anti-Tenggelam**:
  - Mesin skor estetika arsitektur tropis (`src/aesthetics/`) berbasis riset & **SNI** (`A1`–`A10`, bobot total `100`, tanpa rasio emas `1,618`, *event-driven <= 5 ms*) lengkap dengan saran perbaikan 1-klik di Studio CAD, modal glosarium **"Kenapa?"**, **Mode Bebas**, serta analisis **Estetika Koridor Jalan** di kota (`InspectorPanel` & lensa `Estetika`).
  - Kontur terain *Perbukitan* & *Lembah Sungai* menjaga elevasi dasar daratan `>= 0.30 m` di atas muka air (`-0.45 m`) dengan *auto-terracing* pondasi gedung, penyesuaian kontur jalan, dan jembatan otomatis.
- **Performa Nyata & Autosave Tanpa Duplikat**:
  - Penggabungan geometri pohon (`mergeGeometries`), pembekuan matriks statis (`matrixAutoUpdate = false`), pooling material terpusat (`MaterialLibrary`), serta `logarithmicDepthBuffer: true`.
  - Penyimpanan otomatis berbasis identitas kota tetap **`activeCityId`** & penanda **`hasUnsavedChanges`** agar tidak menggandakan berkas kota di `IndexedDBStorage`.
- **Penyimpanan Tahan Banting & Audit Data**:
  - Penyimpanan persisten IndexedDB (`ArscityDB`) dengan skema v2.0.0, migrasi sekuensial, dan deserialisasi atomik anti-korupsi data (`localStorage` sebagai fallback), dilengkapi standar validasi akademik di [`VALIDASI.md`](./VALIDASI.md).
  - Tipografi **Plus Jakarta Sans** & **JetBrains Mono** sesuai spesifikasi [`DESIGN.md`](./DESIGN.md).
  - Paket tekstur PBR 1K asli berlisensi CC0 terdaftar di `manifest.json`.
  - Riwayat Undo/Redo menyeluruh (hingga 200 riwayat) berbasis *Delta Command Pattern* dan command grouping.

---

## Tech Stack

- **Runtime & Build**: [Vite](https://vitejs.dev/) + [TypeScript](https://www.typescriptlang.org/) (Strict Mode) + **C++20 / WebAssembly SIMD128** (`cpp/core/`)
- **Render Engine 3D**: [Three.js](https://threejs.org/) (MIT) dengan GPU Instancing (`InstancedWorldBatcher`) & Hybrid 2K/1K PBR
- **Pengujian Otomatis**: [Vitest](https://vitest.dev/) (MIT) — 117 berkas uji, 1.039 pengujian terverifikasi
- **UI Framework & State**: [React](https://react.dev/) + [Zustand](https://github.com/pmndrs/zustand)
- **Penyimpanan**: IndexedDB API murni dengan fallback localStorage
- **Komputasi Geometri**: [earcut](https://github.com/mapbox/earcut) (ISC) untuk triangulasi poligon
- **Ikonografi**: [Lucide React](https://lucide.dev/) (ISC)
- **Tipografi**: Plus Jakarta Sans & JetBrains Mono ([DESIGN.md](./DESIGN.md))

---

## Panduan Memulai Cepat

### Prasyarat
- Node.js versi 18 atau lebih tinggi
- Browser modern (Chrome, Edge, Firefox, Safari) dengan dukungan WebGL 2.0

### Instalasi & Menjalankan Server Dev
```bash
# Pasang dependensi
npm install

# Jalankan server pengembangan lokal
npm run dev
```
Buka URL lokal yang muncul (biasanya `http://localhost:5173`) di peramban Anda.

### Menjalankan Pengujian Otomatis (Unit Tests)
```bash
# Menjalankan seluruh unit test (Vitest)
npm run test
```
Seluruh kalkulasi kritis teruji secara otomatis:
- Kalkulasi luas poligon (Shoelace) dan titik dalam poligon (Ray-casting)
- Aturan KDB/KLB/KDH/GSB regulasi Indonesia
- Waktu surya astronomis & Equation of Time Yogyakarta
- Algoritma shortest-path Dijkstra & Walkability 400m (`RoadGraph`)
- Pengembangan zona otomatis patuh regulasi (`AutoZoningService`)
- Estimasi biaya siklus hidup 10 tahun CAPEX vs OPEX (`CostEstimator`)
- Difusi mikroklimat & hidrologi cellular automata (`ThermalVentilationAnalyzer`, `RunoffSimulator`)
- Roundtrip serializer atomik dan riwayat undo/redo

### Menjalankan Uji Beban 300 Gedung
1. Buka aplikasi di peramban.
2. Klik tombol **FPS** pada bar navigasi atas atau buka menu **Pengaturan > Alat Uji Beban**.
3. Klik tombol **Jalankan Uji Beban 300 Gedung**.
4. Amati pembentukan 300 gedung dan 3 km jalan dengan telemetri WebGL live (FPS, draw calls, segitiga, dan buffer memori).

---

## Lisensi & Atribusi Aset

Seluruh kode sumber dilisensikan di bawah [MIT License](./LICENSE). Seluruh aset foto tekstur dan font menggunakan lisensi domain publik (CC0 1.0 Universal) atau SIL OFL 1.1 yang tercatat pada katalog terbuka [manifest.json](./public/assets/textures/manifest.json).
