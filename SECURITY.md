# Security Notes

Checklist yang sudah diterapkan:

- Tidak ada password hardcoded di frontend.
- Password memakai bcrypt hash.
- Cookie session `httpOnly`, signed, `SameSite=Lax`, dan bisa `Secure` saat HTTPS.
- Token session disimpan dalam bentuk hash di server.
- CSRF header wajib untuk request mutasi.
- Validasi origin untuk request POST/PUT/PATCH/DELETE.
- Rate limit global API dan login.
- Akun dikunci sementara setelah 5 kali password salah.
- CSP ketat: script hanya dari domain sendiri.
- Stream custom hanya menerima URL HTTPS `.m3u8`.
- Input user di frontend di-escape sebelum ditampilkan.

Yang masih perlu ditingkatkan untuk produksi besar:

- Pakai database sungguhan seperti PostgreSQL/MySQL.
- Pakai session store yang mendukung banyak proses/server.
- Tambahkan audit log.
- Tambahkan 2FA untuk admin.
- Tambahkan backup terenkripsi.
- Tambahkan reverse proxy HTTPS dengan HSTS.
