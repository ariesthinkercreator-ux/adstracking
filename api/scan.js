// POST /api/scan {q, country, force}  →  kết quả cache, hoặc bắt đầu 3 lượt quét Apify
const L = require('./_lib');

module.exports = async (req, res) => {
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const src = { ...req.query, ...body };
    const p = L.parseQuery(src.q);
    if (!p.q) return L.send(res, 400, { error: 'Nhập tên thương hiệu, tên miền hoặc link fanpage.' });
    const country = /^[A-Z]{2}$/.test(String(src.country || '').toUpperCase()) ? String(src.country).toUpperCase() : 'VN';
    const key = `scan-${country}-${L.slug(p.adsLib ? 'adslib-' + (p.adsLib.match(/view_all_page_id=(\d+)/) || [, p.label])[1] : p.fbPage || p.domain || p.label)}`;

    const cached = await L.kvGet(key);
    const fresh = cached && cached.status === 'done' && Date.now() - cached.finishedAt < L.CACHE_HOURS * 3600e3;
    if (cached && cached.status === 'done' && (fresh || !src.force)) return L.send(res, 200, { key, ...cached, fromCache: true, stale: !fresh });
    if (cached && cached.status === 'running' && Date.now() - cached.startedAt < 15 * 60e3) return L.send(res, 202, { key, status: 'running', runs: cached.runs, query: cached.query });

    // giới hạn số lượt quét mới mỗi ngày để kiểm soát chi phí
    const ck = `count-${L.today()}`;
    const used = (await L.kvGet(ck)) || 0;
    if (used >= L.MAX_SCANS) return L.send(res, 429, { error: `Đã hết ${L.MAX_SCANS} lượt quét mới hôm nay. Các thương hiệu đã quét vẫn xem được.` });
    await L.kvPut(ck, used + 1);

    const inp = L.inputs(p, country);
    const runs = {};
    await Promise.all(Object.keys(L.ACTORS).map(async s => {
      try {
        const r = await L.apify(`/acts/${L.ACTORS[s]}/runs?timeout=600`, { method: 'POST', body: JSON.stringify(inp[s]) });
        runs[s] = { id: r.data.id, status: r.data.status };
      } catch (e) { runs[s] = { error: String(e.message || e) } }
    }));
    const rec = { status: 'running', startedAt: Date.now(), runs, query: { ...p, country } };
    await L.kvPut(key, rec);
    L.send(res, 202, { key, ...rec });
  } catch (e) { L.send(res, e.code || 500, { error: String(e.message || e) }) }
};
