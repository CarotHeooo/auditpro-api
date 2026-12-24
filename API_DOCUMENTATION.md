# API AuditPro (trích từ router)

Xác thực: `Authorization: Bearer <token phiên>`. Lỗi trả JSON `{ "error": "..." }` kèm mã HTTP. Tham số và response chi tiết: xem handler tương ứng và test/api.test.mjs.

| Method | Đường dẫn |
|---|---|
| GET | /api/admin/users |
| POST | /api/admin/users |
| GET | /health |
| POST | /telegram/webhook |
| POST | /api/auth/bootstrap |
| POST | /api/auth/login |
| mọi / xem mã | /api/auth/register |
| GET | /api/auth/me |
| POST | /api/auth/logout |
| POST | /api/auth/logout-all |
| GET | /api/auth/sessions |
| DELETE | /api/auth/sessions/… |
| POST | /api/auth/change-password |
| mọi / xem mã | /api/admin/… |
| POST | /api/telegram/link-code |
| DELETE | /api/telegram/link |
| GET | /api/telegram/test |
| POST | /api/telegram |
| POST | /api/telegram/set-webhook |
| GET | /api/telegram/info |
| POST | /api/backup |
| GET | /api/backups |
| DELETE | /api/backup/… |
| DELETE | /api/backups |
| DELETE | /api/cloud-data |
| GET | /api/backup/… |
| POST | /api/sync/push |
| GET | /api/sync/pull |
| POST | /api/files/upload |
| GET | /api/files/… |
| GET | /api/ai/status |
| POST | /api/ai/chat |
