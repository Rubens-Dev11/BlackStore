// Essais de bout en bout : intégrations des boutiques et de BlackStore (webhooks Zapier/Make/n8n, Brevo,
// Mailchimp) et API publique. Règles de sécurité (adresses internes, signature, chiffrement), gestion par le
// vendeur et l'admin, ventes transmises (part de chaque boutique, client seulement s'il a accepté), essais
// répétés, mise en pause, renvoi, remboursement, clés d'API, limites, retrait par l'admin, textes publics.
// Un faux Zapier/Brevo/Mailchimp tourne dans ce script (port 3996). L'API doit tourner avec
// INTEGRATIONS_ALLOW_PRIVATE_URLS=true, INTEGRATION_RETRY_MS=300, BREVO_API_URL et MAILCHIMP_API_URL (voir api.env).
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… [STOREFRONT=http://localhost:3001] node e2e-integrations.mjs
import { execSync } from 'child_process';
import { payOrder } from './saspay-pay.mjs';
import { createHash, createHmac } from 'crypto';
import http from 'http';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const rules = require('../../apps/api/dist/src/modules/integrations/integration-rules.js');
const { safeRequest } = require('../../apps/api/dist/src/modules/integrations/safe-http.js');

const API = 'http://localhost:3100';
const STOREFRONT = process.env.STOREFRONT ?? 'http://localhost:3001';
const FAKE = 'http://127.0.0.1:3996';
const run = Date.now().toString(36);
let ok = 0;
let ko = 0;
const check = (label, condition, detail) => {
  condition ? ok++ : ko++;
  console.log(`  ${condition ? '✓' : '✗'} ${label}${condition ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
};
const section = (title) => console.log(`\n${title}`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sql = (query) =>
  execSync(`docker exec -e PGPASSWORD=${process.env.BS_PG_PASS} bs-test-postgres psql -U bstest -d bstest -tAc "${query.replace(/"/g, '\\"')}"`, {
    encoding: 'utf8',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  }).trim();
let ipCount = 0;
async function call(method, path, { body, token, form, ip, headers: extra } = {}) {
  const headers = { 'X-Real-IP': ip ?? `10.67.${Math.floor(ipCount / 250)}.${(ipCount++ % 250) + 1}`, ...extra };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, { method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}
const msg = (r) => (Array.isArray(r.json?.message) ? r.json.message.join(' | ') : r.json?.message);
const decodeQP = (s) => {
  const soft = s.replace(/=\r?\n/g, '');
  const b = [];
  for (let i = 0; i < soft.length; i++) {
    const h = soft.slice(i + 1, i + 3);
    if (soft[i] === '=' && /^[0-9A-F]{2}$/i.test(h)) {
      b.push(parseInt(h, 16));
      i += 2;
    } else b.push(...Buffer.from(soft[i], 'utf8'));
  }
  return Buffer.from(b).toString('utf8');
};
const decodeHeader = (h) =>
  h.replace(/=\?UTF-8\?([QB])\?(.*?)\?=\s*/gi, (_, enc, data) =>
    enc.toUpperCase() === 'B' ? Buffer.from(data, 'base64').toString('utf8') : decodeQP(data.replace(/_/g, ' ')),
  );
async function mails(email) {
  const data = await (await fetch(`http://localhost:8028/api/v2/search?kind=to&query=${encodeURIComponent(email)}`)).json();
  return data.items.map((m) => {
    const head = m.Raw.Data.split('\r\n\r\n')[0].replace(/\r\n[ \t]+/g, ' ').split('\r\n');
    const header = (name) => head.find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))?.slice(name.length + 1).trim() ?? '';
    return { subject: decodeHeader(header('Subject')), body: decodeQP(m.Content.Body).replace(/&#39;/g, "'").replace(/[  ]/g, ' ') };
  });
}
async function until(condition, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await condition()) return true;
    await wait(300);
  }
  return false;
}
async function page(path) {
  const res = await fetch(STOREFRONT + path);
  const html = (await res.text()).replace(/<!-- -->/g, '').replace(/[  ]/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"');
  return { status: res.status, html };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const fileForm = (name, content, type) => {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  return form;
};
const client = (label) => `${label}.integ.${run}@test.local`;

// ── Faux Zapier / Brevo / Mailchimp ─────────────────────────────────────
const received = [];
const hookStatus = { fail: 500, gone: 410, always500: 500 };
const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    let json = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch {
      /* corps non JSON */
    }
    const entry = { method: req.method, path: req.url, headers: req.headers, raw, json };
    const reply = (status, body = {}) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let m;
    if (req.method === 'POST' && (m = req.url.match(/^\/hook\/([\w-]+)$/))) {
      received.push(entry);
      return reply(hookStatus[m[1]] ?? 200, { ok: true });
    }
    if (req.method === 'GET' && (m = req.url.match(/^\/brevo\/v3\/contacts\/lists\/(\w+)$/))) {
      received.push(entry);
      if (!['xkeysib-good', 'xkeysib-noattr'].includes(req.headers['api-key'])) return reply(401, { code: 'unauthorized', message: 'Key not found' });
      if (m[1] === '999') return reply(404, { code: 'document_not_found', message: 'List ID does not exist' });
      return reply(200, { id: Number(m[1]), name: 'Clients', uniqueSubscribers: 3 });
    }
    if (req.method === 'POST' && req.url === '/brevo/v3/contacts') {
      received.push(entry);
      if (req.headers['api-key'] === 'xkeysib-noattr' && json?.attributes) return reply(400, { code: 'invalid_parameter', message: 'attribute FIRSTNAME does not exist' });
      if (String(json?.email).includes('refuse')) return reply(400, { code: 'invalid_parameter', message: 'Invalid email address' });
      return reply(201, { id: 1 });
    }
    const goodAuth = `Basic ${Buffer.from('blackstore:good-us21').toString('base64')}`;
    if (req.method === 'GET' && (m = req.url.match(/^\/mailchimp\/us21\/3\.0\/lists\/(\w+)$/))) {
      received.push(entry);
      if (req.headers.authorization !== goodAuth) return reply(401, { title: 'API Key Invalid' });
      if (m[1] !== 'abc123') return reply(404, { title: 'Resource Not Found' });
      return reply(200, { id: 'abc123', name: 'Audience', stats: { member_count: 5 } });
    }
    if (req.method === 'PUT' && /^\/mailchimp\/us21\/3\.0\/lists\/abc123\/members\/[a-f0-9]{32}$/.test(req.url)) {
      received.push(entry);
      return reply(200, { id: req.url.split('/').pop(), status: 'subscribed' });
    }
    reply(404, { error: 'inconnu' });
  });
});
await new Promise((resolve) => fake.listen(3996, '127.0.0.1', resolve));
const hooks = (name) => received.filter((e) => e.path === `/hook/${name}`);
const untilHook = (name, predicate, ms) => until(() => hooks(name).some(predicate), ms);
const verify = (entry, secret) => {
  const parts = Object.fromEntries(String(entry.headers['x-blackstore-signature']).split(',').map((p) => p.split('=')));
  const expected = createHmac('sha256', secret).update(`${parts.t}.${entry.raw}`).digest('hex');
  return parts.v1 === expected && Math.abs(Date.now() / 1000 - Number(parts.t)) < 300;
};

