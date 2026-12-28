'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';

export type PaletteDestination = {
  id: string;
  title: string;
  description: string;
  href: string;
  tag: string;
};

const OFFLINE_QUICK_ACTIONS: readonly PaletteDestination[] = [
  {
    id: 'nav-overview',
    title: 'Overview',
    description: 'Agreement, scope changes, invoices, and audit trail',
    href: '/',
    tag: 'Navigate',
  },
  {
    id: 'nav-delivery',
    title: 'Delivery',
    description: 'Internal delivery schedule and timeline snapshots',
    href: '/delivery',
    tag: 'Navigate',
  },
  {
    id: 'nav-analytics',
    title: 'Analytics',
    description: 'Receivable totals, invoice checks, and snapshot tables',
    href: '/analytics',
    tag: 'Navigate',
  },
  {
    id: 'nav-collections',
    title: 'Collections',
    description: 'Receivables funnel, reminder gates, and advisory previews',
    href: '/collections',
    tag: 'Navigate',
  },
  {
    id: 'nav-receipts',
    title: 'Receipts',
    description: 'Acceptance receipt export, dossier, and SHA-256 verification',
    href: '/receipts',
    tag: 'Navigate',
  },
];

type SearchApiHit = {
  id?: unknown;
  title?: unknown;
  label?: unknown;
  snippet?: unknown;
  subtitle?: unknown;
  href?: unknown;
  url?: unknown;
  kind?: unknown;
  type?: unknown;
};

function parseSearchHits(payload: unknown): PaletteDestination[] {
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;
  const rawList: unknown[] = Array.isArray(record.results)
    ? record.results
    : Array.isArray(record.items)
      ? record.items
      : [];
  const parsed: PaletteDestination[] = [];
  for (let index: number = 0; index < rawList.length; index += 1) {
    const item = rawList[index] as SearchApiHit;
    if (!item || typeof item !== 'object') continue;
    const title = typeof item.title === 'string' ? item.title : typeof item.label === 'string' ? item.label : '';
    const href = typeof item.href === 'string' ? item.href : typeof item.url === 'string' ? item.url : '/';
    if (!title || !href.startsWith('/') || href.startsWith('//') || href.includes('\\')) continue;
    const id = typeof item.id === 'string' ? item.id : `hit-${index}`;
    const description =
      typeof item.snippet === 'string'
        ? item.snippet
        : typeof item.subtitle === 'string'
          ? item.subtitle
          : 'Matching workspace record';
    const tag =
      typeof item.kind === 'string'
        ? item.kind
        : typeof item.type === 'string'
          ? item.type
          : 'Record';
    parsed.push({ id, title, description, href, tag });
  }
  return parsed;
}

