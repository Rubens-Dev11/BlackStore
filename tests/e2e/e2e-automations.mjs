// Essais de bout en bout : e-mails automatiques des boutiques et de BlackStore.
// Gestion par le vendeur et l'admin (validation, propriétaire, limite), envoi après un achat (délai, produit,
// commandes antérieures ignorées, rattrapage limité à 7 jours, gratuit compris), relance des commandes non
// payées (sauf si payée ou recommencée entre-temps, produit retiré), désinscription, limites par adresse,
// pause, retrait par l'admin, essai, statistiques, textes légaux.
// L'API doit tourner avec AUTOMATION_TICK_MS=2000 et AUTOMATION_SEND_INTERVAL_MS=0 (voir api.env).
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… [STOREFRONT=http://localhost:3001] node e2e-automations.mjs
import { execSync } from 'child_process';

const API = 'http://localhost:3100';
const STOREFRONT = process.env.STOREFRONT ?? 'http://localhost:3001';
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
async function call(method, path, { body, token, form, ip } = {}) {
  const headers = { 'X-Real-IP': ip ?? `10.66.${Math.floor(ipCount / 250)}.${(ipCount++ % 250) + 1}` };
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
    return {
      subject: decodeHeader(header('Subject')),
      from: decodeHeader(header('From')),
      header,
      body: decodeQP(m.Content.Body).replace(/&#39;/g, "'").replace(/[  ]/g, ' '),
    };
  });
}
/** E-mails automatiques reçus (avec désinscription en un clic) : sans les confirmations de commande. */
const autoMails = async (email) => (await mails(email)).filter((m) => m.header('List-Unsubscribe'));
/** Attend (au plus `ms`) que la condition soit vraie : les e-mails partent à chaque tour (2 s en essai). */
async function until(condition, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await condition()) return true;
    await wait(500);
  }
  return false;
}
/** Laisse passer au moins deux tours complets. */
const twoTicks = () => wait(5_000);
async function page(path) {
  const res = await fetch(STOREFRONT + path);
  const html = (await res.text()).replace(/<!-- -->/g, '').replace(/[  ]/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
  return { status: res.status, html };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const fileForm = (name, content, type) => {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  return form;
};
const delivery = (automationId, orderId) =>
  sql(`select status from email_automation_deliveries where automation_id = '${automationId}' and order_id = '${orderId}'`);
const client = (label) => `${label}.auto.${run}@test.local`;

// ── Préparation ─────────────────────────────────────────────────────────
section('Préparation');
const admin = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
check('connexion admin', !!admin);
const categoryId = (await call('GET', '/categories')).json[0].id;

async function makeSeller(label, { store = true } = {}) {
  const email = `${label}.vendeur-auto.${run}@test.local`;
  await call('POST', '/seller/auth/register', { body: { firstName: 'Awa', lastName: 'Relance', email, phone: '677001177', password: 'vendeur2026', acceptTerms: true }, ip: '10.66.250.1' });
  await wait(800);
  const link = (await mails(email)).map((m) => m.body.match(/token=([a-f0-9]{64})/)?.[1]).find(Boolean);
  await call('POST', '/seller/auth/verify-email', { body: { token: link } });
  const token = (await call('POST', '/seller/auth/login', { body: { email, password: 'vendeur2026' } })).json.accessToken;
  const id = (await call('GET', '/seller/me', { token })).json.id;
  await call('PATCH', `/admin/sellers/${id}/status`, { token: admin, body: { status: 'approved' } });
  const slug = `relance-${label}-${run}`;
  const name = `Boutique ${label} ${run}`;
  if (store) await call('PUT', '/seller/store', { token, body: { name, slug } });
  return { email, token, id, slug, name };
}
async function publish(seller, name, price) {
  const p = (await call('POST', '/seller/products', { token: seller.token, body: { name, price, categoryId, description: 'Un produit pour tester les e-mails automatiques.' } })).json;
  await call('POST', `/seller/products/${p.id}/cover`, { token: seller.token, form: fileForm('c.png', PNG, 'image/png') });
  await call('POST', `/seller/products/${p.id}/file`, { token: seller.token, form: fileForm('f.zip', 'PK fichier', 'application/zip') });
  for (let i = 0; i < 40 && (await call('GET', `/seller/products/${p.id}`, { token: seller.token })).json.scanStatus !== 'clean'; i++) await wait(250);
  const s = (await call('POST', `/seller/products/${p.id}/submit`, { token: seller.token, body: { certifyRights: true } })).json;
  if (s.reviewStatus === 'pending') await call('PATCH', `/admin/products/${p.id}/review`, { token: admin, body: { decision: 'approve' } });
  return (await call('GET', `/seller/products/${p.id}`, { token: seller.token })).json;
}
/** Commande d'un client (nom « Mireille Nkoa »), payée par le faux CinetPay sauf `pay: false`. */
async function order(product, email, { pay = true } = {}) {
  const r = await call('POST', '/orders', { body: { customerName: 'Mireille Nkoa', customerEmail: email, customerPhone: '699000077', items: [{ productId: product.id, quantity: 1 }], acceptTerms: true } });
  if (r.status !== 201) throw new Error(`commande refusée : ${r.status} ${JSON.stringify(r.json)}`);
  if (r.json.status === 'paid' || !pay) return r.json;
  await call('POST', '/payments/initiate', { body: { orderId: r.json.id } });
  const reference = sql(`select payment_reference from orders where id = '${r.json.id}'`);
  await call('POST', '/payments/notify', { body: { transaction_id: reference } });
  return r.json;
}

const awa = await makeSeller('awa');
const bob = await makeSeller('bob');
const noStore = await makeSeller('sans', { store: false });
const p1 = await publish(awa, `Formation relance ${run}`, 2500);
const p2 = await publish(awa, `Guide relance ${run}`, 1500);
const p3 = await publish(awa, `Modèle relance ${run}`, 1000);
const free = await publish(awa, `Cadeau relance ${run}`, 0);
const bobProduct = await publish(bob, `Produit de Bob relance ${run}`, 1000);
const bs = (await call('POST', '/products', { token: admin, body: { name: `Logiciel BlackStore relance ${run}`, description: 'Produit vendu par BlackStore.', price: 3000, categoryId } })).json;
await call('POST', `/products/${bs.id}/upload`, { token: admin, form: fileForm('setup.zip', 'PK-zip', 'application/zip') });
await call('PATCH', `/products/${bs.id}`, { token: admin, body: { isActive: true } });
check('vendeurs et produits prêts', [p1, p2, p3, free, bobProduct].every((p) => p.isPublic) && !!bs.id, [p1.isPublic, p2.isPublic, p3.isPublic, free.isPublic, bobProduct.isPublic]);
// Commande payée avant toute automatisation : elle ne recevra jamais rien.
const before = await order(p1, client('avant'));

// ── Gestion par le vendeur ──────────────────────────────────────────────
section('Gestion par le vendeur');
let r = await call('GET', '/seller/automations', { token: awa.token });
check('liste vide, avec ses produits seulement, limite de 10',
  r.status === 200 && r.json.hasStore && r.json.automations.length === 0 && r.json.limit === 10 &&
  [p1.id, p2.id, free.id].every((id) => r.json.products.some((p) => p.id === id)) && !r.json.products.some((p) => p.id === bobProduct.id) &&
  typeof r.json.unsubscribed === 'number', r.json);
r = await call('GET', '/seller/automations', { token: noStore.token });
check('vendeur sans boutique : rien, et invité à la créer', r.status === 200 && r.json.hasStore === false, r.json);
r = await call('POST', '/seller/automations', { token: noStore.token, body: { trigger: 'purchase', delayHours: 0, subject: 'Merci', message: 'Merci pour votre achat !' } });
check('vendeur sans boutique : création refusée (409)', r.status === 409 && /Créez d’abord votre boutique/.test(msg(r)), [r.status, msg(r)]);
check('sans connexion : 401', (await call('GET', '/seller/automations')).status === 401);
check('jeton admin refusé côté vendeur (401)', (await call('GET', '/seller/automations', { token: admin })).status === 401);

const valid = { trigger: 'purchase', delayHours: 0, subject: 'Merci {client}', message: 'Bonjour {client}, merci pour votre achat !' };
const bad = [
  [{ ...valid, trigger: undefined }, 'déclencheur absent'],
  [{ ...valid, trigger: 'toast' }, 'déclencheur inconnu'],
  [{ ...valid, delayHours: undefined }, 'délai absent'],
  [{ ...valid, delayHours: -1 }, 'délai négatif'],
  [{ ...valid, delayHours: 1.5 }, 'délai non entier'],
  [{ ...valid, delayHours: 721 }, 'après un achat : plus de 30 jours'],
  [{ ...valid, trigger: 'abandoned', delayHours: 0 }, 'relance tout de suite'],
  [{ ...valid, trigger: 'abandoned', delayHours: 169 }, 'relance après plus de 7 jours'],
  [{ ...valid, subject: 'ab' }, 'objet trop court'],
  [{ ...valid, subject: 'o'.repeat(121) }, 'objet de 121 caractères'],
  [{ ...valid, subject: undefined }, 'objet absent'],
  [{ ...valid, message: 'Court' }, 'message trop court'],
  [{ ...valid, message: 'm'.repeat(2001) }, 'message de 2 001 caractères'],
  [{ ...valid, message: undefined }, 'message absent'],
  [{ ...valid, buttonLabel: 'b'.repeat(41) }, 'texte du bouton trop long'],
  [{ ...valid, productId: bobProduct.id }, 'produit d’un autre vendeur'],
  [{ ...valid, productId: bs.id }, 'produit de BlackStore'],
  [{ ...valid, productId: 'pas-un-uuid' }, 'produit invalide'],
  [{ ...valid, isActive: 'false' }, 'état « false » en texte'],
  [{ ...valid, storeId: bob.id }, 'champ inconnu (boutique)'],
];
for (const [body, label] of bad) {
  r = await call('POST', '/seller/automations', { token: awa.token, body });
  check(`refusé (400) : ${label}`, r.status === 400, [r.status, msg(r)]);
}
check('aucune automatisation créée par les essais refusés', sql(`select count(*) from email_automations a join stores s on s.id = a.store_id where s.slug = '${awa.slug}'`) === '0');

// Limite : 10 par boutique (créées en pause pour ne rien envoyer).
const extra = [];
for (let i = 0; i < 10; i++) {
  r = await call('POST', '/seller/automations', { token: awa.token, body: { ...valid, isActive: false, subject: `Pause ${i}` } });
  extra.push(r.json);
}
check('10 automatisations en pause créées', extra.every((a) => a.state === 'paused'), extra.map((a) => a.state));
r = await call('POST', '/seller/automations', { token: awa.token, body: valid });
check('11e refusée (409)', r.status === 409 && /déjà 10 automatisations/.test(msg(r)), [r.status, msg(r)]);
r = await call('DELETE', `/seller/automations/${extra[0].id}`, { token: bob.token });
check('un autre vendeur ne peut pas la supprimer (404)', r.status === 404, r.status);
r = await call('PATCH', `/seller/automations/${extra[0].id}`, { token: bob.token, body: { subject: 'Volée' } });
check('ni la modifier (404)', r.status === 404, r.status);
for (const a of extra) await call('DELETE', `/seller/automations/${a.id}`, { token: awa.token });
check('supprimées', sql(`select count(*) from email_automations a join stores s on s.id = a.store_id where s.slug = '${awa.slug}'`) === '0');

// Automatisation principale : tout de suite après un achat, tous les produits.
r = await call('POST', '/seller/automations', {
  token: awa.token,
  body: {
    trigger: 'purchase',
    delayHours: 0,
    subject: '  Merci {client}\u0007 pour   {produit}  ',
    message: 'Bonjour {client},\r\n\r\n\r\n\r\nMerci d’avoir choisi {produit} chez {boutique}.\nÀ bientôt <b>pas de HTML</b>',
    buttonLabel: 'Voir {boutique}',
  },
});
const a1 = r.json;
check('création (201) : active, texte nettoyé', r.status === 201 && a1.state === 'active' && a1.subject === 'Merci {client} pour {produit}' &&
  a1.message === 'Bonjour {client},\n\nMerci d’avoir choisi {produit} chez {boutique}.\nÀ bientôt <b>pas de HTML</b>' && a1.productId === null, a1);
r = await call('PATCH', `/seller/automations/${a1.id}`, { token: awa.token, body: { trigger: 'abandoned' } });
check('le déclencheur ne change pas (400)', r.status === 400, [r.status, msg(r)]);

// ── Envoi après un achat ────────────────────────────────────────────────
section('Envoi après un achat');
const o1 = await order(p1, client('un'));
const sent1 = await until(() => delivery(a1.id, o1.id) === 'sent');
check('e-mail parti au tour suivant', sent1, delivery(a1.id, o1.id));
let box = await autoMails(client('un'));
const m1 = box.find((m) => m.subject.startsWith('Merci Mireille'));
check('objet complété : prénom et produit', m1?.subject === `Merci Mireille pour ${p1.name}`, box.map((m) => m.subject));
check('expéditeur « Boutique via BlackStore », adresse de BlackStore',
  !!m1 && m1.from.includes(`${awa.name} via BlackStore`) && m1.from.includes('<noreply@test.local>'), m1?.from);
check('message complété, paragraphes, sans HTML du vendeur',
  !!m1 && m1.body.includes('Bonjour Mireille,') && m1.body.includes(`Merci d’avoir choisi ${p1.name} chez ${awa.name}.<br>`) &&
  m1.body.includes('&lt;b&gt;pas de HTML&lt;/b&gt;') && !m1.body.includes('<b>pas de HTML'), m1?.body.slice(0, 600));
check('bouton vers la boutique, provenance « email-auto »',
  !!m1 && m1.body.includes(`href="${STOREFRONT}/boutique/${awa.slug}?utm_source=email-auto"`) && m1.body.includes(`Voir ${awa.name}`), m1?.body);
const unsubscribeToken = m1?.body.match(/\/desabonnement\?jeton=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]{32})/)?.[1];
check('raison de l’envoi, espace client et lien de désinscription',
  !!m1 && m1.body.includes(`vous avez commandé chez ${awa.name} sur BlackStore`) && m1.body.includes(`${STOREFRONT}/mon-espace`) &&
  m1.body.includes('Ne plus recevoir ces e-mails') && !!unsubscribeToken, m1?.body.slice(-700));
