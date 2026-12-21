# Dokumentasi Lengkap Arscity (v6.0 – v6.2)

> **Dokumen referensi teknis & ringkasan perubahan lengkap proyek Arscity — siap diunggah sebagai konteks ke Gemini.**
> Diperbarui: **21 Desember 2026** | Status Build: **Lulus (`npx tsc --noEmit` 0 error, 117/117 file tes Vitest / 1.039/1.039 tes lulus, `npm run build` sukses 12,56 detik)**.

---

## 1. Gambaran Umum Proyek

**Arscity** adalah *city builder sandbox 3D* berbasis browser (WebGL 2.0) yang berfokus pada **arsitektur Nusantara, tata ruang perkotaan Indonesia (KDB, KLB, GSB, KDH), mikroklimat tropis, dan pengalaman eksplorasi skala manusia 1:1**.

Arsitektur Arscity saat ini menggunakan mesin hibrida **TypeScript + Three.js + C++20/WebAssembly (SIMD128)**:
- **Frontend & Rendering 3D**: TypeScript (Strict Mode), React, Zustand, Three.js, Vite (dengan *code-splitting* vendor/engine).
- **Inti Komputasi Kecepatan Tinggi (`~15%` codebase C++20/WASM)**: `cpp/core/**` dikompilasi ke `public/wasm/arscity_core.wasm` (versi ABI `540`) melalui `src/wasm/WasmCoreBridge.ts`, mempercepat simulasi terain, geometri jalan/jembatan, lalu lintas, pejalan kaki, flora, *Contact AO*, dan *spatial queries* tanpa menurunkan kualitas visual.
- **Sistem Desain UI (`DESIGN.md`)**: Palet **Matte Pastel 50:50** antara **Seal Blue** (`#D3EFFA` / `#DBF2FC`) dan **Navy Blue** (`#0A2E5B` / `#072D59`) dengan aksen **Crimson Pink** (`#FC8296` / `#FD6E8E`), **0 emoji Unicode di `src/`**, **0 neon glow**, dan maksimal **2 font** (`Plus Jakarta Sans` & `JetBrains Mono`).

---

## 2. Arsitektur Fitur Utama Saat Ini (v6.2)

### A. Mesin Render 3D, Performa, & Hybrid 2K/1K PBR ArchViz
1. **Paket Tekstur CC0 Hybrid 2K/1K (`public/assets/textures/manifest.json`)**:
   - **26 paket tekstur PBR nyata** berlisensi CC0 dari ambientCG (`scripts/download-textures.mjs`).
   - **13 material dominan beresolusi 2K JPG**: `aspal`, `beton`, `bata_merah`, `plester`, `genteng`, `kayu`, `rumput`, `paving`, `trotoar`, `tanah`, `batu_alam`, `pasir`, `tebing_batu`.
   - **13 material sekunder & organik beresolusi 1K JPG**, termasuk 3 paket baru: `kulit_kayu` (`Bark007`), `daun` (`Moss002`), dan `kain_interior` (`Fabric030`).
   - Seluruh tekstur menggunakan `anisotropy = 16`, mipmapping trilinear, `aoMap.channel = 0`, dan shader anti-tiling dua skala (*dual-scale rotated anti-tiling*) di `src/materials/MaterialLibrary.ts`.
