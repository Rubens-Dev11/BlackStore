import { apiFetch, responseError } from './errors';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

/** Ne plus recevoir les annonces de mises à jour (jeton du lien de l'e-mail). */
export async function unsubscribeFromAnnouncements(jeton: string): Promise<{ message: string; email: string }> {
  const res = await apiFetch(`${API}/announcements/unsubscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jeton }),
  });
  if (!res.ok) {
    throw await responseError(res, "La désinscription n'a pas pu être enregistrée. Réessayez.");
  }
  return res.json();
}
