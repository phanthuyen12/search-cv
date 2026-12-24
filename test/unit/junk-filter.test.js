/**
 * Unit tests: telling junk (job descriptions, course material, articles, ads, resource repos)
 * from real candidates. Synthetic data only. Case IDs map to qa/test-cases.md (TC-JUNK-*).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { ROOT } = require('../helpers/sandbox');

const { analyzeCandidate } = require(path.join(ROOT, 'src', 'analyzer'));
const run = (item, keyword) => analyzeCandidate(item, { keyword, skills: [], location: '' });

test.describe('Lọc rác (src/analyzer.js)', () => {
  test('TC-JUNK-001 PDF mô tả công việc (JD) tiếng Anh/Việt không phải CV', () => {
    const en = run({ platform: 'pdf', url: 'https://acme.example/jd/marketing-executive.pdf', title: 'Marketing Executive', snippet: 'Requirements: Bachelor degree. Skills: SEO. Education: Marketing. Benefits: 13th salary.' }, 'Marketing');
    const vi = run({ platform: 'pdf', url: 'https://acme.example/files/nhan-vien-marketing.pdf', title: 'Nhân viên Marketing', snippet: 'Mô tả công việc: lên kế hoạch. Kỹ năng: giao tiếp. Quyền lợi: BHXH.' }, 'Marketing');
    assert.equal(en.is_cv_document, false);
    assert.equal(vi.is_cv_document, false);
  });

  test('TC-JUNK-002 slide khoá học / ebook PDF không phải CV', () => {
    const slide = run({ platform: 'pdf', url: 'https://uni.example/slides/dm-week3.pdf', title: 'Digital Marketing - Week 3', snippet: 'Learning objective: understand SEO. Skills you will gain: content.' }, 'Marketing');
    const ebook = run({ platform: 'pdf', url: 'https://blog.example/marketing-101-ebook.pdf', title: 'Marketing 101 ebook', snippet: 'Chapter 1. Education is key...' }, 'Marketing');
    assert.equal(slide.is_cv_document, false);
    assert.equal(ebook.is_cv_document, false);
  });

  test('TC-JUNK-003 JD không nói rõ quyền lợi nhưng không có tên người/liên hệ vẫn bị loại', () => {
    const c = run({ platform: 'pdf', url: 'https://acme.example/f/position.pdf', title: 'Position Overview', snippet: 'Requirements: 2 years experience. Skills: Excel. Education: university.' }, 'Excel');
    assert.equal(c.is_cv_document, false);
  });

  test('TC-JUNK-004 CV ngành ngoài IT (Kế toán) có tên + chức danh trong tiêu đề được giữ dù không có chữ "CV"', () => {
    const c = run({ platform: 'pdf', url: 'https://site.example/tran-minh-anh-ke-toan.pdf', title: 'Trần Minh Anh - Kế toán tổng hợp', snippet: 'Kế toán tổng hợp, thành thạo MISA' }, 'Kế toán');
    assert.equal(c.candidate_name, 'Trần Minh Anh');
    assert.equal(c.is_cv_document, true);
  });

  test('TC-JUNK-005 CV có "Mức lương mong muốn: thỏa thuận" / "requirements gathering" không bị coi là JD', () => {
    const vi = run({ platform: 'pdf', url: 'https://x.example/ho-thi-f.pdf', title: 'Hồ Thị F', snippet: 'Mục tiêu nghề nghiệp: kế toán. Mức lương mong muốn: thỏa thuận.' }, 'Kế toán');
    const en = run({ platform: 'pdf', url: 'https://x.example/CV_Pham_Van_E.pdf', title: 'CV_Pham_Van_E', snippet: 'React developer. Experience: requirements gathering' }, 'React');
    const drive = run({ platform: 'gdrive', url: 'https://drive.google.com/file/d/abc/view', title: 'marketing_resume.pdf', snippet: 'Marketing intern' }, 'Marketing');
    assert.equal(vi.is_cv_document, true);
    assert.equal(en.is_cv_document, true);
    assert.equal(drive.is_cv_document, true);
  });

  test('TC-JUNK-006 bài báo LinkedIn Pulse, post bán khoá học, repo awesome-list -> is_non_candidate', () => {
    const pulse = run({ platform: 'linkedin', url: 'https://www.linkedin.com/pulse/5-xu-huong-marketing-2026', title: '5 xu hướng Marketing 2026', snippet: 'Marketing thay đổi với AI' }, 'Marketing');
    const ad = run({ platform: 'facebook', url: 'https://www.facebook.com/groups/1/posts/2', title: 'Khoá học Marketing online', snippet: 'Đăng ký ngay, giảm 50% hôm nay' }, 'Marketing');
    const repo = run({ platform: 'github', url: 'https://github.com/someone/awesome-react', title: 'awesome-react: A collection of awesome things', snippet: 'React ecosystem' }, 'React');
    assert.equal(pulse.is_non_candidate, true);
    assert.equal(ad.is_non_candidate, true);
    assert.equal(repo.is_non_candidate, true);
  });

  test('TC-JUNK-007 người tìm việc có nhắc "khoá học" hoặc không có tên vẫn là ứng viên', () => {
    const a = run({ platform: 'facebook', url: 'https://www.facebook.com/groups/1/posts/3', title: 'Group việc làm', snippet: 'Mình đã học khóa học Digital Marketing, hiện đang tìm việc' }, 'Marketing');
    const b = run({ platform: 'facebook', url: 'https://www.facebook.com/groups/1/posts/4', title: 'Việc làm Marketing HCM', snippet: 'Em đang tìm việc Marketing, 2 năm kinh nghiệm' }, 'Marketing');
    assert.equal(a.is_non_candidate, false);
    assert.equal(b.is_non_candidate, false);
  });

  test('TC-JUNK-008 từ khoá khớp nguyên từ: Java≠JavaScript, AI≠mail; React khớp ReactJS, Developer khớp Developers', () => {
    const js = run({ platform: 'linkedin_profile', url: 'https://www.linkedin.com/in/tran-van-a', title: 'Tran Van A - JavaScript Developer', snippet: 'JavaScript' }, 'Java');
    const ai = run({ platform: 'linkedin', url: 'https://www.linkedin.com/posts/x-1', title: 'Chia sẻ email', snippet: 'cách gửi mail hiệu quả' }, 'AI');
    const rjs = run({ platform: 'linkedin_profile', url: 'https://www.linkedin.com/in/le-d', title: 'Le Van D - ReactJS Developers', snippet: '' }, 'React Developer');
    assert.equal(js.keyword_matched, false);
    assert.equal(ai.keyword_matched, false);
    assert.equal(rjs.keyword_matched, true);
  });

  test('TC-JUNK-009 cần khớp 1 chữ đặc trưng (chữ chung như "Developer" không đủ); "OR" chỉ cần một vế; không có từ khoá -> null', () => {
    // Snippet is ~150 chars: Google matched the full file, so one distinctive word ("Laravel") is enough
    const laravel = run({ platform: 'pdf', url: 'http://dev.example/se.pdf', title: 'PHAM GIA BAO - Fullstack Developer', snippet: 'Built CMS and LMS platforms in Laravel, React' }, '("PHP Developer" OR "Backend Developer") "Laravel"');
    const genericOnly = run({ platform: 'linkedin_profile', url: 'https://www.linkedin.com/in/bui-i', title: 'Bui Van I - Senior Java Developer', snippet: '' }, 'React Developer');
    const orKw = run({ platform: 'linkedin_profile', url: 'https://www.linkedin.com/in/dang-h', title: 'Dang Van H - Vue.js Developer', snippet: '' }, 'React OR Vue');
    const none = analyzeCandidate({ source_url: 'https://example.com/cv/le-van-c', title: 'Le Van C CV' });
    assert.equal(laravel.keyword_matched, true);
    assert.equal(genericOnly.keyword_matched, false, 'chỉ khớp "Developer" thì không tính');
    assert.equal(orKw.keyword_matched, true);
    assert.equal(none.keyword_matched, null);
  });

  test('TC-JUNK-011 PDF đứng tên người nhưng snippet không có mục CV vẫn là CV; tên kiểu camelCase không phải người', () => {
    const named = run({ platform: 'pdf', url: 'https://www.doangia.net/files/HuuHa_Doan_Resume.pdf', title: 'HUU HA DOAN', snippet: 'Working as php developer in Warehouse team using laravel framework ... Dalat University' }, 'Laravel');
    const report = run({ platform: 'pdf', url: 'https://topdev.example/report.pdf', title: 'EN_TopDev_VietnamITMarketR...', snippet: 'React, Java, Laravel are ... Vietnam Web Summit' }, 'Laravel');
    assert.equal(named.candidate_name, 'Huu Ha Doan');
    assert.equal(named.is_cv_document, true);
    assert.equal(report.candidate_name, null);
    assert.equal(report.is_cv_document, false);
  });

  test('TC-JUNK-010 chức danh ngoài IT không bị nhận nhầm là tên người', () => {
    const c = run({ platform: 'pdf', url: 'https://acme.example/f/x.pdf', title: 'Marketing Executive', snippet: '' }, 'Marketing');
    assert.equal(c.candidate_name, null);
  });
});
