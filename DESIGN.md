# Sistem Desain & Arsitektur Visual Arscity (v13.0)

Dokumen ini adalah sumber kebenaran tunggal (*Single Source of Truth*) untuk standar antarmuka pengguna (UI), pengalaman pengguna (UX), arsitektur grafis 3D, logika estetika bangunan, dan target performa teknis pada proyek **Arscity**. Seluruh pengembang dan agen AI wajib mematuhi aturan di dalam dokumen ini tanpa pengecualian.

---

## 1. Filosofi Desain Utama: Unified Dark Navy Archviz Glass & Visionary Intelligence Matte Pastel

1. **Kesatuan Permukaan Dark Navy Archviz Glass (Pre-Game & In-Game):** Seluruh layar pra-permainan (*Live 3D Cinematic Title Screen*, *Slide-Over Muat Kota*, *Perpustakaan Kota / WorldHubModal*, *Kustomisasi Peta Baru*, *Minimalist Cinematic Loading Curtain*) serta seluruh panel HUD aktif dalam permainan menggunakan satu bahasa visual terpadu **Dark Navy Archviz Glass** (`.arscity-hud-panel`, `#07162E` / `#0A2E5B`) dengan palet **Visionary Intelligence Matte Pastel** — tipografi **Seal Blue (`#DBF2FC` / `#D3EFFA`)** kontras tinggi dan aksen fokus **Crimson Pink (`#FD6E8E` / `#FC8296`)** bertinta **Navy Blue (`#072D59`)** yang memenuhi WCAG AA `>= 4.5:1`.
2. **Kebijakan Nir-Glow & Nir-Kartun (No Neon Glow / No Comic Offset Policy):** Dilarang menggunakan efek pendaran cahaya neon kabur (`box-shadow` berpendar), kartu folder kertas (`GlassFolder`), kartu landing putih besar, maupun bayangan kotak komik offset keras (`2px 2px 0px` / `3px 4px 0px`) pada layar pra-permainan maupun HUD 3D. Kedalaman elemen diciptakan melalui garis rambut presisi (`1px solid rgba(211, 239, 250, 0.14–0.22)`), transparansi kaca archviz yang tenang, dan bayangan elevasi lembut.
3. **Bebas Garis Pemisah Kasar:** Pengelompokan menu menggunakan ruang kosong (*whitespace*) dan perbedaan rona permukaan kartu (`.arscity-hud-card`), bukan garis `<hr>` kasar atau sekat vertikal yang membelah bilah alat.
4. **Kebijakan Nir-Emoji & Nir-Gimmick:**
   - **0 Emoji Unicode:** Seluruh ikon di dalam kode sumber (`src/` dan `electron/`) dan kanvas 3D wajib menggunakan vektor SVG presisi (`lucide-react` atau `<svg>` kustom).
   - **0 Fitur Gimmick:** Tidak ada slogan pemasaran generik, ilustrasi diorama 2D statis, popup misi penghalang, kuis teks artifisial, atau batasan uang kas yang menghambat kebebasan merancang (`MissionModal.tsx` telah dihapus permanen dari komponen UI aktif). Setiap kontrol wajib memicu perubahan fungsional nyata pada simulasi 3D atau Studio CAD.
5. **Pengalaman Game Studio Asli (Live 3D First):** Layar judul langsung menampilkan mesin 3D Three.js aktif (`100vw × 100vh`) dengan pencahayaan **Senja Golden Hour (`17:15 WIB`)**, lalu lintas & awan hidup, serta kamera *attract-orbit* sinematik sehingga transisi **Lanjutkan** meluncur mulus ke mode permainan tanpa memuat ulang kota.

---

## 2. Sistem Palet Warna Wajib (8-Color Token System)

Seluruh komponen CSS dan React wajib mengacu pada variabel token warna resmi di [`src/app/index.css`](src/app/index.css) (diselaraskan dengan [`src/ui/constants/themeTokens.ts`](src/ui/constants/themeTokens.ts)):

