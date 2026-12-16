# Ads Library Tracker

Dashboard theo dõi quảng cáo đối thủ (Meta Ad Library, Google Ads Transparency, TikTok).

- Dữ liệu: Google Sheet "Ads Tracker – Dữ liệu" (tab `ads`, `summaries`, `huong-dan`)
- `api/data.js` — hàm Vercel đọc Sheet (cache 60 giây) và trả JSON cho dashboard
- `index.html` — dashboard
- `data.json` — bản lưu dự phòng, dùng khi không đọc được Sheet

Cập nhật dữ liệu: thêm hoặc sửa dòng trong Sheet, trang tự cập nhật sau khoảng 1 phút.
Đổi Sheet khác: đặt biến môi trường `SHEET_ID` trên Vercel.
Sheet cần chia sẻ "Bất kỳ ai có đường liên kết: Người xem".
