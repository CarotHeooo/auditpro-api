# AuditPro • Backend auditpro-api

Đọc package.json, script/build.mjs và test/api.test.mjs trước khi sửa mã.

- Không sửa trực tiếp worker.js. Sửa src/*.js. Trình build ghép theo thứ tự tên, loại trừ danh sách OLD. Đặt tiền tố số cho tệp mới theo phụ thuộc. Không tạo bản sao router hoặc khôi phục các mảnh cũ.
- Dùng Node 24. Chạy npm run build, node script/build.mjs --check và npm test từ gốc kho. Đưa worker.js được sinh cùng thay đổi nguồn vào bản giao. Lưu kiểm thử API trong test/api.test.mjs.
- Kiểm tra quyền và phạm vi tài khoản ở máy chủ cho mọi đường ghi, kể cả Telegram. Kiểm tra chỉ đọc, truy cập khác công ty, chứng từ khóa kỳ, tệp dùng chung và yêu cầu lặp. Không bỏ qua lỗi đọc dữ liệu khi quyết định cho phép xóa.
- Khi sửa đồng bộ, kiểm tra phân trang, giới hạn dung lượng, các bản ghi có cùng thời điểm, xung đột và xóa ở máy khác. Khi sửa AI, kiểm tra timeout, 429, giới hạn token và bảo vệ dữ liệu bí mật.
- Khi thay đổi hợp đồng API hoặc logic chung, kiểm tra cả client cũ và mới. Chạy node quality/run.mjs từ kho frontend bên cạnh nếu có. Nêu rõ phần liên kho chưa kiểm tra.

## Trước khi sửa
- Đọc yêu cầu mới nhất, xem git status và diff nếu có Git. Giữ mọi sửa đổi có sẵn của người dùng. Xác định nguồn, nơi gọi, dữ liệu lưu và kiểm thử liên quan.
- Giới hạn thay đổi trong nhiệm vụ. Không tự viết lại cả mô-đun, đổi tên API, thay thư viện, đổi giao diện hay định dạng hàng loạt. Tệp mã mới dùng kebab-case, hàm dùng camelCase theo quy ước hiện có.
- Khi sửa lỗi, tái hiện trước và thêm ca hồi quy. Không xóa hoặc nới điều kiện kiểm thử để lấy kết quả xanh. Giữ quy tắc này đồng bộ trong AGENTS.md, CLAUDE.md, GEMINI.md và .github/copilot-instructions.md khi được yêu cầu sửa hướng dẫn.

## Bảo toàn dữ liệu
- Kiểm tra đúng công ty, kỳ, quyền, khóa sổ và liên kết chứng từ. Không tự xóa dữ liệu, ghi đè xung đột, bỏ qua bản ghi đã xóa hoặc mở khóa kỳ. Thay đổi cấu trúc lưu cần kiểm tra dữ liệu cũ và đường khôi phục.
- Số tiền không hợp lệ hoặc thiếu phải được phân biệt với 0. Kiểm tra đơn vị, quy tắc làm tròn, ngày hợp lệ, cân Nợ và Có. Với quy định thuế, xác minh nguồn và kỳ hiệu lực. Thiếu bằng chứng thì ghi cần xác nhận.
- Không coi gợi ý AI là chứng từ. Kết luận phải truy ra số liệu, phép tính và nguồn. Không tự ghi sổ từ câu trả lời AI.
- Chỉ dùng dữ liệu kiểm thử tách biệt. Không đưa khóa, token hay dữ liệu khách hàng vào Git và log. Không gửi tệp ra dịch vụ thật hoặc triển khai nếu chưa được phép.

## Kiểm chứng và bàn giao
- Chạy thử luồng bị tác động với đầu vào hợp lệ, sai, thiếu và trùng. Kiểm tra lưu, mở lại và xuất tệp nếu liên quan. Sửa lỗi phát hiện được và chạy lại cả ca lỗi và các ca liên quan.
- Kiểm tra diff cuối. Chỉ bàn giao tệp thay đổi đúng đường dẫn, gồm nguồn và kết quả build cần thiết. Nếu giao ZIP, giải nén đè lên bản sao sạch đúng phiên bản rồi chạy kiểm tra.
- Báo bằng tiếng Việt, kèm bảng ca thử, kết quả và bằng chứng. Phân biệt mô phỏng với dịch vụ thật. Ghi CHƯA TEST và lý do cho phần chưa chạy.