check('désinscription en un clic (List-Unsubscribe)',
  !!m1 && m1.header('List-Unsubscribe').includes(`${API}/announcements/unsubscribe?jeton=`) && m1.header('List-Unsubscribe-Post') === 'List-Unsubscribe=One-Click',
  m1 && [m1.header('List-Unsubscribe'), m1.header('List-Unsubscribe-Post')]);
await twoTicks();
check('jamais deux fois pour la même commande', (await autoMails(client('un'))).length === 1 && sql(`select count(*) from email_automation_deliveries where order_id = '${o1.id}'`) === '1');
check('commande payée avant la création : ignorée', sql(`select count(*) from email_automation_deliveries where order_id = '${before.id}'`) === '0' && (await autoMails(client('avant'))).length === 0);

const oBob = await order(bobProduct, client('bob'));
await twoTicks();
check('achat chez un autre vendeur : rien', sql(`select count(*) from email_automation_deliveries where order_id = '${oBob.id}'`) === '0' && (await autoMails(client('bob'))).length === 0);
const oFree = await order(free, client('gratuit'));
check('produit gratuit : e-mail aussi', await until(() => delivery(a1.id, oFree.id) === 'sent'), delivery(a1.id, oFree.id));

const o1b = await order(p2, client('un'));
await until(() => delivery(a1.id, o1b.id) !== '');
check('même automatisation, même adresse dans les 24 h : évité', delivery(a1.id, o1b.id) === 'skipped' && (await autoMails(client('un'))).length === 1, delivery(a1.id, o1b.id));

