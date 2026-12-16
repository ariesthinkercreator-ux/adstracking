// GET /api/health → kiểm tra cấu hình (chỉ hiện TÊN biến, không hiện giá trị)
module.exports = (req, res) => {
  const names = Object.keys(process.env).filter(k => /apify/i.test(k));
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ok: true, hasToken: names.some(k => (process.env[k] || '').trim().length > 10), apifyVarNames: names, env: process.env.VERCEL_ENV || null, commit: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) });
};
