import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { notify } from '@/lib/toast';
import type { SellerProfile } from '@/lib/seller-api';
import { pinLockedUntil, pinProblem } from '@/lib/pin';
import { sellerChangePasswordSchema, sellerProfileSchema } from '@/lib/validations';
import { useAuthStore } from '@/stores/use-auth-store';
import { apiErrorMessage as errorMessage, BUTTON_CLASS, FormField as Field } from '@/components/form-field';
import { PinField } from '@/components/pin-field';

/**
 * Code PIN : création avec le mot de passe, changement avec le code actuel, et « Code PIN oublié » (lien par
 * e-mail, puis mot de passe).
 */
function PinSection({ me }: { me: SellerProfile | undefined }) {
  const queryClient = useQueryClient();
  const { accessToken } = useAuthStore();
  const [create, setCreate] = useState({ password: '', pin: '', confirm: '' });
  const [change, setChange] = useState({ currentPin: '', newPin: '', confirm: '' });
  const [saving, setSaving] = useState(false);
  const [sendingLink, setSendingLink] = useState(false);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['seller-me'] });
    queryClient.invalidateQueries({ queryKey: ['seller-wallet'] });
  };

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!create.password) return notify.error('Saisissez votre mot de passe');
    const problem = pinProblem(create.pin);
    if (problem) return notify.error(problem);
    if (create.confirm !== create.pin) return notify.error('Les deux codes PIN ne sont pas identiques');
    setSaving(true);
    try {
      await api.post('/seller/me/pin', { password: create.password, pin: create.pin }, accessToken);
      setCreate({ password: '', pin: '', confirm: '' });
      notify.success('Code PIN créé : il vous sera demandé pour retirer vos gains.');
      refresh();
    } catch (err) {
      notify.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const submitChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (change.currentPin.length !== 6) return notify.error('Saisissez votre code PIN actuel (6 chiffres)');
    const problem = pinProblem(change.newPin, 'Le nouveau code PIN');
    if (problem) return notify.error(problem);
    if (change.confirm !== change.newPin) return notify.error('Les deux nouveaux codes PIN ne sont pas identiques');
    setSaving(true);
    try {
      await api.patch('/seller/me/pin', { currentPin: change.currentPin, newPin: change.newPin }, accessToken);
      setChange({ currentPin: '', newPin: '', confirm: '' });
      notify.success('Code PIN changé');
    } catch (err) {
      notify.error(errorMessage(err));
      setChange((prev) => ({ ...prev, currentPin: '' }));
    } finally {
      setSaving(false);
      refresh();
    }
  };

  const sendResetLink = async () => {
    setSendingLink(true);
    try {
      const { message } = await api.post<{ message: string }>('/seller/me/pin/oubli', {}, accessToken);
      notify.success(message);
    } catch (err) {
      notify.error(errorMessage(err));
    } finally {
      setSendingLink(false);
    }
  };

  const lockedUntil = pinLockedUntil(me?.pinLockedUntil);

  return (
    <section id="code-pin" className="scroll-mt-20 space-y-4 rounded-lg border bg-background p-4">
      <div>
        <h2 className="text-sm font-semibold">Code PIN</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Six chiffres demandés pour retirer vos gains et pour créer une clé d'API, même quand vous êtes déjà connecté. Choisissez un code
          différent de celui de votre Mobile Money et ne le donnez à personne : l'équipe BlackStore ne vous le demandera jamais.
        </p>
      </div>

      {!me ? null : !me.pinSetAt ? (
        <form onSubmit={submitCreate} className="space-y-4" noValidate>
          <Field
            label="Mot de passe du compte"
            id="pinPassword"
            type="password"
            autoComplete="current-password"
            value={create.password}
            onChange={(e) => setCreate({ ...create, password: e.target.value })}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PinField id="newPinCreate" label="Code PIN (6 chiffres)" value={create.pin} onChange={(pin) => setCreate({ ...create, pin })} />
            <PinField id="newPinCreateConfirm" label="Confirmer le code PIN" value={create.confirm} onChange={(confirm) => setCreate({ ...create, confirm })} />
          </div>
          <p className="text-xs text-muted-foreground">Évitez les chiffres répétés ou qui se suivent (000000, 123456…) : ils sont refusés.</p>
          <button type="submit" disabled={saving} className={BUTTON_CLASS}>
            {saving ? 'Enregistrement...' : 'Créer mon code PIN'}
          </button>
        </form>
      ) : (
        <>
          <p className="text-sm">
            Code PIN actif depuis le{' '}
            {new Date(me.pinSetAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}.
          </p>
          {lockedUntil && (
            <p className="rounded-md border border-yellow-300 bg-yellow-50 px-3 py-2 text-sm text-yellow-900 dark:border-yellow-800 dark:bg-yellow-950 dark:text-yellow-200">
              Bloqué jusqu'à {lockedUntil} après 5 codes faux. Si ce n'était pas vous, changez votre mot de passe.
            </p>
          )}
          <form onSubmit={submitChange} className="space-y-4" noValidate>
            <PinField id="currentPin" label="Code PIN actuel" value={change.currentPin} onChange={(currentPin) => setChange({ ...change, currentPin })} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <PinField id="newPin" label="Nouveau code PIN" value={change.newPin} onChange={(newPin) => setChange({ ...change, newPin })} />
              <PinField id="newPinConfirm" label="Confirmer le nouveau code" value={change.confirm} onChange={(confirm) => setChange({ ...change, confirm })} />
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <button type="submit" disabled={saving || !!lockedUntil} className={BUTTON_CLASS}>
                {saving ? 'Enregistrement...' : 'Changer le code PIN'}
              </button>
              <button type="button" onClick={sendResetLink} disabled={sendingLink} className="text-sm text-primary hover:underline disabled:opacity-50">
                {sendingLink ? 'Envoi...' : 'Code PIN oublié ?'}
              </button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}

export function SellerAccountPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { accessToken, clearAuth } = useAuthStore();
  const { data: me } = useQuery({
    queryKey: ['seller-me'],
    queryFn: () => api.get<SellerProfile>('/seller/me', accessToken),
  });

  const [profile, setProfile] = useState({ firstName: '', lastName: '', phone: '' });
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    if (me) setProfile({ firstName: me.firstName, lastName: me.lastName, phone: me.phone });
  }, [me]);

  // Lien « Mon compte → Code PIN » (accueil, page des gains) : on descend jusqu'à la section.
  const pinTarget = location.hash === '#code-pin' && !!me;
  useEffect(() => {
    if (pinTarget) document.getElementById('code-pin')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [pinTarget]);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = sellerProfileSchema.safeParse(profile);
    if (!result.success) {
      notify.error(result.error.issues[0].message);
      return;
    }
    setSavingProfile(true);
    try {
      const updated = await api.patch<SellerProfile>('/seller/me', result.data, accessToken);
      queryClient.setQueryData(['seller-me'], updated);
      notify.success('Profil enregistré');
    } catch (err) {
      notify.error(errorMessage(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = sellerChangePasswordSchema.safeParse(passwords);
    if (!result.success) {
      notify.error(result.error.issues[0].message);
      return;
    }
    setSavingPassword(true);
    try {
      await api.patch('/seller/me/password', { currentPassword: passwords.currentPassword, newPassword: passwords.newPassword }, accessToken);
      // Le changement ferme toutes les sessions, y compris celle-ci.
      clearAuth();
      notify.success('Mot de passe modifié. Reconnectez-vous avec le nouveau mot de passe.');
      navigate('/vendeur/connexion', { replace: true });
    } catch (err) {
      notify.error(errorMessage(err));
      setSavingPassword(false);
    }
  };

  return (
    <div className="max-w-xl space-y-6">
      <h1 className="text-2xl font-bold">Mon compte</h1>

      <form onSubmit={saveProfile} className="space-y-4 rounded-lg border bg-background p-4" noValidate>
        <h2 className="text-sm font-semibold">Informations personnelles</h2>
        <div>
          <p className="mb-1 block text-sm font-medium">E-mail</p>
          <p className="text-sm text-muted-foreground">{me?.email ?? '…'}</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Prénom" id="firstName" autoComplete="given-name" value={profile.firstName} onChange={(e) => setProfile({ ...profile, firstName: e.target.value })} />
          <Field label="Nom" id="lastName" autoComplete="family-name" value={profile.lastName} onChange={(e) => setProfile({ ...profile, lastName: e.target.value })} />
        </div>
        <Field label="Téléphone (Mobile Money)" id="phone" type="tel" autoComplete="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} />
        <button type="submit" disabled={savingProfile || !me} className={BUTTON_CLASS}>
          {savingProfile ? 'Enregistrement...' : 'Enregistrer'}
        </button>
      </form>

      <form onSubmit={savePassword} className="space-y-4 rounded-lg border bg-background p-4" noValidate>
        <h2 className="text-sm font-semibold">Changer le mot de passe</h2>
        <Field label="Mot de passe actuel" id="currentPassword" type="password" autoComplete="current-password" value={passwords.currentPassword} onChange={(e) => setPasswords({ ...passwords, currentPassword: e.target.value })} />
        <Field label="Nouveau mot de passe (8 caractères, une lettre et un chiffre)" id="newPassword" type="password" autoComplete="new-password" value={passwords.newPassword} onChange={(e) => setPasswords({ ...passwords, newPassword: e.target.value })} />
        <Field label="Confirmer le nouveau mot de passe" id="confirmPassword" type="password" autoComplete="new-password" value={passwords.confirmPassword} onChange={(e) => setPasswords({ ...passwords, confirmPassword: e.target.value })} />
        <p className="text-xs text-muted-foreground">
          Après le changement, toutes vos sessions ouvertes sont fermées : il faudra vous reconnecter.
        </p>
        <button type="submit" disabled={savingPassword} className={BUTTON_CLASS}>
          {savingPassword ? 'Enregistrement...' : 'Changer le mot de passe'}
        </button>
      </form>

      <PinSection me={me} />
    </div>
  );
}
