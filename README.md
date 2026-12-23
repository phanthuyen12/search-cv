# CV Search API — X-Ray v2 (SearXNG)

Backend API tìm kiếm ứng viên đa nền tảng (**LinkedIn, Facebook, GitHub, PDF, Google Drive, Portfolio**) sử dụng **X-Ray v2** chạy trên **SearXNG self-host (miễn phí 100%, tốc độ 1–2s)**, có sẵn **Swagger UI**, **Xem chi tiết URL/PDF**, **TTL Cache**, **Kho lưu CV chống trùng** & **Xuất CSV**.

## 1. Khởi chạy
```bash
# 1. Bật SearXNG (Docker)
docker compose up -d

# 2. Chạy API Server
npm start
```

### Nguồn tìm kiếm (provider)

| Provider | Chi phí | Chạy bằng | Ghi chú |
|---|---|---|---|
| `searxng` | Miễn phí | `docker compose up -d searxng` (cổng 8888) | Bing, DuckDuckGo, Brave, Yahoo, Qwant, Yandex, Mojeek, GitHub — xem `searxng/settings.yml` |
| `ddgs` | Miễn phí | `docker compose up -d ddgs` (cổng 8899) hoặc PM2 | Service Python `ddgs-service/` (thư viện [`ddgs`](https://pypi.org/project/ddgs/)): DuckDuckGo, Brave, Mojeek, Yahoo, Startpage |
| `apify` | Tốn credit | `apikeydify.txt` | Google qua Apify |
| `brave` | Tốn quota | `BRAVE_API_KEY` | Brave Search API |

`SEARCH_PROVIDER=auto` (mặc định): SearXNG → DDGS → `SEARCH_FALLBACK_ORDER` (mặc định `apify,brave`), dừng khi đủ `BRAVE_FALLBACK_MIN_RESULTS` kết quả. Có thể ép một nguồn: `SEARCH_PROVIDER=searxng|ddgs|apify|brave`.

Biến môi trường của DDGS:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DDGS_URL` | `http://127.0.0.1:8899` | Địa chỉ service (phía Node) |
| `DDGS_ENABLED` | `true` | `false` để bỏ DDGS khỏi chuỗi `auto` |
| `DDGS_TIMEOUT_MS` | `30000` | Thời gian chờ mỗi truy vấn (phía Node) |
| `DDGS_BACKENDS` | `duckduckgo,brave,mojeek,yahoo,startpage,bing,google,yandex` | Các nguồn ddgs gom; nguồn mà bản ddgs hiện tại không có sẽ tự bỏ qua |
| `DDGS_REGION` | `vn-vi` | Vùng tìm kiếm |
| `DDGS_PROXY` | (trống) | Proxy cho ddgs khi IP máy chủ bị CAPTCHA / 429 |

Chạy DDGS không dùng Docker:
```bash
python3 -m venv ddgs-service/.venv
ddgs-service/.venv/bin/pip install -r ddgs-service/requirements.txt
pm2 start ecosystem.config.js        # chạy cả cv-search-api và cv-search-ddgs
npm run test:ddgs                    # test service Python (không gọi mạng)
```
Kiểm tra: `curl http://127.0.0.1:8899/health`.

### Chống bị chặn

SearXNG và DDGS tự gọi Google/Bing/DuckDuckGo… từ IP máy chủ, nên gọi dồn dập sẽ bị CAPTCHA / 429. API tự giới hạn:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `SEARCH_CONCURRENCY` | `2` | Số truy vấn SearXNG (và riêng DDGS) chạy cùng lúc trên toàn server |
| `SEARCH_DELAY_MIN_MS` / `SEARCH_DELAY_MAX_MS` | `1000` / `3000` | Khoảng nghỉ ngẫu nhiên giữa hai truy vấn |
| `SEARCH_BLOCK_COOLDOWN_MIN` | `15` | Nguồn bị CAPTCHA/429/403 tạm ngưng chừng ấy phút (bị lại thì gấp đôi)… |
| `SEARCH_BLOCK_COOLDOWN_MAX_MIN` | `60` | …tối đa chừng ấy phút. Timeout 2 lần liền cũng bị tạm ngưng |
| `SEARCH_CACHE_TTL_MS` | `43200000` (12 giờ) | Cache kết quả theo truy vấn; tìm lại cùng truy vấn không gọi engine |
| `SEARCH_MAX_PAGES` | `3` | Số trang quét mỗi lượt; bấm "Tìm thêm" để quét tiếp |

Khi một nguồn bị tạm ngưng, API chuyển ngay sang nguồn kế tiếp (SearXNG → DDGS → Apify → Brave); log ghi `SearXNG tạm ngưng tới HH:MM vì bị chặn (…)`, và `GET /api/health` → `providers` cho biết nguồn nào đang tạm ngưng tới lúc nào. Một lượt tìm sẽ chậm hơn trước (vài chục giây) nhưng ít bị chặn hơn nhiều.

> SearXNG và DDGS đều gọi trang tìm kiếm từ IP của máy chủ. Nếu log báo `CAPTCHA`, `too many requests`, `DDGS 429`, IP đang bị chặn tạm thời: chờ, đổi IP, hoặc đặt `DDGS_PROXY`.
- **Web Hub UI:** `https://uat-autopost.tnicorporation.com`
- **Swagger UI (OpenAPI 3.0):** `https://uat-autopost.tnicorporation.com/api-docs`
- **OpenAPI JSON:** `https://uat-autopost.tnicorporation.com/api-docs.json`

## 2. Các API Endpoint chính
- `GET /api/health` — Kiểm tra trạng thái API, SearXNG & Cache
- `GET /api/cv/search?q=React&location=Ho+Chi+Minh&limit=25` — Tìm kiếm CV X-Ray v2 (mặc định quét cả 7 nguồn)
- `GET /api/cv/detail?url=...` — Xem chi tiết & đọc sâu nội dung từ URL ứng viên / file PDF
- `GET /api/cv/preview-query?q=React&location=HCM` — Xem trước câu X-Ray Query
- `POST /api/cv/ingest` — Đẩy bài tìm việc từ Chrome Extension vào kho
- `GET /api/cv/saved` — Tìm kiếm không dấu & lọc kho CV đã lưu
- `GET /api/cv/saved/export` — Xuất file CSV (UTF-8 BOM)
- `PATCH /api/cv/saved/:id` — Cập nhật `pipeline_status` & `notes`
- `DELETE /api/cv/saved/:id` — Xóa ứng viên khỏi kho
- `POST /api/admin/cache/clear` — Xóa Search Cache
- `GET/POST/PATCH/DELETE /api/admin/client-keys` — Quản lý `x-api-key` cho bên thứ 3