// Délai : 2 heures après l'achat, pour p2 seulement.
const a2 = (await call('POST', '/seller/automations', { token: awa.token, body: { trigger: 'purchase', delayHours: 2, productId: p2.id, subject: 'Votre avis sur {produit}', message: 'Bonjour {client}, que pensez-vous de {produit} ?' } })).json;
check('automatisation sur un produit', a2.productId === p2.id && a2.productName === p2.name, a2);
const o2 = await order(p2, client('deux'));
await twoTicks();
check('avant le délai : rien', delivery(a2.id, o2.id) === '' && delivery(a1.id, o2.id) === 'sent', [delivery(a2.id, o2.id), delivery(a1.id, o2.id)]);
const o3 = await order(p3, client('trois'));
// L'e-mail après achat (tout de suite) doit être parti avant de reculer l'heure du paiement.
await until(() => delivery(a1.id, o3.id) === 'sent');
sql(`update email_automations set created_at = now() - interval '1 day' where id = '${a2.id}'`);
sql(`update orders set paid_at = now() - interval '3 hours' where id in ('${o2.id}', '${o3.id}')`);
check('délai passé : e-mail parti', await until(() => delivery(a2.id, o2.id) === 'sent'), delivery(a2.id, o2.id));
box = await autoMails(client('deux'));
check('l’adresse reçoit les deux e-mails de la boutique', box.length === 2 && box.some((m) => m.subject === `Votre avis sur ${p2.name}`), box.map((m) => m.subject));
check('autre produit : pas concerné', delivery(a2.id, o3.id) === '', delivery(a2.id, o3.id));
const oOld = await order(p2, client('ancien'));
await until(() => delivery(a1.id, oOld.id) === 'sent');
sql(`update email_automations set created_at = now() - interval '30 days' where id = '${a2.id}'`);
sql(`update orders set paid_at = now() - interval '10 days' where id = '${oOld.id}'`);
await twoTicks();
check('échéance dépassée de plus de 7 jours : plus envoyé', delivery(a2.id, oOld.id) === '', delivery(a2.id, oOld.id));

