import { useCallback, useEffect, useState } from 'react';

import { api, readApiJson } from '@/shared/api';

// Where the browser runs does not change while the page is open, so the server
// is asked once. Only an answer is kept: after a failed request it is asked again.
let knownAvailability: boolean | null = null;

async function readAvailability(): Promise<boolean> {
  if (knownAvailability === null) {
    try {
      const response = await api.fileManagerStatus();
      if (response.ok) {
        knownAvailability = ((await response.json()) as { available: boolean }).available;
      }
    } catch {
      // Not known yet: the item stays away.
    }
  }
  return knownAvailability ?? false;
}

/**
 * Shows a file or folder in the file manager of the machine CloudCLI runs on,
 * or null when this browser is not on that machine and would not see the
 * window. The returned function throws with the server's reason when it fails.
 * Used by the chat's path menu and by the Files tab.
 */
export function useFileManager(projectId: string | null | undefined): ((path: string) => Promise<void>) | null {
  // Whether the server offers it to this browser; false until it has answered.
  const [isAvailable, setIsAvailable] = useState(knownAvailability ?? false);

  useEffect(() => {
    let isCurrent = true;
    void readAvailability().then((available) => {
      if (isCurrent) {
        setIsAvailable(available);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  const reveal = useCallback(async (path: string) => {
    await readApiJson(await api.revealInFileManager(projectId ?? '', path));
  }, [projectId]);

  return isAvailable && projectId ? reveal : null;
}
