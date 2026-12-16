// Essais de bout en bout de la page de remerciement par produit : réglage par le vendeur et par l'admin (règles
// du message et du bouton), rien de visible avant le paiement (réponse de commande, fiche produit, commande en
// attente), message et bouton après le paiement (page de confirmation, « Mes achats », e-mail des liens), plus
// rien après un remboursement, contrôle par l'admin et texte des conditions vendeurs.
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… [STOREFRONT=http://localhost:3001] node e2e-thankyou.mjs
import { execSync } from 'child_process';
import { payOrder } from './saspay-pay.mjs';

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
async function call(method, path, { body, token, form, ip } = {}) {
  const headers = { 'X-Real-IP': ip ?? `10.83.0.${++ipCount % 250}` };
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
const decodeHeader = (h) => h.replace(/=\?UTF-8\?Q\?(.*?)\?=\s*/gi, (_, q) => decodeQP(q.replace(/_/g, ' ')));
async function mails(email) {
  const data = await (await fetch(`http://localhost:8028/api/v2/search?kind=to&query=${encodeURIComponent(email)}`)).json();
  return data.items.map((m) => ({ subject: decodeHeader(m.Content.Headers.Subject[0]), body: decodeQP(m.Content.Body) }));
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

const sellerEmail = `vendeur.merci.${run}@test.local`;
await call('POST', '/seller/auth/register', { body: { firstName: 'Clarisse', lastName: 'Merci', email: sellerEmail, phone: '677004455', password: 'vendeur2026', acceptTerms: true } });
await wait(800);
const verifyToken = (await mails(sellerEmail)).map((m) => m.body.match(/token=([a-f0-9]{64})/)?.[1]).find(Boolean);
await call('POST', '/seller/auth/verify-email', { body: { token: verifyToken } });
const seller = (await call('POST', '/seller/auth/login', { body: { email: sellerEmail, password: 'vendeur2026' } })).json.accessToken;
const sellerId = (await call('GET', '/seller/me', { token: seller })).json.id;
await call('PATCH', `/admin/sellers/${sellerId}/status`, { token: admin, body: { status: 'approved' } });
const storeName = `Clarisse Formations ${run}`;
await call('PUT', '/seller/store', { token: seller, body: { name: storeName, slug: `clarisse-${run}` } });
check('vendeuse validée avec sa boutique', !!seller && sql(`select status from sellers where id = '${sellerId}'`) === 'approved');

// ── Réglage par le vendeur ─────────────────────────────────────────────
section('Réglage par le vendeur');
const MESSAGE = `Merci <b>beaucoup</b> !\n\n1. Téléchargez le guide.\n2. Rejoignez le groupe ${run}.`;
const GROUP = `https://chat.whatsapp.com/Groupe${run}`;
const LABEL = 'Rejoindre le groupe WhatsApp';
let r = await call('POST', '/seller/products', {
  token: seller,
  body: { name: `Formation Excel ${run}`, price: 2500, categoryId, description: 'Une formation pour tester la page de remerciement.', thankYouMessage: MESSAGE, thankYouButtonLabel: LABEL, thankYouButtonUrl: GROUP },
});
const productId = r.json.id;
check('brouillon créé avec message et bouton', r.status === 201 && r.json.thankYouMessage === MESSAGE && r.json.thankYouButtonLabel === LABEL && r.json.thankYouButtonUrl === GROUP, [r.status, r.json]);
check('enregistré en base, retours à la ligne gardés', sql(`select thank_you_message from products where id = '${productId}'`).includes('\n\n1. Téléchargez'));

const patch = (body) => call('PATCH', `/seller/products/${productId}`, { token: seller, body });
r = await patch({ thankYouButtonUrl: 'http://exemple.cm/groupe' });
check('lien en http:// refusé', r.status === 400 && /https:\/\//.test(msg(r)), [r.status, msg(r)]);
r = await patch({ thankYouButtonUrl: 'javascript:alert(1)' });
check('lien javascript: refusé', r.status === 400, [r.status, msg(r)]);
r = await patch({ thankYouButtonUrl: 'https://moi:secret@exemple.cm/groupe' });
check('lien avec identifiants refusé', r.status === 400, [r.status, msg(r)]);
r = await patch({ thankYouButtonUrl: 'https://' + 'a'.repeat(500) + '.cm' });
check('lien de plus de 500 caractères refusé', r.status === 400 && /500 caractères/.test(msg(r)), [r.status, msg(r)]);
r = await patch({ thankYouMessage: 'x'.repeat(2001) });
check('message de plus de 2 000 caractères refusé', r.status === 400 && /2 000 caractères/.test(msg(r)), [r.status, msg(r)]);
r = await patch({ thankYouButtonLabel: 'y'.repeat(41) });
check('texte du bouton de plus de 40 caractères refusé', r.status === 400 && /40 caractères/.test(msg(r)), [r.status, msg(r)]);
r = await patch({ thankYouButtonLabel: '' });
check('bouton sans texte (lien gardé) refusé', r.status === 400 && /son texte et son lien/.test(msg(r)), [r.status, msg(r)]);
r = await patch({ thankYouButtonUrl: '  ' });
check('bouton sans lien (texte gardé) refusé', r.status === 400 && /son texte et son lien/.test(msg(r)), [r.status, msg(r)]);
r = await patch({ thankYouMessage: 3 });
check('message qui n’est pas du texte refusé', r.status === 400, r.status);
check('rien n’a changé après les refus', sql(`select thank_you_button_label || '|' || thank_you_button_url from products where id = '${productId}'`) === `${LABEL}|${GROUP}`);
r = await patch({ name: `Formation Excel complète ${run}` });
check('modifier un autre champ garde la page de remerciement', r.status === 200 && r.json.thankYouButtonUrl === GROUP && r.json.thankYouMessage === MESSAGE, [r.status, r.json]);
r = await patch({ thankYouButtonLabel: '', thankYouButtonUrl: '' });
check('bouton retiré (texte et lien vides ensemble)', r.status === 200 && r.json.thankYouButtonLabel === null && r.json.thankYouButtonUrl === null && r.json.thankYouMessage === MESSAGE, r.json);
r = await patch({ thankYouButtonLabel: `  ${LABEL}  `, thankYouButtonUrl: ` ${GROUP} ` });
check('bouton remis, espaces retirés', r.status === 200 && r.json.thankYouButtonLabel === LABEL && r.json.thankYouButtonUrl === GROUP, r.json);

// Publication : couverture, fichier analysé, validation du premier produit par l'admin.
await call('POST', `/seller/products/${productId}/cover`, { token: seller, form: fileForm('c.png', PNG, 'image/png') });
await call('POST', `/seller/products/${productId}/file`, { token: seller, form: fileForm('guide.zip', 'PK-guide-excel', 'application/zip') });
for (let i = 0; i < 40 && (await call('GET', `/seller/products/${productId}`, { token: seller })).json.scanStatus !== 'clean'; i++) await wait(250);
await call('POST', `/seller/products/${productId}/submit`, { token: seller, body: { certifyRights: true } });

section('Contrôle par l’admin');
r = await call('GET', '/admin/products/review', { token: admin });
const pending = r.json.find?.((p) => p.id === productId);
check('l’admin voit le message et le lien avant de valider', !!pending && pending.thankYouMessage === MESSAGE && pending.thankYouButtonUrl === GROUP && pending.thankYouButtonLabel === LABEL, pending);
await call('PATCH', `/admin/products/${productId}/review`, { token: admin, body: { decision: 'approve' } });
const slug = (await call('GET', `/seller/products/${productId}`, { token: seller })).json.slug;
r = await call('GET', `/products/${slug}`);
check('produit en ligne', r.status === 200, r.status);
check('fiche publique : ni message ni lien du bouton', !r.text.includes(GROUP) && !r.text.includes('thankYou') && !r.text.includes(`groupe ${run}`), Object.keys(r.json ?? {}));

// ── Avant le paiement ──────────────────────────────────────────────────
section('Avant le paiement');
const buyer = `client.merci.${run}@test.local`;
r = await call('POST', '/orders', { body: { customerName: 'Mireille Nkoa', customerEmail: buyer, customerPhone: '699000088', items: [{ productId, quantity: 1 }], acceptTerms: true } });
const order = r.json;
check('commande créée en attente', r.status === 201 && order.status === 'pending', [r.status, order.status]);
check('réponse de la commande : ni lien du bouton, ni message, ni fichier', !r.text.includes(GROUP) && !r.text.includes(`groupe ${run}`) && !r.text.includes('filePath') && !r.text.includes('fileHash'), r.text.slice(0, 300));
check('produit de la commande réduit à son nom', JSON.stringify(Object.keys(order.items?.[0]?.product ?? {}).sort()) === JSON.stringify(['id', 'name', 'slug']), order.items?.[0]?.product);
const byNumber = (o, email = buyer) => call('GET', `/orders/by-number/${o.orderNumber}?email=${encodeURIComponent(email)}`);
r = await byNumber(order);
check('confirmation d’une commande en attente : pas de page de remerciement', r.status === 200 && r.json.status === 'pending' && r.json.items[0].thankYou === null && !r.text.includes(GROUP), r.json.items?.[0]);

// ── Après le paiement ──────────────────────────────────────────────────
section('Après le paiement');
await payOrder(call, order);
r = await byNumber(order);
const ty = r.json.items?.[0]?.thankYou;
check('page de confirmation : message et bouton de la boutique', r.json.status === 'paid' && ty?.from === storeName && ty?.message === MESSAGE && ty?.button?.label === LABEL && ty?.button?.url === GROUP, ty);
check('confirmation : produit sans détails internes', !r.text.includes('filePath') && !r.text.includes('thankYouButtonUrl'), Object.keys(r.json.items?.[0]?.product ?? {}));
r = await byNumber(order, buyer.toUpperCase());
check('même résultat avec l’adresse en majuscules', r.json.items?.[0]?.thankYou?.button?.url === GROUP);
r = await byNumber(order, `autre.${run}@test.local`);
check('autre adresse : commande introuvable', r.status === 404, r.status);

await wait(1500);
const linksMail = (await mails(buyer)).find((m) => /liens de téléchargement/i.test(m.subject));
check('e-mail des liens : « Message de » la boutique', !!linksMail && linksMail.body.includes(`Message de ${storeName}`), linksMail?.subject);
check('e-mail des liens : bouton vers le groupe', !!linksMail && linksMail.body.includes(`href="${GROUP}"`) && linksMail.body.includes(LABEL));
check('e-mail des liens : message échappé, retours à la ligne en <br>', !!linksMail && linksMail.body.includes('Merci &lt;b&gt;beaucoup&lt;/b&gt; !<br><br>1. Téléchargez') && !linksMail.body.includes('<b>beaucoup</b>'));

r = await call('POST', `/orders/${order.id}/resend-download`, { token: admin });
await wait(1500);
const resent = (await mails(buyer)).filter((m) => /liens de téléchargement/i.test(m.subject));
check('liens renvoyés par l’admin : le message y est aussi', r.status === 201 && resent.length >= 2 && resent.every((m) => m.body.includes(`href="${GROUP}"`)), [r.status, resent.length]);

// ── Mes achats ─────────────────────────────────────────────────────────
section('Mes achats');
await call('POST', '/client/lien', { body: { email: buyer } });
await wait(1500);
const jeton = (await mails(buyer)).map((m) => m.body.match(/mon-espace\/connexion\?jeton=([A-Za-z0-9_-]+)/)?.[1]).find(Boolean);
const session = (await call('POST', '/client/session', { body: { jeton } })).json.token;
const purchase = async () => {
  const res = await call('GET', '/client/achats', { token: session });
  return res.json.orders?.find((o) => o.orderNumber === order.orderNumber);
};
let bought = await purchase();
check('« Mes achats » : message et bouton du produit', bought?.items?.[0]?.thankYou?.button?.url === GROUP && bought.items[0].thankYou.from === storeName, bought?.items?.[0]);

// Le vendeur change son message : l'acheteur voit la nouvelle version.
await patch({ thankYouMessage: `Nouveau message ${run}`, thankYouButtonLabel: '', thankYouButtonUrl: '' });
bought = await purchase();
check('message modifié par le vendeur : nouvelle version, sans bouton', bought?.items?.[0]?.thankYou?.message === `Nouveau message ${run}` && bought.items[0].thankYou.button === null, bought?.items?.[0]?.thankYou);
await patch({ thankYouMessage: '' });
bought = await purchase();
r = await byNumber(order);
check('page de remerciement vidée : plus rien à montrer', bought?.items?.[0]?.thankYou === null && r.json.items?.[0]?.thankYou === null, [bought?.items?.[0]?.thankYou, r.json.items?.[0]?.thankYou]);
await patch({ thankYouMessage: MESSAGE, thankYouButtonLabel: LABEL, thankYouButtonUrl: GROUP });

// ── Remboursement ──────────────────────────────────────────────────────
section('Après un remboursement');
r = await call('PATCH', `/orders/${order.id}/refund`, { token: admin });
check('commande remboursée par l’admin', r.status === 200 && sql(`select status from orders where id = '${order.id}'`) === 'refunded', [r.status, msg(r)]);
r = await byNumber(order);
check('confirmation : plus de page de remerciement', r.json.items?.[0]?.thankYou === null && !r.text.includes(GROUP), r.json.items?.[0]?.thankYou);
bought = await purchase();
check('« Mes achats » : achat remboursé sans page de remerciement', bought?.status === 'refunded' && bought.items[0].thankYou === null, bought?.items?.[0]?.thankYou);

// Litige accordé sur un achat d'une commande restée payée : la page de remerciement disparaît aussi.
const order2 = (await call('POST', '/orders', { body: { customerName: 'Mireille Nkoa', customerEmail: buyer, customerPhone: '699000088', items: [{ productId, quantity: 1 }], acceptTerms: true } })).json;
await payOrder(call, order2);
r = await byNumber(order2);
check('nouvel achat payé : page de remerciement visible', r.json.items?.[0]?.thankYou?.button?.url === GROUP, r.json.items?.[0]?.thankYou);
r = await call('POST', '/disputes', {
  body: {
    orderNumber: order2.orderNumber,
    email: buyer,
    orderItemId: r.json.items[0].id,
    reason: 'unusable',
    description: 'Le fichier ne s’ouvre sur aucun de mes appareils, je souhaite être remboursée.',
    refundOperator: 'mtn',
    refundPhone: '6 77 12 34 56',
    refundAccountName: 'Mireille Nkoa',
  },
});
const disputeId = sql(`select d.id from disputes d join order_items oi on oi.id = d.order_item_id where oi.order_id = '${order2.id}'`);
check('demande de remboursement ouverte', !!disputeId, [r.status, msg(r)]);
r = await byNumber(order2);
check('litige en cours : la page de remerciement reste visible', r.json.items?.[0]?.thankYou?.button?.url === GROUP);
sql(`update disputes set status = 'accepted', decided_at = now() where id = '${disputeId}'`);
r = await byNumber(order2);
const bought2 = (await call('GET', '/client/achats', { token: session })).json.orders?.find((o) => o.orderNumber === order2.orderNumber);
check('litige accordé : plus de page de remerciement (confirmation et « Mes achats »)', r.json.items?.[0]?.thankYou === null && bought2?.items?.[0]?.thankYou === null, [r.json.items?.[0]?.thankYou, bought2?.items?.[0]?.thankYou]);

// ── Produits de BlackStore ─────────────────────────────────────────────
section('Produits de BlackStore (admin)');
r = await call('POST', '/products', { token: admin, body: { name: `Guide offert ${run}`, description: 'Produit gratuit de BlackStore pour tester.', price: 0, categoryId, thankYouButtonLabel: 'Suivre BlackStore' } });
check('admin : bouton sans lien refusé', r.status === 400 && /son texte et son lien/.test(msg(r)), [r.status, msg(r)]);
r = await call('POST', '/products', {
  token: admin,
  body: { name: `Guide offert ${run}`, description: 'Produit gratuit de BlackStore pour tester.', price: 0, categoryId, thankYouMessage: 'Bienvenue chez BlackStore !', thankYouButtonLabel: 'Suivre BlackStore', thankYouButtonUrl: 'https://www.facebook.com/blackstore' },
});
const free = r.json;
check('admin : produit créé avec sa page de remerciement', r.status === 201 && free.thankYouButtonUrl === 'https://www.facebook.com/blackstore', [r.status, msg(r)]);
await call('POST', `/products/${free.id}/upload`, { token: admin, form: fileForm('guide.pdf', '%PDF-1.4 guide', 'application/pdf') });
r = await call('PATCH', `/products/${free.id}`, { token: admin, body: { isActive: true, thankYouButtonUrl: 'ftp://exemple.cm' } });
check('admin : lien non https refusé à la modification', r.status === 400, r.status);
await call('PATCH', `/products/${free.id}`, { token: admin, body: { isActive: true } });
const freeOrder = (await call('POST', '/orders', { body: { customerName: 'Mireille Nkoa', customerEmail: buyer, items: [{ productId: free.id, quantity: 1 }], acceptTerms: true } })).json;
r = await byNumber(freeOrder);
check('commande gratuite : message signé BlackStore', freeOrder.status === 'paid' && r.json.items?.[0]?.thankYou?.from === 'BlackStore' && r.json.items[0].thankYou.message === 'Bienvenue chez BlackStore !', r.json.items?.[0]?.thankYou);
r = await call('PATCH', `/products/${free.id}`, { token: admin, body: { thankYouMessage: null, thankYouButtonLabel: null, thankYouButtonUrl: null } });
check('admin : page de remerciement effacée', r.status === 200 && sql(`select coalesce(thank_you_message, 'vide') || coalesce(thank_you_button_url, 'vide') from products where id = '${free.id}'`) === 'videvide', [r.status, msg(r)]);
r = await byNumber(freeOrder);
check('produit sans page de remerciement : rien de montré', r.json.items?.[0]?.thankYou === null, r.json.items?.[0]?.thankYou);

// ── Conditions vendeurs ────────────────────────────────────────────────
section('Conditions vendeurs');
const terms = await fetch(`${STOREFRONT}/conditions-vendeurs`).then((res) => res.text());
check('la page de remerciement et ses règles y figurent', /page de remerciement/.test(terms) && /BlackStore peut retirer un message ou un lien abusif/.test(terms));
r = await call('GET', '/legal');
check('textes en version 2026-12-17', r.json.version === '2026-12-17', r.json.version);

console.log(`\n${ok} vérifications réussies, ${ko} échouées`);
process.exit(ko ? 1 : 0);
