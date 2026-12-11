/**
 * Code PIN des vendeurs : mêmes règles que l'API (6 chiffres, ni un seul chiffre répété, ni une suite comme
 * 123456 ou 987654, ni un motif répété comme 121212 ou 123123).
 */
export function pinProblem(pin: string, label = 'Le code PIN'): string | null {
  if (!/^\d{6}$/.test(pin)) return `${label} doit faire exactement 6 chiffres.`;
  const weak =
    /^(\d)\1+$/.test(pin) ||
    '01234567890'.includes(pin) ||
    '09876543210'.includes(pin) ||
    /^(\d\d)\1\1$/.test(pin) ||
    /^(\d{3})\1$/.test(pin);
  return weak ? `${label} est trop facile à deviner (chiffres répétés ou qui se suivent) : choisissez-en un autre.` : null;
}

/** Garde seulement les chiffres, 6 au plus. */
export const pinDigits = (value: string) => value.replace(/\D/g, '').slice(0, 6);

/** Heure de fin d'un blocage, ou null s'il est terminé. */
export function pinLockedUntil(iso: string | null | undefined): string | null {
  if (!iso || new Date(iso) <= new Date()) return null;
  return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
