import { createContext } from 'react';

import type { FileReference } from '@/shared/fileReference';

/** A path in a message whose menu was asked for, and where on the screen. */
export type PathMenuRequest = { reference: FileReference; x: number; y: number };

/** Opens the menu of a path in a message; null where there is none, and the browser's own menu stays. */
export const PathMenuContext = createContext<((request: PathMenuRequest) => void) | null>(null);
