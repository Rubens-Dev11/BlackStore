# BlackStore

Boutique en ligne de produits numériques (applications Android, logiciels, fichiers à télécharger) pour le marché africain : commande en quelques clics, livraison automatique et sécurisée des fichiers, back-office complet.

**En ligne :** [blackstore.pymail.cm](https://blackstore.pymail.cm)

## Fonctionnalités

### Boutique
- Catalogue avec filtre par catégorie ; les produits mis en avant apparaissent en premier.
- Fiche produit : captures d'écran, vidéo de démonstration, guide d'installation, note des clients et nombre de téléchargements.
- Panier et commande sans création de compte (nom, e-mail, téléphone).
- Produits gratuits : commande validée immédiatement. Produits payants : paiement en ligne via SasPay (page de paiement sécurisée : Orange Money, MTN Mobile Money) ; la commande n'est livrée qu'après confirmation du paiement par SasPay (notification signée, sinon vérification automatique).
- Livraison sécurisée : chaque achat donne un lien de téléchargement personnel, limité dans le temps (72 h par défaut) et en nombre de téléchargements (3 par défaut), sur la page de confirmation et par e-mail.
- Page de remerciement par produit : après le paiement, le message et le bouton choisis par la boutique (groupe WhatsApp, rendez-vous…) s'affichent sur la page de confirmation, dans « Mes achats » et dans l'e-mail des liens ; rien n'est visible avant le paiement ni après un remboursement.

### Administration
- Tableau de bord et statistiques : ventes, visites, provenance des visiteurs.
- Produits : création, envoi du fichier, de l'image de couverture et des captures avec barre de progression, mise en avant, activation.
- Catégories, commandes (renvoi des liens, remboursement, export CSV) et avis clients.
- Mon compte : changement du mot de passe administrateur.

### Espace vendeur
- Compte, boutique, produits (avec leur page de remerciement), statistiques, codes promo, popups et bannières, e-mails automatiques, intégrations et API.
- Gains et retraits vers Orange Money ou MTN Mobile Money après vérification d'identité, envoyés par SasPay : automatiquement quand l'admin l'active (délai de sécurité de 24 heures pour un nouveau numéro ou après un changement de mot de passe ou de code PIN, plafonds sur 24 heures, pause automatique en cas d'anomalie), sinon en un clic par l'admin ; les remboursements des litiges partent aussi par SasPay. Chaque retrait, comme chaque création de clé d'API, se confirme avec un code PIN à 6 chiffres : 5 erreurs le bloquent 30 minutes, et un code oublié se remplace avec un lien reçu par e-mail et le mot de passe.

## Architecture

Monorepo npm (workspaces) :

| Dossier | Rôle | Technologies |
|---|---|---|
| `apps/api` | API REST | NestJS 10, Prisma 5, PostgreSQL, Redis, MinIO, Nodemailer |
| `apps/storefront` | Boutique publique | Next.js 14 (App Router), React 18, Tailwind CSS |
| `apps/admin` | Back-office | React 18, Vite 5, Tailwind CSS, TanStack Query |
| `packages/shared` | Types partagés | TypeScript |

## Démarrer en local

Prérequis : Docker Desktop, Node.js 20 et Git.

```bash
git clone https://github.com/Rubens-Dev11/BlackStore.git
cd BlackStore
cp .env.example .env
```

Complétez ensuite `.env` : secrets JWT, accès MinIO, clés de paiement et mot de passe de l'administrateur initial (`ADMIN_SEED_PASSWORD`, 12 caractères minimum).

```bash
npm install
docker compose up --build
```

| Service | Adresse |
|---|---|
| Boutique | http://localhost:3001 |
| Administration | http://localhost:3002 |
| API (documentation sur `/docs`) | http://localhost:3000 |
| Console MinIO (fichiers) | http://localhost:9001 |
| MailHog (e-mails de test) | http://localhost:8027 |

Au premier démarrage, créez les tables et les données initiales :

```bash
docker compose exec nestjs-api npx prisma migrate dev
docker compose exec nestjs-api npx prisma db seed
```

Le seed crée l'administrateur (`ADMIN_SEED_EMAIL` / `ADMIN_SEED_PASSWORD`), trois catégories et deux produits de démonstration.

## Production

BlackStore tourne sur un VPS avec Docker Compose (`docker-compose.prod.yml`), derrière Nginx et des certificats Let's Encrypt. Les secrets sont dans `.env.production`, qui n'est jamais versionné.

```bash
docker compose -p blackstore --env-file .env.production -f docker-compose.prod.yml up -d --build
```

## Feuille de route

- Paiement SasPay : clé réelle installée le 10/12/2026, notifications signées en place depuis le 11/12/2026 ; envois des retraits et remboursements par SasPay depuis le 14/12/2026 (à activer chez SasPay : envois, droit de la clé, IP du serveur) ; reste l'activation de la carte bancaire par SasPay.
- Marketplace en ligne (vendeurs, commission de 10 %) ; suite de la V2 : plusieurs boutiques par compte, thèmes, domaine personnalisé, formations, licences, bundles.