| Token Peran | Nama Warna | Variabel CSS (`src/app/index.css`) | Kode Hex Utama & Alias | Aturan Penggunaan |
| :--- | :--- | :--- | :--- | :--- |
| **1. Seal Blue** | Seal Blue | `--seal-blue`, `--color-seal-blue`, `--surface-solid` | `#D3EFFA` (alias `#DBF2FC`) | Teks/ikon utama (`--label-on-navy`) di atas seluruh permukaan Dark Navy Archviz Glass (Title Screen, Drawer, Modal, & HUD), serta permukaan terang pada Studio CAD (`data-theme="light"`). |
| **2. Navy Blue** | Navy Blue | `--navy-blue`, `--color-navy-blue` | `#0A2E5B` (alias `#072D59`, latar dalam `#07162E`) | Permukaan utama Dark Navy Archviz Glass (`.arscity-hud-panel`), seluruh layar pra-permainan & bilah navigasi HUD, serta tinta teks tebal di atas tombol aksen Crimson Pink (`--on-accent: #072D59`). |
| **3. Crimson Pink** | Crimson Pink | `--crimson-pink`, `--color-crimson-pink`, `--accent` | `#FC8296` (alias `#FD6E8E`) | Aksen tunggal untuk tombol CTA utama, tab/kapsul aktif, saklar aktif, tombol *Urungkan*, titik sambung jalan, serta tombol 3D `.btn-3d-pastel-pink`. |
| **4. Muted Surface** | Muted Surface | `--muted`, `--color-muted` | `#EFF7FF` (`#E6F5FC` / `#EFF8FD`) | Latar kontainer sekunder, rel kontrol tidak aktif, dan area panggung Studio CAD terang (`data-theme="light"`). |
| **5. Destructive / Deep** | Deep Navy | `--destructive`, `--color-destructive` | `#133F6E` (`#0B3B73` di hover Navy) | Warna penekanan tekan/sekunder pada panel Navy dan variasi tombol destruktif (serta `--bad` / `#FCA5A5` pada konteks gelap). |
| **6. Structural Border** | Structural Border | `--border-color`, `--theme-border`, `--border` | `#071A38` (`rgba(7, 26, 56, 0.22)` / `rgba(7, 45, 89, 0.16)`) | Garis tepi presisi untuk kartu, folder matte pastel (`1.5px solid rgba(7, 45, 89, 0.18)`), input teks, dan pemisah struktur studio. |
| **7. Card Surface** | Card Surface | `--card-bg`, `--theme-card`, `--card` | `#EFF8FD` (`#FFFFFF` / `.inset-group`) | Latar kartu pengaturan, lembar kertas dalam folder matte (`#FFFFFF`), dan bagian dalam panel di atas latar Seal Blue. |
| **8. Background Base** | Background Base | `--background-bg`, `--theme-background`, `--background` | `#FEFEFE` (`--app-bg: #DBF2FC`) | Latar dasar aplikasi (`background-color`) dan gradasi bersih halaman peluncuran (*Launchpad*). |

### Aturan Kontras Keterbacaan Mutlak
- Di atas permukaan **Seal Blue (`#DBF2FC` / `#D3EFFA`)**, **Muted (`#EFF7FF`)**, atau **Card (`#EFF8FD` / `#FFFFFF`)**, seluruh teks judul dan label wajib berwarna **Navy Blue (`#072D59` / `#0A2E5B`)** tebal dengan subteks kontras tinggi (`rgba(7, 45, 89, 0.72)` atau `#0F3D75`). Dilarang menggunakan teks putih samar di atas latar terang.
- Di atas permukaan **Navy Blue (`#072D59`)**, seluruh teks dan ikon wajib berwarna **Seal Blue (`#DBF2FC`)**, dan tombol 3D di atas latar Navy wajib memakai bayangan padat **Seal Blue (`#8CD3F5`)** melalui `--btn-3d-shadow-color: #8CD3F5`.
- Di atas kapsul **Crimson Pink (`#FD6E8E`)**, teks dan ikon wajib berwarna **Navy Blue tebal (`#072D59`)** (`--on-accent: #072D59`) dengan rasio kontras WCAG AA >= 4.5:1.

---

## 3. Sistem Tipografi (Aturan Ketat Maksimal 2 Font)

Arscity mengunci penggunaan font maksimal pada **2 keluarga font** yang dimuat di `index.html` dan `src/app/index.css`:

1. **Font Antarmuka & Judul (`--font-sans`):** `'Plus Jakarta Sans', sans-serif`
   - Bobot: `500` (Medium), `600` (SemiBold), `700` (Bold), `800` (ExtraBold).
   - Digunakan untuk seluruh judul halaman, tombol, menu navigasi, label pengaturan, dan penjelasan edukasi estetika.
   - *Letter-spacing*: `-0.015em` hingga `-0.03em` untuk judul; `0.04em` untuk label kategori huruf besar.
