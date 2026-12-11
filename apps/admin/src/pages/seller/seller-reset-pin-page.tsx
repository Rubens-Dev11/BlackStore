import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { sellerAuthRequest, SellerApiError } from '@/lib/seller-api';
import { pinDigits, pinProblem } from '@/lib/pin';
import { AuthButton, AuthField, AuthNotice, SellerAuthCard } from '@/layouts/seller-auth-card';

/** Nouveau code PIN après un oubli : lien reçu par e-mail (valable 1 heure) et mot de passe du compte. */
export function SellerResetPinPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [form, setForm] = useState({ password: '', pin: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.password) return setError('Saisissez votre mot de passe.');
    const problem = pinProblem(form.pin);
    if (problem) return setError(problem);
    if (form.confirm !== form.pin) return setError('Les deux codes PIN ne sont pas identiques.');

    setLoading(true);
    try {
      await sellerAuthRequest('reset-pin', { token, password: form.password, pin: form.pin });
      setDone(true);
    } catch (err) {
      setError(err instanceof SellerApiError ? err.message : 'Erreur. Réessayez.');
    } finally {
      setLoading(false);
    }
  };

  if (!token) {
    return (
      <SellerAuthCard title="Lien incomplet">
        <AuthNotice tone="error">
          Ce lien est incomplet. Utilisez le bouton reçu par e-mail, ou demandez un nouveau lien depuis « Mon compte » (Code PIN oublié).
        </AuthNotice>
      </SellerAuthCard>
    );
  }

  if (done) {
    return (
      <SellerAuthCard title="Code PIN enregistré">
        <div className="space-y-4">
          <AuthNotice tone="success">Votre nouveau code PIN est enregistré. Un e-mail de confirmation vous a été envoyé.</AuthNotice>
          <Link
            to="/vendeur/gains"
            className="block w-full py-2 px-4 bg-orange-600 hover:bg-orange-700 text-white text-center font-semibold rounded-md"
          >
            Aller à mes gains
          </Link>
        </div>
      </SellerAuthCard>
    );
  }

  return (
    <SellerAuthCard title="Nouveau code PIN">
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <AuthField
          label="Mot de passe du compte"
          id="password"
          type="password"
          autoComplete="current-password"
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
        />
        <AuthField
          label="Nouveau code PIN (6 chiffres)"
          id="pin"
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          maxLength={6}
          value={form.pin}
          onChange={(e) => setForm({ ...form, pin: pinDigits(e.target.value) })}
        />
        <AuthField
          label="Confirmer le code PIN"
          id="confirm"
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          maxLength={6}
          value={form.confirm}
          onChange={(e) => setForm({ ...form, confirm: pinDigits(e.target.value) })}
        />
        <p className="text-xs text-gray-400">
          Évitez les chiffres répétés ou qui se suivent (000000, 123456…), et le code de votre Mobile Money.
        </p>
        {error && <AuthNotice tone="error">{error}</AuthNotice>}
        <AuthButton type="submit" loading={loading}>
          {loading ? 'Enregistrement...' : 'Enregistrer le code PIN'}
        </AuthButton>
      </form>
    </SellerAuthCard>
  );
}
