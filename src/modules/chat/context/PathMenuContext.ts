import { createContext } from 'react';

import type { PathMenuRequest } from '@/shared/types';

/** Opens the menu of a path in a message; null where there is none, and the browser's own menu stays. */
export const PathMenuContext = createContext<((request: PathMenuRequest) => void) | null>(null);
