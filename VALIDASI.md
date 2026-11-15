# Matriks Validasi Aturan, Standar Teknis, dan Koefisien (VALIDASI.md)

> PEMBERITAHUAN INTEGRITAS AKADEMIK:  
> Seluruh rujukan peraturan perundang-undangan, koefisien hidrologi, standar dimensi ruang, dan rumus fisika di bawah ini disarikan dari literatur teknis untuk tujuan simulasi edukasi.  
> Status saat ini dinyatakan BELUM DIVERIFIKASI MANUSIA sampai dilakukan peninjauan langsung oleh dosen pembimbing, ahli arsitektur, teknik sipil, atau dinas tata kota terkait.

---

## 1. Aturan Zonasi Perkotaan dan Intensitas Lahan (Building Code)

| Parameter / Aturan | Nilai Default | Rentang Dapat Diedit | Berkas Sumber Kode | Rujukan Regulasi Terkait | Status Validasi | Verifikator | Tanggal | Catatan dan Asumsi Penyederhanaan |
|---|---|---|---|---|---|---|---|---|
| KDB Zona Hunian (R) | 60% | 10% – 90% | src/zones/ZoneTypes.ts | Permen PUPR No. 29/PRT/M/2006 | Belum diverifikasi manusia | - | - | Luas dihitung dari tapak lantai dasar (Shoelace formula) |
| KLB Zona Hunian (R) | 1.5 | 0.5 – 5.0 | src/zones/ZoneTypes.ts | Pedoman Teknis Tata Ruang | Belum diverifikasi manusia | - | - | Rasio luas seluruh lantai terhadap luas kavling |
| KDH Zona Hunian (R) | 25% | 10% – 60% | src/zones/ZoneTypes.ts | Permen ATR/BPN No. 14/2021 | Belum diverifikasi manusia | - | - | Dihitung dari area hijau nyata taman dan pohon |
| GSB Depan Hunian | 3.0 m | 1.0 m – 10.0 m | src/zones/ZoneTypes.ts | Rumus Sempadan Jalan PUPR | Belum diverifikasi manusia | - | - | Jarak dinding terdepan ke tepi jalan |
| GSB Samping Hunian | 1.5 m | 0.0 m – 5.0 m | src/zones/ZoneTypes.ts | Standar Jarak Bebas Api SNI | Belum diverifikasi manusia | - | - | Syarat keselamatan kebakaran dan sirkulasi udara |
| GSB Belakang Hunian | 2.0 m | 0.0 m – 6.0 m | src/zones/ZoneTypes.ts | Syarat Ruang Terbuka Belakang | Belum diverifikasi manusia | - | - | Ruang ventilasi silang dapur dan servis |
| KDB Zona Komersial (K) | 75% | 20% – 95% | src/zones/ZoneTypes.ts | RDTR Kawasan Usaha Perdagangan | Belum diverifikasi manusia | - | - | Kepadatan tapak lebih tinggi untuk lantai dasar |
| KLB Zona Komersial (K) | 3.0 | 1.0 – 8.0 | src/zones/ZoneTypes.ts | Standar Kawasan Usaha Perkotaan | Belum diverifikasi manusia | - | - | Mengakomodasi gedung bertingkat komersial |
| KDB Ruang Terbuka Hijau | 10% | 0% – 20% | src/zones/ZoneTypes.ts | Permen PU No. 05/PRT/M/2008 | Belum diverifikasi manusia | - | - | Khusus fasilitas penunjang taman seperti pos jaga |
| KDH Ruang Terbuka Hijau | 85% | 70% – 100% | src/zones/ZoneTypes.ts | UU No. 26/2007 Penataan Ruang | Belum diverifikasi manusia | - | - | Dominan area resapan air dan tutupan vegetasi |

---

## 2. Standar Dimensi Ruang Dalam (Interior Room Standards)

