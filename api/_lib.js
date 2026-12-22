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
  const full = String(raw || '').trim();
  const tt = full.match(/tiktok\.com\/business\/creativecenter\/(?:inspiration\/)?topads\/(\d{8,25})/i) || full.match(/^tt:(\d{8,25})$/i);
  if (tt) return { q: 'tt:' + tt[1], label: 'tiktok-' + tt[1], domain: '', fbPage: '', adsLib: '', ttId: tt[1] };
  const q = full.slice(0, 100);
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
    own: !!p.fbPage || !!p.adsLib || norm(adv).includes(norm(p.label)) || norm(pick(it, 'pageUrl')).includes(norm(p.label)) || (!!p.domain && String(pick(it, 'linkUrl', 'linkCaption')).toLowerCase().includes(p.domain)),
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
  const id = String(pick(it, 'id', 'adId', 'ad_id', 'material_id', 'materialId'));
  const brand = pick(it, 'brandName', 'brand_name', 'brand');
  const d = {
    region: pick(it, 'region', 'country', 'countryCode'), industry: pick(it, 'industry', 'industryName', 'industry_key'),
    objective: pick(it, 'objective', 'objectiveName', 'objective_key'), brand,
    landing: pick(it, 'landingPage', 'landing_page', 'landingPageUrl'), caption: pick(it, 'adTitle', 'ad_title', 'title', 'caption'),
    likes: pick(it, 'likes', 'like', 'likeCount'), comments: pick(it, 'comments', 'comment', 'commentCount'), shares: pick(it, 'shares', 'share', 'shareCount'),
    ctr: pick(it, 'ctr', 'ctrScore', 'ctr_percentile'), budget: pick(it, 'budgetLevel', 'budget', 'cost'),
    cover: pick(it, 'cover', 'coverUrl', 'videoCover', 'video_info.cover'), video: pick(it, 'videoUrl', 'video_url', 'video_info.video_url.720p'),
    duration: pick(it, 'duration', 'videoDuration', 'video_info.duration'),
  };
  return ttRecord(id, d, p, checked);
}
function ttRecord(id, d, p, checked) {
  const brand = /^not mention/i.test(d.brand || '') ? '' : d.brand;
  const fmtCtr = v => v === '' || v == null ? '' : /top/i.test(String(v)) ? String(v) : `CTR ${v}`;
  return {
    id: 't' + id, platform: 'TikTok', brand: p.label, advertiser: brand || (d.landing ? hostOf(d.landing) : ''),
    own: !!p.ttId || norm(brand).includes(norm(p.label)) || (!!p.domain && String(d.landing || '').toLowerCase().includes(p.domain)),
    start: '', end: '', status: 'active', checked, format: 'video',
    hook: clip(d.caption, 140) || '(Top Ad TikTok)',
    url: `https://ads.tiktok.com/business/creativecenter/topads/${id}/pc/en`,
    landing: d.landing || '', thumbUrl: d.cover || '', placements: [],
    notes: [fmtCtr(d.ctr), d.likes !== '' && d.likes != null ? `${d.likes} likes` : '', d.budget ? `Ngân sách: ${d.budget}` : ''].filter(Boolean).join(' · '),
    tt: { ...d, brand: brand || '', id },
  };
}
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' } };

// Đọc chi tiết 1 mẫu Top Ad từ trang Creative Center (HTML do máy chủ dựng sẵn)
function parseCC(html, id) {
  const dec = t => String(t || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  const info = {};
  for (const m of html.matchAll(/BasicInfoItem_title[^"]*">([^<]+)<\/span>([\s\S]*?)(?=<div class="BasicInfoItem_container|<\/div><\/div><\/div><div>|$)/g)) {
    const k = dec(m[1]).toLowerCase(); const href = (m[2].match(/href="([^"]+)"/) || [])[1];
    info[k] = href ? dec(href) : dec(m[2]);
  }
  const met = {};
  for (const m of html.matchAll(/TopadsDetailPage_label[^"]*">([^<]+)<\/span><span class="TopadsDetailPage_value[^"]*">([^<]*)<\/span>/g)) met[dec(m[1]).toLowerCase()] = dec(m[2]);
  const og = (html.match(/property="og:image"\s+content="([^"]+)"/) || html.match(/content="([^"]+)"\s+property="og:image"/) || [])[1] || '';
  const title = dec((html.match(/<title>([^<]*)<\/title>/) || [])[1]).replace(/\s+from TikTok Top Ads.*$/i, '');
  const vid = (html.match(/xgplayerContainer(v[0-9a-z]+)/) || [])[1] || '';
  if (!info['region'] && !met['likes'] && !title) return null;
  return {
    region: info['region'] || '', industry: info['industry'] || '', objective: info['objective'] || '', brand: info['brand name'] || '',
    landing: info['landing page'] || '', caption: info['ad caption'] || title, likes: met['likes'] ?? '', comments: met['comments'] ?? '',
    shares: met['shares'] ?? '', ctr: met['ctr'] || '', budget: met['budget'] || '', cover: og, videoId: vid, duration: '', video: '',
  };
}
async function fetchCC(id, country) {
  const url = `https://ads.tiktok.com/business/creativecenter/topads/${id}/pc/en?countryCode=${country || 'VN'}&period=180`;
  let html = '';
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36', 'accept-language': 'en' } });
    if (r.ok) html = await r.text();
  } catch { }
  let d = html && parseCC(html, id);
  if (!d) {
    if (!TOKEN) throw Object.assign(new Error('Chưa cấu hình APIFY_TOKEN trên Vercel.'), { code: 500 });
    const r = await fetch('https://web-fetch.apify.actor/', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ url, formats: ['html'] }) });
    const j = await r.json().catch(() => ({}));
    d = j.html && parseCC(j.html, id);
    if (d && !d.cover) d.cover = ((j.metadata && j.metadata.openGraph) || []).find(x => x.property === 'og:image')?.content || '';
  }
  if (!d) throw Object.assign(new Error('Không đọc được trang Creative Center của mẫu này (có thể đã bị gỡ).'), { code: 404 });
  return { id, url, ...d };
}

const NORM = { meta: normMeta, google: normGoogle, tiktok: normTiktok };

function send(res, code, obj) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(code).json(obj);
}

module.exports = { fetchCC, ttRecord, hostOf, apify, kvGet, kvPut, slug, parseQuery, inputs, ACTORS, NORM, CACHE_HOURS, MAX_SCANS, today, send };
