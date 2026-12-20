// Dùng chung cho các hàm /api: gọi Apify, cache kết quả, chuẩn hoá dữ liệu 3 nguồn.
const TOKEN = (process.env.APIFY_TOKEN || process.env.APIFY_API_TOKEN || process.env.APIFY_KEY || process.env.APIFY || process.env.APIFY_API_KEY || process.env.apify_token || '').trim();
const API = 'https://api.apify.com/v2';
const STORE = process.env.CACHE_STORE || 'ads-tracker-cache';
const CACHE_HOURS = Number(process.env.CACHE_HOURS || 24);
const MAX_SCANS = Number(process.env.MAX_SCANS_PER_DAY || 20);

const ACTORS = {
  meta: process.env.ACTOR_META || 'automation-lab~facebook-ads-library',
  google: process.env.ACTOR_GOOGLE || 'silva95gustavo~google-ads-scraper',
  tiktok: process.env.ACTOR_TIKTOK || 'datapeak~tiktok-creative-center',
};

const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); // giờ Việt Nam
const daysAgo = n => new Date(Date.now() + 7 * 3600e3 - n * 864e5).toISOString().slice(0, 10);

async function apify(path, opts = {}) {
  if (!TOKEN) throw Object.assign(new Error('Chưa cấu hình APIFY_TOKEN trên Vercel.'), { code: 500 });
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${API}${path}${sep}token=${TOKEN}`, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
  });
  if (res.status === 404 && opts.allow404) return null;
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`Apify ${res.status}: ${text.slice(0, 200)}`), { code: 502 });
  try { return JSON.parse(text) } catch { return text }
}

let storeId = null;
async function store() {
  if (storeId) return storeId;
  const r = await apify(`/key-value-stores?name=${encodeURIComponent(STORE)}`, { method: 'POST' });
  return (storeId = r.data.id);
}
const kvGet = async key => apify(`/key-value-stores/${await store()}/records/${encodeURIComponent(key)}`, { allow404: true });
const kvPut = async (key, val) => apify(`/key-value-stores/${await store()}/records/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify(val) });

const slug = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'x';

// Phân tích ô tìm kiếm: tên thương hiệu, tên miền, link fanpage
function parseQuery(raw) {
  const q = String(raw || '').trim().slice(0, 100);
  let label = q, domain = '', fbPage = '', adsLib = '';
  const url = /^https?:\/\//i.test(q) ? q : (/^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(q) ? 'https://' + q : '');
  if (url) {
    try {
      const u = new URL(url), host = u.hostname.replace(/^www\.|^m\./, '');
      if (/facebook\.com$/.test(host) && /^\/ads\/library/.test(u.pathname)) { adsLib = u.href; label = u.searchParams.get('q') || ('page-' + (u.searchParams.get('view_all_page_id') || 'ads')) }
      else if (/facebook\.com$|instagram\.com$/.test(host)) { fbPage = u.origin + u.pathname; label = u.pathname.split('/').filter(Boolean)[0] || q }
      else { domain = host; label = host.split('.')[0] }
    } catch { }
  }
  if (!url && /^\d{6,20}$/.test(q)) { adsLib = `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&media_type=all&view_all_page_id=${q}`; label = 'page-' + q }
  return { q, label, domain, fbPage, adsLib };
}

function inputs(p, country) {
  return {
    meta: {
      ...(p.adsLib ? { adsLibraryUrls: [p.adsLib] } : p.fbPage ? { pageUrls: [p.fbPage] } : { searchQueries: [p.label] }),
      country, activeStatus: 'active', mediaType: 'all', maxAds: 200, sortBy: 'impressions',
    },
    google: {
      ...(p.domain ? { domains: [p.domain] } : { queries: [p.label] }),
      region: country, startDate: daysAgo(30), endDate: today(), resultsLimit: 100, maxAdvertisersPerQuery: 3, skipDetails: false,
    },
    tiktok: {
      mode: 'topAds', region: country, keyword: p.label, period: '180', maxItems: 40, autoExpand: false, fetchAdDetails: true,
      proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'] },
    },
  };
}

// --- chuẩn hoá ---
const pick = (o, ...ks) => { for (const k of ks) { const v = k.split('.').reduce((x, y) => (x == null ? x : x[y]), o); if (v != null && v !== '') return v } return '' };
const toDate = v => {
  if (!v) return '';
  if (typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v).toISOString().slice(0, 10);
  const s = String(v); if (/^\d{4}-\d\d-\d\d/.test(s)) return s.slice(0, 10);
  const d = new Date(s); return isNaN(d) ? '' : d.toISOString().slice(0, 10);
};
const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const first = v => Array.isArray(v) ? v[0] : v;

