// Essais de bout en bout : protection des PDF à la livraison. Filigrane « Acheté par <e-mail> — commande
// <numéro> » sur chaque page (par défaut), mot de passe à l'ouverture (numéro de commande) au choix, fichiers
// livrés tels quels (autre format, protection désactivée, PDF illisible), réglages admin et vendeur,
// e-mails, page de téléchargement et « Mes achats ».
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… [STOREFRONT=http://localhost:3001] node e2e-pdf.mjs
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
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sql = (query) =>
  execSync(`docker exec -e PGPASSWORD=${process.env.BS_PG_PASS} bs-test-postgres psql -U bstest -d bstest -tAc "${query.replace(/"/g, '\\"')}"`, {
    encoding: 'utf8',
    env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  }).trim();
async function call(method, path, { body, token, form, ip = '10.66.0.1' } = {}) {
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
const fileForm = (name, content, type) => {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  return form;
};

const requireApi = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const lib = requireApi('@cantoo/pdf-lib');

/** Texte du filigrane tel que la police standard l'écrit dans le PDF (codes WinAnsi, en hexadécimal). */
function winAnsiHex(text) {
  const special = { '—': 0x97, '’': 0x92 };
  return Buffer.from(Array.from(text, (c) => special[c] ?? c.charCodeAt(0))).toString('hex').toUpperCase();
}
/** Contenu décompressé de chaque page (le filigrane y figure comme texte). */
function pageContents(doc) {
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const refs = contents instanceof lib.PDFArray ? contents.asArray() : [contents];
    return refs
      .map((ref) => {
        const stream = doc.context.lookup(ref);
        const bytes = stream instanceof lib.PDFRawStream ? lib.decodePDFRawStream(stream).decode() : stream.getContents();
        return Buffer.from(bytes).toString('latin1');
      })
      .join('\n');
  });
}
/** Lien de téléchargement réel (sans suivre la redirection vers le stockage). */
async function download(token) {
  const res = await fetch(`${API}/downloads/${token}`, { redirect: 'manual', headers: { 'X-Real-IP': '10.66.1.1' } });
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
}
const dateFr = (d) => new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Africa/Douala' });

// ── Préparation ─────────────────────────────────────────────────────────
section('Préparation');
const admin = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
check('connexion admin', !!admin);
const categoryId = (await call('GET', '/categories')).json[0].id;

// Vrai PDF de 2 pages, dont une tournée d'un quart de tour.
const source = await lib.PDFDocument.create();
const font = await source.embedFont(lib.StandardFonts.Helvetica);
source.addPage([595, 842]).drawText('Guide de cuisine camerounaise', { x: 60, y: 700, size: 18, font });
const turned = source.addPage([595, 842]);
turned.setRotation(lib.degrees(90));
turned.drawText('Page tournee', { x: 60, y: 400, size: 14, font });
const realPdf = Buffer.from(await source.save());

async function product(name, price, file, settings = {}) {
  const created = await call('POST', '/products', { token: admin, body: { name, description: 'Produit pour tester la protection des PDF.', price, categoryId, ...settings } });
  await call('POST', `/products/${created.json.id}/upload`, { token: admin, form: fileForm(...file) });
  await call('PATCH', `/products/${created.json.id}`, { token: admin, body: { isActive: true } });
  return created.json;
}
const PDF_FILE = ['guide-cuisine.pdf', realPdf, 'application/pdf'];
const guide = await product(`Guide PDF ${run}`, 0, PDF_FILE);
check('nouveau produit : filigrane activé, mot de passe désactivé par défaut', guide.pdfWatermark === true && guide.pdfPassword === false, guide);
const locked = await product(`Livre protégé ${run}`, 1500, ['livre.PDF', realPdf, 'application/pdf'], { pdfPassword: true });
check('création avec mot de passe à l’ouverture', locked.pdfPassword === true && locked.pdfWatermark === true, locked);
const plain = await product(`PDF libre ${run}`, 0, PDF_FILE, { pdfWatermark: false });
const zip = await product(`Pack ZIP ${run}`, 0, ['pack.zip', Buffer.from('PK fichier zip'), 'application/zip']);
const broken = await product(`PDF abîmé ${run}`, 0, ['abime.pdf', '%PDF-1.4 pas vraiment un PDF', 'application/pdf'], { pdfPassword: true });

