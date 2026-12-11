// Essais de bout en bout du paiement en ligne SasPay contre l'API de test (port 3100), avec le faux SasPay (port 3998) :
// règles (configuration, signature, montants), ouverture de la page de paiement, livraison une seule fois,
// notifications signées (et refusées), suivi automatique, page de la commande, expiration, paiement en double,
// état pour l'admin, erreurs de SasPay. Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… node e2e-saspay.mjs
import { execSync } from 'child_process';
import { createHmac } from 'crypto';
import { existsSync, readFileSync, statSync } from 'fs';
import { createRequire } from 'module';
import { fakeSaspay, payOrder } from './saspay-pay.mjs';

const require = createRequire(import.meta.url);
const rules = require('../../apps/api/dist/src/modules/payments/saspay-rules.js');

const API = 'http://localhost:3100';
const FAKE = 'http://localhost:3998';
const FAKE_KEY = 'sk_test_local_essais';
const SECRET = 'whsec_local_essais';
const run = Date.now().toString(36);
let ok = 0;
let ko = 0;
const check = (label, condition, detail) => {
  condition ? ok++ : ko++;
  console.log(`  ${condition ? '✓' : '✗'} ${label}${condition ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
};
const section = (title) => console.log(`\n${title}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = (query) =>
  execSync(`docker exec -e PGPASSWORD=${process.env.BS_PG_PASS} bs-test-postgres psql -U bstest -d bstest -tAc "${query.replace(/"/g, '\\"')}"`, {
    encoding: 'utf8',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  }).trim();
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await wait(200);
  }
  return false;
}

