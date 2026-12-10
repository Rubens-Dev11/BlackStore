import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { notify } from '@/lib/toast';
import { TONE_CLASSES } from '@/lib/seller-api';
import { useAuthStore } from '@/stores/use-auth-store';
import { apiErrorMessage, BUTTON_CLASS, INPUT_CLASS } from '@/components/form-field';
import { formatDay } from '@/components/promotions-manager';

export type AutomationTrigger = 'purchase' | 'abandoned';
export type AutomationState = 'active' | 'paused' | 'removed';

export interface AutomationView {
  id: string;
  trigger: AutomationTrigger;
  productId: string | null;
  productName: string | null;
  delayHours: number;
  subject: string;
  message: string;
  buttonLabel: string | null;
  isActive: boolean;
  disabledByAdmin: boolean;
  state: AutomationState;
  sent: number;
  failed: number;
  skipped: number;
  lastSentAt: string | null;
  createdAt: string;
}

interface AutomationsResponse {
  owner: string | null;
  hasStore: boolean;
  automations: AutomationView[];
  products: { id: string; name: string }[];
  limit: number;
  unsubscribed: number;
}

export const AUTOMATION_STATES: Record<AutomationState, { label: string; tone: keyof typeof TONE_CLASSES }> = {
  active: { label: 'Active', tone: 'green' },
  paused: { label: 'En pause', tone: 'gray' },
  removed: { label: 'Retiré par BlackStore', tone: 'red' },
};

const TRIGGERS: Record<AutomationTrigger, { label: string; help: string; after: string }> = {
  purchase: {
    label: 'Après un achat',
    help: 'Un message aux clients qui ont acheté (ou téléchargé gratuitement) : remerciements, conseils, offre.',
    after: 'après l’achat',
  },
  abandoned: {
    label: 'Commande non finalisée',
    help: 'Un rappel aux visiteurs qui ont commencé une commande sans la payer. Rien ne part s’ils ont payé entre-temps.',
    after: 'après une commande non payée',
  },
};

const TEMPLATES: Record<AutomationTrigger, { subject: string; message: string; delay: string; unit: DelayUnit }> = {
  purchase: {
    subject: 'Merci pour votre achat, {client} !',
    message:
      'Bonjour {client},\n\nMerci d’avoir choisi « {produit} ». Nous espérons qu’il vous sera utile.\n\nVos fichiers restent disponibles dans votre espace client. Découvrez aussi nos autres produits sur notre boutique.\n\nÀ bientôt,\n{boutique}',
    delay: '1',
    unit: 'jours',
  },
  abandoned: {
    subject: '{client}, votre commande vous attend',
    message:
      'Bonjour {client},\n\nVous avez commencé à commander « {produit} », mais le paiement n’a pas abouti.\n\nVotre produit vous attend : cliquez sur le bouton ci-dessous pour finaliser votre commande en quelques secondes.\n\nÀ bientôt,\n{boutique}',
    delay: '3',
    unit: 'heures',
  },
};

const SUBJECT_MAX = 120;
const MESSAGE_MAX = 2000;
const BUTTON_MAX = 40;
const LIMITS: Record<AutomationTrigger, { min: number; max: number; error: string }> = {
  purchase: { min: 0, max: 30 * 24, error: 'L’e-mail part au plus tard 30 jours après l’achat.' },
  abandoned: { min: 1, max: 7 * 24, error: 'La relance part au plus tôt 1 heure et au plus tard 7 jours après la commande.' },
};

type DelayUnit = 'heures' | 'jours';

interface FormState {
  trigger: AutomationTrigger;
  productId: string;
  delay: string;
  unit: DelayUnit;
  subject: string;
  message: string;
  buttonLabel: string;
}

const formFor = (trigger: AutomationTrigger): FormState => ({
  trigger,
  productId: '',
  delay: TEMPLATES[trigger].delay,
  unit: TEMPLATES[trigger].unit,
  subject: TEMPLATES[trigger].subject,
  message: TEMPLATES[trigger].message,
  buttonLabel: '',
});

