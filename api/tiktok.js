// GET /api/tiktok?id=…&country=VN  →  chi tiết 1 mẫu Top Ad trên TikTok Creative Center (cache 7 ngày)
const L = require('./_lib');
module.exports = async (req, res) => {
  try {
    const id = String(req.query.id || '').match(/\d{8,25}/)?.[0];
    if (!id) return L.send(res, 400, { error: 'Thiếu mã mẫu quảng cáo.' });
    const country = /^[A-Z]{2}$/.test(String(req.query.country || '')) ? req.query.country : 'VN';
    const key = `tt-${id}`;
    let d = await L.kvGet(key);
    if (!d || Date.now() - (d.at || 0) > 7 * 864e5) { d = { ...(await L.fetchCC(id, country)), at: Date.now() }; await L.kvPut(key, d) }
    res.setHeader('Cache-Control', 's-maxage=3600');
    res.status(200).json(d);
  } catch (e) { L.send(res, e.code || 500, { error: String(e.message || e) }) }
};