// Limite par boutique : 3 e-mails automatiques par 24 h à une même adresse (e-mail après achat en pause).
await call('PATCH', `/seller/automations/${a1.id}`, { token: awa.token, body: { isActive: false } });
const burst = [];
for (let i = 0; i < 4; i++) {
  burst.push((await call('POST', '/seller/automations', { token: awa.token, body: { trigger: 'purchase', delayHours: 0, productId: free.id, subject: `Rafale ${i} {produit}`, message: 'Un e-mail de plus pour vérifier la limite.' } })).json);
}
const oBurst = await order(free, client('rafale'));
await until(() => burst.every((a) => delivery(a.id, oBurst.id) !== ''));
const statuses = burst.map((a) => delivery(a.id, oBurst.id));
check('4 automatisations pour une commande : 3 envoyés, 1 évité', statuses.filter((s) => s === 'sent').length === 3 && statuses.filter((s) => s === 'skipped').length === 1, statuses);
check('3 e-mails reçus', (await autoMails(client('rafale'))).length === 3);
// Mises en pause (pas supprimées : leurs envois comptent encore dans la limite du jour).
for (const a of burst) await call('PATCH', `/seller/automations/${a.id}`, { token: awa.token, body: { isActive: false } });
r = await call('PATCH', `/seller/automations/${a1.id}`, { token: awa.token, body: { isActive: true } });
check('réactivée', r.status === 200 && r.json.state === 'active', r.json);
await until(() => delivery(a1.id, oBurst.id) !== '');
check('réactivée : la commande arrivée pendant la pause est traitée (limite du jour atteinte : évitée)', delivery(a1.id, oBurst.id) === 'skipped', delivery(a1.id, oBurst.id));
for (const a of burst) await call('DELETE', `/seller/automations/${a.id}`, { token: awa.token });

