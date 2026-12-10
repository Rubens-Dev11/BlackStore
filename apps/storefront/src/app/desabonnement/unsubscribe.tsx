'use client';
import { useState } from 'react';
import Link from 'next/link';
import { BellOff, CheckCircle2, Loader2 } from 'lucide-react';
import { unsubscribeFromAnnouncements } from '@/lib/api/announcements';

/**
 * Désinscription par un bouton, pas à l'ouverture de la page : les messageries qui ouvrent les liens pour
 * les analyser ne désinscrivent donc personne.
 */
export function Unsubscribe({ jeton }: { jeton: string }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(jeton ? null : 'Ce lien est incomplet : ouvrez le lien tel qu’il figure dans l’e-mail.');

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await unsubscribeFromAnnouncements(jeton);
      setDone(result.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'La désinscription n’a pas pu être enregistrée.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="mx-auto max-w-md text-center" role="status">
        <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-400" aria-hidden="true" />
        <h1 className="mt-6 text-2xl font-bold text-white">C’est noté</h1>
        <p className="mt-3 text-zinc-400">
          L’adresse <span className="text-white">{done}</span> ne recevra plus nos annonces ni les e-mails automatiques des boutiques. Vos e-mails de commande et
          vos liens de téléchargement ne changent pas.
        </p>
        <Link href="/" className="mt-8 inline-flex rounded-lg border border-zinc-700 px-5 py-2.5 text-sm text-white hover:border-orange-500">
          Retour à la boutique
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md text-center">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-orange-500/10 text-orange-400 ring-1 ring-orange-500/25">
        <BellOff className="h-8 w-8" aria-hidden="true" />
      </div>
      <h1 className="mt-6 text-2xl font-bold text-white">Ne plus recevoir nos e-mails</h1>
      <p className="mt-3 text-zinc-400">
        Nous vous écrivons quand un produit est mis à jour, et les boutiques où vous avez commandé peuvent vous envoyer un message après un
        achat ou un rappel de commande. Vous pouvez arrêter tous ces e-mails : vos commandes et vos liens de téléchargement ne sont pas concernés.
      </p>
      {error && (
        <p className="mt-6 rounded-lg border border-red-900 bg-red-950/50 px-3 py-2 text-sm text-red-300" role="alert">
          {error}
        </p>
      )}
      {jeton && (
        <button
          type="button"
          onClick={confirm}
          disabled={busy}
          className="mt-8 inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-orange-500 px-6 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {busy ? 'Enregistrement…' : 'Ne plus recevoir ces e-mails'}
        </button>
      )}
    </div>
  );
}
