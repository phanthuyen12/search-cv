# Bug Report — cv-search-api

Ngày: 2026-12-23 · Môi trường: macOS (Darwin 24.3.0), Node v22.14.0, server chạy trong sandbox tạm, dịch vụ ngoài được mock.
Số dòng trích dẫn theo commit gốc `76e53db` (trước khi vá).

| Bug | Mức độ | Ưu tiên | Trạng thái | Tóm tắt |
|---|---|---|---|---|
| BUG-001 | Critical | P0 | FIXED_VERIFIED | Cookie `%` hỏng → 500, và **sập cả server** khi bật REQUEST_LOG |
| BUG-002 | High | P0 | FIXED_VERIFIED | Không ghi được file log → **sập server** |
| BUG-003 | High | P0 | FIXED_VERIFIED | Xuất CSV bị CSV/formula injection |
| BUG-004 | Low | P3 | FIXED_VERIFIED | Ký tự `\r` đơn lẻ làm vỡ dòng CSV |
| BUG-005 | High | P0 | FIXED_VERIFIED (server) / PATCHED_UNVERIFIED (UI) | Ingest nhận URL `javascript:` → stored XSS trên Hub |
| BUG-006 | High | P0 | OPEN (cần quyết định) | SSRF qua `/api/cv/detail` |
| BUG-007 | Low | P3 | FIXED_VERIFIED | `sort=experience` coi 0 năm như chưa rõ |
| BUG-008 | Medium | P1 | PATCHED_UNVERIFIED | Open redirect sau đăng nhập qua `next=/\evil` |
| BUG-009 | Low | P3 | PATCHED_UNVERIFIED | UI báo sai "API đang mở tự do" |
| BUG-010 | Medium | P1 | FIXED_VERIFIED (server) / PATCHED_UNVERIFIED (UI) | Tìm kiếm ra 0 kết quả mà không cho biết lý do; lỗi SearXNG chỉ hiện "fetch failed" |
| BUG-011 | High | P1 | FIXED_VERIFIED | API search giữ rác (JD, slide, ebook, bài báo, quảng cáo, repo tài liệu, khớp từ khoá bừa) và loại oan CV ngoài ngành IT |
| BUG-012 | High | P1 | FIXED_VERIFIED | Tìm PDF qua Serper ra 0 kết quả dù Google có CV: link google.com/goto bị loại "sai nguồn" và bị gộp làm một; khớp từ khoá quá chặt; CV đứng tên bị loại |

---

## BUG-001 — Cookie mã hoá `%` hỏng gây 500 và sập server

- **Case liên quan**: TC-AUTH-007, TC-AUTH-U04, TC-LOG-008
- **Mức độ / Ưu tiên**: Critical / P0 (một request ẩn danh duy nhất làm sập dịch vụ khi `REQUEST_LOG=true`)
- **Tái hiện**:
  1. Khởi động server với `REQUEST_LOG=true`.
  2. `curl -H 'Cookie: hub_session=%E0%A4%A' http://127.0.0.1:<port>/api/health`
- **Kỳ vọng**: Cookie hỏng bị coi như chưa đăng nhập; API trả 401/200 bình thường.
- **Thực tế**: Khi tắt log: `/api/cv/*` trả **500** (HTML của Express), trang Hub cũng 500. Khi bật log: **process thoát**:
  ```
  src/auth.js:46  return decodeURIComponent(part.slice(idx + 1).trim());
  URIError: URI malformed
      at readCookie (src/auth.js:46:52)
      at Object.getSession (src/auth.js:53:17)
      at ServerResponse.<anonymous> (src/requestLogger.js:88:37)
  ```
