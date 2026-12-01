/* The launch engine. It is the Pump Launcher extension's own launch code, moved to the server and cut down to one
   wallet: create_v2 + the dev buy, then pump.fun fee sharing (the ad share to the TREND treasury, the rest to the
   creator) and a Jito tip, sent together as one bundle so the coin only exists with its fee split in place.
   The creator's wallet signs everything; the server only signs as the new coin's address. */
const crypto = require('crypto');
const L = require('./_libs.js');
const { HttpError } = require('./_core.js');

const W = L.web3, P = L.pumpSdk, T = L.splToken, BN = L.BN, bs58 = L.bs58;
const { Connection, Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } = W;
const sdk = new P.PumpSdk();
const MAX_TX_BYTES = 1232, CREATE_ONLY_UNITS = 4e5, BUY_SLIPPAGE_PCT = 2, MAX_BUNDLE_TXS = 5;
const DUMMY_BLOCKHASH = PublicKey.default.toBase58();
const LIGHTHOUSE = ['L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95', 'L1TEVtgA75k273wWz1s6XMmDhQY5i3MwcvKb4VbZzfK'];
const EXTRA_OK = new Set([ComputeBudgetProgram.programId.toBase58(), ...LIGHTHOUSE]);

/* ---------- chain ---------- */
let CONN = null;
function conn() {
  const url = process.env.RPC_URL;
  if (!url) throw new HttpError(503, 'The Solana RPC isn’t set up yet. Add RPC_URL (your Helius link) in Vercel.');
  if (!CONN || CONN._reachUrl !== url) { CONN = new Connection(url, { commitment: 'confirmed' }); CONN._reachUrl = url; }
  return CONN;
}
let CFG_CACHE = null;
async function loadPumpConfig() {
  if (CFG_CACHE && Date.now() - CFG_CACHE.at < 60e3) return CFG_CACHE;
  const online = new P.OnlinePumpSdk(conn());
  const [global, feeConfig] = await Promise.all([online.fetchGlobal(), online.fetchFeeConfig()]);
  CFG_CACHE = { global, feeConfig, at: Date.now() };
  return CFG_CACHE;
}
function pickRecipients(global) {
  const live = list => (list || []).filter(k => k && !k.equals(PublicKey.default));
  const pick = list => (list.length ? list[Math.floor(Math.random() * list.length)] : undefined);
  return { fee: pick(live([global.feeRecipient, ...(global.feeRecipients || [])])), buyback: pick(live(global.buybackFeeRecipients)) };
}
const compile = (payer, instructions, blockhash) => new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message();
function txSize(payer, instructions) {
  try { return new VersionedTransaction(compile(payer, instructions, DUMMY_BLOCKHASH)).serialize().length; } catch { return Infinity; }
}
const tokenAccount = (mint, owner) => T.getAssociatedTokenAddressSync(mint, owner, true, T.TOKEN_2022_PROGRAM_ID);
const withSlippage = (lamports, pct) => lamports.add(lamports.muln(Math.floor(pct * 10)).divn(1e3));

