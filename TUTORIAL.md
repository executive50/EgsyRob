# Tutorial EgsyRob — dari download sampai multi-instance

## 1. Download & jalankan aplikasi

1. Buka halaman **Releases** repo ini: https://github.com/executive50/EgsyRob/releases
2. Download `Egsyrob.exe` dari rilis **v2.0.0** (satu file portable, tidak perlu install).
3. Klik dua kali untuk menjalankan. Tidak ada license key / aktivasi apa pun.

> Windows SmartScreen bisa muncul pertama kali karena exe belum ditandatangani.
> Klik **More info → Run anyway** bila kamu yakin mendownload dari repo resmi ini.

## 2. Ambil cookie `.ROBLOSECURITY` dari browser

Cookie ini yang dipakai EgsyRob untuk login sebagai akunmu di tiap instance.
Ambil **sekali per akun**, di browser di mana kamu sudah login Roblox.

### Chrome / Edge

1. Buka https://www.roblox.com lalu **login** ke akun yang mau dipakai.
2. Tekan **F12** (Developer Tools terbuka).
3. Klik tab **Application** (atas DevTools).
4. Di panel kiri: **Storage → Cookies → `https://www.roblox.com`**.
5. Cari baris bernama **`.ROBLOSECURITY`**, klik baris itu, lalu **Copy Value**
   (klik dua kali kolom Value → Ctrl+C).
6. Cookie tidak tampil lewat `document.cookie` di Console karena sifatnya HttpOnly —
   harus lewat panel Application seperti langkah di atas.

### Firefox

1. Buka https://www.roblox.com lalu **login**.
2. Tekan **F12**, buka tab **Storage**.
3. Pilih **Cookies → `https://www.roblox.com`**.
4. Cari **`.ROBLOSECURITY`**, salin kolom **Value**.

> ⚠️ **Cookie = akses penuh ke akunmu.** Perlakukan seperti password:
> jangan pernah tempel cookie ke website "login generator", Discord, forum,
> atau ke orang lain. Tempel hanya ke jendela EgsyRob di PC kamu sendiri.
> Untuk pemakaian multi-instance disarankan memakai akun alt/farm.

## 3. Pasang cookie ke EgsyRob

1. Di EgsyRob klik **+ Tambah Profil** (halaman Mulai / Play Hub).
2. Isi **Label** bebas (mis. `Alt Farming 1`), **Peran** (Main/Alt/Farm).
3. Tempel cookie dari langkah 2 ke kolom **Cookie `.ROBLOSECURITY`**.
4. Klik **Simpan**. Klik **🔄** pada kartu akun untuk me-refresh username + Robux
   (tanda cookie terbaca dengan benar).
5. Ulangi langkah ini untuk tiap akun.

Mengganti cookie nanti: klik **Edit** pada kartu akun → tempel cookie baru →
Simpan (kolom kosong berarti cookie lama tetap dipakai).

## 4. Menjalankan game

- **Satu akun:** centang akunnya, tempel link game di kolom Play Hub
  (atau **kosongkan** untuk masuk Lobi/Home), klik **▶ Main**.
- **Banyak akun:** centang beberapa akun, aktifkan **Multi-Sesi**, klik
  **Mulai Main**. Tiap akun dibuka sebagai jendela Roblox terpisah.
- Link yang didukung: link game biasa (`roblox.com/games/...`), link share
  (`roblox.com/share?code=...`), private server, dan link job/server.
- Kartu akun yang sedang jalan berubah menjadi **Fokuskan** (klik untuk
  memunculkan jendelanya) dan **✕** untuk menutup sesi itu saja.

## 5. Tips hemat: biar banyak instance ringan

- **Mode Hemat RAM** (switch di banner): prioritas idle + layar dimatikan
  (minimize) + Auto Kuras RAM tiap 5 menit.
- **Auto Kuras RAM** boleh di 5–10 menit (jangan 1 menit terus-menerus —
  boros SSD karena pagefile).
- **Performance → Hard Cap OS**: isi RAM cap (mis. 220–350 MB) / CPU cap / EcoQoS /
  Mute Audio bila instance AFK-mu banyak. `0` berarti OFF.
- **Profil Grafis** (Performance): Low-End 30 FPS / Super Low-End 15 FPS /
  Ultra AFK 5 FPS — berlaku setelah restart client Roblox.
- Layout jendela ada di halaman **Multi-Layar** (termasuk 160×120 dan 320×200).

## 6. Troubleshooting

| Gejala | Penyebab & solusi |
|---|---|
| "Akun belum punya cookie" | Belum menempel cookie: Edit akun → tempel ulang (langkah 2–3). |
| Auth Failed / 403 saat launch | Cookie kedaluwarsa, atau akun yang sama masih punya sesi hidup dari run sebelumnya. Tunggu sesaat, atau ambil cookie baru dari browser lalu Edit akun. |
| Link tidak dikenali | Tempel link game lengkap dari address bar browser, atau kosongkan kolom link untuk Lobi. Share link yang mati tidak bisa di-resolve. |
| Jendela Roblox tidak muncul | Pastikan client terdeteksi (Setelan → Pilih Client bila folder Roblox pindah). Jangan buka Roblox manual dari shortcut saat EgsyRob jalan — pakai tombol Main di EgsyRob. |
| Instance terasa berat/shutter setelah lama minimize | Normal: halamannya diparkir ke pagefile. Fokuskan jendelanya, tunggu beberapa detik, atau naikkan interval Auto Kuras RAM. |
| Lupa matikan otomasi (klon/makro/AFK) | Tekan **Ctrl+Shift+F12** (emergency stop semua input otomatis). |

## 7. Keamanan data kamu

- Cookie disimpan **terenkripsi DPAPI Windows** di
  `%APPDATA%\bloxcloner-clone\store.json` — hanya bisa dibuka PC + user Windows yang sama.
- Cookie hanya dikirim EgsyRob **ke server Roblox** (untuk mengambil auth ticket), tidak ke developer/pihak lain.
- **Export Backup** (Setelan → Data & Laporan) menghasilkan satu file JSON berisi
  cipher DPAPI yang sama; secret bot Telegram/Discord tidak ikut, dan cookie
  format plain-base64 (fallback langka) sengaja disaring keluar.
- **Hapus Semua Data Lokal** (Setelan) membersihkan semua akun & setelan dari PC ini.
