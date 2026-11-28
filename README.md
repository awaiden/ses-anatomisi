# Ses Anatomisi Studio (Tauri v2 + Rust + React)

Türkçe fonetik artikülasyon ve vokal trakt (ses yolu) anatomisi görselleştirici, canlı mikrofon DSP analizörü, YouTube & LRCLIB söz/ses entegrasyonu, etkileşimli zaman çizelgesi editörü ve yüksek kaliteli (HQ) MP4 video stüdyosu.

## Özellikler

- **Gerçek Zamanlı Vokal Trakt Anatomisi (60 FPS):** Türkçe fonemlere göre çene, dudak, dil ucu/sırtı/gövdesi, yumuşak damak (velum) ve glottis hareketlerini Canvas 2D üzerinde yumuşak koartikülasyonla çizer.
- **Çoklu Ses Kaynağı & Otomatik Söz Akışı:** Yerel ses/video dosyası açma veya sürükle-bırak (`.mp3`, `.wav`, `.flac`, `.ogg`, `.m4a`, `.mp4`, `.webm`, `.opus`, `.aac`), YouTube arama/indirme (opsiyonel kesit kırpma ile), LRCLIB senkronlu söz çekme/aday seçimi ve Whisper Flow hizalama.
- **Çoklu Konuşmacı & Sansürlü Gösterim:** Her kelime grubuna farklı konuşmacı ve renk atama, ekranda konuşmacı odak geçişi.
- **Zaman Çizelgesi & Tap-Sync:** Kelime bloklarını sürükleyerek/uzatarak düzenleme, `ms` genel senkron kaydırma ve ritimle (`T`) tek tuşta kelime damgalama.
- **Canlı Mikrofon & Kayıt:** Gerçek zamanlı mikrofon girişi ile canlı anatomi tepkisi, mikrofondan WAV vokal kaydı ve stüdyoda anında yükleme.
- **Video & Kare Dışa Aktarma:** Canlı sahne MP4 video kaydı (`R`), çevrimdışı yüksek kaliteli (HQ) MP4 video dışa aktarma (`Ctrl+E`) ve tam çözünürlüklü PNG sahne görüntüsü (`F12`).

## Sistem Gereksinimleri

- **Bun** (`bun`)
- **Rust & Cargo** (`rust` / `cargo`, Tauri v2 sistem bağımlılıklarıyla)
- **FFmpeg** (`ffmpeg`, PATH üzerinde kullanılabilir — ses çözümleme, canlı video kaydı ve HQ MP4 dışa aktarma için)

## Kurulum, Çalıştırma ve Test Komutları

```bash
git clone https://github.com/awaiden/ses-anatomisi.git
cd ses-anatomisi
bun install
```

Geliştirme modunda başlatma:

```bash
bun run tauri dev
```

Üretim paketi derleme:

```bash
bun run tauri build
```

Ön yüz testlerini çalıştırma:

```bash
bun run test
```

Rust arka uç testlerini çalıştırma:

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

## Klavye Kısayolları

Metin veya sayı giriş alanları dışındayken tüm stüdyoda geçerlidir:

| Tuş | İşlev |
| :--- | :--- |
| `Space` | Oynat / Duraklat |
| `S` | Durdur |
| `Home` | Başa Sar (`00:00`) |
| `←` / `→` | Geri / İleri Sar (`2.0 sn`, `Shift` ile `0.25 sn`) |
| `R` | Canlı Video Kaydı Başlat / Durdur (`MP4`) |
| `M` | Canlı Mikrofon Modunu Aç / Kapat |
| `Ctrl+E` (macOS `Cmd+E`) | Yüksek Kalite (HQ) Offline MP4 Dışa Aktar |
| `T` | Tap-Sync Başlat / Sıradaki Kelimeyi Damgala |
| `1`–`4` / `Tab` | Aktif Konuşmacı Seç / Sıradakine Geç |
| `F12` | PNG Sahne Görüntüsü Kaydet |

## Söz Formatı İpuçları

- Konuşmacı başlığı ekleme: `[SPEAKER]` biçiminde ayrı satıra konuşmacı adı yazın (ör. `[KONUŞMACI 1]`, `[ALLAME]`, `LEŞKER AŞAKIR:`).
- Sansürlü veya özel ekran metni kullanma (`kelime|GÖRÜNEN`): `örnek|Ö***K` şeklinde yazdığınızda vokal trakt gerçek kelimenin Türkçe fonemlerini artiküle eder, sahnede ise dikey çizgiden sonraki sansürlü metin gösterilir.

## Lisans

[MIT](LICENSE)
