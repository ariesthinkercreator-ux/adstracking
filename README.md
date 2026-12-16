# Ads Library Tracker

Gõ tên thương hiệu, tên miền hoặc link fanpage → trang quét trực tiếp **Meta Ad Library**, **Google Ads Transparency Center** và **TikTok Creative Center (Top Ads)** qua Apify, rồi hiện dashboard: so sánh nền tảng, tuổi creative, nhịp ra creative, Top Winner, danh sách có lọc.

## Cấu trúc
- `index.html` — dashboard
- `api/scan.js` — bắt đầu quét (hoặc trả kết quả đã lưu)
- `api/status.js` — theo dõi tiến độ, chuẩn hoá và lưu kết quả
- `api/recent.js` — danh sách thương hiệu đã quét gần đây
- `api/_lib.js` — gọi Apify, cache, chuẩn hoá dữ liệu
- `data.json` — bản mẫu HyperWork hiện khi chưa quét

## Biến môi trường (Vercel → Settings → Environment Variables)
| Tên | Bắt buộc | Mặc định | Ý nghĩa |
|---|---|---|---|
| `APIFY_TOKEN` | ✅ | — | API token của Apify (console.apify.com → Settings → API & Integrations) |
| `MAX_SCANS_PER_DAY` | | 20 | Số lượt quét mới tối đa mỗi ngày (kiểm soát chi phí) |
| `CACHE_HOURS` | | 24 | Kết quả được dùng lại trong bao nhiêu giờ |
| `ACTOR_META` / `ACTOR_GOOGLE` / `ACTOR_TIKTOK` | | xem `_lib.js` | Đổi bộ lấy dữ liệu Apify khác |

Kết quả quét được lưu trong key-value store `ads-tracker-cache` trên tài khoản Apify.

## Chi phí ước tính mỗi lượt quét
Meta ~0,005 $ + 0,0005 $/ad · Google ~0,0019 $/ad · TikTok ~0,0015 $/ad (cần proxy residential). Một thương hiệu cỡ 100–200 ad khoảng 0,15–0,40 $.