async function buyIxs({ mint, user, creator, tokens, lamports, rec }) {
  return [
    T.createAssociatedTokenAccountIdempotentInstruction(user, tokenAccount(mint, user), user, mint, T.TOKEN_2022_PROGRAM_ID),
    await sdk.getBuyInstructionRaw({ user, mint, creator, amount: tokens, solAmount: withSlippage(lamports, BUY_SLIPPAGE_PCT), feeRecipient: rec.fee, buybackFeeRecipient: rec.buyback, tokenProgram: T.TOKEN_2022_PROGRAM_ID })
  ];
}
async function buildCreate({ cfg, dev, mint, name, symbol, uri, devLamports, rec }) {
  const createIx = await sdk.createV2Instruction({ mint, name, symbol, uri, creator: dev, user: dev, mayhemMode: false, holderReward: false });
  if (devLamports.isZero()) return { ixs: [createIx], devTokens: new BN(0) };
  const devTokens = P.getBuyTokenAmountFromSolAmount({ global: cfg.global, feeConfig: cfg.feeConfig, mintSupply: null, bondingCurve: null, amount: devLamports, quoteMint: T.NATIVE_MINT });
  if (devTokens.lten(0)) throw new HttpError(400, 'The dev buy is too small. Leave it at 0 or raise it.');
  return { ixs: [createIx, ...(await buyIxs({ mint, user: dev, creator: dev, tokens: devTokens, lamports: devLamports, rec }))], devTokens };
}
/* the same three instructions the extension sets reward sharing with */
async function feeSharingIxs({ dev, mint, shares }) {
  const total = shares.reduce((a, s) => a + s.bps, 0);
  if (total !== 10000) throw new HttpError(500, 'The fee split doesn’t add up to 100%.');
  return [
    await sdk.sweepCreatorFeeInstruction({ payer: dev, mint, creator: dev }),
    await sdk.createFeeSharingConfig({ creator: dev, mint, pool: null }),
    await sdk.updateFeeSharesV2({ authority: dev, mint, currentShareholders: [dev], newShareholders: shares.map(s => ({ address: s.address, shareBps: s.bps })), bondingCurveComplete: false })
  ];
}