function formOf(a: AutomationView): FormState {
  const inDays = a.delayHours >= 24 && a.delayHours % 24 === 0;
  return {
    trigger: a.trigger,
    productId: a.productId ?? '',
    delay: String(inDays ? a.delayHours / 24 : a.delayHours),
    unit: inDays ? 'jours' : 'heures',
    subject: a.subject,
    message: a.message,
    buttonLabel: a.buttonLabel ?? '',
  };
}

const hoursOf = (form: FormState) => Number(form.delay) * (form.unit === 'jours' ? 24 : 1);

/** « 3 heures », « 1 jour », « tout de suite ». */
export function delayLabel(hours: number): string {
  if (hours === 0) return 'Tout de suite';
  if (hours % 24 === 0) return `${hours / 24} jour${hours > 24 ? 's' : ''}`;
  return `${hours} heure${hours > 1 ? 's' : ''}`;
}

const fill = (text: string, values: { client: string; produit: string; boutique: string }) =>
  text
    .replace(/\{client\}/gi, values.client)
    .replace(/\{produit\}/gi, values.produit)
    .replace(/\{boutique\}/gi, values.boutique);

/** Aperçu de l'e-mail tel que le client le recevra (prénom et produit d'exemple). */
function EmailPreview({ form, owner, productName }: { form: FormState; owner: string; productName: string }) {
  const values = { client: 'Awa', produit: productName, boutique: owner };
  const paragraphs = fill(form.message.trim() || 'Votre message apparaîtra ici.', values)
    .split(/\n\s*\n/)
    .filter(Boolean);
  const isBlackStore = owner === 'BlackStore';
  const where = isBlackStore ? 'sur BlackStore' : `chez ${owner} sur BlackStore`;
  const button =
    form.buttonLabel.trim() ? fill(form.buttonLabel.trim(), values) : form.trigger === 'abandoned' ? 'Finaliser ma commande' : isBlackStore ? 'Découvrir BlackStore' : 'Voir la boutique';
  return (
    <div className="overflow-hidden rounded-md border text-sm">
      <div className="space-y-0.5 border-b bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
        <p>
          De : <span className="text-foreground">{isBlackStore ? 'BlackStore' : `${owner} via BlackStore`}</span>
        </p>
        <p>
          Objet : <span className="font-medium text-foreground">{fill(form.subject.trim() || 'Objet de l’e-mail', values)}</span>
        </p>
      </div>
      <div className="space-y-3 bg-zinc-950 p-5 text-zinc-100">
        <p className="text-xl font-bold text-orange-500">BlackStore</p>
        {paragraphs.map((p, i) => (
          <p key={i} className="whitespace-pre-line break-words">{p}</p>
        ))}
        <p className="pt-2">
          <span className="inline-block rounded-md bg-orange-500 px-4 py-2.5 font-bold text-white">{button}</span>
        </p>
        <p className="text-xs text-zinc-400">
          {form.trigger === 'abandoned'
            ? `Vous recevez cet e-mail parce que vous avez commencé une commande ${where}.`
            : `Vous recevez cet e-mail parce que vous avez commandé ${where}.`}{' '}
          <span className="underline">Ne plus recevoir ces e-mails</span>.
        </p>
      </div>
    </div>
  );
}

/**
 * E-mails automatiques, partagés par l'espace vendeur (sa boutique) et l'admin (produits vendus par BlackStore).
 */
