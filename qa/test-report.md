# Test Report — cv-search-api

## 1. Thông tin chung

| Mục | Giá trị |
|---|---|
| Ngày | 2026-12-23 |
| Commit gốc | `76e53db` (`main`, working tree sạch trước khi bắt đầu) |
| Môi trường | macOS Darwin 24.3.0 · Node v22.14.0 · server chạy trong sandbox tạm, cổng ngẫu nhiên trên 127.0.0.1 |
| Dịch vụ ngoài | Toàn bộ được mock cục bộ (SearXNG, trang đích). Không gọi Apify/Brave/Internet |
| Dữ liệu | Chỉ dữ liệu tổng hợp. `data/` thật và các file bí mật không được đọc/ghi (đã kiểm mtime `data/*` không đổi sau khi chạy) |
| Runner | `node:test` có sẵn (không thêm dependency) |

## 2. Phạm vi

11 module backend + Web Hub UI (xem `qa/test-plan.md`). 63 yêu cầu, 157 test case: 146 tự động (141 Node + 5 Python; 145 chạy + 1 skip có chủ đích) và 9 case thủ công/chưa chạy (7 UI, 1 tích hợp SearXNG thật, 1 hiệu năng).

## 3. Baseline (trước khi vá)

Lệnh: `npm test` → **exit 1**

| tests | pass | fail | skipped |
|---|---|---|---|
| 96 | 85 | 10 | 1 |

Phân loại 10 lỗi:

| Case | Phân loại | Kết luận |
|---|---|---|
| TC-AUTH-007, TC-AUTH-U04, TC-LOG-008 | Lỗi sản phẩm | BUG-001 |
| TC-LOG-010 | Lỗi sản phẩm | BUG-002 |
| TC-STORE-U11 | Lỗi sản phẩm | BUG-003 |
| TC-STORE-U12 | Lỗi sản phẩm | BUG-004 |
| TC-STORE-004 | Lỗi sản phẩm | BUG-005 |
| TC-STORE-U05 | Lỗi sản phẩm | BUG-007 |
| TC-LOG-002 | **Lỗi test** | Đếm dòng log có cả health-check lúc khởi động → sửa test chờ đúng dòng ingest |
| TC-STORE-U03 | **Lỗi test** | Dữ liệu tổng hợp thứ 2 vô tình kế thừa email → sửa dữ liệu test |

Sau đó bổ sung TC-LOG-011 (lỗi stream bất đồng bộ); đã xác nhận nó FAIL khi gỡ bản vá BUG-002 (crash `EISDIR`).

## 4. Kết quả cuối (sau khi vá)

Lệnh: `npm test` → **exit 0**

| tests | suites | pass | fail | cancelled | skipped | todo | thời gian |
|---|---|---|---|---|---|---|---|
| 141 | 26 | **140** | **0** | 0 | 1 | 0 | ~9 s |

Service Python: `npm run test:ddgs` → 5 test, **OK** (0.5 s).

Vòng 2 (cùng ngày, theo báo lỗi kèm ảnh chụp của người dùng): thêm TC-SEARCH-015..018 cho BUG-010. Cả 4 FAIL trên `src/server.js` + `src/xray.js` gốc, PASS sau khi sửa.

Vòng 3 (lọc rác, BUG-011): thêm `test/unit/junk-filter.test.js` (TC-JUNK-001..010) và TC-SEARCH-019..020. TC-JUNK-001..010 đều FAIL trên `src/analyzer.js` gốc, PASS sau khi sửa.

Vòng 4 (provider DDGS): thêm `ddgs-service/` (service Python dùng `ddgs` 9.16.1), provider `ddgs` trong `src/xray.js`, `test/api/ddgs-provider.api.test.js` (TC-DDGS-001..005) và `ddgs-service/test_app.py` (TC-DDGS-PY-001..005). Đây là tính năng mới, không phải sửa lỗi, nên không có lần chạy "trước sửa". Thử với mạng thật (TC-INT-002) bị **BLOCKED**: IP máy dev bị DuckDuckGo bắt CAPTCHA (202), Brave 429, Wikipedia 403, Mojeek timeout; SearXNG chạy thử trên cùng máy cũng 0 kết quả với lý do tương tự.