- **Nguyên nhân**: `readCookie` gọi `decodeURIComponent` không có try/catch. Trong middleware, Express bắt được lỗi (→ 500); trong handler `res.on('finish')` của logger thì lỗi nằm ngoài Express → uncaught exception → crash.
- **Bản vá**: `src/auth.js` — bọc `decodeURIComponent` trong try/catch, trả `''` khi hỏng. Thêm lớp phòng thủ: `src/requestLogger.js` bọc toàn bộ phần ghi log trong try/catch.
- **Regression**: `node --test --test-name-pattern="TC-AUTH-007|TC-AUTH-U04|TC-LOG-008" "test/**/*.test.js"` → PASS.

## BUG-002 — Lỗi ghi file log làm sập server

- **Case liên quan**: TC-LOG-010, TC-LOG-011
- **Mức độ / Ưu tiên**: High / P0
- **Tái hiện**:
  1. `REQUEST_LOG=true REQUEST_LOG_FILE=src/server.js/api.log` (thư mục cha là file) **hoặc** `REQUEST_LOG_FILE=src` (đường dẫn là thư mục), hoặc thư mục log không có quyền ghi / đầy đĩa.
  2. Gọi bất kỳ `/api/*`.
- **Kỳ vọng**: Request vẫn được phục vụ; log chuyển sang console và có cảnh báo.
- **Thực tế**: `fs.mkdirSync` ném `ENOTDIR` đồng bộ trong handler `finish`, hoặc `WriteStream` phát sự kiện `error` (`EISDIR`/`EACCES`) không có listener → **process crash**. Client nhận lỗi kết nối.
- **Nguyên nhân**: `getStream()` không bắt lỗi và không gắn `stream.on('error')`.
- **Bản vá**: `src/requestLogger.js` — `getStream()` bắt lỗi mkdir/open, gắn listener `error`, nhớ `failedPath` để không thử lại mỗi request, fallback ra console kèm thông báo `Không ghi được file log …`; tách phần ghi thành `writeEntry()` được bọc try/catch.
- **Regression**: TC-LOG-010, TC-LOG-011 → PASS. Đã xác nhận TC-LOG-011 **FAIL khi gỡ bản vá** (crash `EISDIR`) và PASS khi có bản vá.

## BUG-003 — CSV/Formula injection khi xuất CSV

- **Case liên quan**: TC-STORE-U11 (và TC-UI-006 thủ công)
- **Mức độ / Ưu tiên**: High / P0 — tên/tiêu đề/ghi chú đến từ web hoặc từ bên thứ 3 qua `/api/cv/ingest`, rồi được nhà tuyển dụng mở bằng Excel.
- **Tái hiện**: Ingest `{ "url": "https://x.dev/a", "title": "=HYPERLINK(\"http://evil.test\",\"Bấm\")" }` → `GET /api/cv/saved/export`.
- **Kỳ vọng**: Ô bắt đầu bằng `= + - @` (hoặc tab/CR) được vô hiệu hoá (OWASP: thêm `'` ở đầu).
- **Thực tế**: Dòng CSV chứa nguyên văn `"=HYPERLINK(""http://evil.test"",""x"")"`, `"+SUM(1,1)"`, `-2+3`, `@cmd` → Excel thực thi như công thức.
- **Bản vá**: `src/store.js` `csvCell()` — với giá trị kiểu chuỗi bắt đầu bằng `= + - @ \t \r` thì thêm `'` ở đầu. Giá trị số (Score, Exp) giữ nguyên.
- **Ảnh hưởng hành vi**: SĐT dạng `+84…` (nếu có) sẽ hiển thị là text trong Excel — đúng mục đích.
- **Regression**: TC-STORE-U11 → PASS.

## BUG-004 — Ký tự `\r` đơn lẻ làm vỡ dòng CSV

- **Case**: TC-STORE-U12 · Low / P3
- **Thực tế**: `csvCell` chỉ thay `\r?\n`; `\r` đứng riêng giữ nguyên, không bọc nháy → một số trình đọc tách thành dòng mới.
- **Bản vá**: `src/store.js` — thay `\r\n`, `\r`, `\n` bằng khoảng trắng.
- **Regression**: TC-STORE-U12 → PASS.

