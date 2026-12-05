import { INPUT_CLASS } from '@/components/form-field';
import { TRACKING_FIELDS, type TrackingField } from '@/lib/tracking';

/** Ce que font les pixels, dit une fois au-dessus des champs (admin et vendeur). */
export function TrackingExplanation({ scope }: { scope: 'platform' | 'store' }) {
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>
        Collez seulement l’<strong>identifiant</strong> de chaque outil, pas son code : BlackStore installe lui-même les balises.
        {scope === 'store'
          ? ' Vos pixels ne se chargent que sur votre page boutique, vos fiches produit et vos commandes.'
          : ' Ces outils se chargent sur toutes les pages de la boutique.'}
      </p>
      <p>
        Ils ne démarrent qu’après l’accord du visiteur (bandeau en bas du site). Événements envoyés : pages vues, fiche
        produit, ajout au panier, début de commande et achat. Les montants partent en euros, au taux fixe de 1 € = 655,957 FCFA.
      </p>
    </div>
  );
}

/** Champs d'identifiants des pixels ; les erreurs viennent de la validation du formulaire. */
export function TrackingIdInputs<F extends TrackingField>({
  fields,
  values,
  errors,
  onChange,
}: {
  fields: readonly F[];
  values: Record<F, string>;
  errors?: Partial<Record<F, string>>;
  onChange: (field: F, value: string) => void;
}) {
  return (
    <>
      {fields.map((field) => {
        const def = TRACKING_FIELDS[field];
        const error = errors?.[field];
        return (
          <div key={field}>
            <label htmlFor={field} className="mb-1 block text-sm font-medium">{def.label}</label>
            <input
              id={field}
              name={field}
              value={values[field]}
              onChange={(e) => onChange(field, e.target.value)}
              placeholder={def.placeholder}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              className={INPUT_CLASS}
            />
            {error ? (
              <p className="mt-1 text-xs text-destructive">{error}</p>
            ) : (
              <p className="mt-1 text-xs text-muted-foreground">{def.hint}</p>
            )}
          </div>
        );
      })}
    </>
  );
}