Vòng 5 (chống bị chặn): `src/xray.js` thêm bộ giảm tốc (tối đa 2 truy vấn cùng lúc, nghỉ ngẫu nhiên 1–3 s) cho SearXNG và DDGS, ngắt mạch theo nguồn (CAPTCHA/429/403 → tạm ngưng 15 phút, gấp đôi tới 60 phút; timeout 2 lần liền), nhận diện SearXNG "200 nhưng mọi engine từ chối"; cache mặc định 15 phút → 12 giờ; `SEARCH_MAX_PAGES` mặc định 6 → 3 (cả ô nhập trên Hub và Swagger); `/api/health` có `providers`. Test mới: `test/api/anti-block.api.test.js` (TC-BLOCK-001..005). Đây là tính năng mới nên không có lần chạy "trước sửa".

Vòng 6 (provider Serper.dev): `callSerper` trong `src/xray.js` (POST `https://google.serper.dev/search`, header `X-API-KEY` từ `SERPER_API_KEY`, `gl`/`hl`/`num`/`page`, `after:` theo freshness, hạn mức `SERPER_MONTHLY_LIMIT` đếm trong `data/serper_usage.json`); chuỗi auto: SearXNG → DDGS → Serper → Apify/Brave. Test mới: `test/api/serper-provider.api.test.js` (TC-SERPER-001..006) với Serper giả lập. Chưa gọi Serper thật (TC-INT-003 NOT_RUN).

Vòng 7 (BUG-012, PDF qua Serper ra 0): xử lý link `google.com/goto`, chống trùng giữ token, khớp từ khoá theo chữ đặc trưng, PDF đứng tên là CV. Test mới/cập nhật: TC-SERPER-007..009, TC-JUNK-011, TC-JUNK-009 (đổi kỳ vọng theo luật mới). Kiểm với Serper thật: 10/10 kết quả được giữ (trước: 0/10). Thêm xoay vòng nhiều key Serper (`SERPER_API_KEY=k1,k2,…`, key hết credit/sai tạm khoá `SERPER_KEY_COOLDOWN_HOURS`, lưu `data/serper_keys_state.json`): TC-SERPER-010..011.

Test skip: `TC-DETAIL-006` (chặn SSRF) — `NEEDS_CLARIFICATION`, xem BUG-006.

### Số case theo trạng thái (trên 151 case thiết kế)

| Trạng thái | Số case |
|---|---|
| PASS | 139 |
| FAIL | 0 |
| BLOCKED | 1 (TC-INT-002) |
| SKIPPED | 0 |
| NOT_RUN | 9 (TC-UI-001..007, TC-INT-001, TC-INT-003) |
| NEEDS_CLARIFICATION | 2 (TC-DETAIL-006, TC-PERF-001) |

### Theo module

| Module | PASS | Khác |
|---|---|---|
| Auth | 16 | — |
| Client Keys | 10 | — |
| Health | 1 | — |
| Search | 18 | — |
| Detail | 5 | 1 NEEDS_CLARIFICATION |
| Saved CV / CRM | 22 | — |
| Request Log | 11 | — |
| Cache | 4 | — |
| Analyzer | 5 | — |
| X-Ray | 4 | — |
| Verifier | 4 | — |
| Web Hub UI | — | 7 NOT_RUN |
| Integration (SearXNG thật) | — | 1 NOT_RUN |
| Performance | — | 1 NEEDS_CLARIFICATION |

## 5. Độ phủ

**Độ phủ yêu cầu** (chi tiết: `qa/coverage-matrix.md`)

- 59 yêu cầu testable (1 yêu cầu hiệu năng chưa có SLA).
- Có ít nhất 1 case: **59/59**. Có test tự động: **55/59**. Mọi test tự động PASS: **54/59**.

**Độ phủ mã nguồn** (đo bằng `--experimental-test-coverage`, chỉ với module chạy **trong process test**)

| File | Line % | Branch % | Funcs % |
|---|---|---|---|
| `src/cache.js` | 100.00 | 87.50 | 100.00 |
| `src/analyzer.js` | 90.78 | 67.91 | 82.98 |
| `src/auth.js` | 72.52 | 74.19 | 71.43 |
| `src/xray.js` | 41.06 | 64.00 | 19.64 |
| **Tổng 4 file** | **67.97** | **68.91** | **53.28** |

Giới hạn: `server.js`, `store.js`, `keyStore.js`, `verifier.js`, `requestLogger.js` chạy trong bản sao sandbox hoặc process con nên **không có số đo**, dù có test (xem coverage-matrix). `xray.js` thấp vì các provider Apify/Brave và phần lớn `executeXraySearch` chỉ được chạy gián tiếp qua server con. Con số trên **không** đại diện cho toàn bộ codebase.

