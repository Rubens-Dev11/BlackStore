// Essais de bout en bout du code PIN des vendeurs contre l'API de test (port 3100) : création avec le mot
// de passe, codes trop simples refusés, code demandé pour retirer et pour créer une clé d'API, blocage après
// 5 erreurs (même envoyées en même temps), changement, code oublié (lien par e-mail + mot de passe).
// Usage : BS_ADMIN_PASSWORD=… BS_PG_PASS=… node e2e-pin.mjs
import { execSync } from 'child_process';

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

// Une adresse IP différente par appel : les limites par minute de l'API ne gênent pas l'essai.
let ipCounter = 0;
const nextIp = () => `10.71.${Math.floor(++ipCounter / 250) % 250}.${(ipCounter % 250) + 1}`;
async function call(method, path, { body, token, ip = nextIp() } = {}) {
  const headers = { 'X-Real-IP': ip };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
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
  const data = await (await fetch(`http://localhost:8028/api/v2/search?kind=to&query=${encodeURIComponent(email)}`)).json();
  return data.items.map((m) => ({ subject: decodeHeader(m.Content.Headers.Subject[0]), body: decodeQP(m.Content.Body) }));
}
async function waitMail(email, test, tries = 20) {
  for (let i = 0; i < tries; i++) {
    const found = (await mails(email)).find(test);
    if (found) return found;
    await wait(250);
  }
  return undefined;
}
const linkToken = (mail) => mail?.body.match(/token=([a-f0-9]{64})/)?.[1];

const PASSWORD = 'vendeur2026';
async function makeSeller(label) {
  const email = `${label}.pin.${run}@test.local`;
  await call('POST', '/seller/auth/register', { body: { firstName: 'Nadia', lastName: 'Fotso', email, phone: '677001199', password: PASSWORD, acceptTerms: true } });
  const token0 = linkToken(await waitMail(email, (m) => /token=/.test(m.body)));
  await call('POST', '/seller/auth/verify-email', { body: { token: token0 } });
  const token = (await call('POST', '/seller/auth/login', { body: { email, password: PASSWORD } })).json.accessToken;
  const id = (await call('GET', '/seller/me', { token })).json.id;
  await call('PATCH', `/admin/sellers/${id}/status`, { token: adminToken, body: { status: 'approved' } });
  return { email, token, id };
}
const attempts = (seller) => Number(sql(`select pin_failed_attempts from sellers where id = '${seller.id}'`));
const withdrawal = (seller, pin) =>
  call('POST', '/seller/wallet/withdrawals', {
    token: seller.token,
    body: { amount: 5000, operator: 'orange', phone: '699112233', accountName: 'Nadia Fotso', ...(pin === undefined ? {} : { pin }) },
  });

// ── Préparation ─────────────────────────────────────────────────────────
section('Préparation');
const adminToken = (await call('POST', '/auth/login', { body: { email: 'admin@blackstore.cm', password: process.env.BS_ADMIN_PASSWORD } })).json.accessToken;
check('connexion admin', !!adminToken);
const nadia = await makeSeller('nadia');
check('vendeuse créée et validée', !!nadia.token && !!nadia.id);

