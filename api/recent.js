// GET /api/recent  →  các thương hiệu đã quét gần đây (để hiện nút chọn nhanh)
const L = require('./_lib');
module.exports = async (req, res) => {
  try {
    const keys = await L.apify(`/key-value-stores/${await (async () => { const r = await L.apify('/key-value-stores?name=' + encodeURIComponent(process.env.CACHE_STORE || 'ads-tracker-cache'), { method: 'POST' }); return r.data.id })()}/keys?limit=1000`);
    const items = (keys.data.items || []).filter(k => k.key.startsWith('scan-')).sort((a, b) => b.lastModifiedAt?.localeCompare?.(a.lastModifiedAt) || 0).slice(0, 12);
    const list = (await Promise.all(items.map(async k => { const r = await L.kvGet(k.key); return r && r.status === 'done' ? { key: k.key, q: r.query.q, label: r.query.label, country: r.query.country, finishedAt: r.finishedAt, n: r.ads.length } : null }))).filter(Boolean);
    res.setHeader('Cache-Control', 's-maxage=60');
    res.status(200).json({ list });
  } catch (e) { L.send(res, e.code || 500, { error: String(e.message || e) }) }
};
