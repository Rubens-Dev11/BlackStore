import type { ChangeEvent } from 'react';

interface Props {
  watermark: boolean;
  password: boolean;
  /** Fichier actuel du produit : les réglages ne s'appliquent qu'à un PDF. */
  filePath?: string | null;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
}

const isPdf = (path?: string | null) => !!path && /\.pdf$/i.test(path.trim());

/**
 * Protection des PDF à la livraison (admin et vendeurs) : filigrane avec l'e-mail de l'acheteur, mot de passe
 * à l'ouverture (le numéro de commande). Les cases portent les noms pdfWatermark et pdfPassword.
 */
export function PdfProtectionFields({ watermark, password, filePath, onChange }: Props) {
  const otherFile = !!filePath && !isPdf(filePath);
  return (
    <div className="mt-4 space-y-3 rounded-md border border-dashed p-3">
      <p className="text-sm font-medium">Protection des PDF</p>
      <label className="flex cursor-pointer items-start gap-2 text-sm">
        <input type="checkbox" name="pdfWatermark" checked={watermark} onChange={onChange} className="mt-0.5 h-4 w-4 rounded" />
        <span>
          Filigrane avec l'e-mail de l'acheteur
          <span className="block text-xs text-muted-foreground">
            En bas de chaque page : « Acheté par client@exemple.com — commande BS-… — date ». Décourage le partage du fichier.
          </span>
        </span>
      </label>
      <label className="flex cursor-pointer items-start gap-2 text-sm">
        <input type="checkbox" name="pdfPassword" checked={password} onChange={onChange} className="mt-0.5 h-4 w-4 rounded" />
        <span>
          Mot de passe à l'ouverture
          <span className="block text-xs text-muted-foreground">
            Le mot de passe est le numéro de commande de l'acheteur, rappelé dans son e-mail, sur la page de téléchargement et dans « Mes
            achats ». Le PDF ne peut plus être modifié ; l'impression et la copie restent possibles.
          </span>
        </span>
      </label>
      <p className={`text-xs ${otherFile ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}>
        {otherFile
          ? "Le fichier actuel n'est pas un PDF : il est livré tel quel, ces réglages n'ont pas d'effet."
          : "S'applique aux fichiers PDF de 100 Mo au plus ; les autres fichiers sont livrés tels quels."}
      </p>
    </div>
  );
}
