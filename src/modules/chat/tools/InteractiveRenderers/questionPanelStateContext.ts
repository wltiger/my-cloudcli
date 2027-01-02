import { createContext } from 'react';

/**
 * What the banner tells an open question panel about itself (fork).
 *
 * `isShown` is false while another group of questions is on screen: the panel
 * stays mounted to keep what was entered, but must not take the keyboard.
 * `isOffline` is true while the chat connection is down: an answer given then
 * never reaches the agent, so sending and skipping have to wait.
 */
export const QuestionPanelStateContext = createContext({ isShown: true, isOffline: false });