async function call(method, path, { body, token, form, ip = '10.71.0.1', headers: extra = {}, raw } = {}) {
  const headers = { 'X-Real-IP': ip, ...extra };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined || raw !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, { method, headers, body: raw ?? form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, text };
}
const msg = (r) => (Array.isArray(r.json?.message) ? r.json.message[0] : r.json?.message);
async function mails(email) {
  const data = await (await fetch(`http://localhost:8028/api/v2/search?kind=to&query=${encodeURIComponent(email)}`)).json();
  return data.items;
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const fileForm = (field, name, content, type) => {
  const form = new FormData();
  form.append(field, new Blob([content], { type }), name);
  return form;
};
/** Notification signée comme SasPay, envoyée directement à l'API (corps brut au choix). */
async function webhook(rawBody, { timestamp = Math.floor(Date.now() / 1000), secret = SECRET, signature, event = 'transaction.success', headers } = {}) {
  const ts = String(timestamp);
  const sig = signature ?? createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  return call('POST', '/payments/saspay/webhook', {
    raw: rawBody,
    headers: headers ?? { 'X-Webhook-Signature': sig, 'X-Webhook-Timestamp': ts, 'X-Webhook-Event': event },
  });
}
/** Appel direct au faux SasPay avec la clé (comme le ferait un autre programme du marchand). */
async function fakeApi(method, path, body) {
  const res = await fetch(FAKE + path, { method, headers: { Authorization: `Bearer ${FAKE_KEY}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return (await res.json()).data;
}
const attempt = (sessionId) => sql(`select status || '|' || coalesce(transaction_id, '-') || '|' || coalesce(transaction_reference, '-') || '|' || coalesce(paid_currency, '-') || '|' || coalesce(charged_amount::text, '-') || '|' || coalesce(net_amount::text, '-') || '|' || coalesce(network, '-') from payment_attempts where session_id = '${sessionId}'`);
const orderRow = (id) => sql(`select status || '|' || coalesce(payment_reference, '-') || '|' || coalesce(payment_method::text, '-') || '|' || (paid_at is not null) from orders where id = '${id}'`);
const statusOf = (id) => sql(`select status from orders where id = '${id}'`);

// ── Règles ──────────────────────────────────────────────────────────────
section('Règles');
{
  const conf = (apiKey, apiUrl, production = false, allowSandbox = false) => rules.resolveSaspayConfig({ apiKey, apiUrl, production, allowSandbox });
  check('minimum des paiements en ligne : 200 FCFA (refus de SasPay en dessous)', rules.SASPAY_MIN_AMOUNT === 200, rules.SASPAY_MIN_AMOUNT);
  let c = conf('');
  check('sans clé : désactivé (clé manquante)', !c.ok && c.missing === true, c);
  c = conf('sk_live_abc');
  check('clé sk_live_ : adresse réelle', c.ok && c.baseUrl === rules.SASPAY_LIVE_URL && c.mode === 'live', c);
  c = conf('sk_test_abc');
  check('clé sk_test_ : bac à sable', c.ok && c.baseUrl === rules.SASPAY_SANDBOX_URL && c.mode === 'sandbox', c);
  c = conf('sk_test_abc', 'https://api.saspay.me/api/v1/');
  check("clé d'essai sur l'adresse réelle : refusé", !c.ok && /réelle/.test(c.reason), c);
  c = conf('sk_live_abc', rules.SASPAY_SANDBOX_URL);
  check("clé réelle sur l'adresse d'essai : refusé", !c.ok && !c.missing, c);
  c = conf('sk_test_abc', 'http://localhost:3998');
  check('faux SasPay accepté hors production', c.ok && c.mode === 'local' && c.baseUrl === 'http://localhost:3998', c);
  c = conf('sk_live_abc', 'http://localhost:3998', true);
  check('adresse inconnue refusée en production', !c.ok, c);
  c = conf('sk_test_abc', undefined, true);
  check("clé d'essai refusée en production", !c.ok && /production/.test(c.reason), c);
  c = conf('sk_test_abc', undefined, true, true);
  check("… sauf essai explicite (SASPAY_ALLOW_SANDBOX)", c.ok && c.mode === 'sandbox', c);
  c = conf('pk_live_abc');
  check('clé au mauvais format refusée', !c.ok && !c.missing, c);

  const body = '{"event":"transaction.success","data":{"id":"x"}}';
  const now = Math.floor(Date.now() / 1000);
  const sign = (ts, b = body, s = SECRET) => createHmac('sha256', s).update(`${ts}.${b}`).digest('hex');
  check('signature valide', rules.checkWebhookSignature(Buffer.from(body), sign(now), String(now), SECRET, now) === 'ok');
  check('signature en majuscules acceptée', rules.checkWebhookSignature(Buffer.from(body), sign(now).toUpperCase(), String(now), SECRET, now) === 'ok');
  check('corps modifié : refusé', rules.checkWebhookSignature(Buffer.from(body.replace('x', 'y')), sign(now), String(now), SECRET, now) === 'invalid');
  check('autre secret : refusé', rules.checkWebhookSignature(Buffer.from(body), sign(now, body, 'autre'), String(now), SECRET, now) === 'invalid');
  check('vieille de plus de 5 minutes : refusée', rules.checkWebhookSignature(Buffer.from(body), sign(now - 301), String(now - 301), SECRET, now) === 'stale');
  check('datée de plus de 5 minutes dans le futur : refusée', rules.checkWebhookSignature(Buffer.from(body), sign(now + 301), String(now + 301), SECRET, now) === 'stale');
  check('à 5 minutes pile : acceptée', rules.checkWebhookSignature(Buffer.from(body), sign(now - 300), String(now - 300), SECRET, now) === 'ok');
  check('en-têtes absents : refusée', rules.checkWebhookSignature(Buffer.from(body), undefined, String(now), SECRET, now) === 'missing');
  check('horodatage mal formé : refusé', rules.checkWebhookSignature(Buffer.from(body), sign(now), '12a', SECRET, now) === 'invalid');

  check('montant envoyé en chaîne décimale', rules.toSaspayAmount(2500) === '2500.00' && rules.toSaspayAmount(100) === '100.00');
  check('montants comparés exactement', rules.sameAmount('2500.00', 2500) && rules.sameAmount('2500', 2500) && rules.sameAmount('2500.0', 2500) && !rules.sameAmount('2500.50', 2500) && !rules.sameAmount('25000.00', 2500) && !rules.sameAmount('abc', 2500) && !rules.sameAmount(null, 2500));
  check('montants de comptabilité gardés tels quels', rules.decimalOrNull('2537.50') === '2537.50' && rules.decimalOrNull('1e5') === null && rules.decimalOrNull(undefined) === null);
  check('réseaux vers moyens de paiement', rules.networkToMethod('mtn_cm') === 'mtn_mobile_money' && rules.networkToMethod('orange_cm') === 'orange_money' && rules.networkToMethod('card') === 'card' && rules.networkToMethod('wave_ci') === null);
  check('enveloppe SasPay lue', rules.unwrap({ success: true, data: { id: 1 }, code: 200 }).id === 1 && rules.unwrap([1, 2]).length === 2);
  check('erreurs SasPay lues (métier et validation)', rules.errorDetails({ success: false, error: { message: 'Solde', code: 'insufficient_balance' } }).code === 'insufficient_balance' && rules.errorDetails({ amount: ['Requis.'] }).message === 'amount : Requis.');
}

// ── Préparation ─────────────────────────────────────────────────────────
section('Préparation');
await fakeSaspay('/_reset', {});
const adminToken = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
check('connexion admin', !!adminToken);
const categoryId = (await call('GET', '/categories')).json[0].id;
const sellerEmail = `vendeur.saspay.${run}@test.local`;
await call('POST', '/seller/auth/register', { body: { firstName: 'Linda', lastName: 'Mbarga', email: sellerEmail, phone: '677001133', password: 'vendeur2026', acceptTerms: true } });
await wait(800);
const verifyToken = (await mails(sellerEmail)).map((m) => (m.Content.Body.replace(/=\r?\n/g, '').match(/token=3D([a-f0-9]{64})|token=([a-f0-9]{64})/) ?? []).slice(1).find(Boolean)).find(Boolean);
await call('POST', '/seller/auth/verify-email', { body: { token: verifyToken } });
const sellerToken = (await call('POST', '/seller/auth/login', { body: { email: sellerEmail, password: 'vendeur2026' } })).json.accessToken;
const sellerId = (await call('GET', '/seller/me', { token: sellerToken })).json.id;
await call('PATCH', `/admin/sellers/${sellerId}/status`, { token: adminToken, body: { status: 'approved' } });
await call('PUT', '/seller/store', { token: sellerToken, body: { name: `Linda ${run}`, slug: `linda-${run}` } });
async function publish(name, price) {
  const p = (await call('POST', '/seller/products', { token: sellerToken, body: { name, price, categoryId, description: 'Un produit pour tester le paiement en ligne SasPay.' } })).json;
  await call('POST', `/seller/products/${p.id}/cover`, { token: sellerToken, form: fileForm('file', 'c.png', PNG, 'image/png') });
  await call('POST', `/seller/products/${p.id}/file`, { token: sellerToken, form: fileForm('file', 'f.pdf', '%PDF-1.4 x', 'application/pdf') });
  for (let i = 0; i < 40 && (await call('GET', `/seller/products/${p.id}`, { token: sellerToken })).json.scanStatus !== 'clean'; i++) await wait(250);
  const s = (await call('POST', `/seller/products/${p.id}/submit`, { token: sellerToken, body: { certifyRights: true } })).json;
  if (s.reviewStatus === 'pending') await call('PATCH', `/admin/products/${p.id}/review`, { token: adminToken, body: { decision: 'approve' } });
  return p;
}
const product = await publish(`Formation SasPay ${run}`, 2500);
const cheap = await publish(`Guide SasPay ${run}`, 1500);
const free = await publish(`Cadeau SasPay ${run}`, 0);
check('vendeur validé, 3 produits en ligne', !!product.id && !!cheap.id && !!free.id && !!sellerToken);
let buyers = 0;
async function newOrder(p = product, email) {
  const buyer = email ?? `acheteur${++buyers}.saspay.${run}@test.local`;
  const r = await call('POST', '/orders', { body: { customerName: 'Awa Sossou', customerEmail: buyer, customerPhone: '699000066', items: [{ productId: p.id, quantity: 1 }], acceptTerms: true } });
  if (r.status !== 201) throw new Error(`commande refusée : ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}
const lastCreation = async () => (await fakeSaspay('/_requests')).requests.filter((q) => q.method === 'POST' && q.path === '/checkout-sessions/').at(-1);

// ── Ouverture de la page de paiement ────────────────────────────────────
section('Ouverture de la page de paiement');
const orderA = await newOrder();
let r = await call('POST', '/payments/initiate', { body: { orderId: orderA.id, currency: 'XAF' } });
check('page de paiement ouverte', r.status === 201 && r.json.paymentUrl?.startsWith(`${FAKE}/checkout/`) && !!r.json.paymentToken, [r.status, r.json]);
check('aucune clé dans la réponse', !r.text.includes('sk_') && !r.text.includes(SECRET), r.text);
const sessionA = r.json.paymentToken;
const urlA = r.json.paymentUrl;
let sent = await lastCreation();
check('clé envoyée dans l’en-tête Authorization', sent?.authOk === true, sent);
check('montant en chaîne décimale « 2500.00 », XAF, Cameroun', sent?.body.amount === '2500.00' && sent?.body.currency === 'XAF' && sent?.body.country === 'CM', sent?.body);
check('nom et e-mail de l’acheteur, sans son téléphone', sent?.body.customer_email === orderA.buyerEmail && sent?.body.customer_name === 'Awa Sossou' && !('customer_phone' in sent.body), sent?.body);
check('retour vers la page de confirmation de la boutique', sent?.body.return_url === 'http://localhost:3001/commande/succes', sent?.body.return_url);
check('commande rappelée dans les métadonnées', sent?.body.metadata?.order_number === orderA.orderNumber && sent?.body.metadata?.order_id === orderA.id, sent?.body.metadata);
check('page valable 30 minutes', Math.abs(new Date(sent?.body.expires_at).getTime() - Date.now() - 30 * 60_000) < 60_000, sent?.body.expires_at);
check('description lisible', sent?.body.description === `Commande BlackStore ${orderA.orderNumber}`, sent?.body.description);
check('session enregistrée « en attente »', sql(`select status || '|' || amount || '|' || currency from payment_attempts where session_id = '${sessionA}'`) === 'pending|2500|XAF');
check('commande toujours en attente, sans référence', orderRow(orderA.id) === 'pending|-|-|false', orderRow(orderA.id));
r = await call('POST', '/payments/initiate', { body: { orderId: orderA.id } });
check('double clic : la même page, pas de nouvelle session', r.json.paymentUrl === urlA && sql(`select count(*) from payment_attempts where order_id = '${orderA.id}'`) === '1', r.json);
const orderB = await newOrder(cheap);
const parallel = await Promise.all([1, 2, 3].map(() => call('POST', '/payments/initiate', { body: { orderId: orderB.id } })));
check('trois clics simultanés : une seule session', parallel.every((p) => p.status === 201 && p.json.paymentUrl === parallel[0].json.paymentUrl) && sql(`select count(*) from payment_attempts where order_id = '${orderB.id}'`) === '1', parallel.map((p) => p.status));
sent = await lastCreation();
check('montant de la commande à 1 500 FCFA', sent?.body.amount === '1500.00', sent?.body.amount);
const freeOrder = await newOrder(free);
r = await call('POST', '/payments/initiate', { body: { orderId: freeOrder.id } });
check('commande gratuite (déjà livrée) : rien à payer', freeOrder.status === 'paid' && r.status === 409, [freeOrder.status, r.status, msg(r)]);
r = await call('POST', '/payments/initiate', { body: { orderId: 'pas-un-identifiant' } });
check('identifiant mal formé : 400', r.status === 400 && /^Requête invalide/.test(msg(r)), [r.status, msg(r)]);
r = await call('POST', '/payments/initiate', { body: {} });
check('sans commande : 400', r.status === 400, r.status);
r = await call('POST', '/payments/initiate', { body: { orderId: '00000000-0000-4000-8000-000000000000' } });
check('commande inconnue : 404', r.status === 404, r.status);
await fakeSaspay('/_tamper', { amount: '1.00' });
const orderTamper = await newOrder();
r = await call('POST', '/payments/initiate', { body: { orderId: orderTamper.id } });
await fakeSaspay('/_tamper', { amount: null });
const tampered = (await fakeSaspay(`/_sessions?order_number=${orderTamper.orderNumber}`)).sessions[0];
check('montant inattendu chez SasPay : refusé et page annulée', r.status === 503 && tampered?.status === 'CANCELLED' && sql(`select count(*) from payment_attempts where order_id = '${orderTamper.id}'`) === '0', [r.status, tampered?.status]);

// ── Paiement confirmé par notification ──────────────────────────────────
section('Paiement confirmé par notification');
const mailsBefore = (await mails(orderA.buyerEmail)).length;
let paid = await fakeSaspay('/_pay', { session_id: sessionA, outcome: 'success', network: 'mtn_cm', notify: true });
check('notification acceptée (200)', paid.webhook?.status === 200, paid.webhook);
check('commande payée', await until(() => statusOf(orderA.id) === 'paid'), statusOf(orderA.id));
check('référence SasPay, MTN Mobile Money, date de paiement', orderRow(orderA.id) === `paid|${paid.transaction.reference}|mtn_mobile_money|true`, orderRow(orderA.id));
check('session payée : transaction, devise, montants, réseau', attempt(sessionA) === `paid|${paid.transaction.id}|${paid.transaction.reference}|XAF|2500.00|2450.00|mtn_cm`, attempt(sessionA));
check('lien de téléchargement créé', sql(`select count(*) from download_tokens dt join order_items oi on oi.id = dt.order_item_id where oi.order_id = '${orderA.id}'`) === '1');
check('vente créditée au vendeur', sql(`select count(*) from wallet_entries we join order_items oi on oi.id = we.order_item_id where oi.order_id = '${orderA.id}' and we.type = 'sale'`) === '1');
check('e-mails envoyés à l’acheteur (liens et confirmation)', await until(async () => (await mails(orderA.buyerEmail)).length >= mailsBefore + 2), (await mails(orderA.buyerEmail)).length);
const mailsAfter = (await mails(orderA.buyerEmail)).length;
r = await fakeSaspay('/_webhook', { event: 'transaction.success', transaction_id: paid.transaction.id });
await wait(1500);
check('notification répétée : acceptée sans rien refaire', r.status === 200 && sql(`select count(*) from download_tokens dt join order_items oi on oi.id = dt.order_item_id where oi.order_id = '${orderA.id}'`) === '1' && sql(`select count(*) from wallet_entries we join order_items oi on oi.id = we.order_item_id where oi.order_id = '${orderA.id}'`) === '1' && (await mails(orderA.buyerEmail)).length === mailsAfter, r);
r = await call('POST', '/payments/initiate', { body: { orderId: orderA.id } });
check('commande payée : plus de page de paiement', r.status === 409 && /déjà payée/.test(msg(r)), [r.status, msg(r)]);
r = await call('GET', `/orders/by-number/${orderA.orderNumber}?email=${encodeURIComponent(orderA.buyerEmail)}`);
check('page de confirmation : payée, avec le lien', r.json.status === 'paid' && r.json.items[0].downloadTokens.length === 1, r.json.status);

// ── Notifications refusées ──────────────────────────────────────────────
section('Notifications refusées');
r = await fakeSaspay('/_webhook', { event: 'transaction.success', data: { id: 'x' }, badSignature: true });
check('signature fausse : 401', r.status === 401, r);
r = await fakeSaspay('/_webhook', { event: 'transaction.success', data: { id: 'x' }, timestamp: Math.floor(Date.now() / 1000) - 400 });
check('notification vieille de plus de 5 minutes : 401', r.status === 401, r);
r = await fakeSaspay('/_webhook', { event: 'transaction.success', data: { id: 'x' }, timestamp: Math.floor(Date.now() / 1000) + 400 });
check('notification datée du futur : 401', r.status === 401, r);
r = await fakeSaspay('/_webhook', { event: 'transaction.success', data: { id: 'x' }, secret: 'whsec_pirate' });
check('signée avec un autre secret : 401', r.status === 401, r);
r = await call('POST', '/payments/saspay/webhook', { raw: '{"event":"transaction.success","data":{}}' });
check('sans en-têtes de signature : 401', r.status === 401, r.status);
{
  const ts = Math.floor(Date.now() / 1000);
  const signed = '{"event":"webhook.test","data":{}}';
  const sig = createHmac('sha256', SECRET).update(`${ts}.${signed}`).digest('hex');
  r = await webhook('{"event":"transaction.success","data":{"id":"autre"}}', { timestamp: ts, signature: sig });
  check('signature d’un autre contenu : 401', r.status === 401, r.status);
}
r = await webhook('{ "event" : "webhook.test",\n  "data" : { } }', { event: 'webhook.test' });
check('corps brut vérifié tel quel (espaces, retours à la ligne) : 200', r.status === 200 && r.json.received === true, [r.status, r.json]);
r = await webhook('pas du json', {});
check('signé mais mal formé : 400', r.status === 400, r.status);
r = await webhook(JSON.stringify({ event: 'transaction.success', data: { id: '9c3f2a10-4b7e-4f1a-9d2e-9b6a7c1e4a02', status: 'SUCCESS', amount: '1500.00' } }));
await wait(1500);
check('paiement inconnu de SasPay : rien livré', r.status === 200 && statusOf(orderB.id) === 'pending', [r.status, statusOf(orderB.id)]);
// Le contenu ne fait pas foi : une notification « SUCCESS » pour un paiement refusé ne livre rien.
const sessionB = sql(`select session_id from payment_attempts where order_id = '${orderB.id}'`);
const failedB = await fakeSaspay('/_pay', { session_id: sessionB, outcome: 'failed', notify: false });
r = await webhook(JSON.stringify({ event: 'transaction.success', data: { id: failedB.transaction.id, status: 'SUCCESS', amount: '1500.00' } }));
await wait(1500);
check('notification « réussie » d’un paiement refusé : rien livré', r.status === 200 && statusOf(orderB.id) === 'pending' && attempt(sessionB).startsWith('pending|'), [statusOf(orderB.id), attempt(sessionB)]);

// ── Paiement refusé puis réussi sur la même page ────────────────────────
section('Paiement refusé puis réussi sur la même page');
r = await fakeSaspay('/_webhook', { event: 'transaction.failed', transaction_id: failedB.transaction.id });
await wait(1500);
check('paiement refusé : la page reste ouverte, la commande en attente', r.status === 200 && statusOf(orderB.id) === 'pending' && attempt(sessionB).startsWith('pending|'), [statusOf(orderB.id), attempt(sessionB)]);
paid = await fakeSaspay('/_pay', { session_id: sessionB, outcome: 'success', network: 'orange_cm', notify: true });
check('second essai réussi : commande payée (Orange Money)', await until(() => orderRow(orderB.id) === `paid|${paid.transaction.reference}|orange_money|true`), orderRow(orderB.id));

// ── Suivi automatique (notification perdue) ─────────────────────────────
section('Suivi automatique (notification perdue)');
const orderD = await newOrder();
r = await call('POST', '/payments/initiate', { body: { orderId: orderD.id } });
await fakeSaspay('/_pay', { session_id: r.json.paymentToken, outcome: 'success', notify: false });
check('payée sans notification : retrouvée par le suivi', await until(() => statusOf(orderD.id) === 'paid', 12000), statusOf(orderD.id));
check('vérifications comptées', Number(sql(`select checks from payment_attempts where order_id = '${orderD.id}'`)) >= 1);

// ── Page de la commande (retour depuis SasPay) ──────────────────────────
section('Page de la commande (retour depuis SasPay)');
const orderE = await newOrder();
r = await call('POST', '/payments/initiate', { body: { orderId: orderE.id } });
const sessionE = r.json.paymentToken;
await wait(1200);
await fakeSaspay('/_reset', {});
const burst = [];
for (let i = 0; i < 10; i++) burst.push(await call('GET', `/orders/by-number/${orderE.orderNumber}?email=${encodeURIComponent(orderE.buyerEmail)}`));
const statusCalls = (await fakeSaspay('/_requests')).requests.filter((q) => q.path === `/checkout-sessions/${sessionE}/status/`).length;
check('10 consultations rapides : SasPay interrogé au plus 3 fois', burst.every((b) => b.json.status === 'pending') && statusCalls <= 3, statusCalls);
await fakeSaspay('/_pay', { session_id: sessionE, outcome: 'success', notify: false });
check('retour sur la page : la commande apparaît payée', await until(async () => (await call('GET', `/orders/by-number/${orderE.orderNumber}?email=${encodeURIComponent(orderE.buyerEmail)}`)).json.status === 'paid', 8000));

// ── Page expirée ────────────────────────────────────────────────────────
section('Page expirée');
const orderF = await newOrder();
r = await call('POST', '/payments/initiate', { body: { orderId: orderF.id } });
const sessionF = r.json.paymentToken;
await fakeSaspay('/_expire', { session_id: sessionF });
check('page expirée : session close, commande non payée', await until(() => attempt(sessionF).startsWith('expired|') && statusOf(orderF.id) === 'failed', 12000), [attempt(sessionF), statusOf(orderF.id)]);
r = await call('POST', '/payments/initiate', { body: { orderId: orderF.id } });
check('commande non payée : plus de nouvelle page', r.status === 409, r.status);

// ── Nouvelle page après 20 minutes ──────────────────────────────────────
section('Nouvelle page après 20 minutes');
const orderH = await newOrder();
r = await call('POST', '/payments/initiate', { body: { orderId: orderH.id } });
const sessionH1 = r.json.paymentToken;
sql(`update payment_attempts set created_at = now() - interval '25 minutes' where session_id = '${sessionH1}'`);
r = await call('POST', '/payments/initiate', { body: { orderId: orderH.id } });
const sessionH2 = r.json.paymentToken;
const h1 = (await fakeSaspay(`/_sessions?order_number=${orderH.orderNumber}`)).sessions.find((s) => s.id === sessionH1);
check('nouvelle page ouverte, l’ancienne annulée chez SasPay', r.status === 201 && sessionH2 !== sessionH1 && h1?.status === 'CANCELLED' && attempt(sessionH1).startsWith('cancelled|'), [r.status, h1?.status, attempt(sessionH1)]);
check('une seule page payable pour la commande', sql(`select count(*) from payment_attempts where order_id = '${orderH.id}' and status = 'pending'`) === '1');
const orderH3 = await newOrder();
r = await call('POST', '/payments/initiate', { body: { orderId: orderH3.id } });
const sessionH3 = r.json.paymentToken;
sql(`update payment_attempts set created_at = now() - interval '25 minutes', last_checked_at = now() where session_id = '${sessionH3}'`);
await fakeSaspay('/_pay', { session_id: sessionH3, outcome: 'success', notify: false });
r = await call('POST', '/payments/initiate', { body: { orderId: orderH3.id } });
check('ancienne page payée entre-temps : livrée, pas de nouvelle page', r.status === 409 && statusOf(orderH3.id) === 'paid' && sql(`select count(*) from payment_attempts where order_id = '${orderH3.id}'`) === '1', [r.status, statusOf(orderH3.id)]);

// ── Montants et moyens de paiement ──────────────────────────────────────
section('Montants et moyens de paiement');
const orderCard = await newOrder();
r = await call('POST', '/payments/initiate', { body: { orderId: orderCard.id } });
paid = await fakeSaspay('/_pay', { session_id: r.json.paymentToken, outcome: 'success', network: 'card', currency: 'USD', requested_amount: '4.10', notify: true });
check('carte en dollars (conversion SasPay) : payée, montant gardé en USD', await until(() => orderRow(orderCard.id).startsWith('paid|') && orderRow(orderCard.id).includes('|card|')) && attempt(r.json.paymentToken).includes('|USD|4.10|'), [orderRow(orderCard.id), attempt(r.json.paymentToken)]);
const orderWrong = await newOrder();
r = await call('POST', '/payments/initiate', { body: { orderId: orderWrong.id } });
await fakeSaspay('/_pay', { session_id: r.json.paymentToken, outcome: 'success', requested_amount: '100.00', notify: true });
check('paiement de 100 FCFA pour une commande de 2 500 : rien livré', await until(() => attempt(r.json.paymentToken).startsWith('failed|')) && statusOf(orderWrong.id) !== 'paid' && sql(`select count(*) from download_tokens dt join order_items oi on oi.id = dt.order_item_id where oi.order_id = '${orderWrong.id}'`) === '0', [attempt(r.json.paymentToken), statusOf(orderWrong.id)]);

const oldPrice = await publish(`Ancien prix SasPay ${run}`, 2000);
sql(`update products set price = 150 where id = '${oldPrice.id}'`);
const orderSmall = await newOrder(oldPrice);
r = await call('POST', '/payments/initiate', { body: { orderId: orderSmall.id } });
check('commande de 150 FCFA (produit mis en vente avant la règle) : 400 clair, rien demandé à SasPay', r.status === 400 && /commence à 200 FCFA/.test(msg(r)) && /150 FCFA/.test(msg(r)) && sql(`select count(*) from payment_attempts where order_id = '${orderSmall.id}'`) === '0', [r.status, msg(r)]);
r = await call('POST', '/products', { token: adminToken, body: { name: `Petit prix ${run}`, description: 'Produit de l’admin à 150 FCFA.', price: 150, categoryId } });
check('produit de l’admin à 150 FCFA : refusé', r.status === 400 && /au moins 200 FCFA/.test(msg(r)), [r.status, msg(r)]);
r = await call('PATCH', `/products/${oldPrice.id}`, { token: adminToken, body: { version: '1.1' } });
check('ancien produit à 150 FCFA : ses autres champs restent modifiables', r.status === 200, [r.status, msg(r)]);
r = await call('PATCH', `/products/${oldPrice.id}`, { token: adminToken, body: { price: 100 } });
check('mais pas un nouveau prix sous 200 FCFA', r.status === 400 && /au moins 200 FCFA/.test(msg(r)), [r.status, msg(r)]);

// ── Paiement en double ──────────────────────────────────────────────────
section('Paiement en double');
const orderI = await newOrder();
r = await call('POST', '/payments/initiate', { body: { orderId: orderI.id } });
const sessionI1 = r.json.paymentToken;
// Seconde page ouverte hors de BlackStore (par exemple un ancien lien) : même commande, même montant.
const extra = await fakeApi('POST', '/checkout-sessions/', { amount: '2500.00', currency: 'XAF', customer_email: orderI.buyerEmail, customer_name: 'Awa Sossou' });
sql(`insert into payment_attempts (id, order_id, session_id, checkout_url, amount, updated_at) values (gen_random_uuid(), '${orderI.id}', '${extra.id}', '${extra.checkout_url}', 2500, now())`);
await fakeSaspay('/_pay', { session_id: sessionI1, outcome: 'success', notify: true });
await until(() => statusOf(orderI.id) === 'paid');
await fakeSaspay('/_pay', { session_id: extra.id, outcome: 'success', notify: true });
check('second paiement : marqué « en double », à rembourser', await until(() => attempt(extra.id).startsWith('duplicate|')), attempt(extra.id));
check('livré et crédité une seule fois', sql(`select count(*) from download_tokens dt join order_items oi on oi.id = dt.order_item_id where oi.order_id = '${orderI.id}'`) === '1' && sql(`select count(*) from wallet_entries we join order_items oi on oi.id = we.order_item_id where oi.order_id = '${orderI.id}'`) === '1');

// ── État pour l'admin ───────────────────────────────────────────────────
section('État pour l’admin');
r = await call('GET', '/admin/payments/status');
check('sans connexion : 401', r.status === 401, r.status);
r = await call('GET', '/admin/payments/status', { token: sellerToken });
check('vendeur : 401', r.status === 401, r.status);
r = await call('GET', '/admin/payments/status', { token: adminToken });
const st = r.json;
check('SasPay actif (faux SasPay local), clé acceptée', st.configured === true && st.keyMissing === false && st.mode === 'local' && st.credentials === 'ok' && st.problem === null, st);
check('adresse et événements du webhook à déclarer', st.webhookUrl === 'http://localhost:3100/payments/saspay/webhook' && st.webhookEvents.join(',') === 'transaction.success,transaction.failed' && st.webhookSecret === true, st);
check('dernière notification reçue', !!st.lastWebhook?.at && typeof st.lastWebhook.event === 'string', st.lastWebhook);
check('chiffres des 30 derniers jours', st.last30Days.paid >= 7 && st.last30Days.duplicates >= 1 && st.last30Days.opened >= st.last30Days.paid, st.last30Days);
check('paiement en double listé avec la commande', st.duplicates.some((d) => d.orderNumber === orderI.orderNumber && d.amount === 2500 && d.sessionId === extra.id), st.duplicates);
check('ni clé ni secret dans la réponse', !r.text.includes(FAKE_KEY) && !r.text.includes(SECRET), 'secret présent');
await fakeSaspay('/_fail', { match: '/pricing/my-rates/', status: 401, code: 'authentication_failed', times: 2 });
r = await call('GET', '/admin/payments/status', { token: adminToken });
check('clé refusée par SasPay : signalée', r.json.credentials === 'refused', r.json.credentials);

// ── Erreurs de SasPay ───────────────────────────────────────────────────
section('Erreurs de SasPay');
const orderX = await newOrder();
await fakeSaspay('/_fail', { match: '/checkout-sessions/', method: 'POST', status: 500, code: 'server_error', times: 1 });
r = await call('POST', '/payments/initiate', { body: { orderId: orderX.id } });
check('SasPay en panne (500) : 503 compréhensible, rien enregistré', r.status === 503 && /indisponible/.test(msg(r)) && sql(`select count(*) from payment_attempts where order_id = '${orderX.id}'`) === '0', [r.status, msg(r)]);
await fakeSaspay('/_fail', { match: '/checkout-sessions/', method: 'POST', status: 401, code: 'authentication_failed', times: 1 });
r = await call('POST', '/payments/initiate', { body: { orderId: orderX.id } });
check('clé refusée (401) : 503 pour l’acheteur', r.status === 503, [r.status, msg(r)]);
r = await call('POST', '/payments/initiate', { body: { orderId: orderX.id } });
check('SasPay de retour : la page s’ouvre', r.status === 201, r.status);
const orderMin = await newOrder();
await fakeSaspay('/_fail', { match: '/checkout-sessions/', method: 'POST', status: 400, code: 'validation', message: 'amount : Le montant minimum est de 3 000 XAF.', times: 1 });
r = await call('POST', '/payments/initiate', { body: { orderId: orderMin.id } });
check('minimum relevé par SasPay : 400 avec son montant, pas « indisponible »', r.status === 400 && /commence à 3000 FCFA/.test(msg(r)), [r.status, msg(r)]);
const orderY = await newOrder();
await fakeSaspay('/_fail', { match: '/checkout-sessions/', method: 'POST', status: 429, code: 'throttled', times: 1 });
r = await call('POST', '/payments/initiate', { body: { orderId: orderY.id } });
check('trop d’appels (429) : « réessayez dans une minute »', r.status === 503 && /minute/.test(msg(r)), [r.status, msg(r)]);
// Pendant la pause, une notification valide est quand même traitée.
const xSession = sql(`select session_id from payment_attempts where order_id = '${orderX.id}' and status = 'pending'`);
await fakeSaspay('/_pay', { session_id: xSession, outcome: 'success', notify: true });
check('pendant la pause : une notification signée livre quand même', await until(() => statusOf(orderX.id) === 'paid'), statusOf(orderX.id));
const log = new URL('./api.log', import.meta.url);
if (existsSync(log) && Date.now() - statSync(log).mtimeMs < 10 * 60_000) {
  const text = readFileSync(log, 'utf8');
  check('journal : erreurs SasPay notées avec leur code', /SasPay 401 authentication_failed/.test(text) && /SasPay limite les appels \(429\)/.test(text));
  check('journal : jamais la clé ni le secret', !text.includes(FAKE_KEY) && !text.includes(SECRET));
} else {
  console.log('  (journal de l’API absent : vérifications du journal non faites)');
}

console.log(`\n${ok} vérifications réussies, ${ko} échouées`);
process.exit(ko > 0 ? 1 : 0);