// ── Désinscription ──────────────────────────────────────────────────────
section('Désinscription');
r = await call('POST', `/announcements/unsubscribe?jeton=${unsubscribeToken}`);
check('lien de l’e-mail : désinscrit, message pour tous les e-mails', r.status === 200 && /ni les e-mails automatiques des boutiques/.test(r.json.message), r.json);
sql(`update email_automation_deliveries set updated_at = now() - interval '2 days' where email = '${client('un')}'`);
const o1c = await order(p3, client('un'));
await until(() => delivery(a1.id, o1c.id) !== '');
check('adresse désinscrite : évité, rien reçu', delivery(a1.id, o1c.id) === 'skipped' && (await autoMails(client('un'))).length === 1, delivery(a1.id, o1c.id));
const unsubPage = await page(`/desabonnement?jeton=${unsubscribeToken}`);
check('page de désinscription : tous les e-mails', unsubPage.status === 200 && unsubPage.html.includes('Ne plus recevoir ces e-mails') && unsubPage.html.includes('les boutiques où vous avez commandé'));

// ── Relance des commandes non payées ────────────────────────────────────
section('Relance des commandes non payées');
r = await call('PATCH', `/seller/automations/${a1.id}`, { token: awa.token, body: { isActive: false } });
check('mise en pause de l’e-mail après achat', r.status === 200 && r.json.state === 'paused', r.json);
const b1 = (await call('POST', '/seller/automations', {
  token: awa.token,
  body: { trigger: 'abandoned', delayHours: 1, subject: '{client}, votre commande vous attend', message: 'Bonjour {client}, votre {produit} vous attend.' },
})).json;
check('relance créée (1 heure)', b1.trigger === 'abandoned' && b1.delayHours === 1, b1);
r = await call('PATCH', `/seller/automations/${b1.id}`, { token: awa.token, body: { delayHours: 0 } });
check('relance : délai de 0 refusé à la modification (400)', r.status === 400 && /au plus tôt 1 heure/.test(msg(r)), [r.status, msg(r)]);
const back = (ids, hours) => sql(`update orders set created_at = now() - interval '${hours} hours' where id in (${ids.map((id) => `'${id}'`).join(',')})`);
sql(`update email_automations set created_at = now() - interval '1 day' where id = '${b1.id}'`);

