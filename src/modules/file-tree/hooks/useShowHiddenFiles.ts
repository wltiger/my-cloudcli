import { useCallback, useState } from 'react';

const STORAGE_KEY = 'file-tree-show-hidden';

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Whether the Files tab also lists hidden and ignored entries; remembered per browser. Used by FileTree. */
export function useShowHiddenFiles(): { showHidden: boolean; toggleShowHidden: () => void } {
  // Read from storage once; every later change goes through the toggle below.
  const [showHidden, setShowHidden] = useState(readStored);

  const toggleShowHidden = useCallback(() => {
    const next = !showHidden;
    setShowHidden(next);
    try {
      localStorage.setItem(STORAGE_KEY, String(next));
    } catch {
      // The switch still works for this page when storage is unavailable.
    }
  }, [showHidden]);

  return { showHidden, toggleShowHidden };
}