| Elemen Ruang | Luas / Dimensi Default | Ambang Minimum | Berkas Sumber Kode | Rujukan Standar Terkait | Status Validasi | Verifikator | Tanggal | Catatan dan Asumsi |
|---|---|---|---|---|---|---|---|---|
| Ketebalan Dinding Partisi | 0.15 m | 0.10 m – 0.25 m | src/buildings/InteriorMeshBuilder.ts | Standar Pasangan Bata Merah | Belum diverifikasi manusia | - | - | Ditampilkan dengan ketebalan 3D pada potongan denah |
| Tinggi Plafon Bersih | 3.2 m | Min. 2.7 m | src/buildings/RoomStandards.ts | Standar Permen PUPR 29/2006 | Belum diverifikasi manusia | - | - | Standar ruang tropis untuk ventilasi silang |
| Kamar Tidur Utama | 12.0 m² | Min. 9.0 m² | src/buildings/RoomStandards.ts | Kepmenkes 829/1999 dan SNI 03-1733 | Belum diverifikasi manusia | - | - | Kebutuhan sirkulasi udara sehat 2 orang dewasa |
| Kamar Tidur Anak | 9.0 m² | Min. 7.5 m² | src/buildings/RoomStandards.ts | SNI 03-1733-2004 Perumahan | Belum diverifikasi manusia | - | - | Dimensi sisi terpendek minimal 2.0 meter |
| Kamar Mandi / WC | 3.0 m² | Min. 1.8 m² | src/buildings/RoomStandards.ts | Standar Sanitasi PUPR | Belum diverifikasi manusia | - | - | Memuat kloset, shower, dan bukaan pintu |
| Dapur | 6.0 m² | Min. 4.0 m² | src/buildings/RoomStandards.ts | SNI 03-1733-2004 | Belum diverifikasi manusia | - | - | Ruang cuci, kompor, dan ventilasi pembuangan |
| Ruang Tamu / Keluarga | 16.0 m² | Min. 9.0 m² | src/buildings/RoomStandards.ts | Pedoman Rumah Sehat Sederhana | Belum diverifikasi manusia | - | - | Ruang interaksi penghuni keluarga inti |

---

## 3. Hidrologi, Limpasan Air Hujan, dan Pengendalian Banjir

| Parameter / Koefisien | Nilai Default | Rentang Dapat Diedit | Berkas Sumber Kode | Rujukan Teori Terkait | Status Validasi | Verifikator | Tanggal | Catatan Ilmiah |
|---|---|---|---|---|---|---|---|---|
| Rumus Debit Limpasan | Q = 0.278 x C x I x A | - | src/simulation/RunoffSimulator.ts | Metode Rasional (Chow, 1988) | Belum diverifikasi manusia | - | - | Standar hidrologi drainase kawasan perkotaan |
| Intensitas Hujan Rencana | 60 mm/jam | 20 – 120 mm/jam | src/simulation/RunoffSimulator.ts | Analisis Hujan Ekstrem Wilayah | Belum diverifikasi manusia | - | - | Asumsi hujan lebat durasi 1 jam wilayah tropis |
| Koefisien Limpasan Atap | 0.90 | 0.70 – 0.95 | src/simulation/RunoffSimulator.ts | SNI 03-2453-2002 Sumur Resapan | Belum diverifikasi manusia | - | - | Permukaan genteng kedap air |
| Koefisien Limpasan Aspal | 0.85 | 0.70 – 0.95 | src/simulation/RunoffSimulator.ts | Petunjuk Desain Drainase Bina Marga | Belum diverifikasi manusia | - | - | Perkerasan kedap air jalan raya |
| Koefisien Limpasan Paving | 0.60 | 0.40 – 0.80 | src/simulation/RunoffSimulator.ts | Permen PUPR No. 12/PRT/M/2014 | Belum diverifikasi manusia | - | - | Blok beton dengan celah pasir peresap |
| Koefisien Taman Rumput | 0.20 | 0.10 – 0.40 | src/simulation/RunoffSimulator.ts | Pedoman Konservasi Air Kehutanan | Belum diverifikasi manusia | - | - | Permukaan porus dengan tutupan tanaman |
| Koefisien Tanah Terbuka | 0.15 | 0.05 – 0.35 | src/simulation/RunoffSimulator.ts | Teori Infiltrasi Permukaan | Belum diverifikasi manusia | - | - | Tanah porus alami tanpa perkerasan |
| Kapasitas Sumur Resapan | 2.5 m³/jam | 1.0 – 5.0 m³/jam | src/simulation/RunoffSimulator.ts | SNI 03-2453-2002 Sumur Resapan | Belum diverifikasi manusia | - | - | Bergantung pada jenis tanah lempung atau berpasir |
| Kapasitas Lubang Biopori | 0.20 m³/jam | 0.05 – 0.50 m³/jam | src/simulation/RunoffSimulator.ts | Literatur Lubang Resapan Biopori | Belum diverifikasi manusia | - | - | Diameter 10 cm dengan kedalaman 100 cm |

