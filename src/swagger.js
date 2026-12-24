/**
 * OpenAPI 3.0.3 Specification — CV Search API (X-Ray v2: SearXNG / DDGS / Serper / Apify / Brave)
 */
const { SUPPORTED_PLATFORMS } = require('./xray');

const DEFAULT_PLATFORMS = SUPPORTED_PLATFORMS.join(',');

// Same query parameters for /api/cv/search and /api/cv/search-stream
const SEARCH_PARAMS = [
          { name: 'q', in: 'query', required: true, schema: { type: 'string', default: 'React' }, description: 'Vị trí / từ khóa hoặc Boolean (vd: "React" OR "Vue")' },
          { name: 'skills', in: 'query', schema: { type: 'string', example: 'TypeScript,Next.js' }, description: 'Kỹ năng bổ sung (cách nhau dấu phẩy)' },
          { name: 'location', in: 'query', schema: { type: 'string', default: 'Ho Chi Minh' }, description: 'Khu vực (tự mở rộng đồng nghĩa: HCM, Ha Noi, Da Nang, Remote...)' },
          { name: 'level', in: 'query', schema: { type: 'string', enum: ['', 'intern', 'fresher', 'junior', 'middle', 'senior', 'lead'] }, description: 'Cấp bậc ứng viên' },
          { name: 'exclude', in: 'query', schema: { type: 'string', example: 'intern,freelance' }, description: 'Từ khóa loại trừ' },
          { name: 'mode', in: 'query', schema: { type: 'string', enum: ['broad', 'active'], default: 'broad' }, description: 'broad: mở rộng nhiều CV (mặc định) | active: chỉ bài đang tìm việc' },
          {
            name: 'platforms',
            in: 'query',
            schema: { type: 'string', default: DEFAULT_PLATFORMS },
            description: `Nền tảng quét (mặc định tất cả 8 nguồn): ${DEFAULT_PLATFORMS}. portfolio/personal_web loại trừ LinkedIn, Facebook và trang tuyển dụng`
          },
          { name: 'freshness', in: 'query', schema: { type: 'string', enum: ['any', 'day', '3days', 'week', 'month', '3months', '6months', 'year'], default: 'any' }, description: 'Chỉ lấy trang mới trong khoảng này (Google: after:YYYY-MM-DD). Hết kết quả mới thì mới mở rộng sang mọi thời điểm' },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['score', 'relevance', 'freshness', 'experience'], default: 'score' } },
          { name: 'min_score', in: 'query', schema: { type: 'integer', default: 0, minimum: 0, maximum: 100 } },
          { name: 'has_contact', in: 'query', schema: { type: 'boolean', default: false }, description: 'Chỉ lấy ứng viên có Email hoặc SĐT' },
          { name: 'has_pdf', in: 'query', schema: { type: 'boolean', default: false }, description: 'Chỉ lấy ứng viên có file CV PDF / Google Drive PDF' },
          { name: 'hide_hr', in: 'query', schema: { type: 'boolean', default: true }, description: 'Ẩn bài HR tuyển dụng / mẫu CV' },
          { name: 'hide_hired', in: 'query', schema: { type: 'boolean', default: true }, description: 'Ẩn ứng viên đã nhận việc' },
          { name: 'only_new', in: 'query', schema: { type: 'boolean', default: false }, description: 'Bỏ qua ứng viên đã có trong kho lưu' },
          { name: 'save', in: 'query', schema: { type: 'boolean', default: false }, description: 'Tự động lưu kết quả vào DB' },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1, minimum: 1 }, description: 'Trang bắt đầu quét' },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1 }, description: 'Số lượng ứng viên sạch muốn nhận — dừng khi đủ hoặc đã quét max_pages trang' },
          { name: 'max_pages', in: 'query', schema: { type: 'integer', default: 3, minimum: 1, maximum: 50 }, description: 'Số trang tối đa quét mỗi lần gọi (mặc định 3, đổi bằng SEARCH_MAX_PAGES)' },
          { name: 'cursor', in: 'query', schema: { type: 'string', example: '0:7' }, description: 'Tìm thêm: truyền next_cursor của lần gọi trước để quét tiếp (has_more=false là đã hết)' },
          { name: 'nocache', in: 'query', schema: { type: 'boolean', default: false }, description: 'Bỏ qua Search Cache' },
          { name: 'verify', in: 'query', schema: { type: 'boolean', default: true }, description: 'Mở thử từng link: bỏ link chết / sai nội dung / Drive khoá quyền. Mỗi kết quả có link_check.status (ok, ok_file, login_required, unverified)' }
];

