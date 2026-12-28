'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BarChart3,
  CalendarRange,
  FileCheck2,
  FolderKanban,
  LayoutDashboard,
  Menu,
  Search,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import CommandPalette from './command-palette';

type StudioNavItem = {
  href: string;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
};

const STUDIO_NAV_ITEMS: readonly StudioNavItem[] = [
  { href: '/', label: 'Overview', shortLabel: 'Overview', icon: LayoutDashboard },
  { href: '/delivery', label: 'Delivery', shortLabel: 'Delivery', icon: CalendarRange },
  { href: '/analytics', label: 'Analytics', shortLabel: 'Analytics', icon: BarChart3 },
  { href: '/collections', label: 'Collections', shortLabel: 'Collect', icon: Wallet },
  { href: '/receipts', label: 'Receipts', shortLabel: 'Receipts', icon: FileCheck2 },
  { href: '/demo', label: 'Live Demo', shortLabel: 'Demo', icon: Sparkles },
];

type ProjectStub = {
  id: string;
  title: string;
  clientName: string;
};

const DEFAULT_PROJECT: ProjectStub = {
  id: 'active-workspace',
  title: 'Active workspace',
  clientName: 'Studio project',
};

function parseProjects(payload: unknown): ProjectStub[] {
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;
  const list: unknown[] = Array.isArray(record.projects)
    ? record.projects
    : Array.isArray(record.items)
      ? record.items
      : [];
  const parsed: ProjectStub[] = [];
  for (let index: number = 0; index < list.length; index += 1) {
    const raw = list[index] as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' ? raw.id : `project-${index}`;
    const title = typeof raw.title === 'string' ? raw.title : '';
    const clientName = typeof raw.clientName === 'string' ? raw.clientName : 'Studio project';
    if (title) parsed.push({ id, title, clientName });
  }
  return parsed;
}

