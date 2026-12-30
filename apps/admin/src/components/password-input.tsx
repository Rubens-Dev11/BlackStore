import { useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';

/** Champ de mot de passe avec un œil pour voir ce que l'on tape. Le texte reste caché à l'ouverture de la page. */
export function PasswordInput({ className = '', dark = false, ...input }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { /** Carte sombre (pages de connexion). */ dark?: boolean }) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <div className="relative">
      <input {...input} type={visible ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} className={`${className} pr-12`} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Masquer la saisie' : 'Afficher la saisie'}
        aria-controls={input.id}
        title={visible ? 'Masquer' : 'Afficher'}
        className={`absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-md transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400 ${dark ? 'text-gray-300 hover:text-white' : 'text-muted-foreground hover:text-foreground'}`}
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}
