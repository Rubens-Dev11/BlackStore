import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Circle, type LucideIcon } from 'lucide-react';

/** Salutation selon l'heure : « Bonjour », « Bon après-midi » ou « Bonsoir ». */
export function greeting(date = new Date()): { text: string; emoji: string } {
  const h = date.getHours();
  if (h >= 5 && h < 12) return { text: 'Bonjour', emoji: '☀️' };
  if (h >= 12 && h < 18) return { text: 'Bon après-midi', emoji: '🌤️' };
  return { text: 'Bonsoir', emoji: '🌙' };
}

export function HomeGreeting({ name, subtitle }: { name?: string | null; subtitle: ReactNode }) {
  const g = greeting();
  const today = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  return (
    <header className="space-y-1">
      <p className="text-sm text-muted-foreground first-letter:uppercase">{today}</p>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
        {g.text}
        {name ? ` ${name}` : ''} ! <span aria-hidden="true">{g.emoji}</span>
      </h1>
      <p className="text-muted-foreground">{subtitle}</p>
    </header>
  );
}

/** Dessin de la carte « prochaine étape » : un carton ouvert d'où sort un produit. */
function BoxIllustration() {
  return (
    <svg viewBox="0 0 240 170" className="h-36 w-auto sm:h-40" aria-hidden="true">
      <ellipse cx="120" cy="150" rx="92" ry="12" className="fill-foreground/5" />
      <path d="M70 52 L120 32 L170 52 L120 72 Z" className="fill-background stroke-foreground" strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="96" y="14" width="48" height="56" rx="6" transform="rotate(-8 120 42)" className="fill-primary stroke-foreground" strokeWidth="2.5" />
      <path d="M106 30 h22 M106 40 h16" transform="rotate(-8 120 42)" className="stroke-primary-foreground" strokeWidth="3" strokeLinecap="round" />
      <path d="M70 52 L70 118 L120 140 L120 72 Z" className="fill-muted stroke-foreground" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M170 52 L170 118 L120 140 L120 72 Z" className="fill-background stroke-foreground" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M70 52 L48 76 L98 96 L120 72 Z" className="fill-background stroke-foreground" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M170 52 L192 76 L142 96 L120 72 Z" className="fill-muted stroke-foreground" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M186 18 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4 Z" className="fill-primary" />
      <path d="M52 30 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5 Z" className="fill-foreground/60" />
      <circle cx="204" cy="64" r="3.5" className="fill-foreground/40" />
    </svg>
  );
}

/** Grande carte de la prochaine étape, avec un bouton principal. */
export function NextStepCard({ eyebrow, title, text, action, to }: { eyebrow: string; title: string; text: ReactNode; action: string; to: string }) {
  return (
    <section className="flex flex-col items-center gap-6 rounded-3xl bg-muted/70 px-6 py-8 text-center sm:px-10 md:flex-row md:text-left">
      <BoxIllustration />
      <div className="flex-1 space-y-3">
        <p className="text-sm font-medium text-muted-foreground">💡 {eyebrow}</p>
        <h2 className="text-2xl font-bold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">{text}</p>
        <Link
          to={to}
          className="inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
        >
          {action}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}

/** Chiffre clé, avec une comparaison facultative. */
export function StatCard({ label, value, hint, icon: Icon }: { label: string; value: ReactNode; hint?: ReactNode; icon: LucideIcon }) {
  return (
    <div className="rounded-2xl border bg-background p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{label}</p>
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
          <Icon className="h-4 w-4 text-foreground/70" aria-hidden="true" />
        </span>
      </div>
      <p className="mt-2 text-2xl font-bold tracking-tight">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Carte « à traiter » : un nombre et un lien direct vers la liste. */
export function TodoCard({ label, count, to, icon: Icon }: { label: string; count: number; to: string; icon: LucideIcon }) {
  return (
    <Link to={to} className="group flex items-center gap-4 rounded-2xl border bg-background p-4 transition-colors hover:border-primary/50 hover:bg-primary/5">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-2xl font-bold leading-tight">{count}</span>
        <span className="block truncate text-sm text-muted-foreground">{label}</span>
      </span>
      <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
    </Link>
  );
}

/** Raccourci vers un outil, avec une phrase qui dit à quoi il sert. */
export function ShortcutCard({ title, text, to, icon: Icon }: { title: string; text: string; to: string; icon: LucideIcon }) {
  return (
    <Link to={to} className="group flex gap-3 rounded-2xl border bg-background p-4 transition-colors hover:border-primary/50">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground/80 group-hover:bg-primary/10 group-hover:text-primary">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-muted-foreground">{text}</span>
      </span>
    </Link>
  );
}

/** Liste « Bien démarrer » : étapes cochées et barre de progression. */
export function Checklist({ title, steps }: { title: string; steps: { label: string; detail?: ReactNode; done: boolean; to: string }[] }) {
  const done = steps.filter((s) => s.done).length;
  const percent = Math.round((done / steps.length) * 100);
  return (
    <section className="rounded-2xl border bg-background p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        <span className="text-sm text-muted-foreground">
          {done}/{steps.length} étapes
        </span>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${percent} % terminé`}>
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} />
      </div>
      <ol className="mt-4 divide-y">
        {steps.map((step) => (
          <li key={step.label}>
            <Link to={step.to} className="group flex items-center gap-3 py-3">
              {step.done ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" aria-label="Fait" />
              ) : (
                <Circle className="h-5 w-5 shrink-0 text-muted-foreground" aria-label="À faire" />
              )}
              <span className="min-w-0 flex-1">
                <span className={`block text-sm ${step.done ? 'text-muted-foreground line-through' : 'font-medium'}`}>{step.label}</span>
                {step.detail && <span className="block text-xs text-muted-foreground">{step.detail}</span>}
              </span>
              {!step.done && <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
