import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/stores/use-auth-store';
import { api } from '@/lib/api';
import { formatFcfa, CategoryWithCount } from '@/lib/format';
import { notify } from '@/lib/toast';

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────

interface Product {
  id: string;
  name: string;
  slug: string;
  shortDescription: string | null;
  description: string | null;
  coverImageUrl: string | null;
  screenshots: string[];
  demoVideoUrl: string | null;
  installGuide: string | null;
  installVideoUrl: string | null;
  price: number;
  originalPrice: number | null;
  categoryId: string | null;
  tags: string[];
  version: string | null;
  fileSizeMb: number | null;
  platform: 'android' | 'desktop' | 'multiplatform';
  isActive: boolean;
  isFeatured: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  maxDownloads: number;
  downloadExpiryHours: number;
  filePath: string | null;
  pdfWatermark: boolean;
  pdfPassword: boolean;
  thankYouMessage: string | null;
  thankYouButtonLabel: string | null;
  thankYouButtonUrl: string | null;
}

interface ProductFormData {
  name: string;
  shortDescription: string;
  description: string;
  coverImageUrl: string;
  demoVideoUrl: string;
  installGuide: string;
  installVideoUrl: string;
  price: string;
  originalPrice: string;
  categoryId: string;
  tags: string;
  version: string;
  fileSizeMb: string;
  platform: 'android' | 'desktop' | 'multiplatform';
  isActive: boolean;
  isFeatured: boolean;
  seoTitle: string;
  seoDescription: string;
  maxDownloads: string;
  downloadExpiryHours: string;
  filePath: string;
  isFree: boolean;
  pdfWatermark: boolean;
  pdfPassword: boolean;
  thankYouMessage: string;
  thankYouButtonLabel: string;
  thankYouButtonUrl: string;
}

const EMPTY_FORM: ProductFormData = {
  name: '',
  shortDescription: '',
  description: '',
  coverImageUrl: '',
  demoVideoUrl: '',
  installGuide: '',
  installVideoUrl: '',
  price: '',
  originalPrice: '',
  categoryId: '',
  tags: '',
  version: '',
  fileSizeMb: '',
  platform: 'android',
  isActive: false,
  isFeatured: false,
  seoTitle: '',
  seoDescription: '',
  maxDownloads: '3',
  downloadExpiryHours: '72',
  filePath: '',
  isFree: false,
  pdfWatermark: true,
  pdfPassword: false,
  thankYouMessage: '',
  thankYouButtonLabel: '',
  thankYouButtonUrl: '',
};

function productToForm(p: Product): ProductFormData {
  return {
    name: p.name,
    shortDescription: p.shortDescription ?? '',
    description: p.description ?? '',
    coverImageUrl: p.coverImageUrl ?? '',
    demoVideoUrl: p.demoVideoUrl ?? '',
    installGuide: p.installGuide ?? '',
    installVideoUrl: p.installVideoUrl ?? '',
    price: String(p.price),
    originalPrice: p.originalPrice !== null ? String(p.originalPrice) : '',
    categoryId: p.categoryId ?? '',
    tags: p.tags.join(', '),
    version: p.version ?? '',
    fileSizeMb: p.fileSizeMb !== null ? String(p.fileSizeMb) : '',
    platform: p.platform,
    isActive: p.isActive,
    isFeatured: p.isFeatured,
    seoTitle: p.seoTitle ?? '',
    seoDescription: p.seoDescription ?? '',
    maxDownloads: String(p.maxDownloads),
    downloadExpiryHours: String(p.downloadExpiryHours),
    filePath: p.filePath ?? '',
    isFree: p.price === 0,
    pdfWatermark: p.pdfWatermark ?? true,
    pdfPassword: p.pdfPassword ?? false,
    thankYouMessage: p.thankYouMessage ?? '',
    thankYouButtonLabel: p.thankYouButtonLabel ?? '',
    thankYouButtonUrl: p.thankYouButtonUrl ?? '',
  };
}