## BUG-005 — Ingest nhận URL `javascript:` → stored XSS trên Hub

- **Case**: TC-STORE-004 (tự động), TC-UI-003 (thủ công)
- **Mức độ / Ưu tiên**: High / P0 — bất kỳ ai có một client key (vd. extension) có thể lưu link mà khi quản trị viên bấm trên Hub sẽ chạy JS trong phiên Hub (đọc/sửa toàn bộ CRM, tạo key mới).
- **Tái hiện**: `POST /api/cv/ingest` với `{"url":"javascript:alert(document.cookie)","title":"CV"}` → 200, được lưu. Hub render `<a href="javascript:alert(document.cookie)">` (`esc()` chỉ escape HTML, không kiểm scheme).
- **Kỳ vọng**: Chỉ chấp nhận URL `http(s)://` (giống ràng buộc đã có ở `/api/cv/detail`).
- **Bản vá**:
  - `src/server.js` (ingest): chỉ giữ item có `url`/`source_url` bắt đầu bằng `http(s)://`; nếu không còn item nào → 400 với thông báo nêu rõ.
  - `public/app.js`: thêm `safeUrl()` cho mọi `href` của ứng viên (4 chỗ) và nút "Mở link gốc" trong modal → bảo vệ cả dữ liệu cũ đã lưu.
- **Thay đổi hợp đồng**: item có URL không phải http(s) giờ bị loại (trước đây được lưu). Item hợp lệ trong cùng lô vẫn được lưu.
- **Regression**: TC-STORE-004 → PASS. Phần UI: `node --check public/app.js` OK; chưa chạy trình duyệt → PATCHED_UNVERIFIED.

## BUG-006 — SSRF qua `/api/cv/detail` (OPEN)

- **Case**: TC-DETAIL-006 (SKIP, NEEDS_CLARIFICATION)
- **Mức độ / Ưu tiên**: High / P0
- **Bằng chứng**: TC-DETAIL-002..005 gọi thành công `http://127.0.0.1:<port>/…` qua API — server tải và trả về nội dung (tối đa 3000 ký tự text) của **bất kỳ** URL http(s), kể cả loopback, mạng nội bộ, `169.254.169.254` (metadata cloud), và theo cả redirect. Ai có client key là khai thác được.
- **Vì sao chưa vá**: không có yêu cầu nào quy định; cách vá đúng cần quyết định chính sách (chặn dải IP private/loopback/link-local sau khi resolve DNS, kiểm lại từng bước redirect, có cần allowlist?) và sẽ thay đổi hành vi public. `src/verifier.js` cũng tải URL từ kết quả tìm kiếm (rủi ro thấp hơn).
- **Đề xuất**: resolve DNS → từ chối IP loopback/private/link-local/ULA; `redirect: 'manual'` và kiểm lại từng hop; giới hạn cổng 80/443.

## BUG-007 — `sort=experience` coi 0 năm như chưa rõ

- **Case**: TC-STORE-U05 · Low / P3
- **Thực tế**: `src/store.js:160` dùng `(x.experience_years || -1)` → 0 năm bị xếp ngang `null`; không nhất quán với `src/server.js:444` dùng `?? -1`.
- **Bản vá**: đổi sang `?? -1`.
- **Regression**: TC-STORE-U05 → PASS.

## BUG-008 — Open redirect sau đăng nhập (`next=/\evil.test`)

- **Case**: TC-UI-002 (thủ công) · Medium / P1
- **Thực tế**: `public/login.html` `safeNext()` chỉ chặn `//`; trình duyệt chuẩn hoá `/\evil.test` thành `//evil.test` → sau đăng nhập bị chuyển sang site ngoài (phishing).
- **Bản vá**: chặn mọi `next` bắt đầu bằng `/` theo sau là `/` hoặc `\`.
- **Kiểm chứng**: chạy logic mới bằng node với `/`, `/#saved`, `//evil.test`, `/\evil.test`, `https://evil.test`, `/api-docs` → chỉ đường dẫn cùng site được giữ. Chưa chạy trình duyệt → PATCHED_UNVERIFIED.