section('Créer le code PIN');
let r = await call('GET', '/seller/me', { token: nadia.token });
check('profil : pas encore de code PIN', r.status === 200 && r.json.pinSetAt === null && !('pinHash' in r.json), r.json);
r = await call('GET', '/seller/wallet', { token: nadia.token });
check('gains : code PIN à créer', r.json.pin?.set === false && r.json.pin?.lockedUntil === null, r.json.pin);
r = await withdrawal(nadia, '482915');
check('retrait sans code PIN créé : 403 PIN_NOT_SET', r.status === 403 && r.json.code === 'PIN_NOT_SET' && /Mon compte/.test(msg(r)), r.json);
r = await call('POST', '/seller/me/pin', { body: { password: PASSWORD, pin: '482915' } });
check('création sans session : 401', r.status === 401, r.status);
r = await call('POST', '/seller/me/pin', { token: nadia.token, body: { password: 'mauvais2026', pin: '482915' } });
check('mot de passe faux : 400', r.status === 400 && /Mot de passe incorrect/.test(msg(r)), msg(r));
for (const bad of ['12345', '1234567', 'abcdef', '48 291']) {
  r = await call('POST', '/seller/me/pin', { token: nadia.token, body: { password: PASSWORD, pin: bad } });
  check(`« ${bad} » refusé (6 chiffres)`, r.status === 400 && /6 chiffres/.test(msg(r)), msg(r));
}
for (const weak of ['000000', '777777', '123456', '567890', '987654', '121212', '123123']) {
  r = await call('POST', '/seller/me/pin', { token: nadia.token, body: { password: PASSWORD, pin: weak } });
  check(`« ${weak} » refusé (trop facile)`, r.status === 400 && /trop facile/.test(msg(r)), msg(r));
}
check('aucun code enregistré après les refus', sql(`select pin_hash is null from sellers where id = '${nadia.id}'`) === 't');
r = await call('POST', '/seller/me/pin', { token: nadia.token, body: { password: PASSWORD, pin: '482915' } });
check('code PIN créé', r.status === 201 && r.json.message === 'Code PIN créé', r.json);
const hash = sql(`select pin_hash from sellers where id = '${nadia.id}'`);
check('seule une empreinte bcrypt est gardée', /^\$2[aby]\$\d\d\$/.test(hash) && hash.length === 60 && !hash.includes('482915'), hash.slice(0, 7));
r = await call('POST', '/seller/me/pin', { token: nadia.token, body: { password: PASSWORD, pin: '730518' } });
check('deuxième création : 409', r.status === 409, msg(r));
r = await call('GET', '/seller/me', { token: nadia.token });
check('profil : code PIN actif, empreinte jamais renvoyée', !!r.json.pinSetAt && !('pinHash' in r.json) && !JSON.stringify(r.json).includes('$2'), r.json);
r = await call('GET', '/seller/wallet', { token: nadia.token });
check('gains : code PIN créé', r.json.pin?.set === true, r.json.pin);
let mail = await waitMail(nadia.email, (m) => m.subject.startsWith('Votre code PIN') && /a été créé/.test(m.body));
check('e-mail « code PIN créé » avec le conseil de sécurité', !!mail && /ne vous demandera jamais votre code PIN/.test(mail.body), mail?.subject);

section('Code demandé pour une opération sensible');
r = await withdrawal(nadia);
check('retrait sans code : 400 PIN_REQUIRED', r.status === 400 && r.json.code === 'PIN_REQUIRED', r.json);
r = await withdrawal(nadia, 'abc');
check('code mal formé : 400 PIN_REQUIRED', r.status === 400 && r.json.code === 'PIN_REQUIRED', r.json);
check('code absent ou mal formé : aucun essai compté', attempts(nadia) === 0, attempts(nadia));
r = await withdrawal(nadia, '111222');
check('code faux : 400 PIN_INCORRECT, 4 essais restants', r.status === 400 && r.json.code === 'PIN_INCORRECT' && /Encore 4 essais/.test(msg(r)), r.json);
check('erreur comptée', attempts(nadia) === 1, attempts(nadia));
r = await withdrawal(nadia, '482915');
check('bon code : le retrait passe aux autres conditions (identité)', r.status === 403 && /identité/.test(msg(r)) && r.json.code === undefined, r.json);
check('bon code : compteur remis à zéro', attempts(nadia) === 0, attempts(nadia));
await call('PUT', '/seller/store', { token: nadia.token, body: { name: `Nadia PIN ${run}`, slug: `nadia-pin-${run}` } });
r = await call('POST', '/seller/integrations/cles-api', { token: nadia.token, body: { name: 'Make' } });
check('clé d’API sans code : 400 PIN_REQUIRED', r.status === 400 && r.json.code === 'PIN_REQUIRED', r.json);
r = await call('POST', '/seller/integrations/cles-api', { token: nadia.token, body: { name: 'Make', pin: '482915' } });
check('clé d’API avec le bon code : créée', r.status === 201 && /^bs_/.test(r.json.key ?? ''), r.json);
const nadiaKeyId = r.json.id;
r = await call('POST', '/admin/integrations/cles-api', { token: adminToken, body: { name: `Admin sans PIN ${run}` } });
check('clé d’API de l’admin : pas de code PIN demandé', r.status === 201, r.json);
if (r.json.id) await call('DELETE', `/admin/integrations/cles-api/${r.json.id}`, { token: adminToken });
await call('DELETE', `/seller/integrations/cles-api/${nadiaKeyId}`, { token: nadia.token });

