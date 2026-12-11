#!/usr/bin/env bash
# Active le paiement en ligne SasPay sur le site public : clé réelle et secret des notifications.
# À lancer sur le serveur, depuis le dossier ~/blackstore :  bash docker/saspay/configurer-saspay.sh
# Les valeurs sont tapées par vous : elles ne s'affichent pas et ne quittent pas le serveur.
# Laisser un champ vide garde la valeur déjà installée (par exemple pour changer seulement le secret).
# Sans secret, les paiements sont quand même vérifiés automatiquement (toutes les 30 secondes et au retour de l'acheteur).
# Les valeurs peuvent aussi arriver par l'entrée standard (une par ligne), sans passer par la ligne de commande.
set -euo pipefail
cd "$(dirname "$0")/../.."
ENV_FILE="${ENV_FILE:-.env.production}"
[ -f "$ENV_FILE" ] || { echo "Fichier $ENV_FILE introuvable : lancez ce script depuis le dossier blackstore du serveur."; exit 1; }

echo "Paiement en ligne SasPay"
echo "Les valeurs se trouvent dans le tableau de bord SasPay (app.saspay.me), rubrique Développeur."
read -rsp "Clé secrète réelle (commence par sk_live_, elle ne s'affiche pas) : " key || true
echo
read -rsp "Secret de signature du webhook (il ne s'affiche pas, Entrée pour plus tard) : " secret || true
echo

if [ -n "$key" ]; then
  case "$key" in
    sk_live_*) ;;
    sk_test_*) echo "C'est une clé d'essai : sur le site public, les commandes seraient livrées sans argent réel. Rien n'a été modifié."; exit 1 ;;
    *) echo "La clé doit commencer par sk_live_ : rien n'a été modifié."; exit 1 ;;
  esac
  case "$key" in *[[:space:]]*) echo "La clé contient un espace : rien n'a été modifié."; exit 1 ;; esac
fi
case "$secret" in *[[:space:]]*) echo "Le secret contient un espace : rien n'a été modifié."; exit 1 ;; esac
if [ -z "$key" ] && [ -z "$secret" ]; then echo "Aucune valeur tapée : rien n'a été modifié."; exit 0; fi
if [ -z "$key" ] && ! grep -qE '^SASPAY_API_KEY=.+' "$ENV_FILE"; then echo "Aucune clé installée pour l'instant : tapez la clé sk_live_. Rien n'a été modifié."; exit 1; fi

cp -p "$ENV_FILE" "$ENV_FILE.bak-$(date +%Y%m%d-%H%M%S)"
old_key=$(grep -E '^SASPAY_API_KEY=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)
old_secret=$(grep -E '^SASPAY_WEBHOOK_SECRET=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)
# Réglages d'essai jamais gardés en production.
grep -vE '^(SASPAY_API_KEY|SASPAY_WEBHOOK_SECRET|SASPAY_API_URL|SASPAY_ALLOW_SANDBOX)=' "$ENV_FILE" > "$ENV_FILE.tmp" || true
echo "SASPAY_API_KEY=${key:-$old_key}" >> "$ENV_FILE.tmp"
if [ -n "${secret:-$old_secret}" ]; then echo "SASPAY_WEBHOOK_SECRET=${secret:-$old_secret}" >> "$ENV_FILE.tmp"; fi
chmod 600 "$ENV_FILE.tmp"
mv "$ENV_FILE.tmp" "$ENV_FILE"
echo "Réglages enregistrés (copie de l'ancien fichier gardée à côté)."

if [ "${NO_RESTART:-}" != "1" ]; then
  since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  sudo docker compose -p blackstore --env-file "$ENV_FILE" -f docker-compose.prod.yml up -d --no-deps --no-build nestjs-api
  # L'API met de 10 secondes à plus d'une minute à démarrer (serveur chargé) : on attend son message (2 minutes au plus).
  active=0
  for _ in $(seq 1 60); do
    sleep 2
    if sudo docker logs --since "$since" blackstore-api 2>&1 | grep -q "Paiement en ligne SasPay actif (argent réel)"; then active=1; break; fi
  done
  if [ "$active" = 1 ]; then
    echo "C'est fait : le paiement en ligne est actif. Vérifiez dans l'admin : Paramètres → Paiement en ligne."
  else
    echo "L'API a redémarré, mais SasPay n'est pas actif :"
    sudo docker logs blackstore-api 2>&1 | grep -E "SasPay|SASPAY" | tail -3 | sed 's/.*\] //'
  fi
fi