## BUG-009 — UI báo sai "API đang mở tự do"

- **Case**: TC-UI-004 · Low / P3
- **Thực tế**: Khi chưa có key, tab Client Keys ghi "API đang mở tự do" trong khi server từ chối mọi lời gọi không có phiên/key (TC-KEY-001). Gây hiểu nhầm về bảo mật.
- **Bản vá**: `public/app.js` — đổi thông báo: "Chưa có Client API Key nào — bên thứ 3 chưa gọi được API (chỉ Hub đã đăng nhập mới dùng được)."
- **Kiểm chứng**: chỉ kiểm tĩnh → PATCHED_UNVERIFIED.

## BUG-010 — 0 kết quả nhưng không rõ nguyên nhân; "⚠ fetch failed"

- **Nguồn**: người dùng báo bằng ảnh chụp Hub (2026-12-23): "Marketing" · Ho Chi Minh · 8 nguồn · bật Chỉ người mới + Có Email/SĐT + Có file PDF → 0/20 sau 4 trang, "Đã lọc bỏ: 63", log lặp `⚠ fetch failed`.
- **Case**: TC-SEARCH-015..018 (tự động), TC-UI-007 (thủ công) · Medium / P1
- **Phân tích**:
  1. `⚠ fetch failed` là lỗi `fetch` thô khi gọi SearXNG (lỗi Brave/Apify luôn có tiền tố). Trên máy dev, `localhost:8888` không phản hồi, không có container searxng → mỗi vòng chỉ còn kết quả dự phòng từ Apify/Brave (tốn quota).
  2. `has_pdf=true` với > 2 nguồn → server chỉ tìm `pdf`, `gdrive` (`src/server.js:297`); `has_contact=true` cần email/SĐT có sẵn trong snippet. Kết hợp hai bộ lọc loại gần hết kết quả. Log chỉ ghi "Lọc rác: N" nên người dùng không biết bộ lọc nào chặn.
- **Bản vá**:
  - `src/server.js`: gom logic lọc trùng lặp của `/search` và `/search-stream` vào `rejectReason()` (cùng thứ tự kiểm tra); đếm theo lý do (`filter_reasons` trong JSON, `batch`, `done`); log mỗi vòng: `Lọc rác: 16 (thiếu Email/SĐT 10, file không phải CV 4, …)`, cuối lượt: `Tổng đã lọc N: …`. Trường mới chỉ được thêm vào, không đổi trường cũ.
  - `src/xray.js`: lỗi kết nối SearXNG → `SearXNG http://localhost:8888 không kết nối được (ECONNREFUSED) — kiểm tra SearXNG đã chạy chưa (docker compose up -d)`; timeout → `quá Ns không phản hồi`.
  - `public/app.js`: khi 0 kết quả, bảng hiện danh sách lý do và gợi ý bỏ bộ lọc chặn nhiều nhất.
- **Thay đổi hành vi nhỏ**: ở `/search-stream`, ứng viên vừa trùng (only_new) vừa dưới `min_score` giờ được tính là "trùng" (giống `/search`) thay vì "lọc rác".
- **Regression**: TC-SEARCH-015..018 FAIL trên mã gốc, PASS sau sửa. Phần UI: `node --check` OK, chưa chạy trình duyệt.
- **Còn lại**: thiên lệch IT trong nhận diện file CV — đã xử lý ở BUG-011.

## BUG-011 — API search giữ rác và loại oan CV ngoài IT

