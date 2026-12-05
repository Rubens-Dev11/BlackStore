// Essais de bout en bout des annonces de mises à jour : tous les clients prévenus (adresses distinctes des
// commandes payées), nouveau lien de téléchargement pour qui a déjà le produit, garde contre le double envoi,
// désinscription (lien de l'e-mail et désinscription en un clic de Gmail), purge des listes d'envoi à 6 mois.
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… [STOREFRONT=http://localhost:3001] node e2e-announcements.mjs
import { execSync } from 'child_process';
import { createRequire } from 'module';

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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = (query) =>
  execSync(`docker exec -e PGPASSWORD=${process.env.BS_PG_PASS} bs-test-postgres psql -U bstest -d bstest -tAc "${query.replace(/"/g, '\\"')}"`, {
    encoding: 'utf8',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  }).trim();
let ipCount = 0;
async function call(method, path, { body, token, form, ip, headers: extra } = {}) {
  const headers = { 'X-Real-IP': ip ?? `10.97.${Math.floor(ipCount / 250)}.${(ipCount++ % 250) + 1}`, ...extra };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined && typeof body !== 'string') headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, { method, headers, body: form ?? (body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)) });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, text };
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
// En-têtes encodés « =?UTF-8?Q?…?= » ou « =?UTF-8?B?…?= », éventuellement en plusieurs morceaux.
const decodeHeader = (h) =>
  h.replace(/=\?UTF-8\?([QB])\?(.*?)\?=\s*/gi, (_, enc, data) =>
    enc.toUpperCase() === 'B' ? Buffer.from(data, 'base64').toString('utf8') : decodeQP(data.replace(/_/g, ' ')),
  );
async function mails(email) {
  const data = await (await fetch(`http://localhost:8028/api/v2/search?kind=to&query=${encodeURIComponent(email)}`)).json();
  return data.items.map((m) => ({
    subject: decodeHeader(m.Content.Headers.Subject[0]),
    // En-têtes lus dans l'e-mail brut, lignes repliées remises bout à bout (MailHog oublie les en-têtes repliés).
    header: (name) =>
      m.Raw.Data.split('\r\n\r\n')[0]
        .replace(/\r\n[ \t]+/g, ' ')
        .split('\r\n')
        .find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))
        ?.slice(name.length + 1)
        .trim() ?? '',
    body: decodeQP(m.Content.Body).replace(/&#39;/g, "'").replace(/[  ]/g, ' '),
  }));
}
const fileForm = (name, content, type) => {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  return form;
};

// ── Préparation ─────────────────────────────────────────────────────────
section('Préparation');
const adminToken = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
check('connexion admin', !!adminToken);
const categoryId = (await call('GET', '/categories')).json[0].id;
async function bsProduct(name, price) {
  const p = (await call('POST', '/products', { token: adminToken, body: { name, description: 'Produit pour tester les annonces de mises à jour.', price, categoryId } })).json;
  await call('POST', `/products/${p.id}/upload`, { token: adminToken, form: fileForm('app.apk', 'PK-apk', 'application/vnd.android.package-archive') });
  return p;
}
const app = await bsProduct(`MoviesBox essai ${run}`, 0);
const other = await bsProduct(`Autre essai ${run}`, 0);
const paid = await bsProduct(`Payant essai ${run}`, 1000);
for (const p of [other, paid]) await call('PATCH', `/products/${p.id}`, { token: adminToken, body: { isActive: true } });
await call('PATCH', `/products/${app.id}`, { token: adminToken, body: { version: '2.3' } });
const A = `fidele.${run}@test.local`;
const B = `curieux.${run}@test.local`;
const D = `attente.${run}@test.local`;
const order = (productId, email) =>
  call('POST', '/orders', { body: { customerName: 'Client Annonces', customerEmail: email, customerPhone: '699000077', items: [{ productId, quantity: 1 }], acceptTerms: true } });
check('produits BlackStore prêts (fichier envoyé)', !!app.id && !!other.id && !!paid.id);