---

## 4. Struktur Bangunan dan Ketahanan Gempa

| Parameter / Heuristik | Nilai Default | Rentang Dapat Diedit | Berkas Sumber Kode | Rujukan Standar Terkait | Status Validasi | Verifikator | Tanggal | Catatan Ketahanan |
|---|---|---|---|---|---|---|---|---|
| Bentang Maksimum Bebas Kolom | 6.0 m | 4.0 – 10.0 m | src/simulation/StructuralChecker.ts | SNI 2847:2019 Beton Struktural | Belum diverifikasi manusia | - | - | Bentang lebih dari 6m butuh balok girder khusus |
| Rasio Aspek Denah Bangunan | 3.0 : 1 | 1.5 – 5.0 | src/simulation/StructuralChecker.ts | SNI 1726:2019 Ketahanan Gempa | Belum diverifikasi manusia | - | - | Mencegah torsi puntir horizontal seismik |
| Deteksi Tingkat Lunak | Aktif jika Lt 1 terbuka | - | src/simulation/StructuralChecker.ts | SNI 1726:2019 Pasal 7.3 | Belum diverifikasi manusia | - | - | Mencegah keruntuhan lantai dasar lemah |
| Rasio Kelangsingan (H/W) | 4.0 | 2.0 – 6.0 | src/simulation/StructuralChecker.ts | Teori Stabilitas Bangunan | Belum diverifikasi manusia | - | - | Mencegah momen guling akibat gempa |
| Batas Panjang Kantilever | 1.5 m | 0.8 – 2.5 m | src/simulation/StructuralChecker.ts | Standar Konstruksi Bangunan | Belum diverifikasi manusia | - | - | Kantilever panjang wajib kolom penopang |

---

## 5. Astronomi Surya dan Iklim Tropis

| Parameter | Nilai Tetap / Rumus | Berkas Sumber Kode | Rujukan Terkait | Status Validasi | Verifikator | Tanggal | Catatan |
|---|---|---|---|---|---|---|---|
| Lintang Yogyakarta | -7.80° LS | src/core/math/SolarPosition.ts | Koordinat Geografis DIY WGS84 | Belum diverifikasi manusia | - | - | Posisi lintang pusat kota |
| Bujur Yogyakarta | 110.37° BT | src/core/math/SolarPosition.ts | Koordinat Geografis DIY WGS84 | Belum diverifikasi manusia | - | - | Posisi bujur timur |
| Koreksi Bujur ke Surya | +21.48 menit | src/core/math/SolarPosition.ts | Rumus Astronomi Bola | Belum diverifikasi manusia | - | - | Tengah hari surya tiba sekitar 11:38 WIB |
| Persamaan Waktu (EoT) | Rumus Spencer (1971) | src/core/math/SolarPosition.ts | Literatur Astronomi NOAA | Belum diverifikasi manusia | - | - | Menghitung eksentrisitas orbit bumi |

---

## 6. Perencanaan Kota dan Skala Lingkungan

| Parameter | Nilai Default | Rentang Dapat Diedit | Berkas Sumber Kode | Rujukan Regulasi | Status Validasi | Verifikator | Tanggal | Catatan |
|---|---|---|---|---|---|---|---|
| Radius Akses Pejalan Kaki | 400 m | 200 m – 1000 m | src/analysis/CityScoreAnalyzer.ts | Permen PU No. 03/PRT/M/2014 | Belum diverifikasi manusia | - | - | Jarak tempuh 5 menit pejalan kaki |
| Target Rasio RTH Kota | 30% | 10% – 50% | src/analysis/CityScoreAnalyzer.ts | UU No. 26/2007 Penataan Ruang | Belum diverifikasi manusia | - | - | 20% RTH publik dan 10% RTH privat |
| Batas Tinggi terhadap Jalan | H maks <= 1.5 x Lebar Jalan | Rasio 1.0 – 3.0 | src/zones/AdvancedBuildingCode.ts | Permen PUPR No. 29/PRT/M/2006 | Belum diverifikasi manusia | - | - | Mencegah efek lorong perkotaan |
| Tangga Darurat Kebakaran | Gedung >= 4 Lantai | 3 – 8 Lantai | src/zones/AdvancedBuildingCode.ts | Permen PU No. 26/PRT/M/2008 | Belum diverifikasi manusia | - | - | Syarat proteksi kebakaran gedung bertingkat |
| Kemiringan Ramp Difabel | 8.0% (1 : 12) | 5.0% – 15.0% | src/zones/AdvancedBuildingCode.ts | Permen PUPR No. 14/PRT/M/2017 | Belum diverifikasi manusia | - | - | Kemiringan aman mandiri kursi roda |