function sectionTitleForPath(pathname: string): string {
  for (let index: number = 0; index < STUDIO_NAV_ITEMS.length; index += 1) {
    const item = STUDIO_NAV_ITEMS[index];
    if (item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`)) {
      return item.label;
    }
  }
  return 'Studio';
}

type StudioShellProps = {
  children: React.ReactNode;
  initialMode: 'demo' | 'sandbox';
};

export default function StudioShell({ children, initialMode }: StudioShellProps) {
  const pathname = usePathname() || '/';
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [projects, setProjects] = useState<ProjectStub[]>([DEFAULT_PROJECT]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(DEFAULT_PROJECT.id);

  const isClientPortal: boolean = pathname === '/client' || pathname.startsWith('/client/');
  const isLegacySelfContainedOwnerRoute: boolean =
    pathname === '/' ||
    pathname === '/delivery' ||
    pathname.startsWith('/delivery/') ||
    pathname === '/analytics' ||
    pathname.startsWith('/analytics/');

  // Global Cmd+K / Ctrl+K shortcut on owner routes (never active on /client/*).
  useEffect(() => {
    if (isClientPortal) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isClientPortal]);

  // Close mobile drawer when route changes.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  // Graceful project switcher hydration when /api/projects is available (404-safe).
  useEffect(() => {
    if (isClientPortal || isLegacySelfContainedOwnerRoute) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/projects', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (!response.ok || controller.signal.aborted) return;
        const data: unknown = await response.json();
        const loaded = parseProjects(data);
        if (loaded.length > 0 && !controller.signal.aborted) {
          setProjects(loaded);
          setSelectedProjectId(loaded[0].id);
        }
      } catch {
        // Ignore network/404 when /api/projects is not yet rolled out.
      }
    })();
    return () => controller.abort();
  }, [isClientPortal, isLegacySelfContainedOwnerRoute]);

  // Strict client/owner privacy boundary: never mount owner shell or Cmd+K on /client/*.
  if (isClientPortal) {
    return <>{children}</>;
  }

  // Preserve exact DOM, single <main>, and first-Tab skip links on existing /, /delivery, and /analytics routes.
  if (isLegacySelfContainedOwnerRoute) {
    return (
      <>
        {children}
        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      </>
    );
  }

  const currentSection = sectionTitleForPath(pathname);
  const activeProject = projects.find(item => item.id === selectedProjectId) ?? projects[0] ?? DEFAULT_PROJECT;

  return (
    <div className="studio-shell">
      <a className="skip-link" href="#workspace-content">
        Skip to content
      </a>

      {drawerOpen && (
        <div
          className="studio-backdrop"
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <aside
        id="studio-sidebar-nav"
        className={`studio-sidebar${drawerOpen ? ' is-open' : ''}`}
        aria-label="Studio navigation"
      >
        <div className="studio-sidebar-header">
          <Link href="/" className="studio-brand">
            <span className="studio-brand-mark" aria-hidden="true">N</span>
            <span>Nudge</span>
          </Link>
          <button
            type="button"
            className="studio-sidebar-close"
            onClick={() => setDrawerOpen(false)}
            aria-label="Close navigation menu"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="studio-project-card">
          <span className="studio-project-label">
            <FolderKanban size={13} aria-hidden="true" />
            Active project
          </span>
          {projects.length > 1 ? (
            <select
              className="studio-project-select"
              aria-label="Select active project"
              value={selectedProjectId}
              onChange={event => setSelectedProjectId(event.target.value)}
            >
              {projects.map(project => (
                <option key={project.id} value={project.id}>
                  {project.title}
                </option>
              ))}
            </select>
          ) : (
            <span className="studio-project-static">{activeProject.title}</span>
          )}
          <span className="studio-project-meta">{activeProject.clientName}</span>
        </div>

        <nav className="studio-nav-group" aria-label="Primary studio sections">
          <span className="studio-nav-heading">Workspace</span>
          {STUDIO_NAV_ITEMS.map(item => {
            const Icon = item.icon;
            const isCurrent: boolean =
              item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className="studio-nav-link"
                aria-current={isCurrent ? 'page' : undefined}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="studio-sidebar-footer">
          <div className="studio-trust-box">
            <strong>
              <ShieldCheck size={14} aria-hidden="true" />
              Human-approved actions
            </strong>
            Nudge never sets prices, sends invoices, or emails clients without your explicit approval.
          </div>
        </div>
      </aside>

      <div className="studio-content-column">
        <header className="studio-topbar">
          <div className="studio-topbar-left">
            <button
              type="button"
              className="studio-menu-btn"
              aria-label="Toggle studio navigation"
              aria-expanded={drawerOpen}
              aria-controls="studio-sidebar-nav"
              onClick={() => setDrawerOpen(prev => !prev)}
            >
              <Menu size={18} aria-hidden="true" />
            </button>
            <nav className="studio-breadcrumb" aria-label="Breadcrumb">
              <Link href="/">Nudge</Link>
              <span aria-hidden="true">/</span>
              <span className="studio-breadcrumb-current" aria-current="page">
                {currentSection}
              </span>
            </nav>
          </div>

          <div className="studio-topbar-right">
            <span className={`studio-mode-pill${initialMode === 'sandbox' ? ' is-sandbox' : ''}`}>
              <span className="studio-mode-dot" aria-hidden="true" />
              {initialMode === 'sandbox' ? 'Sandbox' : 'Demo — offline simulation'}
            </span>
            <button
              type="button"
              className="studio-cmd-trigger"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command and search palette"
              aria-keyshortcuts="Control+K Meta+K"
            >
              <Search size={15} aria-hidden="true" />
              <span>Search…</span>
              <kbd>⌘K</kbd>
            </button>
          </div>
        </header>

        <main id="workspace-content" tabIndex={-1} className="studio-main">
          {children}
        </main>
      </div>

      <nav className="studio-bottom-nav" aria-label="Mobile studio navigation" style={{ gridTemplateColumns: `repeat(${STUDIO_NAV_ITEMS.length}, minmax(0, 1fr))` }}>
        {STUDIO_NAV_ITEMS.map(item => {
          const Icon = item.icon;
          const isCurrent: boolean =
            item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className="studio-bottom-link"
              aria-current={isCurrent ? 'page' : undefined}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{item.shortLabel}</span>
            </Link>
          );
        })}
      </nav>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