// Le produit annoncé est encore hors ligne : on prépare d'abord les commandes sur les autres.
await order(other.id, B);
await order(paid.id, D); // payant, jamais payé : reste en attente
r0: {
  const pending = sql(`select status from orders where buyer_email = '${D}'`);
  check('commande en attente (non payée) pour la 3e adresse', pending === 'pending', pending);
}

section('Avant d’annoncer');
let r = await call('GET', `/admin/announcements/products/${app.id}`, { token: adminToken });
check('produit hors ligne signalé', r.status === 200 && r.json.product.isActive === false && r.json.product.hasFile === true, r.json.product);
r = await call('POST', `/admin/announcements/products/${app.id}`, { token: adminToken, body: {} });
check('produit hors ligne : annonce refusée (409)', r.status === 409 && /en ligne/.test(msg(r)), msg(r));
await call('PATCH', `/products/${app.id}`, { token: adminToken, body: { isActive: true } });
r = await order(app.id, A);
check('le client fidèle obtient le produit (gratuit : payé tout de suite)', r.status === 201 && r.json.status === 'paid', r.json);
r = await order(app.id, A.toUpperCase()); // même client, adresse écrite en majuscules
check('même client en majuscules : commande acceptée', r.status === 201, r.json);
const expectedRecipients = () =>
  Number(
    sql(
      "select count(distinct lower(trim(buyer_email))) from orders where status in ('paid','refunded') and lower(trim(buyer_email)) not in (select email from email_unsubscribes)",
    ),
  );
let expected = expectedRecipients();
r = await call('GET', `/admin/announcements/products/${app.id}`, { token: adminToken });
const overview = r.json;
check('destinataires : toutes les adresses distinctes des commandes payées, sans les désinscrits', overview.recipients === expected && expected >= 2, { got: overview.recipients, expected });
check('clients qui ont déjà le produit : 1 (même adresse en majuscules)', overview.buyers === 1, overview.buyers);
check('aucune annonce encore', overview.history.length === 0, overview.history);
r = await call('POST', `/admin/announcements/products/${app.id}`, { token: adminToken, body: { message: 'x'.repeat(2001) } });
check('message trop long : 400', r.status === 400 && /2 000 caractères/.test(msg(r)), msg(r));
r = await call('GET', `/admin/announcements/products/${app.id}`);
check('sans connexion : 401', r.status === 401, r.status);
r = await call('GET', '/admin/announcements/products/00000000-0000-4000-8000-000000000000', { token: adminToken });
check('produit inconnu : 404', r.status === 404, r.status);

// ── Envoi ────────────────────────────────────────────────────────────────
section('Envoi de l’annonce');
const tokensBefore = Number(sql(`select count(*) from download_tokens t join order_items i on i.id = t.order_item_id where i.product_id = '${app.id}'`));
r = await call('POST', `/admin/announcements/products/${app.id}`, {
  token: adminToken,
  body: { message: 'Nouveaux films <b>ajoutés</b>\nLecture plus rapide' },
});
const first = r.json;
check('annonce créée, en cours d’envoi, tous les destinataires', r.status === 201 && first.status === 'sending' && first.recipients === expected, r.json);
r = await call('POST', `/admin/announcements/products/${app.id}`, { token: adminToken, body: {} });
check('deuxième clic : refusé (409)', r.status === 409 && /(en cours|vient de partir)/.test(msg(r)), msg(r));
let done;
for (let i = 0; i < 120; i++) {
  done = (await call('GET', `/admin/announcements/products/${app.id}`, { token: adminToken })).json.history[0];
  if (done?.status === 'done') break;
  await wait(500);
}
check('envoi terminé, tout est parti', done?.status === 'done' && done.sent === expected && done.failed === 0 && !!done.finishedAt, done);
await wait(500);