## 6. Lỗi

| Bug | Mức độ | Trạng thái |
|---|---|---|
| BUG-001 Cookie hỏng → 500 / sập server khi bật log | Critical | FIXED_VERIFIED |
| BUG-002 Lỗi ghi file log → sập server | High | FIXED_VERIFIED |
| BUG-003 CSV formula injection | High | FIXED_VERIFIED |
| BUG-004 `\r` làm vỡ dòng CSV | Low | FIXED_VERIFIED |
| BUG-005 Ingest `javascript:` URL → stored XSS | High | FIXED_VERIFIED (server) · PATCHED_UNVERIFIED (UI) |
| BUG-006 SSRF qua `/api/cv/detail` | High | **OPEN** — cần quyết định chính sách |
| BUG-007 `sort=experience` với 0 năm | Low | FIXED_VERIFIED |
| BUG-008 Open redirect `next=/\evil` | Medium | PATCHED_UNVERIFIED |
| BUG-009 UI báo sai "API đang mở tự do" | Low | PATCHED_UNVERIFIED |
| BUG-010 0 kết quả không rõ lý do; "fetch failed" | Medium | FIXED_VERIFIED (server) · PATCHED_UNVERIFIED (UI) |
| BUG-011 Search giữ rác, loại oan CV ngoài IT | High | FIXED_VERIFIED |
| BUG-012 PDF qua Serper ra 0 (link google.com/goto) | High | FIXED_VERIFIED |

Chi tiết tái hiện, nguyên nhân, bản vá: `qa/bug-report.md`.

## 7. Thay đổi

**Mã sản phẩm**

