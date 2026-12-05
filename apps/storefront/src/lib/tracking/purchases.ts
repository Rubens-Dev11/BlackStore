/** Commandes déjà annoncées aux pixels depuis ce navigateur : un achat n'est compté qu'une fois. */
const KEY = 'blackstore_tracked_purchases';
const KEEP = 50;

function read(): string[] {
  try {
    const list = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function purchaseAlreadyTracked(orderNumber: string): boolean {
  return read().includes(orderNumber);
}

export function markPurchaseTracked(orderNumber: string): void {
  try {
    const list = read().filter((n) => n !== orderNumber);
    list.push(orderNumber);
    window.localStorage.setItem(KEY, JSON.stringify(list.slice(-KEEP)));
  } catch {
    // Stockage indisponible : au pire, un rechargement de la page renverrait l'achat (même identifiant d'événement).
  }
}