const mailA = (await mails(A)).filter((m) => m.subject === `Mise à jour disponible : MoviesBox essai ${run}`);
check('le client fidèle reçoit UN seul e-mail (adresse en double fusionnée)', mailA.length === 1, mailA.length);
const bodyA = mailA[0]?.body ?? '';
check('e-mail : version et nouveautés (texte échappé, retours à la ligne)', bodyA.includes('(version 2.3)') && bodyA.includes('Nouveaux films &lt;b&gt;ajoutés&lt;/b&gt;<br>Lecture plus rapide'), bodyA.slice(0, 300));
const link = bodyA.match(/\/telechargement\/([0-9a-f-]{36})/)?.[1];
check('client qui a le produit : bouton « Télécharger la nouvelle version » avec un nouveau lien', bodyA.includes('Télécharger la nouvelle version') && !!link, bodyA.slice(0, 200));
const tokensAfter = Number(sql(`select count(*) from download_tokens t join order_items i on i.id = t.order_item_id where i.product_id = '${app.id}'`));
check('un seul nouveau lien créé (pour le seul client qui a le produit)', tokensAfter === tokensBefore + 1, { tokensBefore, tokensAfter });
r = await call('GET', `/downloads/${link}/etat`);
check('le nouveau lien fonctionne (valide, rien de compté)', r.status === 200 && r.json.etat === 'valide', r.json);
const mailB = (await mails(B)).find((m) => m.subject === `Mise à jour disponible : MoviesBox essai ${run}`);
check('client qui n’a pas le produit : lien vers la fiche, pas de téléchargement', !!mailB && mailB.body.includes(`/produits/${app.slug}`) && !mailB.body.includes('/telechargement/'), mailB?.body.slice(0, 200));
check('commande jamais payée : pas d’e-mail', (await mails(D)).every((m) => !m.subject.startsWith('Mise à jour disponible')));
const listUnsub = mailA[0]?.header('List-Unsubscribe') ?? '';
check(
  'en-têtes de désinscription en un clic (Gmail)',
  /^<http:\/\/localhost:3100\/announcements\/unsubscribe\?jeton=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{32}>$/.test(listUnsub) && mailA[0]?.header('List-Unsubscribe-Post') === 'List-Unsubscribe=One-Click',
  listUnsub,
);
const tokenA = bodyA.match(/\/desabonnement\?jeton=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]{32})/)?.[1];
check('lien « Ne plus recevoir ces annonces » dans l’e-mail', !!tokenA && bodyA.includes('Ne plus recevoir ces annonces'), bodyA.slice(-400));
check('base : un envoi par adresse, tous « envoyés »', sql(`select count(*) || '|' || count(*) filter (where status = 'sent') from announcement_deliveries where announcement_id = '${first.id}'`) === `${expected}|${expected}`);

// ── Désinscription ───────────────────────────────────────────────────────
section('Désinscription');
r = await call('POST', '/announcements/unsubscribe', { body: { jeton: 'pas-un-jeton' } });
check('jeton invalide : 400', r.status === 400 && /invalide/.test(msg(r)), msg(r));
const forged = `${Buffer.from(`pirate.${run}@test.local`).toString('base64url')}.${tokenA.split('.')[1]}`;
r = await call('POST', '/announcements/unsubscribe', { body: { jeton: forged } });
check('signature d’une autre adresse : refusée (400)', r.status === 400, r.status);
r = await call('POST', '/announcements/unsubscribe', { body: { jeton: tokenA } });
check('lien de l’e-mail : désinscrit, adresse masquée', r.status === 200 && r.json.email === `fi•••@test.local` && sql(`select count(*) from email_unsubscribes where email = '${A}'`) === '1', r.json);
r = await call('POST', '/announcements/unsubscribe', { body: { jeton: tokenA } });
check('deuxième clic : toujours 200', r.status === 200, r.status);
const tokenB = mailB.body.match(/\/desabonnement\?jeton=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]{32})/)?.[1];
r = await call('POST', `/announcements/unsubscribe?jeton=${tokenB}`, {
  body: 'List-Unsubscribe=One-Click',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
});
check('désinscription en un clic de Gmail (POST, jeton dans l’adresse)', r.status === 200 && sql(`select count(*) from email_unsubscribes where email = '${B}'`) === '1', [r.status, r.json]);
r = await call('GET', `/announcements/unsubscribe?jeton=${tokenB}`);
check('simple ouverture du lien (GET) : rien ne se passe', r.status === 404 || r.status === 405, r.status);
expected = expectedRecipients();
r = await call('GET', `/admin/announcements/products/${app.id}`, { token: adminToken });
check('désinscrits retirés des destinataires', r.json.recipients === expected && r.json.unsubscribed >= 2, { got: r.json.recipients, expected, unsub: r.json.unsubscribed });

