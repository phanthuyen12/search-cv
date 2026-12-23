# Test Plan — cv-search-api

Ngày lập: 2026-12-23 · Commit gốc: `76e53db` (nhánh `main`) · Người thực hiện: QA (Claude Code)

## 1. Phạm vi

**Trong phạm vi**

| Module | File | Nội dung kiểm thử |
|---|---|---|
| Auth (Hub login) | `src/auth.js`, `src/server.js:88-111` | Đăng nhập, cookie phiên HMAC, hết hạn, giới hạn đăng nhập sai, chặn trang Hub/Swagger |
| Client Keys & Admin | `src/keyStore.js`, `src/server.js:130-144, 926-949` | Xác thực `x-api-key` / `?api_key`, khoá/xoá key, phân quyền admin |
| Search X-Ray | `src/server.js:235-724`, `src/xray.js` | `/api/cv/search`, `/api/cv/search-stream` (SSE), `/api/cv/preview-query`, cache, lọc, phân trang con trỏ |
| Detail | `src/server.js:726-826` | `/api/cv/detail` đọc HTML/PDF |
| Saved CV / CRM | `src/store.js`, `src/server.js:829-924` | Ingest, chống trùng, tìm không dấu, PATCH/DELETE, xuất CSV |
| Request Log | `src/requestLogger.js` | Bật/tắt, scope, che secret, cắt body, độ bền khi ghi log lỗi |
| Cache | `src/cache.js` | TTL, LRU, thống kê |
| Analyzer | `src/analyzer.js` | Trích tên/liên hệ/kinh nghiệm, nhận diện HR, chấm điểm |
| Verifier | `src/verifier.js` | Phân loại link ok/dead/restricted/mismatch/... |
| Web Hub UI | `public/*.html`, `public/app.js` | Chỉ review tĩnh + case thủ công (chưa chạy trình duyệt) |

**Ngoài phạm vi / loại trừ**

- Gọi thật SearXNG (Docker), Apify, Brave, LinkedIn/Facebook… — không gọi dịch vụ ngoài; thay bằng HTTP mock cục bộ.
- Dữ liệu thật trong `data/` (ứng viên, key, trạng thái Apify/Brave) và các file bí mật (`.env`, `apikeydify.txt`, `brave-api-key-*.json`): **không đọc, không ghi**.
- Hiệu năng / tải: chưa có SLA → `NEEDS_CLARIFICATION`.
- Kiểm thử trình duyệt (E2E UI): không có Playwright/Cypress trong dự án → các case UI ở trạng thái `NOT_RUN`.
- Triển khai PM2 / Docker / nginx.

## 2. Kiến trúc & bằng chứng framework

- Node.js v22.14.0, Express 4, lưu trữ file JSON (`data/*.json`, ghi atomic qua file `.tmp` + `rename`).
- Không có test runner, CI hay test sẵn có trong repo (`package.json` chỉ có `start`, `dev`).
- Lựa chọn: **`node:test` + `node:assert` + `fetch` có sẵn của Node 22** → không cài thêm dependency. Đã thêm script `npm test`.

## 3. Tác nhân & phân quyền

| Tác nhân | Xác thực | Quyền |
|---|---|---|
| Quản trị Hub | Cookie `hub_session` (HMAC, `HUB_USERNAME`/`HUB_PASSWORD`) | Toàn bộ `/api/cv/*`, `/api/admin/*`, Hub UI, Swagger |
| Bên thứ 3 / Chrome Extension | `x-api-key` hoặc `?api_key=` | Chỉ `/api/cv/*` |
| Ẩn danh | — | `/api/health`, `/api/auth/*`, `/login.html`, `/style.css` |

## 4. Yêu cầu & khoảng trống (requirement gaps)

Danh sách đầy đủ yêu cầu (54 REQ) ở `qa/coverage-matrix.md`. Các mâu thuẫn tài liệu ↔ mã:

| ID | Mâu thuẫn | Nguồn |
|---|---|---|
| GAP-001 | README ghi "mặc định quét cả 7 nguồn", mã có 8 nền tảng (`SUPPORTED_PLATFORMS`) | `README.md:19`, `src/xray.js:92` |
| GAP-002 | UI báo "API đang mở tự do" khi chưa có key, nhưng server không có chế độ mở (→ BUG-009) | `public/app.js`, `src/server.js:131` |
| GAP-003 | `keyStore.validateClientKey` trả `{valid:true, mode:'open'}` khi chưa có key — server chặn nhờ kiểm `check.client`, nhưng hàm gây hiểu nhầm nếu dùng lại | `src/keyStore.js:74` |
| GAP-004 | PATCH `/api/cv/saved/:id` với `pipeline_status` ngoài enum: bị bỏ qua im lặng, vẫn 200 (Swagger có enum nhưng không nêu lỗi 400) | `src/store.js:185` |
| GAP-005 | DELETE không tìm thấy trả 200 `{ok:false}` trong khi PATCH trả 404 (Swagger chỉ khai báo 200 cho DELETE) | `src/server.js:921-924, 947-949` |
| GAP-006 | Comment `requestLogger` nói "đặt sau express.json()", còn `server.js` cố ý đặt trước (đã sửa comment) | `src/requestLogger.js` |
| GAP-007 | Không có yêu cầu chống SSRF cho `/api/cv/detail` (→ BUG-006) | `src/server.js:734` |
| GAP-008 | Regex che secret khớp nguyên tên trường: không che `access_token`, `refresh_token`, `client_secret`… | `src/requestLogger.js:16` |

## 5. Ưu tiên rủi ro

- **P0**: xác thực/phân quyền, rò rỉ secret trong log, mất dữ liệu CRM (notes/status), crash server, XSS/CSV injection/SSRF.
- **P1**: luồng tìm kiếm chính, ingest, chống trùng, cache, SSE, xuất CSV.
- **P2**: lọc phụ, biên tham số, thông báo lỗi.
- **P3**: hiển thị, sắp xếp phụ.

## 6. Cấp độ kiểm thử

| Cấp | File | Cách chạy |
|---|---|---|
| Unit | `test/unit/core.test.js` (cache, analyzer, xray, auth), `test/unit/persistence.test.js` (store, keyStore, verifier) | Trong process; store/keyStore nạp từ bản sao sandbox |
| API / Integration | `test/api/auth-keys.api.test.js`, `test/api/search-detail.api.test.js`, `test/api/saved-logger.api.test.js` | Spawn `src/server.js` thật trong sandbox, gọi HTTP thật |
| E2E UI | Case thủ công `TC-UI-*` | NOT_RUN |

## 7. Môi trường & dữ liệu tổng hợp

- `test/helpers/sandbox.js` tạo thư mục tạm (`os.tmpdir()/cv-search-qa-*`), chép `src/` + `public/`, symlink `node_modules`, tạo `data/` rỗng; tự xoá sau test.
- Server con chạy với `cwd` = sandbox → **không nạp `.env` thật**; biến môi trường truyền tường minh: `HUB_USERNAME=qa_admin`, `HUB_PASSWORD=qa-Synthetic-Pass-123`, `SESSION_SECRET` 44 ký tự tổng hợp, `SEARCH_PROVIDER=searxng`, `SEARXNG_URL` = mock cục bộ, `VERIFY_LINKS=false`, `SEARCH_MAX_PAGES=1`.
- Mock: SearXNG giả (`/search` trả JSON tổng hợp, `q` chứa `FAILME` → 500); trang đích giả (`/profile`, `/cv.pdf`, 404, 403, trang rao bán tên miền…).
- Dữ liệu ứng viên đều là tên/email/SĐT giả (vd. `nguyenvanan.qa@gmail.com`, `0912345678`).

## 8. Lệnh chạy

```bash
npm test                                   # toàn bộ 97 test
node --test test/unit/core.test.js         # một file
node --test --test-name-pattern="TC-LOG" "test/**/*.test.js"   # theo ID
node --test --test-concurrency=1 --experimental-test-coverage --test-coverage-include='src/**' "test/**/*.test.js"
```

## 9. Tiêu chí vào / ra

- **Vào**: Node ≥ 22, `node_modules` đã cài, cổng ngẫu nhiên trên 127.0.0.1 khả dụng.
- **Ra**: 0 FAIL ở test tự động; mọi lỗi P0/P1 đã vá có regression test, hoặc được ghi OPEN kèm lý do; mọi yêu cầu có case hoặc gap được ghi nhận.

## 10. Giới hạn

- Không có trình duyệt tự động → bản vá UI (BUG-005 phía UI, BUG-008, BUG-009) chỉ được kiểm tĩnh.
- Code coverage chỉ đo được với module chạy trong process test (xem `qa/test-report.md`).
- Bộ đếm giới hạn đăng nhập và cache nằm trong RAM: kiểm trên một process, không kiểm nhiều instance.
