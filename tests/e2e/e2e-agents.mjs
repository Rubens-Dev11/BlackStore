// Essais de bout en bout : accès réservé aux agents de BlackStore (n8n), « agents/v1 ».
// Clés (séparées de celles des boutiques), état de la place de marché sans donnée de contact, étapes des vendeurs
// et e-mails d'accompagnement (une seule fois), signes à vérifier, validations transmises par l'administrateur,
// brouillons de produits (dépôt, mise en vente, suppression), limites.
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… node e2e-agents.mjs
import { execSync } from 'child_process';
import { createRequire } from 'module';
import { payOrder } from './saspay-pay.mjs';

const require = createRequire(import.meta.url);
const rules = require('../../apps/api/dist/src/modules/agents/agent-rules.js');
const API = 'http://localhost:3100';
const run = Date.now().toString(36);
let ok = 0;
let ko = 0;
const check = (label, condition, detail) => {
  condition ? ok++ : ko++;
  console.log(`  ${condition ? '✓' : '✗'} ${label}${condition ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)?.slice(0, 600)}`}`);
};
const section = (title) => console.log(`\n${title}`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sql = (query) =>
  execSync(`docker exec -e PGPASSWORD=${process.env.BS_PG_PASS} bs-test-postgres psql -U bstest -d bstest -tAc "${query.replace(/"/g, '\\"')}"`, {
    encoding: 'utf8',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  }).trim();
