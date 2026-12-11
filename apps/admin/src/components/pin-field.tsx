import { INPUT_CLASS } from '@/components/form-field';
import { pinDigits } from '@/lib/pin';

/** Champ de code PIN : 6 chiffres masqués, clavier numérique sur téléphone. */
export function PinField({
  id,
  label,
  value,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <input
        id={id}
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        maxLength={6}
        placeholder="••••••"
        value={value}
        onChange={(e) => onChange(pinDigits(e.target.value))}
        className={`${INPUT_CLASS} max-w-[10rem] tracking-[0.4em]`}
      />
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
