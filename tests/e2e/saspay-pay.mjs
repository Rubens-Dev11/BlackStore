// Paiement d'une commande par le faux SasPay (port 3998), comme un acheteur : ouverture de la page de paiement
// par l'API, paiement sur la « page SasPay », notification signée envoyée à l'API, puis attente de la commande payée.
const FAKE = process.env.FAKE_SASPAY_URL ?? 'http://localhost:3998';

/** Commande réservée aux essais du faux SasPay (GET sans corps, POST avec). */
export async function fakeSaspay(path, body) {
  const response = await fetch(`${FAKE}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.json();
}

/**
 * `call` : la fonction d'appel de l'API de l'essai ; `order` : la commande créée (id, orderNumber, buyerEmail).
 * Renvoie la session et le paiement SasPay (pour rejouer une notification, par exemple).
 */
export async function payOrder(call, order, { outcome = 'success', network = 'mtn_cm', notify = true, wait = true } = {}) {
  const init = await call('POST', '/payments/initiate', { body: { orderId: order.id } });
  if (init.status !== 201 || !init.json?.paymentToken) throw new Error(`ouverture du paiement refusée : ${init.status} ${JSON.stringify(init.json)}`);
  const sessionId = init.json.paymentToken;
  const paid = await fakeSaspay('/_pay', { session_id: sessionId, outcome, network, notify });
  const result = { sessionId, paymentUrl: init.json.paymentUrl, transactionId: paid.transaction?.id, reference: paid.transaction?.reference, webhook: paid.webhook };
  if (!wait || outcome !== 'success') return result;
  const email = encodeURIComponent(order.buyerEmail);
  for (let i = 0; i < 100; i++) {
    const r = await call('GET', `/orders/by-number/${order.orderNumber}?email=${email}`);
    if (r.json?.status === 'paid') return result;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`commande ${order.orderNumber} toujours pas payée après le paiement SasPay`);
}