let ipCount = 0;
async function call(method, path, { body, token, form } = {}) {
  const headers = { 'X-Real-IP': `10.77.${Math.floor(ipCount / 250)}.${(ipCount++ % 250) + 1}` };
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
  return { status: res.status, json, text };
}
const msg = (r) => (Array.isArray(r.json?.message) ? r.json.message.join(' | ') : r.json?.message) ?? '';
const decodeQP = (s) => Buffer.from(s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
async function mails(email) {
  const data = await (await fetch(`http://localhost:8028/api/v2/search?kind=to&query=${encodeURIComponent(email)}`)).json();
  return data.items.map((m) => decodeQP(m.Content.Body).replace(/&#39;/g, "'"));
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const fileForm = (name, content, type) => {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  return form;
};

// ── Règles (code compilé) ──────────────────────────────────────────────
section('Règles');
check('minuit au Cameroun', rules.startOfDayInDouala(new Date('2026-12-26T23:30:00Z')).toISOString() === '2026-12-26T23:00:00.000Z' && rules.startOfDayInDouala(new Date('2026-12-26T22:59:00Z')).toISOString() === '2026-12-25T23:00:00.000Z');
const approvedAt = new Date('2026-12-01T10:00:00Z');
const at = (d) => new Date(`2026-12-${d}T10:00:00Z`);
check('étape : sans boutique, depuis la validation', JSON.stringify(rules.sellerStep({ approvedAt, store: null })) === JSON.stringify({ step: 'sans_boutique', since: approvedAt }));
check('étape : sans produit, depuis la création de la boutique', rules.sellerStep({ approvedAt, store: { createdAt: at('05'), products: [] } }).since.getTime() === at('05').getTime());
check('étape : boutique créée avant la validation du compte', rules.sellerStep({ approvedAt, store: { createdAt: new Date('2026-11-20'), products: [] } }).since.getTime() === approvedAt.getTime());
check('étape : produit à finir', rules.sellerStep({ approvedAt, store: { createdAt: at('05'), products: [{ reviewStatus: 'draft', updatedAt: at('08') }, { reviewStatus: 'rejected', updatedAt: at('10') }] } }).step === 'produit_a_finir');
check('étape : rien à relancer dès qu’un produit est soumis ou en vente', ['pending', 'approved'].every((s) => rules.sellerStep({ approvedAt, store: { createdAt: at('05'), products: [{ reviewStatus: s, updatedAt: at('08') }] } }) === null));
const LONG = 'Un guide pratique pour tenir ses comptes simplement, avec des exemples et des tableaux à remplir chaque jour.';
const warn = (p) => rules.productWarnings({ name: 'Guide', shortDescription: null, description: LONG, price: 2000, hasCover: true, sameFileAs: null, sameNameAs: null, ...p });
check('produit ordinaire : aucun signe', warn({}).length === 0 && warn({ name: 'Guide pour gagner du temps avec Excel' }).length === 0, [warn({}), warn({ name: 'Guide pour gagner du temps avec Excel' })]);
check('piratage repéré', /piratée/.test(warn({ name: 'Jeux APK MOD débloqué' }).join()));
check('accès à un logiciel d’un autre éditeur repéré', /autre éditeur/.test(warn({ name: 'Canva Pro à vie' }).join()));
check('promesse de gains repérée', /gains/.test(warn({ description: `${LONG} Gagnez 50 000 FCFA par jour.` }).join()));
check('espionnage et guérison repérés', /espionnage/.test(warn({ name: 'Lire tous les messages de votre conjoint' }).join()) && /guérison/i.test(warn({ description: `${LONG} Guérit définitivement le diabète.` }).join()));
check('même fichier, même nom, description courte, sans image, gratuit', warn({ sameFileAs: 'A', sameNameAs: 'B', description: '<p>Court</p>', hasCover: false, price: 0 }).length === 5);

// ── Clés ───────────────────────────────────────────────────────────────
section('Clés');
const admin = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
check('connexion admin', !!admin);
sql(`delete from api_keys where store_id is null`);
let r = await call('POST', '/admin/integrations/cles-api', { token: admin, body: { name: 'n8n agents', scope: 'agents' } });
const key = r.json.key;
check('clé des agents créée par l’admin', r.status === 201 && /^bs_/.test(key) && r.json.scope === 'agents', [r.status, r.json]);
const storeKey = (await call('POST', '/admin/integrations/cles-api', { token: admin, body: { name: 'Tableur' } })).json;
check('sans précision, une clé reste une clé de boutique', storeKey.scope === 'store', storeKey);
r = await call('POST', '/admin/integrations/cles-api', { token: admin, body: { name: 'Pirate', scope: 'tout' } });
check('type de clé inconnu refusé', r.status === 400, [r.status, msg(r)]);
check('agents/v1 : sans clé, avec une clé de boutique, l’accès admin ou n’importe quoi, refusé', (await Promise.all([undefined, storeKey.key, admin, 'bs_faux', `${key}x`].map((token) => call('GET', '/agents/v1/etat', { token })))).every((x) => x.status === 401));
check('public/v1 et admin : la clé des agents est refusée', (await call('GET', '/public/v1/sales', { token: key })).status === 401 && (await call('GET', '/admin/sellers', { token: key })).status === 401 && (await call('GET', '/admin/wallet/summary', { token: key })).status === 401);
r = await call('GET', '/admin/integrations', { token: admin });
check('la liste de l’admin montre le type, jamais la clé', r.json.apiKeys.find((k) => k.name === 'n8n agents')?.scope === 'agents' && !r.text.includes(key));

const etat = async () => (await call('GET', '/agents/v1/etat', { token: key })).json;
const act = (method, path, more) => call(method, `/agents/v1${path}`, { token: key, ...more });

// ── Vendeurs ───────────────────────────────────────────────────────────
section('Vendeurs');
const email = `vendeur.agents.${run}@test.local`;
const phone = '677118822';
await call('POST', '/seller/auth/register', { body: { firstName: 'Solange', lastName: 'Confidentielle', email, phone, password: 'vendeur2026', acceptTerms: true } });
await wait(800);
const sellerId = sql(`select id from sellers where email = '${email}'`);
let e = await etat();
check('vendeuse en attente visible, adresse non confirmée', e.vendeurs.aValider.some((s) => s.id === sellerId && s.prenom === 'Solange' && s.emailConfirme === false), e.vendeurs?.aValider);
r = await act('POST', `/vendeurs/${sellerId}/valider`);
check('validation refusée tant que l’adresse n’est pas confirmée', r.status === 409 && /confirmé/.test(msg(r)), [r.status, msg(r)]);
const verifyToken = (await mails(email)).map((m) => m.match(/token=([a-f0-9]{64})/)?.[1]).find(Boolean);
await call('POST', '/seller/auth/verify-email', { body: { token: verifyToken } });
r = await act('POST', `/vendeurs/${sellerId}/message`, { body: { kind: 'sans_boutique' } });
check('pas d’e-mail d’accompagnement avant la validation', r.status === 404, [r.status, msg(r)]);
r = await act('POST', `/vendeurs/${sellerId}/valider`);
check('vendeuse validée par la clé des agents', r.status === 200 && sql(`select status from sellers where id = '${sellerId}'`) === 'approved', [r.status, msg(r)]);
await wait(500);
check('elle reçoit l’e-mail de validation habituel', (await mails(email)).some((m) => m.includes('compte vendeur BlackStore est validé')));
check('seconde validation refusée', (await act('POST', `/vendeurs/${sellerId}/valider`)).status === 409);
check('vendeur inconnu : 404, identifiant invalide : 400', (await act('POST', '/vendeurs/00000000-0000-4000-8000-000000000000/valider')).status === 404 && (await act('POST', '/vendeurs/abc/valider')).status === 400);

const seller = (await call('POST', '/seller/auth/login', { body: { email, password: 'vendeur2026' } })).json.accessToken;
const follow = async () => (await etat()).vendeurs.aAccompagner.find((s) => s.id === sellerId);
check('à accompagner : sans boutique', (await follow())?.etape === 'sans_boutique');
r = await act('POST', `/vendeurs/${sellerId}/message`, { body: { kind: 'sans_produit' } });
check('sujet d’une autre étape refusé', r.status === 409 && /étape/.test(msg(r)), [r.status, msg(r)]);
check('sujet inconnu refusé', (await act('POST', `/vendeurs/${sellerId}/message`, { body: { kind: 'promo' } })).status === 400);
r = await act('POST', `/vendeurs/${sellerId}/message`, { body: { kind: 'sans_boutique' } });
await wait(600);
check('e-mail « votre boutique » envoyé', r.status === 200 && (await mails(email)).filter((m) => m.includes('boutique n’est pas encore créée')).length === 1, [r.status, msg(r)]);
const twice = await Promise.all([1, 2, 3].map(() => act('POST', `/vendeurs/${sellerId}/message`, { body: { kind: 'sans_boutique' } })));
await wait(500);
check('jamais deux fois, même en parallèle', twice.every((x) => x.status === 409) && (await mails(email)).filter((m) => m.includes('boutique n’est pas encore créée')).length === 1, twice.map((x) => x.status));
check('l’état garde la trace du message', (await follow()).messagesEnvoyes.join() === 'sans_boutique');
await call('PUT', '/seller/store', { token: seller, body: { name: `Solange ${run}`, slug: `solange-${run}` } });
check('après la boutique : sans produit', (await follow())?.etape === 'sans_produit');

// ── Produits des vendeurs ──────────────────────────────────────────────
section('Produits des vendeurs');
const categories = (await call('GET', '/categories')).json;
const secret = `Description confidentielle ${run}`;
const product = (await call('POST', '/seller/products', { token: seller, body: { name: `Canva Pro à vie ${run}`, price: 1500, categoryId: categories[0].id, description: secret } })).json;
check('brouillon commencé : produit à finir', (await follow())?.etape === 'produit_a_finir');
check('un brouillon de vendeur n’est pas proposé à la validation', !(await etat()).produits.aValider.some((p) => p.id === product.id));
await call('POST', `/seller/products/${product.id}/cover`, { token: seller, form: fileForm('c.png', PNG, 'image/png') });
await call('POST', `/seller/products/${product.id}/file`, { token: seller, form: fileForm('acces.zip', `PK-acces-${run}`, 'application/zip') });
for (let i = 0; i < 40 && (await call('GET', `/seller/products/${product.id}`, { token: seller })).json.scanStatus !== 'clean'; i++) await wait(250);
await call('POST', `/seller/products/${product.id}/submit`, { token: seller, body: { certifyRights: true } });
e = await etat();
const pending = e.produits.aValider.find((p) => p.id === product.id);
check('produit soumis visible, analysé, avec ses signes à vérifier', pending?.antivirus === 'clean' && pending.prix === 1500 && pending.aVerifier.some((w) => /autre éditeur/.test(w)) && pending.aVerifier.some((w) => /courte/.test(w)), pending);
check('la vendeuse n’est plus à relancer', !(await follow()));
r = await act('POST', `/produits-vendeurs/${product.id}/valider`);
check('produit validé par la clé des agents', r.status === 200 && sql(`select review_status::text || is_active::text from products where id = '${product.id}'`) === 'approvedtrue', [r.status, msg(r)]);
check('seconde validation refusée', (await act('POST', `/produits-vendeurs/${product.id}/valider`)).status === 409);
e = await etat();
check('il devient une nouveauté à faire connaître', e.produits.nouveaux.some((p) => p.id === product.id && /\/produits\/canva-pro/.test(p.adresse) && p.boutique === `Solange ${run}`), e.produits.nouveaux?.[0]);

// ── Brouillons de Forge ────────────────────────────────────────────────
section('Brouillons de Forge');
const slug = categories[0].slug;
const draftBody = { name: `Carnet d’essai ${run}`, shortDescription: 'Un carnet simple pour les essais des agents.', description: `${LONG}\n\n<script>alert(1)</script> Deuxième paragraphe.`, price: 2900, category: slug, tags: ['essai'] };
for (const [label, more] of Object.entries({
  'prix sous 200 FCFA': { price: 150 },
  'description trop courte': { description: 'Court.' },
  'catégorie inconnue': { category: 'inconnue-xyz' },
  'champ non prévu (mise en vente directe)': { isActive: true },
})) {
  r = await act('POST', '/produits', { body: { ...draftBody, ...more } });
  check(`refusé : ${label}`, r.status === 400, [r.status, msg(r)]);
}
r = await act('POST', '/produits', { body: draftBody });
const draft = r.json;
check('brouillon déposé', r.status === 201 && /\/produits\/carnet-d-essai/.test(draft.adresse), [r.status, r.json]);
const draftSlug = draft.adresse.split('/').pop();
check('invisible sur le site', (await call('GET', `/products/${draftSlug}`)).status === 404);
const html = sql(`select description from products where id = '${draft.id}'`);
check('texte échappé, deux paragraphes', html.includes('&lt;script&gt;') && !html.includes('<script>') && (html.match(/<p>/g) ?? []).length === 2, html);
r = await act('POST', `/produits/${draft.id}/mettre-en-vente`);
check('pas de mise en vente sans fichier', r.status === 409 && /fichier/.test(msg(r)), [r.status, msg(r)]);
check('format de fichier refusé (.html)', (await act('POST', `/produits/${draft.id}/fichier`, { form: fileForm('page.html', '<b>x</b>', 'text/html') })).status === 400);
r = await act('POST', `/produits/${draft.id}/fichier`, { form: fileForm('Carnet d’été.xlsx', `PK-carnet-${run}`, 'application/octet-stream') });
check('fichier déposé', r.status === 200 && /\.xlsx$/.test(r.json.fichier), [r.status, r.json]);
r = await act('POST', `/produits/${draft.id}/mettre-en-vente`);
check('pas de mise en vente sans couverture', r.status === 409 && /couverture/.test(msg(r)), [r.status, msg(r)]);
check('une fausse image est refusée', (await act('POST', `/produits/${draft.id}/couverture`, { form: fileForm('c.png', 'pas une image', 'image/png') })).status === 400);
check('couverture déposée', (await act('POST', `/produits/${draft.id}/couverture`, { form: fileForm('c.png', PNG, 'image/png') })).status === 200);
check('l’état liste le brouillon complet', (await etat()).produits.brouillonsAgents.some((p) => p.id === draft.id && p.fichier && p.couverture));
check('un agent ne touche pas aux produits des vendeurs ni à ceux de l’admin', (await act('POST', `/produits/${product.id}/fichier`, { form: fileForm('x.pdf', 'x', 'application/pdf') })).status === 404 && (await act('DELETE', `/produits/${product.id}`)).status === 404 && (await act('POST', `/produits/${sql("select id from products where store_id is null and agent_draft = false limit 1")}/mettre-en-vente`)).status === 404);
r = await act('POST', `/produits/${draft.id}/mettre-en-vente`);
check('mis en vente', r.status === 200 && r.json.enVente === true && (await call('GET', `/products/${draftSlug}`)).status === 200, [r.status, r.json]);
check('ensuite, les agents ne peuvent plus le modifier ni le supprimer', (await act('POST', `/produits/${draft.id}/fichier`, { form: fileForm('y.pdf', 'y', 'application/pdf') })).status === 404 && (await act('DELETE', `/produits/${draft.id}`)).status === 404);

const second = (await act('POST', '/produits', { body: { ...draftBody, name: `Refusé ${run}` } })).json;
await act('POST', `/produits/${second.id}/fichier`, { form: fileForm('r.pdf', '%PDF-1.4 essai', 'application/pdf') });
r = await act('DELETE', `/produits/${second.id}`);
check('brouillon refusé supprimé', r.status === 200 && sql(`select count(*) from products where id = '${second.id}'`) === '0', [r.status, r.json]);
const third = (await act('POST', '/produits', { body: { ...draftBody, name: `Repris ${run}` } })).json;
await call('PATCH', `/products/${third.id}`, { token: admin, body: { isActive: true } });
await call('PATCH', `/products/${third.id}`, { token: admin, body: { isActive: false } });
check('un brouillon repris par l’admin échappe aux agents', (await act('DELETE', `/produits/${third.id}`)).status === 404 && sql(`select agent_draft from products where id = '${third.id}'`) === 'f');
const many = [];
for (let i = 0; i < 11; i++) many.push((await act('POST', '/produits', { body: { ...draftBody, name: `Série ${i} ${run}` } })).status);
check('10 brouillons au plus', many.slice(0, 10).every((s) => s === 201) && many[10] === 409, many);
sql(`delete from products where agent_draft = true`);

// ── Clients et argent ──────────────────────────────────────────────────
section('Clients et argent');
const before = (await etat()).finance;
const buyer = `client.agents.${run}@test.local`;
const order = (await call('POST', '/orders', { body: { customerName: 'Blaise Discret', customerEmail: buyer, customerPhone: '699331144', items: [{ productId: product.id, quantity: 1 }], acceptTerms: true } })).json;
const paid = await payOrder(call, order).catch((error) => error.message);
await wait(500);
check('vente payée', sql(`select status from orders where id = '${order.id}'`) === 'paid', paid);
sql(`update orders set paid_at = now() - interval '1 day' where id = '${order.id}'`);
const after = (await etat()).finance;
check('comptée hier et cette semaine', after.hier.ventes === before.hier.ventes + 1 && after.hier.montant === before.hier.montant + 1500 && after.semaine.ventes === before.semaine.ventes + 1, [before, after]);
check('argent dû aux vendeurs : 90 % de la vente', after.duAuxVendeurs === before.duAuxVendeurs + 1350, [before.duAuxVendeurs, after.duAuxVendeurs]);
await call('POST', '/contact', { body: { topic: 'refund', name: 'Blaise Discret', email: buyer, orderNumber: order.orderNumber, message: `Message privé ${run} : je n’arrive pas à ouvrir le fichier, pouvez-vous m’aider ?` } });
await call('POST', '/reports', { body: { productId: product.id, reason: 'piracy', details: `Détail privé ${run}`, email: buyer } });
r = await act('GET', '/etat');
check('message du client signalé par son sujet seulement', r.json.clients.messages.some((m) => m.sujet === 'refund' && m.avecCommande === true), r.json.clients.messages);
check('signalement visible avec son motif', r.json.signalements.some((s) => s.motif === 'piracy' && s.produit.startsWith('Canva Pro')), r.json.signalements);
const leaks = [email, buyer, phone, '237677118822', '699331144', 'Confidentielle', 'Blaise', `Message privé ${run}`, `Détail privé ${run}`, order.orderNumber, 'fileHash', 'filePath', '@test.local'].filter((s) => r.text.includes(s));
check('aucune donnée de contact, aucun message ni numéro de commande', leaks.length === 0, leaks);
check('envoi automatique des retraits indiqué', ['actif', 'arrete', 'en_pause'].includes(r.json.finance.envoiAutomatique));
check('catégories fournies à Forge', r.json.categories.some((c) => c.slug === slug));

section('Fin');
await call('DELETE', `/admin/integrations/cles-api/${(await call('GET', '/admin/integrations', { token: admin })).json.apiKeys.find((k) => k.name === 'n8n agents').id}`, { token: admin });
check('clé supprimée : accès coupé tout de suite', (await act('GET', '/etat')).status === 401);
sql(`delete from api_keys where store_id is null`);

console.log(`\nRésultat : ${ok} vérifications réussies, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