2. **Font Metrik & Teknis (`--font-mono`):** `'JetBrains Mono', monospace`
   - Bobot: `500` (Medium), `600` (SemiBold) dengan `font-variant-numeric: tabular-nums`.
   - Digunakan khusus untuk jam simulasi (`WIB`), indikator `FPS`, dimensi tapak bangunan (`9x13m`), elevasi tanah (`m`), skor estetika (`0-100`), suhu (`°C`), serta label dimensi di Studio CAD.

---

## 4. Anatomi Komponen UI & Tata Letak Spasial Bebas Tabrakan

### 4.1. Logo Resmi (`src/ui/components/ArscityLogo.tsx`)
- Menggunakan vektor **Monogram Kubus Isometrik 30°** (`viewBox="0 0 40 40"`) yang membentuk siluet menara arsitektur sekaligus huruf **A** dengan aksen kantilever Crimson Pink (`#FD6E8E`).
- Pada `SideUtilityDock`, logo dipasang langsung di puncak bilah menggunakan tombol transparan **tanpa lingkaran pembungkus** di sekelilingnya.

### 4.2. Live 3D Cinematic Title Screen (`src/ui/components/LoginPage.tsx`)
- **Latar Kota 3D Hidup Penuh Layar (`100vw × 100vh`):** Pada saat aplikasi dibuka, mesin Three.js langsung memuat **kota tersimpan terakhir** (atau otomatis **Koridor Simpang Layang Nusantara** bila belum ada simpanan) pada pencahayaan baku **Senja Golden Hour (`17:15 WIB`)** lengkap dengan bayangan arsitektur panjang, lampu jalan/jendela/flyover 2700K yang menyala hangat, lalu lintas & awan aktif, serta kamera *attract-orbit* sinematik (menghormati `prefers-reduced-motion`).
- **Menu Vertikal Minimalis Sisi Kiri (Dark Navy Archviz Glass):** Gradasi vinyet arsitektur lembut di sisi kiri tanpa kotak kartu pembungkus sehingga viewport 3D tetap terbuka luas. Memuat:
  - Identitas merek tenang (`ArscityLogo` + wordmark `ARSCITY` + tag versi/edisi).
  - **4 Menu Utama Vertikal:**
    1. **Lanjutkan** — transisi meluncur instan (*zero reload*) dari kamera *attract-orbit* ke permainan aktif, dilengkapi sub-baris telemetri `JetBrains Mono` (`tabular-nums`: nama kota, jumlah gedung, panjang jalan `km`).
    2. **Kota Baru** — membuka `NewMapCustomizerModal` bertema Dark Navy Archviz Glass tanpa meninggalkan layar judul bila dibatalkan.
    3. **Muat Kota** — membuka laci geser kanan (*slide-over drawer*) Dark Navy Archviz Glass tanpa *modal-hopping*.
    4. **Pengaturan** — membuka `SettingsModal` langsung dari layar judul untuk mengatur grafis/FPS/audio sebelum bermain.
  - **1 Menu Footer Desktop Tenang (Kiri Bawah):** **Keluar** (khusus `Arscity.exe` Desktop, terhubung ke IPC `desktop:quit-app` -> `app.quit()`).
- **Kontrol Latar Kanan Bawah:** Bilah kapsul `.arscity-hud-panel` ringkas berisi 3 saklar waktu pencahayaan langsung (**Pagi `08:30`** / **Senja `17:15`** / **Malam `20:00`**) dan tombol senyap audio minimalis.

### 4.3. Bilah Navigasi, HUD, & Notifikasi Bebas Tabrakan (`HudLayout.tsx`)
1. **TopHeader (`src/ui/components/TopHeader.tsx`):**
   - Terkunci di tengah atas layar (`position: fixed; top: 16px; left: 50%; transform: translateX(-50%); z-index: 50`).
   - Pembungkus luar (`<header className="top-header">`) transparan 100% tanpa border/blur; kapsul tunggal `.top-header-capsule` menggunakan `border-radius: 9999px; overflow: hidden` dan panel Navy Blue dengan kapsul aktif Crimson Pink + bayangan Seal Blue `#8CD3F5`.
