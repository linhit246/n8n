# Hướng dẫn Deploy & Vận hành n8n v3.7.5 (Docker Compose)

Tài liệu hướng dẫn triển khai hệ thống n8n v3.x kèm đầy đủ các dịch vụ hỗ trợ (PostgreSQL, Redis Cache, SearXNG Web Search, Sandbox Service v3 với Shared Volume Store, External Task Runners và Enterprise License Override).

Tất cả image trong stack đều hỗ trợ **multi-arch (`linux/amd64` & `linux/arm64`)**, nên dùng chung 1 file cấu hình cho cả máy x86_64 và VPS ARM64 (như Oracle Cloud A1.Flex).

---

## 1. Yêu cầu hệ thống

- Đã cài đặt **Docker** (>= 24.0) và **Docker Compose** (>= v2).
- Cổng cần mở ra ngoài: `5678` (n8n) — hoặc đi qua reverse proxy HTTPS (Nginx/Caddy/Cloudflare Tunnel).
- Các cổng nội bộ (`postgres:5432`, `redis:6379`, `searxng:8088`) đã được bind `127.0.0.1` để tránh lộ ra Internet trên VPS.

---

## 2. Các bước triển khai ban đầu

### Bước 1: Tạo file cấu hình môi trường `.env`
```bash
cp .env.example .env
```
*(Trên Windows PowerShell: `Copy-Item .env.example .env`)*

### Bước 2: Chỉnh sửa các thông số quan trọng trong `.env`
Mở file `.env` và cập nhật tối thiểu:
- `DB_POSTGRESDB_PASSWORD`: Đổi mật khẩu database PostgreSQL an toàn.
- `SANDBOX_API_VOLUME_LOCAL_SIGNING_KEY`: Tạo key mới bằng `openssl rand -base64 32`.
- Đổi các token/secret mặc định (`N8N_RUNNERS_AUTH_TOKEN`, `SEARXNG_SECRET`, `SANDBOX_*`).
- `N8N_INSTANCE_AI_MODEL_URL` / `API_KEY` / `MODEL`: Điền thông tin OpenAI-compatible LLM (nếu dùng Instance AI).
- Giữ `N8N_VERSION` và `N8N_SANDBOX_VERSION` được pin cụ thể thay vì `latest`.

### Bước 3: Khởi chạy toàn bộ hệ thống
```bash
docker compose up -d
```

Sau khi chạy, truy cập giao diện n8n tại:
`http://localhost:5678` (hoặc IP/domain máy chủ).

---

## 3. Tái sử dụng PostgreSQL & Redis có sẵn trên VPS

Mặc định `.env.example` bật `COMPOSE_PROFILES=local-db` để chạy kèm 2 container `postgres` và `redis`. Nếu bạn đã có sẵn PostgreSQL và Redis (ví dụ đang chạy cho dịch vụ khác):

1. Tắt 2 container bundled trong `.env`:
   ```env
   COMPOSE_PROFILES=
   ```
2. Trong PostgreSQL có sẵn, tạo database và user riêng cho n8n:
   ```sql
   CREATE USER n8n WITH PASSWORD 'your_strong_password';
   CREATE DATABASE n8n OWNER n8n;
   ```
3. Trỏ biến kết nối trong `.env` sang server có sẵn:
   - Nếu Postgres/Redis chạy trực tiếp trên host VPS (đã có `host.docker.internal:host-gateway` trong `docker-compose.yml`):
     ```env
     DB_POSTGRESDB_HOST=host.docker.internal
     DB_POSTGRESDB_PORT=5432
     DB_POSTGRESDB_DATABASE=n8n
     DB_POSTGRESDB_USER=n8n
     DB_POSTGRESDB_PASSWORD=your_strong_password

     QUEUE_BULL_REDIS_HOST=host.docker.internal
     QUEUE_BULL_REDIS_PORT=6379
     QUEUE_BULL_REDIS_PASSWORD=your_redis_password
     QUEUE_BULL_REDIS_DB=1
     N8N_CACHE_REDIS_KEY_PREFIX=n8n:cache
     ```
   - Nếu Postgres/Redis chạy trong một Docker network khác, thêm network đó dạng `external: true` vào service `n8n` và dùng tên container làm host.
4. Nên chọn `QUEUE_BULL_REDIS_DB` khác với dịch vụ cũ (vd: `1` hoặc `2`) và đặt `N8N_CACHE_REDIS_KEY_PREFIX` để tránh trùng key.
5. Khởi chạy lại:
   ```bash
   docker compose up -d
   ```

---

## 4. Lưu ý khi deploy lên VPS Oracle Cloud A1.Flex (ARM64)

- Không cần tự build image: `docker compose pull` sẽ tự tải image `linux/arm64` chính thức.
- Kiểm tra mở cổng `5678` (hoặc `80`/`443` nếu dùng reverse proxy) ở cả **Oracle VCN Security List** và firewall trong OS (`iptables` / `ufw`).
- Nếu tạm truy cập bằng HTTP IP trực tiếp (chưa có HTTPS), bỏ comment `N8N_SECURE_COOKIE=false` trong `.env`. Khi gắn domain + HTTPS thì xoá/tắt dòng này đi.

---

## 5. Quản lý & Vận hành thường nhật

| Thao tác | Lệnh thực hiện |
| :--- | :--- |
| **Xem trạng thái container** | `docker compose ps` |
| **Xem log n8n theo thời gian thực** | `docker compose logs -f n8n` |
| **Xem log tất cả dịch vụ** | `docker compose logs -f` |
| **Khởi động lại toàn bộ** | `docker compose restart` |
| **Dừng hệ thống (giữ nguyên dữ liệu)** | `docker compose stop` |
| **Xóa container (dữ liệu volume vẫn còn)** | `docker compose down` |

---

## 6. Quy trình nâng cấp version (Hạn chế downtime)

1. Mở file `.env`, cập nhật `N8N_VERSION` (và `N8N_SANDBOX_VERSION` nếu đổi bản sandbox):
   ```env
   N8N_VERSION=3.8.0
   N8N_SANDBOX_VERSION=1.18.1
   ```
2. Tải trước image mới về máy:
   ```bash
   docker compose pull n8n runners sandbox-api sandbox-runner-1 sandbox-certs
   ```
3. Khởi động lại container với image mới:
   ```bash
   docker compose up -d --no-deps n8n runners
   ```
4. Kiểm tra log khởi động và migration database:
   ```bash
   docker compose logs -f n8n
   ```

---

## 7. Dọn dẹp dung lượng & Sao lưu dữ liệu (Backup)

```bash
# Xóa các image rác không tên (<none>)
docker image prune

# Backup PostgreSQL (khi dùng bundled container)
docker compose exec -T postgres pg_dump -U n8n n8n > n8n_backup_$(date +%Y%m%d).sql
```

Dữ liệu quan trọng nhất nằm trong các volume:
1. **`postgres-data`**: Workflows, credentials, user, execution history.
2. **`n8n-data`**: Encryption key (`/home/node/.n8n/config`).
3. **`sandbox-api-data`**: Dữ liệu và shared volume store của sandbox service.
