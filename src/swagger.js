/**
 * OpenAPI 3.0.3 Specification — CV Search API (X-Ray v2 / SearXNG)
 */
const { SUPPORTED_PLATFORMS } = require('./xray');

const DEFAULT_PLATFORMS = SUPPORTED_PLATFORMS.join(',');

const swaggerSpec = {
  openapi: '3.0.3',
  info: {
    title: 'CV Search API — X-Ray v2',
    version: '2.0.0',
    description:
      'API tìm kiếm ứng viên đa nền tảng (LinkedIn, Facebook, GitHub, PDF, Google Drive, Portfolio) sử dụng **X-Ray v2 (SearXNG self-host miễn phí 100%)**, lọc nhiễu tự động, xem chi tiết ứng viên, lưu kho chống trùng & xuất CSV.'
  },
  servers: [{ url: '/', description: 'Current Server' }],
  tags: [
    { name: 'Health', description: 'Trạng thái API, SearXNG & Cache' },
    { name: 'CV Search (X-Ray v2)', description: 'Tìm kiếm ứng viên, xem chi tiết URL & xem trước X-Ray Query' },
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
        description: 'Client API Key tạo tại /api/admin/client-keys (hoặc truyền ?api_key=...). Mở tự do nếu chưa tạo key nào.'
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
          contacts: {
            type: 'object',
            properties: {
              emails: { type: 'array', items: { type: 'string' } },
              phones: { type: 'array', items: { type: 'string' } }
            }
          },
          profiles: { type: 'object', additionalProperties: { type: 'string' } }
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
        summary: 'Kiểm tra trạng thái API, SearXNG & Cache',
        responses: { 200: { description: 'Trạng thái hệ thống' } }
      }
    },
    '/api/cv/search': {
      get: {
        tags: ['CV Search (X-Ray v2)'],
        summary: 'Tìm kiếm CV ứng viên đa nền tảng (mặc định X-Ray v2 / SearXNG)',
        description:
          'Quét song song đa nền tảng & nhiều trang qua SearXNG, tự động lọc bài HR/mẫu CV/sai từ khóa, trích xuất kỹ năng/cấp bậc/liên hệ và hỗ trợ TTL Cache.',
        security: [{ ApiKeyAuth: [] }],
        parameters: [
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
        ],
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
                    filtered_out: { type: 'integer' },
                    facets: { type: 'object' },
                    queries: { type: 'object' },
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
        description: 'Nhận cùng bộ tham số như `/api/cv/search`, trả về Server-Sent Events (`log`, `batch`, `done`). Đóng kết nối để dừng ngay lập tức.',
        security: [{ ApiKeyAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', required: true, schema: { type: 'string', default: 'React' } },
          { name: 'location', in: 'query', schema: { type: 'string', default: 'Ho Chi Minh' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
          { name: 'has_pdf', in: 'query', schema: { type: 'boolean', default: false } }
        ],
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
        summary: 'Xem trước câu X-Ray v2 Query sẽ gửi tới SearXNG',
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
    '/api/cv/saved/{id}': {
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
