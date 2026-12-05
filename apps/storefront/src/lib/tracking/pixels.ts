/**
 * Chargement des outils de mesure (Meta, TikTok, Google Analytics 4, Google Tag Manager) et envoi des
 * événements. Les balises sont construites ici à partir des seuls identifiants : aucun code fourni par un
 * vendeur n'est exécuté. Appelé uniquement après l'accord du visiteur (voir tracking-provider).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    fbq?: any;
    _fbq?: any;
    ttq?: any;
    TiktokAnalyticsObject?: string;
    dataLayer?: any[];
    gtag?: (...args: any[]) => void;
    /** Essai à blanc : adresses des scripts qui auraient été chargés. */
    __bsTrackingScripts?: string[];
  }
}

export interface PixelIds {
  metaPixelId: string | null;
  tiktokPixelId: string | null;
  googleAnalyticsId: string | null;
}

export interface Targets {
  meta: string[];
  tiktok: string[];
  ga: string[];
  gtm: boolean;
}

export interface TrackItem {
  id: string;
  name: string;
  /** Prix en FCFA (après réduction pour un achat). */
  price: number;
}

export type TrackEventName = 'view_item' | 'add_to_cart' | 'begin_checkout' | 'purchase';

export interface TrackPayload {
  name: TrackEventName;
  items: TrackItem[];
  /** Montant total en FCFA ; par défaut la somme des articles. */
  value?: number;
  orderNumber?: string;
}

/** Le franc CFA est lié à l'euro par un taux fixe : les régies reçoivent des euros, qu'elles acceptent toutes. */
export const FCFA_PER_EUR = 655.957;
export const toEur = (fcfa: number) => Math.round((fcfa / FCFA_PER_EUR) * 100) / 100;

const DRY_RUN_KEY = 'blackstore_tracking_dry_run';

/**
 * Essai à blanc (vérifications de bout en bout) : les files d'attente des outils sont créées comme d'habitude,
 * mais aucun script tiers n'est téléchargé, donc rien ne part chez Meta, TikTok ou Google.
 */
function dryRun(): boolean {
  try {
    return window.localStorage.getItem(DRY_RUN_KEY) === '1';
  } catch {
    return false;
  }
}

function injectScript(src: string): void {
  if (dryRun()) {
    (window.__bsTrackingScripts ??= []).push(src);
    return;
  }
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
}

const loaded = { meta: new Set<string>(), tiktok: new Set<string>(), ga: new Set<string>(), gtm: new Set<string>() };

// ── Meta ──────────────────────────────────────────────────────────────

function fbq(): any {
  if (!window.fbq) {
    // File d'attente officielle de Meta : les appels sont rejoués quand fbevents.js arrive.
    const n: any = function (...args: unknown[]) {
      if (n.callMethod) n.callMethod.apply(n, args);
      else n.queue.push(args);
    };
    window.fbq = n;
    if (!window._fbq) window._fbq = n;
    n.push = n;
    n.loaded = true;
    n.version = '2.0';
    n.queue = [];
    injectScript('https://connect.facebook.net/en_US/fbevents.js');
  }
  return window.fbq;
}

function loadMeta(id: string): void {
  if (loaded.meta.has(id)) return;
  loaded.meta.add(id);
  const f = fbq();
  // Pas de configuration automatique (clics et contenu de la page envoyés d'office) : seulement nos événements.
  f('set', 'autoConfig', false, id);
  f('init', id);
  f('trackSingle', id, 'PageView');
}

// ── TikTok ────────────────────────────────────────────────────────────

const TTQ_METHODS = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group',
  'enableCookie', 'disableCookie', 'holdConsent', 'revokeConsent', 'grantConsent'];

function ttq(): any {
  if (!window.ttq) {
    // File d'attente officielle de TikTok (même principe que Meta).
    window.TiktokAnalyticsObject = 'ttq';
    const q: any = [];
    window.ttq = q;
    q.methods = TTQ_METHODS;
    q.setAndDefer = (target: any, method: string) => {
      target[method] = (...args: unknown[]) => {
        target.push([method, ...args]);
      };
    };
    for (const method of TTQ_METHODS) q.setAndDefer(q, method);
    q.instance = (id: string) => {
      const queue = q._i[id] || [];
      for (const method of TTQ_METHODS) q.setAndDefer(queue, method);
      return queue;
    };
    q.load = (id: string, options?: object) => {
      const url = 'https://analytics.tiktok.com/i18n/pixel/events.js';
      q._i = q._i || {};
      q._i[id] = [];
      q._i[id]._u = url;
      q._t = q._t || {};
      q._t[id] = Date.now();
      q._o = q._o || {};
      q._o[id] = options || {};
      injectScript(`${url}?sdkid=${encodeURIComponent(id)}&lib=ttq`);
    };
  }
  return window.ttq;
}

function loadTikTok(id: string): void {
  if (loaded.tiktok.has(id)) return;
  const t = ttq();
  if (typeof t.load !== 'function') return; // outil déjà chargé sans possibilité d'ajouter un pixel
  loaded.tiktok.add(id);
  t.load(id);
  t.instance(id).page();
}