2. **SideUtilityDock / Menu Kota (`src/ui/components/SideUtilityDock.tsx`):**
   - Terkunci di **tengah vertikal sisi kiri layar** (`position: fixed; left: 16px; top: 50%; transform: translateY(-50%); z-index: 950`) baik saat ciut (`56px`) maupun diperluas (`248px`, pintasan `[`), sehingga posisinya stabil tanpa melompat saat diklik.
3. **BottomToolbar (`src/ui/components/BottomToolbar.tsx`):**
   - Kapsul Navy Blue di tengah bawah (`bottom: 20px; left: 50%; transform: translateX(-50%)`) dengan active pill Crimson Pink `#FD6E8E` dan bayangan Seal Blue `2px 3px 0px #8CD3F5`.
   - Bilah petunjuk melayang (`ContextualHintBar`) di atas navbar bawah dilepas agar kanvas bawah bersih, sementara panduan awal kota kosong ditangani secara opsional di zona atas (`EmptyStateGuide.tsx`).
4. **Snackbar (`src/ui/components/SnackbarHost.tsx`, `Snackbar.tsx`, `useSnackbarStore.ts`):**
   - Diposisikan di **tengah atas tepat di bawah TopHeader** (`position: fixed; top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100`).
   - Menggunakan latar Navy Blue solid (`#072D59`), bingkai Seal Blue (`1.5px solid #DBF2FC`), dan tombol **Urungkan** berwarna Crimson Pink (`#FD6E8E`) bertinta Navy (`#072D59`) tanpa glow.
   - `MAX_VISIBLE_SNACKBARS = 1` (pesan baru menimpa pesan sebelumnya) agar **100% bebas tabrakan** dengan **Minimap** (`#hud-zone-bottom-right` di kanan bawah) maupun sub-toolbar `BottomToolbar`.

### 4.4. Perpustakaan Kota & Slide-Over Drawer Dark Navy Archviz Glass (`src/ui/components/WorldHubModal.tsx`)
- Kartu folder kertas (`GlassFolder`) dan gaya pastel terang telah diganti sepenuhnya oleh satu galeri arsitektur **Dark Navy Archviz Glass** (`.arscity-hud-panel`) yang konsisten di dua mode:
  - **Mode Drawer (`mode="drawer"`):** Laci geser kanan yang dibuka dari tombol *Muat Kota* pada layar judul 3D tanpa menutup pemandangan kota di belakangnya.
  - **Mode Modal (`mode="modal"`):** Galeri kota terpusat ketika dibuka dari dalam permainan melalui `SideUtilityDock`.
- Memuat 3 **Preset Nusantara Unggulan** (*Koridor Simpang Layang Nusantara*, *Koridor Malioboro Yogyakarta*, *Lahan Kosong Standar*), daftar kota tersimpan `.arscity` dengan menu 3-titik (*auto-flip* 160px: *Ganti Nama*, *Duplikat*, *Ekspor `.arscity`*, *Hapus*), impor berkas `.arscity`/`.geojson`, tombol Desktop **Buka Folder Save**, serta tombol **Layar Judul** (pada mode modal).
- Seluruh kartu kota menggunakan `boxShadow: 'none'`, permukaan kaca navy transparan (`rgba(10, 46, 91, 0.44)`), garis rambut Seal Blue (`rgba(211, 239, 250, 0.15)`), dan tipografi `#DBF2FC` tebal tanpa bayangan komik.

### 4.5. Modal Kustomisasi Peta Baru Dark Navy Archviz Glass (`src/ui/components/NewMapCustomizerModal.tsx`)
- Menggunakan permukaan penuh **Dark Navy Archviz Glass** (`rgba(7, 22, 46, 0.94)` + kartu parameter `.arscity-hud-card` + pil aktif Crimson Pink `#FD6E8E` bertinta Navy `#072D59` kontras WCAG AA `>= 4.5:1`, 0 bayangan offset komik).
- Menyediakan tata letak **2 kolom** untuk konfigurasi ukuran peta `400m–2.000m`, 6 bentuk geografi awal, mode permainan (*Sandbox Bebas* / *Simulasi Tata Ruang*), pola jalan, sungai, kontur, pohon, dan **Live Map Preview Canvas** (proyeksi **Isometrik** & **Denah 2D**) berlatar gelap archviz `#061327`.

