import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { notify } from '@/lib/toast';
import { TONE_CLASSES } from '@/lib/seller-api';
import { useAuthStore } from '@/stores/use-auth-store';
import { apiErrorMessage, BUTTON_CLASS, INPUT_CLASS } from '@/components/form-field';

export type PromotionKind = 'banner' | 'popup';
export type PromotionColor = 'orange' | 'violet' | 'vert' | 'bleu' | 'rouge' | 'noir';
export type PromotionState = 'active' | 'waiting' | 'scheduled' | 'ended' | 'paused' | 'removed';

export interface PromotionView {
  id: string;
  kind: PromotionKind;
  title: string | null;
  message: string;
  buttonLabel: string | null;
  product: { id: string; name: string } | null;
  promoCode: { id: string; code: string; label: string } | null;
  color: PromotionColor;
  delaySeconds: number;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  disabledByAdmin: boolean;
  displays: number;
  clicks: number;
  state: PromotionState;
  createdAt: string;
}

interface PromotionsResponse {
  owner: string | null;
  hasStore: boolean;
  promotions: PromotionView[];
  products: { id: string; name: string }[];
  promoCodes: { id: string; code: string; label: string; isActive: boolean }[];
}

export const COLOR_OPTIONS: { value: PromotionColor; label: string; swatch: string }[] = [
  { value: 'orange', label: 'Orange', swatch: 'bg-orange-700' },
  { value: 'violet', label: 'Violet', swatch: 'bg-violet-700' },
  { value: 'vert', label: 'Vert', swatch: 'bg-emerald-700' },
  { value: 'bleu', label: 'Bleu', swatch: 'bg-blue-700' },
  { value: 'rouge', label: 'Rouge', swatch: 'bg-red-700' },
  { value: 'noir', label: 'Noir', swatch: 'bg-zinc-950' },
];
const swatchOf = (color: PromotionColor) => COLOR_OPTIONS.find((c) => c.value === color)?.swatch ?? 'bg-orange-700';

export const STATE_LABELS: Record<PromotionState, { label: string; tone: keyof typeof TONE_CLASSES }> = {
  active: { label: 'En ligne', tone: 'green' },
  waiting: { label: 'En attente : une plus récente est affichée', tone: 'yellow' },
  scheduled: { label: 'Programmée', tone: 'blue' },
  ended: { label: 'Terminée', tone: 'gray' },
  paused: { label: 'En pause', tone: 'gray' },
  removed: { label: 'Retirée par BlackStore', tone: 'red' },
};

const MESSAGE_MAX = 160;
const TITLE_MAX = 60;
const BUTTON_MAX = 30;

interface FormState {
  kind: PromotionKind;
  title: string;
  message: string;
  buttonLabel: string;
  productId: string;
  promoCodeId: string;
  color: PromotionColor;
  delaySeconds: string;
  startsOn: string;
  endsOn: string;
}

const EMPTY_FORM: FormState = {
  kind: 'banner',
  title: '',
  message: '',
  buttonLabel: '',
  productId: '',
  promoCodeId: '',
  color: 'orange',
  delaySeconds: '5',
  startsOn: '',
  endsOn: '',
};

const DOUALA = 'Africa/Douala';
/** Date du jour au Cameroun (AAAA-MM-JJ). */
const todayInDouala = () => new Date().toLocaleDateString('en-CA', { timeZone: DOUALA });
const dayOf = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: DOUALA }) : '');
export const formatDay = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: DOUALA });

function formOf(p: PromotionView): FormState {
  return {
    kind: p.kind,
    title: p.title ?? '',
    message: p.message,
    buttonLabel: p.buttonLabel ?? '',
    productId: p.product?.id ?? '',
    promoCodeId: p.promoCode?.id ?? '',
    color: p.color,
    delaySeconds: String(p.delaySeconds),
    startsOn: dayOf(p.startsAt),
    endsOn: dayOf(p.endsAt),
  };
}

