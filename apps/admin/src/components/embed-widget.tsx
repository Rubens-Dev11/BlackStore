import { useState } from 'react';
import { notify } from '@/lib/toast';
import { useStorefrontUrl } from '@/lib/legal';

type Theme = 'sombre' | 'clair';

type EmbedTarget =
  | { kind: 'product'; slug: string; name: string; price: number }
  | { kind: 'store'; slug: string; name: string };

type Props = EmbedTarget & {
  /** Le produit est en vente (ou la boutique visible) : sinon, explication à la place des codes. */
  available: boolean;
  unavailableText: string;
};

/** Visites venues du widget : regroupées sous « Widget d'achat » dans les statistiques. */
const SOURCE = 'utm_source=widget';

const escapeAttr = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const BUTTON_STYLE =
  "display:inline-block;padding:12px 24px;border-radius:8px;background:#f97316;color:#ffffff;font:600 16px/1.2 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;text-decoration:none";

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Navigateur sans accès au presse-papiers (page non sécurisée…) : copie à l'ancienne.
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  notify.success('Copié : collez-le sur votre site.');
}

function CodeBlock({ title, hint, code, rows = 3 }: { title: string; hint: string; code: string; rows?: number }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{title}</h3>
        <button type="button" onClick={() => void copyText(code)} className="shrink-0 rounded-md border px-3 py-1 text-xs font-medium hover:bg-muted">
          Copier
        </button>
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <textarea
        readOnly
        rows={rows}
        value={code}
        aria-label={title}
        onFocus={(e) => e.currentTarget.select()}
        className="w-full resize-none rounded-md border bg-muted/40 p-2 font-mono text-xs"
      />
    </div>
  );
}

/**
 * Widget d'achat : codes à coller sur un autre site (blog, page de vente, WordPress, Wix…). L'achat se fait sur
 * BlackStore, dans un nouvel onglet.
 */
export function EmbedWidget(props: Props) {
  const base = useStorefrontUrl().replace(/\/+$/, '');
  const [theme, setTheme] = useState<Theme>('sombre');
  const slug = encodeURIComponent(props.slug);
  const themeQuery = theme === 'clair' ? '?theme=clair' : '';
  const title = escapeAttr(`${props.name} — BlackStore`);

  const isProduct = props.kind === 'product';
  const embedUrl = `${base}/integrer/${isProduct ? 'produit' : 'boutique'}/${slug}${themeQuery}`;
  const size = isProduct ? { width: '360', height: '500' } : { width: '100%', height: '620' };
  const iframeCode = `<iframe src="${embedUrl}" title="${title}" width="${size.width}" height="${size.height}" style="border:0;max-width:100%" loading="lazy"></iframe>`;

  return (
    <section className="mt-8 space-y-4 rounded-lg border p-4">
      <div>
        <h2 className="text-sm font-semibold">{isProduct ? 'Vendre sur un autre site' : 'Afficher la boutique sur un autre site'}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Collez l'un de ces codes sur votre site, votre blog ou votre page de vente (WordPress, Wix, Blogger, Systeme.io…). L'achat se
          fait sur BlackStore, dans un nouvel onglet. Les visites venues de là apparaissent dans les statistiques sous « Widget d'achat ».
        </p>
      </div>

      {!props.available ? (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{props.unavailableText}</p>
      ) : (
        <>
          {isProduct ? (
            <>
              <CodeBlock
                title="Lien d'achat direct"
                hint="Pour WhatsApp, Instagram, TikTok ou un e-mail : l'acheteur arrive directement sur la commande, le produit déjà dans son panier."
                code={`${base}/acheter/${slug}`}
                rows={1}
              />
              <CodeBlock
                title="Bouton"
                hint="Un bouton orange qui mène à la commande. Vous pouvez changer le texte entre les balises."
                code={`<a href="${base}/acheter/${slug}?${SOURCE}" target="_blank" rel="noopener" style="${BUTTON_STYLE}">${
                  props.price === 0 ? 'Télécharger gratuitement' : 'Acheter maintenant'
                }</a>`}
              />
            </>
          ) : (
            <CodeBlock
              title="Lien de la boutique"
              hint="Pour vos réseaux sociaux ou vos e-mails."
              code={`${base}/boutique/${slug}?${SOURCE}`}
              rows={1}
            />
          )}

          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-sm font-medium">{isProduct ? 'Carte du produit' : 'Vitrine de la boutique'}</h3>
              <div role="radiogroup" aria-label="Couleurs" className="flex rounded-md border p-0.5 text-xs">
                {(['sombre', 'clair'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={theme === value}
                    onClick={() => setTheme(value)}
                    className={`rounded px-3 py-1 ${theme === value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
                  >
                    {value === 'sombre' ? 'Fond sombre' : 'Fond clair'}
                  </button>
                ))}
              </div>
            </div>
            <div className={`overflow-hidden rounded-md border p-3 ${theme === 'clair' ? 'bg-zinc-100' : 'bg-zinc-800'}`}>
              <iframe
                key={embedUrl}
                src={embedUrl}
                title={`Aperçu — ${props.name}`}
                width={size.width}
                height={size.height}
                style={{ border: 0, maxWidth: '100%' }}
                loading="lazy"
              />
            </div>
            <CodeBlock
              title={isProduct ? 'Code de la carte' : 'Code de la vitrine'}
              hint={
                isProduct
                  ? 'La carte se met à jour toute seule : nouveau prix, nouvelle couverture, produit retiré.'
                  : 'La vitrine montre tous vos produits en vente et se met à jour toute seule.'
              }
              code={iframeCode}
            />
          </div>
        </>
      )}
    </section>
  );
}