const n1 = await order(p1, client('relance'), { pay: false });
await twoTicks();
check('commande non payée récente : pas encore relancée', delivery(b1.id, n1.id) === '');
back([n1.id], 2);
check('1 heure passée : relance envoyée', await until(() => delivery(b1.id, n1.id) === 'sent'), delivery(b1.id, n1.id));
box = await autoMails(client('relance'));
const mr = box[0];
check('relance : objet, message, bouton vers le paiement',
  box.length === 1 && mr.subject === 'Mireille, votre commande vous attend' && mr.body.includes(`votre ${p1.name} vous attend`) &&
  mr.body.includes(`href="${STOREFRONT}/acheter/${p1.slug}?utm_source=email-auto"`) && mr.body.includes('Finaliser ma commande') &&
  mr.body.includes(`vous avez commencé une commande chez ${awa.name}`), [box.length, mr?.subject, mr?.body.slice(0, 800)]);

const n2 = await order(p1, client('paye'), { pay: false });
const paidLater = await order(p1, client('paye'));
back([n2.id], 2);
await until(() => delivery(b1.id, n2.id) !== '');
check('payée ensuite par une autre commande : pas de relance', delivery(b1.id, n2.id) === 'skipped' && (await autoMails(client('paye'))).length === 0, delivery(b1.id, n2.id));
check('e-mail après achat en pause : rien pour l’achat', delivery(a1.id, paidLater.id) === '');

const n3a = await order(p2, client('recommence'), { pay: false });
const n3b = await order(p2, client('recommence'), { pay: false });
back([n3a.id], 3);
back([n3b.id], 2);
await until(() => delivery(b1.id, n3b.id) !== '');
check('commande recommencée : seule la dernière est relancée', delivery(b1.id, n3a.id) === 'skipped' && delivery(b1.id, n3b.id) === 'sent' && (await autoMails(client('recommence'))).length === 1,
  [delivery(b1.id, n3a.id), delivery(b1.id, n3b.id)]);

const n4 = await order(p3, client('retire'), { pay: false });
sql(`update products set is_active = false where id = '${p3.id}'`);
back([n4.id], 2);
await until(() => delivery(b1.id, n4.id) !== '');
check('produit retiré du site : pas de relance', delivery(b1.id, n4.id) === 'skipped' && (await autoMails(client('retire'))).length === 0, delivery(b1.id, n4.id));
sql(`update products set is_active = true where id = '${p3.id}'`);

const nBob = await order(bobProduct, client('relance-bob'), { pay: false });
back([nBob.id], 2);
await twoTicks();
check('commande non payée chez un autre vendeur : rien', sql(`select count(*) from email_automation_deliveries where order_id = '${nBob.id}'`) === '0');