/** Aperçu fidèle (couleurs, textes) de la bannière ou de la popup telle qu'elle apparaîtra sur le site. */
function Preview({ form, codeLabel, linkLabel }: { form: FormState; codeLabel: string | null; linkLabel: string | null }) {
  const message = form.message.trim() || 'Votre message apparaîtra ici.';
  const chip = codeLabel && (
    <span className="inline-flex items-center gap-2 rounded-lg border border-dashed border-white/40 bg-white/10 px-2.5 py-1 text-sm">
      <span className="font-mono font-semibold">{codeLabel}</span>
    </span>
  );
  if (form.kind === 'banner') {
    return (
      <div className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-2 rounded-md px-4 py-2.5 text-center text-sm text-white ${swatchOf(form.color)}`}>
        <span className="font-medium">{message}</span>
        {chip}
        {linkLabel && <span className="rounded-lg bg-white/15 px-3 py-1 font-semibold">{linkLabel}</span>}
        <span aria-hidden="true" className="opacity-70">✕</span>
      </div>
    );
  }
  return (
    <div className="flex justify-center rounded-md bg-black/70 p-4">
      <div className="w-full max-w-sm space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-5 text-zinc-100">
        <p className="text-lg font-bold text-white">{form.title.trim() || 'Offre spéciale'}</p>
        <p className="whitespace-pre-line text-sm text-zinc-300">{message}</p>
        {codeLabel && (
          <span className="inline-flex rounded-lg border border-dashed border-orange-500/60 bg-orange-500/10 px-2.5 py-1 font-mono text-sm font-semibold text-orange-200">
            {codeLabel}
          </span>
        )}
        {linkLabel && (
          <div className={`rounded-xl px-4 py-2.5 text-center text-sm font-semibold ${form.color === 'noir' ? 'bg-white text-zinc-950' : `${swatchOf(form.color)} text-white`}`}>
            {linkLabel}
          </div>
        )}
        <p className="text-center text-xs text-zinc-400">Non merci</p>
      </div>
    </div>
  );
}

/**
 * Bannières et popups, partagées par l'espace vendeur (sa boutique) et l'admin (BlackStore).
 * `where` explique où elles s'affichent ; `fallbackLink` dit où mène le bouton sans produit choisi.
 */
export function PromotionsManager({
  basePath,
  intro,
  fallbackLink,
}: {
  basePath: '/seller/promotions' | '/admin/promotions';
  intro: ReactNode;
  fallbackLink: string | null;
}) {
  const { accessToken } = useAuthStore();
  const queryClient = useQueryClient();
  const queryKey = ['promotions', basePath];
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => api.get<PromotionsResponse>(basePath, accessToken),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });

  const payload = () => ({
    title: form.kind === 'popup' ? form.title.trim() || null : null,
    message: form.message.trim(),
    buttonLabel: form.buttonLabel.trim() || null,
    productId: form.productId || null,
    promoCodeId: form.promoCodeId || null,
    color: form.color,
    delaySeconds: Number(form.delaySeconds || 0),
    // Du début du premier jour à la fin du dernier, heure du Cameroun.
    startsAt: form.startsOn ? `${form.startsOn}T00:00:00+01:00` : null,
    endsAt: form.endsOn ? `${form.endsOn}T23:59:59+01:00` : null,
  });

  const save = useMutation({
    mutationFn: () =>
      editingId
        ? api.patch<PromotionView>(`${basePath}/${editingId}`, payload(), accessToken)
        : api.post<PromotionView>(basePath, { kind: form.kind, ...payload() }, accessToken),
    onSuccess: (saved) => {
      refresh();
      setForm(EMPTY_FORM);
      setEditingId(null);
      const name = saved.kind === 'popup' ? 'Popup' : 'Bannière';
      notify.success(
        saved.state === 'active'
          ? `${name} enregistrée : elle est en ligne.`
          : saved.state === 'scheduled'
            ? `${name} enregistrée : elle apparaîtra le ${formatDay(saved.startsAt!)}.`
            : `${name} enregistrée.`,
      );
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const toggle = useMutation({
    mutationFn: (p: PromotionView) => api.patch<PromotionView>(`${basePath}/${p.id}`, { isActive: !p.isActive }, accessToken),
    onSuccess: (updated) => {
      refresh();
      notify.success(updated.isActive ? 'Elle est de nouveau affichée.' : 'Mise en pause : elle n’est plus affichée.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: (p: PromotionView) => api.delete(`${basePath}/${p.id}`, accessToken),
    onSuccess: (_, p) => {
      refresh();
      if (editingId === p.id) {
        setEditingId(null);
        setForm(EMPTY_FORM);
      }
      notify.success('Supprimée.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (form.message.trim().length < 3) {
      notify.error('Écrivez le message à afficher (3 caractères au moins).');
      return;
    }
    if (form.startsOn && form.endsOn && form.endsOn < form.startsOn) {
      notify.error('La date de fin doit venir après la date de début.');
      return;
    }
    save.mutate();
  };

  const startEdit = (p: PromotionView) => {
    setEditingId(p.id);
    setForm(formOf(p));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const promotions = data?.promotions ?? [];
  const products = data?.products ?? [];
  const codes = data?.promoCodes ?? [];
  const selectedCode = codes.find((c) => c.id === form.promoCodeId);
  const linkLabel =
    form.productId || fallbackLink ? form.buttonLabel.trim() || (form.productId ? 'Voir l’offre' : 'Voir la boutique') : null;
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Popups et bannières</h1>
        <div className="space-y-1 text-sm text-muted-foreground">{intro}</div>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Chargement...</p>}
      {isError && <p className="text-sm text-red-600">Impossible de charger les bannières et popups. Rechargez la page.</p>}

      {data && !data.hasStore && (
        <p className="rounded-lg border border-dashed bg-background p-6 text-center text-sm text-muted-foreground">
          Créez d'abord <Link to="/vendeur/boutique" className="font-medium text-primary underline">votre boutique</Link> : les
          bannières et popups s'affichent sur ses pages.
        </p>
      )}

      {data?.hasStore && (
        <form onSubmit={submit} className="space-y-4 rounded-lg border bg-background p-4">
          <h2 className="text-sm font-semibold">{editingId ? 'Modifier' : 'Nouvelle bannière ou popup'}</h2>

          {!editingId && (
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="sr-only">Sorte</legend>
              {(
                [
                  ['banner', 'Bannière', 'Bandeau en haut des pages, que le visiteur peut fermer.'],
                  ['popup', 'Popup', 'Fenêtre qui s’ouvre après quelques secondes, une fois par visiteur (pas avant 7 jours).'],
                ] as const
              ).map(([value, label, help]) => (
                <label
                  key={value}
                  className={`flex cursor-pointer gap-3 rounded-md border p-3 text-sm ${form.kind === value ? 'border-primary ring-1 ring-primary' : ''}`}
                >
                  <input type="radio" name="promotion-kind" checked={form.kind === value} onChange={() => set('kind', value)} className="mt-0.5 h-4 w-4" />
                  <span>
                    <span className="block font-medium">{label}</span>
                    <span className="text-muted-foreground">{help}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          {form.kind === 'popup' && (
            <div>
              <label htmlFor="promotion-title" className="mb-1 block text-sm font-medium">Titre</label>
              <input
                id="promotion-title"
                maxLength={TITLE_MAX}
                placeholder="Offre de la semaine"
                value={form.title}
                onChange={(e) => set('title', e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          )}

          <div>
            <label htmlFor="promotion-message" className="mb-1 block text-sm font-medium">Message</label>
            {form.kind === 'popup' ? (
              <textarea
                id="promotion-message"
                required
                rows={3}
                maxLength={MESSAGE_MAX}
                placeholder="−20 % sur toute la boutique jusqu'à dimanche."
                value={form.message}
                onChange={(e) => set('message', e.target.value)}
                className={INPUT_CLASS}
              />
            ) : (
              <input
                id="promotion-message"
                required
                maxLength={MESSAGE_MAX}
                placeholder="−20 % sur toute la boutique jusqu'à dimanche"
                value={form.message}
                onChange={(e) => set('message', e.target.value)}
                className={INPUT_CLASS}
              />
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {form.message.length}/{MESSAGE_MAX} caractères. Texte simple : les liens ne sont pas cliquables.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="promotion-product" className="mb-1 block text-sm font-medium">Produit mis en avant (facultatif)</label>
              <select id="promotion-product" value={form.productId} onChange={(e) => set('productId', e.target.value)} className={INPUT_CLASS}>
                <option value="">{fallbackLink ? `Aucun : le bouton mène à ${fallbackLink}` : 'Aucun : pas de bouton'}</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="promotion-button" className="mb-1 block text-sm font-medium">Texte du bouton (facultatif)</label>
              <input
                id="promotion-button"
                maxLength={BUTTON_MAX}
                disabled={!form.productId && !fallbackLink}
                placeholder={form.productId ? 'Voir l’offre' : 'Voir la boutique'}
                value={form.buttonLabel}
                onChange={(e) => set('buttonLabel', e.target.value)}
                className={`${INPUT_CLASS} disabled:opacity-50`}
              />
            </div>
            <div>
              <label htmlFor="promotion-code" className="mb-1 block text-sm font-medium">Code promo à afficher (facultatif)</label>
              <select id="promotion-code" value={form.promoCodeId} onChange={(e) => set('promoCodeId', e.target.value)} className={INPUT_CLASS}>
                <option value="">Aucun</option>
                {codes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} ({c.label}){c.isActive ? '' : ' — désactivé'}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">
                Le visiteur peut le copier ; il est proposé à la commande. Un code désactivé, expiré ou épuisé n'est pas affiché.
              </p>
            </div>
            {form.kind === 'popup' && (
              <div>
                <label htmlFor="promotion-delay" className="mb-1 block text-sm font-medium">Ouverture après (secondes)</label>
                <input
                  id="promotion-delay"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={60}
                  value={form.delaySeconds}
                  onChange={(e) => set('delaySeconds', e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            )}
            <div>
              <label htmlFor="promotion-start" className="mb-1 block text-sm font-medium">À partir du (facultatif)</label>
              <input
                id="promotion-start"
                type="date"
                value={form.startsOn}
                onChange={(e) => set('startsOn', e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="promotion-end" className="mb-1 block text-sm font-medium">Jusqu'au (facultatif)</label>
              <input
                id="promotion-end"
                type="date"
                min={form.startsOn || todayInDouala()}
                value={form.endsOn}
                onChange={(e) => set('endsOn', e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <fieldset>
            <legend className="mb-1 block text-sm font-medium">Couleur</legend>
            <div className="flex flex-wrap gap-2">
              {COLOR_OPTIONS.map((c) => (
                <label
                  key={c.value}
                  className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm ${form.color === c.value ? 'border-primary ring-1 ring-primary' : ''}`}
                >
                  <input type="radio" name="promotion-color" checked={form.color === c.value} onChange={() => set('color', c.value)} className="sr-only" />
                  <span className={`h-4 w-4 rounded-full border ${c.swatch}`} aria-hidden="true" />
                  {c.label}
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <p className="mb-1 text-sm font-medium">Aperçu</p>
            <Preview form={form} codeLabel={selectedCode ? `${selectedCode.code} ${selectedCode.label}` : null} linkLabel={linkLabel} />
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={save.isPending} className={BUTTON_CLASS}>
              {save.isPending ? 'Enregistrement...' : editingId ? 'Enregistrer' : 'Créer'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setForm(EMPTY_FORM);
                }}
                className="rounded-md border px-4 py-2 text-sm hover:bg-muted"
              >
                Annuler
              </button>
            )}
          </div>
        </form>
      )}

      {data?.hasStore && promotions.length === 0 && (
        <p className="rounded-lg border border-dashed bg-background p-8 text-center text-sm text-muted-foreground">
          Aucune bannière ni popup pour l'instant.
        </p>
      )}

      <ul className="space-y-3">
        {promotions.map((p) => (
          <PromotionItem
            key={p.id}
            promotion={p}
            actions={
              <>
                <button type="button" onClick={() => startEdit(p)} className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">
                  Modifier
                </button>
                {!p.disabledByAdmin && (
                  <button
                    type="button"
                    disabled={toggle.isPending}
                    onClick={() => toggle.mutate(p)}
                    className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
                  >
                    {p.isActive ? 'Mettre en pause' : 'Réafficher'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm(`Supprimer cette ${p.kind === 'popup' ? 'popup' : 'bannière'} ?`)) remove.mutate(p);
                  }}
                  className="rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:hover:bg-red-950"
                >
                  Supprimer
                </button>
              </>
            }
          />
        ))}
      </ul>
    </div>
  );
}

