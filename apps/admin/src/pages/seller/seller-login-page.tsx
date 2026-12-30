import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '@/stores/use-auth-store';
import { sellerAuthRequest, SellerApiError, type SellerTokens } from '@/lib/seller-api';
import { sellerLoginSchema } from '@/lib/validations';
import { RememberMe, rememberedChoice, saveRememberChoice } from '@/components/remember-me';
import { AuthButton, AuthField, AuthNotice, SellerAuthCard } from '@/layouts/seller-auth-card';

export function SellerLoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const sessionExpired = searchParams.get('session') === 'expiree';
  const { accessToken, role, setSession } = useAuthStore();
  const [form, setForm] = useState({ email: '', password: '' });
  const [remember, setRemember] = useState(rememberedChoice);
  const [error, setError] = useState<SellerApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [resent, setResent] = useState(false);

  if (accessToken && role === 'seller') return <Navigate to="/vendeur" replace />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResent(false);

    const result = sellerLoginSchema.safeParse(form);
    if (!result.success) {
      setError(new SellerApiError(400, result.error.issues[0].message));
      return;
    }

    setLoading(true);
    try {
      const tokens = await sellerAuthRequest<SellerTokens>('login', { ...result.data, remember });
      saveRememberChoice(remember);
      setSession(tokens.accessToken, 'seller');
      navigate('/vendeur', { replace: true });
    } catch (err) {
      setError(err instanceof SellerApiError ? err : new SellerApiError(0, 'Erreur. Réessayez.'));
    } finally {
      setLoading(false);
    }
  };

  const resendVerification = async () => {
    try {
      await sellerAuthRequest('resend-verification', { email: form.email.trim() });
      setResent(true);
    } catch (err) {
      setError(err instanceof SellerApiError ? err : new SellerApiError(0, 'Erreur. Réessayez.'));
    }
  };

  return (
    <SellerAuthCard
      title="Connexion vendeur"
      footer={
        <>
          <p>
            <Link to="/vendeur/mot-de-passe-oublie" className="text-brand-400 hover:underline">Mot de passe oublié ?</Link>
          </p>
          <p>
            Pas encore de compte ?{' '}
            <Link to="/vendeur/inscription" className="text-brand-400 hover:underline">Devenir vendeur</Link>
          </p>
          <p className="pt-2 text-xs text-gray-500">
            Administrateur de Kit Studio ?{' '}
            <Link to="/login" className="text-gray-300 underline hover:text-white">Connexion admin</Link>
          </p>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {sessionExpired && !error && <AuthNotice tone="info">Votre session a expiré : reconnectez-vous pour continuer.</AuthNotice>}
        <AuthField label="E-mail" id="email" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <AuthField label="Mot de passe" id="password" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <RememberMe checked={remember} onChange={setRemember} />
        {error && (
          <AuthNotice tone="error">
            {error.message}
            {error.code === 'EMAIL_NOT_VERIFIED' && !resent && (
              <button type="button" onClick={resendVerification} className="mt-2 block text-brand-300 hover:underline">
                Renvoyer le lien de confirmation
              </button>
            )}
            {resent && <span className="mt-2 block">Un nouveau lien vient d'être envoyé.</span>}
          </AuthNotice>
        )}
        <AuthButton type="submit" loading={loading}>
          {loading ? 'Connexion...' : 'Se connecter'}
        </AuthButton>
      </form>
    </SellerAuthCard>
  );
}