const swaggerSpec = {
  openapi: '3.0.3',
  info: {
    title: 'CV Search API — X-Ray v2',
    version: '2.0.0',
    description:
      'API tìm kiếm ứng viên đa nền tảng (LinkedIn, Facebook, GitHub, PDF, Google Drive, Portfolio) bằng **X-Ray v2** (câu truy vấn `site:` / `filetype:`), lọc rác tự động (bài HR, JD, tài liệu, bài viết, sai từ khoá), xem chi tiết ứng viên, lưu kho chống trùng & xuất CSV.\n\n' +
      '**Nguồn tìm kiếm** (`SEARCH_PROVIDER`): `auto` = SearXNG → DDGS → Serper → Apify → Brave (gọi tiếp khi thiếu kết quả, bỏ qua nguồn đang bị chặn); hoặc chỉ một nguồn: `searxng` | `ddgs` | `serper` | `apify` | `brave`. Xem cấu hình đang chạy tại `GET /api/cv/providers`.\n\n' +
      '**Xác thực**: header `x-api-key` (hoặc `?api_key=`) — Client API Key do quản trị tạo trên Hub; Web Hub dùng phiên đăng nhập.'
  },
  servers: [{ url: '/', description: 'Current Server' }],
  tags: [
    { name: 'Health', description: 'Trạng thái API, nguồn tìm kiếm & Cache' },
    { name: 'CV Search (X-Ray v2)', description: 'Tìm kiếm ứng viên, xem chi tiết URL, xem trước X-Ray Query, trạng thái nguồn & giá trị tham số' },
    { name: 'Saved CV & CRM', description: 'Ingest, lọc kho CV đã lưu, cập nhật pipeline & xuất CSV' },
    { name: 'Jobs (Chrome Worker)', description: 'Public API giao lệnh quét Google X-Ray cho Chrome Worker trên Ubuntu Server' },
    { name: 'Admin', description: 'Xóa Search Cache & quản lý x-api-key cho hệ thống đối tác' }
  ],
  components: {
    securitySchemes: {
      ApiKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'x-api-key',
        description: 'Client API Key do quản trị tạo trên Hub (/api/admin/client-keys); có thể truyền ?api_key=... thay cho header. Bắt buộc với mọi /api/cv/* và /api/jobs/* khi không đăng nhập Hub (không có chế độ mở).'
      }
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', example: false },
          error: { type: 'string', example: 'Thiếu tham số ?q=' }
        }
      },
      Candidate: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          candidate_name: { type: 'string', nullable: true, example: 'Văn Anh Quân' },
          title: { type: 'string', example: 'Văn Anh Quân - Software Engineer · Fullstack (React / Next.js)' },
          url: { type: 'string', format: 'uri', example: 'https://vn.linkedin.com/in/wuanvan5076' },
          snippet: { type: 'string' },
          platform: { type: 'string', enum: SUPPORTED_PLATFORMS },
          posted_at: { type: 'string', nullable: true },
          active_score: { type: 'integer', minimum: 0, maximum: 100, example: 74 },
          score_breakdown: {
            type: 'object',
            properties: {
              intent: { type: 'integer', example: 30 },
              relevance: { type: 'integer', example: 25 },
              freshness: { type: 'integer', example: 10 },
              contact: { type: 'integer', example: 9 }
            }
          },
          status_tag: { type: 'string', example: 'Tiềm năng' },
          pipeline_status: { type: 'string', enum: ['new', 'contacted', 'interview', 'hired', 'rejected'] },
          notes: { type: 'string' },
          is_new: { type: 'boolean' },
          seniority: { type: 'string', enum: ['intern', 'fresher', 'junior', 'middle', 'senior', 'lead', 'unknown'] },
          experience_years: { type: 'number', nullable: true, example: 3 },
          skills: { type: 'array', items: { type: 'string' }, example: ['React', 'Next.js', 'TypeScript'] },
          has_contact: { type: 'boolean' },
          has_pdf: { type: 'boolean' },
          is_likely_hr: { type: 'boolean', description: 'Nghi là bài HR tuyển dụng' },
          is_likely_hired: { type: 'boolean', description: 'Có thể đã nhận việc' },
          is_cv_document: { type: 'boolean', nullable: true, description: 'Chỉ pdf/gdrive: false = tài liệu không phải CV (JD, slide, báo cáo...); null với nguồn khác' },
          is_non_candidate: { type: 'boolean', description: 'Chỉ nguồn hồ sơ/bài đăng: true = bài viết, quảng cáo, repo tài liệu' },
          keyword_matched: { type: 'boolean', nullable: true, description: 'Kết quả có chữ đặc trưng của từ khoá; null khi không có từ khoá' },
          matched_signals: { type: 'array', items: { type: 'string' }, example: ['tìm việc', 'open to work'] },
          matched_query_terms: { type: 'array', items: { type: 'string' } },
          contacts: {
            type: 'object',
            properties: {
              emails: { type: 'array', items: { type: 'string' } },
              phones: { type: 'array', items: { type: 'string' } },
              other_emails: { type: 'array', items: { type: 'string' }, description: 'Email trong snippet nhưng có thể của người khác (HR, công ty)' },
              other_phones: { type: 'array', items: { type: 'string' } }
            }
          },
          profiles: { type: 'object', additionalProperties: { type: 'string' } },
          link_check: {
            type: 'object',
            description: 'Có khi verify=true',
            properties: {
              status: { type: 'string', enum: ['ok', 'ok_file', 'login_required', 'unverified'] },
              note: { type: 'string' },
              http: { type: 'integer', nullable: true }
            }
          },
          redirect_url: { type: 'string', description: 'Link google.com/goto gốc khi đã đổi được sang link thật' },
          created_at: { type: 'string', format: 'date-time', description: 'Chỉ với ứng viên trong kho' },
          updated_at: { type: 'string', format: 'date-time', description: 'Chỉ với ứng viên trong kho' }
        }
      },
      IngestItem: {
        type: 'object',
        required: ['url'],
        properties: {
          platform: { type: 'string', example: 'facebook' },
          title: { type: 'string', example: 'Nguyễn Văn A - Tìm việc Frontend React' },
          url: { type: 'string', example: 'https://facebook.com/groups/123/posts/456' },
          content: { type: 'string', example: 'Mình có 3 năm kinh nghiệm React TypeScript, đi làm ngay. LH: 0901234567 - a@gmail.com' },
          posted_at: { type: 'string', example: '2 hours ago' }
        }
      }
    }
  },
  paths: {
    '/api/health': {
      get: {
        tags: ['Health'],
        summary: 'Kiểm tra trạng thái API, nguồn tìm kiếm & Cache (công khai)',
        responses: {
          200: {
            description: 'Trạng thái hệ thống',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    ok: { type: 'boolean' },
                    version: { type: 'string', example: '2.0.0' },
                    searxng_url: { type: 'string' },
                    ddgs_url: { type: 'string', nullable: true },
                    supported_platforms: { type: 'array', items: { type: 'string' } },
                    providers: {
                      type: 'object',
                      description: 'Nguồn nào đang tạm ngưng vì bị chặn (CAPTCHA/429/403) và tới lúc nào',
                      additionalProperties: {
                        type: 'object',
                        properties: { paused: { type: 'boolean' }, until: { type: 'string', format: 'date-time' }, reason: { type: 'string' } }
                      }
                    },
                    client_keys_count: { type: 'integer' },
                    cache: { type: 'object' }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/api/cv/search': {
      get: {
        tags: ['CV Search (X-Ray v2)'],
        summary: 'Tìm kiếm CV ứng viên đa nền tảng (X-Ray v2 qua nguồn tìm kiếm đang cấu hình)',
        description:
          'Quét đa nền tảng & nhiều trang qua nguồn tìm kiếm đang cấu hình (SearXNG / DDGS / Serper / Apify / Brave — xem `GET /api/cv/providers`), tự lọc rác (HR, JD, tài liệu, bài viết, sai từ khoá, link chết), trích xuất tên/kỹ năng/cấp bậc/liên hệ, có cache.\n\nMỗi kết quả bị loại được đếm theo lý do trong `filter_reasons` (danh sách lý do: `GET /api/cv/options`). Gọi lại với `cursor=next_cursor` để quét tiếp.',
        security: [{ ApiKeyAuth: [] }],
        parameters: SEARCH_PARAMS,
        responses: {
          200: {
            description: 'Danh sách ứng viên đã phân tích',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    ok: { type: 'boolean', example: true },
                    took_ms: { type: 'integer', example: 1200 },
                    engine: { type: 'string', example: 'xray-v2-searxng' },
                    cached: { type: 'boolean' },
                    total: { type: 'integer' },
                    requested_limit: { type: 'integer', example: 20 },
                    filtered_out: { type: 'integer', description: 'Số kết quả bị loại (tổng của filter_reasons)' },
                    filter_reasons: {
                      type: 'object',
                      additionalProperties: { type: 'integer' },
                      example: { no_contact: 6, no_keyword: 3, not_cv: 2 },
                      description: 'Số kết quả bị loại theo từng lý do (nhãn: GET /api/cv/options → filter_reasons)'
                    },
                    skipped_duplicates: { type: 'integer', description: 'Bỏ qua vì đã có trong kho (only_new=true)' },
                    pages_scanned: { type: 'string', example: '3 trang (Cơ bản)' },
                    rounds_run: { type: 'integer' },
                    has_more: { type: 'boolean' },
                    next_cursor: { type: 'string', nullable: true, example: '0:4', description: 'Truyền vào cursor để quét tiếp' },
                    facets: { type: 'object' },
                    queries: { type: 'object' },
                    saved: { type: 'object', nullable: true, description: 'Kết quả lưu kho khi save=true: { inserted, updated, total }' },
                    errors: {
                      type: 'array',
                      description: 'Lỗi từ nguồn tìm kiếm (không làm hỏng cả lượt tìm), ví dụ "SearXNG bị chặn: ...", "Serper 403: ..."',
                      items: { type: 'object', properties: { platform: { type: 'string' }, error: { type: 'string' } } }
                    },
                    results: { type: 'array', items: { $ref: '#/components/schemas/Candidate' } }
                  }
                }
              }
            }
          },
          400: { description: 'Thiếu hoặc sai tham số', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          401: { description: 'Unauthorized' }
        }
      }
    },
    '/api/cv/search-stream': {
      get: {
        tags: ['CV Search (X-Ray v2)'],
        summary: 'Tìm kiếm CV dạng Streaming (SSE) — trả log & ứng viên từng trang và hỗ trợ Stop',
        description: 'Nhận cùng bộ tham số như `/api/cv/search`, trả về Server-Sent Events: `log` (tiến trình, lý do lọc từng vòng, nguồn đang dùng), `batch` (ứng viên mới của vòng), `done` (tổng kết, có `filter_reasons`, `next_cursor`). Đóng kết nối để dừng ngay lập tức.',
        security: [{ ApiKeyAuth: [] }],
        parameters: SEARCH_PARAMS,
        responses: {
          200: { description: 'SSE stream (`text/event-stream`)' }
        }
      }
    },
    '/api/cv/detail': {
      get: {
        tags: ['CV Search (X-Ray v2)'],
        summary: 'Xem chi tiết & đọc sâu nội dung từ URL ứng viên / file CV PDF',
        security: [{ ApiKeyAuth: [] }],
        parameters: [
          { name: 'url', in: 'query', required: true, schema: { type: 'string', format: 'uri', example: 'https://github.com/beiryu' }, description: 'URL hồ sơ, bài đăng hoặc file PDF CV' }
        ],
        responses: {
          200: { description: 'Thông tin chi tiết, liên hệ, kỹ năng và nội dung trích xuất' },
          400: { description: 'Thiếu hoặc sai URL' }
        }
      }
    },
    '/api/cv/preview-query': {
      get: {
        tags: ['CV Search (X-Ray v2)'],
        summary: 'Xem trước câu X-Ray v2 Query sẽ gửi tới nguồn tìm kiếm (theo từng nền tảng)',
        security: [{ ApiKeyAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', default: 'React' } },
          { name: 'skills', in: 'query', schema: { type: 'string', example: 'TypeScript,Next.js' } },
          { name: 'location', in: 'query', schema: { type: 'string', default: 'Ho Chi Minh' } },
          { name: 'level', in: 'query', schema: { type: 'string', enum: ['', 'intern', 'fresher', 'junior', 'middle', 'senior', 'lead'] } },
          { name: 'exclude', in: 'query', schema: { type: 'string' } },
          { name: 'mode', in: 'query', schema: { type: 'string', enum: ['broad', 'active'], default: 'broad' } },
          { name: 'platforms', in: 'query', schema: { type: 'string', default: DEFAULT_PLATFORMS } }
        ],
        responses: { 200: { description: 'Câu query X-Ray theo từng nền tảng' } }
      }
    },
    '/api/cv/providers': {
      get: {
        tags: ['CV Search (X-Ray v2)'],
        summary: 'Trạng thái nguồn tìm kiếm: đang bật / tạm ngưng, thứ tự gọi, quota Serper/Brave/Apify',
        description: 'Không bao giờ trả API key. `usage.serper.keys_available/keys_total`: số Serper key còn dùng được (key hết credit tự chuyển).',
        security: [{ ApiKeyAuth: [] }],
        responses: {
          200: {
            description: 'Cấu hình nguồn đang chạy',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    ok: { type: 'boolean' },
                    mode: { type: 'string', enum: ['auto', 'searxng', 'ddgs', 'serper', 'apify', 'brave'], example: 'serper' },
                    chain: { type: 'array', items: { type: 'string' }, example: ['serper'] },
                    chain_label: { type: 'string', example: 'Serper' },
                    fallback_min_results: { type: 'integer', example: 3 },
                    providers: {
                      type: 'object',
                      additionalProperties: {
                        type: 'object',
                        properties: {
                          label: { type: 'string' },
                          enabled: { type: 'boolean' },
                          in_chain: { type: 'boolean' },
                          paused: { type: 'boolean' },
                          until: { type: 'string', format: 'date-time' },
                          reason: { type: 'string' }
                        }
                      }
                    },
                    usage: {
                      type: 'object',
                      properties: {
                        serper: { type: 'object', example: { month: '2026-12', used: 40, limit: 2500, enabled: true, keys_total: 2, keys_available: 2 } },
                        brave: { type: 'object', example: { month: '2026-12', used: 0, limit: 900, enabled: true } },
                        apify: { type: 'object', example: { total: 3, available: 2, exhausted: 1 } }
                      }
                    },
                    anti_blocking: { type: 'object', example: { concurrency: 2, delay_ms: [1000, 3000], block_cooldown_min: 15, cache_ttl_hours: 12 } }
                  }
                }
              }
            }
          },
          401: { description: 'Unauthorized' }
        }
      }
    },
    '/api/cv/options': {
      get: {
        tags: ['CV Search (X-Ray v2)'],
        summary: 'Danh sách giá trị hợp lệ cho tham số tìm kiếm (để dựng form)',
        security: [{ ApiKeyAuth: [] }],
        responses: {
          200: {
            description: 'platforms, levels, freshness, sort, modes, pipeline_statuses, filter_reasons (key → nhãn), limits',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    ok: { type: 'boolean' },
                    platforms: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, label: { type: 'string' } } } },
                    levels: { type: 'array', items: { type: 'string' } },
                    freshness: { type: 'array', items: { type: 'string' } },
                    sort: { type: 'array', items: { type: 'string' } },
                    saved_sort: { type: 'array', items: { type: 'string' } },
                    modes: { type: 'array', items: { type: 'string' } },
                    pipeline_statuses: { type: 'array', items: { type: 'string' } },
                    filter_reasons: { type: 'object', additionalProperties: { type: 'string' }, example: { no_contact: 'thiếu Email/SĐT', not_cv: 'file không phải CV' } },
                    limits: { type: 'object' }
                  }
                }
              }
            }
          },
          401: { description: 'Unauthorized' }
        }
      }
    },
    '/api/cv/ingest': {
      post: {
        tags: ['Saved CV & CRM'],
        summary: 'Đẩy bài tìm việc / CV từ Chrome Extension vào kho',
        security: [{ ApiKeyAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                oneOf: [
                  { $ref: '#/components/schemas/IngestItem' },
                  { type: 'array', items: { $ref: '#/components/schemas/IngestItem' } },
                  { type: 'object', properties: { items: { type: 'array', items: { $ref: '#/components/schemas/IngestItem' } } } }
                ]
              }
            }
          }
        },
        responses: { 200: { description: 'Phân tích & lưu thành công' } }
      }
    },
    '/api/cv/saved': {
      get: {
        tags: ['Saved CV & CRM'],
        summary: 'Tìm kiếm & lọc kho CV đã lưu (hỗ trợ tiếng Việt không dấu)',
        security: [{ ApiKeyAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string' } },
          { name: 'platform', in: 'query', schema: { type: 'string' } },
          { name: 'level', in: 'query', schema: { type: 'string', enum: ['', 'intern', 'fresher', 'junior', 'middle', 'senior', 'lead'] } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['', 'new', 'contacted', 'interview', 'hired', 'rejected'] } },
          { name: 'has_contact', in: 'query', schema: { type: 'boolean', default: false } },
          { name: 'has_pdf', in: 'query', schema: { type: 'boolean', default: false }, description: 'Chỉ lấy ứng viên có file CV PDF' },
          { name: 'min_score', in: 'query', schema: { type: 'integer', default: 0 } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['score', 'newest', 'experience'], default: 'score' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 100 } }
        ],
        responses: { 200: { description: 'Danh sách ứng viên đã lưu có phân trang' } }
      }
    },
    '/api/cv/saved/export': {
      get: {
        tags: ['Saved CV & CRM'],
        summary: 'Xuất danh sách CV đã lưu ra file CSV (UTF-8 BOM)',
        security: [{ ApiKeyAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string' } },
          { name: 'platform', in: 'query', schema: { type: 'string' } },
          { name: 'level', in: 'query', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'has_contact', in: 'query', schema: { type: 'boolean', default: false } },
          { name: 'has_pdf', in: 'query', schema: { type: 'boolean', default: false }, description: 'Chỉ lấy ứng viên có file CV PDF' },
          { name: 'min_score', in: 'query', schema: { type: 'integer', default: 0 } }
        ],
        responses: {
          200: { description: 'File CSV tải về', content: { 'text/csv': { schema: { type: 'string' } } } }
        }
      }
    },
    '/api/cv/saved/stats': {
      get: {
        tags: ['Saved CV & CRM'],
        summary: 'Thống kê kho CV: tổng, theo nguồn / trạng thái / cấp bậc, có liên hệ, mới thêm 24h/7/30 ngày',
        security: [{ ApiKeyAuth: [] }],
        responses: {
          200: {
            description: 'Số liệu kho',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    ok: { type: 'boolean' },
                    total: { type: 'integer', example: 120 },
                    by_platform: { type: 'object', additionalProperties: { type: 'integer' }, example: { pdf: 40, linkedin_profile: 60 } },
                    by_pipeline_status: { type: 'object', additionalProperties: { type: 'integer' }, example: { new: 100, contacted: 15, interview: 5 } },
                    by_seniority: { type: 'object', additionalProperties: { type: 'integer' } },
                    with_contact: { type: 'integer' },
                    with_pdf: { type: 'integer' },
                    added_last_24h: { type: 'integer' },
                    added_last_7d: { type: 'integer' },
                    added_last_30d: { type: 'integer' },
                    avg_score: { type: 'integer', nullable: true },
                    latest_created_at: { type: 'string', format: 'date-time', nullable: true }
                  }
                }
              }
            }
          },
          401: { description: 'Unauthorized' }
        }
      }
    },
    '/api/cv/saved/{id}': {
      get: {
        tags: ['Saved CV & CRM'],
        summary: 'Xem một ứng viên trong kho theo id',
        security: [{ ApiKeyAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: {
            description: 'Ứng viên',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { ok: { type: 'boolean' }, candidate: { $ref: '#/components/schemas/Candidate' } } }
              }
            }
          },
          404: { description: 'Không tìm thấy ứng viên', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } }
        }
      },
      patch: {
        tags: ['Saved CV & CRM'],
        summary: 'Cập nhật trạng thái tuyển dụng (pipeline_status) và ghi chú (notes)',
        security: [{ ApiKeyAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  pipeline_status: { type: 'string', enum: ['new', 'contacted', 'interview', 'hired', 'rejected'] },
                  notes: { type: 'string', example: 'Đã gọi điện, hẹn phỏng vấn thứ 5' }
                }
              }
            }
          }
        },
        responses: {
          200: { description: 'Cập nhật thành công' },
          404: { description: 'Không tìm thấy ứng viên' }
        }
      },
      delete: {
        tags: ['Saved CV & CRM'],
        summary: 'Xóa ứng viên khỏi kho đã lưu',
        security: [{ ApiKeyAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Kết quả xóa' } }
      }
    },
    '/api/jobs': {
      post: {
        tags: ['Jobs (Chrome Worker)'],
        summary: 'Tạo lệnh quét Google CV mới (dành cho đối tác / CRM / App)',
        description:
          'Đẩy lệnh tìm CV vào hàng đợi để **Chrome Worker trên Server** tự động quét Google Search thật, lọc rác, trích xuất Email/SĐT/Thời gian và lưu vào kho. Trả về `job.id` để poll kết quả tại `GET /api/jobs/{id}`.',
        security: [{ ApiKeyAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  role: { type: 'string', example: 'PHP Developer, Backend Developer', description: 'Vị trí / Ngành nghề (cách nhau dấu phẩy)' },
                  skills: { type: 'string', example: 'Laravel', description: 'Kỹ năng bắt buộc' },
                  location: { type: 'string', example: 'Vietnam', description: 'Khu vực (Vietnam, Ho Chi Minh, Ha Noi...)' },
                  type: { type: 'string', enum: ['pdf', 'gdrive', 'linkedin', 'github'], default: 'pdf', description: 'Loại hồ sơ muốn tìm' },
                  level: { type: 'string', enum: ['', 'intern', 'fresher', 'junior', 'middle', 'senior', 'lead'], description: 'Cấp bậc (tùy chọn)' },
                  timeRange: { type: 'string', enum: ['', 'qdr:d', 'qdr:w', 'qdr:m', 'qdr:m3', 'qdr:y'], default: '', description: 'Lọc thời gian Google (để trống = mọi thời điểm)' },
                  exclude: { type: 'string', example: 'intern, freelance', description: 'Từ khóa loại trừ (tùy chọn)' },
                  limit: { type: 'integer', default: 20, description: 'Số lượng CV sạch muốn gom' },
                  query: { type: 'string', description: 'Tùy chọn nâng cao: truyền thẳng câu Google X-Ray tự viết (sẽ bỏ qua role/skills)' }
                }
              },
              example: {
                role: 'PHP Developer, Backend Developer',
                skills: 'Laravel',
                location: 'Vietnam',
                type: 'pdf',
                timeRange: '',
                limit: 20
              }
            }
          }
        },
        responses: {
          201: {
            description: 'Job đã vào hàng đợi thành công',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    ok: { type: 'boolean', example: true },
                    job: {
                      type: 'object',
                      properties: {
                        id: { type: 'string', format: 'uuid' },
                        status: { type: 'string', enum: ['queued', 'running', 'paused_captcha', 'done', 'stopped', 'failed'] },
                        query: { type: 'string' },
                        targetLimit: { type: 'integer' },
                        totalFound: { type: 'integer' }
                      }
                    }
                  }
                }
              }
            }
          },
          400: { description: 'Thiếu role hoặc query' },
          401: { description: 'Thiếu hoặc sai x-api-key' }
        }
      },
      get: {
        tags: ['Jobs (Chrome Worker)'],
        summary: 'Danh sách các job quét gần đây',
        security: [{ ApiKeyAuth: [] }],
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 30, minimum: 1, maximum: 100 } }
        ],
        responses: { 200: { description: 'Danh sách job tóm tắt' } }
      }
    },
    '/api/jobs/{id}': {
      get: {
        tags: ['Jobs (Chrome Worker)'],
        summary: 'Lấy tiến trình, nhật ký & toàn bộ danh sách CV sạch của 1 job',
        description: 'Gọi lặp lại mỗi 3–5 giây cho tới khi `job.status === "done"`. Danh sách CV sạch nằm trong `job.results` (gồm tên, link PDF, Email, SĐT, thời gian đăng/cập nhật, kỹ năng).',
        security: [{ ApiKeyAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'ID của job trả về từ POST /api/jobs' }],
        responses: {
          200: {
            description: 'Chi tiết job & mảng kết quả CV sạch',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    ok: { type: 'boolean', example: true },
                    job: {
                      type: 'object',
                      properties: {
                        id: { type: 'string' },
                        status: { type: 'string', example: 'done' },
                        currentPage: { type: 'integer', example: 3 },
                        totalFound: { type: 'integer', example: 20 },
                        targetLimit: { type: 'integer', example: 20 },
                        logs: { type: 'array', items: { type: 'string' } },
                        results: { type: 'array', items: { $ref: '#/components/schemas/Candidate' } }
                      }
                    }
                  }
                }
              }
            }
          },
          404: { description: 'Không tìm thấy job' }
        }
      }
    },
    '/api/jobs/{id}/stop': {
      post: {
        tags: ['Jobs (Chrome Worker)'],
        summary: 'Dừng job đang chạy từ xa qua API (Chrome Worker sẽ tự đóng tab)',
        security: [{ ApiKeyAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Đã gửi lệnh dừng job' }, 404: { description: 'Không tìm thấy job' } }
      }
    },
    '/api/admin/cache/clear': {
      post: {
        tags: ['Admin'],
        summary: 'Xóa toàn bộ Search Cache trong RAM',
        responses: { 200: { description: 'Đã xóa cache' } }
      }
    },
    '/api/admin/client-keys': {
      get: {
        tags: ['Admin'],
        summary: 'Danh sách Client API Key đã cấp',
        responses: { 200: { description: 'Danh sách Client Key' } }
      },
      post: {
        tags: ['Admin'],
        summary: 'Tạo Client API Key mới cho đối tác',
        requestBody: {
          content: {
            'application/json': {
              schema: { type: 'object', properties: { name: { type: 'string', example: 'CRM Tuyển Dụng' } } }
            }
          }
        },
        responses: { 200: { description: 'Key mới được tạo' } }
      }
    },
    '/api/admin/client-keys/{id}': {
      patch: {
        tags: ['Admin'],
        summary: 'Khóa / mở Client API Key',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: { type: 'object', properties: { active: { type: 'boolean' } } }
            }
          }
        },
        responses: { 200: { description: 'Cập nhật thành công' } }
      },
      delete: {
        tags: ['Admin'],
        summary: 'Xóa Client API Key',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Đã xóa' } }
      }
    }
  }
};

module.exports = swaggerSpec;
