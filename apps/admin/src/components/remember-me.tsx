const STORAGE_KEY = 'blackstore-remember-me';

/** Dernier choix fait sur cet appareil : la case n'est à cocher qu'une fois. */
export function rememberedChoice(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveRememberChoice(remember: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, remember ? '1' : '0');
  } catch {
    // Navigation privée ou stockage bloqué : la case sera simplement décochée la prochaine fois.
  }
}

/** Case « Rester connecté » des pages de connexion (carte sombre). */
export function RememberMe({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label htmlFor="remember" className="flex cursor-pointer items-start gap-3 py-1">
      <input
        id="remember"
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby="remember-hint"
        className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-brand-600"
      />
      <span className="text-sm text-gray-200">
        Rester connecté
        <span id="remember-hint" className="block text-xs text-gray-400">
          Pendant 30 jours sur cet appareil. À éviter sur un appareil partagé.
        </span>
      </span>
    </label>
  );
}