/* ---------- Jito ---------- */
const JITO_HOSTS = ['mainnet.block-engine.jito.wtf', 'ny.mainnet.block-engine.jito.wtf', 'amsterdam.mainnet.block-engine.jito.wtf', 'frankfurt.mainnet.block-engine.jito.wtf', 'tokyo.mainnet.block-engine.jito.wtf', 'slc.mainnet.block-engine.jito.wtf', 'london.mainnet.block-engine.jito.wtf', 'dublin.mainnet.block-engine.jito.wtf', 'singapore.mainnet.block-engine.jito.wtf'];
const FALLBACK_TIP_ACCOUNTS = ['96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5', 'HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe', 'Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY', 'ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49', 'DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh', 'ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt', 'DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL', '3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT'];
async function jitoCall(host, path, method, params, timeout = 2500) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(`https://${host}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: ctl.signal });
    const text = await r.text();
    try { return JSON.parse(text); } catch { return { error: { message: `HTTP ${r.status}: ${text.slice(0, 120)}` } }; }
  } finally { clearTimeout(timer); }
}
let TIPS = null;
async function pickTipAccount() {
  if (!TIPS || Date.now() - TIPS.at > 6e5) {
    let list = FALLBACK_TIP_ACCOUNTS;
    try { const j = await jitoCall(JITO_HOSTS[0], '/api/v1/getTipAccounts', 'getTipAccounts', []); if (Array.isArray(j.result) && j.result.length) list = j.result; } catch {}
    TIPS = { list, at: Date.now() };
  }
  return new PublicKey(TIPS.list[Math.floor(Math.random() * TIPS.list.length)]);
}
/* sends the signed bundle to every Jito region; returns how many took it and the bundle id */
async function sendBundle(encoded) {
  const results = await Promise.allSettled(JITO_HOSTS.map(h => jitoCall(h, '/api/v1/bundles', 'sendBundle', [encoded, { encoding: 'base64' }])));
  let ok = 0, id = null, err = null;
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    if (typeof r.value.result === 'string') { ok += 1; id = id || r.value.result; } else if (r.value.error) err = r.value.error.message || JSON.stringify(r.value.error);
  }
  return { ok, id, err };
}

/* ---------- checks before anything is signed ---------- */
async function simulateIxs(payer, instructions, readAccounts = []) {
  const tx = new VersionedTransaction(compile(payer, instructions, DUMMY_BLOCKHASH));
  const config = { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' };
  if (readAccounts.length) config.accounts = { encoding: 'base64', addresses: readAccounts.map(k => k.toBase58()) };
  const v = (await conn().simulateTransaction(tx, config)).value;
  return { ok: !v.err, error: v.err ? JSON.stringify(v.err) : null, logs: v.logs || [], units: v.unitsConsumed ?? null };
}
/* the extension's "v1" dry run: create and the fee split together in one big message, which no normal
   transaction can hold. If the RPC can't run it, the check is skipped; the bundle is all-or-nothing anyway. */
const u32 = n => [n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 & 255];
function unsignedV1({ payer, instructions, computeUnitLimit, loadedAccountsSize }) {
  const m = compile(payer, instructions, DUMMY_BLOCKHASH), keys = m.staticAccountKeys, ixs = m.compiledInstructions;
  if (keys.length > 255 || ixs.length > 255) throw new Error('too many accounts');
  const out = [129, m.header.numRequiredSignatures, m.header.numReadonlySignedAccounts, m.header.numReadonlyUnsignedAccounts, ...u32(4 | 8), ...bs58.decode(DUMMY_BLOCKHASH), ixs.length, keys.length];
  for (const k of keys) out.push(...k.toBytes());
  out.push(...u32(computeUnitLimit), ...u32(loadedAccountsSize));
  for (const ix of ixs) out.push(ix.programIdIndex, ix.accountKeyIndexes.length, ix.data.length & 255, ix.data.length >> 8);
  for (const ix of ixs) out.push(...ix.accountKeyIndexes, ...ix.data);
  const msg = Uint8Array.from(out), tx = new Uint8Array(msg.length + 64 * m.header.numRequiredSignatures);
  tx.set(msg, 0); return tx;
}
async function simulateTogether(payer, instructions) {
  let raw;
  try { raw = unsignedV1({ payer, instructions, computeUnitLimit: 14e5, loadedAccountsSize: 64 * 1024 * 1024 }); } catch (e) { return { ran: false }; }
  if (raw.length > 4096) return { ran: false };
  let res;
  try { res = await conn()._rpcRequest('simulateTransaction', [Buffer.from(raw).toString('base64'), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }]); } catch { return { ran: false }; }
  const v = res && res.result && res.result.value;
  if (!v) return { ran: false };
  const failed = v.err && typeof v.err === 'object' && Array.isArray(v.err.InstructionError) ? v.err.InstructionError[0] : null;
  return { ran: true, ok: !v.err, error: v.err ? JSON.stringify(v.err) : null, failedIndex: typeof failed === 'number' ? failed : null, logs: v.logs || [] };
}
const shortOf = (logs, e) => /insufficient (lamports|funds)/i.test((logs || []).join('\n')) || /InsufficientFunds/.test(e || '');

/* ---------- build: everything the creator's wallet has to sign ---------- */
async function buildLaunch({ creator, name, symbol, uri, devSol, adPct, treasury, tipSol }) {
  const dev = new PublicKey(creator), tre = new PublicKey(treasury);
  const mint = Keypair.generate();
  const cfg = await loadPumpConfig();
  const rec = pickRecipients(cfg.global);
  const devLamports = new BN(Math.round(devSol * 1e9).toString());
  const create = await buildCreate({ cfg, dev, mint: mint.publicKey, name, symbol, uri, devLamports, rec });
  const shares = dev.equals(tre) || adPct >= 100 ? [{ address: tre, bps: 10000 }] : [{ address: tre, bps: adPct * 100 }, { address: dev, bps: 10000 - adPct * 100 }];
  const share = await feeSharingIxs({ dev, mint: mint.publicKey, shares });
  const tipIx = SystemProgram.transfer({ fromPubkey: dev, toPubkey: await pickTipAccount(), lamports: BigInt(Math.round(tipSol * 1e9)) });

  let groups;
  if (txSize(dev, create.ixs) <= MAX_TX_BYTES) groups = [create.ixs];
  else {
    const alone = [ComputeBudgetProgram.setComputeUnitLimit({ units: CREATE_ONLY_UNITS }), create.ixs[0]];
    if (txSize(dev, alone) > MAX_TX_BYTES) throw new HttpError(400, 'The name or ticker is too long to launch. Shorten it.');
    groups = [alone, create.ixs.slice(1)];
  }
  if (txSize(dev, share) > MAX_TX_BYTES) throw new HttpError(500, 'The fee split doesn’t fit in one transaction.');
  if (txSize(dev, [...share, tipIx]) <= MAX_TX_BYTES) groups.push([...share, tipIx]);
  else groups.push(share, [tipIx]);
  if (groups.length > MAX_BUNDLE_TXS) throw new HttpError(500, 'The launch needs too many transactions for one bundle.');

  /* dry run on pump.fun's live program; nothing is sent */
  const r = await simulateIxs(dev, groups[0]);
  if (!r.ok) {
    if (shortOf(r.logs, r.error)) throw new HttpError(400, `Your wallet doesn’t have enough SOL for this launch. You need the dev buy plus about ${(tipSol + 0.03).toFixed(3)} SOL for fees and rent.`);
    throw new HttpError(400, `pump.fun’s program turned the launch down in a dry run (${r.error}). Nothing was sent.`);
  }
  const both = await simulateTogether(dev, [...create.ixs, ...share]);
  if (both.ran && !both.ok && both.failedIndex != null && both.failedIndex >= create.ixs.length) {
    if (shortOf(both.logs, both.error)) throw new HttpError(400, `Your wallet doesn’t have enough SOL for the fee split. Add about ${(tipSol + 0.03).toFixed(3)} SOL more.`);
    throw new HttpError(400, `The fee split failed its dry run (${both.error}). Nothing was sent.`);
  }

  const { blockhash, lastValidBlockHeight } = await conn().getLatestBlockhash('confirmed');
  const messages = groups.map(ixs => compile(dev, ixs, blockhash));
  const createIndex = 0;
  return {
    mint, blockhash, lastValidBlockHeight, createIndex,
    unsigned: messages.map(m => Buffer.from(new VersionedTransaction(m).serialize()).toString('base64')),
    expected: messages.map(m => describe(m)),
    devTokens: create.devTokens.toString(), shares: shares.map(s => ({ address: s.address.toBase58(), bps: s.bps }))
  };
}

/* an instruction as program + accounts + data, so a wallet that adds its own safety instructions still matches */
function describe(message) {
  const keys = message.staticAccountKeys.map(k => k.toBase58());
  return {
    payer: keys[0], blockhash: message.recentBlockhash,
    ixs: message.compiledInstructions.map(ix => ({ p: keys[ix.programIdIndex], a: ix.accountKeyIndexes.map(i => keys[i]), d: Buffer.from(ix.data).toString('base64') }))
  };
}
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
function verifySig(pubkey, message, sig) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI, Buffer.from(new PublicKey(pubkey).toBytes())]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(message), key, Buffer.from(sig));
  } catch { return false; }
}
/* the wallet's signed copies must hold exactly our instructions, in order, plus at most compute-budget or
   Lighthouse safety instructions; anything else (say, a second fee split) is refused */
function checkSigned({ b64s, expected, creator }) {
  if (!Array.isArray(b64s) || b64s.length !== expected.length) throw new HttpError(400, 'The wallet sent back a different number of transactions. Nothing was launched.');
  return b64s.map((b64, i) => {
    let tx;
    try { tx = VersionedTransaction.deserialize(Buffer.from(String(b64), 'base64')); } catch { throw new HttpError(400, 'A signed transaction couldn’t be read. Nothing was launched.'); }
    const m = tx.message;
    if (m.addressTableLookups && m.addressTableLookups.length) throw new HttpError(400, 'The wallet changed the launch. Nothing was launched.');
    const got = describe(m), want = expected[i];
    if (got.payer !== creator || got.blockhash !== want.blockhash) throw new HttpError(400, 'The wallet changed the launch. Nothing was launched.');
    let k = 0;
    for (const ix of got.ixs) {
      const w = want.ixs[k];
      if (w && ix.p === w.p && ix.d === w.d && ix.a.length === w.a.length && ix.a.every((a, j) => a === w.a[j])) { k += 1; continue; }
      if (!EXTRA_OK.has(ix.p)) throw new HttpError(400, 'The signed launch has an instruction TREND didn’t add. Nothing was launched.');
    }
    if (k !== want.ixs.length) throw new HttpError(400, 'The signed launch is missing part of the launch. Nothing was launched.');
    const at = m.staticAccountKeys.findIndex(x => x.toBase58() === creator);
    if (at < 0 || at >= m.header.numRequiredSignatures || !verifySig(creator, m.serialize(), tx.signatures[at])) throw new HttpError(400, 'Your wallet’s signature didn’t check out. Nothing was launched.');
    return tx;
  });
}
const sigOf = tx => bs58.encode(tx.signatures[0]);

async function statuses(signatures) {
  const v = (await conn().getSignatureStatuses(signatures, { searchTransactionHistory: false })).value;
  return {
    failed: v.find(s => s && s.err) || null,
    seen: v.some(Boolean),
    confirmed: v.every(s => s && !s.err && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized'))
  };
}
const blockHeight = () => conn().getBlockHeight('confirmed');

/* ---------- metadata: the image and info go to IPFS through Pinata, the way the extension does it ---------- */
const GATEWAY = 'https://ipfs.io/ipfs/';
async function pin(file, name) {
  const jwt = process.env.PINATA_JWT;
  if (!jwt) throw new HttpError(503, 'Image uploads aren’t set up yet. Add PINATA_JWT in Vercel.');
  const auth = { Authorization: `Bearer ${jwt.trim()}` };
  let first = null;
  try {
    const fd = new FormData(); fd.append('network', 'public'); fd.append('name', name); fd.append('file', file, name);
    const r = await fetch('https://uploads.pinata.cloud/v3/files', { method: 'POST', headers: auth, body: fd });
    const text = await r.text();
    if (r.ok) { const cid = JSON.parse(text)?.data?.cid; if (cid) return cid; }
    first = r.status;
  } catch { first = first || 0; }
  try {
    const fd = new FormData(); fd.append('file', file, name);
    const r = await fetch('https://api.pinata.cloud/pinning/pinFileToIPFS', { method: 'POST', headers: auth, body: fd });
    if (r.ok) { const cid = JSON.parse(await r.text())?.IpfsHash; if (cid) return cid; }
    first = first || r.status;
  } catch {}
  if (first === 401) throw new HttpError(503, 'Pinata rejected the server’s key. Check PINATA_JWT in Vercel.');
  throw new HttpError(502, 'The image upload failed. Try again in a minute.');
}
async function uploadMetadata({ bytes, type, ext, name, symbol, website, twitter }) {
  const imageCid = await pin(new Blob([bytes], { type }), `${symbol}.${ext}`);
  const image = GATEWAY + imageCid;
  const meta = { name, symbol, description: '', image, showName: true, createdOn: 'https://pump.fun', ...(twitter ? { twitter } : {}), ...(website ? { website } : {}) };
  const metaCid = await pin(new Blob([JSON.stringify(meta)], { type: 'application/json' }), `${symbol}-data.json`);
  return { uri: GATEWAY + metaCid, image };
}

module.exports = { L, PublicKey, Keypair, VersionedTransaction, bs58, buildLaunch, checkSigned, sigOf, sendBundle, statuses, blockHeight, uploadMetadata, describe, verifySig, conn, _test: { feeSharingIxs, buildCreate, txSize, pickRecipients, unsignedV1, setConfigCache: c => { CFG_CACHE = { ...c, at: Date.now() + 1e12 }; } } };
