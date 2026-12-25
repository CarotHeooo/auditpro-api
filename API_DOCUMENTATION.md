# API AuditPro (v2.4.14)

Xác thực: `Authorization: Bearer <token phiên>`. Lỗi trả JSON `{ "error": "...", "code": "..." }` kèm mã HTTP. Tham số và response chi tiết: xem handler tương ứng và `test/api.test.mjs`.

## Quy tắc bảo mật & giới hạn chung
- **CORS:** Mặc định chỉ cho phép `ALLOWED_ORIGIN`. Chỉ mở `http://localhost:*` / `http://127.0.0.1:*` khi đặt biến môi trường `ALLOW_LOCALHOST=1`.
- **Upload file (`POST /api/files/upload`):** Giới hạn **10 MB**/file. Ánh xạ chặt **đuôi file ↔ MIME type** (ví dụ `.png` chỉ nhận `image/png`, không chấp nhận `application/octet-stream` bừa bãi) và kiểm tra magic bytes cho PDF, PNG, JPEG, GIF, WebP, XLSX/DOCX (ZIP), XLS/DOC (OLE2).
- **File văn bản (`.csv`, `.txt`, `.xml`, `.json`):** Do không có magic bytes cố định, backend kiểm tra chặn mã HTML/SVG/script (`<!doctype html`, `<html`, `<script`, `<svg`, `<?php`) và khi tải về (`GET /api/files/…`) luôn trả kèm `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` + `Cache-Control: private, no-store`.
- **Hạn mức Cloud AI (`POST /api/ai/chat` và bot Telegram `/ai`):** **15 lượt/phút** và **120 lượt/24 giờ** trên mỗi tài khoản (dùng chung bộ đếm cho action `ai_chat` và `telegram_ai`). Backend kiểm tra provider khả dụng và hỗ trợ vision **trước** khi giữ slot; nếu tất cả provider đều lỗi, slot sẽ được hoàn lại.
- **Mã lỗi thường gặp:** `RATE_LIMITED` (HTTP 429, kèm `Retry-After`), `OCR_NO_VISION_PROVIDER` (HTTP 503), `NO_AI_SECRETS` (HTTP 503), `OCR_VISION_UNAVAILABLE` (HTTP 502), `AI_UNAVAILABLE` (HTTP 502), `MUST_CHANGE_PASSWORD` (HTTP 403), `INTERNAL_ERROR` (HTTP 500).
- **Xử lý lỗi nội bộ:** Chi tiết lỗi hệ thống chỉ ghi vào `console.error` phía server; client/Telegram nhận thông báo và mã lỗi chung.

## Danh sách endpoint

| Method | Đường dẫn | Quyền | Ghi chú |
|---|---|---|---|
| GET | `/health` | Công khai | Trả phiên bản (`VERSION`), trạng thái Telegram |
| POST | `/telegram/webhook` | Secret header | Yêu cầu `X-Telegram-Bot-Api-Secret-Token` khớp `TELEGRAM_WEBHOOK_SECRET` |
| POST | `/api/auth/bootstrap` | `AUTH_TOKEN` | Tạo admin đầu tiên (chỉ chạy 1 lần) |
| POST | `/api/auth/login` | Công khai | Đăng nhập, trả `token` phiên (14 ngày) |
| ALL | `/api/auth/register` | Bị chặn (403) | AuditPro không cho tự đăng ký |
| GET | `/api/auth/me` | Đã đăng nhập | Thông tin user hiện tại và trạng thái Telegram |
| POST | `/api/auth/logout` | Đã đăng nhập | Hủy phiên hiện tại |
| POST | `/api/auth/logout-all` | Đã đăng nhập | Hủy mọi phiên của tài khoản |
| GET | `/api/auth/sessions` | Đã đăng nhập | Liệt kê phiên đang hoạt động |
| DELETE | `/api/auth/sessions/…` | Đã đăng nhập | Hủy một phiên theo ID |
| POST | `/api/auth/change-password` | Đã đăng nhập | Đổi mật khẩu (bắt buộc khi `must_change_password=1`) |
| GET | `/api/admin/users` | Admin | Danh sách tài khoản |
| POST | `/api/admin/users` | Admin | Tạo tài khoản mới |
| ALL | `/api/admin/…` | Admin | Quản trị tài khoản |
| POST | `/api/telegram/link-code` | Đã đăng nhập | Sinh mã liên kết Telegram 6 số |
| DELETE | `/api/telegram/link` | Đã đăng nhập | Hủy liên kết Telegram |
| GET | `/api/telegram/test` | Đã đăng nhập | Gửi tin nhắn kiểm tra Telegram |
| POST | `/api/telegram` | Đã đăng nhập | Gửi thông báo qua Telegram |
| POST | `/api/telegram/set-webhook` | Admin / `AUTH_TOKEN` | Cài đặt webhook Telegram |
| GET | `/api/telegram/info` | Admin / `AUTH_TOKEN` | Thông tin bot & webhook |
| POST | `/api/backup` | Đã đăng nhập | Tạo bản sao lưu (tối đa 5 MB JSON) |
| GET | `/api/backups` | Đã đăng nhập | Liệt kê tối đa 50 bản sao lưu của tài khoản |
| GET | `/api/backup/…` | Đã đăng nhập | Tải chi tiết một bản sao lưu |
| DELETE | `/api/backup/…` | Đã đăng nhập | Xóa một bản sao lưu |
| DELETE | `/api/backups` | Đã đăng nhập | Xóa toàn bộ bản sao lưu của tài khoản |
| DELETE | `/api/cloud-data` | Đã đăng nhập | Xóa dữ liệu `records` và file R2 của tài khoản (`?includeAccounting=1` để xóa cả backup kế toán) |
| POST | `/api/sync/push` | Đã đăng nhập | Đẩy dữ liệu đồng bộ lên D1 |
| GET | `/api/sync/pull` | Đã đăng nhập | Kéo dữ liệu đồng bộ từ D1 |
| POST | `/api/files/upload` | Đã đăng nhập | Tải lên bằng chứng (tối đa 10 MB, kiểm tra ext↔MIME & magic bytes) |
| GET | `/api/files` | Đã đăng nhập | Liệt kê file của chính tài khoản (`evidence/<account_id>/`) |
| GET | `/api/files/…` | Đã đăng nhập | Tải xuống file của chính tài khoản (`attachment` + `nosniff`) |
| DELETE | `/api/files/…` | Đã đăng nhập | Xóa file của chính tài khoản |
| GET | `/api/ai/status` | Đã đăng nhập (mọi role) | Trả `any_configured` và danh sách provider (`provider`, `configured`, `default_model`, `vision_model`, `supports_images`) |
| POST | `/api/ai/chat` | Đã đăng nhập (mọi role) | Proxy gọi AI (chống prompt injection trong system prompt, hỗ trợ `fallback_used`, rate-limit 15/phút & 120/24 giờ, action `ai_chat`) |
