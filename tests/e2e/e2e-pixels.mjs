// Essais de bout en bout : pixels publicitaires (Meta, TikTok, Google Analytics, Google Tag Manager).
// Réglages de BlackStore (admin) et des boutiques (vendeurs), identifiants seuls (aucun code accepté),
// pixels renvoyés à la boutique selon la page (boutique, produits), vendeurs suspendus et produits retirés
// exclus, textes légaux et code du bandeau d'accord dans la boutique.
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… [STOREFRONT=http://localhost:3001] node e2e-pixels.mjs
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
async function call(method, path, { body, token, form, ip = '10.67.0.1' } = {}) {
  const headers = { 'X-Real-IP': ip };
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
  return { status: res.status, json, headers: res.headers };
}
const msg = (r) => (Array.isArray(r.json?.message) ? r.json.message.join(' | ') : r.json?.message ?? '');
async function mails(email) {
  const data = await (await fetch(`http://localhost:8028/api/v2/search?kind=to&query=${encodeURIComponent(email)}`)).json();
  return data.items.map((m) => m.Content.Body.replace(/=\r?\n/g, '').replace(/=3D/g, '='));
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const fileForm = (name, content, type) => {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  return form;
};
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── Préparation ─────────────────────────────────────────────────────────
section('Préparation');
const admin = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
check('connexion admin', !!admin);
const categoryId = (await call('GET', '/categories')).json[0].id;

async function makeSeller(label) {
  const email = `${label}.pixels.${run}@test.local`;
  await call('POST', '/seller/auth/register', { body: { firstName: 'Awa', lastName: 'Pixel', email, phone: '677001144', password: 'vendeur2026', acceptTerms: true }, ip: '10.67.9.1' });
  await wait(800);
  const link = (await mails(email)).map((body) => body.match(/token=([a-f0-9]{64})/)?.[1]).find(Boolean);
  await call('POST', '/seller/auth/verify-email', { body: { token: link } });
  const token = (await call('POST', '/seller/auth/login', { body: { email, password: 'vendeur2026' } })).json.accessToken;
  const id = (await call('GET', '/seller/me', { token })).json.id;
  await call('PATCH', `/admin/sellers/${id}/status`, { token: admin, body: { status: 'approved' } });
  const slug = `pixels-${label}-${run}`;
  await call('PUT', '/seller/store', { token, body: { name: `Boutique ${label} ${run}`, slug } });
  return { email, token, id, slug };
}
async function publish(seller, name, price) {
  const p = (await call('POST', '/seller/products', {
    token: seller.token,
    body: { name, price, categoryId, description: 'Un produit pour tester les pixels publicitaires des boutiques.' },
  })).json;
  await call('POST', `/seller/products/${p.id}/cover`, { token: seller.token, form: fileForm('c.png', PNG, 'image/png') });
  await call('POST', `/seller/products/${p.id}/file`, { token: seller.token, form: fileForm('f.zip', 'PK fichier', 'application/zip') });
  for (let i = 0; i < 40 && (await call('GET', `/seller/products/${p.id}`, { token: seller.token })).json.scanStatus !== 'clean'; i++) await wait(250);
  const s = (await call('POST', `/seller/products/${p.id}/submit`, { token: seller.token, body: { certifyRights: true } })).json;
  if (s.reviewStatus === 'pending') await call('PATCH', `/admin/products/${p.id}/review`, { token: admin, body: { decision: 'approve' } });
  return p;
}

const awa = await makeSeller('awa');
const bob = await makeSeller('bob');
const a1 = await publish(awa, `Formation pixels ${run}`, 6560);
const b1 = await publish(bob, `Modèles pixels ${run}`, 2000);
const bs = (await call('POST', '/products', { token: admin, body: { name: `Logiciel BlackStore pixels ${run}`, description: 'Produit vendu par BlackStore.', price: 3000, categoryId } })).json;
await call('POST', `/products/${bs.id}/upload`, { token: admin, form: fileForm('setup.zip', 'PK-zip', 'application/zip') });
await call('PATCH', `/products/${bs.id}`, { token: admin, body: { isActive: true } });
check('deux boutiques, leurs produits publiés et un produit BlackStore', [a1, b1, bs].every((p) => !!p.id) &&
  sql(`select count(*) from products where id in ('${a1.id}', '${b1.id}', '${bs.id}') and is_active and review_status = 'approved'`) === '3');

// ── Réglages de BlackStore ──────────────────────────────────────────────
section('Pixels de BlackStore (admin)');
let r = await call('GET', '/admin/tracking');
check('sans connexion : refusé', r.status === 401, r.status);
r = await call('PUT', '/admin/tracking', { token: awa.token, body: { metaPixelId: '1234567890123456' } });
check('un vendeur ne règle pas les pixels de BlackStore', r.status === 401 || r.status === 403, r.status);
r = await call('PUT', '/admin/tracking', { token: admin, body: { metaPixelId: 'abc' } });
check('pixel Meta invalide : refusé en français', r.status === 400 && msg(r).includes('Identifiant du pixel Meta invalide'), [r.status, msg(r)]);
r = await call('PUT', '/admin/tracking', { token: admin, body: { metaPixelId: "<script>fbq('init', '1234567890123456')</script>" } });
check('code collé à la place de l’identifiant : refusé', r.status === 400, [r.status, msg(r)]);
r = await call('PUT', '/admin/tracking', { token: admin, body: { googleAnalyticsId: 'UA-12345-1' } });
check('ancien identifiant Google (UA-) refusé, G- attendu', r.status === 400 && msg(r).includes('commence par G-'), [r.status, msg(r)]);
r = await call('PUT', '/admin/tracking', { token: admin, body: { googleTagManagerId: 'GTM-<x>' } });
check('Google Tag Manager invalide refusé', r.status === 400 && msg(r).includes('GTM-'), [r.status, msg(r)]);
r = await call('PUT', '/admin/tracking', { token: admin, body: { tiktokPixelId: 'C4ABC"); alert(1); //' } });
check('pixel TikTok avec des caractères spéciaux refusé', r.status === 400 && msg(r).includes('TikTok'), [r.status, msg(r)]);
r = await call('PUT', '/admin/tracking', { token: admin, body: { scriptUrl: 'https://exemple.test/x.js' } });
check('champ inconnu refusé', r.status === 400, r.status);

const PLATFORM = { metaPixelId: '1111222233334444', tiktokPixelId: 'C4PLATEFORME12345678', googleAnalyticsId: 'G-PLAT1234', googleTagManagerId: 'GTM-PLAT12' };
r = await call('PUT', '/admin/tracking', { token: admin, body: { metaPixelId: '1111 2222 3333 4444', tiktokPixelId: 'c4plateforme12345678', googleAnalyticsId: ' g-plat1234 ', googleTagManagerId: 'gtm-plat12' } });
check('identifiants enregistrés, espaces retirés et majuscules', r.status === 200 && sameJson(r.json, PLATFORM), [r.status, r.json]);
r = await call('GET', '/admin/tracking', { token: admin });
check('relus par l’admin', r.status === 200 && sameJson(r.json, PLATFORM), r.json);
r = await call('PUT', '/admin/tracking', { token: admin, body: { googleTagManagerId: '' } });
check('champ vidé : outil retiré, les autres gardés', r.status === 200 && r.json.googleTagManagerId === null && r.json.metaPixelId === PLATFORM.metaPixelId, r.json);
r = await call('PUT', '/admin/tracking', { token: admin, body: { googleTagManagerId: PLATFORM.googleTagManagerId } });
check('remis', r.status === 200 && sameJson(r.json, PLATFORM), r.json);

// ── Pixels des vendeurs ─────────────────────────────────────────────────
section('Pixels des boutiques (vendeur)');
const AWA = { metaPixelId: '5555666677778888', tiktokPixelId: 'C4AWAPIXEL1234567890', googleAnalyticsId: 'G-AWA12345' };
const storeBody = (seller, extra) => ({ name: `Boutique ${seller === awa ? 'awa' : 'bob'} ${run}`, slug: seller.slug, ...extra });
r = await call('PUT', '/seller/store', { token: awa.token, body: storeBody(awa, { tiktokPixelId: 'TROP-COURT' }) });
check('pixel TikTok invalide refusé', r.status === 400 && msg(r).includes('Identifiant du pixel TikTok invalide'), [r.status, msg(r)]);
r = await call('PUT', '/seller/store', { token: awa.token, body: storeBody(awa, { googleTagManagerId: 'GTM-AWA123' }) });
check('Google Tag Manager réservé à BlackStore (un vendeur ne peut pas charger de conteneur)', r.status === 400, [r.status, msg(r)]);
r = await call('PUT', '/seller/store', { token: awa.token, body: storeBody(awa, { metaPixelId: '5555 6666 7777 8888', tiktokPixelId: 'c4awapixel1234567890', googleAnalyticsId: 'g-awa12345' }) });
check('pixels de la boutique enregistrés et normalisés', r.status === 200 && r.json.metaPixelId === AWA.metaPixelId && r.json.tiktokPixelId === AWA.tiktokPixelId && r.json.googleAnalyticsId === AWA.googleAnalyticsId, [r.status, r.json]);
r = await call('GET', '/seller/store', { token: awa.token });
check('relus dans « Ma boutique »', r.json.store?.metaPixelId === AWA.metaPixelId && r.json.store?.googleAnalyticsId === AWA.googleAnalyticsId, r.json);
r = await call('GET', `/stores/${awa.slug}`);
check('page publique de la boutique inchangée (pixels servis à part)', r.status === 200 && r.json.metaPixelId === undefined, Object.keys(r.json));

// ── Ce que reçoit la boutique ───────────────────────────────────────────
section('Pixels renvoyés à la boutique selon la page');
r = await call('GET', '/tracking');
check('page sans contexte : pixels de BlackStore seulement', r.status === 200 && sameJson(r.json.platform, PLATFORM) && sameJson(r.json.sellers, []), r.json);
check('gardé une minute en cache', r.headers.get('cache-control') === 'public, max-age=60', r.headers.get('cache-control'));
r = await call('GET', `/tracking?store=${awa.slug}`);
check('page boutique : pixels du vendeur en plus', sameJson(r.json.sellers, [{ store: awa.slug, productIds: [], ...AWA }]), r.json.sellers);
r = await call('GET', `/tracking?store=${bob.slug}`);
check('boutique sans pixel : rien de plus', sameJson(r.json.sellers, []), r.json.sellers);
r = await call('GET', `/tracking?products=${a1.id}`);
check('fiche produit du vendeur : ses pixels, avec ce produit', sameJson(r.json.sellers, [{ store: awa.slug, productIds: [a1.id], ...AWA }]), r.json.sellers);
r = await call('GET', `/tracking?products=${bs.id},${b1.id}, ${a1.id}`);
check('panier mélangé : seul le vendeur qui a des pixels, avec ses seuls produits', r.json.sellers.length === 1 && sameJson(r.json.sellers[0].productIds, [a1.id]), r.json.sellers);
r = await call('GET', `/tracking?products=${a1.id},${a1.id}&store=${awa.slug}`);
check('boutique et produit du même vendeur : une seule entrée, sans doublon', r.json.sellers.length === 1 && sameJson(r.json.sellers[0].productIds, [a1.id]), r.json.sellers);
r = await call('GET', '/tracking?products=pas-un-identifiant');
check('produit invalide refusé', r.status === 400, r.status);
r = await call('GET', `/tracking?products=${Array.from({ length: 51 }, () => crypto.randomUUID()).join(',')}`);
check('plus de 50 produits refusés', r.status === 400, r.status);
r = await call('GET', '/tracking?store=Pas%20une%20adresse');
check('adresse de boutique invalide refusée', r.status === 400, r.status);
r = await call('GET', '/tracking?ref=pub');
check('paramètre inconnu refusé', r.status === 400, r.status);

sql(`update products set is_active = false where id = '${a1.id}'`);
r = await call('GET', `/tracking?products=${a1.id}`);
check('produit retiré de la vente : plus de pixel vendeur', sameJson(r.json.sellers, []), r.json.sellers);
sql(`update products set is_active = true where id = '${a1.id}'`);
sql(`update sellers set status = 'suspended' where id = '${awa.id}'`);
r = await call('GET', `/tracking?store=${awa.slug}&products=${a1.id}`);
check('vendeur suspendu : ses pixels ne sont plus chargés', sameJson(r.json.sellers, []), r.json.sellers);
sql(`update sellers set status = 'approved' where id = '${awa.id}'`);
r = await call('GET', `/tracking?products=${a1.id}`);
check('vendeur rétabli : pixels de retour', r.json.sellers.length === 1, r.json.sellers);

r = await call('PUT', '/seller/store', { token: awa.token, body: storeBody(awa, { metaPixelId: '', tiktokPixelId: '', googleAnalyticsId: '' }) });
check('le vendeur retire ses pixels', r.status === 200 && r.json.metaPixelId === null && r.json.tiktokPixelId === null && r.json.googleAnalyticsId === null, r.json);
r = await call('GET', `/tracking?store=${awa.slug}`);
check('… et la boutique ne les reçoit plus', sameJson(r.json.sellers, []), r.json.sellers);
await call('PUT', '/seller/store', { token: awa.token, body: storeBody(awa, AWA) });

let burst = await Promise.all(Array.from({ length: 120 }, () => call('GET', '/tracking', { ip: '10.67.5.5' })));
check('appelée à chaque page : 120 appels en une minute acceptés', burst.every((x) => x.status === 200), burst.map((x) => x.status).filter((s) => s !== 200).slice(0, 3));

// ── Boutique ────────────────────────────────────────────────────────────
section('Boutique : textes légaux et bandeau d’accord');
r = await call('GET', '/legal');
check('textes légaux en version 2026-12-12', r.json.version === '2026-12-12', r.json.version);
const page = async (path) => {
  const res = await fetch(STOREFRONT + path);
  return { status: res.status, text: await res.text() };
};
let p = await page('/confidentialite');
check('confidentialité : outils de mesure, section « cookies » et version du 11 décembre',
  p.status === 200 && p.text.includes('id="cookies"') && p.text.includes('Outils de mesure publicitaire') && p.text.includes('12 décembre 2026'), p.status);
check('confidentialité : n’annonce plus « aucun cookie publicitaire »', !p.text.includes('aucun cookie publicitaire'));
check('confidentialité : choix gardé 6 mois, retrait par le lien « Cookies »', p.text.includes('6 mois dans votre navigateur') && p.text.includes('Le lien « Cookies »'));
p = await page('/conditions-vendeurs');
check('conditions vendeurs : pixels des boutiques et leurs limites', p.text.includes('pixels publicitaires') && p.text.includes('retirer un pixel'));
p = await page('/');
check('pied de page : lien « Cookies » sur chaque page', p.status === 200 && />Cookies<\/button>/.test(p.text));
const scripts = [...new Set([...p.text.matchAll(/src="(\/_next\/static\/[^"]+\.js)"/g)].map((m) => m[1]))];
const code = (await Promise.all(scripts.map(async (src) => (await fetch(STOREFRONT + src)).text()))).join('\n');
check('bandeau d’accord dans le code de la boutique', code.includes('Mesure des visites et des publicit') && code.includes('blackstore_consent'));
check('balises construites par la boutique (Meta, TikTok, Google)', ['connect.facebook.net/en_US/fbevents.js', 'analytics.tiktok.com/i18n/pixel/events.js', 'googletagmanager.com/gtag/js', 'googletagmanager.com/gtm.js'].every((s) => code.includes(s)));
check('aucun pixel dans la page avant l’accord (rien chargé côté serveur)', !p.text.includes('fbevents.js') && !p.text.includes('gtm.js?id='));

// Remise à zéro : les séries suivantes et la boutique locale repartent sans pixel.
await call('PUT', '/admin/tracking', { token: admin, body: { metaPixelId: '', tiktokPixelId: '', googleAnalyticsId: '', googleTagManagerId: '' } });
await call('PUT', '/seller/store', { token: awa.token, body: storeBody(awa, {}) });

console.log(`\n${ok} vérifications réussies, ${ko} échouées`);
process.exit(ko === 0 ? 0 : 1);
