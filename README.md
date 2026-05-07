# HM TV Secure

Aplikasi HM TV versi aman dengan backend Node.js. Versi ini bukan lagi login demo frontend. Login, session, daftar channel, favorit, playlist custom, dan admin user dikelola dari server.

## Fitur aplikasi

- Login server-side.
- Password disimpan sebagai hash bcrypt.
- Session cookie `httpOnly`, `SameSite=Lax`, signed cookie, dan token session disimpan dalam bentuk hash di server.
- CSRF token untuk request penting seperti logout, tambah stream, favorit, hapus stream, dan admin user.
- Rate limit untuk API dan login.
- Lock akun sementara setelah beberapa kali password salah.
- Helmet security headers dan Content Security Policy.
- HLS.js disajikan lokal dari `node_modules`, bukan CDN.
- Channel list hanya bisa dibuka setelah login.
- Player HLS, search channel, filter kategori, favorit, reload, mute, fullscreen, PiP, dan auto fallback server.
- Playlist custom per user.
- Admin panel untuk membuat user baru dan menonaktifkan user.

## Cara menjalankan lokal

1. Install Node.js 18 atau lebih baru.
2. Masuk ke folder project.
3. Install dependency:

```bash
npm install
```

4. Copy `.env.example` menjadi `.env`:

```bash
cp .env.example .env
```

5. Buat `COOKIE_SECRET` acak:

```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

Masukkan hasilnya ke `.env` pada bagian `COOKIE_SECRET`.

6. Ganti `ADMIN_USERNAME` dan `ADMIN_PASSWORD` di `.env`. Password minimal 10 karakter, ada huruf kecil, huruf besar, dan angka.

7. Buat admin awal:

```bash
npm run create-admin
```

Atau langsung lewat argumen:

```bash
npm run create-admin -- admin PasswordKuat123
```

8. Jalankan aplikasi:

```bash
npm start
```

9. Buka browser:

```txt
http://localhost:3000
```

## Production / hosting

Untuk produksi, gunakan HTTPS. Cookie aman tidak akan bekerja dengan benar jika `COOKIE_SECURE=true` tetapi website masih HTTP.

Contoh `.env` produksi:

```env
NODE_ENV=production
PORT=3000
APP_ORIGIN=https://domain-kamu.com
COOKIE_SECRET=isi_dengan_secret_acak_panjang
COOKIE_SECURE=true
SESSION_TTL_HOURS=12
BCRYPT_ROUNDS=12
```

Rekomendasi deploy:

- Pakai Nginx/Caddy/Cloudflare Tunnel sebagai HTTPS reverse proxy.
- Jangan commit file `.env` dan `data/hm-tv-db.json` ke publik.
- Backup folder `data/` secara berkala.
- Gunakan password admin yang panjang.
- Matikan user yang tidak dipakai lewat Admin Panel.
- Gunakan hanya link stream yang legal dan kamu punya izin aksesnya.

## Catatan keamanan penting

Login bisa melindungi halaman dan API, tetapi URL stream tetap harus dikirim ke browser setelah user login agar video bisa diputar. Jadi aplikasi ini bukan DRM dan bukan sistem untuk menyembunyikan stream dari user yang sudah punya akses.

Database bawaan memakai file JSON lokal supaya mudah dipakai di laptop/VPS kecil. Untuk banyak user atau produksi besar, ganti penyimpanan ke PostgreSQL/MySQL/SQLite dengan session store yang proper.

## Struktur folder

```txt
hm-tv-secure/
├── server.js
├── package.json
├── .env.example
├── README.md
├── data/
│   ├── channels.seed.json
│   └── hm-tv-db.json        # dibuat otomatis saat jalan
├── scripts/
│   └── create-admin.js
└── public/
    ├── index.html
    ├── styles.css
    └── app.js
```


## Fitur Premium dan Admin

- Hanya user dengan role `Admin` yang bisa menambahkan atau menghapus stream custom.
- User biasa hanya bisa melihat daftar channel dan menonton kalau `Premium Sampai` masih aktif.
- Admin bisa membuka tombol **Admin**, membuat user baru, dan mengatur tanggal/jam premium user lewat input **Premium Sampai**.
- Admin selalu punya akses menonton penuh tanpa tanggal premium.
