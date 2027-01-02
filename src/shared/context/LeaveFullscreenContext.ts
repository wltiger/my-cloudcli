import { createContext } from 'react';

/**
 * Closes the fullscreen surface the content is shown in, or null outside one.
 * Provided by FullscreenSurface; used by the chat when it opens a file, which
 * would otherwise appear behind the surface.
 */
export const LeaveFullscreenContext = createContext<(() => void) | null>(null);
