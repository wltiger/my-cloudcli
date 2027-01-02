import { createContext } from 'react';

/**
 * Shows a row's file in the system's file manager, or null when this browser
 * is not on the machine CloudCLI runs on. A context, so that the rows between
 * the Files tab and a row's menu need not pass it on.
 */
export const RevealInFileManagerContext = createContext<((path: string) => void) | null>(null);
