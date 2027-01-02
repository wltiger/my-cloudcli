import { InlinePathContext } from '@/modules/chat/context/InlinePathContext';
import { Markdown } from '@/modules/chat/transcript/Markdown';

type AskQuestionTextProps = {
  text: string;
  className?: string;
};

/**
 * A question's text or an option's description, rendered as Markdown with
 * single line breaks kept (fork). Agents lay a question out in lines and
 * lists; as plain text, all of it ran together into one paragraph. Used by the
 * open question panel and by the answered question card. A path in it is not
 * clickable: in the panel a click has to pick the option it is in.
 */
export function AskQuestionText({ text, className = '' }: AskQuestionTextProps) {
  return (
    <InlinePathContext.Provider value={false}>
      <Markdown breaks className={`break-words ${className}`}>{text}</Markdown>
    </InlinePathContext.Provider>
  );
}
