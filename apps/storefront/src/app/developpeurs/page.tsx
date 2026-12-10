import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '@/components/legal/legal-page';
import { getApiUrl, getSiteUrl } from '@/lib/env';

export const metadata: Metadata = {
  title: 'Intégrations et API',
  description: 'Relier une boutique BlackStore à Zapier, Make, n8n, Brevo ou Mailchimp, et utiliser l’API publique : webhooks signés, ventes, produits.',
};

const LIST = 'list-disc space-y-1 pl-5';
const LINK = 'text-orange-400 hover:underline';
const CODE = 'overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-300';
const INLINE = 'rounded bg-zinc-800 px-1 py-0.5 font-mono text-xs text-zinc-200';
const CELL = 'border-b border-zinc-800 py-2 pr-4 align-top';

function exampleSale(site: string) {
  return `{
  "id": "6f1c2b9e-…",
  "event": "sale.completed",
  "created_at": "2026-12-10T14:05:00.000Z",
  "data": {
    "order_number": "BS-2026-48213",
    "status": "paid",
    "paid_at": "2026-12-10T14:04:58.000Z",
    "currency": "XAF",
    "total": 5000,
    "discount": 0,
    "earnings": 4500,
    "promo_code": null,
    "contact_shared": true,
    "customer": {
      "name": "Awa Ndzi",
      "first_name": "Awa",
      "last_name": "Ndzi",
      "email": "awa@example.com"
    },
    "store": { "name": "Ma Boutique", "slug": "ma-boutique", "url": "${site}/boutique/ma-boutique" },
    "items": [
      {
        "id": "…",
        "product_id": "…",
        "name": "Guide Excel",
        "url": "${site}/produits/guide-excel",
        "price": 5000,
        "discount": 0,
        "earnings": 4500,
        "refunded": false
      }
    ],
    "source": { "utm_source": "facebook", "utm_medium": null, "utm_campaign": null }
  }
}`;
}

const NODE_VERIFY = `const crypto = require('crypto');

// corpsBrut : le corps de la requête tel quel (texte), avant JSON.parse
function signatureValide(corpsBrut, entete, cle) {
  const parts = Object.fromEntries(entete.split(',').map((p) => p.split('=')));
  const attendu = crypto.createHmac('sha256', cle).update(parts.t + '.' + corpsBrut).digest('hex');
  const recu = String(parts.v1 || '');
  const recent = Math.abs(Date.now() / 1000 - Number(parts.t)) < 300; // 5 minutes
  return recent && recu.length === attendu.length &&
    crypto.timingSafeEqual(Buffer.from(recu), Buffer.from(attendu));
}`;

const PHP_VERIFY = `<?php
$corps = file_get_contents('php://input');
parse_str(str_replace(',', '&', $_SERVER['HTTP_X_BLACKSTORE_SIGNATURE'] ?? ''), $p);
$attendu = hash_hmac('sha256', ($p['t'] ?? '') . '.' . $corps, $cle);
$valide = hash_equals($attendu, $p['v1'] ?? '') && abs(time() - (int) ($p['t'] ?? 0)) < 300;`;

