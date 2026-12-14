// Essais de bout en bout des envois d'argent par SasPay (retraits automatiques des vendeurs, envoi en un
// clic par l'admin, remboursements des clients) contre l'API de test (port 3100) et le faux SasPay (3998).
// L'API d'essai tourne avec PAYOUT_SWEEP_MS=1000, PAYOUT_CHECK_MS=1000 et PAYOUT_SECURITY_DELAY_MS=4000
// (délai de sécurité de 4 secondes au lieu de 24 heures).
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… node e2e-payouts.mjs
import { execSync } from 'child_process';
import { fakeSaspay, payOrder } from './saspay-pay.mjs';

const API = 'http://localhost:3100';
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

let calls = 0;
async function call(method, path, { body, token, form, ip } = {}) {
  // Une adresse par appel : les limites de débit par adresse ne gênent pas les attentes répétées.
  calls++;
  const headers = { 'X-Real-IP': ip ?? `10.62.${(calls >> 8) & 255}.${calls & 255}` };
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
const msg = (r) => (Array.isArray(r.json?.message) ? r.json.message[0] : r.json?.message);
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
  const data = await (await fetch(`http://localhost:8028/api/v2/search?kind=to&query=${encodeURIComponent(email)}&limit=200`)).json();
  return data.items.map((m) => ({ subject: decodeHeader(m.Content.Headers.Subject[0]), body: decodeQP(m.Content.Body), created: new Date(m.Created) }));
}
/** Attend qu'une condition soit vraie (renvoie la dernière valeur lue). */
async function until(read, test, timeoutMs = 15000) {
  const start = Date.now();
  let value = await read();
  while (!test(value) && Date.now() - start < timeoutMs) {
    await wait(250);
    value = await read();
  }
  return value;
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const fileForm = (field, name, content, type) => {
  const form = new FormData();
  form.append(field, new Blob([content], { type }), name);
  return form;
};

// ── Préparation ─────────────────────────────────────────────────────────
section('Préparation');
sql('delete from payouts; delete from wallet_entries; delete from withdrawals; delete from marketplace_settings;');
await fakeSaspay('/_reset', {});
await fakeSaspay('/_balance', { amount: 1000000 });
const adminToken = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
check('connexion admin', !!adminToken);
const categoryId = (await call('GET', '/categories')).json[0].id;

const PIN = '482915';
async function makeSeller(label) {
  const email = `${label}.${run}@test.local`;
  await call('POST', '/seller/auth/register', { body: { firstName: 'Paul', lastName: 'Ekane', email, phone: '677001122', password: 'vendeur2026', acceptTerms: true } });
  await wait(800);
  const token0 = (await mails(email)).map((m) => m.body.match(/token=([a-f0-9]{64})/)?.[1]).find(Boolean);
  await call('POST', '/seller/auth/verify-email', { body: { token: token0 } });
  const token = (await call('POST', '/seller/auth/login', { body: { email, password: 'vendeur2026' } })).json.accessToken;
  const id = (await call('GET', '/seller/me', { token })).json.id;
  await call('PATCH', `/admin/sellers/${id}/status`, { token: adminToken, body: { status: 'approved' } });
  await call('POST', '/seller/me/pin', { token, body: { password: 'vendeur2026', pin: PIN } });
  await call('PUT', '/seller/store', { token, body: { name: `Paul ${label} ${run}`, slug: `paul-${label}-${run}` } });
  const form = new FormData();
  form.append('documentType', 'passport');
  form.append('fullName', 'Paul Ekane');
  form.append('consent', 'true');
  form.append('documentFront', new Blob([PNG], { type: 'image/png' }), 'p.png');
  form.append('selfie', new Blob([PNG], { type: 'image/png' }), 's.png');
  await call('POST', '/seller/identity', { token, form });
  const check0 = (await call('GET', '/admin/identity-checks', { token: adminToken })).json.find((c) => c.seller.email === email);
  await call('PATCH', `/admin/identity-checks/${check0.id}`, { token: adminToken, body: { decision: 'approve' } });
  return { email, token, id };
}
async function publish(seller, name, price) {
  const p = (await call('POST', '/seller/products', { token: seller.token, body: { name, price, categoryId, description: 'Un produit payant pour tester les envois SasPay.' } })).json;
  await call('POST', `/seller/products/${p.id}/cover`, { token: seller.token, form: fileForm('file', 'c.png', PNG, 'image/png') });
  await call('POST', `/seller/products/${p.id}/file`, { token: seller.token, form: fileForm('file', 'f.pdf', '%PDF-1.4 x', 'application/pdf') });
  for (let i = 0; i < 40 && (await call('GET', `/seller/products/${p.id}`, { token: seller.token })).json.scanStatus !== 'clean'; i++) await wait(250);
  const s = (await call('POST', `/seller/products/${p.id}/submit`, { token: seller.token, body: { certifyRights: true } })).json;
  if (s.reviewStatus === 'pending') await call('PATCH', `/admin/products/${p.id}/review`, { token: adminToken, body: { decision: 'approve' } });
  return p;
}
async function buy(items, email) {
  const order = (await call('POST', '/orders', { body: { customerName: 'Client Test', customerEmail: email, customerPhone: '699000099', items, acceptTerms: true } })).json;
  await payOrder(call, order);
  return order;
}

const paul = await makeSeller('paul');
const product = await publish(paul, `Formation complète ${run}`, 20000);
await buy([{ productId: product.id, quantity: 5 }], `client.${run}@test.local`);
sql(`update wallet_entries set available_at = now() - interval '1 minute' where seller_id = '${paul.id}'`);
let r = await call('GET', '/seller/wallet', { token: paul.token });
check('vendeur vérifié avec 90 000 FCFA retirables', r.json.balance.available === 90000, r.json.balance);

const TRUSTED = '6 99 11 22 33';
const base = { operator: 'orange', phone: TRUSTED, accountName: 'Paul Ekane', pin: PIN };
const withdraw = (body) => call('POST', '/seller/wallet/withdrawals', { token: paul.token, body: { ...base, ...body } });
const readWithdrawal = (id) => call('GET', `/seller/wallet/withdrawals/${id}`, { token: paul.token }).then((x) => x.json);
const waitStatus = (id, status, timeoutMs) => until(() => readWithdrawal(id), (w) => w?.status === status, timeoutMs);
const payoutsOf = (withdrawalId) => sql(`select count(*) from payouts where withdrawal_id = '${withdrawalId}'`);
const status = () => call('GET', '/admin/payouts/status', { token: adminToken }).then((x) => x.json);
const settings = (body) => call('PUT', '/admin/payouts/settings', { token: adminToken, body: { autoPayouts: true, autoPayoutSellerDaily: 250000, autoPayoutDailyTotal: 1000000, ...body } });
const cancel = (id) => call('POST', `/seller/wallet/withdrawals/${id}/cancel`, { token: paul.token });

// ── État et réglages ───────────────────────────────────────────────────
section('État pour l’admin');
let s = await status();
check('envoi automatique arrêté par défaut, plafonds 250 000 / 1 000 000', s.configured === true && s.automatic === false && s.settings.autoPayouts === false && s.settings.autoPayoutSellerDaily === 250000 && s.settings.autoPayoutDailyTotal === 1000000, s.settings);
check('solde SasPay et réseaux d’envoi lus chez SasPay', s.balance?.available === 1000000 && s.networks.orange === true && s.networks.mtn === true, [s.balance, s.networks]);
r = await call('GET', '/admin/payouts/status', { token: paul.token });
check('état réservé à l’admin', r.status === 401, r.status);
r = await call('GET', '/seller/wallet/payout-info', { token: paul.token });
check('vendeur : envoi automatique arrêté, frais SasPay par opérateur', r.json.automatic === false && Array.isArray(r.json.fees.orange) && r.json.fees.orange[0].percent === '1.500', r.json);

// ── Envoi automatique arrêté : comme avant, puis envoi en un clic ─────────
section('Envoi automatique arrêté');
const w1 = (await withdraw({ amount: 5000 })).json;
check('demande enregistrée, sans date d’envoi (l’équipe décide)', w1.status === 'pending' && w1.sendAfter === null && w1.waitReason === null, w1);
await wait(1500);
check('aucun envoi tant que l’admin ne décide pas', payoutsOf(w1.id) === '0' && (await readWithdrawal(w1.id)).status === 'pending');
check('e-mail « demande reçue » : paiement par l’équipe sous 72 heures', (await mails(paul.email)).some((m) => /Demande de retrait de 5.000 FCFA re/.test(m.subject) && /72 heures/.test(m.body) && /Ce n'est pas vous/.test(m.body)));
r = await call('GET', '/admin/wallet/withdrawals?status=todo', { token: adminToken });
check('dans la liste « à décider » de l’admin', r.json.some((w) => w.id === w1.id), r.json.map((w) => w.id));
r = await call('POST', `/admin/wallet/withdrawals/${w1.id}/saspay`, { token: paul.token });
check('envoi en un clic refusé à un vendeur', r.status === 401, r.status);
r = await call('POST', `/admin/wallet/withdrawals/${w1.id}/saspay`, { token: adminToken });
check('envoi par SasPay demandé par l’admin', r.status === 200, [r.status, msg(r)]);
let w = await waitStatus(w1.id, 'paid');
check('retrait payé après la vérification auprès de SasPay', w.status === 'paid' && w.paidVia === 'saspay' && /^TXN-RETRAIT-/.test(w.transferReference ?? ''), w);
check('frais à la charge du vendeur : 75 FCFA, 4 925 reçus', w.fee === 75 && w.netAmount === 4925, [w.fee, w.netAmount]);
let fake = (await fakeSaspay('/_payouts')).payouts;
const p1 = fake.find((p) => p.metadata?.withdrawal_id === w1.id);
const row1 = sql(`select id || '|' || trigger || '|' || fee_mode from payouts where withdrawal_id = '${w1.id}'`).split('|');
check('SasPay a reçu : Orange, numéro local, frais déduits, clé d’idempotence = id de l’envoi', p1?.method === 'orange_cm' && p1?.msisdn === '237699112233' && p1?.fee_charge_mode === 'DEDUCTED' && p1?.idempotency_key === row1[0] && row1[1] === 'admin', [p1, row1]);
await wait(800);
check('reçu par e-mail avec les frais et le montant reçu', (await mails(paul.email)).some((m) => /envoyé/.test(m.subject) && /Montant reçu/.test(m.body) && /4.925 FCFA/.test(m.body)));
r = await call('POST', `/admin/wallet/withdrawals/${w1.id}/saspay`, { token: adminToken });
check('second envoi du même retrait : 409', r.status === 409, [r.status, msg(r)]);

// ── Activation ─────────────────────────────────────────────────────────
section('Activation de l’envoi automatique');
r = await call('PUT', '/admin/payouts/settings', { token: paul.token, body: { autoPayouts: true, autoPayoutSellerDaily: 250000, autoPayoutDailyTotal: 1000000 } });
check('réglage refusé à un vendeur', r.status === 401, r.status);
r = await settings({ autoPayoutSellerDaily: 100 });
check('plafond trop bas refusé', r.status === 400 && /5 000/.test(msg(r)), msg(r));
r = await settings({});
check('envoi automatique activé', r.status === 200 && r.json.automatic === true, r.json);
r = await call('GET', '/seller/wallet/payout-info', { token: paul.token });
check('le vendeur voit l’envoi automatique et le délai de sécurité', r.json.automatic === true && r.json.delayHours > 0 && r.json.delayHours < 0.01, r.json);

section('Retrait vers un numéro déjà payé');
const w2 = (await withdraw({ amount: 6000 })).json;
check('part tout de suite (aucun délai)', w2.status === 'pending' && w2.waitReason === null && new Date(w2.sendAfter) <= new Date(Date.now() + 1000), w2);
w = await waitStatus(w2.id, 'paid');
check('payé automatiquement par SasPay', w.status === 'paid' && w.paidVia === 'saspay' && sql(`select trigger from payouts where withdrawal_id = '${w2.id}'`) === 'auto', w);
check('e-mail : l’argent part tout de suite', (await mails(paul.email)).some((m) => /6.000 FCFA re/.test(m.subject) && /tout de suite/.test(m.body)));

section('Premier retrait vers un nouveau numéro');
const w3 = (await withdraw({ amount: 5000, operator: 'mtn', phone: '677445566' })).json;
const delay3 = new Date(w3.sendAfter) - new Date(w3.createdAt);
check('délai de sécurité avant l’envoi, avec la raison', w3.status === 'pending' && delay3 >= 3500 && /Premier retrait vers ce numéro/.test(w3.waitReason ?? ''), [delay3, w3.waitReason]);
await wait(1500);
check('rien n’est parti pendant le délai', (await readWithdrawal(w3.id)).status === 'pending' && payoutsOf(w3.id) === '0');
w = await waitStatus(w3.id, 'paid');
check('envoyé automatiquement après le délai, vers MTN', w.status === 'paid' && new Date(w.processedAt) - new Date(w3.createdAt) >= 4000 && (await fakeSaspay('/_payouts')).payouts.some((p) => p.metadata?.withdrawal_id === w3.id && p.method === 'mtn_cm'), w);

const w4 = (await withdraw({ amount: 5000, phone: '655001122' })).json;
r = await cancel(w4.id);
check('annulation possible pendant le délai de sécurité', r.status === 201 && r.json.status === 'cancelled', r.json);
await wait(5000);
check('retrait annulé : jamais envoyé', payoutsOf(w4.id) === '0');

section('Titulaire différent de la pièce d’identité');
const w5 = (await withdraw({ amount: 5000, accountName: 'Jean Mbarga' })).json;
check('attend la décision de l’équipe', w5.sendAfter === null && /titulaire/.test(w5.waitReason ?? ''), w5);
await wait(2000);
check('aucun envoi automatique', payoutsOf(w5.id) === '0');
const w5b = (await call('GET', '/admin/wallet/withdrawals?status=todo', { token: adminToken })).json.find((x) => x.id === w5.id);
check('l’admin voit la raison de l’attente', /titulaire/.test(w5b?.waitReason ?? ''), w5b?.waitReason);
await call('PATCH', `/admin/wallet/withdrawals/${w5.id}`, { token: adminToken, body: { action: 'reject', note: 'Le compte Mobile Money doit être à votre nom.' } });
check('« ekane PAUL » vaut « Paul Ekane » (ordre, casse)', (await withdraw({ amount: 5000, accountName: 'ekane PAUL' }).then(async (x) => {
  const done = await waitStatus(x.json.id, 'paid');
  return done.status === 'paid';
})));

section('Plafond par vendeur sur 24 heures');
// Envois automatiques des 24 dernières heures : 6 000 + 5 000 + 5 000 = 16 000.
await settings({ autoPayoutSellerDaily: 20000 });
const w6 = (await withdraw({ amount: 5000 })).json;
check('au-delà du plafond : l’équipe valide', w6.sendAfter === null && /Au-delà de 20.000 FCFA/.test(w6.waitReason ?? ''), w6.waitReason);
r = await call('POST', `/admin/wallet/withdrawals/${w6.id}/saspay`, { token: adminToken });
w = await waitStatus(w6.id, 'paid');
check('l’admin l’envoie en un clic', r.status === 200 && w.status === 'paid', [r.status, w.status]);
await settings({ autoPayoutDailyTotal: 20000, autoPayoutSellerDaily: 250000 });
const w7 = (await withdraw({ amount: 5000 })).json;
check('plafond de toute la marketplace atteint : l’équipe valide', w7.sendAfter === null && /Plafond/.test(w7.waitReason ?? ''), w7.waitReason);
await cancel(w7.id);
await settings({});

section('Changement de code PIN');
r = await call('PATCH', '/seller/me/pin', { token: paul.token, body: { currentPin: PIN, newPin: '730518' } });
check('code PIN changé', r.status === 200, [r.status, msg(r)]);
const w8 = (await withdraw({ amount: 5000, pin: '730518' })).json;
check('retraits retenus 24 heures après le changement', w8.sendAfter && new Date(w8.sendAfter) > new Date() && /code PIN/.test(w8.waitReason ?? ''), w8);
w = await waitStatus(w8.id, 'paid');
check('envoyé après la retenue', w.status === 'paid', w.status);
await call('PATCH', '/seller/me/pin', { token: paul.token, body: { currentPin: '730518', newPin: PIN } });
await wait(4200);

section('Coupure réseau : jamais de double envoi');
await fakeSaspay('/_drop', { match: '/payouts/initialize/', times: 1 });
const w9 = (await withdraw({ amount: 5000 })).json;
w = await waitStatus(w9.id, 'paid', 20000);
const keyOf9 = sql(`select id from payouts where withdrawal_id = '${w9.id}'`);
const sent9 = (await fakeSaspay('/_requests')).requests.filter((q) => q.path === '/payouts/initialize/' && q.idempotencyKey === keyOf9).length;
fake = (await fakeSaspay('/_payouts')).payouts.filter((p) => p.metadata?.withdrawal_id === w9.id);
check('réponse perdue : demande refaite avec la même clé', sent9 >= 2, sent9);
check('un seul envoi chez SasPay, retrait payé', fake.length === 1 && w.status === 'paid', [fake.length, w.status]);

section('Notification signée de SasPay');
await fakeSaspay('/_payouts/mode', { outcome: 'pending' });
const w10 = (await withdraw({ amount: 5000 })).json;
w = await waitStatus(w10.id, 'processing');
check('envoi en cours chez l’opérateur', w.status === 'processing', w.status);
r = await cancel(w10.id);
check('envoi en cours : le vendeur ne peut plus annuler', r.status === 409, r.status);
r = await call('PATCH', `/admin/wallet/withdrawals/${w10.id}`, { token: adminToken, body: { action: 'paid', reference: 'MP-A-LA-MAIN' } });
check('ni payé à la main pendant l’envoi SasPay', r.status === 409, r.status);
const p10 = (await fakeSaspay('/_payouts')).payouts.find((p) => p.metadata?.withdrawal_id === w10.id);
r = await call('POST', `/admin/payouts/${sql(`select id from payouts where withdrawal_id = '${w10.id}'`)}/check`, { token: adminToken });
check('revérification par l’admin : toujours en attente', r.status === 200 && r.json.status === 'pending', r.json);
const hook = (await fakeSaspay('/_payout', { id: p10.id, outcome: 'success', notify: true })).webhook;
check('notification signée acceptée', hook?.status === 200, hook);
w = await waitStatus(w10.id, 'paid', 5000);
check('retrait payé après la notification (vérifiée auprès de SasPay)', w.status === 'paid', w.status);
r = await fakeSaspay('/_webhook', { event: 'transaction.success', data: { id: '00000000-0000-4000-8000-000000000000', type: 'RETRAIT', status: 'SUCCESS' } });
check('notification d’un envoi inconnu : sans effet', r.status === 200, r);
await fakeSaspay('/_payouts/mode', { outcome: 'success' });

section('Envoi refusé par l’opérateur');
const failStart = new Date(Date.now() - 1000);
await fakeSaspay('/_payouts/mode', { outcome: 'failed' });
const failed = [];
for (let i = 1; i <= 3; i++) {
  const x = (await withdraw({ amount: 5000 })).json;
  const back = await until(() => readWithdrawal(x.id), (y) => y.status === 'pending' && /pas abouti/.test(y.waitReason ?? ''), 15000);
  failed.push(back);
  if (i < 3) await cancel(x.id);
}
check('après un échec, le retrait revient « à envoyer » avec la raison', failed.every((x) => x.status === 'pending' && x.sendAfter === null && /pas abouti/.test(x.waitReason)), failed.map((x) => [x.status, x.waitReason]));
await wait(800);
check('vendeur prévenu : aucun argent parti', (await mails(paul.email)).some((m) => /pas pu être envoyé/.test(m.subject) && /Aucun argent n'est parti/.test(m.body)));
s = await status();
check('3 échecs d’affilée : envoi automatique en pause', s.automatic === false && /3 envois automatiques ont échoué/.test(s.settings.paused?.reason ?? ''), s.settings);
const adminMails = (await mails('admin@blackstore.cm')).filter((m) => m.created >= failStart);
check('équipe prévenue (échec et pause)', adminMails.some((m) => /Retrait non envoyé par SasPay/.test(m.subject)) && adminMails.some((m) => /en pause/.test(m.subject)), adminMails.map((m) => m.subject));
await fakeSaspay('/_payouts/mode', { outcome: 'success' });
await cancel(failed[2].id);
const w11 = (await withdraw({ amount: 5000 })).json;
await wait(2500);
check('en pause : le nouveau retrait attend sans rien envoyer', (await readWithdrawal(w11.id)).status === 'pending' && payoutsOf(w11.id) === '0');
await settings({});
w = await waitStatus(w11.id, 'paid');
check('réactivé par l’admin : le retrait part', w.status === 'paid', w.status);

section('Réglage refusé par SasPay');
await fakeSaspay('/_fail', { match: '/payouts/initialize/', method: 'POST', status: 403, code: 'ip_not_whitelisted', message: 'IP non autorisée pour les payouts', times: 1 });
const w12 = (await withdraw({ amount: 5000 })).json;
w = await until(() => readWithdrawal(w12.id), (y) => y.status === 'pending' && /pas abouti/.test(y.waitReason ?? ''));
s = await status();
check('IP non autorisée : pause immédiate avec la raison', /adresse IP du serveur/.test(s.settings.paused?.reason ?? '') && w.sendAfter === null, s.settings.paused);
await settings({});
r = await call('POST', `/admin/wallet/withdrawals/${w12.id}/saspay`, { token: adminToken });
w = await waitStatus(w12.id, 'paid');
check('après correction, l’admin le renvoie', r.status === 200 && w.status === 'paid', [r.status, w.status]);

await fakeSaspay('/_balance', { amount: 1000 });
const w13 = (await withdraw({ amount: 5000 })).json;
await until(() => readWithdrawal(w13.id), (y) => y.status === 'pending' && /pas abouti/.test(y.waitReason ?? ''));
s = await status();
check('solde SasPay insuffisant : pause', /solde SasPay insuffisant/.test(s.settings.paused?.reason ?? ''), s.settings.paused);
await fakeSaspay('/_balance', { amount: 1000000 });
await cancel(w13.id);
await settings({});

section('SasPay injoignable : demande sans réponse');
await fakeSaspay('/_fail', { match: '/payouts/initialize/', method: 'POST', status: 503, code: 'server_error', message: 'Service indisponible', times: 1000 });
const w15 = (await withdraw({ amount: 5000 })).json;
w = await waitStatus(w15.id, 'processing');
await wait(3500);
const p15 = sql(`select id || '|' || status || '|' || send_attempts from payouts where withdrawal_id = '${w15.id}'`).split('|');
check('sans réponse : redemandé avec la même clé, retrait toujours en cours', p15[1] === 'sending' && Number(p15[2]) >= 2 && (await readWithdrawal(w15.id)).status === 'processing', p15);
s = await status();
check('pas de pause pour une panne passagère', s.automatic === true, s.settings.paused);
r = await call('POST', `/admin/payouts/${p15[0]}/abandon`, { token: paul.token });
check('abandon refusé à un vendeur', r.status === 401, r.status);
r = await call('POST', `/admin/payouts/${p15[0]}/abandon`, { token: adminToken });
check('demande abandonnée par l’admin', r.status === 200 && r.json.status === 'failed', r.json);
w = await readWithdrawal(w15.id);
check('le retrait revient « à décider »', w.status === 'pending' && w.sendAfter === null && /abandonné/.test(w.waitReason ?? ''), w);
r = await call('POST', `/admin/payouts/${p15[0]}/abandon`, { token: adminToken });
check('second abandon : 409', r.status === 409, r.status);
await fakeSaspay('/_reset', {});
r = await call('POST', `/admin/wallet/withdrawals/${w15.id}/saspay`, { token: adminToken });
w = await waitStatus(w15.id, 'paid');
check('renvoyé avec une nouvelle clé : payé', r.status === 200 && w.status === 'paid' && sql(`select count(*) from payouts where withdrawal_id = '${w15.id}'`) === '2', w.status);
const pOk = sql(`select id from payouts where withdrawal_id = '${w15.id}' and status = 'success'`);
r = await call('POST', `/admin/payouts/${pOk}/abandon`, { token: adminToken });
check('envoi réussi : abandon impossible (409)', r.status === 409, r.status);
await settings({});

section('Arrêt de l’envoi automatique');
await settings({ autoPayouts: false });
const w14 = (await withdraw({ amount: 5000 })).json;
await wait(2000);
check('arrêté : la demande attend l’équipe', w14.sendAfter === null && payoutsOf(w14.id) === '0', w14);
r = await call('PATCH', `/admin/wallet/withdrawals/${w14.id}`, { token: adminToken, body: { action: 'paid', reference: 'MP261214.0900.C1' } });
check('paiement à la main toujours possible', r.status === 200 && r.json.status === 'paid' && r.json.paidVia === 'manual', r.json);
await settings({});
check('réactivé : aucun retrait déjà payé n’est renvoyé', sql(`select count(*) from payouts where withdrawal_id = '${w14.id}'`) === '0');

// ── Remboursement d'un client ──────────────────────────────────────────
section('Remboursement par SasPay');
const buyer = `acheteur.${run}@test.local`;
const order = (await call('POST', '/orders', { body: { customerName: 'Client Testeur', customerEmail: buyer, customerPhone: '699000099', items: [{ productId: product.id, quantity: 1 }], acceptTerms: true } })).json;
await payOrder(call, order);
const itemId = (await call('POST', '/disputes/commande', { body: { orderNumber: order.orderNumber, email: buyer } })).json.items[0].id;
r = await call('POST', '/disputes', {
  body: { orderNumber: order.orderNumber, email: buyer, orderItemId: itemId, reason: 'unusable', description: 'Le fichier PDF est vide : il ne s’ouvre sur aucun de mes appareils.', refundOperator: 'mtn', refundPhone: '6 77 12 34 56', refundAccountName: 'Client Testeur' },
});
check('demande de remboursement enregistrée', r.status === 201 && !!r.json.reference, r.json);
// Le vendeur a encore 5 jours pour répondre : le litige est « en attente ».
const dispute = (await call('GET', '/admin/disputes?filter=waiting', { token: adminToken })).json.find((d) => d.reference === r.json.reference);
r = await call('POST', `/admin/disputes/${dispute.id}/saspay-refund`, { token: adminToken });
check('pas d’envoi avant la décision : 409', r.status === 409, [r.status, msg(r)]);
await call('PATCH', `/admin/disputes/${dispute.id}`, { token: adminToken, body: { action: 'accept' } });
r = await call('POST', `/admin/disputes/${dispute.id}/saspay-refund`, { token: paul.token });
check('remboursement par SasPay refusé à un vendeur', r.status === 401, r.status);
r = await call('POST', `/admin/disputes/${dispute.id}/saspay-refund`, { token: adminToken });
check('remboursement envoyé par SasPay', r.status === 200, [r.status, msg(r)]);
r = await call('POST', `/admin/disputes/${dispute.id}/saspay-refund`, { token: adminToken });
check('second envoi du même remboursement : 409', r.status === 409, [r.status, msg(r)]);
const refunded = await until(
  () => call('GET', '/admin/disputes?filter=closed', { token: adminToken }).then((x) => x.json.find((d) => d.id === dispute.id)),
  (d) => d?.status === 'refunded',
);
check('litige « remboursé » avec la référence SasPay', refunded?.status === 'refunded' && /^TXN-RETRAIT-/.test(refunded.refund.reference ?? '') && refunded.refund.saspay?.status === 'success', refunded?.refund);
const pRefund = (await fakeSaspay('/_payouts')).payouts.find((p) => p.metadata?.dispute_id === dispute.id);
check('le client récupère tout le prix : frais en plus, payés par BlackStore', pRefund?.fee_charge_mode === 'ADD_ON' && pRefund?.net_amount === '20000.00' && pRefund?.method === 'mtn_cm', pRefund);
await wait(800);
check('e-mail « Remboursement envoyé » au client avec la référence', (await mails(buyer)).some((m) => /Remboursement envoyé/.test(m.subject) && m.body.includes(refunded.refund.reference)));
r = await call('PATCH', `/admin/disputes/${dispute.id}`, { token: adminToken, body: { action: 'refunded', reference: 'MP-MAIN' } });
check('déjà remboursé : plus d’envoi à la main', r.status === 409, r.status);

section('Comptes');
r = await call('GET', '/seller/wallet', { token: paul.token });
const paidSum = Number(sql(`select coalesce(sum(amount), 0) from withdrawals where seller_id = '${paul.id}' and status = 'paid'`));
check('déjà retiré = somme des retraits payés', r.json.stats.withdrawn === paidSum, [r.json.stats.withdrawn, paidSum]);
const live = sql(`select count(*) from payouts where status in ('sending', 'pending')`);
check('aucun envoi resté en suspens', live === '0', live);
s = await status();
check('derniers envois listés pour l’admin', s.recent.length > 5 && s.recent.some((p) => p.kind === 'refund') && s.recent.some((p) => p.status === 'failed'), s.recent.length);

// Les essais suivants attendent l'envoi automatique arrêté (réglage par défaut).
await settings({ autoPayouts: false });

console.log(`\n${ok} vérifications réussies, ${ko} échouées`);
process.exit(ko > 0 ? 1 : 0);