function normMeta(it, p, checked) {
  const id = pick(it, 'adArchiveId', 'ad_archive_id', 'id');
  const video = (pick(it, 'videoUrls') || []).length > 0;
  const n = Number(pick(it, 'collationCount')) || 0;
  const adv = pick(it, 'pageName', 'page_name');
  return {
    id: 'm' + id, platform: 'Meta', brand: p.label, advertiser: adv,
    own: !!p.fbPage || !!p.adsLib || norm(adv).includes(norm(p.label)) || norm(pick(it, 'pageUrl')).includes(norm(p.label)),
    start: toDate(pick(it, 'startDate', 'start_date')), end: toDate(pick(it, 'endDate')),
    status: pick(it, 'isActive') === false ? 'stopped' : 'active', checked,
    format: video ? 'video' : Number(pick(it, 'cardsCount')) > 1 ? 'carousel' : 'image',
    hook: clip(pick(it, 'title') || pick(it, 'bodyText'), 140), body: clip(pick(it, 'bodyText'), 500),
    url: pick(it, 'adLibraryUrl') || `https://www.facebook.com/ads/library/?id=${id}`,
    cta: pick(it, 'ctaText'), landing: pick(it, 'linkUrl'),
    thumbUrl: first(pick(it, 'videoPreviewUrls')) || first(pick(it, 'imageUrls')) || '',
    placements: pick(it, 'platforms') || [],
    notes: n > 1 ? `${n} ads dùng creative này` : '',
  };
}
function normGoogle(it, p, checked) {
  const cid = pick(it, 'creativeId', 'adId', 'id');
  const aid = pick(it, 'advertiserId', 'advertiser.id');
  const last = toDate(pick(it, 'lastShown', 'lastShownAt', 'lastSeen', 'last_shown', 'lastShownDate'));
  const fmt = String(pick(it, 'format', 'adFormat', 'type')).toLowerCase();
  const plat = pick(it, 'platforms', 'surfaces', 'regionStats.0.platforms') || [];
  const adv = pick(it, 'advertiserName', 'advertiser.name', 'advertiser');
  return {
    id: 'g' + cid, platform: 'Google', brand: p.label, advertiser: typeof adv === 'string' ? adv : '',
    own: true,
    start: toDate(pick(it, 'firstShown', 'firstShownAt', 'firstSeen', 'first_shown', 'firstShownDate')), end: '',
    lastShown: last, status: !last || last >= daysAgo(3) ? 'active' : 'stopped', checked,
    format: /video/.test(fmt) ? 'video' : /image/.test(fmt) ? 'image' : 'text',
    hook: clip(pick(it, 'headline', 'title', 'variations.0.headline', 'variations.0.title', 'description', 'text', 'ocrText'), 140) || '(Quảng cáo Google)',
    url: pick(it, 'url', 'adUrl', 'creativeUrl') || (aid && cid ? `https://adstransparency.google.com/advertiser/${aid}/creative/${cid}` : ''),
    landing: pick(it, 'landingPage', 'destinationUrl'),
    thumbUrl: pick(it, 'imageUrl', 'previewImageUrl', 'images.0', 'variations.0.imageUrl', 'thumbnailUrl') || '',
    placements: (Array.isArray(plat) ? plat : []).map(x => (typeof x === 'string' ? x : pick(x, 'name', 'platform'))).filter(Boolean),
    notes: '',
  };
}
function normTiktok(it, p, checked) {
  const id = pick(it, 'id', 'adId', 'material_id', 'materialId');
  const ctr = pick(it, 'ctr', 'ctrScore', 'ctr_percentile');
  const likes = pick(it, 'likes', 'like', 'likeCount');
  return {
    id: 't' + id, platform: 'TikTok', brand: p.label, advertiser: pick(it, 'brandName', 'brand_name', 'brand'),
    own: norm(pick(it, 'brandName', 'brand_name', 'brand')).includes(norm(p.label)),
    start: toDate(pick(it, 'firstShown', 'createTime', 'create_time')), end: '', status: 'active', checked,
    format: 'video',
    hook: clip(pick(it, 'adTitle', 'ad_title', 'title', 'caption'), 140) || '(Top Ad TikTok)',
    url: pick(it, 'detailUrl', 'url') || `https://ads.tiktok.com/business/creativecenter/topads/${id}/pc/en`,
    landing: pick(it, 'landingPage', 'landing_page'),
    thumbUrl: pick(it, 'cover', 'coverUrl', 'videoCover', 'video_info.cover') || '',
    placements: [],
    notes: [ctr !== '' ? `CTR ${ctr}` : '', likes !== '' ? `${likes} likes` : '', pick(it, 'budgetLevel', 'cost', 'budget') ? `Ngân sách: ${pick(it, 'budgetLevel', 'cost', 'budget')}` : ''].filter(Boolean).join(' · '),
  };
}
const NORM = { meta: normMeta, google: normGoogle, tiktok: normTiktok };

function send(res, code, obj) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(code).json(obj);
}

module.exports = { apify, kvGet, kvPut, slug, parseQuery, inputs, ACTORS, NORM, CACHE_HOURS, MAX_SCANS, today, send };
