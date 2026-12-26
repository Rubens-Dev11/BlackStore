# Essais de bout en bout

Ces essais appellent l'API (port 3100) et la boutique (port 3001) comme le feraient un client, un vendeur et
l'administrateur, sur une base de test jetable. Ils vérifient chaque fonctionnalité : comptes vendeurs,
boutiques, produits et antivirus, signalements, identité, portefeuille et retraits, code PIN des vendeurs, vidéos, textes légaux,
sauvegardes, messages d'erreur, litiges, espace client, mot de passe admin, codes promo, statistiques,
annonces de mises à jour, protection des PDF (filigrane, mot de passe), pixels publicitaires (Meta, TikTok, Google), widget d'achat (cartes et vitrines à intégrer sur un autre site), popups et bannières des boutiques et de BlackStore, e-mails automatiques (après un achat, relance des commandes non payées).

Aucun secret n'est enregistré ici : `setup-test-env.sh` tire des mots de passe de test au hasard à chaque
lancement (fichiers `test.env` et `api.env`, ignorés par Git).

## Prérequis

- Docker Desktop lancé (conteneurs `bs-test-*` : PostgreSQL, Redis, MinIO, MailHog, liés à 127.0.0.1) ;
- Git Bash, Node.js ;
- l'API construite : `npm run build` dans `apps/api` ;
- la boutique construite pour l'API de test :
  `NEXT_PUBLIC_API_URL=http://localhost:3100 API_URL=http://localhost:3100 npx next build` dans `apps/storefront`.

## Lancer

```bash
bash tests/e2e/setup-test-env.sh
```

Puis, dans `tests/e2e` : démarrer le faux antivirus (`node fake-clamd.mjs`) et le faux SasPay
(`node fake-saspay.mjs`, port 3998 : pages de paiement, vérification et notifications signées), la boutique (`npx next start -p 3001` dans `apps/storefront`, avec les mêmes
variables), et enfin :

```bash
bash tests/e2e/run-regressions.sh
```

Le résumé s'affiche à la fin (fichier `resume.txt`) et le détail est dans `regressions.log`. La série complète
dure environ 40 minutes : des pauses de 65 secondes respectent la limite d'inscriptions de vendeurs par minute.

## À savoir

- Un essai seul : `. ./api.env && node e2e-promo.mjs` (depuis `tests/e2e`, API démarrée).
- `run-regressions.sh` charge `fetch-retry.mjs` avant chaque série : si le serveur coupe une connexion
  gardée ouverte au moment où l'essai la réutilise (« read ECONNRESET », aucune réponse reçue), la
  requête est rejouée une fois, comme le ferait un navigateur, et une ligne « connexion coupée » le
  signale dans `regressions.log`.
- Les conteneurs de test portent le label `bs-test=1` :
  `docker ps -aq --filter label=bs-test=1 | xargs docker rm -f -v` les supprime.
- `e2e-admin-password.mjs` arrête MailHog un instant pour simuler une panne d'e-mail : ne pas lancer deux
  séries en même temps.
- `e2e-automations.mjs` attend que les e-mails automatiques partent : l'API d'essai fait un tour toutes les
  2 secondes (`AUTOMATION_TICK_MS=2000` dans `api.env`) au lieu de 10 minutes, sans pause entre deux envois.
- `e2e-integrations.mjs` fait tourner un faux Zapier/Brevo/Mailchimp sur le port 3996. L'API d'essai accepte
  les adresses locales en http (`INTEGRATIONS_ALLOW_PRIVATE_URLS=true`, jamais en production), refait un envoi
  raté après 0,3 s au lieu d'une minute (`INTEGRATION_RETRY_MS=300`) et appelle le faux Brevo/Mailchimp
  (`BREVO_API_URL`, `MAILCHIMP_API_URL`), le tout dans `api.env`.
- Les achats payants des essais passent par le faux SasPay (`fake-saspay.mjs`, port 3998) avec l'aide
  `saspay-pay.mjs` : ouverture de la page de paiement par l'API, paiement, notification signée, attente de la
  commande payée. L'API d'essai l'appelle avec des valeurs factices (`SASPAY_API_URL`, `SASPAY_API_KEY`,
  `SASPAY_WEBHOOK_SECRET` dans `api.env`) et vérifie les paiements en attente chaque seconde
  (`SASPAY_SWEEP_MS`, `SASPAY_CHECK_MS`) au lieu de 30 secondes.
- `e2e-payouts.mjs` essaie les envois d'argent par SasPay (retraits automatiques, envoi en un clic, remboursements) :
  le faux SasPay simule les envois (`/_payouts/mode` : réussite, échec ou attente), une réponse perdue (`/_drop`), un refus
  (`/_fail`) et le solde (`/_balance`). L'API d'essai suit les envois chaque seconde (`PAYOUT_SWEEP_MS`, `PAYOUT_CHECK_MS`) et
  le délai de sécurité dure 4 secondes au lieu de 24 heures (`PAYOUT_SECURITY_DELAY_MS=4000`), dans `api.env`.
- `e2e-thankyou.mjs` essaie la page de remerciement par produit : règles du message et du bouton (vendeur et admin),
  rien de visible avant le paiement (réponse de la commande, fiche produit), message et bouton après le paiement (page de
  confirmation, « Mes achats », e-mail des liens), plus rien après un remboursement ou un litige accordé.
- `e2e-agents.mjs` essaie l'accès réservé aux agents n8n (`agents/v1`) : clés séparées de celles des boutiques, aucune donnée de
  contact dans l'état lu, signes à vérifier sur un produit, validations transmises par l'administrateur, e-mails d'accompagnement
  envoyés une seule fois, brouillons de produits invisibles jusqu'à leur mise en vente.
- `e2e-saspay.mjs` passe en dernier : il simule un 429 de SasPay, qui met le suivi automatique en pause une minute.