### 4.6. Dark Navy Archviz Glass HUD & Minimalist Cinematic Loading Curtain (Standar v13.0)
- **Minimalist Cinematic Loading Curtain (`src/ui/components/WorldPreloadOverlay.tsx`):** Menggantikan daftar periksa teknis 5-tahap dengan tirai Dark Navy tenang yang hanya menampilkan `ArscityLogo`, nama kota yang sedang dimuat, **1 baris status singkat**, **1 garis progres rambut `2px`** (`#FD6E8E` tanpa glow), dan persentase `JetBrains Mono` (`tabular-nums`).
- Seluruh panel HUD aktif di atas kanvas 3D (`TopHeader`, `SideUtilityDock`, `BottomToolbar`, `InspectorPanel`, `AnalysisOverlay`, `Minimap`, `TerraformSubToolbar`, `LandscapeSubToolbar`, `RoadSubToolbar`, `ZoneSubToolbar`, `SpatialCursorTooltip`, `SnackbarHost`, `CommandPaletteModal`, dan `ActiveToolHintStrip`) menggunakan satu sistem permukaan terpadu:
  - **Kelas Utilitas**: `.arscity-hud-panel` (`rgba(7, 22, 46, 0.84)`, `backdrop-filter: blur(18px) saturate(165%)`, garis rambut `1px solid rgba(211, 239, 250, 0.15)`, bayangan lembut `0 12px 32px rgba(3, 10, 24, 0.42)`), `.arscity-hud-card`, dan `.arscity-hud-kbd`.
  - **Kontras Palet Resmi**: Tetap mengunci trio **Seal Blue (`#D3EFFA`/`#DBF2FC`)**, **Navy Blue (`#0A2E5B`/`#072D59`)**, dan **Crimson Pink (`#FC8296`/`#FD6E8E`)** bertinta Navy (`#072D59` / WCAG AA `>= 4.5:1`), 0 neon glow, 0 emoji Unicode, dan maksimal 2 font (`Plus Jakarta Sans` & `JetBrains Mono`).
  - **Bebas Bayangan Kotak Kartun di HUD**: Bayangan offset keras (`2px 3px 0px` / `3px 4px 0px`) tidak dipakai pada HUD dalam game agar viewport 3D terasa bersih, tenang, dan profesional.
  - **Navigasi & Pencarian Cepat**: `Ctrl+K` / `/` membuka `CommandPaletteModal` lintas 101 gedung, flora, jalan, bioma, suasana, dan aksi cepat; `Minimap` mendukung radar kartografi gelap `#061428` dengan *click/drag-to-pan*; `ActiveToolHintStrip` menampilkan pintasan tombol kontekstual hanya saat alat aktif.

---

## 5. Arsitektur Visual 3D, Terain Perbukitan, & Mode Kamera

### 5.1. Keseimbangan Mode 3D Orbit, 2D Denah, & First-Person
1. **Mode 3D Orbit:** Eksterior bangunan dan vegetasi kota ditampilkan utuh tanpa pemangkasan jarak agresif yang membuat bangunan menghilang saat kamera digeser.
2. **Mode 2D Denah (`Engine.ts`):** Kamera ortografis tegak lurus dengan **1 bidang potong horizontal global (`THREE.Plane`)** yang aman saat berpindah lantai (`Lt. 1` s/d `Lt. 4`) tanpa memotong mesh terain perbukitan sehingga bukit tetap utuh pada tampak denah.
3. **Mode First-Person (`FirstPersonController.ts`, ketinggian mata `1.65m`):**
   - Menjaga rendering penuh furnitur interior (`DynamicFurnitureGroup`) hingga radius **110 meter** (`BuildingManager.ts`) di atas selasar plinth bangunan (standar `0.35m`).
   - Bangunan terbuka tanpa dinding penuh seperti Pendopo Joglo, gazebo, atau selasar terbuka dapat dilalui pejalan kaki tanpa terhalang *bounding box* tembok tertutup.

