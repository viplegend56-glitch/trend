/* Shared server helpers for the TREND API on Vercel: storage (a file in your GitHub repo through GITHUB_TOKEN,
   or Upstash Redis if one is connected), HTTP replies, the admin session, rate limits, sealed launch tokens
   and the site settings. Secrets only ever come from environment variables. */
const crypto = require('crypto'), zlib = require('zlib');
const NO_STORE = 'Storage isn’t set up yet. Add GITHUB_TOKEN in Vercel (a GitHub token with Contents: Read and write on this repo), then redeploy.';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/* ---------- storage: Upstash Redis, added to the Vercel project from the Marketplace ---------- */
/* Vercel names these KV_REST_API_URL/TOKEN, UPSTASH_REDIS_REST_URL/TOKEN, or the same with a custom prefix
   (like STORAGE_KV_REST_API_URL) depending on how the database was connected, so any of them works */
function kvEnv(kind) {
  const e = process.env, exact = kind === 'URL' ? ['KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL'] : ['KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN'];
  for (const k of exact) if (e[k]) return e[k];
  const re = kind === 'URL' ? /(KV_REST_API_URL|REDIS_REST_URL)$/ : /(KV_REST_API_TOKEN|REDIS_REST_TOKEN)$/;
  const k = Object.keys(e).sort().find(n => re.test(n) && e[n] && !/READ_ONLY/.test(n));
  return k ? e[k] : '';
}
const KV_URL = () => kvEnv('URL').replace(/\/+$/, '');
const KV_TOKEN = () => kvEnv('TOKEN');
const hasKv = () => !!(KV_URL() && KV_TOKEN());