try {
  // ── Règles de sécurité (code compilé) ─────────────────────────────────
  section('Règles de sécurité');
  const refused = ['https://127.0.0.1/x', 'https://10.1.2.3/x', 'https://192.168.1.10/', 'https://169.254.169.254/latest', 'https://localhost/x', 'https://[::1]/x', 'https://intranet/x', 'https://api.local/x', 'http://hooks.zapier.com/x', 'https://user:pw@hooks.zapier.com/x', 'pas une adresse'];
  check('adresses internes, sans https ou avec identifiants refusées', refused.every((u) => 'error' in rules.checkWebhookUrl(u, false)), refused.filter((u) => !('error' in rules.checkWebhookUrl(u, false))));
  const zap = rules.checkWebhookUrl('https://hooks.zapier.com/hooks/catch/123/abc/#x', false);
  check('adresse Zapier acceptée (sans le #)', zap.url === 'https://hooks.zapier.com/hooks/catch/123/abc/', zap);
  check('IPv4 privées et IPv6 locales reconnues', ['::ffff:127.0.0.1', '100.64.0.1', 'fd00::1', 'fe80::1', '0.0.0.0', '224.0.0.1'].every(rules.isPrivateAddress) && !['8.8.8.8', '2001:4860:4860::8888', '102.220.19.33'].some(rules.isPrivateAddress));
  let blocked = '';
  try {
    await safeRequest('POST', `${FAKE}/hook/ok`, { body: '{}', allowPrivate: false });
  } catch (error) {
    blocked = error.message;
  }
  check('appel direct vers 127.0.0.1 bloqué', /interne/.test(blocked), blocked);
  blocked = '';
  try {
    await safeRequest('POST', 'http://localhost:3996/hook/ok', { body: '{}', allowPrivate: false });
  } catch (error) {
    blocked = error.message;
  }
  check('nom de domaine qui mène au serveur lui-même bloqué (vérifié après résolution)', /interne/.test(blocked), blocked);
  check('aucun appel n’est parti vers le faux outil', hooks('ok').length === 0);
  const enc = rules.encryptSecret('secret-a', 'xkeysib-123');
  check('secret chiffré, relu avec la bonne clé seulement', !enc.includes('xkeysib') && rules.decryptSecret('secret-a', enc) === 'xkeysib-123' && rules.decryptSecret('secret-b', enc) === null);
  check('signature t=…,v1=HMAC-SHA256', rules.signPayload('k', '{"a":1}', 1700000000) === `t=1700000000,v1=${createHmac('sha256', 'k').update('1700000000.{"a":1}').digest('hex')}`);
  const generated = rules.newApiKey();
  check('clé d’API : bs_ + 40 caractères, empreinte SHA-256', /^bs_[A-Za-z0-9]{40}$/.test(generated.key) && generated.hash === createHash('sha256').update(generated.key).digest('hex') && generated.key.startsWith(generated.prefix));
  check('serveur Mailchimp lu dans la clé, nom découpé', rules.mailchimpDataCenter('abc-us21') === 'us21' && rules.mailchimpDataCenter('abc') === null && rules.splitName(' Mireille  Nkoa Mballa ').last === 'Nkoa Mballa');

  // ── Préparation ───────────────────────────────────────────────────────
  section('Préparation');
  const admin = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
  check('connexion admin', !!admin);
  // Les intégrations et clés de BlackStore (admin) restent d'une série à l'autre : on repart de zéro.
  sql('delete from integrations where store_id is null');
  sql('delete from api_keys where store_id is null');
  const categoryId = (await call('GET', '/categories')).json[0].id;

  const SELLER_PIN = '482915';
  async function makeSeller(label, { store = true } = {}) {
    const email = `${label}.vendeur-integ.${run}@test.local`;
    await call('POST', '/seller/auth/register', { body: { firstName: 'Awa', lastName: 'Outils', email, phone: '677001188', password: 'vendeur2026', acceptTerms: true }, ip: '10.67.250.1' });
    await wait(800);
    const link = (await mails(email)).map((m) => m.body.match(/token=([a-f0-9]{64})/)?.[1]).find(Boolean);
    await call('POST', '/seller/auth/verify-email', { body: { token: link } });
    const token = (await call('POST', '/seller/auth/login', { body: { email, password: 'vendeur2026' } })).json.accessToken;
    const id = (await call('GET', '/seller/me', { token })).json.id;
    await call('PATCH', `/admin/sellers/${id}/status`, { token: admin, body: { status: 'approved' } });
    // Code PIN demandé pour créer une clé d'API.
    await call('POST', '/seller/me/pin', { token, body: { password: 'vendeur2026', pin: SELLER_PIN } });
    const slug = `outils-${label}-${run}`;
    if (store) await call('PUT', '/seller/store', { token, body: { name: `Boutique ${label} ${run}`, slug } });
    return { email, token, id, slug };
  }
  async function publish(seller, name, price) {
    const p = (await call('POST', '/seller/products', { token: seller.token, body: { name, price, categoryId, description: 'Un produit pour tester les intégrations.' } })).json;
    await call('POST', `/seller/products/${p.id}/cover`, { token: seller.token, form: fileForm('c.png', PNG, 'image/png') });
    await call('POST', `/seller/products/${p.id}/file`, { token: seller.token, form: fileForm('f.zip', 'PK fichier', 'application/zip') });
    for (let i = 0; i < 40 && (await call('GET', `/seller/products/${p.id}`, { token: seller.token })).json.scanStatus !== 'clean'; i++) await wait(250);
    const s = (await call('POST', `/seller/products/${p.id}/submit`, { token: seller.token, body: { certifyRights: true } })).json;
    if (s.reviewStatus === 'pending') await call('PATCH', `/admin/products/${p.id}/review`, { token: admin, body: { decision: 'approve' } });
    return (await call('GET', `/seller/products/${p.id}`, { token: seller.token })).json;
  }
  /** Commande (nom « Mireille Nkoa »), payée par le faux SasPay sauf `pay: false`. */
  async function order(products, email, { pay = true, share } = {}) {
    const body = { customerName: 'Mireille Nkoa', customerEmail: email, customerPhone: '699000088', items: products.map((p) => ({ productId: p.id, quantity: 1 })), acceptTerms: true };
    if (share !== undefined) body.shareContact = share;
    const r = await call('POST', '/orders', { body });
    if (r.status !== 201) throw new Error(`commande refusée : ${r.status} ${JSON.stringify(r.json)}`);
    if (r.json.status === 'paid' || !pay) return r.json;
    await payOrder(call, r.json);
    return r.json;
  }
  const itemOf = (orderId, productId) => sql(`select id from order_items where order_id = '${orderId}' and product_id = '${productId}' limit 1`);
  const earningOf = (itemId) => Number(sql(`select amount from wallet_entries where order_item_id = '${itemId}' and type = 'sale'`));

  const awa = await makeSeller('awa');
  const bob = await makeSeller('bob');
  const carl = await makeSeller('carl', { store: false });
  check('vendeurs prêts', !!awa.token && !!bob.token && !!carl.token);
  const p1 = await publish(awa, `Guide Excel ${run}`, 5000);
  const p2 = await publish(awa, `Pack Canva ${run}`, 3000);
  const free = await publish(awa, `Modèles offerts ${run}`, 0);
  const pb = await publish(bob, `Formation Bob ${run}`, 4000);
  check('produits en vente', [p1, p2, free, pb].every((p) => p.reviewStatus === 'approved'), [p1, p2, free, pb].map((p) => p.reviewStatus));

  // ── Gestion par le vendeur ────────────────────────────────────────────
  section('Gestion par le vendeur');
  let r = await call('GET', '/seller/integrations');
  check('sans connexion : 401', r.status === 401, r.status);
  r = await call('GET', '/seller/integrations', { token: carl.token });
  check('vendeur sans boutique : rien à régler', r.status === 200 && r.json.hasStore === false, r.json);
  r = await call('POST', '/seller/integrations', { token: carl.token, body: { kind: 'webhook', url: `${FAKE}/hook/ok` } });
  check('vendeur sans boutique : création refusée (409)', r.status === 409 && /boutique/.test(msg(r)), [r.status, msg(r)]);
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'zapier', url: `${FAKE}/hook/ok` } });
  check('type inconnu refusé', r.status === 400 && /Type d’intégration inconnu/.test(msg(r)), msg(r));
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: 'ftp://exemple.com/x' } });
  check('adresse non https refusée en français', r.status === 400 && /https/.test(msg(r)), msg(r));
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: `${FAKE}/hook/ok`, events: ['order.created'] } });
  check('événement inconnu refusé', r.status === 400 && /Événement inconnu/.test(msg(r)), msg(r));
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: `${FAKE}/hook/ok`, events: [] } });
  check('aucun événement : refusé', r.status === 400 && /au moins un événement/.test(msg(r)), msg(r));
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: `${FAKE}/hook/ok`, name: 'Zapier — Sheets', secret: 'x' } });
  check('champ inconnu refusé', r.status === 400, r.status);

  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: `${FAKE}/hook/ok`, name: 'Zapier — Sheets' } });
  const hookOk = r.json;
  check('webhook ajouté avec sa clé de signature (une fois)', r.status === 201 && /^whsec_/.test(hookOk.signingSecret) && hookOk.state === 'active' && hookOk.events.join() === 'sale.completed,sale.refunded', r.json);
  const okSecret = hookOk.signingSecret;
  check('clé de signature chiffrée dans la base', !sql(`select secret from integrations where id = '${hookOk.id}'`).includes(okSecret));
  r = await call('GET', '/seller/integrations', { token: awa.token });
  check('liste : le webhook, sans sa clé', r.status === 200 && r.json.hasStore && r.json.integrations.length === 1 && !JSON.stringify(r.json).includes(okSecret) && r.json.limits.integrations === 10, r.json);
  r = await call('GET', `/seller/integrations/${hookOk.id}/cle`, { token: awa.token });
  check('« Afficher la clé » redonne la même clé', r.json.secret === okSecret, r.json);
  r = await call('PATCH', `/seller/integrations/${hookOk.id}`, { token: bob.token, body: { isActive: false } });
  check('un autre vendeur ne peut pas y toucher (404)', r.status === 404, r.status);
  r = await call('GET', `/seller/integrations/${hookOk.id}/cle`, { token: bob.token });
  check('ni lire sa clé (404)', r.status === 404, r.status);

  r = await call('POST', `/seller/integrations/${hookOk.id}/essai`, { token: awa.token });
  check('essai : vente fictive reçue', r.status === 200 && r.json.ok === true && /200/.test(r.json.message), r.json);
  const testHit = hooks('ok').at(-1);
  check('essai : en-têtes, signature valide, champ test', testHit?.json?.event === 'test' && testHit.json.test === true && testHit.headers['x-blackstore-event'] === 'test' && testHit.headers['x-blackstore-delivery'] === testHit.json.id && verify(testHit, okSecret), testHit?.headers);
  check('essai : exemple complet (client fictif, boutique du vendeur)', testHit?.json?.data?.customer?.email === 'awa@example.com' && testHit.json.data.store.slug === awa.slug, testHit?.json?.data);

  const hookBroken = (await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: `${FAKE}/hook/fail`, events: ['sale.completed'] } })).json;
  r = await call('POST', `/seller/integrations/${hookBroken.id}/essai`, { token: awa.token });
  check('essai vers un outil en panne : message clair', r.status === 200 && r.json.ok === false && /500/.test(r.json.message), r.json);
  check('nom par défaut : « Webhook <domaine> »', hookBroken.name === 'Webhook 127.0.0.1', hookBroken.name);
  await call('DELETE', `/seller/integrations/${hookBroken.id}`, { token: awa.token });

  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'brevo', apiKey: 'xkeysib-mauvaise', listId: '12' } });
  check('Brevo : clé refusée détectée tout de suite', r.status === 400 && /refuse cette clé/.test(msg(r)), msg(r));
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'brevo', apiKey: 'xkeysib-good', listId: '999' } });
  check('Brevo : liste introuvable détectée', r.status === 400 && /Liste introuvable/.test(msg(r)), msg(r));
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'brevo', apiKey: 'xkeysib-good', listId: 'abc' } });
  check('Brevo : numéro de liste non numérique refusé', r.status === 400 && /nombre/.test(msg(r)), msg(r));
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'brevo', apiKey: 'xkeysib-good', listId: '12' } });
  const brevo = r.json;
  check('Brevo ajouté, nommé d’après la liste', r.status === 201 && brevo.name === 'Brevo — Clients' && brevo.apiKeyHint === '••••good' && brevo.listId === '12', r.json);
  check('clé Brevo chiffrée dans la base', !sql(`select secret from integrations where id = '${brevo.id}'`).includes('xkeysib-good'));
  r = await call('POST', `/seller/integrations/${brevo.id}/essai`, { token: awa.token });
  check('Brevo : « Tester la connexion »', r.json.ok === true && /Clients/.test(r.json.message) && /3 contacts/.test(r.json.message), r.json);
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'mailchimp', apiKey: 'sansserveur', listId: 'abc123' } });
  check('Mailchimp : clé sans serveur (-us21) refusée', r.status === 400 && /us/.test(msg(r)), msg(r));
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'mailchimp', apiKey: 'good-us21', listId: 'abc123' } });
  const mailchimp = r.json;
  check('Mailchimp ajouté (serveur us21, identifiant Basic)', r.status === 201 && mailchimp.name === 'Mailchimp — Audience', r.json);
  const noAttr = (await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'brevo', apiKey: 'xkeysib-noattr', listId: '13', name: 'Brevo sans champs' } })).json;
  check('deuxième liste Brevo (compte sans FIRSTNAME)', !!noAttr.id, noAttr);

  const bobHook = (await call('POST', '/seller/integrations', { token: bob.token, body: { kind: 'webhook', url: `${FAKE}/hook/bob` } })).json;
  check('Bob a son propre webhook', !!bobHook.id);

  // Limite de 10 par boutique (awa en a 4).
  const extras = [];
  for (let i = 0; i < 6; i++) extras.push((await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: `${FAKE}/hook/extra${i}`, events: ['sale.refunded'] } })).json.id);
  r = await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: `${FAKE}/hook/extra9` } });
  check('11e intégration refusée (10 au plus)', r.status === 409 && /10 intégrations/.test(msg(r)), [r.status, msg(r)]);
  for (const id of extras) await call('DELETE', `/seller/integrations/${id}`, { token: awa.token });
  check('suppression', sql(`select count(*) from integrations where store_id = (select id from stores where slug = '${awa.slug}')`) === '4');

  // ── Ventes transmises ─────────────────────────────────────────────────
  section('Ventes transmises');
  const o1 = await order([p1], client('discret'));
  check('commande sans case cochée : enregistrée « non partagé »', sql(`select share_contact from orders where id = '${o1.id}'`) === 'f');
  check('webhook : vente reçue', await untilHook('ok', (e) => e.json?.event === 'sale.completed' && e.json.data.order_number === o1.orderNumber));
  const s1 = hooks('ok').find((e) => e.json?.data?.order_number === o1.orderNumber);
  const item1 = itemOf(o1.id, p1.id);
  check('sans accord : ni nom ni e-mail', s1.json.data.customer === null && s1.json.data.contact_shared === false && !s1.raw.includes(client('discret')) && !s1.raw.includes('Mireille'), s1.json.data);
  check('vente : montant, gains du vendeur (commission déduite), produit, boutique', s1.json.data.total === 5000 && s1.json.data.earnings === earningOf(item1) && s1.json.data.earnings < 5000 && s1.json.data.items[0].name === p1.name && s1.json.data.store.slug === awa.slug && s1.json.data.currency === 'XAF', s1.json.data);
  check('vente : signée avec la clé du webhook', verify(s1, okSecret) && s1.headers['user-agent'] === 'BlackStore-Webhooks/1.0');
  check('vente : téléphone jamais transmis', !s1.raw.includes('699000088'));
  await wait(1000);
  check('sans accord : rien ajouté à Brevo ni Mailchimp', !received.some((e) => (e.path === '/brevo/v3/contacts' || e.method === 'PUT') && e.raw.includes(client('discret'))));
  check('vente : l’essai de Bob n’a rien reçu (autre boutique)', hooks('bob').length === 0);

  const o2 = await order([p2, pb], client('partage'), { share: true });
  check('commande avec la case cochée : « partagé »', sql(`select share_contact from orders where id = '${o2.id}'`) === 't');
  check('webhook d’Awa : vente reçue', await untilHook('ok', (e) => e.json?.data?.order_number === o2.orderNumber));
  const s2 = hooks('ok').find((e) => e.json?.data?.order_number === o2.orderNumber);
  check('commande à deux boutiques : Awa ne reçoit que son produit', s2.json.data.items.length === 1 && s2.json.data.items[0].product_id === p2.id && s2.json.data.total === 3000, s2.json.data.items);
  check('avec accord : nom, prénom et e-mail transmis', s2.json.data.customer?.email === client('partage') && s2.json.data.customer.first_name === 'Mireille' && s2.json.data.customer.last_name === 'Nkoa' && s2.json.data.contact_shared === true, s2.json.data.customer);
  check('Bob reçoit seulement son produit', await untilHook('bob', (e) => e.json?.data?.order_number === o2.orderNumber && e.json.data.items.length === 1 && e.json.data.items[0].product_id === pb.id));
  check('Brevo : client ajouté à la liste 12 avec son prénom', await until(() => received.some((e) => e.path === '/brevo/v3/contacts' && e.headers['api-key'] === 'xkeysib-good' && e.json?.email === client('partage') && e.json.attributes?.FIRSTNAME === 'Mireille' && e.json.listIds?.[0] === 12 && e.json.updateEnabled === true)));
  const md5 = createHash('md5').update(client('partage')).digest('hex');
  check('Mailchimp : membre ajouté (abonné, FNAME)', await until(() => received.some((e) => e.method === 'PUT' && e.path.endsWith(`/members/${md5}`) && e.json?.status_if_new === 'subscribed' && e.json.merge_fields?.FNAME === 'Mireille')));
  check('Brevo sans champs FIRSTNAME : ajouté quand même (e-mail seul)', await until(() => received.some((e) => e.path === '/brevo/v3/contacts' && e.headers['api-key'] === 'xkeysib-noattr' && e.json?.email === client('partage') && !e.json.attributes)));
  await until(() => sql(`select count(*) from integration_deliveries where reference = '${o2.orderNumber}' and status = 'success'`) === '5');
  check('journal : 5 envois réussis pour cette commande', sql(`select count(*) from integration_deliveries where reference = '${o2.orderNumber}' and status = 'success'`) === '5', sql(`select string_agg(event || ':' || status, ',') from integration_deliveries where reference = '${o2.orderNumber}'`));

  const oFree = await order([free], client('gratuit'), { share: true });
  check('produit gratuit : vente transmise (total 0)', await untilHook('ok', (e) => e.json?.data?.order_number === oFree.orderNumber && e.json.data.total === 0 && e.json.data.customer?.email === client('gratuit')));
  const unpaid = await order([p1], client('impaye'), { pay: false, share: true });
  await wait(1500);
  check('commande non payée : rien transmis', !received.some((e) => e.raw.includes(unpaid.orderNumber)) && sql(`select count(*) from integration_deliveries where reference = '${unpaid.orderNumber}'`) === '0');
  const oFake = await order([p2], client('faux'), { share: 'oui' });
  check('case : seul un vrai « true » vaut accord', sql(`select share_contact from orders where id = '${oFake.id}'`) === 'f');
  const oRefuse = await order([p2], client('refuse'), { share: true });
  check('Brevo refuse un contact : échec sans nouvel essai', await until(() => sql(`select count(*) from integration_deliveries where integration_id = '${brevo.id}' and reference = '${oRefuse.orderNumber}' and status = 'failed' and attempts = 1`) === '1'));
  check('… et l’intégration n’est pas comptée en panne', sql(`select failure_count from integrations where id = '${brevo.id}'`) === '0');

  // ── Essais répétés, renvoi, mise en pause ─────────────────────────────
  section('Essais répétés, renvoi, mise en pause');
  // Outil en panne créé ici : aucune autre vente n'arrive pendant ses 8 essais (sinon 20 échecs d'affilée le mettraient en pause avant).
  const hookFail = (await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: `${FAKE}/hook/fail`, events: ['sale.completed'] } })).json;
  const oDown = await order([p1], client('panne'));
  const failDelivery = () => sql(`select status || ':' || attempts from integration_deliveries where integration_id = '${hookFail.id}' and reference = '${oDown.orderNumber}'`);
  check('outil en panne : 8 essais puis « échec » (1 min, 2, 4… en vrai)', await until(() => failDelivery() === 'failed:8', 70_000), failDelivery());
  check('compteur d’échecs d’affilée', sql(`select failure_count from integrations where id = '${hookFail.id}'`) === '8', sql(`select failure_count from integrations where id = '${hookFail.id}'`));
  r = await call('GET', `/seller/integrations/${hookFail.id}/envois`, { token: awa.token });
  const failedRow = r.json.deliveries?.find((d) => d.reference === oDown.orderNumber);
  check('journal vendeur : échec, code et message', failedRow?.status === 'failed' && failedRow.responseCode === 500 && /500/.test(failedRow.error), failedRow);
  r = await call('GET', '/seller/integrations', { token: awa.token });
  const failView = r.json.integrations.find((i) => i.id === hookFail.id);
  check('liste : envois en échec sur 30 jours, dernière erreur', failView.failed30d === 1 && /500/.test(failView.lastError) && failView.state === 'active', failView);
  hookStatus.fail = 200;
  r = await call('POST', `/seller/integrations/${hookFail.id}/envois/${failedRow.id}/renvoyer`, { token: awa.token });
  check('« Renvoyer » un échec', r.status === 200 && r.json.queued === true, r.json);
  check('renvoi réussi après réparation de l’outil', await until(() => failDelivery().startsWith('success')), failDelivery());
  check('réussite : compteur d’échecs remis à zéro', sql(`select failure_count || ':' || (last_success_at is not null) from integrations where id = '${hookFail.id}'`) === '0:true');
  r = await call('POST', `/seller/integrations/${hookFail.id}/envois/${failedRow.id}/renvoyer`, { token: awa.token });
  check('renvoyer un envoi réussi : refusé (409)', r.status === 409, r.status);

  const hookGone = (await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: `${FAKE}/hook/gone`, name: 'Zap supprimé' } })).json;
  const o3 = await order([p1], client('gone'));
  check('réponse 410 (Zap supprimé) : pause immédiate', await until(() => sql(`select is_active from integrations where id = '${hookGone.id}'`) === 'f'));
  check('… envoi en échec après 1 essai', await until(() => sql(`select status || ':' || attempts from integration_deliveries where integration_id = '${hookGone.id}' and reference = '${o3.orderNumber}'`) === 'failed:1'));
  check('… e-mail « Intégration en pause » au vendeur', await until(async () => (await mails(awa.email)).some((m) => /Intégration en pause : Zap supprimé/.test(m.subject) && /410/.test(m.body) && /vendeur\/integrations/.test(m.body))));

  const hook500 = (await call('POST', '/seller/integrations', { token: awa.token, body: { kind: 'webhook', url: `${FAKE}/hook/always500`, name: 'Make en panne', events: ['sale.completed'] } })).json;
  sql(`update integrations set failure_count = 19 where id = '${hook500.id}'`);
  const o4 = await order([p1], client('vingt'));
  check('20e échec d’affilée : mise en pause automatique', await until(() => sql(`select is_active from integrations where id = '${hook500.id}'`) === 'f'));
  check('… l’envoi passe « échec » (pas de nouvel essai)', await until(() => sql(`select status from integration_deliveries where integration_id = '${hook500.id}' and reference = '${o4.orderNumber}'`) === 'failed'));
  check('… e-mail au vendeur', await until(async () => (await mails(awa.email)).some((m) => /Intégration en pause : Make en panne/.test(m.subject) && /20 échecs/.test(m.body))));
  const o5 = await order([p1], client('apres-pause'));
  check('intégration en pause : plus rien ne lui est envoyé', await untilHook('ok', (e) => e.json?.data?.order_number === o5.orderNumber) && sql(`select count(*) from integration_deliveries where integration_id = '${hook500.id}' and reference = '${o5.orderNumber}'`) === '0');
  r = await call('POST', `/seller/integrations/${hook500.id}/envois/${sql(`select id from integration_deliveries where integration_id = '${hook500.id}' limit 1`)}/renvoyer`, { token: awa.token });
  check('renvoyer pendant la pause : refusé', r.status === 409 && /Réactivez/.test(msg(r)), msg(r));
  r = await call('PATCH', `/seller/integrations/${hook500.id}`, { token: awa.token, body: { isActive: true } });
  check('réactivation : compteur et erreur effacés', r.status === 200 && r.json.isActive && r.json.failureCount === 0 && r.json.lastError === null, r.json);
  r = await call('PATCH', `/seller/integrations/${hook500.id}`, { token: awa.token, body: { isActive: 'oui' } });
  check('isActive non booléen refusé', r.status === 400, r.status);
  r = await call('PATCH', `/seller/integrations/${hook500.id}`, { token: awa.token, body: { url: `${FAKE}/hook/repare`, events: ['sale.completed', 'sale.refunded'], name: 'Make réparé' } });
  check('modifier l’adresse, les événements et le nom', r.status === 200 && r.json.url === `${FAKE}/hook/repare` && r.json.events.length === 2 && r.json.name === 'Make réparé', r.json);
  r = await call('PATCH', `/seller/integrations/${brevo.id}`, { token: awa.token, body: { apiKey: 'xkeysib-mauvaise' } });
  check('Brevo : nouvelle clé revérifiée (refusée)', r.status === 400 && /refuse/.test(msg(r)), msg(r));
  r = await call('PATCH', `/seller/integrations/${brevo.id}`, { token: awa.token, body: { listId: '14' } });
  check('Brevo : changer de liste en gardant la clé', r.status === 200 && r.json.listId === '14' && r.json.apiKeyHint === '••••good', r.json);
  await call('DELETE', `/seller/integrations/${hookGone.id}`, { token: awa.token });
  check('supprimer : journal effacé avec', sql(`select count(*) from integration_deliveries where integration_id = '${hookGone.id}'`) === '0');

  // ── Remboursement ─────────────────────────────────────────────────────
  section('Remboursement');
  r = await call('POST', '/disputes', {
    body: { orderNumber: o1.orderNumber, email: client('discret'), orderItemId: item1, reason: 'unusable', description: 'Le fichier livré est vide : il ne s’ouvre sur aucun appareil.', refundOperator: 'mtn', refundPhone: '6 77 12 34 56', refundAccountName: 'Client Testeur' },
  });
  check('demande de remboursement déposée', r.status === 201 && !!r.json.reference, r.json);
  const disputeId = sql(`select id from disputes where order_item_id = '${item1}'`);
  r = await call('PATCH', `/admin/disputes/${disputeId}`, { token: admin, body: { action: 'accept' } });
  check('remboursement accordé par l’admin', r.status === 200, [r.status, msg(r)]);
  check('webhook : « sale.refunded » reçu', await untilHook('ok', (e) => e.json?.event === 'sale.refunded' && e.json.data.order_number === o1.orderNumber));
  const refund = hooks('ok').find((e) => e.json?.event === 'sale.refunded');
  check('remboursement : article, montant, vente « refunded »', refund.json.data.refunded_item?.id === item1 && refund.json.data.refunded_amount === 5000 && refund.json.data.status === 'refunded' && refund.json.data.items[0].refunded === true && !!refund.json.data.refunded_at, refund.json.data);
  await wait(1000);
  check('webhook abonné aux seules ventes : pas de remboursement', !received.some((e) => e.path === '/hook/fail' && e.json?.event === 'sale.refunded'));
  check('Brevo et Mailchimp : rien au remboursement', sql(`select count(*) from integration_deliveries where reference = '${item1}' and integration_id in ('${brevo.id}', '${mailchimp.id}')`) === '0');

  // ── API publique ──────────────────────────────────────────────────────
  section('API publique');
  r = await call('GET', '/public/v1/me');
  check('sans clé : 401 en français', r.status === 401 && /Clé d’API manquante/.test(msg(r)), [r.status, msg(r)]);
  r = await call('GET', '/public/v1/me', { token: 'bs_inventee0000000000000000000000000000000' });
  check('clé inventée : 401', r.status === 401 && /invalide/.test(msg(r)), msg(r));
  r = await call('GET', '/public/v1/me', { token: awa.token });
  check('jeton de connexion vendeur : refusé', r.status === 401, r.status);
  r = await call('POST', '/seller/integrations/cles-api', { token: awa.token, body: { pin: SELLER_PIN, name: 'x' } });
  check('nom de clé trop court refusé', r.status === 400 && /2 caractères/.test(msg(r)), msg(r));
  r = await call('POST', '/seller/integrations/cles-api', { token: awa.token, body: { name: 'Make' } });
  check('clé sans code PIN : refusée', r.status === 400 && r.json.code === 'PIN_REQUIRED', r.json);
  r = await call('POST', '/seller/integrations/cles-api', { token: awa.token, body: { name: 'Make', pin: '390417' } });
  check('clé avec un code PIN faux : refusée', r.status === 400 && r.json.code === 'PIN_INCORRECT' && /Encore 4 essais/.test(msg(r)), r.json);
  r = await call('POST', '/seller/integrations/cles-api', { token: awa.token, body: { pin: SELLER_PIN, name: 'Make' } });
  const awaKey = r.json.key;
  check('clé créée (affichée une fois)', r.status === 201 && /^bs_[A-Za-z0-9]{40}$/.test(awaKey) && r.json.hint === `${awaKey.slice(0, 10)}…`, r.json);
  check('seule l’empreinte de la clé est gardée', sql(`select key_hash from api_keys where id = '${r.json.id}'`) === createHash('sha256').update(awaKey).digest('hex') && !sql(`select prefix || key_hash from api_keys where id = '${r.json.id}'`).includes(awaKey));
  r = await call('GET', '/seller/integrations', { token: awa.token });
  check('liste des clés : sans la clé complète', r.json.apiKeys.length === 1 && !JSON.stringify(r.json).includes(awaKey) && r.json.apiKeys[0].lastUsedAt === null);
  r = await call('GET', '/public/v1/me', { token: awaKey });
  check('/me : la boutique de la clé', r.status === 200 && r.json.store.slug === awa.slug && r.json.events.includes('sale.refunded'), r.json);
  r = await call('GET', '/public/v1/me', { headers: { 'X-Api-Key': awaKey } });
  check('clé acceptée aussi dans X-Api-Key', r.status === 200, r.status);
  check('dernière utilisation enregistrée', await until(() => sql(`select last_used_at is not null from api_keys where key_hash = '${createHash('sha256').update(awaKey).digest('hex')}'`) === 't'));
  r = await call('GET', '/public/v1/products', { token: awaKey });
  const ids = r.json.data?.map((p) => p.id) ?? [];
  check('/products : ses produits seulement', r.status === 200 && [p1.id, p2.id, free.id].every((id) => ids.includes(id)) && !ids.includes(pb.id) && r.json.data.every((p) => p.on_sale === true && p.currency === 'XAF'), ids);
  r = await call('GET', '/public/v1/sales?limit=100', { token: awaKey });
  const sales = r.json.data ?? [];
  const v1 = sales.find((s) => s.order_number === o1.orderNumber);
  const v2 = sales.find((s) => s.order_number === o2.orderNumber);
  check('/sales : ventes payées et remboursées', r.status === 200 && !!v1 && !!v2 && !sales.some((s) => s.order_number === unpaid.orderNumber) && r.json.has_more === false, sales.map((s) => s.order_number));
  check('/sales : client seulement s’il a accepté, part de la boutique seulement', v1.customer === null && v1.status === 'refunded' && v2.customer?.email === client('partage') && v2.items.length === 1 && v2.items[0].product_id === p2.id, [v1, v2]);
  r = await call('GET', '/public/v1/sales?limit=1', { token: awaKey });
  check('/sales : pagination (has_more)', r.json.data.length === 1 && r.json.has_more === true && r.json.page === 1, r.json);
  r = await call('GET', `/public/v1/sales?since=${new Date(Date.now() + 3600_000).toISOString()}`, { token: awaKey });
  check('/sales : filtre « since »', r.status === 200 && r.json.data.length === 0, r.json);
  r = await call('GET', '/public/v1/sales?since=hier', { token: awaKey });
  check('/sales : date invalide refusée en français', r.status === 400 && /« since » doit être une date valide/.test(msg(r)), msg(r));
  r = await call('GET', '/public/v1/sales?limit=101', { token: awaKey });
  check('/sales : limit 100 au plus', r.status === 400 && /inférieur ou égal à 100/.test(msg(r)), msg(r));
  r = await call('GET', `/public/v1/sales/${o2.orderNumber}`, { token: awaKey });
  check('/sales/{numéro}', r.status === 200 && r.json.order_number === o2.orderNumber && r.json.total === 3000, r.json);
  const oBobOnly = await order([pb], client('bob-seul'));
  r = await call('GET', `/public/v1/sales/${oBobOnly.orderNumber}`, { token: awaKey });
  check('vente d’une autre boutique : 404', r.status === 404, r.status);

  r = await call('POST', '/public/v1/webhooks', { token: awaKey, body: { url: `${FAKE}/hook/api`, events: ['sale.completed'], name: 'Via n8n' } });
  const apiHook = r.json;
  check('API : abonner un webhook (clé de signature renvoyée)', r.status === 201 && /^whsec_/.test(apiHook.secret) && apiHook.events.join() === 'sale.completed', r.json);
  r = await call('GET', '/public/v1/webhooks', { token: awaKey });
  check('API : liste des webhooks', r.json.data.some((w) => w.id === apiHook.id && w.active === true) && !JSON.stringify(r.json).includes(apiHook.secret), r.json);
  r = await call('POST', '/public/v1/webhooks', { token: awaKey, body: { url: 'ftp://exemple.com/x' } });
  check('API : adresse non https refusée', r.status === 400, r.status);
  r = await call('DELETE', `/public/v1/webhooks/${bobHook.id}`, { token: awaKey });
  check('API : webhook d’une autre boutique introuvable', r.status === 404, r.status);
  r = await call('DELETE', `/public/v1/webhooks/${brevo.id}`, { token: awaKey });
  check('API : une intégration Brevo n’est pas un webhook', r.status === 404, r.status);
  r = await call('DELETE', `/public/v1/webhooks/${apiHook.id}`, { token: awaKey });
  check('API : désabonner', r.status === 200 && sql(`select count(*) from integrations where id = '${apiHook.id}'`) === '0', r.status);

  const limited = (await call('POST', '/seller/integrations/cles-api', { token: awa.token, body: { pin: SELLER_PIN, name: 'Rafale' } })).json.key;
  let statuses = [];
  for (let i = 0; i < 121; i++) statuses.push((await call('GET', '/public/v1/me', { token: limited })).status);
  check('120 appels par minute au plus (429 ensuite)', statuses.slice(0, 120).every((s) => s === 200) && statuses[120] === 429, statuses.slice(115));
  for (let i = 0; i < 3; i++) await call('POST', '/seller/integrations/cles-api', { token: awa.token, body: { pin: SELLER_PIN, name: `Clé ${i}` } });
  r = await call('POST', '/seller/integrations/cles-api', { token: awa.token, body: { pin: SELLER_PIN, name: 'Sixième' } });
  check('6e clé refusée (5 au plus)', r.status === 409 && /5 clés/.test(msg(r)), [r.status, msg(r)]);
  const rafaleId = sql(`select id from api_keys where key_hash = '${createHash('sha256').update(limited).digest('hex')}'`);
  r = await call('DELETE', `/seller/integrations/cles-api/${rafaleId}`, { token: bob.token });
  check('un autre vendeur ne peut pas supprimer la clé', r.status === 404, r.status);
  r = await call('DELETE', `/seller/integrations/cles-api/${rafaleId}`, { token: awa.token });
  check('supprimer une clé…', r.status === 200, r.status);
  r = await call('GET', '/public/v1/me', { token: limited });
  check('… elle ne marche plus', r.status === 401, r.status);

  // ── Administration ────────────────────────────────────────────────────
  section('Administration');
  r = await call('GET', '/admin/integrations', { token: awa.token });
  check('jeton vendeur sur les routes admin : 401', r.status === 401, r.status);
  r = await call('GET', '/admin/integrations', { token: admin });
  check('intégrations de BlackStore', r.status === 200 && r.json.owner === 'BlackStore' && r.json.hasStore === true, r.json);
  const adminHook = (await call('POST', '/admin/integrations', { token: admin, body: { kind: 'webhook', url: `${FAKE}/hook/admin`, name: 'Tableur BlackStore' } })).json;
  check('webhook BlackStore ajouté', !!adminHook.signingSecret && sql(`select store_id is null from integrations where id = '${adminHook.id}'`) === 't');
  const bsProductId = sql(`select id from products where store_id is null and is_active and review_status = 'approved' and price > 0 and file_path is not null order by created_at limit 1`);
  if (bsProductId) {
    const oBs = await order([{ id: bsProductId }, p1], client('blackstore'), { share: true });
    check('vente BlackStore : reçue par le webhook de BlackStore', await untilHook('admin', (e) => e.json?.data?.order_number === oBs.orderNumber));
    const sBs = hooks('admin').find((e) => e.json?.data?.order_number === oBs.orderNumber);
    check('… avec seulement le produit BlackStore (gains = prix)', sBs.json.data.store.name === 'BlackStore' && sBs.json.data.items.length === 1 && sBs.json.data.items[0].product_id === bsProductId && sBs.json.data.earnings === sBs.json.data.total && verify(sBs, adminHook.signingSecret), sBs.json.data);
    check('… et Awa reçoit seulement le sien', await untilHook('ok', (e) => e.json?.data?.order_number === oBs.orderNumber && e.json.data.items.length === 1 && e.json.data.items[0].product_id === p1.id));
  } else {
    check('produit BlackStore payant disponible pour l’essai', false, 'aucun');
  }
  r = await call('GET', '/admin/integrations/vendeurs', { token: admin });
  const seen = r.json.integrations?.find((i) => i.id === hookOk.id);
  check('chez les vendeurs : intégrations avec la boutique, domaine seulement', r.status === 200 && seen?.store?.slug === awa.slug && seen.url === '127.0.0.1' && !r.json.integrations.some((i) => i.id === adminHook.id), seen);
  check('chez les vendeurs : clés d’API (sans la clé)', r.json.apiKeys.some((k) => k.name === 'Make' && k.store?.slug === awa.slug) && !JSON.stringify(r.json).includes(awaKey));
  r = await call('PATCH', `/admin/integrations/vendeurs/${hookOk.id}`, { token: admin, body: { disabledByAdmin: true } });
  check('retirer l’intégration d’un vendeur', r.status === 200 && r.json.state === 'removed' && r.json.isActive === false, r.json);
  r = await call('PATCH', `/seller/integrations/${hookOk.id}`, { token: awa.token, body: { isActive: true } });
  check('le vendeur ne peut plus la réactiver (409)', r.status === 409 && /retirée par BlackStore/.test(msg(r)), [r.status, msg(r)]);
  const o6 = await order([p1], client('retire'));
  check('intégration retirée : plus d’envoi', (await untilHook('repare', (e) => e.json?.data?.order_number === o6.orderNumber)) && sql(`select count(*) from integration_deliveries where integration_id = '${hookOk.id}' and reference = '${o6.orderNumber}'`) === '0');
  r = await call('PATCH', `/admin/integrations/vendeurs/${hookOk.id}`, { token: admin, body: { disabledByAdmin: false } });
  check('rétablir : le vendeur peut la réactiver', r.status === 200 && r.json.state === 'paused' && (await call('PATCH', `/seller/integrations/${hookOk.id}`, { token: awa.token, body: { isActive: true } })).json.state === 'active', r.json);
  r = await call('PATCH', `/admin/integrations/vendeurs/${adminHook.id}`, { token: admin, body: { disabledByAdmin: true } });
  check('« retirer » une intégration de BlackStore : 404', r.status === 404, r.status);
  const awaKeyId = sql(`select id from api_keys where key_hash = '${createHash('sha256').update(awaKey).digest('hex')}'`);
  r = await call('DELETE', `/admin/integrations/vendeurs/cles-api/${awaKeyId}`, { token: admin });
  check('supprimer la clé d’un vendeur', r.status === 200 && (await call('GET', '/public/v1/me', { token: awaKey })).status === 401, r.status);
  const bobKey = (await call('POST', '/seller/integrations/cles-api', { token: bob.token, body: { pin: SELLER_PIN, name: 'Bob' } })).json.key;
  check('clé de Bob valide', (await call('GET', '/public/v1/me', { token: bobKey })).status === 200);
  await call('PATCH', `/admin/sellers/${bob.id}/status`, { token: admin, body: { status: 'suspended' } });
  r = await call('GET', '/public/v1/me', { token: bobKey });
  check('vendeur suspendu : sa clé ne marche plus', r.status === 401, r.status);
  const before = hooks('bob').length;
  await call('PATCH', `/admin/sellers/${bob.id}/status`, { token: admin, body: { status: 'approved' } });
  check('vendeur revalidé : clé de nouveau valide', (await call('GET', '/public/v1/me', { token: bobKey })).status === 200 && before >= 1);

  // ── Textes publics ────────────────────────────────────────────────────
  section('Textes publics');
  let p = await page('/confidentialite');
  check('confidentialité : partage seulement si la case est cochée', p.status === 200 && /Si vous cochez la case de partage à la commande/.test(p.html) && /Brevo, Mailchimp, Zapier, Make ou n8n/.test(p.html) && /Votre numéro de téléphone n'est jamais transmis/.test(p.html));
  check('confidentialité : journal des envois gardé 30 jours', /Journal des envois vers les outils des boutiques \(intégrations\)<\/td><td[^>]*>30 jours/.test(p.html));
  check('confidentialité : sinon, aucune donnée d’acheteur aux vendeurs', /Si vous ne cochez pas cette case, les vendeurs ne reçoivent pas vos données d'acheteur/.test(p.html));
  p = await page('/conditions-vendeurs');
  check('conditions vendeurs : règles des intégrations', /Vous pouvez relier votre boutique à vos outils/.test(p.html) && /BlackStore peut retirer une intégration ou une clé/.test(p.html));
  p = await page('/developpeurs');
  check('page « Intégrations et API » publique', p.status === 200 && /X-BlackStore-Signature/.test(p.html) && /sale\.refunded/.test(p.html) && /\/public\/v1/.test(p.html) && /120\s+appels par minute/.test(p.html));
  check('lien dans le bas de page', /href="\/developpeurs"[^>]*>Intégrations et API</.test((await page('/')).html));
} finally {
  fake.close();
  console.log(`\n${ok} vérifications réussies, ${ko} échouées`);
  process.exitCode = ko ? 1 : 0;
}
