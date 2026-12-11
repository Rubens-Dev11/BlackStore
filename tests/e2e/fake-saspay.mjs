// Faux SasPay pour les essais locaux : pages de paiement hébergées (checkout-sessions), statut, annulation,
// vérification d'un paiement, réseaux, tarifs, et notifications signées envoyées à l'API comme le vrai SasPay.
// Usage : node fake-saspay.mjs [port]   (clé et secret : SASPAY_API_KEY / SASPAY_WEBHOOK_SECRET, sinon valeurs des essais)
//
// Commandes réservées aux essais (sans clé) :
//   POST /_pay      { session_id, outcome: success|failed|pending, network?, notify?, currency?, requested_amount? }
//   POST /_webhook  { event, data, timestamp?, secret?, badSignature? }  → envoie une notification signée à l'API
//   POST /_expire   { session_id }      POST /_fail { match, method?, status, code, message?, times }      POST /_tamper { amount }
//   GET  /_requests                     GET /_sessions?order_number=…                    POST /_reset
// Page de paiement factice (navigateur) : GET /checkout/<slug>, boutons « payer » ou « refusé ».
import { createServer } from 'http';
import { createHmac, randomUUID } from 'crypto';

const port = Number(process.argv[2] ?? 3998);
const KEY = process.env.SASPAY_API_KEY || 'sk_test_local_essais';
const SECRET = process.env.SASPAY_WEBHOOK_SECRET || 'whsec_local_essais';
const WEBHOOK_URL = process.env.SASPAY_WEBHOOK_URL || 'http://localhost:3100/payments/saspay/webhook';

const NETWORKS = [
  { id: '11111111-1111-4111-8111-111111111111', code: 'mtn_cm', name: 'MTN MoMo Cameroon' },
  { id: '22222222-2222-4222-8222-222222222222', code: 'orange_cm', name: 'Orange Money Cameroon' },
  { id: '33333333-3333-4333-8333-333333333333', code: 'card', name: 'Carte bancaire' },
];
const sessions = new Map();
const transactions = new Map();
let failures = [];
let tamperAmount = null;
const requests = [];
let txCounter = 0;

const envelope = (data, code = 200) => ({ success: true, data, code });
const failure = (code, message, status) => ({ success: false, error: { message, code }, code: status });

function sessionState(s) {
  if (s.status === 'PENDING' && s.expires_at && new Date(s.expires_at).getTime() < Date.now()) s.status = 'EXPIRED';
  return s;
}

async function sendWebhook({ event, data, timestamp, secret, badSignature }) {
  const body = JSON.stringify({ event, data });
  const ts = String(timestamp ?? Math.floor(Date.now() / 1000));
  let signature = createHmac('sha256', secret ?? SECRET).update(`${ts}.${body}`).digest('hex');
  if (badSignature) signature = signature.replace(/^./, (c) => (c === 'a' ? 'b' : 'a'));
  const response = await fetch(WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': signature, 'X-Webhook-Timestamp': ts, 'X-Webhook-Event': event },
    body,
  });
  return { status: response.status, body: await response.text() };
}

function webhookData(tx, session) {
  const network = NETWORKS.find((n) => n.id === tx.network)?.code ?? '';
  return {
    id: tx.id,
    reference: tx.reference,
    type: 'PAIEMENT',
    status: tx.status,
    amount: tx.requested_amount,
    fee: '0.00',
    charged: tx.debited_amount,
    net_amount: tx.net_amount,
    fee_charge_mode: 'DEDUCTED',
    currency: tx.currency,
    country: session?.country ?? 'CM',
    network,
    msisdn: '237690000000',
  };
}

/** Paiement simulé sur une session : transaction créée, session payée si réussi, notification signée si demandé. */
async function simulatePayment(s, { outcome = 'success', network: code = 'mtn_cm', currency, requested_amount, notify } = {}) {
  const network = NETWORKS.find((n) => n.code === code) ?? NETWORKS[0];
  const requested = requested_amount ?? s.amount;
  const tx = {
    id: randomUUID(),
    reference: `TXN-ESSAI-${String(++txCounter).padStart(6, '0')}`,
    status: outcome === 'success' ? 'SUCCESS' : outcome === 'failed' ? 'FAILED' : 'PENDING',
    requested_amount: requested,
    debited_amount: requested,
    net_amount: (Number(requested) * 0.98).toFixed(2),
    currency: currency ?? s.currency,
    network: network.id,
    transaction_type: 'PAIEMENT',
    flow_direction: 'INBOUND',
  };
  transactions.set(tx.id, tx);
  s.transaction = tx.id;
  if (outcome === 'success') {
    s.status = 'PAID';
    s.paid_at = new Date().toISOString();
  }
  let webhook = null;
  if (notify && outcome !== 'pending') webhook = await sendWebhook({ event: outcome === 'success' ? 'transaction.success' : 'transaction.failed', data: webhookData(tx, s) });
  return { tx, webhook };
}

