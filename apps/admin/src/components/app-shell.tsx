import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronDown,
  ExternalLink,
  HelpCircle,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  User,
  X,
  type LucideIcon,
} from 'lucide-react';
import { PageErrorBoundary } from '@/components/page-error-boundary';

/** Une rubrique du menu : un lien, ou un groupe qui s'ouvre sur ses sous-rubriques. */
export interface ShellNavItem {
  label: string;
  icon: LucideIcon;
  to?: string;
  /** Lien actif seulement sur l'adresse exacte (accueil). */
  end?: boolean;
  badge?: number;
  /** Mots en plus pour la recherche rapide. */
  keywords?: string;
  children?: { label: string; to: string; badge?: number; keywords?: string }[];
}

/** Action du bouton « + » et de la recherche rapide. */
export interface ShellAction {
  label: string;
  to: string;
  icon: LucideIcon;
}

interface AppShellProps {
  /** Pavé en haut du menu : boutique du vendeur ou « BlackStore ». */
  brand: { name: string; caption: string; logoUrl?: string | null };
  nav: ShellNavItem[];
  homePath: string;
  createActions: ShellAction[];
  /** Adresse publique ouverte par « Voir ma boutique ». */
  storeUrl?: string | null;
  storeLabel: string;
  user: { name: string; email?: string | null; accountPath: string };
  helpUrl: string;
  onLogout: () => void;
  /** Bandeau affiché au-dessus de chaque page (compte en attente…). */
  notice?: ReactNode;
}

const COLLAPSE_KEY = 'blackstore-menu-reduit';

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

const groupBadge = (item: ShellNavItem) => item.badge ?? item.children?.reduce((sum, c) => sum + (c.badge ?? 0), 0) ?? 0;