// ── Liste et compteurs ──────────────────────────────────────────────────
section('Liste et compteurs');
r = await call('GET', '/seller/automations', { token: awa.token });
const listed = Object.fromEntries(r.json.automations.map((a) => [a.id, a]));
check('compteurs de l’e-mail après achat', listed[a1.id]?.sent === 5 && listed[a1.id]?.skipped === 3 && listed[a1.id]?.failed === 0 && !!listed[a1.id]?.lastSentAt,
  listed[a1.id] && [listed[a1.id].sent, listed[a1.id].skipped, listed[a1.id].failed]);
check('compteurs de la relance', listed[b1.id]?.sent === 2 && listed[b1.id]?.skipped === 3, listed[b1.id] && [listed[b1.id].sent, listed[b1.id].skipped]);
check('désinscrits comptés', r.json.unsubscribed >= 1, r.json.unsubscribed);

// ── Essai ───────────────────────────────────────────────────────────────
section('Essai');
r = await call('POST', `/seller/automations/${b1.id}/essai`, { token: awa.token });
check('essai envoyé à l’adresse du vendeur (masquée)', r.status === 200 && r.json.sentTo === `${awa.email.slice(0, 2)}•••@test.local`, r.json);
await until(async () => (await mails(awa.email)).some((m) => m.subject.startsWith('[Essai]')));
const essai = (await mails(awa.email)).find((m) => m.subject.startsWith('[Essai]'));
check('essai : objet marqué, prénom d’exemple, bandeau, sans désinscription',
  essai?.subject === '[Essai] Awa, votre commande vous attend' && essai.body.includes('Essai : vos clients recevront ce même e-mail') &&
  !essai.body.includes('Ne plus recevoir') && !essai.header('List-Unsubscribe'), [essai?.subject, essai?.body.slice(0, 500)]);
r = await call('POST', `/seller/automations/${b1.id}/essai`, { token: bob.token });
check('essai sur l’e-mail d’un autre vendeur : 404', r.status === 404, r.status);
for (let i = 0; i < 4; i++) await call('POST', `/seller/automations/${b1.id}/essai`, { token: awa.token });
r = await call('POST', `/seller/automations/${b1.id}/essai`, { token: awa.token });
check('6e essai dans l’heure : 429', r.status === 429 && /5 essais/.test(msg(r)), [r.status, msg(r)]);

// ── Administration ──────────────────────────────────────────────────────
section('Administration');
r = await call('GET', '/admin/automations/vendeurs');
check('sans jeton : 401', r.status === 401);
r = await call('GET', '/admin/automations/vendeurs', { token: awa.token });
check('jeton vendeur refusé : 401', r.status === 401);
r = await call('GET', '/admin/automations/vendeurs', { token: admin });
const seen = r.json.find?.((a) => a.id === b1.id);
check('liste des vendeurs : avec la boutique et les compteurs', r.status === 200 && seen?.store?.slug === awa.slug && seen.sent === 2, seen);
r = await call('PATCH', `/admin/automations/vendeurs/${b1.id}`, { token: admin, body: { disabledByAdmin: true } });
check('retirée par l’admin', r.status === 200 && r.json.state === 'removed', r.json);
r = await call('PATCH', `/seller/automations/${b1.id}`, { token: awa.token, body: { isActive: true } });
check('le vendeur ne peut plus la réactiver (409)', r.status === 409 && /retiré par BlackStore/.test(msg(r)), [r.status, msg(r)]);
r = await call('PATCH', `/seller/automations/${b1.id}`, { token: awa.token, body: { subject: 'Nouvel objet {client}' } });
check('mais peut encore la modifier', r.status === 200 && r.json.state === 'removed', r.json);
const n5 = await order(p1, client('retiree'), { pay: false });
back([n5.id], 2);
await twoTicks();
check('retirée : plus aucun envoi', delivery(b1.id, n5.id) === '' && (await autoMails(client('retiree'))).length === 0);
r = await call('PATCH', `/admin/automations/vendeurs/${b1.id}`, { token: admin, body: { disabledByAdmin: false } });
check('rétablie par l’admin', r.status === 200 && r.json.state === 'active', r.json);
check('rétablie : la relance part', await until(() => delivery(b1.id, n5.id) === 'sent'), delivery(b1.id, n5.id));
r = await call('PATCH', `/admin/automations/vendeurs/${b1.id}`, { token: admin, body: { disabledByAdmin: 'true' } });
check('valeur « true » en texte refusée (400)', r.status === 400, r.status);