async function kvCall(path, body) {
  if (!hasKv()) throw new HttpError(503, NO_STORE);
  let r;
  try {
    r = await fetch(KV_URL() + path, { method: 'POST', headers: { Authorization: `Bearer ${KV_TOKEN()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new HttpError(503, 'Couldn’t reach storage. Try again in a moment.');
  }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new HttpError(503, `Storage answered with an error (${r.status}).`);
  return j;
}
async function kv(cmd) {
  const j = await kvCall('', cmd);
  if (j.error) throw new HttpError(503, `Storage error: ${j.error}`);
  return j.result;
}
async function kvPipe(cmds) {
  const j = await kvCall('/pipeline', cmds);
  if (!Array.isArray(j)) throw new HttpError(503, 'Storage sent back something unexpected.');
  return j.map(x => (x && 'result' in x ? x.result : null));
}
const kget = async key => { const v = await kv(['GET', key]); if (v == null) return null; try { return JSON.parse(v); } catch { return null; } };
const kset = (key, val, ttl) => kv(ttl ? ['SET', key, JSON.stringify(val), 'EX', String(ttl)] : ['SET', key, JSON.stringify(val)]);
const kdel = key => kv(['DEL', key]);

/* at most `max` calls per `secs` from one address for one kind of request */
const RL = new Map();
async function limit(req, kind, max, secs) {
  const key = `reach:rl:${kind}:${ip(req)}`;
  let n;
  if (hasKv()) [, n] = await kvPipe([['SET', key, '0', 'EX', String(secs), 'NX'], ['INCR', key]]);
  else {
    const now = Date.now(), e = RL.get(key);
    if (!e || e.until < now) RL.set(key, { n: 1, until: now + secs * 1000 }); else e.n += 1;
    n = RL.get(key).n;
    if (RL.size > 5000) for (const [k, v] of RL) if (v.until < now) RL.delete(k);
  }
  if (Number(n) > max) throw new HttpError(429, 'Too many tries from here. Wait a few minutes and try again.');
}

/* ---------- HTTP ---------- */
function ip(req) {
  const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return f || req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}
function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}
async function readJson(req, maxBytes = 4_000_000) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { throw new HttpError(400, 'That request wasn’t valid JSON.'); } }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > maxBytes) throw new HttpError(413, 'That request is too large.'); chunks.push(c); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'That request wasn’t valid JSON.'); }
}
/* POSTs that change things must come from this site (the admin cookie is also SameSite=Strict) */
/* The public site runs on GitHub Pages and calls this server from its own address. Allowed addresses: the custom domain in
   the CNAME file of your repo (read through GITHUB_TOKEN, both with and without www.), SITE_URL and ALLOW_ORIGINS if you set
   them in Vercel (comma separated), and https://<owner>.github.io for the Pages address before a domain is set up. */
let CN = null;
async function cnameHost() {
  if (CN && Date.now() - CN.at < 600000) return CN.host;
  let host = null;
  if (hasGh()) {
    try {
      const r = await fetch(`https://api.github.com/repos/${ghRepo()}/contents/CNAME?ref=${encodeURIComponent(ghBranch())}`, { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN.trim()}`, Accept: 'application/vnd.github.raw+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'reach-site' } });
      if (r.ok) { const t = String(await r.text()).trim().toLowerCase(); if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(t)) host = t; }
    } catch {}
  }
  CN = { host, at: Date.now() };
  return host;
}
const originList = v => String(v || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
/* the public site's address, for the admin page's link: SITE_URL, or the domain in the repo's CNAME file */
async function siteUrl() {
  const set = originList(process.env.SITE_URL)[0];
  if (set && /^https?:\/\/[^\s/]+$/.test(set)) return set;
  const h = await cnameHost();
  return h ? 'https://' + h : null;
}
async function siteOrigins() {
  const out = [...originList(process.env.SITE_URL), ...originList(process.env.ALLOW_ORIGINS)];
  const h = await cnameHost();
  if (h) out.push('https://' + h, 'https://' + (h.startsWith('www.') ? h.slice(4) : 'www.' + h));
  const owner = ghRepo().split('/')[0];
  if (owner && /^[A-Za-z0-9-]+$/.test(owner)) out.push(`https://${owner.toLowerCase()}.github.io`);
  return out;
}
async function sameOrigin(req, open) {
  const o = req.headers.origin;
  if (!o) return;
  let host;
  try { host = new URL(o).host; } catch { throw new HttpError(403, 'Request from an unknown page.'); }
  if (host === req.headers['x-forwarded-host'] || host === req.headers.host) return;
  if (open && (await siteOrigins()).includes(o)) return;
  throw new HttpError(403, 'Request from another site.');
}
/* handler(routes, { open: 'site' }) lets the public site call from its own address; { open: 'any' } is for public read-only data.
   The admin routes are never open: they only answer the page they were served with. */
function handler(routes, opt = {}) {
  return async (req, res) => {
    try {
      if (opt.open) {
        const o = req.headers.origin;
        if (opt.open === 'any') res.setHeader('Access-Control-Allow-Origin', '*');
        else if (o && (await siteOrigins()).includes(o)) { res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin'); }
        if (req.method === 'OPTIONS') {
          res.statusCode = 204; res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Access-Control-Max-Age', '86400');
          return res.end();
        }
      }
      const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
      const key = `${req.method} ${q.a || q.step || q.r || ''}`;
      const fn = routes[key];
      if (!fn) return send(res, 404, { error: 'Not found.' });
      if (req.method === 'POST') await sameOrigin(req, !!opt.open);
      const out = await fn(req, res, q);
      if (out !== undefined && !res.writableEnded) send(res, 200, out);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.writableEnded) send(res, status, { error: e instanceof HttpError ? e.message : 'Something went wrong on the server. Nothing was changed.' });
    }
  };
}

/* ---------- admin session: a signed cookie, the password lives only in ADMIN_PASSWORD ---------- */
const COOKIE = 'reach_admin';
function secret() {
  const s = process.env.SESSION_SECRET || '';
  if (s.length >= 16) return s;
  const p = process.env.ADMIN_PASSWORD || '';
  if (!p) return '';
  return crypto.createHash('sha256').update('reach-session:' + p).digest('hex');
}
const b64u = b => Buffer.from(b).toString('base64url');
function sign(payload) {
  const body = b64u(JSON.stringify(payload));
  return body + '.' + crypto.createHmac('sha256', secret()).update(body).digest('base64url');
}
function readCookie(req, name) {
  const all = String(req.headers.cookie || '');
  for (const part of all.split(';')) { const [k, ...v] = part.trim().split('='); if (k === name) return v.join('='); }
  return null;
}
function isAdmin(req) {
  if (!secret()) return false;
  const c = readCookie(req, COOKIE); if (!c) return false;
  const [body, sig] = c.split('.');
  if (!body || !sig) return false;
  const want = crypto.createHmac('sha256', secret()).update(body).digest();
  let got; try { got = Buffer.from(sig, 'base64url'); } catch { return false; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return false;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); return p.exp > Date.now(); } catch { return false; }
}
function needAdmin(req) { if (!isAdmin(req)) throw new HttpError(401, 'Log in first.'); }
function passwordOk(given) {
  const real = process.env.ADMIN_PASSWORD || '';
  if (!real) throw new HttpError(503, 'ADMIN_PASSWORD isn’t set in Vercel yet. Add it under Settings, Environment Variables, then redeploy.');
  const a = crypto.createHash('sha256').update(String(given || '')).digest(), b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}
function sessionCookie(hours = 12) {
  return `${COOKIE}=${sign({ exp: Date.now() + hours * 3600e3 })}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${hours * 3600}`;
}
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

/* ---------- storage in the GitHub repo: data/reach.json, saved through the GitHub API with GITHUB_TOKEN ---------- */
const GH_FILE = 'data/reach.json';
function ghRepo() {
  const e = process.env, r = e.GITHUB_REPO || (e.VERCEL_GIT_REPO_OWNER && e.VERCEL_GIT_REPO_SLUG ? `${e.VERCEL_GIT_REPO_OWNER}/${e.VERCEL_GIT_REPO_SLUG}` : '');
  return String(r).trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
}
const ghBranch = () => process.env.GITHUB_BRANCH || process.env.VERCEL_GIT_COMMIT_REF || 'main';
const hasGh = () => !!((process.env.GITHUB_TOKEN || '').trim() && /^[\w.-]+\/[\w.-]+$/.test(ghRepo()));
const hasStore = () => hasKv() || hasGh();
async function gh(method, body) {
  const url = `https://api.github.com/repos/${ghRepo()}/contents/${GH_FILE}` + (method === 'GET' ? `?ref=${encodeURIComponent(ghBranch())}` : '');
  try {
    return await fetch(url, { method, headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN.trim()}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'reach-site', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new HttpError(503, 'Couldn’t reach GitHub. Try again in a moment.'); }
}
function ghFail(r) {
  if (r.status === 401) return new HttpError(503, 'GitHub didn’t accept GITHUB_TOKEN. Make a new token, put it in Vercel and redeploy.');
  if (r.status === 403 || r.status === 404) return new HttpError(503, `GITHUB_TOKEN can’t save to ${ghRepo()}. Give the token Contents: Read and write on that repo.`);
  if (r.status === 429) return new HttpError(503, 'GitHub is limiting requests right now. Try again in a minute.');
  return new HttpError(503, `GitHub answered with an error (${r.status}).`);
}
let GH = null;
async function ghRead(fresh) {
  if (!fresh && GH && Date.now() - GH.at < 4000) return GH;
  const r = await gh('GET');
  if (r.status === 404) { GH = { data: {}, sha: null, at: Date.now() }; return GH; }
  if (!r.ok) throw ghFail(r);
  const j = await r.json();
  let data = {};
  try { data = JSON.parse(Buffer.from(String(j.content || ''), 'base64').toString('utf8')) || {}; } catch {}
  GH = { data, sha: j.sha || null, at: Date.now() };
  return GH;
}
/* change the file: fn edits a copy and returns false to skip saving; retries if someone saved in between */
async function ghUpdate(fn, message) {
  for (let i = 0; i < 4; i++) {
    const cur = await ghRead(true), data = JSON.parse(JSON.stringify(cur.data || {}));
    if (fn(data) === false) return cur.data;
    const r = await gh('PUT', { message, branch: ghBranch(), content: Buffer.from(JSON.stringify(data, null, 2) + '\n').toString('base64'), ...(cur.sha ? { sha: cur.sha } : {}) });
    if (r.ok) { const j = await r.json().catch(() => ({})); GH = { data, sha: j?.content?.sha || null, at: Date.now() }; return data; }
    if (r.status === 409 || r.status === 422) { GH = null; continue; }
    throw ghFail(r);
  }
  throw new HttpError(503, 'Something else saved at the same moment. Try again.');
}
/* the stored settings (raw) and every coin launched on the site */
async function readStore() {
  if (hasKv()) {
    const [c, flat] = await kvPipe([['GET', 'reach:cfg'], ['HGETALL', 'reach:coins']]);
    const coins = {};
    if (Array.isArray(flat)) for (let i = 0; i + 1 < flat.length; i += 2) { try { coins[flat[i]] = JSON.parse(flat[i + 1]); } catch {} }
    let cfg = {}; try { cfg = c ? JSON.parse(c) || {} : {}; } catch {}
    return { cfg, coins };
  }
  if (hasGh()) { const d = (await ghRead()).data || {}; return { cfg: d.cfg || {}, coins: d.coins || {}, api: typeof d.api === 'string' ? d.api : null }; }
  return { cfg: {}, coins: {} };
}
/* this server's own public address (its vercel.app link), written into data/reach.json so the site on GitHub Pages can find it */
function apiOrigin(req) {
  const e = process.env;
  if (e.PUBLIC_API_URL) return String(e.PUBLIC_API_URL).trim().replace(/\/+$/, '');
  if (e.VERCEL_ENV && e.VERCEL_ENV !== 'production') return null;
  const ok = h => typeof h === 'string' && /^[a-z0-9-]+\.vercel\.app$/i.test(h);
  if (ok(e.VERCEL_PROJECT_PRODUCTION_URL)) return 'https://' + e.VERCEL_PROJECT_PRODUCTION_URL.toLowerCase();
  const h = req && (req.headers['x-forwarded-host'] || req.headers.host);
  return ok(h) && h !== e.VERCEL_URL && h !== e.VERCEL_BRANCH_URL ? 'https://' + h.toLowerCase() : null;
}
async function stampApi(req) {
  if (hasKv() || !hasGh()) return null;
  const want = apiOrigin(req);
  if (!want) return null;
  if ((await readStore()).api !== want) await ghUpdate(d => { if (d.api === want) return false; d.api = want; }, 'TREND admin: server address');
  return want;
}
async function listCoins() {
  const { coins } = await readStore();
  return Object.values(coins).filter(c => c && isAddr(c.mint)).sort((a, b) => String(b.launched).localeCompare(String(a.launched)));
}
async function addCoin(coin) {
  if (hasKv()) return kv(['HSETNX', 'reach:coins', coin.mint, JSON.stringify(coin)]);
  if (hasGh()) return ghUpdate(d => { d.coins = d.coins || {}; if (d.coins[coin.mint]) return false; d.coins[coin.mint] = coin; }, `TREND: $${coin.ticker} launched`);
  throw new HttpError(503, NO_STORE);
}

/* ---------- sealed tokens: a launch in progress travels with the browser, locked with the server's secret ---------- */
function sealKey() {
  const s = secret();
  if (!s) throw new HttpError(503, 'ADMIN_PASSWORD isn’t set in Vercel yet. Add it under Settings, Environment Variables, then redeploy.');
  return crypto.createHash('sha256').update('reach-seal:' + s).digest();
}
function seal(obj) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', sealKey(), iv);
  const ct = Buffer.concat([c.update(zlib.deflateRawSync(Buffer.from(JSON.stringify(obj), 'utf8'))), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}
function unseal(tok) {
  try {
    const b = Buffer.from(String(tok || ''), 'base64url');
    if (b.length < 29) return null;
    const d = crypto.createDecipheriv('aes-256-gcm', sealKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(zlib.inflateRawSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString('utf8'));
  } catch (e) { if (e instanceof HttpError) throw e; return null; }
}

/* ---------- settings ---------- */
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const isAddr = s => typeof s === 'string' && B58.test(s);
/* an X profile, from a link or an @name; anything else is refused */
const xLink = v => { if (typeof v !== 'string') return null; const h = v.trim().replace(/^@/, '').replace(/^(https?:\/\/)?(www\.)?(x|twitter)\.com\//i, '').replace(/[/?#].*$/, ''); return /^\w{1,15}$/.test(h) ? 'https://x.com/' + h : null; };
const DEFAULTS = { treasury: null, reachCoin: null, reachInfo: null, x: null, launchEnabled: false, adShare: { min: 100, max: 100, step: 5, default: 100 }, tipSol: 0.003, hidden: [], coins: [] };
async function getCfg() {
  const c = (await readStore()).cfg || {};
  const s = { ...DEFAULTS.adShare, ...(c.adShare || {}) };
  return {
    treasury: isAddr(c.treasury) ? c.treasury : null,
    reachCoin: isAddr(c.reachCoin) ? c.reachCoin : null,
    reachInfo: isAddr(c.reachCoin) ? cleanInfo(c.reachInfo) : null,
    x: xLink(c.x),
    launchEnabled: c.launchEnabled === true,
    adShare: { min: +s.min, max: +s.max, step: +s.step, default: +s.default },
    tipSol: Number.isFinite(+c.tipSol) && +c.tipSol >= 0.0001 && +c.tipSol <= 0.05 ? +c.tipSol : DEFAULTS.tipSol,
    hidden: Array.isArray(c.hidden) ? c.hidden.filter(isAddr) : [],
    coins: Array.isArray(c.coins) ? c.coins.filter(x => x && isAddr(x.mint)) : []
  };
}
/* ---------- a coin's name, ticker and picture, from its contract address alone ---------- */
const txt = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, n) : '';
const httpsUrl = v => typeof v === 'string' && /^https:\/\/[^\s"'<>\\]{4,400}$/.test(v) ? v : null;
function cleanInfo(i) {
  if (!i || typeof i !== 'object') return null;
  const name = txt(i.name, 32), ticker = txt(i.ticker, 10).replace(/^\$/, '').toUpperCase();
  return name && ticker ? { name, ticker, image: httpsUrl(i.image) } : null;
}
/* DexScreener: knows a coin once it has traded, and has its market cap */
async function dexInfo(mint) {
  try {
    const r = await fetch('https://api.dexscreener.com/tokens/v1/solana/' + mint, { signal: AbortSignal.timeout(6000) }), arr = r.ok ? await r.json() : null;
    if (!Array.isArray(arr) || !arr.length) return null;
    const best = arr.filter(p => p?.baseToken?.address === mint).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
    if (!best) return null;
    const mc = Number(best.marketCap ?? best.fdv);
    return { name: txt(best.baseToken.name, 32), ticker: txt(best.baseToken.symbol, 10).replace(/^\$/, '').toUpperCase(), image: httpsUrl(best.info?.imageUrl), marketCap: Number.isFinite(mc) && mc >= 0 ? mc : null };
  } catch { return null; }
}
/* the chain itself, through the RPC's asset lookup (getAsset, which Helius answers): knows a coin from the moment
   it exists, before DexScreener lists it */
async function chainInfo(mint) {
  if (!process.env.RPC_URL) return null;
  try {
    const r = await fetch(process.env.RPC_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAsset', params: { id: mint } }), signal: AbortSignal.timeout(6000) });
    const a = (r.ok ? await r.json() : null)?.result;
    if (!a || typeof a !== 'object' || (a.id && a.id !== mint)) return null;
    const md = a.content?.metadata || {}, name = txt(md.name, 32), ticker = txt(md.symbol || a.token_info?.symbol, 10).replace(/^\$/, '').toUpperCase();
    if (!name || !ticker) return null;
    const files = Array.isArray(a.content?.files) ? a.content.files : [];
    return { name, ticker, image: httpsUrl(a.content?.links?.image) || httpsUrl(files.find(f => /^image\//.test(f?.mime || ''))?.uri) || null, marketCap: null };
  } catch { return null; }
}
async function coinInfo(mint) {
  if (!isAddr(mint)) return null;
  let own = null;
  try { const c = (await listCoins()).find(x => x.mint === mint); if (c) own = cleanInfo(c); } catch {}
  /* both are asked at once: DexScreener often has a coin's name and market cap but no picture, and the chain has the picture */
  const [d, c] = await Promise.all([dexInfo(mint), own && own.image ? null : chainInfo(mint)]);
  if (own) return { ...own, image: own.image || d?.image || c?.image || null, marketCap: d?.marketCap ?? null, from: 'reach' };
  if (d && d.name && d.ticker) return { ...d, image: d.image || c?.image || null, from: 'dexscreener' };
  return c ? { ...c, image: c.image || d?.image || null, marketCap: d?.marketCap ?? null, from: 'chain' } : null;
}
async function saveCfg(cfg) {
  if (hasKv()) return kset('reach:cfg', cfg);
  if (hasGh()) return ghUpdate(d => { d.cfg = cfg; }, 'TREND admin: settings');
  throw new HttpError(503, NO_STORE);
}
function envReady() {
  return { storage: hasStore(), storageKind: hasKv() ? 'upstash' : hasGh() ? 'github' : null, repo: hasKv() ? null : ghRepo() || null, githubToken: !!(process.env.GITHUB_TOKEN || '').trim(), rpc: !!process.env.RPC_URL, pinata: !!process.env.PINATA_JWT, admin: !!process.env.ADMIN_PASSWORD };
}
function launchReady(cfg) {
  const e = envReady();
  return cfg.launchEnabled && !!cfg.treasury && e.storage && e.rpc && e.pinata;
}

module.exports = { HttpError, kv, kvPipe, kget, kset, kdel, hasKv, hasGh, hasStore, readStore, listCoins, addCoin, apiOrigin, stampApi, siteOrigins, siteUrl, seal, unseal, ghRepo, _resetGh: () => { GH = null; CN = null; }, NO_STORE, limit, ip, send, readJson, handler, isAdmin, needAdmin, passwordOk, sessionCookie, clearCookie, isAddr, xLink, coinInfo, cleanInfo, getCfg, saveCfg, envReady, launchReady, DEFAULTS };
