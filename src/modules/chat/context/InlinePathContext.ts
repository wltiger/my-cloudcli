import { createContext } from 'react';

/**
 * Whether a path in inline code is a control of its own. Off inside a link,
 * where one click would open two things, and in the text of a question, where a
 * click on an option has to pick it.
 */
export const InlinePathContext = createContext(true);