section('Réglages du produit (admin)');
let r = await call('PATCH', `/products/${plain.id}`, { token: admin, body: { pdfWatermark: 'oui' } });
check('valeur fantaisiste refusée en français', r.status === 400 && msg(r).includes('Choix du filigrane invalide'), [r.status, msg(r)]);
r = await call('PATCH', `/products/${plain.id}`, { token: admin, body: { pdfPassword: 'true' } });
check('« true » en texte compris comme vrai', r.status === 200 && r.json.pdfPassword === true, r.json);
r = await call('PATCH', `/products/${plain.id}`, { token: admin, body: { pdfPassword: 'false' } });
check('« false » en texte compris comme faux (pas comme vrai)', r.status === 200 && r.json.pdfPassword === false, r.json);
r = await call('PATCH', `/products/${plain.id}`, { token: admin, body: { name: `PDF libre ${run}` } });
check('modifier un autre champ ne touche pas aux réglages', r.status === 200 && r.json.pdfWatermark === false && r.json.pdfPassword === false, r.json);
check('produits existants : filigrane par défaut en base', sql("select column_default from information_schema.columns where table_name = 'products' and column_name = 'pdf_watermark'") === 'true');

// ── Achats ─────────────────────────────────────────────────────────────
const buyer = `lecteur.pdf.${run}@test.local`;
async function buy(productId, email) {
  const order = (await call('POST', '/orders', { body: { customerName: 'Brice Essomba', customerEmail: email, items: [{ productId, quantity: 1 }], acceptTerms: true } })).json;
  if (order.status !== 'paid') {
    await call('POST', '/payments/initiate', { body: { orderId: order.id } });
    const reference = sql(`select payment_reference from orders where id = '${order.id}'`);
    await call('POST', '/payments/notify', { body: { transaction_id: reference } });
  }
  const token = sql(`select dt.token from download_tokens dt join order_items oi on oi.id = dt.order_item_id where oi.order_id = '${order.id}'`);
  return { ...order, token, number: sql(`select order_number from orders where id = '${order.id}'`), paidAt: sql(`select paid_at from orders where id = '${order.id}'`) };
}
const orderGuide = await buy(guide.id, buyer);
const orderLocked = await buy(locked.id, buyer);
const orderPlain = await buy(plain.id, buyer);
const orderZip = await buy(zip.id, buyer);
const orderBroken = await buy(broken.id, buyer);
check('5 commandes payées', [orderGuide, orderLocked, orderPlain, orderZip, orderBroken].every((o) => o.token && o.number));

section('PDF avec filigrane');
let d = await download(orderGuide.token);
check('livré directement par l’API (200, PDF)', d.status === 200 && d.headers.get('content-type') === 'application/pdf', [d.status, d.headers.get('content-type'), d.headers.get('location')]);
check('en pièce jointe, avec le nom du fichier', /^attachment; filename="guide-cuisine\.pdf"; filename\*=UTF-8''guide-cuisine\.pdf$/.test(d.headers.get('content-disposition') ?? ''), d.headers.get('content-disposition'));
check('jamais gardé en cache', d.headers.get('cache-control') === 'private, no-store' && d.headers.get('x-content-type-options') === 'nosniff');
check('taille annoncée exacte', Number(d.headers.get('content-length')) === d.body.length);
const stamped = await lib.PDFDocument.load(d.body);
check('PDF lisible sans mot de passe, 2 pages', !stamped.isEncrypted && stamped.getPageCount() === 2);
const expected = `Acheté par ${buyer} — commande ${orderGuide.number} — ${dateFr(orderGuide.paidAt)}`;
const contents = pageContents(stamped);
check('filigrane (e-mail, commande, date) sur chaque page', contents.length === 2 && contents.every((c) => c.includes(winAnsiHex(expected))), expected);
check('contenu d’origine conservé', contents[0].includes(winAnsiHex('Guide de cuisine camerounaise')));
check('copie différente de l’original', !d.body.equals(realPdf));
check('téléchargement compté', sql(`select download_count from download_tokens where token = '${orderGuide.token}'`) === '1');
r = await call('GET', `/downloads/${orderGuide.token}/etat`);
check('page du lien : filigrane annoncé, pas de mot de passe', r.json.filigrane === true && r.json.motDePasse === undefined && r.json.telechargementsRestants === 2, r.json);

