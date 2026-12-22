// GET /api/status?key=…  →  tiến độ 3 lượt quét; khi xong thì chuẩn hoá, lưu cache và trả kết quả
const L = require('./_lib');
const DONE = ['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'];

module.exports = async (req, res) => {
  try {
    const key = String(req.query.key || '');
    if (!/^scan-[A-Z]{2}-[a-z0-9-]+$/.test(key)) return L.send(res, 400, { error: 'Thiếu key.' });
    const rec = await L.kvGet(key);
    if (!rec) return L.send(res, 404, { error: 'Không tìm thấy lượt quét.' });
    if (rec.status === 'done') return L.send(res, 200, { key, ...rec, fromCache: true });

    const runs = rec.runs;
    await Promise.all(Object.entries(runs).map(async ([s, r]) => {
      if (!r.id || DONE.includes(r.status)) return;
      const d = await L.apify(`/actor-runs/${r.id}`);
      r.status = d.data.status; r.datasetId = d.data.defaultDatasetId;
      r.items = d.data.stats && d.data.stats.itemCount; r.msg = d.data.statusMessage || '';
    }));
    const allDone = Object.values(runs).every(r => !r.id || DONE.includes(r.status));
    if (!allDone) { await L.kvPut(key, rec); return L.send(res, 202, { key, status: 'running', runs, query: rec.query }) }

    const checked = L.today(), ads = [], sources = {};
    for (const [s, r] of Object.entries(runs)) {
      if (r.status !== 'SUCCEEDED') { sources[s] = { ok: false, error: r.error || r.status }; continue }
      const items = await L.apify(`/datasets/${r.datasetId}/items?clean=true&limit=1000`);
      const list = (Array.isArray(items) ? items : []).map(it => L.NORM[s](it, rec.query, checked)).filter(a => a.id.length > 1);
      const seen = new Set(); for (const a of list) if (!seen.has(a.id)) { seen.add(a.id); ads.push(a) }
      sources[s] = { ok: true, count: seen.size, run: r.id, ...(seen.size ? {} : { note: String(r.msg || '').slice(0, 300) }) };
    }
    if (rec.seed) {
      const t = L.ttRecord(rec.seed.id, rec.seed, rec.query, checked);
      if (!ads.some(x => x.id === t.id)) ads.unshift(t);
      sources.tiktok = { ok: true, count: ads.filter(x => x.platform === 'TikTok').length };
    }
    const out = { status: 'done', seed: rec.seed || null, startedAt: rec.startedAt, finishedAt: Date.now(), checked, query: rec.query, sources, ads };
    await L.kvPut(key, out);
    L.send(res, 200, { key, ...out });
  } catch (e) { L.send(res, e.code || 500, { error: String(e.message || e) }) }
};
