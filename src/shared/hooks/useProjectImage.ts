import { useEffect, useState } from 'react';

import { api } from '@/shared/api';

type LoadedImage = { key: string; url: string | null; failed: boolean };

/**
 * Loads an image file of this machine as something an <img> can display: a bare
 * <img src> cannot carry the auth header, so the file is fetched and handed out
 * as an object URL. `path` is a plain path, already decoded; null loads nothing.
 * `url` is null while loading. Used by the chat's Markdown images and by the
 * code-editor module's Markdown preview.
 */
export function useProjectImage(
  projectId: string | null | undefined,
  path: string | null,
): { url: string | null; failed: boolean } {
  // Keyed by what was requested so a change reads as "loading" until the
  // new fetch settles, without resetting state synchronously in the effect.
  const key = `${projectId ?? ''}:${path ?? ''}`;
  const [loaded, setLoaded] = useState<LoadedImage | null>(null);

  useEffect(() => {
    if (path === null || !projectId) {
      return;
    }

    let objectUrl: string | null = null;
    const controller = new AbortController();

    const load = async () => {
      try {
        const response = await api.readFileBlob(projectId, path, { signal: controller.signal });
        if (!response.ok) {
          setLoaded({ key, url: null, failed: true });
          return;
        }
        const blob = await response.blob();
        objectUrl = URL.createObjectURL(blob);
        setLoaded({ key, url: objectUrl, failed: false });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return;
        }
        setLoaded({ key, url: null, failed: true });
      }
    };

    void load();

    return () => {
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [key, path, projectId]);

  if (path === null) {
    return { url: null, failed: false };
  }
  if (!projectId) {
    return { url: null, failed: true };
  }
  const current = loaded && loaded.key === key ? loaded : null;
  return { url: current?.url ?? null, failed: current?.failed ?? false };
}