2. **Kalibrasi PBR Realistis & WebGL2 Hot-Swap**:
   - Perbaikan *hot-swap* tekstur WebGL2 (`texStorage2D`): saat gambar 2K selesai diunduh menggantikan kanvas fallback 512px, tekstur lama di-`dispose()` dan `source` diganti secara bersih (`syncClonedTextureOnLoad`) sehingga GPU mengalokasikan ulang tekstur 2K penuh tanpa `GL_INVALID_VALUE`.
   - Material berpori (dinding, aspal, batu, kayu, genteng) terkunci matte (`roughness >= 0.88`, `metalness = 0.0`, bebas bintik kilau/*specular fireflies*) saat cuaca cerah.
   - Transisi cuaca basah dinamis (`wetnessFactor` `0.0 -> 1.0` dalam 4 detik saat hujan) dengan genangan organik halus pada aspal/plaza dan pantulan lampu jalan malam yang diperkuat.
   - Sinkronisasi *environment map* (`registerExternalEnvMapMaterial`) ke `Terrain`, kendaraan, marka jalan, dan vegetasi secara real-time mengikuti fase waktu (`day`, `golden_hour`, `night`, `overcast`).
3. **Contact Ambient Occlusion (AO) & Aerial Perspective**:
   - *Contact AO* otomatis pada pertemuan pondasi gedung dengan tanah (`0.35m` terbawah), bawah teritisan atap, dan ceruk kusen (`PrefabMeshBuilder.ts`, `MaterialLibrary.applyContactAOVertexColors` berakselerasi WASM).
   - `THREE.FogExp2` tersinkronisasi real-time dengan warna cakrawala `SkyDome` untuk kedalaman atmosferik hingga ujung peta 1200m.
4. **Optimasi Performa & GPU Instancing**:
   - **Smart Hybrid Culling** di Mode Pejalan Kaki: 100% eksterior gedung tetap terlihat hingga `far = 4500m`, sedangkan sub-grup interior & perabot hanya aktif `< 55m` / saat berada di dalam gedung / saat mode X-Ray aktif; `frustumCulled = false` hanya untuk radius `< 20m`.
   - **`InstancedWorldBatcher` (`src/world/InstancedWorldBatcher.ts`)**: Menggabungkan ratusan pohon, lampu jalan, bollard, bangku, bak pohon, dan pagar kavling ke dalam `THREE.InstancedMesh` terpusat dengan dukungan penambahan, penghapusan O(1), pembaruan elevasi, dan deduplikasi spasial 2D.
   - **Code-Splitting (`vite.config.ts`)**: Memisahkan `vendor-three` (`874 kB`), `vendor-ui` (`195 kB`), `vendor-react` (`145 kB`), `chunk-urban-engine` (`1,230 kB`), `chunk-cad-studio` (`137 kB`), `chunk-export-gis` (`70 kB`), dan modal-modal lazy-loaded sehingga bundel utama `index` hanya `676 kB`.

### B. Kota Hidup Nusantara & Sistem Kendaraan GTA-Style
1. **Lalu Lintas Kendaraan GPU-Instanced (`src/simulation/AmbientTrafficSystem.ts` & `ProceduralVehicleBuilder.ts`)**:
   - 4 arketipe kendaraan prosedural 1:1 (*hatchback*, *MPV*, *sedan*, *shuttle bus*) dengan bodi 2-lapis *tumblehome*, kabin kaca gelap, velg alloy metalik lembut, bayangan kontak kolong, material cat `MeshPhysicalMaterial` (*clearcoat* >= 0.5 + refleksi HDRI), serta pendaran lampu depan/rem di malam hari & hujan.
   - Melaju pada **lajur kiri** (aturan Indonesia) di sepanjang `RoadGraph.ts`, mengikuti kemiringan tanjakan/turunan bukit (*hill pitch alignment*), dilengkapi anti-tabrakan 3D global, *intersection slot lock*, dan *deadlock recovery*.
2. **Pejalan Kaki Artikulasi 7-Bagian (`src/simulation/AmbientPedestrianSystem.ts` & `ProceduralPedestrianBuilder.ts`)**:
   - Figur manusia organik proporsional dengan artikulasi sendi pinggul, lutut, dan lengan nyata (7 `InstancedMesh` ringan), berjalan khusus di trotoar dan plaza, jeda berhenti alami, serta membuka payung saat hujan.
3. **Berkendara Bebas Gaya GTA (`src/simulation/DrivableVehicleController.ts` & `FirstPersonController.ts`)**:
   - Di Mode Pejalan Kaki, pemain dapat mendekati mobil AI di jalan atau mobil parkir mana pun lalu menekan **`F`** untuk masuk/membajak dan mengendarainya secara langsung (fisika kemudi, akselerasi, rem, kamera mengemudi, serta sorotan lampu depan `THREE.SpotLight` otomatis pada malam hari/hujan).

### C. Geografi Multi-Bioma, Flora Otomatis, & Perluasan Peta Live
1. **6 Prasetel Geografi Live & 6 Suasana Atmosfer (`src/world/Terrain.ts`, `LightingSystem.ts`)**:
   - Geografi: `mainland` (Daratan), `coastal_beach` (Pantai), `island` (Pulau), `archipelago` (Kepulauan), `mountain_valley` (Pegunungan & Lembah), dan `caldera_lake` (Danau Kaldera berair).
   - Suasana: `tropical_sunny`, `coastal_breeze`, `highland_mist`, `archipelago_sunset`, `caldera_serenity`, dan `monsoon_rain`.
2. **Perluasan Peta Live (`expandMapBounds`: `400m -> 600m -> 800m -> 1000m -> 1200m`)**:
   - Memperluas peta langsung di dalam game sambil menjaga kontur, jalan, sungai, dan bangunan lama 100% utuh, lalu menyambung bioma & vegetasi otomatis di sabuk tepi baru.
3. **Auto-Biome Flora Spawner (`src/world/LandscapeManager.ts` & `AestheticLandscapeBuilder.ts`)**:
   - Otomatis menanam **Pohon Kelapa Pesisir** (`tree_coconut_palm`, batang melengkung condong ke arah laut) di sabuk pantai pasir, pohon peneduh tropis di dataran rendah, dan **Pohon Pinus Pegunungan** (`tree_highland_pine`) di lereng tinggi, sambil menghindari air, tebing > 34°, koridor jalan, dan tapak gedung.
   - Seluruh pohon dianimasikan shader angin GPU (`src/materials/WindShader.ts`).

### D. Mode Pejalan Kaki 1:1, Studio Foto 4K, & Tata Ruang
- **Mode Pejalan Kaki (`FirstPersonController.ts`)**: Skala manusia 1:1, *Hands-Free* (`H`), X-Ray tembus gedung (`N`), tata perabot interior interaktif (`Tab`), dan berkendara bebas (`F` / `V`).
- **Architectural Photo Mode (`src/ui/components/PhotoModeOverlay.tsx`, pintasan `P`)**: Lensa optik nyata (`24mm`, `35mm`, `50mm`, `85mm`), garis komposisi (*Rule of Thirds*, *Diagonal*), kontrol jam matahari/cuaca/exposure langsung, vignette/tilt-shift halus, dan ekspor **PNG 4K** tanpa HUD.
- **Aesthetic Logic Engine (A1–A10), Regulasi Tata Ruang, & Simulasi**: Evaluasi KDB/KLB/GSB/KDH, *Auto-Zoning*, difusi mikroklimat & hidrologi *Cellular Automata*, *Walkability 400m* & koridor BRT (`TransitWalkabilitySystem.ts`), estimasi CAPEX/OPEX 10 tahun, serta ekspor real-world/GIS.

---

## 3. Riwayat Perubahan Lengkap (v6.0 -> v6.1 -> v6.2)

### v6.0 (`a1229b1` — 15 Desember 2026)
- Integrasi inti **C++20/WASM SIMD128** awal (`TerrainKernel`, `RoadSpatialKernel`, `TrafficKernel`, `PedestrianKernel`, `MeshBufferKernel`).
- Implementasi **Kota Hidup** (lalu lintas & pejalan kaki GPU-instanced, shader angin GPU), **Photo Mode 4K**, *Contact AO*, *Dynamic Wet-Rain PBR*, *Aerial Perspective*, dan optimasi performa tanpa downgrade kualitas.

### v6.1 (`4b64be8` — 16 Desember 2026)
- Ekspansi inti **C++20/WASM hingga ~15% codebase** (40+ kernel di `cpp/core/`: bangunan, atap, interior, perabot, jalan, jembatan, persimpangan, flora, hidrologi, transit, audio DSP, codec biner kota).
- Penambahan sistem **GTA-Style Vehicle Hijacking & Driving** (`src/simulation/DrivableVehicleController.ts`) untuk mengambil dan mengendarai kendaraan apa saja di jalanan kota.

### v6.2 (17–21 Desember 2026 — Upgrade Visual PBR 2K/1K & Perbaikan Bug Visual)
Perubahan terbaru di *working tree* saat ini (siap commit):

1. **Upgrade Pipeline Tekstur PBR Hybrid 2K/1K & Perbaikan WebGL2**:
   - [scripts/download-textures.mjs](file:///c:/Projects/Arscity/scripts/download-textures.mjs) & [public/assets/textures/manifest.json](file:///c:/Projects/Arscity/public/assets/textures/manifest.json): Menaikkan 13 material utama ke 2K JPG dan menambahkan 3 paket 1K baru (`kulit_kayu`, `daun`, `kain_interior`), total 26 paket CC0.
   - [src/materials/MaterialLibrary.ts](file:///c:/Projects/Arscity/src/materials/MaterialLibrary.ts): Memperbaiki *hot-swap* WebGL2 `texStorage2D` (`dispose()` + penggantian `source` + `syncClonedTextureOnLoad`), memperbaiki kompilasi shader air Three.js r160 (`normal = normalize(tbn * mapN)` menggantikan `perturbNormalArb`), menghapus warna pink mencolok pada *envMap* `golden_hour`, serta mendaftarkan sinkronisasi *envMap* eksternal untuk terain, marka jalan, kendaraan, dan pohon.
   - [src/core/engine/LightingSystem.ts](file:///c:/Projects/Arscity/src/core/engine/LightingSystem.ts), [GraphicsPresets.ts](file:///c:/Projects/Arscity/src/core/engine/GraphicsPresets.ts), [PostProcessingManager.ts](file:///c:/Projects/Arscity/src/core/engine/PostProcessingManager.ts): Kalibrasi pencahayaan, *pixel ratio* (`high >= 1.75`, `ultra >= 2.0`), dan *post-processing*.
   - [src/simulation/AmbientTrafficSystem.ts](file:///c:/Projects/Arscity/src/simulation/AmbientTrafficSystem.ts), [DrivableVehicleController.ts](file:///c:/Projects/Arscity/src/simulation/DrivableVehicleController.ts), [ProceduralVehicleBuilder.ts](file:///c:/Projects/Arscity/src/simulation/ProceduralVehicleBuilder.ts): Upgrade bodi kendaraan ke `MeshPhysicalMaterial` (*clearcoat* >= 0.5 + refleksi HDRI) dan tekstur sorot lampu depan halus.

2. **Perbaikan Tulisan Papan Nama Ruko & Stensil Jalan**:
   - [src/materials/ProceduralTextureGen.ts](file:///c:/Projects/Arscity/src/materials/ProceduralTextureGen.ts): Resolusi `getStoreSignboardTexture` dinaikkan dari `512x128` ke **`1024x224`**, `getRoadSurfaceNameTexture` dinaikkan ke **`1024x256+`**, keduanya dengan `anisotropy = 16` dan mipmapping trilinear.
   - [src/buildings/PrefabMeshBuilder.ts](file:///c:/Projects/Arscity/src/buildings/PrefabMeshBuilder.ts) & [src/buildings/TectonicComponents.ts](file:///c:/Projects/Arscity/src/buildings/TectonicComponents.ts): Memindahkan boks planter balkon dari posisi menggantung `-0.40m` di bawah pelat ke atas dek balkon, merapikan kedalaman balkon Juliet lantai 2 (`0.38m` menempel fasad), dan memosisikan panel papan nama `PlaneGeometry` di sisi terdepan (`+35mm` bebas *Z-fighting*) agar 100% bebas halangan dari tinggi mata pejalan kaki (`1.72m`).
   - [src/materials/MaterialLibrary.ts](file:///c:/Projects/Arscity/src/materials/MaterialLibrary.ts) & [src/roads/RoadGeometryBuilder.ts](file:///c:/Projects/Arscity/src/roads/RoadGeometryBuilder.ts): Kalibrasi material papan nama (`roughness: 0.72`, `envMapIntensity: 0.08`) agar tidak silau saat sore dan tajam di siang/malam hari.

3. **Perombakan Total Batang, Cabang, Tajuk, & Penataan Pohon Trotoar**:
   - [src/world/AestheticLandscapeBuilder.ts](file:///c:/Projects/Arscity/src/world/AestheticLandscapeBuilder.ts): Menambahkan `buildNaturalBranchingTrunk` dan `applyCylindricalBarkUVs` — batang utama kontinu dengan *root flare* di `Y = 0`, cabang berpangkal tepat pada sumbu batang sebelum dimiringkan keluar menuju tajuk (memperbaiki bug `rotateZ` lama yang membuat potongan silinder cabang melayang terputus), serta gugus tajuk berlapis ber-AO warna (`buildOrganicCanopyCluster`).
   - [src/roads/RoadPropPlacer.ts](file:///c:/Projects/Arscity/src/roads/RoadPropPlacer.ts), [src/world/LandscapeManager.ts](file:///c:/Projects/Arscity/src/world/LandscapeManager.ts), [src/world/InstancedWorldBatcher.ts](file:///c:/Projects/Arscity/src/world/InstancedWorldBatcher.ts), [src/roads/RoadGeometryBuilder.ts](file:///c:/Projects/Arscity/src/roads/RoadGeometryBuilder.ts), [src/world/MalioboroPreset.ts](file:///c:/Projects/Arscity/src/world/MalioboroPreset.ts):
     - Pohon jalan raya memakai PBR `bark` (`Bark007`) & `foliage` halus (`Moss002`, `flatShading: false`).
     - Bak pohon diperkecil menjadi bingkai granit rata trotoar (`1.28m`, tinggi `4.2cm`) di zona perabot tepi kerb; ubin kuning pemandu disabilitas digeser ke jalur pejalan kaki dalam agar tidak tertimpa bak pohon.
     - Deduplikasi otomatis radius `7.0m` (`removeInstancesInBucketNear2D`) agar pohon `RoadPropPlacer` tidak bertumpuk dengan pohon kurasi `LandscapeManager` di koridor Malioboro.

4. **Perbaikan Rumput Kota Daratan, Cincin Kursor Pink, & Pilar Batu Ruko**:
   - [src/world/Terrain.ts](file:///c:/Projects/Arscity/src/world/Terrain.ts) & [cpp/core/terrain/TerrainKernel.cpp](file:///c:/Projects/Arscity/cpp/core/terrain/TerrainKernel.cpp): Memperbaiki bug parit bawah jalan (`y = -0.38m`) yang memicu deteksi laut (`y < -0.35m`) dan mewarnai tanah pinggir jalan kota daratan menjadi pasir pantai selebar `28m`, serta memperbaiki normalisasi kroma Linear-sRGB di shader terain agar rumput tropis tampil hijau alami.
   - [src/core/engine/RaycastManager.ts](file:///c:/Projects/Arscity/src/core/engine/RaycastManager.ts) & [src/core/engine/Engine.ts](file:///c:/Projects/Arscity/src/core/engine/Engine.ts): Menyembunyikan cincin kursor pink (`CursorMarker`), `spatialHighlighter`, `GridSystem`, dan overlay zona kavling secara otomatis saat memasuki mode Pejalan Kaki atau Drone.
   - [src/materials/MaterialLibrary.ts](file:///c:/Projects/Arscity/src/materials/MaterialLibrary.ts), [src/buildings/TectonicComponents.ts](file:///c:/Projects/Arscity/src/buildings/TectonicComponents.ts), [src/buildings/PrefabMeshBuilder.ts](file:///c:/Projects/Arscity/src/buildings/PrefabMeshBuilder.ts): Menyesuaikan skala UV relief batu potong (`3.0m -> 1.35m`) serta menurunkan `aoMapIntensity` & `normalScale` pada `stone_plinth` / `stone_candi` / `andesite` agar pilar ruko tampak seperti batu andesit potong rapi tanpa garis cadas vertikal kasar.

5. **Pengujian Regresi Baru**:
   - [tests/photorealistic_pbr_archviz_v6.test.ts](file:///c:/Projects/Arscity/tests/photorealistic_pbr_archviz_v6.test.ts): 8 pengujian komprehensif yang memverifikasi 26 paket tekstur pada disk, WebGL2 PBR wiring, shader splatting terain, *clearcoat* kendaraan, sinkronisasi *envMap*, resolusi papan nama & bebas halangan balkon ruko, integritas batang pohon & deduplikasi trotoar, warna rumput daratan bebas pasir palsu, serta penyembunyian kursor mode Pejalan Kaki.

---

## 4. Ringkasan Verifikasi Kualitas (21 Desember 2026)

| Pemeriksaan | Hasil |
| :--- | :--- |
| `npx tsc --noEmit` | **0 error** |
| `npx vitest run` | **117 / 117 berkas lulus (1.039 / 1.039 tes lulus)** |
| `npm run build` | **Sukses (`12.56s`)**, bundel utama `index` `676.68 kB` |
| Audit Emoji Unicode (`src/`) | **0 kemunculan** (patuh `DESIGN.md`) |
| Uji Anti-Z-Fighting 3D (`ruko_3fl`, residensial, CAD) | **0 tabrakan koplanar (`< 0.018m`)** |
