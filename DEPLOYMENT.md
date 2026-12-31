# Build, Jalankan, dan Deploy Backend NIVORA

Panduan menjalankan backend NestJS NIVORA di server produksi dengan **Nginx reverse proxy** dan **Cloudflare Tunnel**. Contoh memakai domain placeholder `api.example.com` — ganti dengan domain produksi yang dipilih.

## 1. Prasyarat

- Node.js **24.15+ atau 26+** (`node -v`)
- npm (dipakai via `npm ci`)
- MongoDB yang mendukung transaksi (replica set), misalnya:
  - Docker compose lokal yang disertakan, atau
  - MongoDB Atlas, atau
  - MongoDB terkelola lain.
- Server Linux (contoh perintah memakai Debian/Ubuntu).

## 2. Siapkan MongoDB (replica set)

Opsi A — Docker compose lokal (port `27018`, volume persisten):

```sh
docker compose up -d mongodb
docker compose exec mongodb mongosh --quiet --eval \
  'rs.initiate({_id:"rs0",members:[{_id:0,host:"127.0.0.1:27017"}]})'
```

Opsi B — Atlas: buat cluster (replica set bawaan) dan catat URI-nya. Selanjutnya isi `MONGODB_URI` di `.env` sesuai pilihan ini.

## 3. Bangun proyek

```sh
cd backend
npm ci --ignore-scripts
cp .env.example .env
```

Isi `.env` minimal:

```ini
NODE_ENV=production
HOST=127.0.0.1          # hanya dapat diakses dari Nginx/cloudflared
PORT=3200
MONGODB_URI=mongodb://127.0.0.1:27018/nivora?replicaSet=rs0&directConnection=true
TRUST_PROXY_HOPS=1      # penting di belakang Nginx/Tunnel agar IP/rate limit benar
# Kosong untuk APK native dan demo website yang tidak mengakses API.
CORS_ORIGINS=
```

Konfigurasi email OTP (Resend), Firebase, dan SingaPay mengikuti `.env.example`; isi hanya bila fitur tersebut dipakai.

Build TypeScript dan setup database sekali per database baru:

```sh
npm run build
npm run db:setup
```

`db:setup` menjalankan seluruh index/katalog secara berurutan (auth, katalog, penitipan, pengecekan, langganan, pembayaran toko, push). Idempoten dan non-destructive — aman dijalankan ulang tiap deployment.

## 4. Jalankan backend

Langsung (untuk cek cepat):

```sh
npm run start
# cek:
curl http://127.0.0.1:3200/api/v1/health/live
curl http://127.0.0.1:3200/api/v1/health/ready
```

`health/live` memeriksa proses API; `health/ready` memeriksa konektivitas database.

### 4.1 PM2 (disarankan)

```sh
npm install -g pm2
pm2 start dist/main.js --name nivora-api --time
pm2 save
pm2 startup            # ikuti instruksi yang dicetak
```

### 4.2 Alternatif: systemd

Buat `/etc/systemd/system/nivora-api.service`:

```ini
[Unit]
Description=NIVORA API
After=network.target mongod.service

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/nivora/backend
EnvironmentFile=/opt/nivora/backend/.env
ExecStart=/usr/bin/node dist/main.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now nivora-api
```

## 5. Nginx reverse proxy

Instal Nginx lalu buat `/etc/nginx/sites-available/nivora-api`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name api.example.com;

    # Upload foto/logo maksimal 5 MB + ruang multipart
    client_max_body_size 6M;

    location / {
        proxy_pass http://127.0.0.1:3200;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
    }

    # Cloudflare Tunnel biasanya menutup TLS di edge; bila health check
    # dari tunnel memakai HTTP, cukup blok di atas. Jika origin memakai
    # TLS penuh (full/strict), aktifkan juga listen 443 + sertifikat origin.
}
```

Aktifkan:

```sh
sudo ln -s /etc/nginx/sites-available/nivora-api /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

Catatan:

- Karena aplikasi berjalan di belakang proxy, set `TRUST_PROXY_HOPS=1` di `.env` (nilai 1–5 sesuai jumlah hop) supaya IP klien dan rate limiter benar.
- Set `HOST=127.0.0.1` di produksi agar API tidak terbuka langsung dari internet — hanya Nginx/cloudflared yang menjangkaunya.
- `CORS_ORIGINS` boleh kosong untuk APK Flutter native dan demo website NIVORA saat ini: demo memakai data lokal di browser. Isi hanya jika ada frontend browser yang memanggil API dari origin berbeda, misalnya `https://www.domainmu.com`. Tulis origin persis (skema + host + port bila ada), tanpa path atau garis miring di akhir. Kosong menolak request lintas-origin browser; ini tidak menghalangi request aplikasi native.

## 6. Cloudflare Tunnel

Tunnel membawa `api.example.com` dari edge Cloudflare ke server ini tanpa membuka port inbound.

### 6.1 Instal & login

```sh
# Debian/Ubuntu (ikuti versi terbaru di situs Cloudflare bila berbeda)
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 \
  -o /usr/local/bin/cloudflared
chmod +x /usr/local/bin/cloudflared

cloudflared tunnel login   # buka URL yang dicetak dan setujui domain
```

### 6.2 Buat tunnel dan route DNS

```sh
cloudflared tunnel create nivora-api
cloudflared tunnel route dns nivora-api api.example.com
```

### 6.3 Konfigurasi ingress

Buat `/etc/cloudflared/config.yml`:

```yaml
tunnel: <TUNNEL_ID_DARI_TUNNEL_CREATE>
credentials-file: /root/.cloudflared/<TUNNEL_ID>.json

ingress:
  # Arahkan ke Nginx lokal; Nginx meneruskan ke backend :3200
  - hostname: api.example.com
    service: http://127.0.0.1:80
  # Alternatif tanpa Nginx (langsung ke aplikasi):
  # - hostname: api.example.com
  #   service: http://127.0.0.1:3200
  - service: http_status:404
```

### 6.4 Jalankan sebagai service

```sh
sudo cloudflared service install
sudo systemctl enable --now cloudflared
# verifikasi log:
sudo journalctl -u cloudflared -f
```

### 6.5 Mode TLS Cloudflare

- Default (paling sederhana): Cloudflare → tunnel → **HTTP** Nginx → aplikasi. Konfigurasi Nginx di atas sudah cukup.
- Bila memilih SSL/TLS **Full (strict)** di Cloudflare, sediakan sertifikat origin di Nginx (`listen 443 ssl` + sertifikat origin Cloudflare) dan arahkan tunnel ke `https://127.0.0.1` dengan `originRequest: noTLSVerify: true` atau sertifikat asal yang valid.

## 7. Periksa hasil

```sh
curl -I https://api.example.com/api/v1/health/live
```

Aplikasi Flutter produksi harus memakai URL API `https://api.example.com` (HTTP hanya untuk development/debug).

## 8. Troubleshooting

| Gejala | Periksa |
|---|---|
| `503 AUTH_INDEXES_REQUIRED` / `CATALOG_INDEXES_REQUIRED` / lainnya | Jalankan `npm run db:setup` pada database yang sama |
| Transaksi gagal `(not master / no replica set)` | MongoDB belum replica set; lihat langkah 2 |
| Rate limit/IP salah di belakang proxy | Set `TRUST_PROXY_HOPS` sesuai jumlah hop (biasanya 1) |
| Upload foto/logo ditolak Nginx (`413`) | Naikkan `client_max_body_size` (minimal 6M) |
| Tunnel tersambung tapi `502 Bad Gateway` | Pastikan Nginx jalan dan `proxy_pass http://127.0.0.1:3200` benar; cek `journalctl -u cloudflared` |
| CORS browser ditolak | Isi `CORS_ORIGINS` dengan origin yang benar lalu restart |