section('Blocage après 5 erreurs');
const expected = ['Encore 4 essais', 'Encore 3 essais', 'Encore 2 essais', 'Dernier essai'];
for (const [i, text] of expected.entries()) {
  r = await withdrawal(nadia, `90817${i}`);
  check(`erreur ${i + 1} : « ${text} »`, r.status === 400 && r.json.code === 'PIN_INCORRECT' && msg(r).includes(text), msg(r));
}
r = await withdrawal(nadia, '908179');
check('5e erreur : bloqué (403 PIN_LOCKED)', r.status === 403 && r.json.code === 'PIN_LOCKED' && /bloqué après 5 erreurs/.test(msg(r)), r.json);
r = await withdrawal(nadia, '482915');
check('même le bon code est refusé pendant le blocage', r.status === 403 && r.json.code === 'PIN_LOCKED', r.json);
r = await call('POST', '/seller/integrations/cles-api', { token: nadia.token, body: { name: 'Pendant', pin: '482915' } });
check('clé d’API refusée pendant le blocage', r.status === 403 && r.json.code === 'PIN_LOCKED', r.json);
r = await call('GET', '/seller/wallet', { token: nadia.token });
const lockedUntil = new Date(r.json.pin?.lockedUntil ?? 0).getTime();
check('gains : blocage d’environ 30 minutes affiché', lockedUntil > Date.now() + 29 * 60000 && lockedUntil < Date.now() + 31 * 60000, r.json.pin);
r = await call('GET', '/seller/me', { token: nadia.token });
check('profil : fin du blocage', !!r.json.pinLockedUntil, r.json.pinLockedUntil);
mail = await waitMail(nadia.email, (m) => m.subject.startsWith('Code PIN bloqué'));
check('e-mail « Code PIN bloqué » à la vendeuse', !!mail && /5 fois de suite/.test(mail.body) && /changez tout de suite votre mot de passe/.test(mail.body), mail?.subject);
sql(`update sellers set pin_locked_until = now() - interval '1 minute' where id = '${nadia.id}'`);
r = await withdrawal(nadia, '482915');
check('blocage terminé : le bon code est accepté', r.status === 403 && /identité/.test(msg(r)), r.json);
check('blocage terminé : nouvelle série de 5 essais', attempts(nadia) === 0 && sql(`select pin_locked_until is null from sellers where id = '${nadia.id}'`) === 't');

// Huit codes faux envoyés en même temps : 5 essais au plus, puis blocage.
const burst = await Promise.all(Array.from({ length: 8 }, (_, i) => withdrawal(nadia, `51${String(i).padStart(4, '0')}7`.slice(0, 6))));
const wrong = burst.filter((x) => x.status === 400 && x.json.code === 'PIN_INCORRECT').length;
const locked = burst.filter((x) => x.status === 403 && x.json.code === 'PIN_LOCKED').length;
check('rafale de 8 codes faux : 4 refus simples au plus, le reste bloqué', wrong <= 4 && wrong + locked === 8, burst.map((x) => `${x.status}:${x.json.code}`));
check('rafale : code bloqué ensuite', sql(`select pin_locked_until > now() from sellers where id = '${nadia.id}'`) === 't');
sql(`update sellers set pin_locked_until = now() - interval '1 minute' where id = '${nadia.id}'`);

section('Changer le code PIN');
r = await call('PATCH', '/seller/me/pin', { token: nadia.token, body: { currentPin: '482915', newPin: '654321' } });
check('nouveau code trop simple : 400, sans essai compté', r.status === 400 && /trop facile/.test(msg(r)), msg(r));
r = await call('PATCH', '/seller/me/pin', { token: nadia.token, body: { currentPin: '101928', newPin: '730518' } });
check('code actuel faux : 400 PIN_INCORRECT', r.status === 400 && r.json.code === 'PIN_INCORRECT', r.json);
r = await call('PATCH', '/seller/me/pin', { token: nadia.token, body: { currentPin: '482915', newPin: '482915' } });
check('nouveau code identique : 400', r.status === 400 && /différent/.test(msg(r)), msg(r));
r = await call('PATCH', '/seller/me/pin', { token: nadia.token, body: { currentPin: '482915', newPin: '730518' } });
check('code changé', r.status === 200 && r.json.message === 'Code PIN changé', r.json);
r = await withdrawal(nadia, '482915');
check('ancien code refusé', r.status === 400 && r.json.code === 'PIN_INCORRECT', r.json);
r = await withdrawal(nadia, '730518');
check('nouveau code accepté', r.status === 403 && /identité/.test(msg(r)), r.json);
mail = await waitMail(nadia.email, (m) => m.subject.startsWith('Votre code PIN') && /a été changé/.test(m.body));
check('e-mail « code PIN changé »', !!mail, mail?.subject);

