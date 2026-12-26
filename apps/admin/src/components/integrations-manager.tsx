import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { notify } from '@/lib/toast';
import { useStorefrontUrl } from '@/lib/legal';
import { TONE_CLASSES } from '@/lib/seller-api';
import { useAuthStore } from '@/stores/use-auth-store';
import { apiErrorMessage, BUTTON_CLASS, INPUT_CLASS } from '@/components/form-field';
import { formatDay } from '@/components/promotions-manager';
import { PinField } from '@/components/pin-field';

export type IntegrationKind = 'webhook' | 'brevo' | 'mailchimp';
export type IntegrationState = 'active' | 'paused' | 'removed';

export interface IntegrationView {
  id: string;
  kind: IntegrationKind;
  name: string;
  url: string | null;
  events: string[];
  listId: string | null;
  apiKeyHint: string | null;
  state: IntegrationState;
  isActive: boolean;
  disabledByAdmin: boolean;
  failureCount: number;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  sent30d: number;
  failed30d: number;
  createdAt: string;
}

export interface ApiKeyView {
  scope?: string; // agents : clé des agents de BlackStore (espace admin seulement)
  id: string;
  name: string;
  hint: string;
  lastUsedAt: string | null;
  createdAt: string;
}

interface IntegrationsResponse {
  owner: string | null;
  hasStore: boolean;
  integrations: IntegrationView[];
  apiKeys: ApiKeyView[];
  limits: { integrations: number; apiKeys: number };
  events: string[];
  sharedBuyers: number;
}

interface DeliveryView {
  id: string;
  event: string;
  reference: string | null;
  status: 'pending' | 'success' | 'failed';
  attempts: number;
  responseCode: number | null;
  error: string | null;
  createdAt: string;
}

export const INTEGRATION_KINDS: Record<IntegrationKind, { label: string; help: string }> = {
  webhook: { label: 'Webhook — Zapier, Make, n8n', help: 'Chaque vente (et remboursement) est envoyée à l’adresse donnée par votre outil, pour remplir un tableur, prévenir sur WhatsApp…' },
  brevo: { label: 'Brevo', help: 'Les clients qui acceptent de partager leur contact sont ajoutés à une liste Brevo.' },
  mailchimp: { label: 'Mailchimp', help: 'Les clients qui acceptent de partager leur contact sont ajoutés à une audience Mailchimp.' },
};

export const INTEGRATION_STATES: Record<IntegrationState, { label: string; tone: keyof typeof TONE_CLASSES }> = {
  active: { label: 'Active', tone: 'green' },
  paused: { label: 'En pause', tone: 'gray' },
  removed: { label: 'Retirée par BlackStore', tone: 'red' },
};

const EVENT_LABELS: Record<string, string> = {
  'sale.completed': 'Vente payée',
  'sale.refunded': 'Remboursement',
  contact: 'Contact ajouté',
  test: 'Essai',
};

const DELIVERY_STATES: Record<DeliveryView['status'], { label: string; tone: keyof typeof TONE_CLASSES }> = {
  pending: { label: 'En cours', tone: 'yellow' },
  success: { label: 'Reçu', tone: 'green' },
  failed: { label: 'Échec', tone: 'red' },
};

const SMALL_BUTTON = 'rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50';
const DANGER_BUTTON =
  'rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:hover:bg-red-950';

export const formatMoment = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' });

async function copyText(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  notify.success(message);
}

/** Secret affiché une fois (clé d'API) ou à la demande (clé de signature), avec un bouton pour le copier. */
function SecretBox({ title, value, hint, onClose }: { title: string; value: string; hint: string; onClose: () => void }) {
  return (
    <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-4 text-sm" role="status">
      <p className="font-semibold">{title}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md bg-background px-2 py-1.5 font-mono text-xs" data-testid="secret-value">
          {value}
        </code>
        <button type="button" onClick={() => copyText(value, 'Copié.')} className={SMALL_BUTTON}>
          Copier
        </button>
      </div>
      <p className="text-muted-foreground">{hint}</p>
      <button type="button" onClick={onClose} className="text-sm text-primary underline">
        J'ai noté, masquer
      </button>
    </div>
  );
}

interface FormState {
  kind: IntegrationKind;
  name: string;
  url: string;
  events: string[];
  apiKey: string;
  listId: string;
}

