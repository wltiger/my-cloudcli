import { FilePathContext } from '@/modules/chat/context/FilePathContext';
import { Markdown } from '@/modules/chat/transcript/Markdown';

type AskQuestionTextProps = {
  text: string;
  className?: string;
  /** Whether files it names can be opened. Not in an option, where a click has to pick it. */
  canOpenFiles?: boolean;
};

/**
 * A question's text or an option's description, rendered as Markdown with
 * single line breaks kept (fork). Agents lay a question out in lines and
 * lists; as plain text, all of it ran together into one paragraph. Used by the
 * open question panel and by the answered question card.
 */
export function AskQuestionText({ text, className = '', canOpenFiles = false }: AskQuestionTextProps) {
  return (
    <FilePathContext.Provider value={canOpenFiles}>
      <Markdown breaks className={`break-words ${className}`}>{text}</Markdown>
    </FilePathContext.Provider>
  );
}