### 5.2. Logika Elevasi Perbukitan & Sungai Anti-Tenggelam
- **Daratan Selalu Di Atas Air (`Terrain.ts`):** Saat membentuk kontur *Perbukitan* (`generateHillsWithHeight`) maupun *Lembah Sungai* (`generateRiverValleySlope`), elevasi dasar daratan utama dikunci minimal pada **`Y >= 0.30m`** (default `baseElevation = 0.30`), sedangkan bidang air `waterMesh` berada pada **`Y = -0.45m`**. Hanya alur palung sungai yang turun ke elevasi negatif sehingga daratan tidak pernah tenggelam di bawah air.
- **Auto-Terracing & Pondasi Gedung (`BuildingManager.ts`, `BuildingTool.ts`):** Baik saat menempatkan bangunan maupun menampilkan *Ghost Preview*, sistem mengambil ketinggian permukaan tanah di **5 titik tapak** (ke-4 sudut + titik pusat) lewat `terrain.getHeightAt(x, z)`, menempatkan lantai dasar pada `maxCornerY` (atau meratakan tapak secara halus), dan membentuk **pondasi beton bawah (*foundation plinth skirt*)** yang memanjang ke bawah hingga `minCornerY - 0.50m` agar tidak ada gedung yang mengambang atau amblas setengah badan di lereng bukit.
- **Penyelarasan Jalan, Kavling, & Jembatan (`RoadGeometryBuilder.ts`, `LotManager.ts`):** Setiap segmen jalan, trotoar, marka penyeberangan, dan kavling zona mengikuti ketinggian tanah (`terrain.getHeightAt(x, z) + 0.06m`) dan otomatis membangun dek jembatan beserta pilar ketika melintasi alur sungai.

---

## 6. Mekanika Kustomisasi & Aesthetic Logic Engine (A1–A10)

### 6.1. Interaksi Pembangunan Kontekstual
- **Gizmo Dimensi & Stretch Proporsional (`BuildingGizmoManager.ts`, Studio CAD):** Menarik lebar/panjang bangunan menambah modul kolom dan jendela setiap kelipatan **modul `3,0m`** secara proporsional.
- **Kustomisasi Sub-Bagian Bangunan (`BuildingManager.ts`):** Mendukung pemilihan bagian bangunan (`main_tower`, `side_wing`, `podium_base`, `roof_crown`) beserta umpan balik audio pentatonik (`ProceduralAudio.ts`).
- **Jaringan Jalan & Pemetaan Kavling:** Simpul sambung di ujung segmen jalan memudahkan penyambungan jalan baru tanpa menebak koordinat presisi.

### 6.2. Evaluasi Logika Estetika Bangunan (`src/aesthetics/`)
Modul `AestheticRules.ts`, `FacadeFeatures.ts`, `AestheticScorer.ts`, `StreetAnalyzer.ts`, `StylePacks.ts`, dan `AestheticAdvisor.ts` mengevaluasi desain secara *event-driven* (dengan *memoization*, anggaran target **<= 5 ms per bangunan**, **tanpa rasio emas 1,618**) dengan **Mode Bebas** yang tetap memberi kebebasan penuh bagi pemain dan disertai disclaimer resmi **`"Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris."`** (tercatat lengkap rujukan akademiknya di [`VALIDASI.md`](VALIDASI.md)):

| Kode | Aspek Estetika | Bobot | Parameter & Rentang Terukur (`AestheticRules.ts`) |
| :--- | :--- | :---: | :--- |
| **A1** | Keseimbangan Visual | **8** | Deviasi pusat massa visual terhadap sumbu fasad: `d <= 0.05` (optimal 100), `d >= 0.25` (0). |
| **A2** | Ritme & Pengelompokan | **10** | Bay modular `3.0m` (`CV <= 0.10` atau pola A-B-A), maksimal 3 kelas ukuran jendela, jarak kelompok Gestalt proporsional. |
| **A3** | Hierarki & Titik Fokus | **10** | Tepat 1 elemen dominan (`>= 1.5x` sekunder), maksimal 2 elemen sekunder, artikulasi pintu masuk utama jelas. |
| **A4** | Proporsi & Skala Manusia | **12** | Rasio rasional (`3:2`, `4:3`, `5:8` tanpa 1,618); tinggi lantai `2.8 - 4.2m`, plinth `0.3 - 0.6m`, rasio bukaan `1.0 - 2.0`. |
| **A5** | Palet Warna & Material | **12** | Aturan proporsi warna `60-30-10` (aksen <= 12%), maksimal 3 material utama dari 12 palet netral tropis. |
| **A6** | Kompleksitas Terkendali | **8** | Rentang ideal `4 - 7` jenis elemen fasad (batas maksimum 9); menghindari sebaran bukaan acak tanpa pola. |
| **A7** | Adaptasi Iklim Tropis | **22** | Bobot tertinggi: `>= 70%` kaca terlindung pukul 10:00–15:00 WIB; WWR utara/selatan `<= 30%`, timur/barat `<= 20%` (atau sirip vertikal); ventilasi silang; teritisan `>= 0.8m`; sudut atap Pelana/Limasan `30°–35°` / Brunjung Joglo `45°–50°`. |
| **A8** | Detail Skala Manusia Lantai Dasar | **8** | Minimal `3` elemen setinggi mata (`0 - 2.5m`) di lantai dasar; tanpa dinding polos menerus `> 8.0m`. |
| **A9** | Konteks Koridor Jalan | **5** | Rasio `H/W` hunian `0.33 - 0.67` & komersial `0.50 - 1.00`, kontinuitas fasad komersial `>= 75%`, variasi lantai bertahap `<= 1` lantai, sempadan seragam. |
| **A10** | Integrasi Lansekap & Lingkungan | **5** | Peneduh di sisi timur/barat, kanopi pohon menutupi jendela `<= 50%`, bebas pelanggaran badan/sempadan air. |