---

## 7. Ekologi Mikroklimat dan Termal Kota Tropis (T5.5)

| Parameter / Konstanta | Nilai Default | Rentang Dapat Diedit | Berkas Sumber Kode | Rujukan Teori / Asumsi | Status Validasi | Verifikator | Tanggal | Catatan Ilmiah dan Penyederhanaan |
|---|---|---|---|---|---|---|---|---|
| Suhu Dasar Khatulistiwa | 28.0 °C | 24.0 – 34.0 °C | src/world/ThermalComfortEngine.ts | Rata-rata Suhu Udara Tropis BMKG | Belum diverifikasi manusia | - | - | Model sederhana untuk belajar (Aturan G8) |
| Kenaikan Suhu per Lantai Gedung | +0.35 °C / lantai | 0.10 – 1.00 °C | src/world/ThermalComfortEngine.ts | Fenomena Urban Heat Island (UHI) | Belum diverifikasi manusia | - | - | Model sederhana untuk belajar (Aturan G8), radius pengaruh 25 m |
| Penurunan Suhu per Pohon Peneduh | -1.50 °C | 0.50 – 3.00 °C | src/world/ThermalComfortEngine.ts | Efek Evapotranspirasi & Naungan Tajuk | Belum diverifikasi manusia | - | - | Model sederhana untuk belajar (Aturan G8), radius pengaruh 18 m |
| Penurunan Suhu Koridor Sungai | -1.80 °C | 0.50 – 4.00 °C | src/world/ThermalComfortEngine.ts | Efek Pendinginan Koridor Biru Air | Belum diverifikasi manusia | - | - | Model sederhana untuk belajar (Aturan G8), radius pengaruh 35 m |
| Ambang Rona Kavling Sejuk | <= 27.5 °C | 25.0 – 28.0 °C | src/world/ThermalComfortEngine.ts | Indeks Kenyamanan Termal (PET/THI) | Belum diverifikasi manusia | - | - | Rona hijau segar (#22c55e) |
| Ambang Rona Kavling Sedang | 27.5 °C – 29.0 °C | 26.0 – 30.0 °C | src/world/ThermalComfortEngine.ts | Ambang Batas Netral Tropis Lembap | Belum diverifikasi manusia | - | - | Rona hijau sedang (#65a30d) |
| Ambang Rona Kavling Gersang | > 29.0 °C | > 28.5 °C | src/world/ThermalComfortEngine.ts | Peringatan Beban Termal Berlebih | Belum diverifikasi manusia | - | - | Rona agak kekuningan gersang (#d97706) |

---

## 8. Logika Estetika Bangunan Arscity (A1 s/d A10)

> PEMBERITAHUAN KHUSUS LOGIKA ESTETIKA ARSITEKTUR:  
> **Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris.**  
> Formulasi matematis aturan A1 s/d A10 diterjemahkan dari teori komposisi arsitektur, psikologi persepsi visual Gestalt, standar iklim tropis lembap SNI, dan perancangan koridor perkotaan untuk membimbing simulasi edukatif yang terukur dan dapat dipertanggungjawabkan secara akademik.

| Parameter / Aturan Estetika | Bobot Default | Nilai Ideal / Ambang Batas | Berkas Sumber Kode | Rujukan Teori / Literatur Resmi | Status Validasi | Verifikator | Tanggal | Catatan Ilmiah dan Asumsi Arsitektur |
|---|---|---|---|---|---|---|---|---|
| **A1: Keseimbangan Visual (Visual Balance)** | 8% | Deviasi pusat massa visual d ≤ 0.05 (Skor 100); d ≥ 0.25 (Skor 0) | src/aesthetics/AestheticScorer.ts | Rudolf Arnheim (1977) *The Dynamics of Architectural Form*; Francis D.K. Ching (2014) *Architecture: Form, Space, and Order* | Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris | - | - | Menghitung momen luas bukaan dan massa terhadap garis sumbu simetri fasad |
| **A2: Ritme & Pengelompokan (Rhythm & Grouping)** | 10% | Modul bay 3,0 m; CV bay ≤ 0.10 atau pola A-B-A; Maks 3 kelas ukuran jendela | src/aesthetics/AestheticScorer.ts | Max Wertheimer (1923) *Laws of Organization in Perceptual Forms*; Francis D.K. Ching (2014) | Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris | - | - | Mengukur koefisien variasi (CV) jarak bay fasad dan keteraturan hukum kedekatan Gestalt |
| **A3: Hierarki & Titik Fokus (Hierarchy & Focal Point)** | 10% | Tepat 1 elemen dominan utama (luas ≥ 1.5x sekunder); 0–2 elemen sekunder; pintu masuk terartikulasi | src/aesthetics/AestheticScorer.ts | Christopher Alexander et al. (1977) *A Pattern Language* (Pattern 110: Main Entrance); Francis D.K. Ching (2014) | Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris | - | - | Mencegah fasad tanpa fokus atau memiliki ≥ 4 penekanan visual yang saling berebut perhatian |
| **A4: Proporsi & Skala Manusia (Proportion & Human Scale)** | 12% | Modul dasar 3,0 m; rasio rasional (3:2, 4:3, 5:8); tinggi lantai 2.8–4.2 m; plinth 0.3–0.6 m; rasio jendela 1.0–2.0 | src/aesthetics/AestheticScorer.ts | Marcus Vitruvius Pollio *De Architectura* Buku III; Le Corbusier *Le Modulor*; Tanpa Rasio Emas | Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris | - | - | Menghindari rasio mistis 1.618; menggunakan proporsi struktural rasional berbasis modul 3 meter |
| **A5: Palet Warna & Material (Color Palette & Materials)** | 12% | Rumus 60-30-10 (Dominan ~60%, Sekunder ~30%, Aksen ≤ 12%); Maks 3 material utama; 12 palet netral tropis | src/aesthetics/AestheticScorer.ts | Johannes Itten (1961) *The Art of Color*; Frank H. Mahnke (1996) *Color, Environment & Human Response* | Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris | - | - | Palet netral tropis nusantara (putih kapur, abu semen, andesit, jati, terakota) dengan aksen terbatas |
| **A6: Kompleksitas Terkendali (Controlled Complexity)** | 8% | 4–7 variasi elemen visual fasad; tidak ada penataan jendela acak tak beraturan | src/aesthetics/AestheticScorer.ts | Robert Venturi (1966) *Complexity and Contradiction in Architecture*; Amos Rapoport (1990) *The Meaning of the Built Environment* | Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris | - | - | Menghindari fasad monoton kaku (< 4 elemen) maupun fasad kacau visual (> 9 elemen atau posisi acak) |
| **A7: Adaptasi Iklim Tropis (Tropical Climate Adaptation)** | 22% | WWR Barat ≤ 20% (atau peneduh vertikal/louvers); teritisan atap ≥ 0.8–1.2 m; peneduh jendela jam 10–15 | src/aesthetics/AestheticScorer.ts | SNI 03-6389-2000 (Konservasi Energi Selubung Bangunan); Kenneth Yeang (1994) *Bioclimatic Skyscrapers*; Heinz Frick (2006) | Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris | - | - | Bobot tertinggi (22%) untuk efisiensi termal pasif di iklim khatulistiwa lembap |
| **A8: Detail Skala Manusia Lantai Dasar (Human Scale Details)** | 8% | ≥ 3 elemen detail setinggi mata (0–2.5 m); plinth elevasi; kanopi pintu; tidak ada dinding kosong > 8 m | src/aesthetics/AestheticScorer.ts | Jan Gehl (2010) *Cities for People* (Prinsip Active Ground Floor Façades, Skala 5 km/jam) | Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris | - | - | Menjamin kenyamanan persepsi pejalan kaki di lantai bawah agar jalan terasa hidup dan aman |
| **A9: Konteks Koridor Jalan (Street Context)** | 5% | Rasio H/W 0.33–0.67 (hunian) atau 0.5–1.0 (komersial); variasi tinggi antar-bangunan ≤ 1 lantai; kontinuitas ≥ 75% | src/aesthetics/StreetAnalyzer.ts | Allan B. Jacobs (1993) *Great Streets*; Kevin Lynch (1960) *The Image of the City*; Permen PUPR RDTR | Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris | - | - | Menjaga rasa pelingkup ruang (enclosure); memberi penalti jika terdapat deretan ≥ 10 gedung identik |
| **A10: Integrasi Lansekap & Lingkungan (Landscape Integration)** | 5% | Pohon peneduh kanopi di sisi timur/barat; kanopi tidak menutupi bukaan jendela > 50%; mematuhi GSS | src/aesthetics/AestheticScorer.ts | Permen PUPR No. 05/PRT/M/2008 (Pedoman Penyediaan dan Pemanfaatan RTH di Kawasan Perkotaan) | Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris | - | - | Keterpaduan ruang hijau, peneduh alami, dan perlindungan koridor air alami |

### Daftar Rujukan Literatur Arsitektur & Perkotaan

1. **Alexander, Christopher, Ishikawa, S., Silverstein, M., Jacobson, M., Fiksdahl-King, I., & Angel, S.** (1977). *A Pattern Language: Towns, Buildings, Construction*. Oxford University Press.
2. **Arnheim, Rudolf.** (1977). *The Dynamics of Architectural Form*. University of California Press.
3. **Badan Standardisasi Nasional (BSN).** (2000). *SNI 03-6389-2000: Konservasi Energi Selubung Bangunan pada Bangunan Gedung*. Jakarta: BSN.
4. **Ching, Francis D.K.** (2014). *Architecture: Form, Space, and Order* (4th ed.). John Wiley & Sons.
5. **Frick, Heinz, & Suskiyatno, B. X.** (2006). *Dasar-Dasar Eko-Arsitektur*. Kanisius.
6. **Gehl, Jan.** (2010). *Cities for People*. Island Press.
7. **Itten, Johannes.** (1961). *The Art of Color: The Subjective Experience and Objective Rationale of Color*. Reinhold Publishing Corp.
8. **Jacobs, Allan B.** (1993). *Great Streets*. MIT Press.
9. **Le Corbusier.** (1954). *The Modulor: A Harmonious Measure to the Human Scale, Universally Applicable to Architecture and Mechanics*. Harvard University Press.
10. **Lynch, Kevin.** (1960). *The Image of the City*. MIT Press.
11. **Mahnke, Frank H.** (1996). *Color, Environment, and Human Response*. John Wiley & Sons.
12. **Kementerian Pekerjaan Umum dan Perumahan Rakyat (PUPR).** (2008). *Permen PUPR No. 05/PRT/M/2008 tentang Pedoman Penyediaan dan Pemanfaatan Ruang Terbuka Hijau di Kawasan Perkotaan*.
13. **Rapoport, Amos.** (1990). *The Meaning of the Built Environment: A Nonverbal Communication Approach*. University of Arizona Press.
14. **Venturi, Robert.** (1966). *Complexity and Contradiction in Architecture*. Museum of Modern Art (MoMA).
15. **Vitruvius Pollio, Marcus.** *De Architectura Libri Decem* (Buku III: Tata Susunan Simetri Kuil dan Proporsi Manusia).
16. **Wertheimer, Max.** (1923). *Untersuchungen zur Lehre von der Gestalt II*. Psychologische Forschung, 4(1), 301–350.
17. **Yeang, Kenneth.** (1994). *Bioclimatic Skyscrapers*. Artemis London.
18. **Cullen, Gordon.** (1961). *The Concise Townscape*. Architectural Press (Prinsip Serial Vision & Street Enclosure).
19. **Givoni, Baruch.** (1998). *Climate Considerations in Building and Urban Design*. John Wiley & Sons (Prinsip Desain Pasif Iklim Tropis Lembap).

---

## 9. Rencana Tindak Lanjut Verifikasi Ahli

Pihak akademik atau praktisi yang ingin memvalidasi parameter di atas dapat mengisi kolom Verifikator dan Tanggal setelah melakukan pengecekan langsung terhadap dokumen resmi SNI dan Peraturan Menteri terkait.