/** Une bannière ou une popup dans une liste : sorte, état, message, réglages et compteurs. */
export function PromotionItem({ promotion: p, actions, owner }: { promotion: PromotionView; actions: ReactNode; owner?: ReactNode }) {
  const state = STATE_LABELS[p.state];
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-background p-4">
      <div className="min-w-0 flex-1 space-y-1 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className={`h-3 w-3 rounded-full ${swatchOf(p.color)}`} aria-hidden="true" />
          <span className="font-semibold">{p.kind === 'popup' ? 'Popup' : 'Bannière'}</span>
          {owner}
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[state.tone]}`}>{state.label}</span>
        </p>
        {p.kind === 'popup' && p.title && <p className="font-medium">{p.title}</p>}
        <p className="whitespace-pre-line break-words">{p.message}</p>
        <p className="text-muted-foreground">
          {p.product ? `Bouton vers « ${p.product.name} »` : 'Sans produit mis en avant'}
          {p.promoCode && <> · code {p.promoCode.code} ({p.promoCode.label})</>}
          {p.kind === 'popup' && <> · ouverture après {p.delaySeconds} s</>}
        </p>
        <p className="text-muted-foreground">
          {p.startsAt ? `Du ${formatDay(p.startsAt)}` : 'Dès sa création'}
          {p.endsAt ? ` au ${formatDay(p.endsAt)}` : ', sans date de fin'}
          {' · '}
          {p.kind === 'popup' && <>{p.displays} ouverture{p.displays > 1 ? 's' : ''}, </>}
          {p.clicks} clic{p.clicks > 1 ? 's' : ''} sur le bouton
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
    </li>
  );
}