section('PDF avec mot de passe à l’ouverture');
d = await download(orderLocked.token);
check('livré par l’API (extension en majuscules reconnue)', d.status === 200 && d.headers.get('content-type') === 'application/pdf', [d.status, d.headers.get('location')]);
let refused = null;
try {
  await lib.PDFDocument.load(d.body);
} catch (error) {
  refused = error;
}
check('chiffré : illisible sans mot de passe', !!refused && (await lib.PDFDocument.load(d.body, { ignoreEncryption: true })).isEncrypted, refused?.message);
check('chiffrement AES-128', d.body.toString('latin1').includes('/AESV2'));
check('aucune adresse en clair dans le fichier', !d.body.toString('latin1').includes(buyer));
const opened = await lib.PDFDocument.load(d.body, { password: orderLocked.number });
check('ouvert avec le numéro de commande, filigrane présent', pageContents(opened).every((c) => c.includes(winAnsiHex(`Acheté par ${buyer} — commande ${orderLocked.number}`))));
r = await call('GET', `/downloads/${orderLocked.token}/etat`);
check('page du lien : mot de passe annoncé avec le numéro', r.json.motDePasse === true && r.json.filigrane === true && r.json.commande === orderLocked.number, r.json);

section('Fichiers livrés tels quels');
d = await download(orderPlain.token);
check('PDF sans protection : lien vers le stockage, comme avant', d.status === 302 && /guide-cuisine\.pdf/.test(d.headers.get('location') ?? ''), [d.status, d.headers.get('location')]);
r = await call('GET', `/downloads/${orderPlain.token}/etat`);
check('page du lien : rien d’annoncé', r.json.filigrane === undefined && r.json.motDePasse === undefined, r.json);
d = await download(orderZip.token);
check('fichier ZIP : jamais touché, même avec le filigrane activé', d.status === 302 && /pack\.zip/.test(d.headers.get('location') ?? ''), [d.status, d.headers.get('location')]);
r = await call('GET', `/downloads/${orderZip.token}/etat`);
check('page du lien du ZIP : rien d’annoncé', r.json.filigrane === undefined && r.json.motDePasse === undefined, r.json);
d = await download(orderBroken.token);
check('PDF illisible : l’acheteur reçoit quand même son fichier', d.status === 302 && /abime\.pdf/.test(d.headers.get('location') ?? ''), [d.status, d.headers.get('location')]);
check('… et le téléchargement est compté une fois', sql(`select download_count from download_tokens where token = '${orderBroken.token}'`) === '1');

section('Plusieurs téléchargements en même temps');
const many = await Promise.all([orderGuide, orderLocked, orderGuide].map((o) => download(o.token)));
check('3 copies préparées en parallèle, toutes livrées', many.every((m) => m.status === 200 && m.body.length > 1000), many.map((m) => m.status));
check('quota respecté ensuite (3 téléchargements)', (await download(orderGuide.token)).status === 403);
sql(`update download_tokens set download_count = 0 where token = '${orderZip.token}'`);
const burst = await Promise.all(Array.from({ length: 5 }, () => download(orderZip.token)));
const served = burst.filter((b) => b.status === 302).length;
check('5 appuis simultanés sur un lien de 3 : exactement 3 téléchargements', served === 3 && burst.filter((b) => b.status === 403).length === 2 && sql(`select download_count from download_tokens where token = '${orderZip.token}'`) === '3', burst.map((b) => b.status));

section('E-mails');
await wait(1500);
const buyerMails = await mails(buyer);
const lockedMails = buyerMails.filter((m) => m.body.includes(orderLocked.token));
const guideMails = buyerMails.filter((m) => m.body.includes(orderGuide.token));
check('e-mails du livre protégé : mot de passe rappelé (2 e-mails)', lockedMails.length === 2 && lockedMails.every((m) => m.body.includes(`mot de passe à l'ouverture <strong style="color:#f97316;">${orderLocked.number}</strong>`)), lockedMails.map((m) => m.subject));
check('e-mails du guide : pas de mot de passe', guideMails.length === 2 && guideMails.every((m) => !m.body.includes('PDF protégé')), guideMails.map((m) => m.subject));
const brokenMails = buyerMails.filter((m) => m.body.includes(orderBroken.token));
check('PDF abîmé avec mot de passe coché : rappel quand même (réglage du produit)', brokenMails.length === 2 && brokenMails.every((m) => m.body.includes('PDF protégé')));
const orderId = sql(`select id from orders where order_number = '${orderLocked.number}'`);
sql(`update download_tokens set download_count = 0 where token = '${orderLocked.token}'`);
r = await call('POST', `/orders/${orderId}/resend-download`, { token: admin });
await wait(1200);
const resent = (await mails(buyer)).filter((m) => m.body.includes(orderLocked.token));
check('liens renvoyés par l’admin : mot de passe rappelé', r.status === 201 || r.status === 200 ? resent.length === 3 && resent.every((m) => m.body.includes(orderLocked.number)) : false, [r.status, resent.length]);