// ── Google ────────────────────────────────────────────────────────────

function gtag(firstId: string): (...args: any[]) => void {
  if (!window.gtag) {
    window.dataLayer = window.dataLayer || [];
    // gtag.js attend l'objet « arguments » lui-même dans dataLayer, pas un tableau.
    window.gtag = function gtagQueue() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer!.push(arguments);
    };
    window.gtag('js', new Date());
    injectScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(firstId)}`);
  }
  return window.gtag;
}

function loadGoogleAnalytics(id: string): void {
  if (loaded.ga.has(id)) return;
  loaded.ga.add(id);
  const host = window.location.hostname;
  // Cookies limités à la boutique (pas aux autres sites du même domaine) ; la page vue part avec la config.
  gtag(id)('config', id, { cookie_domain: host === 'localhost' ? 'none' : host });
}

function loadTagManager(id: string): void {
  if (loaded.gtm.has(id) || loaded.gtm.size > 0) return;
  loaded.gtm.add(id);
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
  injectScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(id)}`);
}

// ── Chargement et événements ─────────────────────────────────────────

/** Charge les outils pas encore chargés (chacun envoie alors la page vue en cours). Renvoie leurs cibles. */
export function loadPixels(ids: PixelIds & { googleTagManagerId?: string | null }): Targets {
  if (ids.metaPixelId) loadMeta(ids.metaPixelId);
  if (ids.tiktokPixelId) loadTikTok(ids.tiktokPixelId);
  if (ids.googleAnalyticsId) loadGoogleAnalytics(ids.googleAnalyticsId);
  if (ids.googleTagManagerId) loadTagManager(ids.googleTagManagerId);
  return {
    meta: ids.metaPixelId && loaded.meta.has(ids.metaPixelId) ? [ids.metaPixelId] : [],
    tiktok: ids.tiktokPixelId && loaded.tiktok.has(ids.tiktokPixelId) ? [ids.tiktokPixelId] : [],
    ga: ids.googleAnalyticsId && loaded.ga.has(ids.googleAnalyticsId) ? [ids.googleAnalyticsId] : [],
    gtm: Boolean(ids.googleTagManagerId && loaded.gtm.has(ids.googleTagManagerId)),
  };
}

export const anyPixelLoaded = () => Object.values(loaded).some((set) => set.size > 0);

const META_EVENTS: Record<TrackEventName, string> = {
  view_item: 'ViewContent',
  add_to_cart: 'AddToCart',
  begin_checkout: 'InitiateCheckout',
  purchase: 'Purchase',
};
const TIKTOK_EVENTS: Record<TrackEventName, string> = {
  view_item: 'ViewContent',
  add_to_cart: 'AddToCart',
  begin_checkout: 'InitiateCheckout',
  purchase: 'Purchase',
};

/** Envoie un événement aux seuls outils visés (jamais à tous les pixels chargés dans la page). */
export function sendEvent(targets: Targets, payload: TrackPayload): void {
  if (payload.items.length === 0) return;
  const value = toEur(payload.value ?? payload.items.reduce((sum, item) => sum + item.price, 0));
  const currency = 'EUR';
  // Identifiant d'événement : permet aux régies d'écarter un doublon (achat rechargé, futur envoi serveur).
  const eventId = payload.orderNumber ? `${payload.name}-${payload.orderNumber}` : undefined;

  if (targets.meta.length > 0) {
    const params: Record<string, unknown> = {
      content_ids: payload.items.map((item) => item.id),
      content_type: 'product',
      contents: payload.items.map((item) => ({ id: item.id, quantity: 1, item_price: toEur(item.price) })),
      value,
      currency,
    };
    if (payload.items.length === 1) params.content_name = payload.items[0].name;
    if (payload.name === 'begin_checkout' || payload.name === 'purchase') params.num_items = payload.items.length;
    for (const id of targets.meta) {
      window.fbq?.('trackSingle', id, META_EVENTS[payload.name], params, eventId ? { eventID: eventId } : undefined);
    }
  }

  if (targets.tiktok.length > 0) {
    const params = {
      contents: payload.items.map((item) => ({
        content_id: item.id,
        content_name: item.name,
        content_type: 'product',
        price: toEur(item.price),
        quantity: 1,
      })),
      value,
      currency,
    };
    for (const id of targets.tiktok) {
      window.ttq?.instance(id).track(TIKTOK_EVENTS[payload.name], params, eventId ? { event_id: eventId } : undefined);
    }
  }

  const items = payload.items.map((item) => ({ item_id: item.id, item_name: item.name, price: toEur(item.price), quantity: 1 }));
  const ecommerce: Record<string, unknown> = { currency, value, items };
  if (payload.orderNumber) ecommerce.transaction_id = payload.orderNumber;

  for (const id of targets.ga) {
    window.gtag?.('event', payload.name, { ...ecommerce, send_to: id });
  }
  if (targets.gtm) {
    // Format « ecommerce » de GA4, utilisable par les balises du conteneur.
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ ecommerce: null });
    window.dataLayer.push({ event: payload.name, ecommerce });
  }
}
