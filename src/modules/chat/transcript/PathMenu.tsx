import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { CopyIcon, CornerUpLeftIcon, FileTextIcon, FolderOpenIcon } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { PathMenuContext } from '@/modules/chat/context/PathMenuContext';
import { useOpenFileReference } from '@/modules/chat/hooks/useOpenFileReference';
import { findFileReference } from '@/shared/api';
import { copyableRelativePath } from '@/shared/fileReference';
import { useFileManager } from '@/shared/hooks/useFileManager';
import type { FoundReference, PathMenuRequest, Project } from '@/shared/types';
import { copyTextToClipboard } from '@/shared/utils';

/** The gap kept between the menu and the edge of the window. */
const VIEWPORT_PADDING_PX = 8;

type PathMenuProps = {
  request: PathMenuRequest;
  project: Project | null;
  onClose: () => void;
};

type PathMenuAction = {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Null while there is nothing to act on, which greys the item. */
  onSelect: (() => void) | null;
};

/** One opened menu; a new request mounts a new one, so an answer that comes late has nowhere to go. */
function PathMenu({ request, project, onClose }: PathMenuProps) {
  const { t } = useTranslation('chat');
  const { reference, x, y, leaveFullscreen } = request;
  const openFileReference = useOpenFileReference(leaveFullscreen);
  const reveal = useFileManager(project?.projectId);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // What the server found for the path; null while it is still looking.
  const [found, setFound] = useState<FoundReference | null>(null);
  // Why the last action failed. The menu stays open to show it: the chat has
  // no other place for a short notice.
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void findFileReference(project?.projectId, reference.path).then((result) => {
      if (isCurrent) {
        setFound(result);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [project?.projectId, reference.path]);

  // Placed from its real size, which changes when the path comes in.
  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) {
      return;
    }
    const { width, height } = element.getBoundingClientRect();
    const left = Math.min(x, window.innerWidth - width - VIEWPORT_PADDING_PX);
    const top = Math.min(y, window.innerHeight - height - VIEWPORT_PADDING_PX);
    element.style.left = `${Math.max(VIEWPORT_PADDING_PX, left)}px`;
    element.style.top = `${Math.max(VIEWPORT_PADDING_PX, top)}px`;
  }, [x, y, found, failure, reveal]);

  useEffect(() => {
    const closeFromOutside = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Only the menu: the chat takes Escape as "stop", a fullscreen message as "close".
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
        return;
      }
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
      if (items.length === 0) {
        return;
      }
      event.preventDefault();
      const currentIndex = items.indexOf(document.activeElement as HTMLElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = currentIndex < 0
        ? (step === 1 ? 0 : items.length - 1)
        : (currentIndex + step + items.length) % items.length;
      items[nextIndex].focus();
    };

    document.addEventListener('mousedown', closeFromOutside);
    document.addEventListener('touchstart', closeFromOutside, { passive: true });
    document.addEventListener('wheel', closeFromOutside, { passive: true });
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', closeFromOutside);
      document.removeEventListener('touchstart', closeFromOutside);
      document.removeEventListener('wheel', closeFromOutside);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const path = found?.path ?? null;
  const projectRoot = project?.fullPath || project?.path || '';
  const relativePath = path && projectRoot ? copyableRelativePath(path, projectRoot) : null;

  const copy = async (text: string) => {
    if (await copyTextToClipboard(text)) {
      onClose();
    } else {
      setFailure(t('pathMenu.copyFailed'));
    }
  };
  const show = async (revealPath: (path: string) => Promise<void>, target: string) => {
    try {
      await revealPath(target);
      onClose();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
  };

  const actions: PathMenuAction[] = [
    {
      key: 'open',
      label: t('pathMenu.open'),
      icon: FileTextIcon,
      // The file the menu shows; one that was not found opens as it was
      // written, and the editor says what is wrong with it.
      onSelect: () => {
        openFileReference(path ? { path, line: reference.line } : reference);
        onClose();
      },
    },
    {
      key: 'copyAbsolute',
      label: t('pathMenu.copyAbsolute'),
      icon: CopyIcon,
      onSelect: path ? () => void copy(path) : null,
    },
    {
      key: 'copyRelative',
      label: t('pathMenu.copyRelative'),
      icon: CornerUpLeftIcon,
      onSelect: relativePath ? () => void copy(relativePath) : null,
    },
    ...(reveal ? [{
      key: 'reveal',
      label: t('pathMenu.reveal'),
      icon: FolderOpenIcon,
      onSelect: path ? () => void show(reveal, path) : null,
    }] : []),
  ];

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={t('pathMenu.label')}
      style={{ position: 'fixed', left: 0, top: 0, zIndex: 9999 }}
      className="animate-in fade-in-0 zoom-in-95 w-max min-w-[200px] max-w-[min(26rem,calc(100vw-16px))] rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="break-all px-3 py-1.5 text-xs text-muted-foreground">
        {found ? path ?? t('pathMenu.notFound') : t('pathMenu.looking')}
      </div>
      {failure && <div role="alert" className="px-3 pb-1.5 text-xs text-destructive">{failure}</div>}
      <div className="mx-2 mb-1 h-px bg-border" />
      {actions.map((action) => (
        <button
          key={action.key}
          type="button"
          role="menuitem"
          disabled={!action.onSelect}
          onClick={action.onSelect ?? undefined}
          className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-accent focus:bg-accent focus:outline-none disabled:pointer-events-none disabled:opacity-50"
        >
          <action.icon className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
          <span className="flex-1">{action.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}

type PathMenuProviderProps = {
  /** The project the messages belong to, which their paths are read from. */
  project: Project | null;
  children: ReactNode;
};

/** Mounted by chat's ChatInterface around the transcript and the composer, so that every path in a message or a question shares one menu. */
export function PathMenuProvider({ project, children }: PathMenuProviderProps) {
  const projectId = project?.projectId;
  // The open menu, or null. `id` tells two openings on the same path apart.
  const [openMenu, setOpenMenu] = useState<{ id: number; projectId?: string; request: PathMenuRequest } | null>(null);
  const nextIdRef = useRef(0);
  // Its path belongs to the project it was opened in.
  if (openMenu && openMenu.projectId !== projectId) {
    setOpenMenu(null);
  }

  const requestMenu = useCallback((request: PathMenuRequest) => {
    nextIdRef.current += 1;
    setOpenMenu({ id: nextIdRef.current, projectId, request });
  }, [projectId]);
  // By id: a menu whose copy or start finishes late must not close the next one.
  const openId = openMenu?.id;
  const closeMenu = useCallback(
    () => setOpenMenu((current) => (current?.id === openId ? null : current)),
    [openId],
  );

  return (
    <PathMenuContext.Provider value={requestMenu}>
      {children}
      {openMenu && <PathMenu key={openMenu.id} request={openMenu.request} project={project} onClose={closeMenu} />}
    </PathMenuContext.Provider>
  );
}