- **Nguồn**: người dùng yêu cầu phân tích "API search có bị rác không khi không lọc được CV" và đồng ý sửa (2026-12-23).
- **Case**: TC-JUNK-001..010, TC-SEARCH-019..020 · High / P1
- **Tái hiện (trước sửa)**: đưa 12 kết quả tổng hợp qua `analyzeCandidate` + `rejectReason` với bộ lọc mặc định → 10/10 mục rác được **giữ** (điểm 45–63), CV Kế toán thật bị **loại** `not_cv`.
- **Nguyên nhân**:
  1. `CV_DOC_RX` coi PDF là CV chỉ cần một chữ `skills`/`education`/`objective`/`kỹ năng`/`học vấn` — mọi JD, slide, giáo trình đều có.
  2. PDF không có chữ "CV" chỉ được nhận khi có liên hệ hoặc **chức danh IT** → loại oan CV Marketing, Kế toán…
  3. Dấu hiệu tuyển dụng với PDF chỉ xét tiêu đề; JD có "Requirements… Benefits…" trong nội dung vẫn lọt.
  4. LinkedIn/Facebook/GitHub không có kiểm tra "có phải một người không" → bài Pulse, quảng cáo khoá học, repo awesome-list, profile agency đều lọt.
  5. So khớp từ khoá theo chuỗi con ("Java" khớp "JavaScript", "AI" khớp "mail"); từ khoá nhiều chữ chỉ cần khớp 1 chữ.
  6. Chức danh 2 chữ viết hoa ("Marketing Executive", "Position Overview") bị nhận là tên người.
- **Bản vá** (`src/analyzer.js`, `src/server.js`, `public/app.js`):
  - `looksLikeCvDocument`: loại khi tiêu đề/URL là tài liệu học, mẫu CV, JD; loại khi nội dung có 1 dấu hiệu JD mạnh hoặc ≥ 2 dấu hiệu JD, hoặc văn bản giảng dạy. Nhận CV khi tiêu đề/tên file ghi CV/Resume; file có tên người cần liên hệ, hoặc ≥ 1 mục CV, hoặc tiêu đề chứa từ khoá đang tìm (hết thiên lệch IT); file không tên cần ≥ 2 mục CV (hoặc liên hệ + 1 mục) và không có dấu hiệu JD.
  - `looksLikeNonCandidate` → trường mới `is_non_candidate`, lý do lọc mới `not_person`: bài LinkedIn Pulse, quảng cáo/khoá học/xu hướng, repo tài liệu GitHub — chỉ áp dụng khi **không** có tên người và **không** có câu tìm việc.
  - Khớp từ khoá **nguyên từ** (cho phép đuôi s/es/js/er/ing: React↔ReactJS, Developer↔Developers), từ khoá nhiều chữ cần **đủ mọi chữ**, `OR` chỉ cần một vế → trường mới `keyword_matched`.
  - `ORG_TITLE_RX` áp dụng thêm cho `linkedin_profile`, thêm agency/studio/consulting/services; `sanitizeName` loại chức danh ngoài IT và từ chỉ tài liệu.
- **Thay đổi hành vi**: lọc chặt hơn → một số lượt tìm sẽ ra ít kết quả hơn. Từ khoá nhiều chữ ("Digital Marketing") không còn giữ kết quả chỉ có một chữ ("Brand Marketing"). Hai trường mới chỉ được thêm vào phản hồi.
- **Regression**: TC-JUNK-001..010 đều FAIL trên `analyzer.js` gốc (TC-JUNK-007 chỉ vì thiếu trường mới), PASS sau sửa; TC-SEARCH-019..020 PASS; toàn bộ suite 112 pass / 0 fail / 1 skip. Probe 12 ứng viên thật tổng hợp: chỉ ca "thiếu 1 chữ của từ khoá" bị loại (đúng thiết kế).

## BUG-012 — Tìm PDF qua Serper ra 0 kết quả dù Google có CV