function formToCreatePayload(f: ProductFormData) {
  const description =
    f.description.trim() ||
    f.shortDescription.trim() ||
    `Produit ${f.name.trim()}`;

  return {
    name: f.name.trim(),
    description: description.length >= 10 ? description : `${description} — BlackStore`,
    price: parseInt(f.price, 10),
    categoryId: f.categoryId,
    version: f.version.trim() || undefined,
    downloadLimit: parseInt(f.maxDownloads, 10) || 3,
    downloadExpiryHours: parseInt(f.downloadExpiryHours, 10) || 72,
    isFeatured: f.isFeatured,
    platform: f.platform,
    pdfWatermark: f.pdfWatermark,
    pdfPassword: f.pdfPassword,
    ...detailFields(f, undefined),
  };
}

/** Tags saisis « a, b, c » → liste. */
const splitTags = (value: string) =>
  value
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);

/**
 * Champs de la fiche (accroche, prix barré, vidéos, guide, SEO, tags). Un champ vide vaut `empty` :
 * absent à la création, null (effacé) à la modification.
 */
function detailFields(f: ProductFormData, empty: undefined | null) {
  const text = (value: string) => value.trim() || empty;
  return {
    shortDescription: text(f.shortDescription),
    originalPrice: f.originalPrice.trim() ? parseInt(f.originalPrice, 10) : empty,
    tags: splitTags(f.tags),
    installGuide: text(f.installGuide),
    demoVideoUrl: text(f.demoVideoUrl),
    installVideoUrl: text(f.installVideoUrl),
    seoTitle: text(f.seoTitle),
    seoDescription: text(f.seoDescription),
    thankYouMessage: text(f.thankYouMessage),
    thankYouButtonLabel: text(f.thankYouButtonLabel),
    thankYouButtonUrl: text(f.thankYouButtonUrl),
  };
}

function formToUpdatePayload(f: ProductFormData) {
  const description =
    f.description.trim() ||
    f.shortDescription.trim() ||
    undefined;

  return {
    name: f.name.trim(),
    description: description && description.length >= 10
      ? description
      : description
        ? `${description} — BlackStore`
        : undefined,
    price: parseInt(f.price, 10),
    categoryId: f.categoryId || undefined,
    version: f.version.trim() || undefined,
    downloadLimit: parseInt(f.maxDownloads, 10) || undefined,
    downloadExpiryHours: parseInt(f.downloadExpiryHours, 10) || undefined,
    isFeatured: f.isFeatured,
    isActive: f.isActive,
    ...(f.platform && { platform: f.platform }),
    pdfWatermark: f.pdfWatermark,
    pdfPassword: f.pdfPassword,
    ...detailFields(f, null),
  };
}

// ─────────────────────────────────────────────
// Composant principal
// ─────────────────────────────────────────────

import { productSchema } from '@/lib/validations';
import { apiErrorMessage } from '@/components/form-field';
import { YOUTUBE_URL_MESSAGE, youTubeId, youTubeThumbnail } from '@/lib/youtube';
import { ProductAnnouncement } from '@/components/product-announcement';
import { PdfProtectionFields } from '@/components/pdf-protection-fields';
import { ThankYouFields, thankYouError } from '@/components/thank-you-fields';
import { EmbedWidget } from '@/components/embed-widget';

