# Coverage Matrix — cv-search-api

| Requirement ID | Source path/section | Rule | Risk | Case IDs | Automated IDs | Execution status | Gap |
|---|---|---|---|---|---|---|---|
| REQ-AUTH-001 | src/auth.js:71, src/server.js:88 | Đăng nhập đúng tạo cookie phiên HMAC, HttpOnly, SameSite=Lax (Secure sau HTTPS) | Cao | TC-AUTH-001, TC-AUTH-004, TC-AUTH-U06 | TC-AUTH-001, TC-AUTH-004, TC-AUTH-U06 | PASS | — |
| REQ-AUTH-002 | src/auth.js:95 | Sai thông tin → 401, không tạo phiên | Cao | TC-AUTH-002, TC-AUTH-003 | TC-AUTH-002, TC-AUTH-003 | PASS | — |
| REQ-AUTH-003 | src/auth.js:10-11,90 | Tối đa 10 lần sai / 15 phút / IP → 429 | Trung bình | TC-AUTH-009 | TC-AUTH-009 | PASS | — |
| REQ-AUTH-004 | src/auth.js:51-64 | Token sai chữ ký / hết hạn / đổi username → không hợp lệ | Cao | TC-AUTH-008, TC-AUTH-U01, TC-AUTH-U02, TC-AUTH-U03 | TC-AUTH-008, TC-AUTH-U01, TC-AUTH-U02, TC-AUTH-U03 | PASS | — |
| REQ-AUTH-005 | src/auth.js:78 | Logout xoá cookie | Thấp | TC-AUTH-005 | TC-AUTH-005 | PASS | — |
| REQ-AUTH-006 | src/server.js:106-111 | Ngoài /api/ (Hub, Swagger) cần đăng nhập, trừ login.html/style.css/favicon | Cao | TC-AUTH-006 | TC-AUTH-006 | PASS | — |
| REQ-AUTH-007 | (suy ra) src/auth.js:41 | Cookie dị dạng không được gây 500/crash | Cao | TC-AUTH-007, TC-AUTH-U04 | TC-AUTH-007, TC-AUTH-U04 | PASS | — |
| REQ-AUTH-008 | src/auth.js:16-24, src/server.js:953 | Thiếu cấu hình / SESSION_SECRET < 32 → login 503, cảnh báo khi khởi động | Trung bình | TC-AUTH-010, TC-AUTH-U05 | TC-AUTH-010, TC-AUTH-U05 | PASS | — |
| REQ-KEY-001 | src/server.js:130-144 | /api/cv/* cần phiên Hub hoặc key hợp lệ (header / ?api_key); không có chế độ mở | Cao | TC-KEY-001, TC-KEY-002, TC-KEY-003, TC-SEARCH-003, TC-STORE-010 | TC-KEY-001, TC-KEY-002, TC-KEY-003, TC-SEARCH-003, TC-STORE-010 | PASS | — |
| REQ-KEY-002 | src/keyStore.js:55,72 | Key bị khoá / xoá không dùng được | Cao | TC-KEY-004, TC-KEY-U02 | TC-KEY-004, TC-KEY-U02 | PASS | — |
| REQ-KEY-003 | src/server.js:927-949 | /api/admin/* chỉ cho phiên Hub | Cao | TC-KEY-005 | TC-KEY-005 | PASS | — |
| REQ-KEY-004 | src/keyStore.js:38-70 | Tạo/khoá/xoá key; id lạ → 404 / ok:false | Trung bình | TC-KEY-006, TC-KEY-U01, TC-KEY-U03 | TC-KEY-006, TC-KEY-U01, TC-KEY-U03 | PASS | — |
| REQ-KEY-005 | src/keyStore.js:77-78 | Đếm requestsCount, lastUsedAt | Thấp | TC-KEY-007 | TC-KEY-007 | PASS | — |
| REQ-HEALTH-001 | src/server.js:221 | Health công khai, không lộ bí mật | Thấp | TC-HEALTH-001 | TC-HEALTH-001 | PASS | — |
| REQ-SEARCH-001 | src/server.js:265-274 | Thiếu q / platforms rỗng → 400 | Trung bình | TC-SEARCH-001, TC-SEARCH-002 | TC-SEARCH-001, TC-SEARCH-002 | PASS | — |
| REQ-SEARCH-002 | src/server.js:365-412 | Lọc nguồn, HR, đã có việc, relevance 0, level, contact, pdf, min_score; xếp hạng | Cao | TC-SEARCH-004, TC-SEARCH-005, TC-SEARCH-011, TC-INT-001 | TC-SEARCH-004, TC-SEARCH-005, TC-SEARCH-011 | NOT_RUN, PASS | — |
| REQ-SEARCH-003 | src/server.js:282,314-337 | limit kẹp 1..10000; next_cursor/has_more | Trung bình | TC-SEARCH-006, TC-SEARCH-007 | TC-SEARCH-006, TC-SEARCH-007 | PASS | — |
| REQ-SEARCH-004 | src/xray.js:663-683, src/server.js:927 | Cache TTL theo query; nocache; admin xoá cache | Trung bình | TC-SEARCH-008 | TC-SEARCH-008 | PASS | — |
| REQ-SEARCH-005 | src/server.js:372,402,452; src/store.js:204-231 | save=true lưu kho; only_new bỏ người đã thấy | Trung bình | TC-SEARCH-009, TC-STORE-U08 | TC-SEARCH-009, TC-STORE-U08 | PASS | — |
| REQ-SEARCH-006 | src/xray.js:684-686 | Lỗi nhà cung cấp không làm 500, trả errors | Trung bình | TC-SEARCH-010 | TC-SEARCH-010 | PASS | — |
| REQ-SEARCH-007 | src/server.js:486-724 | SSE: log/batch/done; thiếu q → 400 | Trung bình | TC-SEARCH-012, TC-SEARCH-013, TC-UI-005 | TC-SEARCH-012, TC-SEARCH-013 | NOT_RUN, PASS | — |
| REQ-SEARCH-008 | src/server.js:235-260 | preview-query trả query theo nền tảng | Thấp | TC-SEARCH-014 | TC-SEARCH-014 | PASS | — |
| REQ-SEARCH-009 | (yêu cầu người dùng 2026-12-23) src/server.js rejectReason | Mỗi kết quả bị loại được đếm theo lý do (filter_reasons, log SSE, gợi ý UI) | Trung bình | TC-SEARCH-015, TC-SEARCH-016, TC-SEARCH-017, TC-UI-007 | TC-SEARCH-015, TC-SEARCH-016, TC-SEARCH-017 | NOT_RUN, PASS | Phần gợi ý UI chưa chạy trình duyệt |
| REQ-SEARCH-010 | (yêu cầu người dùng 2026-12-23) src/xray.js fetchSearXNGPage | Lỗi kết nối SearXNG nêu rõ địa chỉ, nguyên nhân, cách khắc phục | Trung bình | TC-SEARCH-018 | TC-SEARCH-018 | PASS | — |
| REQ-DETAIL-001 | src/server.js:728-731 | url bắt buộc http(s) | Trung bình | TC-DETAIL-001 | TC-DETAIL-001 | PASS | — |
| REQ-DETAIL-002 | src/server.js:758-816 | Đọc HTML/PDF, trích thông tin | Trung bình | TC-DETAIL-002, TC-DETAIL-004 | TC-DETAIL-002, TC-DETAIL-004 | PASS | — |
| REQ-DETAIL-003 | src/server.js:746-756,817-825 | Trang lỗi / không kết nối → fetched=false, không 500 | Thấp | TC-DETAIL-003, TC-DETAIL-005 | TC-DETAIL-003, TC-DETAIL-005 | PASS | — |
| REQ-DETAIL-004 | (chưa có yêu cầu) src/server.js:734 | Chặn SSRF tới địa chỉ nội bộ | Cao | TC-DETAIL-006 | TC-DETAIL-006 | NEEDS_CLARIFICATION | Chưa có yêu cầu; BUG-006 OPEN |
| REQ-STORE-001 | src/server.js:829-843 | Ingest: mảng / {items} / object; cần url\|source_url | Cao | TC-STORE-001, TC-STORE-002 | TC-STORE-001, TC-STORE-002 | PASS | — |
| REQ-STORE-002 | src/store.js:47-86 | Upsert chống trùng theo URL chuẩn hoá; giữ notes/status | Cao | TC-STORE-003, TC-STORE-U01, TC-STORE-U02, TC-STORE-U09 | TC-STORE-003, TC-STORE-U01, TC-STORE-U02, TC-STORE-U09 | PASS | — |
| REQ-STORE-003 | src/store.js:88-177 | Tìm không dấu, lọc, sắp xếp, phân trang | Trung bình | TC-STORE-005, TC-STORE-U03, TC-STORE-U04, TC-STORE-U05 | TC-STORE-005, TC-STORE-U03, TC-STORE-U04, TC-STORE-U05 | PASS | — |
| REQ-STORE-004 | src/store.js:179-194, swagger.js:272 | PATCH status theo enum, notes ≤ 2000; id lạ 404 | Trung bình | TC-STORE-006, TC-STORE-U06 | TC-STORE-006, TC-STORE-U06 | PASS | — |
| REQ-STORE-005 | src/store.js:196, src/server.js:921 | DELETE ứng viên | Trung bình | TC-STORE-007, TC-STORE-U07 | TC-STORE-007, TC-STORE-U07 | PASS | — |
| REQ-STORE-006 | src/store.js:233-279, src/server.js:883 | Xuất CSV UTF-8 BOM, escape đúng | Trung bình | TC-STORE-008, TC-STORE-U10, TC-STORE-U12, TC-UI-006 | TC-STORE-008, TC-STORE-U10, TC-STORE-U12 | NOT_RUN, PASS | — |
| REQ-STORE-007 | (suy ra, bảo mật) src/server.js:833 | Chỉ lưu URL http(s) (chống stored XSS ở Hub) | Cao | TC-STORE-004 | TC-STORE-004 | PASS | — |
| REQ-STORE-008 | src/server.js:75-85 | JSON hỏng → 400 JSON; > 5mb → 413 JSON | Thấp | TC-STORE-009 | TC-STORE-009 | PASS | — |
| REQ-STORE-009 | (suy ra, OWASP CSV Injection) src/store.js:233 | Ô CSV không được chạy như công thức | Cao | TC-STORE-U11 | TC-STORE-U11 | PASS | — |
| REQ-LOG-001 | src/requestLogger.js:3-9,18 | Mặc định tắt; chỉ ghi /api/* | Thấp | TC-LOG-001, TC-LOG-007 | TC-LOG-001, TC-LOG-007 | PASS | — |
| REQ-LOG-002 | src/requestLogger.js:9,16 | Che key/password/token; không ghi body đăng nhập | Cao | TC-LOG-002, TC-LOG-003 | TC-LOG-002, TC-LOG-003 | PASS | — |
| REQ-LOG-003 | src/requestLogger.js:5,124-126 | scope client bỏ lời gọi Hub; all ghi hết; ghi status/error | Trung bình | TC-LOG-004, TC-LOG-006, TC-LOG-009 | TC-LOG-004, TC-LOG-006, TC-LOG-009 | PASS | — |
| REQ-LOG-004 | src/requestLogger.js:7 | Cắt body theo REQUEST_LOG_MAX_BODY | Thấp | TC-LOG-005 | TC-LOG-005 | PASS | — |
| REQ-LOG-005 | (suy ra, độ bền) src/requestLogger.js | Lỗi khi ghi log không được làm sập server | Cao | TC-LOG-008, TC-LOG-010, TC-LOG-011 | TC-LOG-008, TC-LOG-010, TC-LOG-011 | PASS | — |
| REQ-CACHE-001 | src/cache.js | TTL + LRU + thống kê + clear | Thấp | TC-CACHE-001, TC-CACHE-002, TC-CACHE-003, TC-CACHE-004 | TC-CACHE-001, TC-CACHE-002, TC-CACHE-003, TC-CACHE-004 | PASS | — |
| REQ-ANL-001 | src/analyzer.js:544-741 | Trích tên, liên hệ, kinh nghiệm, PDF, điểm 0–100 | Trung bình | TC-ANL-001, TC-ANL-004, TC-ANL-005 | TC-ANL-001, TC-ANL-004, TC-ANL-005 | PASS | — |
| REQ-ANL-002 | src/analyzer.js:123-197,668 | Nhận diện bài HR, chặn điểm | Trung bình | TC-ANL-002 | TC-ANL-002 | PASS | — |
| REQ-ANL-003 | src/analyzer.js:640-653 | Relevance theo từ khoá | Trung bình | TC-ANL-003 | TC-ANL-003 | PASS | — |
| REQ-ANL-004 | (yêu cầu người dùng 2026-12-23) src/analyzer.js looksLikeCvDocument, looksLikeNonCandidate, keywordAlternatives; src/server.js rejectReason | Không giữ JD, tài liệu học, bài viết, quảng cáo, repo tài liệu; không loại oan CV ngoài IT; từ khoá khớp nguyên từ, đủ mọi chữ | Cao | TC-SEARCH-019, TC-SEARCH-020, TC-JUNK-001, TC-JUNK-002, TC-JUNK-003, TC-JUNK-004, TC-JUNK-005, TC-JUNK-006, TC-JUNK-007, TC-JUNK-008, TC-JUNK-009, TC-JUNK-010, TC-JUNK-011 | TC-SEARCH-019, TC-SEARCH-020, TC-JUNK-001, TC-JUNK-002, TC-JUNK-003, TC-JUNK-004, TC-JUNK-005, TC-JUNK-006, TC-JUNK-007, TC-JUNK-008, TC-JUNK-009, TC-JUNK-010, TC-JUNK-011 | PASS | — |
| REQ-XRAY-004 | (yêu cầu người dùng 2026-12-23) ddgs-service/app.py; src/xray.js callDdgs, providerChain | Provider DDGS miễn phí qua service Python chạy kèm; auto: SearXNG → DDGS → Apify/Brave; lỗi rõ ràng | Trung bình | TC-DDGS-001, TC-DDGS-002, TC-DDGS-003, TC-DDGS-004, TC-DDGS-005, TC-DDGS-PY-001, TC-DDGS-PY-002, TC-DDGS-PY-003, TC-DDGS-PY-004, TC-DDGS-PY-005, TC-INT-002 | TC-DDGS-001, TC-DDGS-002, TC-DDGS-003, TC-DDGS-004, TC-DDGS-005, TC-DDGS-PY-001, TC-DDGS-PY-002, TC-DDGS-PY-003, TC-DDGS-PY-004, TC-DDGS-PY-005 | BLOCKED, PASS | Chưa có kết quả thật: IP máy dev bị chặn (TC-INT-002 BLOCKED) |
| REQ-XRAY-005 | (yêu cầu người dùng 2026-12-23) src/xray.js createThrottle, breaker; src/server.js DEFAULT_MAX_PAGES | Chống bị chặn: giới hạn đồng thời + khoảng nghỉ, tạm ngưng nguồn bị CAPTCHA/429, cache 12 giờ, 3 trang/lượt | Cao | TC-BLOCK-001, TC-BLOCK-002, TC-BLOCK-003, TC-BLOCK-004, TC-BLOCK-005 | TC-BLOCK-001, TC-BLOCK-002, TC-BLOCK-003, TC-BLOCK-004, TC-BLOCK-005 | PASS | Hiệu quả thực tế (bớt bị chặn bao nhiêu) chưa đo được với engine thật; cache 12 giờ chưa có test riêng |
| REQ-XRAY-006 | (yêu cầu người dùng 2026-12-24) src/xray.js callSerper | Provider Serper.dev (Google JSON API): key từ .env (nhiều key, tự chuyển khi hết credit), hạn mức tháng, đứng trước Apify/Brave trong auto | Trung bình | TC-SERPER-001, TC-SERPER-002, TC-SERPER-003, TC-SERPER-004, TC-SERPER-005, TC-SERPER-006, TC-SERPER-007, TC-SERPER-008, TC-SERPER-009, TC-SERPER-010, TC-SERPER-011, TC-INT-003 | TC-SERPER-001, TC-SERPER-002, TC-SERPER-003, TC-SERPER-004, TC-SERPER-005, TC-SERPER-006, TC-SERPER-007, TC-SERPER-008, TC-SERPER-009, TC-SERPER-010, TC-SERPER-011 | NOT_RUN, PASS | Chưa gọi Serper thật (TC-INT-003 NOT_RUN — không dùng key/credit của người dùng khi test) |
| REQ-API-001 | (yêu cầu người dùng 2026-12-24) src/server.js /api/cv/providers, /api/cv/options | API đọc trạng thái nguồn & giá trị tham số; cần xác thực; không lộ API key | Cao | TC-INFO-001, TC-INFO-002, TC-INFO-003 | TC-INFO-001, TC-INFO-002, TC-INFO-003 | PASS | — |
| REQ-API-002 | (yêu cầu người dùng 2026-12-24) src/store.js getStats/getById | Thống kê kho & xem 1 ứng viên theo id | Trung bình | TC-INFO-004, TC-INFO-005 | TC-INFO-004, TC-INFO-005 | PASS | — |
| REQ-API-003 | src/swagger.js | Tài liệu OpenAPI khớp route và tham số thực tế | Thấp | TC-INFO-006 | TC-INFO-006 | PASS | Chưa kiểm schema từng field bằng validator OpenAPI |
| REQ-XRAY-001 | src/xray.js:199-257 | Query X-Ray theo nền tảng, exclude, mode | Trung bình | TC-XRAY-001, TC-XRAY-002 | TC-XRAY-001, TC-XRAY-002 | PASS | — |
| REQ-XRAY-002 | src/xray.js:121-131 | Lọc trang cá nhân | Thấp | TC-XRAY-003 | TC-XRAY-003 | PASS | — |
| REQ-XRAY-003 | src/xray.js:29-33 | Mốc freshness | Thấp | TC-XRAY-004 | TC-XRAY-004 | PASS | — |
| REQ-VER-001 | src/verifier.js:168-176 | Host cần đăng nhập / URL hỏng | Thấp | TC-VER-001, TC-VER-002 | TC-VER-001, TC-VER-002 | PASS | — |
| REQ-VER-002 | src/verifier.js:178-231 | Phân loại link & giữ/bỏ | Trung bình | TC-VER-003, TC-VER-004 | TC-VER-003, TC-VER-004 | PASS | — |
| REQ-UI-001 | public/login.html, public/app.js:1-10 | Luồng đăng nhập Hub | Trung bình | TC-UI-001 | — | NOT_RUN | Chưa chạy trình duyệt |
| REQ-UI-002 | public/login.html:40-44 | next chỉ là đường dẫn cùng site | Trung bình | TC-UI-002 | — | NOT_RUN | Chưa chạy trình duyệt (logic đã kiểm bằng node) |
| REQ-UI-003 | public/app.js (href) | Link ứng viên chỉ http(s) | Cao | TC-UI-003 | — | NOT_RUN | Chưa chạy trình duyệt; phía server đã có test |
| REQ-UI-004 | public/app.js:494 | Thông báo đúng với chính sách xác thực | Thấp | TC-UI-004 | — | NOT_RUN | Chưa chạy trình duyệt |
| REQ-PERF-001 | — | SLA hiệu năng (chưa có) | — | TC-PERF-001 | — | NEEDS_CLARIFICATION | Chưa có SLA |

## Tổng hợp độ phủ yêu cầu

- Yêu cầu xác định được: **60**; trong đó testable (đã có tiêu chí kiểm): **59** (loại REQ-PERF-001 vì chưa có SLA).
- Design coverage (yêu cầu testable có ≥1 case): **59/59**.
- Yêu cầu có test tự động: **55/59** (REQ-UI-001..004 chỉ có case thủ công, chưa chạy).
- Yêu cầu mà mọi test tự động đều PASS: **54/59** (REQ-DETAIL-004 có test tự động nhưng SKIP → NEEDS_CLARIFICATION).
- Đây là độ phủ **yêu cầu**, không phải độ phủ **mã nguồn** (code coverage xem qa/test-report.md).