function Badge({ count, className = '' }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span className={`min-w-5 rounded-full bg-primary px-1.5 py-0.5 text-center text-[11px] font-semibold leading-none text-primary-foreground ${className}`}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** Rubrique (et sous-rubrique) qui correspond à l'adresse ouverte : la plus précise gagne. */
function findCurrent(nav: ShellNavItem[], pathname: string) {
  let best: { group?: ShellNavItem; label: string; to: string } | null = null;
  const consider = (to: string, label: string, group?: ShellNavItem, end?: boolean) => {
    const match = end ? pathname === to : pathname === to || pathname.startsWith(to + '/');
    if (match && (!best || to.length > best.to.length)) best = { group, label, to };
  };
  for (const item of nav) {
    if (item.to) consider(item.to, item.label, undefined, item.end);
    for (const child of item.children ?? []) consider(child.to, child.label, item);
  }
  return best as { group?: ShellNavItem; label: string; to: string } | null;
}

function Sidebar({
  props,
  collapsed,
  onToggle,
  onNavigate,
  onClose,
}: {
  props: AppShellProps;
  collapsed: boolean;
  onToggle?: () => void;
  onNavigate?: () => void;
  /** Téléphone : bouton de fermeture du panneau, à côté de la boutique. */
  onClose?: () => void;
}) {
  const { pathname } = useLocation();
  const current = findCurrent(props.nav, pathname);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const itemClass = (active: boolean) =>
    [
      'group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
      collapsed ? 'justify-center px-0' : '',
      active ? 'bg-background text-foreground shadow-sm ring-1 ring-border' : 'text-muted-foreground hover:bg-background/70 hover:text-foreground',
    ].join(' ');
  const iconClass = (active: boolean) => `h-5 w-5 shrink-0 ${active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'}`;

  return (
    <div className="flex h-full flex-col gap-4 p-3">
      <div className="flex items-center gap-2">
        <Link
          to={props.homePath}
          onClick={onNavigate}
          title={collapsed ? props.brand.name : undefined}
          className={`flex min-w-0 flex-1 items-center gap-3 rounded-2xl border bg-background p-2.5 shadow-sm transition-colors hover:border-primary/40 ${collapsed ? 'justify-center' : ''}`}
        >
          {props.brand.logoUrl ? (
            <img src={props.brand.logoUrl} alt="" className="h-9 w-9 shrink-0 rounded-xl object-cover" />
          ) : (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground text-sm font-bold text-background">
              {props.brand.name.trim().charAt(0).toUpperCase() || 'B'}
            </span>
          )}
          {!collapsed && (
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{props.brand.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{props.brand.caption}</span>
            </span>
          )}
        </Link>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Fermer le menu" className="rounded-full p-2 text-muted-foreground hover:bg-background">
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <nav className="-mx-1 flex-1 space-y-1 overflow-y-auto px-1" aria-label="Menu principal">
        {props.nav.map((item) => {
          const Icon = item.icon;
          const badge = groupBadge(item);
          if (!item.children) {
            return (
              <NavLink
                key={item.label}
                to={item.to!}
                end={item.end}
                onClick={onNavigate}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) => `${itemClass(isActive)} relative`}
              >
                {({ isActive }) => (
                  <>
                    <Icon className={iconClass(isActive)} aria-hidden="true" />
                    {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                    <Badge count={badge} className={collapsed ? 'absolute -right-1 -top-1' : ''} />
                  </>
                )}
              </NavLink>
            );
          }
          const groupActive = current?.group === item;
          // Replié : le groupe mène à sa première sous-rubrique.
          if (collapsed) {
            return (
              <Link key={item.label} to={item.children[0].to} onClick={onNavigate} title={item.label} className={`${itemClass(groupActive)} relative`}>
                <Icon className={iconClass(groupActive)} aria-hidden="true" />
                <Badge count={badge} className="absolute -right-1 -top-1" />
              </Link>
            );
          }
          const isOpen = open[item.label] ?? groupActive;
          return (
            <div key={item.label}>
              <button
                type="button"
                onClick={() => setOpen((o) => ({ ...o, [item.label]: !isOpen }))}
                aria-expanded={isOpen}
                className={itemClass(false) + (groupActive ? ' text-foreground' : '')}
              >
                <Icon className={iconClass(groupActive)} aria-hidden="true" />
                <span className="flex-1 truncate text-left">{item.label}</span>
                {!isOpen && <Badge count={badge} />}
                <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>
              {isOpen && (
                <div className="ml-5 mt-1 space-y-0.5 border-l pl-3">
                  {item.children.map((child) => (
                    <NavLink
                      key={child.to}
                      to={child.to}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        [
                          'flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors',
                          isActive ? 'bg-background font-medium text-foreground shadow-sm ring-1 ring-border' : 'text-muted-foreground hover:bg-background/70 hover:text-foreground',
                        ].join(' ')
                      }
                    >
                      <span className="flex-1 truncate">{child.label}</span>
                      <Badge count={child.badge ?? 0} />
                    </NavLink>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="space-y-1 border-t pt-3">
        <a href={props.helpUrl} target="_blank" rel="noreferrer" title={collapsed ? "Centre d'aide" : undefined} className={itemClass(false)}>
          <HelpCircle className={iconClass(false)} aria-hidden="true" />
          {!collapsed && <span className="flex-1 truncate">Centre d'aide</span>}
        </a>
        {onToggle && (
          <button type="button" onClick={onToggle} title={collapsed ? 'Agrandir le menu' : undefined} className={itemClass(false)}>
            {collapsed ? <PanelLeftOpen className={iconClass(false)} aria-hidden="true" /> : <PanelLeftClose className={iconClass(false)} aria-hidden="true" />}
            {!collapsed && <span className="flex-1 truncate text-left">Réduire le menu</span>}
          </button>
        )}
      </div>
    </div>
  );
}

/** Recherche rapide (Ctrl K) : toutes les rubriques et les actions, au clavier. */
function QuickSearch({ props, onClose }: { props: AppShellProps; onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const entries = useMemo(() => {
    const list: { label: string; hint: string; to: string; icon: LucideIcon; keywords: string }[] = [];
    for (const action of props.createActions) list.push({ label: action.label, hint: 'Action', to: action.to, icon: action.icon, keywords: '' });
    for (const item of props.nav) {
      if (item.to) list.push({ label: item.label, hint: 'Rubrique', to: item.to, icon: item.icon, keywords: item.keywords ?? '' });
      for (const child of item.children ?? []) list.push({ label: child.label, hint: item.label, to: child.to, icon: item.icon, keywords: `${item.label} ${child.keywords ?? ''}` });
    }
    return list;
  }, [props.createActions, props.nav]);
  const q = normalize(query.trim());
  const results = q ? entries.filter((e) => normalize(`${e.label} ${e.hint} ${e.keywords}`).includes(q)) : entries;

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => setIndex(0), [query]);

  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Recherche rapide">
      <button type="button" aria-label="Fermer" onClick={onClose} className="absolute inset-0 bg-black/40" />
      <div className="relative w-full max-w-lg overflow-hidden rounded-2xl border bg-background shadow-2xl">
        <div className="flex items-center gap-3 border-b px-4">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIndex((i) => Math.min(i + 1, results.length - 1));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIndex((i) => Math.max(i - 1, 0));
              }
              if (e.key === 'Enter' && results[index]) go(results[index].to);
            }}
            placeholder="Aller à une page, ajouter un produit…"
            className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            aria-label="Rechercher une page"
          />
          <kbd className="rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground">Échap</kbd>
        </div>
        <ul className="max-h-[50vh] overflow-y-auto p-2">
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Aucun résultat pour « {query} ».</li>}
          {results.map((r, i) => {
            const Icon = r.icon;
            return (
              <li key={`${r.hint}-${r.to}-${r.label}`}>
                <button
                  type="button"
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => go(r.to)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm ${i === index ? 'bg-muted' : ''}`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="flex-1 truncate">{r.label}</span>
                  <span className="text-xs text-muted-foreground">{r.hint}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** Petit menu déroulant (bouton « + », compte) qui se ferme au clic dehors ou avec Échap. */
function Dropdown({ button, label, children }: { button: ReactNode; label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex">
        {button}
      </button>
      {open && <div className="absolute right-0 top-full z-40 mt-2 w-64 rounded-xl border bg-background p-1.5 shadow-xl">{children(() => setOpen(false))}</div>}
    </div>
  );
}

const roundButton = 'flex h-10 w-10 items-center justify-center rounded-full border bg-background text-foreground transition-colors hover:bg-muted';
const menuLink = 'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-muted';

/** Cadre commun de l'admin et de l'espace vendeur : menu latéral, barre du haut et contenu. */
export function AppShell(props: AppShellProps) {
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const current = findCurrent(props.nav, pathname);
  const totalBadges = props.nav.reduce((sum, item) => sum + groupBadge(item), 0);
  const isHome = pathname === props.homePath;
  // Page plus profonde qu'une rubrique (fiche produit…) : la flèche remonte à la rubrique, sinon à l'accueil.
  const backTo = current && current.to !== pathname ? current.to : props.homePath;

  useEffect(() => setDrawerOpen(false), [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleCollapsed = () =>
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      return !c;
    });

  return (
    <div className="min-h-screen bg-muted/50 md:flex">
      <aside className={`sticky top-0 hidden h-screen shrink-0 transition-[width] md:block print:hidden ${collapsed ? 'w-[76px]' : 'w-64'}`}>
        <Sidebar props={props} collapsed={collapsed} onToggle={toggleCollapsed} />
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-40 md:hidden print:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Fermer le menu" onClick={() => setDrawerOpen(false)} className="absolute inset-0 bg-black/40" />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-muted shadow-xl">
            <Sidebar props={props} collapsed={false} onNavigate={() => setDrawerOpen(false)} onClose={() => setDrawerOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 bg-muted/80 px-3 backdrop-blur md:gap-3 md:px-4 print:hidden">
          <button type="button" onClick={() => setDrawerOpen(true)} className={`${roundButton} relative md:hidden`} aria-label="Ouvrir le menu">
            <Menu className="h-5 w-5" />
            <Badge count={totalBadges} className="absolute -right-1 -top-1" />
          </button>
          {!isHome && (
            <Link to={backTo} className={`${roundButton} hidden sm:flex`} aria-label="Retour">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          )}
          <p className="min-w-0 flex-1 truncate text-sm md:text-base lg:max-w-[30%] lg:flex-none">
            {current?.group && <span className="hidden text-muted-foreground lg:inline">{current.group.label} › </span>}
            <span className="font-semibold">{current?.label ?? ''}</span>
          </p>

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="mx-auto hidden h-10 min-w-0 max-w-md flex-1 items-center gap-2 rounded-full border bg-background px-4 text-sm text-muted-foreground transition-colors hover:border-primary/40 lg:flex"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span className="flex-1 truncate text-left">Rechercher une page ou une action</span>
            <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[11px]">Ctrl K</kbd>
          </button>

          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={() => setSearchOpen(true)} className={`${roundButton} lg:hidden`} aria-label="Rechercher">
              <Search className="h-4 w-4" />
            </button>
            {props.storeUrl && (
              <a href={props.storeUrl} target="_blank" rel="noreferrer" className="hidden h-10 items-center gap-2 rounded-full border bg-background px-4 text-sm font-medium transition-colors hover:bg-muted lg:flex">
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                {props.storeLabel}
              </a>
            )}
            {props.createActions.length > 0 && (
              <Dropdown
                label="Ajouter"
                button={
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm transition-opacity hover:opacity-90">
                    <Plus className="h-5 w-5" />
                  </span>
                }
              >
                {(close) => (
                  <>
                    <p className="px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Ajouter</p>
                    {props.createActions.map((action) => {
                      const Icon = action.icon;
                      return (
                        <Link key={action.to + action.label} to={action.to} onClick={close} className={menuLink}>
                          <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                          {action.label}
                        </Link>
                      );
                    })}
                  </>
                )}
              </Dropdown>
            )}
            <Dropdown
              label="Mon compte"
              button={
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-foreground text-sm font-semibold text-background">
                  {props.user.name.trim().charAt(0).toUpperCase() || <User className="h-4 w-4" />}
                </span>
              }
            >
              {(close) => (
                <>
                  <div className="border-b px-3 pb-2 pt-2">
                    <p className="truncate text-sm font-semibold">{props.user.name}</p>
                    {props.user.email && <p className="truncate text-xs text-muted-foreground">{props.user.email}</p>}
                  </div>
                  <div className="pt-1">
                    <Link to={props.user.accountPath} onClick={close} className={menuLink}>
                      <User className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      Mon compte
                    </Link>
                    {props.storeUrl && (
                      <a href={props.storeUrl} target="_blank" rel="noreferrer" onClick={close} className={menuLink}>
                        <ExternalLink className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        {props.storeLabel}
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        close();
                        props.onLogout();
                      }}
                      className={`${menuLink} text-red-600`}
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      Déconnexion
                    </button>
                  </div>
                </>
              )}
            </Dropdown>
          </div>
        </header>

        <main className="min-w-0 flex-1 px-2 pb-2 sm:px-3 sm:pb-3 md:px-4 md:pb-4 print:p-0">
          <div className="min-h-[calc(100vh-5rem)] rounded-2xl border bg-background p-4 shadow-sm sm:p-6 lg:p-8 print:min-h-0 print:rounded-none print:border-0 print:p-0 print:shadow-none">
            {props.notice}
            <div className="animate-fade-in">
              <PageErrorBoundary>
                <Outlet />
              </PageErrorBoundary>
            </div>
          </div>
        </main>
      </div>

      {searchOpen && <QuickSearch props={props} onClose={() => setSearchOpen(false)} />}
    </div>
  );
}