const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function checkoutPage(s, message = '') {
  const form = `<form method="post" action="/checkout/${encodeURIComponent(s.slug)}/pay">
<button class="ok" name="outcome" value="success-mtn_cm">Payer avec MTN MoMo (réussi)</button>
<button class="ok" name="outcome" value="success-orange_cm">Payer avec Orange Money (réussi)</button>
<button class="ko" name="outcome" value="failed-mtn_cm">Paiement refusé</button></form>`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Faux SasPay</title>
<style>body{font-family:system-ui;max-width:420px;margin:40px auto;padding:0 16px}button{display:block;width:100%;margin:8px 0;padding:12px;font-size:16px;border-radius:8px;border:1px solid #888;cursor:pointer}.ok{background:#16a34a;color:#fff}.ko{background:#fff}p.note{color:#666;font-size:13px}</style></head>
<body><h1>Faux SasPay (essais)</h1><p>${escapeHtml(s.description)}</p>
<p><strong>${escapeHtml(Number(s.amount).toLocaleString('fr-FR'))} ${escapeHtml(s.currency)}</strong> — ${escapeHtml(s.customer_name)}</p>
${message ? `<p><strong>${escapeHtml(message)}</strong></p>` : ''}
${s.status === 'PENDING' ? form : `<p>Session : ${escapeHtml(s.status)}</p>`}
<p class="note">Page factice du faux SasPay local : aucun argent réel.</p></body></html>`;
}

createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', async () => {
    const url = new URL(req.url, `http://localhost:${port}`);
    const path = url.pathname;

    // ── Page de paiement hébergée (formulaire HTML, pour les essais dans le navigateur) ──
    const page = path.match(/^\/checkout\/([^/]+?)(\/pay)?\/?$/);
    if (page) {
      const html = (status, text) => {
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(text);
      };
      const slug = decodeURIComponent(page[1]);
      const s = [...sessions.values()].find((x) => x.slug === slug);
      if (!s) return html(404, '<p>Session inconnue</p>');
      sessionState(s);
      if (req.method === 'POST' && page[2] && s.status === 'PENDING') {
        const [outcome, network] = (new URLSearchParams(raw).get('outcome') ?? 'success-mtn_cm').split('-');
        await simulatePayment(s, { outcome, network, notify: true });
        if (outcome === 'success' && s.return_url) {
          // Comme SasPay : retour automatique vers le site après un paiement réussi seulement.
          return html(200, `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="1;url=${escapeHtml(s.return_url)}"><p>Paiement réussi, retour vers le site…</p>`);
        }
        return html(200, checkoutPage(s, outcome === 'success' ? 'Paiement réussi.' : 'Paiement refusé : vous pouvez réessayer.'));
      }
      return html(200, checkoutPage(s));
    }

    const send = (status, json) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return send(400, failure('parse_error', 'JSON mal formé', 400));
    }

    // ── Commandes des essais ─────────────────────────────
    if (path.startsWith('/_')) {
      if (path === '/_requests') return send(200, { requests });
      if (path === '/_reset') {
        failures = [];
        tamperAmount = null;
        requests.length = 0;
        return send(200, { ok: true });
      }
      if (path === '/_sessions') {
        const wanted = url.searchParams.get('order_number');
        return send(200, { sessions: [...sessions.values()].filter((s) => !wanted || s.metadata?.order_number === wanted).map(sessionState) });
      }
      if (path === '/_fail') {
        failures.push({ match: body.match ?? '', status: body.status ?? 500, code: body.code ?? 'server_error', message: body.message, method: body.method, times: body.times ?? 1 });
        return send(200, { ok: true });
      }
      if (path === '/_tamper') {
        tamperAmount = body.amount ?? null;
        return send(200, { ok: true });
      }
      if (path === '/_expire') {
        const s = sessions.get(body.session_id);
        if (!s) return send(404, { error: 'session inconnue' });
        s.status = 'EXPIRED';
        return send(200, { session: s });
      }
      if (path === '/_pay') {
        const s = sessions.get(body.session_id);
        if (!s) return send(404, { error: 'session inconnue' });
        const { tx, webhook } = await simulatePayment(s, body);
        return send(200, { transaction: tx, session: s, webhook });
      }
      if (path === '/_webhook') {
        let data = body.data;
        if (!data && body.transaction_id) {
          const tx = transactions.get(body.transaction_id);
          data = tx ? webhookData(tx, [...sessions.values()].find((s) => s.transaction === tx.id)) : { id: body.transaction_id };
        }
        return send(200, await sendWebhook({ ...body, data: data ?? {} }));
      }
      return send(404, { error: 'commande inconnue' });
    }

    // ── API SasPay ───────────────────────────────────────
    const authOk = req.headers.authorization === `Bearer ${KEY}`;
    requests.push({ method: req.method, path: `${path}${url.search}`, authOk, idempotencyKey: req.headers['idempotency-key'] ?? null, body });
    if (!authOk) return send(401, failure('authentication_failed', 'Clé API invalide ou expirée.', 401));
    // method : pour viser la création (POST) sans que le suivi des sessions (GET) consomme l'erreur.
    const injected = failures.find((f) => f.times > 0 && path.includes(f.match) && (!f.method || f.method === req.method));
    if (injected) {
      injected.times--;
      return send(injected.status, failure(injected.code, injected.message ?? `Erreur simulée ${injected.status}`, injected.status));
    }

    if (req.method === 'POST' && path === '/checkout-sessions/') {
      const missing = ['amount', 'currency', 'customer_email', 'customer_name'].filter((f) => !body[f]);
      if (missing.length) return send(400, Object.fromEntries(missing.map((f) => [f, ['Ce champ est obligatoire.']])));
      if (typeof body.amount !== 'string' || !/^\d+\.\d{2}$/.test(body.amount)) return send(400, { amount: ['Un nombre décimal en chaîne est requis.'] });
      const id = randomUUID();
      const slug = Buffer.from(id).toString('base64').slice(0, 20);
      const session = {
        id,
        slug,
        checkout_url: `http://localhost:${port}/checkout/${encodeURIComponent(slug)}`,
        amount: tamperAmount ?? body.amount,
        currency: body.currency,
        description: body.description ?? '',
        country: body.country ?? '',
        customer_email: body.customer_email,
        customer_name: body.customer_name,
        customer_phone: body.customer_phone ?? '',
        return_url: body.return_url ?? '',
        metadata: body.metadata ?? {},
        fee_charge_mode: body.fee_charge_mode ?? '',
        status: 'PENDING',
        expires_at: body.expires_at ?? null,
        transaction: null,
        paid_at: null,
        created_at: new Date().toISOString(),
      };
      sessions.set(id, session);
      return send(201, envelope(session, 201));
    }
    let m;
    if (req.method === 'GET' && (m = path.match(/^\/checkout-sessions\/([^/]+)\/status\/$/))) {
      const s = sessions.get(decodeURIComponent(m[1]));
      if (!s) return send(404, failure('not_found', 'Session introuvable.', 404));
      sessionState(s);
      const tx = s.transaction ? transactions.get(s.transaction) : null;
      return send(200, envelope({ id: s.id, slug: s.slug, status: s.status, transaction_id: tx?.id ?? null, transaction_status: tx?.status ?? null, transaction_reference: tx?.reference ?? null }));
    }
    if (req.method === 'POST' && (m = path.match(/^\/checkout-sessions\/([^/]+)\/cancel\/$/))) {
      const s = sessions.get(decodeURIComponent(m[1]));
      if (!s) return send(404, failure('not_found', 'Session introuvable.', 404));
      sessionState(s);
      if (s.status !== 'PENDING') return send(409, failure('not_pending', `Session déjà '${s.status}'.`, 409));
      s.status = 'CANCELLED';
      return send(200, envelope(s));
    }
    if (req.method === 'GET' && (m = path.match(/^\/payments\/([^/]+)\/verify\/$/))) {
      const tx = transactions.get(decodeURIComponent(m[1]));
      if (!tx) return send(404, failure('not_found', 'Transaction introuvable.', 404));
      return send(200, envelope({ message: 'Payment transaction fetched successfully', ...tx }));
    }
    if (req.method === 'GET' && path === '/networks/') {
      return send(200, envelope({ count: NETWORKS.length, next: null, previous: null, results: NETWORKS.map((n) => ({ ...n, country: 'cm', is_active: true })) }));
    }
    if (req.method === 'GET' && path === '/pricing/my-rates/') return send(200, envelope([]));
    return send(404, failure('not_found', 'Route inconnue du faux SasPay.', 404));
  });
}).listen(port, '127.0.0.1', () => console.log(`faux SasPay sur 127.0.0.1:${port}`));