section('Code PIN oublié');
r = await call('POST', '/seller/me/pin/oubli');
check('sans session : 401', r.status === 401, r.status);
const sansCode = await makeSeller('sanscode');
r = await call('POST', '/seller/me/pin/oubli', { token: sansCode.token });
check('vendeur sans code PIN : 400', r.status === 400 && /pas encore de code PIN/.test(msg(r)), msg(r));
// Un code bloqué se remplace aussi par « Code PIN oublié ».
sql(`update sellers set pin_locked_until = now() + interval '30 minutes', pin_failed_attempts = 5 where id = '${nadia.id}'`);
r = await call('POST', '/seller/me/pin/oubli', { token: nadia.token });
check('lien envoyé (message avec l’adresse)', r.status === 200 && r.json.message.includes(nadia.email), r.json);
mail = await waitMail(nadia.email, (m) => m.subject.startsWith('Choisir un nouveau code PIN'));
const pinToken = linkToken(mail);
check('e-mail avec le lien /vendeur/nouveau-code-pin (1 heure)', !!pinToken && /\/vendeur\/nouveau-code-pin\?token=/.test(mail.body) && /1 heure/.test(mail.body), mail?.subject);
check('seule l’empreinte du lien est gardée', sql(`select count(*) from seller_tokens where seller_id = '${nadia.id}' and type = 'pin_reset' and token_hash = '${pinToken}'`) === '0');
r = await call('POST', '/seller/auth/reset-pin', { body: { token: 'f'.repeat(64), password: PASSWORD, pin: '604281' } });
check('lien inventé : 400', r.status === 400 && /Lien invalide/.test(msg(r)), msg(r));
r = await call('POST', '/seller/auth/reset-pin', { body: { token: pinToken, password: 'mauvais2026', pin: '604281' } });
check('mot de passe faux : 400', r.status === 400 && /Mot de passe incorrect/.test(msg(r)), msg(r));
r = await call('POST', '/seller/auth/reset-pin', { body: { token: pinToken, password: PASSWORD, pin: '222222' } });
check('code trop simple : 400', r.status === 400 && /trop facile/.test(msg(r)), msg(r));
// Un lien « mot de passe oublié » ne sert pas à changer le code PIN.
await call('POST', '/seller/auth/forgot-password', { body: { email: nadia.email } });
const pwdMail = await waitMail(nadia.email, (m) => m.subject.startsWith('Réinitialisation de votre mot de passe'));
r = await call('POST', '/seller/auth/reset-pin', { body: { token: linkToken(pwdMail), password: PASSWORD, pin: '604281' } });
check('lien « mot de passe oublié » refusé', r.status === 400 && /Lien invalide/.test(msg(r)), msg(r));
r = await call('POST', '/seller/auth/reset-pin', { body: { token: pinToken, password: PASSWORD, pin: '604281' } });
check('nouveau code enregistré (le lien restait valable après les refus)', r.status === 200 && /Nouveau code PIN/.test(msg(r)), r.json);
r = await call('POST', '/seller/auth/reset-pin', { body: { token: pinToken, password: PASSWORD, pin: '815062' } });
check('lien déjà utilisé : 400', r.status === 400 && /Lien invalide/.test(msg(r)), msg(r));
check('blocage levé et compteur à zéro', sql(`select pin_locked_until is null and pin_failed_attempts = 0 from sellers where id = '${nadia.id}'`) === 't');
r = await withdrawal(nadia, '730518');
check('ancien code refusé', r.status === 400 && r.json.code === 'PIN_INCORRECT', r.json);
r = await withdrawal(nadia, '604281');
check('nouveau code accepté', r.status === 403 && /identité/.test(msg(r)), r.json);
mail = await waitMail(nadia.email, (m) => m.subject.startsWith('Votre code PIN') && /a été remplacé/.test(m.body));
check('e-mail « code PIN remplacé »', !!mail, mail?.subject);

console.log(`\nRésultat : ${ok} vérifications réussies, ${ko} échouées`);
process.exit(ko ? 1 : 0);
