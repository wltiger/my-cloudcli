import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { FileTreeNode } from '@/shared/types';

const CHUNK_SIZE = 100;
/** Close to a row's real height; a chunk is measured once it has been drawn. */
const ESTIMATED_ROW_HEIGHT = 27;
/** How far outside the visible area rows are drawn already. */
const DRAWN_MARGIN = '800px 0px';

type WindowedRowsProps = {
  items: FileTreeNode[];
  renderRow: (item: FileTreeNode) => ReactNode;
  /** The open folders. Their rows stay drawn: only a folder's own list knows how high it is. */
  expandedDirs: Set<string>;
};

function closestScrollContainer(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) {
    parent = parent.parentElement;
  }
  return parent;
}

/** One stretch of rows: drawn while near the visible area, an empty box of the same height otherwise. */
function RowChunk({
  items,
  renderRow,
  expandedDirs,
  drawnAtFirst,
}: WindowedRowsProps & { drawnAtFirst: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null);
  // Whether the chunk is near the visible area, and the height of its rows with
  // every folder closed (`null` until measured) to hold their place otherwise.
  const [{ isNear, closedHeight }, setBox] = useState<{ isNear: boolean; closedHeight: number | null }>({
    isNear: drawnAtFirst,
    closedHeight: null,
  });
  const holdsOpenFolder = items.some((item) => expandedDirs.has(item.path));
  const holdsOpenFolderRef = useRef(holdsOpenFolder);
  useEffect(() => {
    holdsOpenFolderRef.current = holdsOpenFolder;
  }, [holdsOpenFolder]);
  const isDrawn = isNear || holdsOpenFolder;

  useEffect(() => {
    const box = boxRef.current;
    if (!box) {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      const { isIntersecting, boundingClientRect } = entries[entries.length - 1];
      // No height means the whole tab is hidden, which says nothing about the scroll position.
      if (boundingClientRect.height > 0) {
        setBox((current) => ({
          isNear: isIntersecting,
          closedHeight: holdsOpenFolderRef.current ? current.closedHeight : boundingClientRect.height,
        }));
      }
    }, { root: closestScrollContainer(box), rootMargin: DRAWN_MARGIN });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={boxRef} style={isDrawn ? undefined : { height: closedHeight ?? items.length * ESTIMATED_ROW_HEIGHT }}>
      {isDrawn && items.map(renderRow)}
    </div>
  );
}

/**
 * Draws one folder's rows, only those near the visible area when there are many:
 * a folder can hold tens of thousands of files. Used by FileTreeList for the
 * project root and by FileTreeNode for every open folder.
 */
export default function WindowedRows({ items, renderRow, expandedDirs }: WindowedRowsProps) {
  if (items.length <= CHUNK_SIZE) {
    return <>{items.map(renderRow)}</>;
  }

  const chunks: ReactNode[] = [];
  for (let start = 0; start < items.length; start += CHUNK_SIZE) {
    chunks.push(
      <RowChunk
        key={start}
        items={items.slice(start, start + CHUNK_SIZE)}
        renderRow={renderRow}
        expandedDirs={expandedDirs}
        drawnAtFirst={start === 0}
      />,
    );
  }
  return <>{chunks}</>;
}
