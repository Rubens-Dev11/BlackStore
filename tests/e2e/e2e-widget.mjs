// Essais de bout en bout : widget d'achat (carte d'un produit, vitrine d'une boutique, lien d'achat direct).
// Pages intégrables seulement sous /integrer (toutes les autres refusent d'être affichées dans un autre site),
// contenu et liens des cartes, produits et boutiques retirés, couleurs, provenance « Widget d'achat » dans les
// statistiques du vendeur.
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… [STOREFRONT=http://localhost:3001] node e2e-widget.mjs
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
async function call(method, path, { body, token, form, ip = '10.68.0.1' } = {}) {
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
async function mails(email) {
  const data = await (await fetch(`http://localhost:8028/api/v2/search?kind=to&query=${encodeURIComponent(email)}`)).json();
  return data.items.map((m) => m.Content.Body.replace(/=\r?\n/g, '').replace(/=3D/g, '='));
}
/** Page de la boutique : statut, en-têtes et texte (espaces insécables des montants remplacés). */
async function page(path) {
  const res = await fetch(STOREFRONT + path, { redirect: 'manual' });
  // React sépare les morceaux de texte par des commentaires vides (« -<!-- -->50<!-- --> % ») : retirés.
  const html = (await res.text()).replace(/<!-- -->/g, '').replace(/[  ]/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
  return { status: res.status, html, xfo: res.headers.get('x-frame-options'), csp: res.headers.get('content-security-policy') };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const fileForm = (name, content, type) => {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  return form;
};

// ── Préparation ─────────────────────────────────────────────────────────
section('Préparation');
const admin = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
check('connexion admin', !!admin);
const categoryId = (await call('GET', '/categories')).json[0].id;

async function makeSeller(label, approve = true) {
  const email = `${label}.widget.${run}@test.local`;
  await call('POST', '/seller/auth/register', { body: { firstName: 'Awa', lastName: 'Widget', email, phone: '677001155', password: 'vendeur2026', acceptTerms: true }, ip: '10.68.9.1' });
  await wait(800);
  const link = (await mails(email)).map((body) => body.match(/token=([a-f0-9]{64})/)?.[1]).find(Boolean);
  await call('POST', '/seller/auth/verify-email', { body: { token: link } });
  const token = (await call('POST', '/seller/auth/login', { body: { email, password: 'vendeur2026' } })).json.accessToken;
  const id = (await call('GET', '/seller/me', { token })).json.id;
  if (approve) await call('PATCH', `/admin/sellers/${id}/status`, { token: admin, body: { status: 'approved' } });
  const slug = `widget-${label}-${run}`;
  const name = `Boutique ${label} ${run}`;
  await call('PUT', '/seller/store', { token, body: { name, slug } });
  return { email, token, id, slug, name };
}
async function createProduct(seller, name, price, extra = {}) {
  const p = (await call('POST', '/seller/products', {
    token: seller.token,
    body: { name, price, categoryId, description: 'Un produit pour tester le widget d’achat.', ...extra },
  })).json;
  await call('POST', `/seller/products/${p.id}/cover`, { token: seller.token, form: fileForm('c.png', PNG, 'image/png') });
  await call('POST', `/seller/products/${p.id}/file`, { token: seller.token, form: fileForm('f.zip', 'PK fichier', 'application/zip') });
  for (let i = 0; i < 40 && (await call('GET', `/seller/products/${p.id}`, { token: seller.token })).json.scanStatus !== 'clean'; i++) await wait(250);
  return p;
}
async function publish(seller, name, price, extra) {
  const p = await createProduct(seller, name, price, extra);
  const s = (await call('POST', `/seller/products/${p.id}/submit`, { token: seller.token, body: { certifyRights: true } })).json;
  if (s.reviewStatus === 'pending') await call('PATCH', `/admin/products/${p.id}/review`, { token: admin, body: { decision: 'approve' } });
  return (await call('GET', `/seller/products/${p.id}`, { token: seller.token })).json;
}

const awa = await makeSeller('awa');
const paid = await publish(awa, `Formation widget ${run}`, 2500, { originalPrice: 5000, shortDescription: 'Apprenez à vendre en ligne.' });
const free = await publish(awa, `Guide offert widget ${run}`, 0);
const draft = await createProduct(awa, `Brouillon widget ${run}`, 1500);
const pending = await makeSeller('attente', false);
const bs = (await call('POST', '/products', { token: admin, body: { name: `Logiciel BlackStore widget ${run}`, description: 'Produit vendu par BlackStore.', price: 3000, categoryId } })).json;
await call('POST', `/products/${bs.id}/upload`, { token: admin, form: fileForm('setup.zip', 'PK-zip', 'application/zip') });
await call('PATCH', `/products/${bs.id}`, { token: admin, body: { isActive: true } });
check('boutique validée avec 2 produits en vente, un brouillon, une boutique en attente, un produit BlackStore',
  paid.isPublic && free.isPublic && !!draft.id && !!bs.id && sql(`select count(*) from products where id in ('${paid.id}', '${free.id}', '${bs.id}') and is_active`) === '3',
  [paid.isPublic, free.isPublic]);

// ── Affichage dans un autre site ────────────────────────────────────────
section('Pages intégrables dans un autre site, et seulement elles');
let r = await page(`/integrer/produit/${paid.slug}`);
check('carte du produit : autorisée partout (frame-ancestors *)', r.status === 200 && r.csp === 'frame-ancestors *' && r.xfo === null, [r.status, r.csp, r.xfo]);
r = await page(`/integrer/boutique/${awa.slug}`);
check('vitrine de la boutique : autorisée partout', r.status === 200 && r.csp === 'frame-ancestors *' && r.xfo === null, [r.status, r.csp, r.xfo]);
for (const path of ['/', `/produits/${paid.slug}`, '/panier', '/commande', `/boutique/${awa.slug}`, `/acheter/${paid.slug}`, '/mon-espace', '/telechargement/00000000-0000-4000-8000-000000000000', '/integrer', '/integrerx']) {
  r = await page(path);
  check(`${path} : refuse d'être affiché dans un autre site`, r.xfo === 'SAMEORIGIN' && r.csp === "frame-ancestors 'self'", [r.status, r.xfo, r.csp]);
}

// ── Carte d'un produit ──────────────────────────────────────────────────
section("Carte d'un produit");
r = await page(`/integrer/produit/${paid.slug}`);
check('nom, accroche et vendeur', r.html.includes(paid.name) && r.html.includes('Apprenez à vendre en ligne.') && r.html.includes(awa.name), paid.name);
check('prix et prix barré, réduction de 50 %', r.html.includes('2 500 FCFA') && r.html.includes('5 000 FCFA') && r.html.includes('-50 %'));
check('bouton « Acheter maintenant » vers le lien d’achat, provenance widget, nouvel onglet',
  new RegExp(`href="/acheter/${paid.slug}\\?utm_source=widget" target="_blank" rel="noopener"[^>]*>Acheter maintenant<`).test(r.html));
check('nom et couverture mènent à la fiche (nouvel onglet)', r.html.includes(`href="/produits/${paid.slug}?utm_source=widget" target="_blank"`));
check('couverture affichée', /<img src="[^"]+" alt="Formation widget/.test(r.html));
check('ni en-tête ni pied de page du site', !r.html.includes('href="/panier"') && !r.html.includes('>Cookies</button>') && r.html.includes('data-embed'));
check('pas indexée par les moteurs de recherche', /<meta name="robots" content="noindex, nofollow"/.test(r.html));
check('fond sombre par défaut', r.html.includes('bg-zinc-900') && !r.html.includes('border-zinc-200 bg-white'));
r = await page(`/integrer/produit/${paid.slug}?theme=clair`);
check('fond clair sur demande', r.html.includes('border-zinc-200 bg-white') && !r.html.includes('bg-zinc-900'));
r = await page(`/integrer/produit/${paid.slug}?theme=%3Cscript%3E`);
check('couleur inconnue : fond sombre, rien de recopié', r.status === 200 && r.html.includes('bg-zinc-900') && !r.html.includes('<script>alert'));
r = await page(`/integrer/produit/${free.slug}`);
check('produit gratuit : « Gratuit » et « Télécharger gratuitement »', r.html.includes('Gratuit') && r.html.includes('>Télécharger gratuitement<'));
r = await page(`/integrer/produit/${bs.slug}`);
check('produit de BlackStore : « Vendu par BlackStore »', /Vendu par <span[^>]*>BlackStore</.test(r.html), r.html.match(/Vendu par.{0,80}/)?.[0]);
r = await page(`/integrer/produit/${draft.slug}`);
check('brouillon : « plus disponible », sans son nom', r.status === 200 && r.html.includes("Ce produit n'est plus disponible.") && !r.html.includes(draft.name));
r = await page('/integrer/produit/produit-inconnu');
check('produit inconnu : « plus disponible » et lien vers le catalogue', r.html.includes("Ce produit n'est plus disponible.") && r.html.includes('Voir le catalogue BlackStore'));

// ── Vitrine d'une boutique ──────────────────────────────────────────────
section("Vitrine d'une boutique");
r = await page(`/integrer/boutique/${awa.slug}`);
check('nom de la boutique et lien « Voir la boutique »', r.html.includes(awa.name) && r.html.includes(`href="/boutique/${awa.slug}?utm_source=widget" target="_blank"`));
check('ses 2 produits en vente, pas le brouillon', r.html.includes(paid.name) && r.html.includes(free.name) && !r.html.includes(draft.name));
check('boutons « Acheter » et « Obtenir » vers les liens d’achat',
  new RegExp(`href="/acheter/${paid.slug}\\?utm_source=widget"[^>]*>Acheter<`).test(r.html) && new RegExp(`href="/acheter/${free.slug}\\?utm_source=widget"[^>]*>Obtenir<`).test(r.html));
check('pas d’autre boutique ni de produit BlackStore', !r.html.includes(bs.name));
r = await page(`/integrer/boutique/${pending.slug}`);
check('boutique d’un vendeur pas encore validé : « plus disponible »', r.status === 200 && r.html.includes("Cette boutique n'est plus disponible.") && !r.html.includes(pending.name));
r = await page('/integrer/boutique/boutique-inconnue');
check('boutique inconnue : « plus disponible »', r.html.includes("Cette boutique n'est plus disponible."));

// ── Lien d'achat direct ─────────────────────────────────────────────────
section("Lien d'achat direct");
r = await page(`/acheter/${paid.slug}`);
check('page de passage vers la commande', r.status === 200 && r.html.includes('Préparation de votre commande') && r.html.includes(paid.name), r.status);
check('pas indexée', /<meta name="robots" content="noindex, nofollow"/.test(r.html));
check('lien de secours vers la commande', r.html.includes('href="/commande"'));
r = await page(`/acheter/${draft.slug}`);
check('brouillon : page introuvable', r.status === 404, r.status);
r = await page('/acheter/produit-inconnu');
check('produit inconnu : page introuvable', r.status === 404, r.status);

// ── Statistiques ────────────────────────────────────────────────────────
section('Statistiques du vendeur');
const before = sql(`select count(*) from page_views where product_id = '${paid.id}'`);
await page(`/integrer/produit/${paid.slug}`);
await page(`/integrer/boutique/${awa.slug}`);
check('afficher la carte ou la vitrine ne compte pas de visite', sql(`select count(*) from page_views where product_id = '${paid.id}'`) === before);
await call('POST', '/analytics/pageview', { body: { productId: paid.id, utmSource: 'widget', sessionId: `w-${run}` }, ip: '10.68.1.1' });
await call('POST', '/analytics/pageview', { body: { productId: free.id, utmSource: 'widget', sessionId: `w2-${run}` }, ip: '10.68.1.2' });
const stats = (await call('GET', '/seller/stats?period=30j', { token: awa.token })).json;
const widgetSource = stats.sources?.find((s) => s.label === "Widget d'achat");
check('visites venues du widget regroupées sous « Widget d’achat »', widgetSource?.views === 2, stats.sources);

console.log(`\n${ok} vérifications réussies, ${ko} échouées`);
process.exit(ko === 0 ? 0 : 1);