type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export default function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [remoteHits, setRemoteHits] = useState<PaletteDestination[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [searchNotice, setSearchNotice] = useState<string>('');
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const quickMatches: PaletteDestination[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [...OFFLINE_QUICK_ACTIONS];
    return OFFLINE_QUICK_ACTIONS.filter(
      item => item.title.toLowerCase().includes(q) || item.description.toLowerCase().includes(q),
    );
  }, [query]);

  const combinedItems: PaletteDestination[] = useMemo(
    () => [...quickMatches, ...remoteHits],
    [quickMatches, remoteHits],
  );

  // Capture focus before opening and restore it cleanly on close.
  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQuery('');
      setActiveIndex(0);
      setRemoteHits([]);
      setSearchNotice('');
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (previousFocusRef.current?.isConnected) {
      previousFocusRef.current.focus();
      previousFocusRef.current = null;
    }
  }, [open]);

  // Clamp activeIndex when result count changes.
  useEffect(() => {
    if (activeIndex >= combinedItems.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, combinedItems.length]);

  // Debounced live search against GET /api/search?q=... with AbortController + graceful 404/offline fallback.
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setRemoteHits([]);
      setSearching(false);
      setSearchNotice('');
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchNotice('');
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (res.status === 401) {
          setRemoteHits([]);
          setSearchNotice('Sign in to the workspace to search stored records. Quick navigation remains available.');
          return;
        }
        if (res.status === 404 || res.status === 503 || !res.ok) {
          setRemoteHits([]);
          setSearchNotice('Workspace search index is unavailable right now. Quick navigation remains ready offline.');
          return;
        }
        const data: unknown = await res.json();
        const hits = parseSearchHits(data);
        setRemoteHits(hits);
        if (hits.length === 0) {
          setSearchNotice('No matching workspace records found for this query.');
        }
      } catch {
        if (!controller.signal.aborted) {
          setRemoteHits([]);
          setSearchNotice('Search is offline right now. Quick navigation commands remain available.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  if (!open) return null;

  const selectItem = (item: PaletteDestination): void => {
    onOpenChange(false);
    router.push(item.href);
  };

  const handleDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onOpenChange(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (combinedItems.length > 0) {
        setActiveIndex(prev => (prev + 1) % combinedItems.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (combinedItems.length > 0) {
        setActiveIndex(prev => (prev - 1 + combinedItems.length) % combinedItems.length);
      }
      return;
    }
    if (event.key === 'Enter') {
      const target = combinedItems[activeIndex];
      if (target) {
        event.preventDefault();
        selectItem(target);
      }
      return;
    }
    if (event.key === 'Tab' && dialogRef.current) {
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'input:not([disabled]), button:not([disabled]), a[href]',
        ),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const activeOptionId = combinedItems[activeIndex] ? `cmd-opt-${combinedItems[activeIndex].id}` : undefined;

  return (
    <div
      className="cmd-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onOpenChange(false);
      }}
    >
      <div
        ref={dialogRef}
        className="cmd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Command and search palette"
        onKeyDown={handleDialogKeyDown}
      >
        <div className="cmd-input-row">
          <Search size={18} aria-hidden="true" />
          <input
            ref={inputRef}
            className="cmd-input"
            type="search"
            value={query}
            onChange={event => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder="Jump to a studio section or search records…"
            aria-label="Search workspace or commands"
            role="combobox"
            aria-expanded="true"
            aria-controls="cmd-palette-listbox"
            aria-activedescendant={activeOptionId}
          />
          <button
            type="button"
            className="cmd-close-btn"
            onClick={() => onOpenChange(false)}
            aria-label="Close command palette"
          >
            Esc
          </button>
        </div>

        <div id="cmd-palette-listbox" className="cmd-results" role="listbox" aria-label="Command and search results">
          {quickMatches.length > 0 && (
            <>
              <div className="cmd-section-label">Quick navigation (offline ready)</div>
              {quickMatches.map((item, idx) => (
                <button
                  key={item.id}
                  id={`cmd-opt-${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={idx === activeIndex}
                  className={`cmd-option${idx === activeIndex ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectItem(item)}
                >
                  <span>
                    <span className="cmd-option-title">{item.title}</span>
                    <span className="cmd-option-desc">{item.description}</span>
                  </span>
                  <span className="cmd-option-tag">{item.tag}</span>
                </button>
              ))}
            </>
          )}

          {remoteHits.length > 0 && (
            <>
              <div className="cmd-section-label">Workspace records</div>
              {remoteHits.map((item, idx) => {
                const combinedIdx: number = quickMatches.length + idx;
                return (
                  <button
                    key={item.id}
                    id={`cmd-opt-${item.id}`}
                    type="button"
                    role="option"
                    aria-selected={combinedIdx === activeIndex}
                    className={`cmd-option${combinedIdx === activeIndex ? ' is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(combinedIdx)}
                    onClick={() => selectItem(item)}
                  >
                    <span>
                      <span className="cmd-option-title">{item.title}</span>
                      <span className="cmd-option-desc">{item.description}</span>
                    </span>
                    <span className="cmd-option-tag">{item.tag}</span>
                  </button>
                );
              })}
            </>
          )}

          {searching && (
            <p className="cmd-status-note" role="status" aria-live="polite">
              Searching local workspace records…
            </p>
          )}
          {!searching && searchNotice && (
            <p className="cmd-status-note" role="status" aria-live="polite">
              {searchNotice}
            </p>
          )}
          {!searching && combinedItems.length === 0 && !searchNotice && (
            <p className="cmd-status-note" role="status">
              No matching commands found.
            </p>
          )}
        </div>

        <div className="cmd-footer">
          <span>Use Up/Down arrows and Enter to navigate</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
}
