import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '@/components/legal/legal-page';
import { fetchLegalInfo, operatorName } from '@/lib/api/legal';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Politique de confidentialité',
  description: 'Quelles données Kit Studio collecte, pourquoi, combien de temps, et comment exercer vos droits.',
};

const LIST = 'list-disc space-y-1 pl-5';
const LINK = 'text-brand-400 hover:underline';
const CELL = 'border-b border-zinc-800 py-2 pr-4 align-top';

export default async function PrivacyPage() {
  const info = await fetchLegalInfo();

  return (
    <LegalPage
      title="Politique de confidentialité"
      version={info.version}
      current="/confidentialite"
      intro="Kit Studio collecte seulement les données nécessaires pour vendre, livrer et payer, ne les vend à personne et n'utilise d'outils de mesure publicitaire qu'avec votre accord. Voici le détail, conformément à la loi n° 2024/017 du 23 décembre 2024 relative à la protection des données à caractère personnel au Cameroun."
    >
      <LegalSection title="1. Responsable du traitement">
        <p>
          Le responsable de vos données est {operatorName(info)}
          {info.operator.address ? `, ${info.operator.address}` : ''}. Pour toute question : le{' '}
          <Link href="/contact?sujet=personal_data" className={LINK}>formulaire de contact</Link>, sujet « Données personnelles »
          {info.contact.email && (
            <>
              , ou <a href={`mailto:${info.contact.email}`} className={LINK}>{info.contact.email}</a>
            </>
          )}
          .
        </p>
      </LegalSection>

      <LegalSection title="2. Données collectées">
        <ul className={LIST}>
          <li>
            <strong className="text-zinc-200">Visiteurs</strong> : adresse IP, type de navigateur, pages consultées (accueil, produits, boutiques), origine de
            la visite (lien de campagne, ou site d'où vous venez, comme Facebook). Pour les statistiques, l'adresse IP est transformée de façon
            irréversible avec une clé secrète. Les vendeurs ne voient que des totaux (nombre de visites, provenance), jamais vos données.
          </li>
          <li><strong className="text-zinc-200">Acheteurs</strong> : nom, adresse e-mail, téléphone (facultatif), produits achetés, montant, référence et date du paiement, origine de la visite (transmise à la boutique avec la commande, sans votre nom ni votre e-mail si vous n'avez pas choisi de les partager), et votre choix de partager ou non votre nom et votre e-mail avec la boutique ; pour un avis, l'e-mail, la note et le commentaire ; pour l'espace client, la date des liens de connexion et des sessions (le lien lui-même n'est pas conservé en clair).</li>
          <li><strong className="text-zinc-200">Signalements et messages</strong> : contenu du message, adresse e-mail (facultative pour un signalement), numéro de commande cité.</li>
          <li><strong className="text-zinc-200">Demandes de remboursement</strong> : produit concerné, motif et description du problème, numéro Mobile Money et nom du titulaire du compte qui recevra l'argent, réponse du vendeur et décision.</li>
          <li><strong className="text-zinc-200">Vendeurs</strong> : nom, prénom, e-mail, téléphone, mot de passe (enregistré sous une forme chiffrée irréversible), boutique (nom, description, logo, liens vers vos réseaux, WhatsApp), produits, ventes, retraits (numéro Mobile Money et nom du titulaire).</li>
          <li><strong className="text-zinc-200">Vérification d'identité des vendeurs</strong> : type de pièce, nom inscrit dessus, photos de la pièce (recto, verso) et selfie avec la pièce.</li>
          <li><strong className="text-zinc-200">Paiement</strong> : il est traité par notre prestataire de paiement, SasPay, qui reçoit votre nom et votre adresse e-mail ; votre numéro, vous le saisissez directement sur sa page de paiement. Nous recevons seulement le résultat, la référence de la transaction et le moyen utilisé (Orange Money, MTN Mobile Money…), jamais votre code secret.</li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Pourquoi nous les utilisons">
        <ul className={LIST}>
          <li>Traiter vos commandes, vous livrer et vous envoyer les e-mails utiles (exécution de la vente).</li>
          <li>Gérer les comptes vendeurs, leurs boutiques et le paiement de leurs ventes (exécution du contrat vendeur).</li>
          <li>Vérifier l'identité des vendeurs avant un retrait, pour éviter la fraude et le vol d'argent (votre accord est demandé à l'envoi des pièces).</li>
          <li>Protéger le site et ses utilisateurs : antivirus, lutte contre la fraude et les abus (intérêt légitime).</li>
          <li>
            Protéger les fichiers vendus : votre adresse e-mail et votre numéro de commande sont inscrits en bas de chaque page des PDF que vous
            téléchargez (filigrane), pour décourager leur diffusion ; ils ne sont visibles que par ceux qui ont le fichier (intérêt légitime).
          </li>
          <li>Mesurer l'audience de façon anonymisée pour améliorer le catalogue (intérêt légitime).</li>
          <li>
            Mesurer l'efficacité des publicités de Kit Studio et des vendeurs avec les outils de Meta, TikTok et Google, seulement si vous l'acceptez
            dans le bandeau du site (votre accord, que vous pouvez retirer à tout moment : voir la section 9).
          </li>
          <li>
            Vous annoncer par e-mail les mises à jour des produits du site, si vous avez déjà commandé chez nous (intérêt légitime). Chaque
            e-mail contient un lien pour ne plus les recevoir : la désinscription est immédiate.
          </li>
          <li>
            Vous écrire de la part d'une boutique où vous avez commandé : un message après votre achat (remerciements, conseils, offre), ou un
            rappel si votre commande n'a pas été payée (intérêt légitime de la boutique). Ces e-mails partent de l'adresse de Kit Studio, au plus
            3 par jour pour une même boutique, et contiennent le même lien de désinscription, valable aussi pour nos annonces.
          </li>
          <li>
            Si vous cochez la case prévue à la commande (elle est décochée par défaut) : transmettre votre nom et votre e-mail à la boutique qui
            vend vos produits, pour qu'elle vous envoie ses nouveautés et ses offres (votre accord). Vous pouvez retirer cet accord à tout moment
            avec le lien de désinscription de ses e-mails, ou en écrivant à la boutique ou à Kit Studio.
          </li>
          <li>Répondre à vos messages, et respecter nos obligations légales, notamment comptables.</li>
        </ul>
        <p>Vos données ne sont jamais vendues. Les outils publicitaires ne servent qu'avec votre accord, et Kit Studio ne leur transmet ni votre nom, ni votre e-mail, ni votre numéro.</p>
      </LegalSection>

      <LegalSection title="4. Qui peut y accéder">
        <ul className={LIST}>
          <li>L'équipe Kit Studio, pour ce qui relève de sa mission.</li>
          <li>
            Notre prestataire de paiement (SasPay), pour les paiements Mobile Money : il reçoit votre nom et votre adresse e-mail. Pour envoyer un
            retrait à un vendeur ou un remboursement à un acheteur, il reçoit le numéro Mobile Money qui recevra l'argent.
          </li>
          <li>Notre hébergeur : les données sont stockées sur un serveur situé à Douala, au Cameroun ; les e-mails partent de notre propre serveur de messagerie.</li>
          <li>
            Si vous l'acceptez : Meta, TikTok et Google, pour les outils de mesure de Kit Studio et ceux du vendeur de la boutique visitée. Ils
            reçoivent les pages vues, les produits consultés, les achats (montant, numéro de commande) et des données techniques (cookies, adresse
            IP, navigateur).
          </li>
          <li>
            Si vous cochez la case de partage à la commande : la boutique qui vend vos produits reçoit votre nom, votre e-mail et votre commande,
            directement ou dans les outils qu'elle a reliés à Kit Studio (par exemple Brevo, Mailchimp, Zapier, Make ou n8n). La boutique en devient
            responsable, selon sa propre politique, et doit respecter votre désinscription. Votre numéro de téléphone n'est jamais transmis.
          </li>
          <li>Les autorités, uniquement quand la loi l'exige.</li>
        </ul>
        <p>
          Si vous ne cochez pas cette case, les vendeurs ne reçoivent pas vos données d'acheteur : ils voient seulement le produit vendu, le montant et le numéro de commande ; pour une
          demande de remboursement, votre prénom, l'initiale de votre nom et la description du problème, jamais votre e-mail ni votre numéro.
        </p>
      </LegalSection>

      <LegalSection title="5. Données hors du Cameroun">
        <p>
          Vos données sont stockées au Cameroun. Le prestataire de paiement peut traiter la transaction dans un autre pays d'Afrique, avec des
          garanties de sécurité adaptées. Si vous acceptez les outils de mesure publicitaire, Meta, TikTok et Google traitent les données qu'ils reçoivent
          hors du Cameroun (notamment en Irlande, aux États-Unis ou à Singapour), selon leurs propres politiques. Si vous partagez votre contact avec une boutique, les outils qu'elle utilise (Brevo, Mailchimp, Zapier…) peuvent le traiter hors du Cameroun. Une vidéo YouTube n'est chargée que si vous appuyez sur lecture : YouTube (Google) reçoit alors les
          données de connexion habituelles, selon sa propre politique.
        </p>
      </LegalSection>

      <LegalSection title="6. Combien de temps nous les gardons">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <tbody>
              <tr><td className={CELL}>Commandes et pièces comptables</td><td className={CELL}>10 ans (obligation comptable)</td></tr>
              <tr><td className={CELL}>Demandes de remboursement</td><td className={CELL}>10 ans, avec la commande (obligation comptable)</td></tr>
              <tr><td className={CELL}>Compte vendeur</td><td className={CELL}>tant qu'il est ouvert, puis 3 ans pour les éventuels litiges</td></tr>
              <tr><td className={CELL}>Photos des pièces d'identité</td><td className={CELL}>effacées dès qu'une vérification est refusée ; sinon gardées tant que le compte est ouvert, et au plus 1 an après sa fermeture</td></tr>
              <tr><td className={CELL}>Messages de contact et signalements</td><td className={CELL}>2 ans après leur traitement</td></tr>
              <tr><td className={CELL}>Statistiques de visite (adresse IP transformée)</td><td className={CELL}>13 mois</td></tr>
              <tr><td className={CELL}>Listes d'envoi des annonces de mises à jour et des e-mails automatiques des boutiques</td><td className={CELL}>6 mois, puis effacées automatiquement (seuls les totaux restent)</td></tr>
              <tr><td className={CELL}>Journal des envois vers les outils des boutiques (intégrations)</td><td className={CELL}>30 jours, puis effacé automatiquement</td></tr>
              <tr><td className={CELL}>Désinscriptions des annonces et des e-mails automatiques</td><td className={CELL}>tant que le site existe, pour ne plus jamais vous écrire</td></tr>
              <tr><td className={CELL}>Votre choix sur les outils de mesure publicitaire</td><td className={CELL}>6 mois dans votre navigateur, puis redemandé</td></tr>
              <tr><td className={CELL}>Journaux techniques du serveur</td><td className={CELL}>environ 15 jours</td></tr>
              <tr><td className={CELL}>Liens de téléchargement</td><td className={CELL}>valables 72 heures en général</td></tr>
              <tr><td className={CELL}>Espace client : liens de connexion et sessions</td><td className={CELL}>30 minutes et 30 jours, puis effacés automatiquement</td></tr>
            </tbody>
          </table>
        </div>
      </LegalSection>

      <LegalSection title="7. Sécurité">
        <ul className={LIST}>
          <li>Toutes les pages passent par une connexion chiffrée (HTTPS).</li>
          <li>Les mots de passe sont enregistrés sous une forme chiffrée irréversible.</li>
          <li>Les pièces d'identité sont rangées dans un espace privé : seul l'administrateur peut les voir, par des liens temporaires de 10 minutes.</li>
          <li>Chaque fichier vendu est analysé par un antivirus avant d'être proposé.</li>
        </ul>
      </LegalSection>

      <LegalSection title="8. Vos droits">
        <p>Vous pouvez à tout moment :</p>
        <ul className={LIST}>
          <li>savoir quelles données nous avons sur vous et en obtenir une copie ;</li>
          <li>les faire corriger ou effacer, sauf celles que la loi nous oblige à garder ;</li>
          <li>vous opposer à un traitement ou en demander la limitation ;</li>
          <li>récupérer vos données dans un format courant ;</li>
          <li>retirer votre accord lorsqu'un traitement repose sur lui.</li>
        </ul>
        <p>
          Écrivez-nous depuis le <Link href="/contact?sujet=personal_data" className={LINK}>formulaire de contact</Link> (sujet « Données
          personnelles ») : nous répondons sous 30 jours et pouvons vous demander de prouver votre identité. Vous pouvez aussi saisir l'autorité de
          protection des données personnelles prévue par la loi.
        </p>
      </LegalSection>

      <LegalSection id="cookies" title="9. Cookies et stockage dans votre navigateur">
        <ul className={LIST}>
          <li>
            Outils de mesure publicitaire (Meta, TikTok, Google) : ils ne se chargent que si vous appuyez sur « Accepter » dans le bandeau. Ils
            déposent alors leurs propres cookies (par exemple _fbp, _ttp ou _ga) et reçoivent les pages vues, les produits consultés et les
            achats (montant, numéro de commande) ; Kit Studio ne leur transmet ni votre nom, ni votre e-mail, ni votre numéro.
          </li>
          <li>
            Un vendeur peut ajouter ses propres outils : ils ne se chargent que sur sa page boutique, ses fiches produit et vos commandes de ses
            produits, toujours après votre accord, et ne reçoivent que ses ventes.
          </li>
          <li>
            Votre choix est gardé 6 mois dans votre navigateur, puis redemandé. Le lien « Cookies » en bas de chaque page permet de le changer ;
            si vous retirez votre accord, les cookies de ces outils sont effacés. Refuser ne change rien au fonctionnement du site.
          </li>
          <li>Aucun de ces outils n'est chargé sur les pages de téléchargement, de connexion par lien ou de désinscription.</li>
          <li>La boutique garde votre panier et votre commande en cours dans la mémoire de votre navigateur.</li>
          <li>
            Elle y retient aussi les bannières que vous avez fermées (jusqu'à la fermeture de l'onglet), les popups déjà vues (pour ne pas vous
            les remontrer avant 7 jours) et le code promo que vous avez copié (pour vous le proposer au moment de payer). Les ouvertures de
            popups et les clics sur leurs boutons sont comptés sans rien retenir de vous.
          </li>
          <li>
            L'espace vendeur utilise un cookie de session, effacé à la fermeture du navigateur. Si vous cochez « Rester connecté », il est gardé
            30 jours après votre dernière visite ; « Se déconnecter » l'efface.
          </li>
          <li>L'espace client « Mes achats » garde votre session (30 jours) dans la mémoire de votre navigateur ; « Se déconnecter » l'efface.</li>
          <li>Vous pouvez effacer ces informations à tout moment dans les réglages de votre navigateur.</li>
        </ul>
      </LegalSection>

      <LegalSection title="10. Mineurs">
        <p>Les comptes vendeurs sont réservés aux personnes majeures.</p>
      </LegalSection>

      <LegalSection title="11. Modifications">
        <p>
          La date de version figure en haut de cette page. Les changements importants sont annoncés sur le site, et par e-mail aux vendeurs.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
