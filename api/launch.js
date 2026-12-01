/* Launching a coin from the site, in three calls:
   POST ?step=prepare  uploads the image, builds the launch and returns the transactions for the creator's wallet
   POST ?step=send     takes the wallet's signed transactions, adds the coin address's signature and sends the bundle
   POST ?step=status   says whether it landed (and re-sends the bundle while it can still land)
   Nothing about a launch in progress is stored: it travels with the browser as a token sealed with the server's
   secret (AES-256-GCM), so the coin address's key never touches the repo or a database. */
const crypto = require('crypto');
const C = require('./_core.js');
const { HttpError, limit, readJson, getCfg, launchReady, isAddr, seal, unseal, addCoin } = C;

const IMG = /^data:(image\/(png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/;
const clean = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, n) : '');
function webUrl(v) {
  const s = clean(v, 200); if (!s) return '';
  try { const u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : ''; } catch { return ''; }
}
function xUrl(v) {
  const s = clean(v, 200); if (!s) return '';
  const h = s.match(/^@?([A-Za-z0-9_]{1,15})$/); if (h) return 'https://x.com/' + h[1];
  try { const u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); if (/^(www\.)?(x|twitter)\.com$/i.test(u.hostname)) return 'https://x.com' + u.pathname.replace(/\/+$/, ''); } catch {}
  return '';
}

async function prepare(req) {
  const cfg = await getCfg();
  if (!launchReady(cfg)) throw new HttpError(503, cfg.launchEnabled ? 'Launches aren’t fully set up yet. Try again later.' : 'Launches are switched off right now.');
  await limit(req, 'prep', 8, 600);
  const b = await readJson(req, 4_400_000);
  const name = clean(b.name, 32), symbol = clean(b.symbol, 10).replace(/^\$/, '').toUpperCase();
  if (!name) throw new HttpError(400, 'Give your coin a name.');
  if (!/^[A-Z0-9]{1,10}$/.test(symbol)) throw new HttpError(400, 'Use 1 to 10 letters or numbers for the ticker.');
  if (!isAddr(b.creator)) throw new HttpError(400, 'Connect your wallet first.');
  const { PublicKey, buildLaunch, uploadMetadata, bs58 } = require('./_pump.js');
  try { if (!PublicKey.isOnCurve(new PublicKey(b.creator).toBytes())) throw 0; } catch { throw new HttpError(400, 'That wallet address can’t sign a launch.'); }
  const s = cfg.adShare, adPct = Math.round(Number(b.adSharePct));
  if (!Number.isFinite(adPct) || adPct < s.min || adPct > s.max || (adPct - s.min) % s.step !== 0) throw new HttpError(400, `The ad share has to be between ${s.min}% and ${s.max}%.`);
  const devSol = b.devBuySol === '' || b.devBuySol == null ? 0 : Number(b.devBuySol);
  if (!Number.isFinite(devSol) || devSol < 0 || devSol > 100) throw new HttpError(400, 'Use a dev buy from 0 to 100 SOL.');
  const m = typeof b.image === 'string' ? b.image.match(IMG) : null;
  if (!m) throw new HttpError(400, 'Add your coin’s image (PNG, JPG, GIF or WebP).');
  const bytes = Buffer.from(m[3], 'base64');
  if (!bytes.length || bytes.length > 2_600_000) throw new HttpError(400, 'Use an image under 2.5 MB.');
  const website = webUrl(b.website), twitter = xUrl(b.twitter);

  const meta = await uploadMetadata({ bytes, type: m[1], ext: m[2] === 'jpeg' ? 'jpg' : m[2], name, symbol, website, twitter });
  const built = await buildLaunch({ creator: b.creator, name, symbol, uri: meta.uri, devSol, adPct, treasury: cfg.treasury, tipSol: cfg.tipSol });
  const mint = built.mint.publicKey.toBase58();
  const id = seal({
    t: 'prep', exp: Date.now() + 900e3, creator: b.creator, mint, mintSecret: bs58.encode(built.mint.secretKey), expected: built.expected, createIndex: built.createIndex,
    lastValidBlockHeight: built.lastValidBlockHeight, name, symbol, image: meta.image, uri: meta.uri, website, twitter, adPct, devSol,
    shares: built.shares, treasury: cfg.treasury, at: Date.now()
  });
  return { id, mint, transactions: built.unsigned, shares: built.shares, tipSol: cfg.tipSol };
}

async function sendIt(req) {
  await limit(req, 'send', 30, 600);
  const b = await readJson(req);
  const p = unseal(b.id);
  if (!p || p.t !== 'prep' || !(p.exp > Date.now())) throw new HttpError(410, 'This launch expired. Start it again.');
  const { Keypair, bs58, checkSigned, sigOf, sendBundle } = require('./_pump.js');
  const signed = checkSigned({ b64s: b.transactions, expected: p.expected, creator: p.creator });
  const mintKp = Keypair.fromSecretKey(bs58.decode(p.mintSecret));
  if (mintKp.publicKey.toBase58() !== p.mint) throw new HttpError(500, 'The coin address didn’t match. Nothing was launched.');
  try { signed[p.createIndex].sign([mintKp]); } catch { throw new HttpError(400, 'The create transaction lost its coin address. Nothing was launched.'); }
  const encoded = signed.map(t => Buffer.from(t.serialize()).toString('base64'));
  if (encoded.some(e => Buffer.from(e, 'base64').length > 1232)) throw new HttpError(400, 'A signed transaction came out too large. Nothing was launched.');
  const signatures = signed.map(sigOf);
  const sent = await sendBundle(encoded);
  const { mintSecret, expected, t, exp, ...keep } = p;
  const run = seal({ ...keep, t: 'run', exp: Date.now() + 3600e3, encoded, signatures });
  return { ok: true, mint: p.mint, signature: signatures[0], accepted: sent.ok > 0, run };
}

async function status(req, res, q) {
  await limit(req, 'stat', 400, 600);
  const tok = req.method === 'POST' ? (await readJson(req)).id : q.id;
  const run = unseal(tok);
  if (!run || run.t !== 'run' || !(run.exp > Date.now())) return { status: 'unknown' };
  const out = s => ({ status: s, mint: run.mint, signature: run.signatures[0] });
  const { statuses, blockHeight, sendBundle } = require('./_pump.js');
  const st = await statuses(run.signatures);
  if (st.failed) return out('failed');
  if (st.confirmed) {
    await addCoin({ mint: run.mint, name: run.name, ticker: run.symbol, image: run.image, website: run.website || null, x: run.twitter || null, adShare: run.adPct, creator: run.creator, treasury: run.treasury, launched: new Date().toISOString().slice(0, 19) + 'Z', signature: run.signatures[0] });
    return out('live');
  }
  if (!st.seen) {
    if ((await blockHeight()) > run.lastValidBlockHeight) return out('expired');
    await sendBundle(run.encoded);
  }
  return out('pending');
}

module.exports = C.handler({ 'POST prepare': prepare, 'POST send': sendIt, 'GET status': status, 'POST status': status }, { open: 'site' });
