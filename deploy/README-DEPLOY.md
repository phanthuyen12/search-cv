# Hướng dẫn Deploy CV Search API + Chrome Extension Worker lên Ubuntu Server

## Bước 1: Copy thư mục `cv-search-api` lên Ubuntu Server
```bash
scp -r /Users/p.thuyen/Documents/AETRADRING/3HSTATION/extentionV6/cv-search-api user@YOUR_SERVER_IP:~/cv-search-api
ssh user@YOUR_SERVER_IP
cd ~/cv-search-api
```

## Bước 2: Cài đặt & chạy Backend API (cổng 3099)
```bash
chmod +x deploy/*.sh
bash deploy/ubuntu-setup.sh
```
Sau bước này:
- **Web Hub:** `http://YOUR_SERVER_IP:3099`
- **Swagger UI:** `http://YOUR_SERVER_IP:3099/api-docs`
- Nên mở tab **API Keys đối tác** trên Web Hub để tạo 1 `x-api-key` bảo vệ API trước khi public.

## Bước 3: Bật Chrome Extension Worker + noVNC (cổng 6080)
```bash
bash deploy/start-chrome-worker.sh
```
1. Mở trình duyệt máy bạn vào `http://YOUR_SERVER_IP:6080/vnc.html` để thấy màn hình Chrome trên Ubuntu.
2. Bấm vào icon Extension **CV Finder Admin** → tab **Cài đặt kết nối**:
   - Địa chỉ Server: `http://localhost:3099`
   - Điền `x-api-key` (nếu đã tạo)
   - Tick **Bật chế độ Server Worker** → bấm **Lưu cài đặt**.

## Bước 4: Gọi Public API từ bất kỳ hệ thống nào
### Tạo Job tìm CV mới (Google X-Ray PDF)
```bash
curl -X POST http://YOUR_SERVER_IP:3099/api/jobs \
  -H "Content-Type: application/json" \
  -H "x-api-key: YOUR_API_KEY" \
  -d '{
    "role": "PHP Developer, Backend Developer",
    "skills": "Laravel",
    "location": "Vietnam",
    "type": "pdf",
    "timeRange": "qdr:m",
    "limit": 30
  }'
```
### Kiểm tra tiến trình & lấy danh sách CV sạch (Email, SĐT, Thời gian)
```bash
curl -H "x-api-key: YOUR_API_KEY" http://YOUR_SERVER_IP:3099/api/jobs/<JOB_ID>
```
*(Nếu `status` là `paused_captcha`, mở `http://YOUR_SERVER_IP:6080/vnc.html` xác nhận trên tab Chrome rồi bấm **Tiếp tục tìm**).*

### Dừng Job từ xa
```bash
curl -X POST -H "x-api-key: YOUR_API_KEY" http://YOUR_SERVER_IP:3099/api/jobs/<JOB_ID>/stop
```