export default function DevelopersPage() {
  const api = `${getApiUrl()}/public/v1`;
  const site = getSiteUrl();

  return (
    <LegalPage
      title="Intégrations et API"
      current="/developpeurs"
      intro="Chaque boutique peut envoyer ses ventes vers ses outils : Zapier, Make, n8n, Brevo, Mailchimp, ou votre propre programme grâce à l'API. Tout se règle dans l'espace vendeur, menu « Intégrations »."
    >
      <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-zinc-300">
        <p className="font-semibold text-white">À savoir</p>
        <ul className={`${LIST} mt-2`}>
          <li>
            Le nom et l&apos;e-mail d&apos;un client ne sont transmis que s&apos;il a coché la case de partage à la commande (elle est décochée par
            défaut). Sinon, la vente arrive sans client (<code className={INLINE}>&quot;customer&quot;: null</code>).
          </li>
          <li>Le numéro de téléphone des clients n&apos;est jamais transmis.</li>
          <li>Montants en FCFA (XAF), sans décimales.</li>
        </ul>
      </div>

      <LegalSection title="1. Zapier, Make et n8n (webhooks)">
        <ol className="list-decimal space-y-1 pl-5">
          <li>
            Dans votre outil, créez un déclencheur qui reçoit un webhook : « Webhooks by Zapier › Catch Hook », « Webhooks › Custom webhook » dans
            Make, ou le nœud « Webhook » de n8n. Copiez l&apos;adresse qu&apos;il vous donne (elle commence par https://).
          </li>
          <li>Dans l&apos;espace vendeur, menu « Intégrations », choisissez « Webhook », collez l&apos;adresse et choisissez les événements.</li>
          <li>Appuyez sur « Envoyer un essai » : une vente fictive arrive dans votre outil, pour préparer la suite du scénario.</li>
        </ol>
        <p>Événements envoyés :</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <tbody>
              <tr><td className={CELL}><code className={INLINE}>sale.completed</code></td><td className={CELL}>une vente est payée (une commande avec plusieurs boutiques : chacune reçoit seulement ses produits)</td></tr>
              <tr><td className={CELL}><code className={INLINE}>sale.refunded</code></td><td className={CELL}>un produit vendu est remboursé (champs en plus : <code className={INLINE}>refunded_item</code>, <code className={INLINE}>refunded_amount</code>, <code className={INLINE}>refunded_at</code>)</td></tr>
              <tr><td className={CELL}><code className={INLINE}>test</code></td><td className={CELL}>essai envoyé depuis l&apos;espace vendeur (champ <code className={INLINE}>&quot;test&quot;: true</code>)</td></tr>
            </tbody>
          </table>
        </div>
        <p>Exemple de vente reçue (requête POST, corps JSON) :</p>
        <pre className={CODE}>{exampleSale(site)}</pre>
        <p>
          Votre outil doit répondre par un code 2xx en moins de 10 secondes. Sinon, BlackStore réessaie 7 fois (après 1 minute, 2, 4… soit environ
          2 heures). Après 20 échecs d&apos;affilée, ou une réponse 410, le webhook est mis en pause et vous recevez un e-mail. Un même événement
          peut exceptionnellement arriver deux fois : servez-vous du champ <code className={INLINE}>id</code> pour ignorer les doublons.
        </p>
      </LegalSection>

      <LegalSection title="2. Vérifier qu'un webhook vient bien de BlackStore">
        <p>
          Chaque webhook a sa clé de signature (<code className={INLINE}>whsec_…</code>), visible dans « Intégrations ». Chaque envoi porte ces
          en-têtes :
        </p>
        <ul className={LIST}>
          <li><code className={INLINE}>X-BlackStore-Event</code> : l&apos;événement ;</li>
          <li><code className={INLINE}>X-BlackStore-Delivery</code> : l&apos;identifiant de l&apos;envoi (le même que le champ <code className={INLINE}>id</code>) ;</li>
          <li>
            <code className={INLINE}>X-BlackStore-Signature</code> : <code className={INLINE}>t=&lt;horodatage&gt;,v1=&lt;signature&gt;</code>, où la
            signature est le HMAC-SHA256 (en hexadécimal) de <code className={INLINE}>&lt;horodatage&gt;.&lt;corps brut&gt;</code> avec la clé.
          </li>
        </ul>
        <p>En Node.js :</p>
        <pre className={CODE}>{NODE_VERIFY}</pre>
        <p>En PHP :</p>
        <pre className={CODE}>{PHP_VERIFY}</pre>
      </LegalSection>

      <LegalSection title="3. Brevo et Mailchimp">
        <p>
          Les clients qui ont accepté de partager leur contact sont ajoutés à votre liste après leur achat (prénom et nom compris quand votre liste a
          les champs habituels : FIRSTNAME et LASTNAME chez Brevo, FNAME et LNAME chez Mailchimp).
        </p>
        <ul className={LIST}>
          <li>
            <strong className="text-zinc-200">Brevo</strong> : clé d&apos;API dans « Paramètres › Clés API » (elle commence par{' '}
            <code className={INLINE}>xkeysib-</code>) ; numéro de liste dans « Contacts › Listes » (colonne ID).
          </li>
          <li>
            <strong className="text-zinc-200">Mailchimp</strong> : clé d&apos;API dans « Profil › Extras › API keys » (elle se termine par exemple par{' '}
            <code className={INLINE}>-us21</code>) ; identifiant d&apos;audience dans « Audience › Settings › Audience name and defaults ».
          </li>
        </ul>
        <p>La clé est vérifiée à l&apos;enregistrement, gardée chiffrée et jamais réaffichée.</p>
      </LegalSection>

      <LegalSection title="4. API publique" id="api">
        <p>
          Créez une clé dans « Intégrations › API » (elle n&apos;est affichée qu&apos;une fois : gardez-la secrète) et envoyez-la dans l&apos;en-tête{' '}
          <code className={INLINE}>Authorization: Bearer bs_…</code>. Adresse de l&apos;API : <code className={INLINE}>{api}</code>. Limite : 120
          appels par minute et par clé.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <tbody>
              <tr><td className={CELL}><code className={INLINE}>GET /me</code></td><td className={CELL}>la boutique de la clé</td></tr>
              <tr><td className={CELL}><code className={INLINE}>GET /products</code></td><td className={CELL}>vos produits (champ <code className={INLINE}>on_sale</code> : visible sur le site ou non)</td></tr>
              <tr><td className={CELL}><code className={INLINE}>GET /sales</code></td><td className={CELL}>vos ventes, les plus récentes d&apos;abord ; paramètres <code className={INLINE}>page</code>, <code className={INLINE}>limit</code> (100 au plus), <code className={INLINE}>since</code> (date ISO 8601) ; réponse : <code className={INLINE}>data</code>, <code className={INLINE}>has_more</code></td></tr>
              <tr><td className={CELL}><code className={INLINE}>GET /sales/&#123;numéro&#125;</code></td><td className={CELL}>une vente (même format que <code className={INLINE}>data</code> dans un webhook)</td></tr>
              <tr><td className={CELL}><code className={INLINE}>GET /webhooks</code></td><td className={CELL}>vos webhooks</td></tr>
              <tr><td className={CELL}><code className={INLINE}>POST /webhooks</code></td><td className={CELL}>abonner une adresse : <code className={INLINE}>&#123;&quot;url&quot;: &quot;https://…&quot;, &quot;events&quot;: [&quot;sale.completed&quot;]&#125;</code> ; renvoie l&apos;<code className={INLINE}>id</code> et la clé de signature</td></tr>
              <tr><td className={CELL}><code className={INLINE}>DELETE /webhooks/&#123;id&#125;</code></td><td className={CELL}>désabonner</td></tr>
            </tbody>
          </table>
        </div>
        <p>Exemple :</p>
        <pre className={CODE}>{`curl -H "Authorization: Bearer bs_VOTRE_CLE" "${api}/sales?limit=10"`}</pre>
        <p>
          Erreurs : 401 (clé absente, supprimée, ou boutique non validée), 404 (introuvable), 400 (paramètre invalide), 429 (trop d&apos;appels).
          Elles renvoient un message en français dans le champ <code className={INLINE}>message</code>.
        </p>
      </LegalSection>

      <LegalSection title="5. Vos responsabilités">
        <p>
          Les données reçues servent seulement à écrire aux clients au sujet de votre boutique. Respectez leur désinscription et gardez vos clés
          secrètes : voir les{' '}
          <Link href="/conditions-vendeurs" className={LINK}>
            conditions vendeurs
          </Link>{' '}
          et la{' '}
          <Link href="/confidentialite" className={LINK}>
            politique de confidentialité
          </Link>
          . Une question ?{' '}
          <Link href="/contact" className={LINK}>
            Écrivez-nous
          </Link>
          .
        </p>
      </LegalSection>
    </LegalPage>
  );
}
