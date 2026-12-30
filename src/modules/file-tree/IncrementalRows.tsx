import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { FileTreeNode } from '@/shared/types';

const ROWS_PER_STEP = 200;

type IncrementalRowsProps = {
  items: FileTreeNode[];
  renderRow: (item: FileTreeNode) => ReactNode;
};

/**
 * Draws one folder's rows in steps, the next one when the end of the last comes
 * into view: a folder can hold tens of thousands of files. Used by FileTreeList
 * for the project root and by FileTreeNode for every open folder.
 */
export default function IncrementalRows({ items, renderRow }: IncrementalRowsProps) {
  const [visibleCount, setVisibleCount] = useState(ROWS_PER_STEP);
  const endRef = useRef<HTMLDivElement>(null);
  const hasMore = items.length > visibleCount;

  useEffect(() => {
    const end = endRef.current;
    if (!hasMore || !end) {
      return;
    }
    // Rebuilt for every step: an observer reports only changes, and the end can
    // still be in view after a step was added.
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisibleCount((current) => current + ROWS_PER_STEP);
      }
    });
    observer.observe(end);
    return () => observer.disconnect();
  }, [hasMore, visibleCount]);

  return (
    <>
      {items.slice(0, visibleCount).map(renderRow)}
      {hasMore && <div ref={endRef} className="h-6" aria-hidden="true" />}
    </>
  );
}