section('Garde contre le double envoi');
const E = `nouveau.${run}@test.local`;
await order(other.id, E); // un client arrivé depuis, pour qu'il reste quelqu'un à prévenir
expected = expectedRecipients();
r = await call('POST', `/admin/announcements/products/${app.id}`, { token: adminToken, body: {} });
check('nouvelle annonce dans les 10 minutes : refusée (409)', r.status === 409 && /vient de partir/.test(msg(r)), msg(r));
sql(`update product_announcements set created_at = now() - interval '11 minutes' where id = '${first.id}'`);
r = await call('POST', `/admin/announcements/products/${app.id}`, { token: adminToken, body: { message: 'Correctif' } });
const second = r.json;
check('après 10 minutes : acceptée', r.status === 201 && second.recipients === expected, r.json);
for (let i = 0; i < 120; i++) {
  done = (await call('GET', `/admin/announcements/products/${app.id}`, { token: adminToken })).json.history[0];
  if (done?.status === 'done') break;
  await wait(500);
}
check('les désinscrits ne reçoivent plus rien', sql(`select count(*) from announcement_deliveries where announcement_id = '${second.id}' and email in ('${A}', '${B}')`) === '0' && done?.status === 'done');
r = await call('GET', `/admin/announcements/products/${app.id}`, { token: adminToken });
check('historique : 2 annonces, la plus récente en premier', r.json.history.length === 2 && r.json.history[0].id === second.id && r.json.history[1].message.startsWith('Nouveaux films'), r.json.history.map((h) => h.id));

section('Purge des listes d’envoi');
sql(`update product_announcements set created_at = now() - interval '7 months' where id = '${first.id}'`);
const requireApi = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { PrismaClient } = requireApi('@prisma/client');
const { RetentionService } = requireApi('./dist/src/modules/backups/retention.service.js');
const prisma = new PrismaClient();
const purged = await new RetentionService(prisma).purge();
await prisma.$disconnect();
check(
  'listes de plus de 6 mois effacées, totaux gardés',
  purged.announcementDeliveries >= expected && sql(`select count(*) from announcement_deliveries where announcement_id = '${first.id}'`) === '0' && sql(`select sent from product_announcements where id = '${first.id}'`) !== '0',
  purged,
);
check('liste récente gardée', Number(sql(`select count(*) from announcement_deliveries where announcement_id = '${second.id}'`)) === second.recipients);

// ── Boutique ─────────────────────────────────────────────────────────────
section('Pages de la boutique');
const html = async (path) => {
  try {
    const res = await fetch(STOREFRONT + path);
    return { status: res.status, text: (await res.text()).replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&') };
  } catch {
    return { status: 0, text: '' };
  }
};
let page = await html(`/desabonnement?jeton=${tokenA}`);
if (page.status === 0) {
  console.log('  (boutique non démarrée : pages non vérifiées)');
} else {
  check('page de désinscription : bouton, non indexée, sans référent', page.status === 200 && page.text.includes('Ne plus recevoir ces annonces') && page.text.includes('content="noindex, nofollow"') && page.text.includes('name="referrer" content="no-referrer"'), page.status);
  page = await html('/confidentialite');
  check('confidentialité : annonces de mises à jour et durée des listes d’envoi', page.text.includes('mises à jour des produits') && page.text.includes("Listes d'envoi des annonces") && page.text.includes('17 novembre 2026'));
}

console.log(`\n${ok} vérifications réussies, ${ko} échouées`);
process.exit(ko ? 1 : 0);
