import { createContext } from 'react';
import type { ReactNode } from 'react';

/**
 * The token usage button the composer hands to an open question panel (fork).
 * Upstream shows it in a row of its own under the panel; the panel puts it in
 * its footer instead, beside Submit, so no extra row is left at the bottom.
 * Null when the composer shows the usage somewhere else.
 */
export const QuestionPanelUsageContext = createContext<ReactNode>(null);