// E-mails de BlackStore pour ses propres produits.
r = await call('POST', '/admin/automations', { token: admin, body: { trigger: 'purchase', delayHours: 0, productId: p1.id, subject: 'Merci', message: 'Merci pour votre achat chez nous.' } });
check('BlackStore : produit d’un vendeur refusé (400)', r.status === 400, [r.status, msg(r)]);
r = await call('POST', '/admin/automations', { token: admin, body: { trigger: 'purchase', delayHours: 0, productId: bs.id, subject: 'Merci {client} !', message: 'Bonjour {client}, merci pour {produit}.' } });
const bsAuto = r.json;
check('BlackStore : création', r.status === 201 && bsAuto.productId === bs.id, r.json);
r = await call('GET', '/admin/automations', { token: admin });
check('BlackStore : liste à part (pas celles des vendeurs)', r.status === 200 && r.json.owner === 'BlackStore' && r.json.automations.some((a) => a.id === bsAuto.id) && !r.json.automations.some((a) => a.id === b1.id), r.json.owner);
r = await call('PATCH', `/admin/automations/vendeurs/${bsAuto.id}`, { token: admin, body: { disabledByAdmin: true } });
check('BlackStore : pas de « retrait » de ses propres e-mails (404)', r.status === 404, r.status);
const oBs = await order(bs, client('blackstore'));
check('achat d’un produit BlackStore : e-mail parti', await until(() => delivery(bsAuto.id, oBs.id) === 'sent'), delivery(bsAuto.id, oBs.id));
const mBs = (await autoMails(client('blackstore')))[0];
check('expéditeur BlackStore, bouton vers l’accueil',
  !!mBs && mBs.subject === 'Merci Mireille !' && mBs.from.includes('BlackStore') && !mBs.from.includes('via') && mBs.from.includes('<noreply@test.local>') &&
  mBs.body.includes(`href="${STOREFRONT}/?utm_source=email-auto"`) && mBs.body.includes('Découvrir BlackStore') && mBs.body.includes('vous avez commandé sur BlackStore.'),
  [mBs?.subject, mBs?.from]);
r = await call('POST', `/admin/automations/${bsAuto.id}/essai`, { token: admin });
check('essai de l’admin', r.status === 200 && r.json.sentTo === 'ad•••@blackstore.cm', r.json);
await call('DELETE', `/admin/automations/${bsAuto.id}`, { token: admin });

// ── Statistiques et textes légaux ───────────────────────────────────────
section('Statistiques et textes légaux');
await call('POST', '/analytics/pageview', { body: { productId: p1.id, utmSource: 'email-auto', sessionId: `e-${run}` }, ip: '10.66.251.1' });
const stats = (await call('GET', '/seller/stats?period=30j', { token: awa.token })).json;
const source = stats.sources?.find((s) => s.label === 'E-mails automatiques');
check('visites venues des e-mails regroupées sous « E-mails automatiques »', source?.views === 1, stats.sources);
r = await call('GET', '/legal');
check('textes légaux en version 2026-12-10', r.json.version === '2026-12-10', r.json.version);
let p = await page('/confidentialite');
check('confidentialité : e-mails des boutiques, conservation, version du 10 décembre',
  p.status === 200 && p.html.includes("Vous écrire de la part d'une boutique") && p.html.includes('des e-mails automatiques des boutiques') && p.html.includes('10 décembre 2026'));
p = await page('/conditions-vendeurs');
check('conditions vendeurs : règles des e-mails automatiques', p.status === 200 && p.html.includes('Vous pouvez écrire automatiquement aux clients de vos produits'));

// Suppression : l'historique part avec l'automatisation.
r = await call('DELETE', `/seller/automations/${b1.id}`, { token: awa.token });
check('suppression : historique effacé', r.status === 200 && sql(`select count(*) from email_automation_deliveries where automation_id = '${b1.id}'`) === '0');

console.log(`\n${ok} vérifications réussies, ${ko} échouées`);
process.exit(ko === 0 ? 0 : 1);