- **Integrasi Studio CAD (`CustomBuildingCreatorModal.tsx` & `AestheticPanel.tsx`):** Menampilkan pil skor `0-100`, akordeon A1–A10, 3 saran perbaikan 1-klik (*Terapkan* + dukungan Undo), saklar **Mode Bebas**, 4 overlay bantu 3D (*Sumbu Simetri A1*, *Grid Modul 3m A4*, *Diagram 60-30-10 A5*, *Titik Fokus A3*), generator **Acak Desain**, serta modal glosarium **"Kenapa?"** (*Dasar Ilmiah & Glosarium Estetika Arscity*).
- **Integrasi Kota (`InspectorPanel.tsx` & `AnalysisOverlay.tsx`):** Kartu **ESTETIKA KORIDOR JALAN** menampilkan metrik *Rasio H/W & Enclosure*, *Kontinuitas Fasad*, *Variasi Siluet Tinggi*, *Konsistensi Sempadan*, dan *Skor Estetika Koridor*, dilengkapi lensa visualisasi `'street_aesthetic'` (**Estetika**).

---

## 7. Standar Performa Tinggi (60–144 FPS) & Autosave Berbasis `activeCityId`

1. **Pencegahan Flickering & Z-Fighting:**
   - Mengaktifkan `logarithmicDepthBuffer: true` pada `WebGLRenderer` dengan `camera.near = 0.35`.
   - Komponen fasad (sabuk lantai, kaca jendela, kisi ventilasi) diberi offset menonjol minimal `>= 0.06m - 0.14m` serta `polygonOffset: true` (`polygonOffsetFactor: -1, polygonOffsetUnits: -1`).
2. **Efisiensi CPU & GPU (`MatrixOptimizer.ts`, `MaterialLibrary.ts`, `AestheticLandscapeBuilder.ts`, `LightingSystem.ts`):**
   - Objek bangunan statis membekukan transformasinya (`matrixAutoUpdate = false`).
   - Material dan tekstur PBR dikelola secara terpusat di `MaterialLibrary.ts` (*material & texture pooling*).
   - Geometri internal tiap jenis pohon digabungkan menggunakan `mergeGeometries` per kelompok material (1 mesh batang + 1 mesh kanopi).
   - Jangkauan bayangan directional matahari (`shadow.camera`) mengikuti titik fokus kamera dalam radius terkurung (`+-90m` standar hingga `+-150m` pada preset tinggi) untuk menjaga ketajaman shadow map dan kinerja frame rate.
3. **Autosave Tanpa Duplikat Berbasis `activeCityId` (`Engine.ts`, `useUIStore.ts`, `IndexedDBStorage.ts`):**
   - Sesi kota aktif menyimpan identitas tetap **`activeCityId`** dan penanda perubahan **`hasUnsavedChanges`**.
   - Penyimpanan otomatis dan konfirmasi keluar di `SideUtilityDock` memperbarui slot kota melalui `IndexedDBStorage.saveMapById(cityId, cityName, data)` sehingga menimpa berkas kota yang sama ketika terdapat perubahan nyata, mencegah duplikasi berkas kota kembar di penyimpanan lokal browser.