section('« Mes achats »');
await call('POST', '/client/lien', { body: { email: buyer }, ip: '10.66.2.1' });
await wait(1200);
const jeton = (await mails(buyer)).map((m) => m.body.match(/mon-espace\/connexion\?jeton=([A-Za-z0-9_-]+)/)?.[1]).find(Boolean);
const session = (await call('POST', '/client/session', { body: { jeton } })).json.token;
r = await call('GET', '/client/achats', { token: session });
const items = Object.fromEntries((r.json.orders ?? []).flatMap((o) => o.items.map((i) => [i.productName, i])));
check('livre protégé : filigrane et mot de passe signalés', items[`Livre protégé ${run}`]?.pdf?.password === true && items[`Livre protégé ${run}`]?.pdf?.watermark === true, items[`Livre protégé ${run}`]);
check('guide : filigrane seul', items[`Guide PDF ${run}`]?.pdf?.watermark === true && items[`Guide PDF ${run}`]?.pdf?.password === false);
check('PDF libre et ZIP : rien', items[`PDF libre ${run}`]?.pdf === null && items[`Pack ZIP ${run}`]?.pdf === null);

section('Page de téléchargement de la boutique');
const page = async (token) => {
  try {
    const res = await fetch(`${STOREFRONT}/telechargement/${token}`);
    return { status: res.status, text: await res.text() };
  } catch {
    return { status: 0, text: '' };
  }
};
sql(`update download_tokens set download_count = 0 where token in ('${orderLocked.token}', '${orderGuide.token}')`);
let p = await page(orderLocked.token);
check(`boutique joignable sur ${STOREFRONT} — lancer « next start -p 3001 »`, p.status === 200);
if (p.status === 200) {
  const text = p.text.replace(/<!-- -->/g, '');
  check('livre protégé : numéro de commande donné comme mot de passe', text.includes('Mot de passe du PDF') && text.includes('Ce PDF est protégé') && text.includes(orderLocked.number));
  p = await page(orderGuide.token);
  const guideText = p.text.replace(/<!-- -->/g, '');
  check('guide : filigrane expliqué, pas de mot de passe', guideText.includes('figurent en bas de chaque page') && !guideText.includes('Mot de passe du PDF'));
  p = await page(orderZip.token);
  check('ZIP : aucune mention', p.status === 200 && !p.text.includes('figurent en bas de chaque page') && !p.text.includes('Mot de passe du PDF'));
}

section('Réglages côté vendeur');
const seller = `vendeur.pdf.${run}@test.local`;
await call('POST', '/seller/auth/register', { body: { firstName: 'Awa', lastName: 'Pdf', email: seller, phone: '699000002', password: 'vendeur2026', acceptTerms: true } });
await wait(800);
const link = (await mails(seller)).map((m) => m.body.match(/token=([a-f0-9]{64})/)?.[1]).find(Boolean);
await call('POST', '/seller/auth/verify-email', { body: { token: link } });
const sellerToken = (await call('POST', '/seller/auth/login', { body: { email: seller, password: 'vendeur2026' } })).json.accessToken;
await call('PUT', '/seller/store', { token: sellerToken, body: { name: `Awa PDF ${run}`, slug: `awa-pdf-${run}` } });
r = await call('POST', '/seller/products', { token: sellerToken, body: { name: 'Cahier d’exercices', price: 1000, categoryId } });
check('brouillon vendeur : filigrane activé, mot de passe désactivé', r.status === 201 && r.json.pdfWatermark === true && r.json.pdfPassword === false, [r.status, r.json]);
const draft = r.json.id;
r = await call('PATCH', `/seller/products/${draft}`, { token: sellerToken, body: { pdfWatermark: false, pdfPassword: true } });
check('le vendeur change les deux réglages', r.status === 200 && r.json.pdfWatermark === false && r.json.pdfPassword === true, [r.status, r.json]);
r = await call('PATCH', `/seller/products/${draft}`, { token: sellerToken, body: { pdfPassword: 3 } });
check('valeur fantaisiste refusée', r.status === 400 && msg(r).includes('Choix du mot de passe invalide'), [r.status, msg(r)]);
check('enregistré en base', sql(`select pdf_watermark || '|' || pdf_password from products where id = '${draft}'`) === 'false|true');

console.log(`\n${ok} vérifications réussies, ${ko} échouées`);
process.exit(ko ? 1 : 0);
