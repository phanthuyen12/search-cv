# CV Search API — X-Ray v2 (SearXNG)

Backend API tìm kiếm ứng viên đa nền tảng (**LinkedIn, Facebook, GitHub, PDF, Google Drive, Portfolio**) sử dụng **X-Ray v2** chạy trên **SearXNG self-host (miễn phí 100%, tốc độ 1–2s)**, có sẵn **Swagger UI**, **Xem chi tiết URL/PDF**, **TTL Cache**, **Kho lưu CV chống trùng** & **Xuất CSV**.

## 1. Khởi chạy
```bash
# 1. Bật SearXNG (Docker)
docker compose up -d

# 2. Chạy API Server
npm start
```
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
