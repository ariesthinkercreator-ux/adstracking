// Đọc dữ liệu từ Google Sheet (tab "ads" và "summaries") và trả về JSON cho dashboard.
// Sheet cần chia sẻ "Bất kỳ ai có đường liên kết: Người xem".
const SHEET_ID = process.env.SHEET_ID || '1K6x7SgfQw3NLY5jxW86dBQxLwc7T7MBdiVwMIMtF_vE';

function parseCsv(t) {
  const R = []; let r = [], v = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { v += '"'; i++ } else q = false } else v += c }
    else if (c === '"') q = true;
    else if (c === ',') { r.push(v); v = '' }
    else if (c === '\n') { r.push(v); R.push(r); r = []; v = '' }
    else if (c !== '\r') v += c;
  }
  if (v || r.length) { r.push(v); R.push(r) }
  return R;
}
async function tab(name) {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(name)}`;
  const res = await fetch(url, { redirect: 'follow' });
  const text = await res.text();
  if (!res.ok || /^\s*</.test(text)) throw new Error(`Không đọc được tab "${name}" (HTTP ${res.status}). Kiểm tra quyền chia sẻ của Sheet.`);
  const rows = parseCsv(text.trim());
  const head = rows.shift().map(h => h.trim());
  return rows.filter(r => r.some(x => x.trim())).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}
module.exports = async (req, res) => {
  try {
    const [ads, sumRows] = await Promise.all([tab('ads'), tab('summaries')]);
    const by = {};
    for (const s of sumRows) {
      if (!s.brand) continue;
      const b = by[s.brand] ||= { brand: s.brand, date: s.date };
      if (s.date > b.date) b.date = s.date;
      const ch = (s.channel || '').toLowerCase();
      const o = b[ch] ||= {};
      if (s.ads !== '') o[s.placement] = Number(s.ads);
      if (s.note) { if (ch === 'google' && s.placement === 'total') o.window = s.note; else o.note = s.note; }
      if (ch === 'tiktok' && s.ads === '') o.status = 'Chưa có dữ liệu';
    }
    const out = ads.filter(a => a.brand && /^\d{4}-\d\d-\d\d$/.test(a.start)).map((a, i) => ({ id: a.adId || 'row' + (i + 2), ...a, status: a.status === 'stopped' ? 'stopped' : 'active' }));
    const latest = out.reduce((m, a) => (a.checked > m ? a.checked : m), '');
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    res.status(200).json({ source: 'sheet', exported: latest, ads: out, summaries: Object.values(by) });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
};
