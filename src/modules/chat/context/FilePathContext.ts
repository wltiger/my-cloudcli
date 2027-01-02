import { createContext } from 'react';

/**
 * Whether a file named in a message, by a link or in inline code, can be opened
 * by clicking it. Off inside a link, where one click would open two things, and
 * in the option of a question, where a click has to pick the option.
 */
export const FilePathContext = createContext(true);