- **Nguồn**: người dùng (2026-12-24): truy vấn `("PHP Developer" OR "Backend Developer") "Laravel" filetype:pdf "Vietnam"` trên Google ra nhiều PDF, Hub ra 0.
- **Case**: TC-SERPER-007..009, TC-JUNK-009 (cập nhật), TC-JUNK-011 · High / P1
- **Tái hiện (dữ liệu thật, 1 truy vấn Serper)**: 10 kết quả, ≥ 8 là CV thật; trước sửa **10/10 bị loại**: 9 `wrong_source`, 1 `no_keyword`.
- **Nguyên nhân**:
  1. Google (qua Serper) trả 7–9/10 link dạng `https://www.google.com/goto?url=<token>` thay vì link file → `matchesPlatformUrl('pdf')` đòi đuôi `.pdf` → loại "sai nguồn".
  2. Ba chỗ chống trùng (`src/server.js` ×2, `src/store.js`) cắt phần `?…` của URL → mọi link goto thành `google.com/goto`, chỉ còn 1 kết quả, và khi "Tự lưu DB" các CV khác nhau bị gộp thành một bản ghi.
  3. BUG-011 bắt snippet (~150 ký tự) chứa **mọi** chữ của từ khoá → CV "Fullstack Developer … Laravel" bị loại vì snippet không có "PHP" (Google đã khớp trên toàn file).
  4. PDF đứng tên người ("HUU HA DOAN") nhưng snippet không có mục CV/liên hệ/chức danh IT → `not_cv`, dù truy vấn đã bắt buộc chữ "CV"/"Resume".
- **Bản vá**:
  - `src/xray.js`: `resolveRedirects` hỏi Google một lần (`redirect: 'manual'`, 5 s, cache 2000 link) để lấy link thật từ 302; không được (Google trả trang trung gian cần JS) thì giữ link goto (mở bằng trình duyệt vẫn tới file). Tắt bằng `GOOGLE_REDIRECT_RESOLVE=false`. `normalizeUrlForDedup` giữ nguyên link goto (token là định danh).
  - `src/server.js`: link goto chấp nhận cho nguồn `pdf`/`gdrive` (truy vấn đã có `filetype:pdf` / `site:drive.google.com`); dùng chung `normalizeUrlForDedup`. `src/store.js`: cùng quy tắc khi lưu kho.
  - `src/verifier.js`: không chấm trang trung gian của Google (`unverified`, giữ lại).
  - `src/analyzer.js`: khớp từ khoá khi có **1 chữ đặc trưng** của một vế OR (chữ chung như developer/engineer/senior không đủ; vẫn khớp nguyên từ, Java ≠ JavaScript); PDF đứng tên người là CV trừ khi có dấu hiệu JD (khi đó cần liên hệ); tên dạng camelCase ("TopDev", "VietnamITMarketR") không phải người.
- **Thay đổi hành vi so với BUG-011**: từ khoá nhiều chữ không còn đòi đủ mọi chữ ("Digital Marketing" giữ cả "Brand Marketing"); đổi lại, khớp mỗi chữ chung ("Developer") không tính.
- **Regression**: chạy lại đúng truy vấn qua app (server tạm cổng 3199, Serper thật): **10/10 kết quả được giữ** (4 link PDF thật `ok_file`, 6 link goto `unverified`), 0 lỗi. Suite 132 pass / 0 fail / 1 skip.
- **Còn lại**: link goto không giải được không chống trùng được giữa các lần tìm (token đổi mỗi lần) → "Chỉ người mới" có thể không nhận ra người đã lưu từ link goto lần trước.

---

## Quan sát khác (chưa xếp là bug, xem `qa/test-plan.md` §4)

GAP-003 (`validateClientKey` có nhánh "open"), GAP-004 (status ngoài enum vẫn 200), GAP-005 (DELETE không tìm thấy trả 200), GAP-008 (che secret chưa phủ `access_token`/`client_secret`). Ngoài ra: `validateClientKey` ghi lại toàn bộ `client_keys.json` ở **mỗi** request dùng key (I/O đồng bộ, có thể chậm khi tải cao).
