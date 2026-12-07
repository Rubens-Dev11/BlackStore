// Essais de bout en bout : popups et bannières des boutiques et de BlackStore.
// Gestion par le vendeur et l'admin (validation, propriétaire, limites), choix de la bannière et de la popup
// affichées (la plus récente en cours, dates, pause), code promo montré seulement s'il marche, lien du bouton,
// compteurs, retrait par l'admin, affichage dans les pages de la boutique (et pas ailleurs).
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… [STOREFRONT=http://localhost:3001] node e2e-promotions.mjs
import { execSync } from 'child_process';

const API = 'http://localhost:3100';
const STOREFRONT = process.env.STOREFRONT ?? 'http://localhost:3001';
const run = Date.now().toString(36);
const RUN = run.toUpperCase();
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
async function call(method, path, { body, token, form, ip = '10.69.0.1' } = {}) {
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
/** Page de la boutique : statut et texte (commentaires React et entités courantes retirés). */
async function page(path) {
  const res = await fetch(STOREFRONT + path, { redirect: 'manual' });
  const html = (await res.text()).replace(/<!-- -->/g, '').replace(/[  ]/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
  return { status: res.status, html };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const fileForm = (name, content, type) => {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  return form;
};
const day = (offsetDays) => new Date(Date.now() + offsetDays * 86_400_000).toISOString();
const msg = (r) => (Array.isArray(r.json?.message) ? r.json.message.join(' | ') : r.json?.message);

// ── Préparation ─────────────────────────────────────────────────────────
section('Préparation');
const admin = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
check('connexion admin', !!admin);
const categoryId = (await call('GET', '/categories')).json[0].id;

async function makeSeller(label, { approve = true, store = true } = {}) {
  const email = `${label}.promo.${run}@test.local`;
  await call('POST', '/seller/auth/register', { body: { firstName: 'Awa', lastName: 'Bannière', email, phone: '677001166', password: 'vendeur2026', acceptTerms: true }, ip: '10.69.9.1' });
  await wait(800);
  const link = (await mails(email)).map((body) => body.match(/token=([a-f0-9]{64})/)?.[1]).find(Boolean);
  await call('POST', '/seller/auth/verify-email', { body: { token: link } });
  const token = (await call('POST', '/seller/auth/login', { body: { email, password: 'vendeur2026' } })).json.accessToken;
  const id = (await call('GET', '/seller/me', { token })).json.id;
  if (approve) await call('PATCH', `/admin/sellers/${id}/status`, { token: admin, body: { status: 'approved' } });
  const slug = `annonce-${label}-${run}`;
  const name = `Boutique ${label} ${run}`;
  if (store) await call('PUT', '/seller/store', { token, body: { name, slug } });
  return { email, token, id, slug, name };
}
async function createProduct(seller, name, price) {
  const p = (await call('POST', '/seller/products', {
    token: seller.token,
    body: { name, price, categoryId, description: 'Un produit pour tester les popups et bannières.' },
  })).json;
  await call('POST', `/seller/products/${p.id}/cover`, { token: seller.token, form: fileForm('c.png', PNG, 'image/png') });
  await call('POST', `/seller/products/${p.id}/file`, { token: seller.token, form: fileForm('f.zip', 'PK fichier', 'application/zip') });
  for (let i = 0; i < 40 && (await call('GET', `/seller/products/${p.id}`, { token: seller.token })).json.scanStatus !== 'clean'; i++) await wait(250);
  return p;
}
async function publish(seller, name, price) {
  const p = await createProduct(seller, name, price);
  const s = (await call('POST', `/seller/products/${p.id}/submit`, { token: seller.token, body: { certifyRights: true } })).json;
  if (s.reviewStatus === 'pending') await call('PATCH', `/admin/products/${p.id}/review`, { token: admin, body: { decision: 'approve' } });
  return (await call('GET', `/seller/products/${p.id}`, { token: seller.token })).json;
}

const awa = await makeSeller('awa');
const bob = await makeSeller('bob');
const pending = await makeSeller('attente', { approve: false });
const noStore = await makeSeller('sans', { store: false });
const paid = await publish(awa, `Formation bannière ${run}`, 2500);
const draft = await createProduct(awa, `Brouillon bannière ${run}`, 1500);
const bobProduct = await publish(bob, `Produit de Bob ${run}`, 1000);
const bs = (await call('POST', '/products', { token: admin, body: { name: `Logiciel BlackStore bannière ${run}`, description: 'Produit vendu par BlackStore.', price: 3000, categoryId } })).json;
await call('POST', `/products/${bs.id}/upload`, { token: admin, form: fileForm('setup.zip', 'PK-zip', 'application/zip') });
await call('PATCH', `/products/${bs.id}`, { token: admin, body: { isActive: true } });
const awaCode = (await call('POST', '/seller/promo-codes', { token: awa.token, body: { code: `AWA${RUN}`, discountType: 'percent', value: 20 } })).json;
const bobCode = (await call('POST', '/seller/promo-codes', { token: bob.token, body: { code: `BOB${RUN}`, discountType: 'amount', value: 500 } })).json;
const bsCode = (await call('POST', '/admin/promo-codes', { token: admin, body: { code: `BS${RUN}`, discountType: 'percent', value: 10 } })).json;
check('vendeurs, produits et codes promo prêts', paid.isPublic && bobProduct.isPublic && !!draft.id && !!bs.id && !!awaCode.id && !!bobCode.id && !!bsCode.id,
  [paid.isPublic, bobProduct.isPublic, awaCode, bobCode, bsCode]);

// ── Gestion par le vendeur ──────────────────────────────────────────────
section('Gestion par le vendeur');
let r = await call('GET', '/seller/promotions', { token: awa.token });
check('liste vide, avec ses produits (brouillon compris) et ses codes',
  r.status === 200 && r.json.hasStore && r.json.promotions.length === 0 &&
  [paid.id, draft.id].every((id) => r.json.products.some((p) => p.id === id)) && !r.json.products.some((p) => p.id === bobProduct.id) &&
  r.json.promoCodes.length === 1 && r.json.promoCodes[0].code === `AWA${RUN}` && r.json.promoCodes[0].label === '−20 %', r.json);
r = await call('GET', '/seller/promotions', { token: noStore.token });
check('vendeur sans boutique : rien, et invité à la créer', r.status === 200 && r.json.hasStore === false, r.json);
r = await call('POST', '/seller/promotions', { token: noStore.token, body: { kind: 'banner', message: 'Promo sans boutique' } });
check('vendeur sans boutique : création refusée (409)', r.status === 409 && /Créez d’abord votre boutique/.test(msg(r)), [r.status, msg(r)]);
r = await call('GET', '/seller/promotions');
check('sans connexion : 401', r.status === 401);

const bad = [
  [{ kind: 'banner', message: 'ab' }, 'message trop court'],
  [{ kind: 'banner', message: 'x'.repeat(161) }, 'message de 161 caractères'],
  [{ kind: 'banner' }, 'message absent'],
  [{ kind: 'toast', message: 'Promo' }, 'sorte inconnue'],
  [{ kind: 'banner', message: 'Promo', color: 'rose' }, 'couleur inconnue'],
  [{ kind: 'popup', message: 'Promo', delaySeconds: 61 }, 'délai de 61 s'],
  [{ kind: 'popup', message: 'Promo', title: 't'.repeat(61) }, 'titre trop long'],
  [{ kind: 'banner', message: 'Promo', buttonLabel: 'b'.repeat(31) }, 'texte du bouton trop long'],
  [{ kind: 'banner', message: 'Promo', productId: bobProduct.id }, 'produit d’un autre vendeur'],
  [{ kind: 'banner', message: 'Promo', productId: bs.id }, 'produit de BlackStore'],
  [{ kind: 'banner', message: 'Promo', promoCodeId: bobCode.id }, 'code d’un autre vendeur'],
  [{ kind: 'banner', message: 'Promo', promoCodeId: bsCode.id }, 'code de BlackStore'],
  [{ kind: 'banner', message: 'Promo', endsAt: day(-1) }, 'date de fin passée'],
  [{ kind: 'banner', message: 'Promo', startsAt: day(5), endsAt: day(3) }, 'fin avant le début'],
  [{ kind: 'banner', message: 'Promo', isActive: 'false' }, 'état « false » en texte'],
  [{ kind: 'banner', message: 'Promo', productId: 'pas-un-id' }, 'produit invalide'],
];
for (const [body, label] of bad) {
  r = await call('POST', '/seller/promotions', { token: awa.token, body });
  check(`refusé : ${label} (400)`, r.status === 400, [r.status, msg(r)]);
}
check('rien n’a été créé par les essais refusés', sql(`select count(*) from promotions where store_id = (select id from stores where slug = '${awa.slug}')`) === '0');

r = await call('POST', '/seller/promotions', {
  token: awa.token,
  body: { kind: 'banner', title: 'Ignoré', message: '  −20 %\tsur la\n\nformation  ', productId: paid.id, promoCodeId: awaCode.id, color: 'violet', buttonLabel: '' },
});
const banner1 = r.json;
check('bannière créée et en ligne', r.status === 201 && banner1.state === 'active' && banner1.kind === 'banner', [r.status, r.json]);
check('bannière : texte remis sur une ligne, sans titre ni texte de bouton vide',
  banner1.message === '−20 % sur la formation' && banner1.title === null && banner1.buttonLabel === null, banner1);
check('bannière : produit, code et couleur enregistrés', banner1.product?.id === paid.id && banner1.promoCode?.code === `AWA${RUN}` && banner1.color === 'violet', banner1);
r = await call('POST', '/seller/promotions', {
  token: awa.token,
  body: { kind: 'popup', title: 'Offre de la semaine', message: 'Ligne 1\n\n\n\nLigne 2', productId: paid.id, delaySeconds: 3, buttonLabel: 'J’en profite', color: 'vert' },
});
const popup1 = r.json;
check('popup créée, retours à la ligne gardés (deux au plus)', r.status === 201 && popup1.state === 'active' && popup1.message === 'Ligne 1\n\nLigne 2' && popup1.title === 'Offre de la semaine' && popup1.delaySeconds === 3,
  [r.status, r.json]);
r = await call('POST', '/seller/promotions', { token: pending.token, body: { kind: 'banner', message: 'Bannière du vendeur en attente' } });
check('vendeur en attente : création possible', r.status === 201, [r.status, msg(r)]);

// ── Ce que la boutique affiche ──────────────────────────────────────────
section('Ce que la boutique affiche');
r = await call('GET', `/promotions?store=${awa.slug}`);
check('page de la boutique : bannière et popup', r.status === 200 && r.json.banner?.id === banner1.id && r.json.popup?.id === popup1.id, r.json);
check('mise en cache 1 minute', r.headers.get('cache-control') === 'public, max-age=60', r.headers.get('cache-control'));
const pb = r.json.banner;
check('bannière : message, couleur, lien vers le produit, bouton par défaut « Voir l’offre »',
  pb.message === '−20 % sur la formation' && pb.color === 'violet' && pb.href === `/produits/${paid.slug}` && pb.buttonLabel === 'Voir l’offre' && pb.title === null && pb.imageUrl === null, pb);
check('bannière : code promo et réduction', pb.promoCode?.code === `AWA${RUN}` && pb.promoCode?.label === '−20 %', pb.promoCode);
const pp = r.json.popup;
check('popup : titre, délai, bouton, image du produit', pp.title === 'Offre de la semaine' && pp.delaySeconds === 3 && pp.buttonLabel === 'J’en profite' && /^http/.test(pp.imageUrl ?? ''), pp);
check('rien d’interne dans la réponse (ni état, ni compteurs, ni boutique)', !('clicks' in pb) && !('state' in pb) && !('storeId' in pb) && !('disabledByAdmin' in pb), Object.keys(pb));
r = await call('GET', `/promotions?product=${paid.slug}`);
check('fiche du produit : mêmes bannière et popup', r.json.banner?.id === banner1.id && r.json.popup?.id === popup1.id, r.json);
r = await call('GET', `/promotions?product=${draft.slug}`);
check('fiche d’un produit hors ligne : rien', r.json.banner === null && r.json.popup === null, r.json);
r = await call('GET', `/promotions?product=${bobProduct.slug}`);
check('fiche d’un produit de Bob : pas les annonces d’Awa', r.json.banner === null && r.json.popup === null, r.json);
r = await call('GET', `/promotions?store=${pending.slug}`);
check('boutique d’un vendeur en attente : rien', r.json.banner === null && r.json.popup === null, r.json);
r = await call('GET', '/promotions');
check('accueil : pas les annonces des vendeurs', r.json.banner === null && r.json.popup === null, r.json);
r = await call('GET', '/promotions?store=Pas%20valide');
check('adresse de boutique invalide : 400', r.status === 400, r.status);

// Code promo : seulement s'il marche encore.
await call('PATCH', `/seller/promo-codes/${awaCode.id}`, { token: awa.token, body: { isActive: false } });
r = await call('GET', `/promotions?store=${awa.slug}`);
check('code désactivé : la bannière reste, sans le code', r.json.banner?.id === banner1.id && r.json.banner.promoCode === null, r.json.banner);
await call('PATCH', `/seller/promo-codes/${awaCode.id}`, { token: awa.token, body: { isActive: true } });
sql(`update promo_codes set expires_at = now() - interval '1 minute' where id = '${awaCode.id}'`);
r = await call('GET', `/promotions?store=${awa.slug}`);
check('code expiré : pas affiché', r.json.banner?.promoCode === null, r.json.banner?.promoCode);
sql(`update promo_codes set expires_at = null, max_uses = 1 where id = '${awaCode.id}'`);
sql(`insert into orders (id, order_number, buyer_email, buyer_name, total_amount, status, promo_code_id, created_at, updated_at) values (gen_random_uuid(), 'BS-EPUISE-${RUN}', 'epuise.${run}@test.local', 'Client', 2000, 'paid', '${awaCode.id}', now(), now())`);
r = await call('GET', `/promotions?store=${awa.slug}`);
check('code épuisé : pas affiché', r.json.banner?.promoCode === null, r.json.banner?.promoCode);
sql(`update promo_codes set max_uses = null where id = '${awaCode.id}'`);
r = await call('GET', `/promotions?store=${awa.slug}`);
check('code de nouveau utilisable : affiché', r.json.banner?.promoCode?.code === `AWA${RUN}`, r.json.banner?.promoCode);

// Produit retiré de la vente : le bouton mène à la boutique.
sql(`update products set is_active = false where id = '${paid.id}'`);
r = await call('GET', `/promotions?store=${awa.slug}`);
check('produit retiré : bouton vers la boutique, « Voir la boutique », logo à la place de la couverture',
  r.json.banner?.href === `/boutique/${awa.slug}` && r.json.banner.buttonLabel === 'Voir la boutique' && r.json.popup?.href === `/boutique/${awa.slug}` && r.json.popup.imageUrl === null,
  r.json);
sql(`update products set is_active = true where id = '${paid.id}'`);

// La plus récente en cours passe devant ; dates et pause.
r = await call('POST', '/seller/promotions', { token: awa.token, body: { kind: 'banner', message: 'Nouvelle bannière plus récente', buttonLabel: 'Découvrir' } });
const banner2 = r.json;
r = await call('GET', `/promotions?store=${awa.slug}`);
check('la plus récente est affichée ; sans produit, le bouton mène à la boutique', r.json.banner?.id === banner2.id && r.json.banner.href === `/boutique/${awa.slug}` && r.json.banner.buttonLabel === 'Découvrir', r.json.banner);
r = await call('GET', '/seller/promotions', { token: awa.token });
let states = Object.fromEntries(r.json.promotions.map((p) => [p.id, p.state]));
check('liste : la plus ancienne « en attente », la popup en ligne', states[banner1.id] === 'waiting' && states[banner2.id] === 'active' && states[popup1.id] === 'active', states);
r = await call('PATCH', `/seller/promotions/${banner2.id}`, { token: awa.token, body: { isActive: false } });
check('mise en pause', r.status === 200 && r.json.state === 'paused', [r.status, r.json?.state]);
r = await call('GET', `/promotions?store=${awa.slug}`);
check('en pause : la précédente revient', r.json.banner?.id === banner1.id, r.json.banner?.id);
r = await call('POST', '/seller/promotions', { token: awa.token, body: { kind: 'banner', message: 'Bannière programmée', startsAt: day(2), endsAt: day(9) } });
const scheduled = r.json;
check('programmée pour plus tard : « Programmée », pas affichée', r.status === 201 && scheduled.state === 'scheduled', [r.status, scheduled]);
r = await call('GET', `/promotions?store=${awa.slug}`);
check('la programmée n’est pas encore affichée', r.json.banner?.id === banner1.id, r.json.banner?.id);
sql(`update promotions set starts_at = now() - interval '1 day', ends_at = now() - interval '1 minute' where id = '${scheduled.id}'`);
r = await call('GET', '/seller/promotions', { token: awa.token });
states = Object.fromEntries(r.json.promotions.map((p) => [p.id, p.state]));
check('date de fin passée : « Terminée »', states[scheduled.id] === 'ended', states);
const endedAt = r.json.promotions.find((x) => x.id === scheduled.id).endsAt;
r = await call('PATCH', `/seller/promotions/${scheduled.id}`, { token: awa.token, body: { message: 'Texte corrigé après la fin', endsAt: endedAt } });
check('annonce terminée : son texte se corrige (même date de fin renvoyée)', r.status === 200 && r.json.message === 'Texte corrigé après la fin' && r.json.state === 'ended', [r.status, msg(r)]);
r = await call('PATCH', `/seller/promotions/${scheduled.id}`, { token: awa.token, body: { endsAt: day(-2) } });
check('annonce terminée : une autre date passée est refusée (400)', r.status === 400 && /déjà passée/.test(msg(r)), [r.status, msg(r)]);
r = await call('PATCH', `/seller/promotions/${banner1.id}`, { token: awa.token, body: { message: 'Bannière modifiée', color: 'rouge', promoCodeId: null, endsAt: day(3) } });
check('modification : message, couleur, code retiré, date de fin', r.status === 200 && r.json.message === 'Bannière modifiée' && r.json.color === 'rouge' && r.json.promoCode === null && !!r.json.endsAt && r.json.product?.id === paid.id,
  [r.status, r.json]);
r = await call('PATCH', `/seller/promotions/${banner1.id}`, { token: awa.token, body: { startsAt: day(4) } });
check('modification : début après la fin déjà enregistrée refusé (400)', r.status === 400 && /après la date de début/.test(msg(r)), [r.status, msg(r)]);
r = await call('PATCH', `/seller/promotions/${banner1.id}`, { token: awa.token, body: { kind: 'popup' } });
check('la sorte ne se change pas (400)', r.status === 400 && sql(`select kind from promotions where id = '${banner1.id}'`) === 'banner', [r.status, msg(r)]);

// ── Compteurs ───────────────────────────────────────────────────────────
section('Compteurs');
r = await call('POST', `/promotions/${banner1.id}/evenement`, { body: { type: 'clic' }, ip: '10.69.1.1' });
check('clic sur le bouton : 204', r.status === 204, r.status);
await call('POST', `/promotions/${banner1.id}/evenement`, { body: { type: 'affichage' }, ip: '10.69.1.1' });
await call('POST', `/promotions/${popup1.id}/evenement`, { body: { type: 'affichage' }, ip: '10.69.1.1' });
await call('POST', `/promotions/${popup1.id}/evenement`, { body: { type: 'clic' }, ip: '10.69.1.1' });
await call('POST', `/promotions/${banner2.id}/evenement`, { body: { type: 'clic' }, ip: '10.69.1.1' });
r = await call('GET', '/seller/promotions', { token: awa.token });
const byId = Object.fromEntries(r.json.promotions.map((p) => [p.id, p]));
check('bannière : 1 clic, pas d’« ouverture » comptée', byId[banner1.id].clicks === 1 && byId[banner1.id].displays === 0, byId[banner1.id]);
check('popup : 1 ouverture, 1 clic', byId[popup1.id].displays === 1 && byId[popup1.id].clicks === 1, byId[popup1.id]);
check('bannière en pause : rien compté', byId[banner2.id].clicks === 0, byId[banner2.id]);
r = await call('POST', `/promotions/${banner1.id}/evenement`, { body: { type: 'vue' }, ip: '10.69.1.1' });
check('événement inconnu : 400', r.status === 400, r.status);
r = await call('POST', '/promotions/00000000-0000-4000-8000-000000000000/evenement', { body: { type: 'clic' }, ip: '10.69.1.1' });
check('annonce inconnue : 204 sans rien compter', r.status === 204, r.status);
let limited = 0;
for (let i = 0; i < 31; i++) {
  r = await call('POST', `/promotions/${banner1.id}/evenement`, { body: { type: 'clic' }, ip: '10.69.1.2' });
  if (r.status === 429) limited++;
}
check('30 événements par minute et par visiteur au plus (le 31e refusé)', limited === 1, limited);

// ── Cloisonnement ───────────────────────────────────────────────────────
section('Cloisonnement entre boutiques');
r = await call('GET', '/seller/promotions', { token: bob.token });
check('Bob ne voit pas les annonces d’Awa', r.status === 200 && r.json.promotions.length === 0, r.json.promotions?.length);
r = await call('PATCH', `/seller/promotions/${banner1.id}`, { token: bob.token, body: { message: 'Piratage' } });
check('Bob ne peut pas modifier une annonce d’Awa (404)', r.status === 404, r.status);
r = await call('DELETE', `/seller/promotions/${banner1.id}`, { token: bob.token });
check('Bob ne peut pas la supprimer (404)', r.status === 404, r.status);
r = await call('PATCH', `/seller/promotions/${banner1.id}`, { token: awa.token, body: { productId: bobProduct.id } });
check('Awa ne peut pas mettre en avant un produit de Bob (400)', r.status === 400, r.status);
check('annonce d’Awa intacte', sql(`select message from promotions where id = '${banner1.id}'`) === 'Bannière modifiée');

// ── BlackStore (admin) ──────────────────────────────────────────────────
section('Bannières et popups de BlackStore');
r = await call('GET', '/admin/promotions', { token: admin });
check('liste de BlackStore : ses produits et ses codes seulement',
  r.status === 200 && r.json.owner === 'BlackStore' && r.json.products.some((p) => p.id === bs.id) && !r.json.products.some((p) => p.id === paid.id) &&
  r.json.promoCodes.some((c) => c.id === bsCode.id) && !r.json.promoCodes.some((c) => c.id === awaCode.id), [r.status, r.json.owner]);
r = await call('POST', '/admin/promotions', { token: admin, body: { kind: 'banner', message: 'Annonce BlackStore sans produit', promoCodeId: bsCode.id } });
const bsBanner = r.json;
check('bannière BlackStore créée', r.status === 201 && bsBanner.state === 'active', [r.status, r.json]);
r = await call('POST', '/admin/promotions', { token: admin, body: { kind: 'banner', message: 'Promo', productId: paid.id } });
check('BlackStore ne peut pas mettre en avant un produit de vendeur (400)', r.status === 400, r.status);
r = await call('GET', '/promotions');
check('accueil : bannière BlackStore, sans bouton (aucun produit), avec son code', r.json.banner?.id === bsBanner.id && r.json.banner.href === null && r.json.banner.buttonLabel === null && r.json.banner.promoCode?.code === `BS${RUN}`, r.json.banner);
r = await call('GET', `/promotions?product=${bs.slug}`);
check('fiche d’un produit BlackStore : bannière BlackStore', r.json.banner?.id === bsBanner.id, r.json.banner?.id);
r = await call('GET', `/promotions?store=${awa.slug}`);
check('boutique d’Awa : pas la bannière de BlackStore', r.json.banner?.id === banner1.id, r.json.banner?.id);
r = await call('PATCH', `/admin/promotions/${bsBanner.id}`, { token: admin, body: { productId: bs.id, buttonLabel: 'Voir le logiciel' } });
r = await call('GET', '/promotions');
check('avec un produit : bouton vers sa fiche', r.json.banner?.href === `/produits/${bs.slug}` && r.json.banner.buttonLabel === 'Voir le logiciel', r.json.banner);
r = await call('GET', '/admin/promotions', { token: awa.token });
check('un vendeur n’accède pas à l’admin (401)', r.status === 401, r.status);
r = await call('PATCH', `/admin/promotions/${banner1.id}`, { token: admin, body: { message: 'Par l’admin' } });
check('l’admin ne modifie pas une annonce de vendeur comme la sienne (404)', r.status === 404, r.status);

// ── Retrait par l'admin ─────────────────────────────────────────────────
section("Retrait par l'admin");
r = await call('GET', '/admin/promotions/vendeurs', { token: admin });
const listed = r.json.find((p) => p.id === banner1.id);
check('l’admin voit les annonces des vendeurs, avec la boutique', r.status === 200 && listed?.store?.slug === awa.slug && !r.json.some((p) => p.id === bsBanner.id), listed);
check('pas les annonces de BlackStore dans cette liste', !r.json.some((p) => p.store === null));
r = await call('PATCH', `/admin/promotions/vendeurs/${banner1.id}`, { token: admin, body: { disabledByAdmin: true } });
check('retirée par l’admin', r.status === 200 && r.json.state === 'removed' && r.json.disabledByAdmin === true, [r.status, r.json?.state]);
r = await call('GET', `/promotions?store=${awa.slug}`);
check('retirée : plus affichée', r.json.banner === null && r.json.popup?.id === popup1.id, r.json);
r = await call('POST', `/promotions/${banner1.id}/evenement`, { body: { type: 'clic' }, ip: '10.69.1.3' });
check('retirée : clic non compté', sql(`select clicks from promotions where id = '${banner1.id}'`) === String(byId[banner1.id].clicks + 30), sql(`select clicks from promotions where id = '${banner1.id}'`));
r = await call('GET', '/seller/promotions', { token: awa.token });
check('le vendeur voit « Retirée par BlackStore »', r.json.promotions.find((p) => p.id === banner1.id)?.state === 'removed');
r = await call('PATCH', `/seller/promotions/${banner1.id}`, { token: awa.token, body: { isActive: true } });
check('le vendeur ne peut pas la réafficher (409)', r.status === 409 && /retirée par BlackStore/.test(msg(r)), [r.status, msg(r)]);
r = await call('PATCH', `/admin/promotions/vendeurs/${bsBanner.id}`, { token: admin, body: { disabledByAdmin: true } });
check('ce n’est pas une annonce de vendeur : 404', r.status === 404, r.status);
r = await call('PATCH', `/admin/promotions/vendeurs/${banner1.id}`, { token: admin, body: { disabledByAdmin: 'oui' } });
check('valeur invalide : 400', r.status === 400, r.status);
r = await call('PATCH', `/admin/promotions/vendeurs/${banner1.id}`, { token: admin, body: { disabledByAdmin: false } });
r = await call('GET', `/promotions?store=${awa.slug}`);
check('rétablie : de nouveau affichée', r.json.banner?.id === banner1.id, r.json.banner?.id);
r = await call('PATCH', `/admin/promotions/vendeurs/${banner1.id}`, { token: bob.token, body: { disabledByAdmin: true } });
check('un vendeur ne peut pas retirer l’annonce d’un autre (401)', r.status === 401, r.status);

// ── Pages de la boutique ────────────────────────────────────────────────
section('Pages de la boutique');
await call('PATCH', `/seller/promotions/${banner1.id}`, { token: awa.token, body: { message: '<script>alert(1)</script> −20 % ce week-end', promoCodeId: awaCode.id } });
let p = await page(`/boutique/${awa.slug}`);
check('page de la boutique : bannière affichée par le serveur, avec bouton et code', p.status === 200 && p.html.includes('data-promotion="banner"') && p.html.includes(`href="/produits/${paid.slug}"`) && p.html.includes(`AWA${RUN}`),
  p.status);
check('le texte du vendeur n’est jamais du HTML', p.html.includes('&lt;script&gt;alert(1)&lt;/script&gt; −20 % ce week-end') && !p.html.includes('<script>alert(1)'));
check('popup absente du HTML (elle s’ouvre après son délai)', !p.html.includes('data-promotion="popup"'));
p = await page(`/produits/${paid.slug}`);
check('fiche du produit : bannière de la boutique', p.html.includes('data-promotion="banner"') && p.html.includes('−20 % ce week-end'));
p = await page(`/produits/${bs.slug}`);
check('fiche d’un produit BlackStore : bannière BlackStore, pas celle d’Awa', p.html.includes('Annonce BlackStore sans produit') && !p.html.includes('−20 % ce week-end'));
p = await page(`/produits/${bobProduct.slug}`);
check('fiche d’un produit de Bob : aucune bannière', p.status === 200 && !p.html.includes('data-promotion='));
p = await page(`/integrer/produit/${paid.slug}`);
check('widget d’achat : aucune bannière', p.status === 200 && !p.html.includes('data-promotion='));
p = await page('/panier');
check('panier : aucune bannière', !p.html.includes('data-promotion='));

// ── Limites et suppression ──────────────────────────────────────────────
section('Limites et suppression');
const tmpCode = (await call('POST', '/seller/promo-codes', { token: bob.token, body: { code: `TMP${RUN}`, discountType: 'percent', value: 5 } })).json;
r = await call('POST', '/seller/promotions', { token: bob.token, body: { kind: 'popup', message: 'Avec un code qui va disparaître', promoCodeId: tmpCode.id } });
const withTmp = r.json;
await call('DELETE', `/seller/promo-codes/${tmpCode.id}`, { token: bob.token });
r = await call('GET', '/seller/promotions', { token: bob.token });
check('code promo supprimé : l’annonce reste, sans code', r.json.promotions.find((x) => x.id === withTmp.id)?.promoCode === null);
let created = 1;
for (; created < 20; created++) {
  r = await call('POST', '/seller/promotions', { token: bob.token, body: { kind: 'banner', message: `Bannière ${created}` } });
  if (r.status !== 201) break;
}
r = await call('POST', '/seller/promotions', { token: bob.token, body: { kind: 'banner', message: 'Une de trop' } });
check('20 annonces au plus par boutique (la 21e refusée)', created === 20 && r.status === 409 && /20 bannières et popups/.test(msg(r)), [created, r.status, msg(r)]);
r = await call('DELETE', `/seller/promotions/${withTmp.id}`, { token: bob.token });
check('suppression', r.status === 200 && sql(`select count(*) from promotions where id = '${withTmp.id}'`) === '0', r.status);
r = await call('POST', '/seller/promotions', { token: bob.token, body: { kind: 'banner', message: 'De nouveau possible' } });
check('après une suppression, une nouvelle est possible', r.status === 201, r.status);
r = await call('DELETE', `/admin/promotions/${bsBanner.id}`, { token: admin });
r = await call('GET', '/promotions');
check('bannière BlackStore supprimée : plus rien sur l’accueil', r.json.banner === null, r.json.banner);

console.log(`\n${ok} vérifications réussies, ${ko} échouées`);
process.exit(ko ? 1 : 0);