const EMPTY_FORM: FormState = { kind: 'webhook', name: '', url: '', events: ['sale.completed', 'sale.refunded'], apiKey: '', listId: '' };

/** Journal des 30 derniers envois d'une intégration, avec « Renvoyer » pour un échec. */
function DeliveryLog({ basePath, integration }: { basePath: string; integration: IntegrationView }) {
  const { accessToken } = useAuthStore();
  const queryClient = useQueryClient();
  const queryKey = ['integrations', basePath, 'envois', integration.id];
  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => api.get<{ deliveries: DeliveryView[] }>(`${basePath}/${integration.id}/envois`, accessToken),
    refetchInterval: (query) => (query.state.data?.deliveries.some((d) => d.status === 'pending') ? 5000 : false),
  });
  const redeliver = useMutation({
    mutationFn: (d: DeliveryView) => api.post(`${basePath}/${integration.id}/envois/${d.id}/renvoyer`, {}, accessToken),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      notify.success('Renvoi en cours.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Chargement...</p>;
  if (isError) return <p className="text-sm text-red-600">Impossible de charger le journal.</p>;
  const deliveries = data?.deliveries ?? [];
  if (deliveries.length === 0) return <p className="text-sm text-muted-foreground">Aucun envoi pour l'instant.</p>;
  return (
    <ul className="divide-y rounded-md border text-sm">
      {deliveries.map((d) => {
        const state = DELIVERY_STATES[d.status];
        return (
          <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
            <span className="text-muted-foreground">{formatMoment(d.createdAt)}</span>
            <span className="font-medium">{EVENT_LABELS[d.event] ?? d.event}</span>
            {d.reference && d.event !== 'sale.refunded' && <span className="font-mono text-xs">{d.reference}</span>}
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[state.tone]}`}>{state.label}</span>
            {d.responseCode !== null && <span className="text-xs text-muted-foreground">réponse {d.responseCode}</span>}
            {d.attempts > 1 && <span className="text-xs text-muted-foreground">{d.attempts} essais</span>}
            {d.error && d.status !== 'success' && <span className="w-full text-xs text-red-600">{d.error}</span>}
            {d.status === 'failed' && d.event !== 'test' && integration.isActive && (
              <button type="button" disabled={redeliver.isPending} onClick={() => redeliver.mutate(d)} className="ml-auto text-xs text-primary underline">
                Renvoyer
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Une intégration dans une liste : type, état, destination, envois des 30 derniers jours. */
export function IntegrationItem({ integration: i, actions, owner, children }: { integration: IntegrationView; actions: ReactNode; owner?: ReactNode; children?: ReactNode }) {
  const state = INTEGRATION_STATES[i.state];
  return (
    <li className="space-y-3 rounded-lg border bg-background p-4">
      <div className="space-y-3">
        <div className="min-w-0 space-y-1 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{i.name}</span>
            {owner}
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{i.kind === 'webhook' ? 'Webhook' : INTEGRATION_KINDS[i.kind].label}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[state.tone]}`}>{state.label}</span>
          </p>
          <p className="break-all text-muted-foreground">
            {i.kind === 'webhook' ? i.url : `Liste ${i.listId} · clé ${i.apiKeyHint}`}
            {i.kind === 'webhook' && ` · ${i.events.map((e) => EVENT_LABELS[e] ?? e).join(', ')}`}
          </p>
          <p className="text-muted-foreground">
            30 derniers jours : {i.sent30d} reçu{i.sent30d > 1 ? 's' : ''}
            {i.failed30d > 0 && <> · {i.failed30d} en échec</>}
            {i.lastSuccessAt && <> · dernier envoi réussi le {formatDay(i.lastSuccessAt)}</>}
          </p>
          {i.lastError && (i.state !== 'active' || i.failureCount > 0) && (
            <p className="text-red-600">
              {i.state === 'paused' && i.failureCount > 0 ? 'Mise en pause automatiquement : ' : 'Dernière erreur : '}
              {i.lastError}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </div>
      {children}
    </li>
  );
}

/** Intégrations d'une boutique (ou de BlackStore) : webhooks, Brevo, Mailchimp et clés de l'API publique. */
export function IntegrationsManager({ basePath, intro, allowAgentsKey = false }: { basePath: string; intro: ReactNode; allowAgentsKey?: boolean }) {
  const { accessToken } = useAuthStore();
  const queryClient = useQueryClient();
  const storefront = useStorefrontUrl();
  const queryKey = ['integrations', basePath];
  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => api.get<IntegrationsResponse>(basePath, accessToken),
  });
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editing, setEditing] = useState<IntegrationView | null>(null);
  const [shownSecret, setShownSecret] = useState<{ title: string; value: string; hint: string } | null>(null);
  const [openLog, setOpenLog] = useState<string | null>(null);
  const [keyName, setKeyName] = useState('');
  const [agentsKey, setAgentsKey] = useState(false);
  // Espace vendeur : une clé d'API se crée avec le code PIN (elle donne accès aux ventes sans mot de passe).
  const needsPin = basePath.startsWith('/seller');
  const [keyPin, setKeyPin] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const reset = () => {
    setForm(EMPTY_FORM);
    setEditing(null);
  };

  const payload = () => {
    if (form.kind === 'webhook') return { name: form.name.trim(), url: form.url.trim(), events: form.events };
    return {
      name: form.name.trim(),
      // Modification : une clé vide garde l'ancienne.
      ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
      listId: form.listId.trim(),
    };
  };

  const save = useMutation({
    mutationFn: () =>
      editing
        ? api.patch<IntegrationView>(`${basePath}/${editing.id}`, payload(), accessToken)
        : api.post<IntegrationView & { signingSecret?: string }>(basePath, { kind: form.kind, ...payload() }, accessToken),
    onSuccess: (saved) => {
      refresh();
      reset();
      const secret = (saved as { signingSecret?: string }).signingSecret;
      if (secret) {
        setShownSecret({
          title: `Webhook « ${saved.name} » ajouté. Clé de signature :`,
          value: secret,
          hint: 'Facultatif : elle permet à votre programme de vérifier que les envois viennent de BlackStore. Vous la retrouverez avec « Afficher la clé ». Appuyez sur « Envoyer un essai » pour préparer votre scénario.',
        });
      }
      notify.success(editing ? 'Intégration enregistrée.' : 'Intégration ajoutée.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const toggle = useMutation({
    mutationFn: (i: IntegrationView) => api.patch<IntegrationView>(`${basePath}/${i.id}`, { isActive: !i.isActive }, accessToken),
    onSuccess: (updated) => {
      refresh();
      notify.success(updated.isActive ? 'Réactivée : les prochaines ventes lui seront envoyées.' : 'En pause : plus aucun envoi.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: (i: IntegrationView) => api.delete(`${basePath}/${i.id}`, accessToken),
    onSuccess: (_, i) => {
      refresh();
      if (editing?.id === i.id) reset();
      notify.success('Intégration supprimée.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const test = useMutation({
    mutationFn: (i: IntegrationView) => api.post<{ ok: boolean; message: string }>(`${basePath}/${i.id}/essai`, {}, accessToken),
    onSuccess: (result, i) => {
      queryClient.invalidateQueries({ queryKey: ['integrations', basePath, 'envois', i.id] });
      if (result.ok) notify.success(result.message);
      else notify.error(`Essai refusé : ${result.message}`);
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const reveal = useMutation({
    mutationFn: (i: IntegrationView) => api.get<{ secret: string }>(`${basePath}/${i.id}/cle`, accessToken),
    onSuccess: (result, i) =>
      setShownSecret({
        title: `Clé de signature de « ${i.name} » :`,
        value: result.secret,
        hint: 'Gardez-la secrète : elle sert à vérifier l’en-tête X-BlackStore-Signature.',
      }),
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const createKey = useMutation({
    mutationFn: () =>
      api.post<ApiKeyView & { key: string }>(`${basePath}/cles-api`, needsPin ? { name: keyName.trim(), pin: keyPin } : { name: keyName.trim(), ...(agentsKey ? { scope: 'agents' } : {}) }, accessToken),
    onSuccess: (created) => {
      refresh();
      setKeyName('');
      setKeyPin('');
      setAgentsKey(false);
      setNewKey(created.key);
    },
    onError: (err) => {
      setKeyPin('');
      notify.error(apiErrorMessage(err));
    },
  });

  const removeKey = useMutation({
    mutationFn: (k: ApiKeyView) => api.delete(`${basePath}/cles-api/${k.id}`, accessToken),
    onSuccess: () => {
      refresh();
      notify.success('Clé supprimée : les outils qui l’utilisaient n’ont plus accès.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (form.kind === 'webhook') {
      if (!/^https?:\/\//i.test(form.url.trim())) {
        notify.error('Collez l’adresse complète du webhook (https://…).');
        return;
      }
      if (form.events.length === 0) {
        notify.error('Choisissez au moins un événement.');
        return;
      }
    } else if ((!editing && !form.apiKey.trim()) || !form.listId.trim()) {
      notify.error('Indiquez la clé d’API et le numéro de la liste.');
      return;
    }
    save.mutate();
  };

  const startEdit = (i: IntegrationView) => {
    setEditing(i);
    setForm({ kind: i.kind, name: i.name, url: i.url ?? '', events: i.events, apiKey: '', listId: i.listId ?? '' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const integrations = data?.integrations ?? [];
  const keys = data?.apiKeys ?? [];
  const full = !!data && integrations.length >= data.limits.integrations;
  const ownerName = data?.owner === 'BlackStore' ? 'BlackStore' : 'votre boutique';
  const docs = `${storefront}/developpeurs`;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Intégrations</h1>
        <div className="space-y-1 text-sm text-muted-foreground">{intro}</div>
        <p className="mt-1 text-sm">
          <a href={docs} target="_blank" rel="noreferrer" className="text-primary underline">
            Guide : Zapier, Make, n8n, Brevo, Mailchimp et API
          </a>
        </p>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Chargement...</p>}
      {isError && <p className="text-sm text-red-600">Impossible de charger les intégrations. Rechargez la page.</p>}

      {data && !data.hasStore && (
        <p className="rounded-lg border border-dashed bg-background p-6 text-center text-sm text-muted-foreground">
          Créez d'abord <Link to="/vendeur/boutique" className="font-medium text-primary underline">votre boutique</Link> : les intégrations
          transmettent ses ventes.
        </p>
      )}

      {data?.hasStore && (
        <p className="rounded-lg border bg-background p-3 text-sm text-muted-foreground">
          {data.sharedBuyers > 0
            ? `${data.sharedBuyers} commande${data.sharedBuyers > 1 ? 's' : ''} de ${ownerName === 'BlackStore' ? 'BlackStore' : 'vos produits'} avec un client qui a accepté de partager son nom et son e-mail.`
            : 'Aucun client n’a encore accepté de partager son contact.'}{' '}
          À la commande, chaque client choisit (case décochée par défaut) ; sans son accord, la vente est transmise sans nom ni e-mail, et rien
          n'est ajouté à Brevo ou Mailchimp.
        </p>
      )}

      {shownSecret && <SecretBox {...shownSecret} onClose={() => setShownSecret(null)} />}

      {data?.hasStore && full && !editing && (
        <p className="rounded-lg border border-dashed bg-background p-4 text-sm text-muted-foreground">
          Vous avez {data.limits.integrations} intégrations, le maximum : supprimez-en une pour en ajouter une autre.
        </p>
      )}

      {data?.hasStore && (!full || editing) && (
        <form onSubmit={submit} className="space-y-4 rounded-lg border bg-background p-4">
          <h2 className="text-sm font-semibold">{editing ? `Modifier « ${editing.name} »` : 'Ajouter une intégration'}</h2>

          {!editing && (
            <fieldset className="grid gap-2 sm:grid-cols-3">
              <legend className="sr-only">Type d'intégration</legend>
              {(Object.keys(INTEGRATION_KINDS) as IntegrationKind[]).map((kind) => (
                <label
                  key={kind}
                  className={`flex cursor-pointer gap-3 rounded-md border p-3 text-sm ${form.kind === kind ? 'border-primary ring-1 ring-primary' : ''}`}
                >
                  <input type="radio" name="integration-kind" checked={form.kind === kind} onChange={() => set('kind', kind)} className="mt-0.5 h-4 w-4" />
                  <span>
                    <span className="block font-medium">{INTEGRATION_KINDS[kind].label}</span>
                    <span className="text-muted-foreground">{INTEGRATION_KINDS[kind].help}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          {form.kind === 'webhook' ? (
            <>
              <div>
                <label htmlFor="integration-url" className="mb-1 block text-sm font-medium">Adresse du webhook</label>
                <input
                  id="integration-url"
                  type="url"
                  required
                  maxLength={500}
                  placeholder="https://hooks.zapier.com/hooks/catch/…"
                  value={form.url}
                  onChange={(e) => set('url', e.target.value)}
                  className={INPUT_CLASS}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  Zapier : « Webhooks by Zapier › Catch Hook ». Make : « Webhooks › Custom webhook ». n8n : nœud « Webhook » (adresse de
                  production).
                </p>
              </div>
              <fieldset>
                <legend className="mb-1 text-sm font-medium">Événements</legend>
                <div className="flex flex-wrap gap-4 text-sm">
                  {(data.events.length ? data.events : ['sale.completed', 'sale.refunded']).map((event) => (
                    <label key={event} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={form.events.includes(event)}
                        onChange={(e) => set('events', e.target.checked ? [...form.events, event] : form.events.filter((x) => x !== event))}
                        className="h-4 w-4"
                      />
                      {EVENT_LABELS[event] ?? event}
                    </label>
                  ))}
                </div>
              </fieldset>
            </>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="integration-key" className="mb-1 block text-sm font-medium">
                  Clé d'API {form.kind === 'brevo' ? 'Brevo' : 'Mailchimp'}
                </label>
                <input
                  id="integration-key"
                  type="password"
                  autoComplete="off"
                  required={!editing}
                  maxLength={200}
                  placeholder={editing ? `Inchangée (${editing.apiKeyHint})` : form.kind === 'brevo' ? 'xkeysib-…' : '…-us21'}
                  value={form.apiKey}
                  onChange={(e) => set('apiKey', e.target.value)}
                  className={INPUT_CLASS}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {form.kind === 'brevo' ? 'Brevo › Paramètres › Clés API.' : 'Mailchimp › Profil › Extras › API keys.'} Vérifiée tout de suite,
                  gardée chiffrée.
                </p>
              </div>
              <div>
                <label htmlFor="integration-list" className="mb-1 block text-sm font-medium">
                  {form.kind === 'brevo' ? 'Numéro de la liste' : 'Identifiant de l’audience'}
                </label>
                <input
                  id="integration-list"
                  required
                  maxLength={60}
                  inputMode={form.kind === 'brevo' ? 'numeric' : undefined}
                  value={form.listId}
                  onChange={(e) => set('listId', e.target.value)}
                  className={INPUT_CLASS}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {form.kind === 'brevo' ? 'Contacts › Listes, colonne « ID ».' : 'Audience › Settings › Audience name and defaults.'}
                </p>
              </div>
            </div>
          )}

          <div className="sm:w-1/2">
            <label htmlFor="integration-name" className="mb-1 block text-sm font-medium">Nom (facultatif)</label>
            <input
              id="integration-name"
              maxLength={60}
              placeholder={form.kind === 'webhook' ? 'Zapier — Google Sheets' : 'Rempli avec le nom de la liste'}
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={save.isPending} className={BUTTON_CLASS}>
              {save.isPending ? 'Vérification...' : editing ? 'Enregistrer' : 'Ajouter'}
            </button>
            {editing && (
              <button type="button" onClick={reset} className="rounded-md border px-4 py-2 text-sm hover:bg-muted">
                Annuler
              </button>
            )}
          </div>
        </form>
      )}

      {data?.hasStore && integrations.length === 0 && (
        <p className="rounded-lg border border-dashed bg-background p-8 text-center text-sm text-muted-foreground">Aucune intégration pour l'instant.</p>
      )}

      <ul className="space-y-3">
        {integrations.map((i) => (
          <IntegrationItem
            key={i.id}
            integration={i}
            actions={
              <>
                <button type="button" disabled={test.isPending} onClick={() => test.mutate(i)} className={SMALL_BUTTON}>
                  {i.kind === 'webhook' ? 'Envoyer un essai' : 'Tester la connexion'}
                </button>
                <button type="button" onClick={() => setOpenLog(openLog === i.id ? null : i.id)} className={SMALL_BUTTON} aria-expanded={openLog === i.id}>
                  Journal
                </button>
                {i.kind === 'webhook' && (
                  <button type="button" disabled={reveal.isPending} onClick={() => reveal.mutate(i)} className={SMALL_BUTTON}>
                    Afficher la clé
                  </button>
                )}
                <button type="button" onClick={() => startEdit(i)} className={SMALL_BUTTON}>
                  Modifier
                </button>
                {!i.disabledByAdmin && (
                  <button type="button" disabled={toggle.isPending} onClick={() => toggle.mutate(i)} className={SMALL_BUTTON}>
                    {i.isActive ? 'Mettre en pause' : 'Réactiver'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm(`Supprimer « ${i.name} » ? Son journal d’envois sera effacé.`)) remove.mutate(i);
                  }}
                  className={DANGER_BUTTON}
                >
                  Supprimer
                </button>
              </>
            }
          >
            {openLog === i.id && <DeliveryLog basePath={basePath} integration={i} />}
          </IntegrationItem>
        ))}
      </ul>

      {data?.hasStore && (
        <section className="space-y-3 rounded-lg border bg-background p-4">
          <div>
            <h2 className="text-lg font-semibold">API</h2>
            <p className="text-sm text-muted-foreground">
              Pour un programme, un site ou un outil qui lit vos ventes et vos produits.{' '}
              <a href={`${docs}#api`} target="_blank" rel="noreferrer" className="text-primary underline">
                Documentation de l'API
              </a>
              . Une clé donne accès aux ventes de {ownerName} (avec le contact des clients qui l'ont accepté) : ne la partagez qu'avec des
              outils de confiance.
            </p>
          </div>

          {newKey && (
            <SecretBox
              title="Nouvelle clé d'API (elle ne sera plus jamais affichée) :"
              value={newKey}
              hint="Copiez-la maintenant dans votre outil. Si vous la perdez, supprimez-la et créez-en une autre."
              onClose={() => setNewKey(null)}
            />
          )}

          {keys.length < data.limits.apiKeys ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (keyName.trim().length < 2) {
                  notify.error('Donnez un nom à la clé (par exemple « Make »).');
                  return;
                }
                if (needsPin && keyPin.length !== 6) {
                  notify.error('Saisissez votre code PIN (6 chiffres).');
                  return;
                }
                createKey.mutate();
              }}
              className="flex flex-wrap items-end gap-2"
            >
              <div className="min-w-[12rem] flex-1">
                <label htmlFor="api-key-name" className="mb-1 block text-sm font-medium">Nom de la nouvelle clé</label>
                <input id="api-key-name" maxLength={60} placeholder="Make, Mon site…" value={keyName} onChange={(e) => setKeyName(e.target.value)} className={INPUT_CLASS} />
              </div>
              {allowAgentsKey && (
                <label className="flex basis-full items-start gap-2 text-sm">
                  <input type="checkbox" checked={agentsKey} onChange={(e) => setAgentsKey(e.target.checked)} className="mt-0.5 h-4 w-4" />
                  <span>
                    Clé pour vos agents (n8n)
                    <span className="block text-xs text-muted-foreground">
                      Ils voient l'état de toute la place de marché, sans e-mail, téléphone ni pièce d'identité, et n'ont aucun accès à l'argent.
                    </span>
                  </span>
                </label>
              )}
              {needsPin && <PinField id="api-key-pin" label="Code PIN" value={keyPin} onChange={setKeyPin} />}
              <button type="submit" disabled={createKey.isPending} className={BUTTON_CLASS}>
                {createKey.isPending ? 'Création...' : 'Créer une clé'}
              </button>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">{data.limits.apiKeys} clés au plus : supprimez-en une pour en créer une autre.</p>
          )}

          {keys.length > 0 && (
            <ul className="divide-y rounded-md border text-sm">
              {keys.map((k) => (
                <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <span className="font-medium">{k.name}</span>
                  {k.scope === 'agents' && <span className="rounded bg-orange-100 px-1.5 py-0.5 text-xs font-medium text-orange-800">Agents</span>}
                  <code className="font-mono text-xs text-muted-foreground">{k.hint}</code>
                  <span className="text-xs text-muted-foreground">
                    créée le {formatDay(k.createdAt)} · {k.lastUsedAt ? `utilisée le ${formatMoment(k.lastUsedAt)}` : 'jamais utilisée'}
                  </span>
                  <button
                    type="button"
                    disabled={removeKey.isPending}
                    onClick={() => {
                      if (window.confirm(`Supprimer la clé « ${k.name} » ? Les outils qui l’utilisent perdront l’accès.`)) removeKey.mutate(k);
                    }}
                    className="ml-auto text-xs text-red-600 underline"
                  >
                    Supprimer
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