| File | Thay đổi | Bug |
|---|---|---|
| `src/auth.js` | `readCookie`: try/catch quanh `decodeURIComponent` | BUG-001 |
| `src/requestLogger.js` | `getStream` bắt lỗi + listener `error` + fallback console; tách `writeEntry` bọc try/catch; sửa comment | BUG-001, BUG-002 |
| `src/store.js` | `csvCell` chống formula injection, xử lý `\r`; sort experience dùng `??` | BUG-003, 004, 007 |
| `src/server.js` | Ingest chỉ nhận `url`/`source_url` http(s); gom lọc vào `rejectReason()`, thêm `filter_reasons` + log lý do; lý do `not_person`, `keyword_matched`, lọc tổ chức cho `linkedin_profile` | BUG-005, BUG-010, BUG-011 |
| `src/xray.js`, `src/server.js` (vòng 6) | Provider `serper`, hạn mức tháng, log SSE `Serper: n truy vấn`; `.gitignore` thêm `data/serper_usage.json` | Tính năng |
| `src/server.js`, `src/store.js`, `src/xray.js`, `src/swagger.js` (vòng 8) | API GET mới `/api/cv/providers`, `/api/cv/options`, `/api/cv/saved/stats`, `/api/cv/saved/:id` (`getProvidersInfo`, `getStats`, `getById`); Swagger cập nhật theo mã (nguồn tìm kiếm, xác thực, tham số search-stream, schema kết quả/ứng viên) | Tính năng |
| `src/xray.js` (vòng 5) | `createThrottle`, ngắt mạch theo nguồn, phát hiện SearXNG bị chặn, cache 12 giờ, `getProviderStatus` | Tính năng |
| `src/server.js`, `src/swagger.js`, `public/index.html`, `public/app.js` (vòng 5) | `DEFAULT_MAX_PAGES` 3; `/api/health.providers`; ô "số trang" mặc định 3 | Tính năng |
| `src/xray.js` (vòng 4) | Provider `ddgs` (`callDdgs`), `SEARCH_PROVIDER=ddgs`, chuỗi auto SearXNG → DDGS → Apify/Brave, `DDGS_ENABLED` | Tính năng |
| `ddgs-service/` | `app.py`, `requirements.txt` (ddgs==9.16.1), `Dockerfile`, `test_app.py` | Tính năng |
| `docker-compose.yml`, `ecosystem.config.js`, `searxng/settings.yml`, `README.md`, `.gitignore` | Service `ddgs` (Docker/PM2), bật yandex + mojeek trong SearXNG, tài liệu provider, bỏ qua `.venv` | Tính năng |
| `src/analyzer.js` | Nhận diện CV/JD/tài liệu học mới, `is_non_candidate`, khớp từ khoá nguyên từ, `sanitizeName` loại chức danh ngoài IT | BUG-011 |
| `src/xray.js` | Thông báo lỗi kết nối / timeout SearXNG rõ ràng | BUG-010 |
| `public/app.js` | `safeUrl()` cho mọi href ứng viên + nút modal; sửa thông báo Client Keys; gợi ý lý do khi 0 kết quả; gợi ý cho `not_person` | BUG-005, 009, 010, 011 |
| `public/login.html` | `safeNext` chặn `/\` | BUG-008 |
| `package.json` | Thêm script `"test"` (không thêm dependency) | — |

**Mới thêm**: `test/helpers/sandbox.js`, `test/unit/core.test.js`, `test/unit/persistence.test.js`, `test/api/auth-keys.api.test.js`, `test/api/search-detail.api.test.js`, `test/api/saved-logger.api.test.js`, `test/unit/junk-filter.test.js`, `test/api/serper-provider.api.test.js`, `test/api/info-endpoints.api.test.js`, `qa/*`.

Chưa commit / push.

## 8. Bằng chứng kiểm thử lại

- Mọi bug FIXED_VERIFIED có regression test đã FAIL ở baseline (hoặc khi gỡ bản vá) và PASS sau khi vá (mục 3–4).
- Đã chạy probe trên mã gốc để xác nhận BUG-001 cũng làm trang Hub trả 500.
- Toàn bộ suite chạy lại sau bản vá cuối (vòng 8): 140 pass / 0 fail / 1 skip; `npm run test:ddgs`: 5/5 OK.
- Image Docker `ddgs` build được, `/health` trả ok. Cấu hình SearXNG mới nạp được trong container thử (yandex, mojeek được bật).

## 9. Rủi ro còn lại

1. **SSRF (BUG-006)** còn mở: ai có client key có thể khiến server tải URL nội bộ.
2. Bản vá UI chưa được kiểm bằng trình duyệt (BUG-005 phía UI, BUG-008, BUG-009, BUG-010 phía UI).
7. Bộ lọc rác (BUG-011) dựa trên từ khoá trong tiêu đề/snippet: chưa kiểm với kết quả tìm kiếm thật; có thể còn lọt rác dạng mới hoặc loại oan CV có snippet ngắn. Nên xem `filter_reasons` sau vài lượt tìm thật.
3. Chưa kiểm với SearXNG/DDGS/Apify/Brave có kết quả thật (IP máy dev bị chặn, xem TC-INT-002); parser kết quả Apify/Brave không có test.
4. Che secret trong log chỉ khớp đúng tên trường (GAP-008).
5. `validateClientKey` ghi file JSON đồng bộ ở mỗi request; giới hạn đăng nhập/cache nằm trong RAM (mất khi restart, không chia sẻ nếu chạy nhiều instance — hiện PM2 để 1 instance).
6. Chưa có SLA hiệu năng. Bộ giảm tốc làm một lượt tìm chậm hơn (8 nguồn × 3 trang ≈ 24 truy vấn × ~2 s / 2 luồng ≈ 25–50 s nếu không có cache).
8. Giảm tốc và trạng thái tạm ngưng nằm trong RAM của một process: chạy nhiều instance thì mỗi instance tự đếm riêng (PM2 hiện để 1 instance). Nếu `.env` đang đặt `SEARCH_CACHE_TTL_MS` hoặc `SEARCH_MAX_PAGES`, giá trị trong `.env` vẫn được ưu tiên hơn mặc định mới.

## 10. Khuyến nghị phát hành

Các lỗi gây sập server (BUG-001, BUG-002) và CSV injection / stored XSS phía server đã được vá và có regression test. **Chưa khuyến nghị coi là sẵn sàng phát hành hoàn toàn** khi BUG-006 (SSRF, P0) vẫn mở và các case UI chưa chạy. Đề xuất: quyết định chính sách SSRF → vá → chạy TC-UI-001..006 thủ công trên trình duyệt trước khi deploy.

## 11. Lệnh chạy lại

```bash
npm test
npm run test:ddgs   # cần ddgs-service/.venv (xem README)
node --test --test-name-pattern="TC-AUTH-007|TC-AUTH-U04|TC-LOG-008|TC-LOG-010|TC-LOG-011|TC-STORE-004|TC-STORE-U05|TC-STORE-U11|TC-STORE-U12" "test/**/*.test.js"
node --test --test-concurrency=1 --experimental-test-coverage --test-coverage-include='src/**' "test/**/*.test.js"
```