function slugify(text: string) {
  return text.toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function ProductFormPage() {
  const { id } = useParams<{ id: string }>();
  const isEditing = Boolean(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { accessToken } = useAuthStore();

  const [form, setForm] = useState<ProductFormData>(EMPTY_FORM);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // ── Création silencieuse en arrière-plan (mode création uniquement) ──
  // autoCreatedIdRef : lecture synchrone (évite les races entre 2 uploads
  // déclenchés coup sur coup, avant que le state React n'ait re-render).
  // autoCreatedId (state) : sert uniquement à mettre à jour l'affichage.
  const autoCreatedIdRef = useRef<string | null>(null);
  const creatingPromiseRef = useRef<Promise<string> | null>(null);
  const [autoCreatedId, setAutoCreatedId] = useState<string | null>(null);
  const [isAutoCreating, setIsAutoCreating] = useState(false);

  // Echo local des uploads en mode création (pas de query `product` tant
  // que le formulaire n'est pas en édition réelle).
  const [uploadedFilePath, setUploadedFilePath] = useState<string | null>(null);
  const [uploadedCoverKey, setUploadedCoverKey] = useState<string | null>(null);
  const [uploadedScreenshots, setUploadedScreenshots] = useState<string[]>([]);

  // Progression réelle de chaque upload (0-100), null = pas d'upload en cours
  const [fileProgress, setFileProgress] = useState<number | null>(null);
  const [coverProgress, setCoverProgress] = useState<number | null>(null);
  const [screenshotsProgress, setScreenshotsProgress] = useState<number | null>(null);

  const { data: product, isLoading: productLoading } = useQuery({
    queryKey: ['product', id],
    queryFn: () => api.get<Product>(`/products/by-id/${id}`, accessToken),
    enabled: !!accessToken && isEditing && !!id,
  });

  // Charger les catégories pour le select
  const { data: categoriesData } = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<CategoryWithCount[]>('/categories', accessToken),
    enabled: !!accessToken,
  });

  // Pré-remplir le formulaire en mode édition
  useEffect(() => {
    if (product) {
      setForm(productToForm(product));
    }
  }, [product]);

  const createMutation = useMutation({
    mutationFn: (payload: ReturnType<typeof formToCreatePayload>) =>
      api.post<Product>('/products', payload, accessToken),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      navigate(`/produits/${created.id}/modifier`);
      notify.success('Produit créé');
    },
    onError: (err: unknown) => {
      notify.error(`Création impossible : ${apiErrorMessage(err)}`);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id: targetId, payload }: { id: string; payload: ReturnType<typeof formToUpdatePayload> }) =>
      api.patch<Product>(`/products/${targetId}`, payload, accessToken),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['product', id] });
      navigate('/produits');
      notify.success('Produit mis à jour');
    },
    onError: (err: unknown) => {
      notify.error(`Modification impossible : ${apiErrorMessage(err)}`);
    },
  });

  const uploadFileMutation = useMutation({
    mutationFn: ({ productId, file }: { productId: string; file: File }) => {
      const loaderId = notify.loading('Upload en cours...');
      const formData = new FormData();
      formData.append('file', file);
      setFileProgress(0);
      return api.postFormWithProgress<Product>(`/products/${productId}/upload`, formData, accessToken, setFileProgress)
        .then((res) => {
          notify.success('Fichier uploadé ✓', { id: loaderId });
          return res;
        })
        .catch((err) => {
          notify.error('Erreur upload fichier', { id: loaderId });
          throw err;
        })
        .finally(() => setFileProgress(null));
    },
    onSuccess: (updated) => {
      setUploadedFilePath(updated.filePath);
      queryClient.invalidateQueries({ queryKey: ['product', updated.id] });
    },
  });

  const uploadScreenshotsMutation = useMutation({
    mutationFn: ({ productId, files }: { productId: string; files: File[] }) => {
      const formData = new FormData();
      files.forEach((file) => formData.append('files', file));
      setScreenshotsProgress(0);
      return api.postFormWithProgress<Product>(`/products/${productId}/upload-screenshots`, formData, accessToken, setScreenshotsProgress)
        .finally(() => setScreenshotsProgress(null));
    },
    onSuccess: (updated) => {
      notify.success('Captures uploadées');
      setUploadedScreenshots(updated.screenshots ?? []);
      queryClient.invalidateQueries({ queryKey: ['product', updated.id] });
    },
    onError: () => {
      notify.error('Erreur upload captures');
    },
  });

  const uploadCoverMutation = useMutation({
    mutationFn: ({ productId, file }: { productId: string; file: File }) => {
      const loaderId = notify.loading('Upload de la couverture...');
      const formData = new FormData();
      formData.append('file', file);
      setCoverProgress(0);
      return api.postFormWithProgress<Product>(`/products/${productId}/upload-cover`, formData, accessToken, setCoverProgress)
        .then((res) => {
          notify.success('Couverture uploadée ✓', { id: loaderId });
          return res;
        })
        .catch((err) => {
          notify.error('Erreur upload couverture', { id: loaderId });
          throw err;
        })
        .finally(() => setCoverProgress(null));
    },
    onSuccess: (updated) => {
      setUploadedCoverKey(updated.coverImageUrl);
      queryClient.invalidateQueries({ queryKey: ['product', updated.id] });
    },
  });

  const isPending = createMutation.isPending || updateMutation.isPending;

  // ── Assure qu'un produit existe en base avant tout upload. ──
  // En édition : renvoie directement l'id existant.
  // En création : crée un brouillon silencieux au 1er appel (dédoublonné
  // via une promesse partagée pour éviter 2 créations si plusieurs champs
  // fichier sont remplis coup sur coup), les appels suivants réutilisent
  // le même id sans re-créer.
  async function ensureProductId(): Promise<string> {
    if (id) return id;
    if (autoCreatedIdRef.current) return autoCreatedIdRef.current;
    if (creatingPromiseRef.current) return creatingPromiseRef.current;

    const priceValue = parseInt(form.price, 10);
    if (form.name.trim().length < 3 || !form.categoryId || form.price === '' || isNaN(priceValue)) {
      throw new Error(
        "Renseigne au moins le nom (3 caractères min.), la catégorie et le prix avant d'ajouter un fichier."
      );
    }

    setIsAutoCreating(true);
    const payload = formToCreatePayload(form);
    const promise = api.post<Product>('/products', payload, accessToken)
      .then((created) => {
        autoCreatedIdRef.current = created.id;
        setAutoCreatedId(created.id);
        queryClient.invalidateQueries({ queryKey: ['products'] });
        notify.success('Brouillon créé — les fichiers sont associés à ce produit.');
        return created.id;
      })
      .finally(() => {
        creatingPromiseRef.current = null;
        setIsAutoCreating(false);
      });

    creatingPromiseRef.current = promise;
    return promise;
  }

  function handleChange(
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) {
    const { name, value, type } = e.target;
    if (type === 'checkbox') {
      setForm((prev) => ({ ...prev, [name]: (e.target as HTMLInputElement).checked }));

      // Special handling for isFree checkbox
      if (name === 'isFree') {
        setForm((prev) => ({
          ...prev,
          price: (e.target as HTMLInputElement).checked ? '0' : prev.price,
        }));
      }
    } else {
      setForm((prev) => ({ ...prev, [name]: value }));

      // Special handling for price input
      if (name === 'price') {
        const priceValue = parseInt(value, 10);
        setForm((prev) => ({
          ...prev,
          isFree: priceValue === 0,
        }));
      }
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    const targetId = id ?? autoCreatedIdRef.current;
    const payload = targetId ? formToUpdatePayload(form) : formToCreatePayload(form);

    // Validation Zod
    const result = productSchema.safeParse({
      ...payload,
      slug: slugify(payload.name),
      shortDescription: form.shortDescription, // On a besoin de valider la shortDescription aussi selon les règles
    });

    if (!result.success) {
      setErrorMsg(result.error.issues[0].message);
      return;
    }
    if ([form.demoVideoUrl, form.installVideoUrl].some((url) => url.trim() !== '' && !youTubeId(url))) {
      setErrorMsg(YOUTUBE_URL_MESSAGE);
      return;
    }
    const thankYouProblem = thankYouError(form);
    if (thankYouProblem) {
      setErrorMsg(thankYouProblem);
      return;
    }

    if (targetId) {
      updateMutation.mutate({ id: targetId, payload: payload as ReturnType<typeof formToUpdatePayload> });
    } else {
      createMutation.mutate(payload as ReturnType<typeof formToCreatePayload>);
    }
  }

  if (productLoading) {
    return (
      <div className="flex min-h-[300px] items-center justify-center p-6">
        <p className="text-sm text-muted-foreground">Chargement du produit...</p>
      </div>
    );
  }

  const categories = categoriesData ?? [];

  const displayFilePath = product?.filePath ?? uploadedFilePath;
  const displayCoverKey = product?.coverImageUrl ?? uploadedCoverKey;
  const displayScreenshots = (product?.screenshots && product.screenshots.length > 0)
    ? product.screenshots
    : uploadedScreenshots;

  // ─────────────────────────────────────────────
  // Rendu
  // ─────────────────────────────────────────────
  return (
    <div className="mx-auto max-w-3xl md:p-6">
      <div className="mb-6 flex items-center gap-4">
        <button
          onClick={() => navigate('/produits')}
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          ← Retour aux produits
        </button>
        <h1 className="text-2xl font-bold">
          {isEditing ? 'Modifier le produit' : 'Nouveau produit'}
        </h1>
      </div>

      {errorMsg && (
        <div className="mb-6 rounded-md bg-red-50 p-3 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
          {errorMsg}
        </div>
      )}


      <form onSubmit={handleSubmit} className="space-y-6">
        {/* ── Section Informations générales ── */}
        <fieldset className="rounded-lg border p-4">
          <legend className="mb-3 px-2 text-sm font-semibold">Informations générales</legend>

          <div className="mb-4">
            <label className="mb-1 block text-sm font-medium">
              Nom du produit <span className="text-red-500">*</span>
            </label>
            <input
              name="name"
              value={form.name}
              onChange={handleChange}
              required
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              placeholder="Ex: Adobe Photoshop 2026"
            />
          </div>

          <div className="mb-4">
            <label className="mb-1 block text-sm font-medium">Description courte</label>
            <input
              name="shortDescription"
              value={form.shortDescription}
              onChange={handleChange}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              placeholder="Accroche visible sur la liste produits (max ~150 car.)"
            />
          </div>

          <div className="mb-4">
            <label className="mb-1 block text-sm font-medium">Description complète</label>
            <textarea
              name="description"
              value={form.description}
              onChange={handleChange}
              rows={5}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              placeholder="Description détaillée du produit (HTML accepté)"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium">
                Catégorie <span className="text-red-500">*</span>
              </label>
              <select
                name="categoryId"
                value={form.categoryId}
                onChange={handleChange}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="">— Aucune catégorie —</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">Plateforme</label>
              <select
                name="platform"
                value={form.platform}
                onChange={handleChange}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="android">📱 Android</option>
                <option value="desktop">💻 Desktop</option>
                <option value="multiplatform">🌐 Multiplateforme</option>
              </select>
            </div>
          </div>
        </fieldset>

        {/* ── Section Prix ── */}
        <fieldset className="rounded-lg border p-4">
          <legend className="mb-3 px-2 text-sm font-semibold">Prix</legend>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium">
                Prix en FCFA <span className="text-red-500">*</span>
              </label>
              <div className="flex items-center space-x-3">
                <input
                  name="price"
                  type="number"
                  min="0"
                  value={form.price}
                  onChange={handleChange}
                  required
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                  placeholder="Ex: 5000"
                  disabled={form.isFree}
                />
                {!form.isFree && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    = {formatFcfa(parseInt(form.price || '0'))}
                  </p>
                )}
                <div className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    name="isFree"
                    checked={form.isFree}
                    onChange={(e) => {
                      setForm((prev) => ({
                        ...prev,
                        isFree: e.target.checked,
                        price: (e.target as HTMLInputElement).checked ? '0' : prev.price,
                      }));
                    }}
                    className="h-4 w-4 text-primary"
                  />
                  <label className="text-sm font-medium text-muted-foreground">
                    Produit gratuit
                  </label>
                </div>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">
                Prix barré (optionnel)
              </label>
              <input
                name="originalPrice"
                type="number"
                min="0"
                value={form.originalPrice}
                onChange={handleChange}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                placeholder="Ex: 8000 (si promo)"
              />
            </div>
          </div>
        </fieldset>

        {/* ── Section Médias ── */}
        <fieldset className="rounded-lg border p-4">
          <legend className="mb-3 px-2 text-sm font-semibold">Médias</legend>

          <p className="mb-4 text-xs text-muted-foreground">
            L'image de couverture se gère désormais via un bouton d'upload, dans la section « Upload fichiers » plus bas.
          </p>

          <div className="mb-4">
            <label className="mb-1 block text-sm font-medium">Vidéo de présentation (lien YouTube)</label>
            <input
              name="demoVideoUrl"
              type="url"
              value={form.demoVideoUrl}
              onChange={handleChange}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              placeholder="https://youtu.be/..."
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Vidéo en motion design ou démonstration, affichée en premier dans la galerie de la fiche, comme sur le Play Store.
            </p>
            {youTubeId(form.demoVideoUrl) ? (
              <img src={youTubeThumbnail(youTubeId(form.demoVideoUrl)!)} alt="Aperçu de la vidéo" className="mt-2 h-16 w-28 rounded-md border object-cover" />
            ) : (
              form.demoVideoUrl.trim() !== '' && <p className="mt-1 text-xs text-red-600">{YOUTUBE_URL_MESSAGE}</p>
            )}
          </div>
        </fieldset>

        {/* ── Section Fichier & Distribution ── */}
        <fieldset className="rounded-lg border p-4">
          <legend className="mb-3 px-2 text-sm font-semibold">Fichier & Distribution</legend>

          <div className="mb-4">
            <label className="mb-1 block text-sm font-medium">Chemin du fichier (MinIO)</label>
            <input
              name="filePath"
              value={displayFilePath ?? form.filePath}
              readOnly
              className="w-full rounded-md border bg-muted px-3 py-2 text-sm font-mono text-muted-foreground outline-none"
              placeholder="Aucun fichier envoyé"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Rempli automatiquement à l'envoi du fichier (section « Upload fichiers » plus bas).
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-sm font-medium">Version</label>
              <input
                name="version"
                value={form.version}
                onChange={handleChange}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                placeholder="1.0.0"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">Taille (Mo)</label>
              <input
                name="fileSizeMb"
                value={form.fileSizeMb}
                readOnly
                title="Calculée automatiquement à l'envoi du fichier"
                className="w-full rounded-md border bg-muted px-3 py-2 text-sm text-muted-foreground outline-none"
                placeholder="Automatique"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">Max téléchargements</label>
              <input
                name="maxDownloads"
                type="number"
                min="1"
                value={form.maxDownloads}
                onChange={handleChange}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
          </div>

          <div className="mt-4">
            <label className="mb-1 block text-sm font-medium">Expiration des liens (heures)</label>
            <input
              name="downloadExpiryHours"
              type="number"
              min="1"
              value={form.downloadExpiryHours}
              onChange={handleChange}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Durée de validité des tokens de téléchargement après paiement
            </p>
          </div>

          <PdfProtectionFields
            watermark={form.pdfWatermark}
            password={form.pdfPassword}
            filePath={uploadedFilePath ?? form.filePath}
            onChange={handleChange}
          />
        </fieldset>

        {/* ── Section Page de remerciement ── */}
        <fieldset className="rounded-lg border p-4">
          <legend className="mb-3 px-2 text-sm font-semibold">Page de remerciement</legend>
          <ThankYouFields
            values={form}
            from="BlackStore"
            title={false}
            onChange={(field, value) => setForm((prev) => ({ ...prev, [field]: value }))}
          />
        </fieldset>

        {/* ── Section Guide d'installation ── */}
        <fieldset className="rounded-lg border p-4">
          <legend className="mb-3 px-2 text-sm font-semibold">Guide d'installation</legend>
          <div className="mb-4">
            <label className="mb-1 block text-sm font-medium">Instructions d'installation</label>
            <textarea
              name="installGuide"
              value={form.installGuide}
              onChange={handleChange}
              rows={4}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              placeholder="Étapes d'installation pour l'utilisateur..."
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">Vidéo d'installation (lien YouTube)</label>
            <input
              name="installVideoUrl"
              type="url"
              value={form.installVideoUrl}
              onChange={handleChange}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              placeholder="https://youtu.be/..."
            />
            {form.installVideoUrl.trim() !== '' && !youTubeId(form.installVideoUrl) && (
              <p className="mt-1 text-xs text-red-600">{YOUTUBE_URL_MESSAGE}</p>
            )}
          </div>
        </fieldset>

        {/* ── Section SEO & Tags ── */}
        <fieldset className="rounded-lg border p-4">
          <legend className="mb-3 px-2 text-sm font-semibold">SEO & Tags</legend>

          <div className="mb-4">
            <label className="mb-1 block text-sm font-medium">Tags (séparés par des virgules)</label>
            <input
              name="tags"
              value={form.tags}
              onChange={handleChange}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              placeholder="android, gratuit, photoshop, 2026"
            />
          </div>

          <div className="mb-4">
            <label className="mb-1 block text-sm font-medium">
              Titre SEO <span className="text-xs text-muted-foreground">(max 70 car.)</span>
            </label>
            <input
              name="seoTitle"
              maxLength={70}
              value={form.seoTitle}
              onChange={handleChange}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              placeholder="Télécharger Photoshop 2026 APK — BlackStore"
            />
            <p className="mt-1 text-right text-xs text-muted-foreground">
              {form.seoTitle.length}/70
            </p>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">
              Description SEO <span className="text-xs text-muted-foreground">(max 160 car.)</span>
            </label>
            <textarea
              name="seoDescription"
              maxLength={160}
              rows={2}
              value={form.seoDescription}
              onChange={handleChange}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
              placeholder="Téléchargez Photoshop 2026 pour Android en FCFA..."
            />
            <p className="mt-1 text-right text-xs text-muted-foreground">
              {form.seoDescription.length}/160
            </p>
          </div>
        </fieldset>

        {/* ── Section Upload (création ET édition) ── */}
        <fieldset className="rounded-lg border p-4">
          <legend className="mb-3 px-2 text-sm font-semibold">Upload fichiers</legend>

          {!isEditing && !autoCreatedId && (
            <p className="mb-4 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
              Renseigne le nom, la catégorie et le prix ci-dessus pour activer l'upload. Le produit
              sera enregistré en brouillon (invisible sur le storefront) dès le premier fichier ajouté.
            </p>
          )}

          {isAutoCreating && (
            <p className="mb-4 text-xs text-muted-foreground">Préparation du brouillon…</p>
          )}

          {/* Image de couverture */}
          <div className="mb-4">
            <label className="mb-1 block text-sm font-medium">Image de couverture</label>
            {displayCoverKey && (
              <p className="mb-1 text-xs text-muted-foreground">
                Couverture actuelle : <code>{displayCoverKey}</code>
              </p>
            )}
            <input
              type="file"
              accept="image/*"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const productId = await ensureProductId();
                  uploadCoverMutation.mutate({ productId, file });
                } catch (err) {
                  notify.error(err instanceof Error ? err.message : "Impossible de préparer l'upload.");
                }
                e.target.value = '';
              }}
              disabled={uploadCoverMutation.isPending || isAutoCreating}
              className="block w-full text-sm"
            />
            {coverProgress !== null && (
              <div className="mt-2">
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-150"
                    style={{ width: `${coverProgress}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{coverProgress}%</p>
              </div>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              À défaut, la 1ère capture d'écran sera utilisée comme couverture.
            </p>
          </div>

          {displayFilePath && (
            <p className="mb-3 text-xs text-muted-foreground">
              Fichier actuel : <code>{displayFilePath}</code>
            </p>
          )}

          <div className="mb-4">
            <label className="mb-1 block text-sm font-medium">Fichier produit (tout format : PDF, APK, ZIP, audio, vidéo…)</label>
            <input
              type="file"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const productId = await ensureProductId();
                  uploadFileMutation.mutate({ productId, file });
                } catch (err) {
                  notify.error(err instanceof Error ? err.message : "Impossible de préparer l'upload.");
                }
                e.target.value = '';
              }}
              disabled={uploadFileMutation.isPending || isAutoCreating}
              className="block w-full text-sm"
            />
            {fileProgress !== null && (
              <div className="mt-2">
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-150"
                    style={{ width: `${fileProgress}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{fileProgress}%</p>
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">Captures d'écran (max 8)</label>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={async (e) => {
                const files = e.target.files;
                if (!files || files.length === 0) return;
                // Instantané immédiat : évite de dépendre de la FileList vivante
                // de l'input, qui se vide dès qu'on fait e.target.value = ''
                // plus bas (et l'upload étant async, ce reset peut survenir
                // avant que la requête n'ait lu les fichiers).
                const filesSnapshot = Array.from(files);
                try {
                  const productId = await ensureProductId();
                  uploadScreenshotsMutation.mutate({ productId, files: filesSnapshot });
                } catch (err) {
                  notify.error(err instanceof Error ? err.message : "Impossible de préparer l'upload.");
                }
                e.target.value = '';
              }}
              disabled={uploadScreenshotsMutation.isPending || isAutoCreating}
              className="block w-full text-sm"
            />
            {screenshotsProgress !== null && (
              <div className="mt-2">
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-150"
                    style={{ width: `${screenshotsProgress}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{screenshotsProgress}%</p>
              </div>
            )}
            {displayScreenshots.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {displayScreenshots.map((url) => (
                  <span key={url} className="rounded bg-muted px-2 py-1 text-xs">{url}</span>
                ))}
              </div>
            )}
          </div>
        </fieldset>

        {/* ── Section Visibilité ── */}
        <fieldset className="rounded-lg border p-4">
          <legend className="mb-3 px-2 text-sm font-semibold">Visibilité</legend>
          <div className="flex gap-6">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="isActive"
                checked={form.isActive}
                onChange={handleChange}
                className="h-4 w-4 rounded"
              />
              <span>Produit actif (visible sur le storefront)</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="isFeatured"
                checked={form.isFeatured}
                onChange={handleChange}
                className="h-4 w-4 rounded"
              />
              <span>Produit vedette (mis en avant)</span>
            </label>
          </div>
        </fieldset>

        {/* ── Actions ── */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={() => navigate('/produits')}
            className="rounded-md border px-4 py-2 text-sm hover:bg-muted"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={isPending || isAutoCreating}
            className="rounded-md bg-primary px-6 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {isPending
              ? 'Enregistrement...'
              : isAutoCreating
              ? 'Préparation...'
              : (isEditing || autoCreatedId)
              ? 'Enregistrer les modifications'
              : 'Créer le produit'}
          </button>
        </div>
      </form>

      {isEditing && id && <ProductAnnouncement productId={id} />}
      {isEditing && product && (
        <EmbedWidget
          kind="product"
          slug={product.slug}
          name={product.name}
          price={Number(product.price)}
          available={product.isActive}
          unavailableText="Le produit est masqué : cochez « Actif » et enregistrez pour obtenir les codes du widget."
        />
      )}
    </div>
  );
}