export function AutomationsManager({
  basePath,
  intro,
}: {
  basePath: '/seller/automations' | '/admin/automations';
  intro: ReactNode;
}) {
  const { accessToken } = useAuthStore();
  const queryClient = useQueryClient();
  const queryKey = ['automations', basePath];
  const [form, setForm] = useState<FormState>(formFor('purchase'));
  const [editingId, setEditingId] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => api.get<AutomationsResponse>(basePath, accessToken),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const reset = () => {
    setEditingId(null);
    setForm(formFor('purchase'));
  };

  const payload = () => ({
    productId: form.productId || null,
    delayHours: hoursOf(form),
    subject: form.subject.trim(),
    message: form.message.trim(),
    buttonLabel: form.buttonLabel.trim() || null,
  });

  const save = useMutation({
    mutationFn: () =>
      editingId
        ? api.patch<AutomationView>(`${basePath}/${editingId}`, payload(), accessToken)
        : api.post<AutomationView>(basePath, { trigger: form.trigger, ...payload() }, accessToken),
    onSuccess: (saved) => {
      refresh();
      reset();
      notify.success(
        saved.state === 'active'
          ? `E-mail enregistré : il partira ${delayLabel(saved.delayHours).toLowerCase()} ${saved.delayHours === 0 ? 'après chaque achat' : TRIGGERS[saved.trigger].after}.`
          : 'E-mail enregistré.',
      );
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const toggle = useMutation({
    mutationFn: (a: AutomationView) => api.patch<AutomationView>(`${basePath}/${a.id}`, { isActive: !a.isActive }, accessToken),
    onSuccess: (updated) => {
      refresh();
      notify.success(updated.isActive ? 'Réactivé : les prochaines commandes recevront cet e-mail.' : 'En pause : plus aucun envoi.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: (a: AutomationView) => api.delete(`${basePath}/${a.id}`, accessToken),
    onSuccess: (_, a) => {
      refresh();
      if (editingId === a.id) reset();
      notify.success('Supprimé.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const test = useMutation({
    mutationFn: (a: AutomationView) => api.post<{ sentTo: string }>(`${basePath}/${a.id}/essai`, {}, accessToken),
    onSuccess: (result) => notify.success(`Essai envoyé à ${result.sentTo} : regardez votre boîte de réception.`),
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const hours = hoursOf(form);
    const limits = LIMITS[form.trigger];
    if (!Number.isInteger(hours) || hours < limits.min || hours > limits.max) {
      notify.error(limits.error);
      return;
    }
    if (form.subject.trim().length < 3) {
      notify.error('Écrivez l’objet de l’e-mail (3 caractères au moins).');
      return;
    }
    if (form.message.trim().length < 10) {
      notify.error('Écrivez le message (10 caractères au moins).');
      return;
    }
    save.mutate();
  };

  const startEdit = (a: AutomationView) => {
    setEditingId(a.id);
    setForm(formOf(a));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const chooseTrigger = (trigger: AutomationTrigger) => {
    // Le modèle de l'autre déclencheur est remplacé tant que le vendeur ne l'a pas modifié.
    setForm((f) => {
      const untouched = f.subject === TEMPLATES[f.trigger].subject && f.message === TEMPLATES[f.trigger].message;
      return untouched ? { ...formFor(trigger), productId: f.productId, buttonLabel: f.buttonLabel } : { ...f, trigger };
    });
  };

  const automations = data?.automations ?? [];
  const products = data?.products ?? [];
  const owner = data?.owner ?? 'votre boutique';
  const full = !!data && automations.length >= data.limit;
  const sampleProduct = products.find((p) => p.id === form.productId)?.name ?? products[0]?.name ?? 'Votre produit';
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">E-mails automatiques</h1>
        <div className="space-y-1 text-sm text-muted-foreground">{intro}</div>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Chargement...</p>}
      {isError && <p className="text-sm text-red-600">Impossible de charger les e-mails automatiques. Rechargez la page.</p>}

      {data && !data.hasStore && (
        <p className="rounded-lg border border-dashed bg-background p-6 text-center text-sm text-muted-foreground">
          Créez d'abord <Link to="/vendeur/boutique" className="font-medium text-primary underline">votre boutique</Link> : les e-mails
          automatiques partent aux clients de ses produits.
        </p>
      )}

      {data?.hasStore && full && !editingId && (
        <p className="rounded-lg border border-dashed bg-background p-4 text-sm text-muted-foreground">
          Vous avez {data.limit} e-mails automatiques, le maximum : supprimez-en un pour en créer un autre.
        </p>
      )}

      {data?.hasStore && (!full || editingId) && (
        <form onSubmit={submit} className="space-y-4 rounded-lg border bg-background p-4">
          <h2 className="text-sm font-semibold">{editingId ? 'Modifier l’e-mail' : 'Nouvel e-mail automatique'}</h2>

          {!editingId ? (
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="sr-only">Quand l’envoyer</legend>
              {(Object.keys(TRIGGERS) as AutomationTrigger[]).map((value) => (
                <label
                  key={value}
                  className={`flex cursor-pointer gap-3 rounded-md border p-3 text-sm ${form.trigger === value ? 'border-primary ring-1 ring-primary' : ''}`}
                >
                  <input type="radio" name="automation-trigger" checked={form.trigger === value} onChange={() => chooseTrigger(value)} className="mt-0.5 h-4 w-4" />
                  <span>
                    <span className="block font-medium">{TRIGGERS[value].label}</span>
                    <span className="text-muted-foreground">{TRIGGERS[value].help}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="text-sm">
              <span className="font-medium">{TRIGGERS[form.trigger].label}</span>
              <span className="text-muted-foreground"> — pour changer de moment, créez un autre e-mail.</span>
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="automation-product" className="mb-1 block text-sm font-medium">Produits concernés</label>
              <select id="automation-product" value={form.productId} onChange={(e) => set('productId', e.target.value)} className={INPUT_CLASS}>
                <option value="">Tous les produits</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="automation-delay" className="mb-1 block text-sm font-medium">
                Délai avant l'envoi
              </label>
              <div className="flex gap-2">
                <input
                  id="automation-delay"
                  type="number"
                  inputMode="numeric"
                  min={form.trigger === 'abandoned' && form.unit === 'heures' ? 1 : 0}
                  max={form.unit === 'jours' ? (form.trigger === 'abandoned' ? 7 : 30) : form.trigger === 'abandoned' ? 168 : 720}
                  value={form.delay}
                  onChange={(e) => set('delay', e.target.value)}
                  className={`${INPUT_CLASS} w-24`}
                />
                <select aria-label="Unité" value={form.unit} onChange={(e) => set('unit', e.target.value as DelayUnit)} className={INPUT_CLASS}>
                  <option value="heures">heure(s)</option>
                  <option value="jours">jour(s)</option>
                </select>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {form.trigger === 'abandoned' ? 'Entre 1 heure et 7 jours après la commande.' : '0 : tout de suite (dans les 10 minutes). Au plus 30 jours.'}
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="automation-subject" className="mb-1 block text-sm font-medium">Objet</label>
            <input
              id="automation-subject"
              required
              maxLength={SUBJECT_MAX}
              value={form.subject}
              onChange={(e) => set('subject', e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <label htmlFor="automation-message" className="mb-1 block text-sm font-medium">Message</label>
            <textarea
              id="automation-message"
              required
              rows={9}
              maxLength={MESSAGE_MAX}
              value={form.message}
              onChange={(e) => set('message', e.target.value)}
              className={INPUT_CLASS}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {form.message.length}/{MESSAGE_MAX} caractères. Texte simple ; laissez une ligne vide entre deux paragraphes.{' '}
              <span className="font-mono">{'{client}'}</span> devient le prénom du client, <span className="font-mono">{'{produit}'}</span> le
              produit commandé et <span className="font-mono">{'{boutique}'}</span> le nom de la boutique.
            </p>
          </div>

          <div className="sm:w-1/2">
            <label htmlFor="automation-button" className="mb-1 block text-sm font-medium">Texte du bouton (facultatif)</label>
            <input
              id="automation-button"
              maxLength={BUTTON_MAX}
              placeholder={form.trigger === 'abandoned' ? 'Finaliser ma commande' : owner === 'BlackStore' ? 'Découvrir BlackStore' : 'Voir la boutique'}
              value={form.buttonLabel}
              onChange={(e) => set('buttonLabel', e.target.value)}
              className={INPUT_CLASS}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {form.trigger === 'abandoned'
                ? 'Le bouton remet le produit dans le panier et ouvre la page de paiement.'
                : owner === 'BlackStore'
                  ? 'Le bouton mène à l’accueil de BlackStore.'
                  : 'Le bouton mène à votre boutique.'}
            </p>
          </div>

          <div>
            <p className="mb-1 text-sm font-medium">Aperçu</p>
            <EmailPreview form={form} owner={data.owner ?? 'Votre boutique'} productName={sampleProduct} />
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={save.isPending} className={BUTTON_CLASS}>
              {save.isPending ? 'Enregistrement...' : editingId ? 'Enregistrer' : 'Créer'}
            </button>
            {editingId && (
              <button type="button" onClick={reset} className="rounded-md border px-4 py-2 text-sm hover:bg-muted">
                Annuler
              </button>
            )}
          </div>
        </form>
      )}

      {data?.hasStore && (
        <p className="text-xs text-muted-foreground">
          Seules les commandes passées après la création d'un e-mail sont concernées, et chacune ne le reçoit qu'une fois. Une même adresse
          reçoit au plus 3 e-mails automatiques par jour de {owner === 'BlackStore' ? 'BlackStore' : 'votre boutique'}.{' '}
          {data.unsubscribed > 0 && `${data.unsubscribed} adresse${data.unsubscribed > 1 ? 's se sont désinscrites' : ' s’est désinscrite'} : elles ne reçoivent rien.`}
        </p>
      )}

      {data?.hasStore && automations.length === 0 && (
        <p className="rounded-lg border border-dashed bg-background p-8 text-center text-sm text-muted-foreground">
          Aucun e-mail automatique pour l'instant.
        </p>
      )}

      <ul className="space-y-3">
        {automations.map((a) => (
          <AutomationItem
            key={a.id}
            automation={a}
            actions={
              <>
                <button type="button" onClick={() => startEdit(a)} className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">
                  Modifier
                </button>
                <button
                  type="button"
                  disabled={test.isPending}
                  onClick={() => test.mutate(a)}
                  className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
                >
                  M'envoyer un essai
                </button>
                {!a.disabledByAdmin && (
                  <button
                    type="button"
                    disabled={toggle.isPending}
                    onClick={() => toggle.mutate(a)}
                    className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
                  >
                    {a.isActive ? 'Mettre en pause' : 'Réactiver'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm('Supprimer cet e-mail automatique ? Son historique d’envois sera effacé.')) remove.mutate(a);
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

/** Un e-mail automatique dans une liste : moment, état, objet, message et envois. */
export function AutomationItem({ automation: a, actions, owner }: { automation: AutomationView; actions: ReactNode; owner?: ReactNode }) {
  const state = AUTOMATION_STATES[a.state];
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-background p-4">
      <div className="min-w-0 flex-1 space-y-1 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{TRIGGERS[a.trigger].label}</span>
          {owner}
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[state.tone]}`}>{state.label}</span>
        </p>
        <p className="text-muted-foreground">
          {a.delayHours === 0 ? 'Tout de suite' : `${delayLabel(a.delayHours)} ${TRIGGERS[a.trigger].after}`}
          {' · '}
          {a.productName ? `« ${a.productName} »` : 'tous les produits'}
        </p>
        <p className="font-medium">{a.subject}</p>
        <details>
          <summary className="cursor-pointer text-muted-foreground">Voir le message</summary>
          <p className="mt-1 whitespace-pre-line break-words rounded-md bg-muted/50 p-2">{a.message}</p>
        </details>
        <p className="text-muted-foreground">
          {a.sent} envoyé{a.sent > 1 ? 's' : ''}
          {a.skipped > 0 && <> · {a.skipped} évité{a.skipped > 1 ? 's' : ''} (désinscription, commande payée entre-temps ou limite du jour)</>}
          {a.failed > 0 && <> · {a.failed} refusé{a.failed > 1 ? 's' : ''} par le serveur d'e-mail</>}
          {a.lastSentAt && <> · dernier envoi le {formatDay(a.lastSentAt)}</>}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
    </li>
  );
}
