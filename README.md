# EgsyRob

Aplikasi multi-instance Roblox untuk Windows (Electron + Win32 via koffi).
Satu exe portable, tanpa license/HWID gate — klik dua kali langsung jalan.

📖 **Panduan lengkap** (download exe, cara mengambil & memasang cookie
`.ROBLOSECURITY`, menjalankan multi-instance, tips hemat RAM, troubleshooting):
[TUTORIAL.md](TUTORIAL.md) — exe siap pakai juga tersedia di
[Releases](https://github.com/executive50/EgsyRob/releases).

## Menjalankan

1. Build exe portable: `npm run dist` → hasil di `dist\Egsyrob.exe` (atau jalankan dev: `npm start`).
2. Buka aplikasi, klik **+ Tambah Profil**, tempel cookie `.ROBLOSECURITY` per akun Roblox.
3. Centang akun → tempel link game di Play Hub (atau kosongkan untuk Lobi/Home) → **Main**.

Client Roblox terdeteksi otomatis di `%LOCALAPPDATA%\Roblox\Versions\*\RobloxPlayerBeta.exe`
(Bloxstrap/Fishstrap juga didukung, atau pilih manual di Setelan).

## Fitur utama

- Multi-instance sejati: auth ticket per akun + klaim singleton Roblox agar banyak client bisa jalan bareng.
- Play Hub: direct link & share link (resolve otomatis), private server, riwayat link (CRUD + favorit), skuad akun.
- Monitor sesi live: status berjalan/DC, RAM sesi, thumbnail jendela, deteksi game dari judul jendela, auto-rename jendela per akun.
- Layout jendela: Auto Grid, Grid Mini (240×150), Kecil Rapi (480×310), Micro Grid (320×200), 4×3 cm (160×120), Matikan Layar, stealth taskbar.
- Hemat sumber daya: Auto Kuras RAM (`EmptyWorkingSet`, interval ramah-SSD 5–10 menit), Mode Hemat RAM (prioritas idle + minimize + EcoQoS), prioritas proses.
- Hard cap OS per sesi (Job Object): working-set RAM cap (min 60 MB) & CPU hard cap, mute audio per-PID (CoreAudio).
- Profil grafis/FastFlag: Low-End 30 FPS / Super Low-End 15 FPS / Ultra AFK 5 FPS via `ClientAppSettings.json`.
- Otomasi: Klon Input (F8), Ketuk Otomatis (F6), Anti-AFK + Auto-Rejoin (maks 5x beruntun), Makro (rekam F9 / putar F10), emergency stop Ctrl+Shift+F12.
- Bot Ops Telegram/Discord (secret terenkripsi DPAPI, write-only dari UI).
- Backup export/import JSON (cookie = cipher DPAPI per-PC; cookie plain-base64 tidak ikut diexport).
- Tema Gelap & Terang, Bahasa ID/EN, ikon game asli dari API thumbnail Roblox, auto-start Windows.

## Build dari source

```powershell
npm install
npm start          # mode dev
npm run dist       # build portable exe ke dist\Egsyrob.exe
```

Stack: Electron 33, koffi (Win32), vanilla JS renderer. Data profil disimpan di
`%APPDATA%\bloxcloner-clone\store.json` (cookie terenkripsi DPAPI Windows).
