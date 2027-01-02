import { useContext } from 'react';
import type { ReactNode } from 'react';

import { FilePathContext } from '@/modules/chat/context/FilePathContext';
import { useOpenFileReference } from '@/modules/chat/hooks/useOpenFileReference';
import { usePathMenuTrigger } from '@/modules/chat/hooks/usePathMenuTrigger';
import type { FileReference } from '@/shared/types';

type FileReferenceLinkProps = {
  href: string;
  reference: FileReference;
  children?: ReactNode;
};

/** A link to a file or folder on this machine; only its text where a click is for something else. Used by the chat's Markdown renderer. */
export function FileReferenceLink({ href, reference, children }: FileReferenceLinkProps) {
  const isControl = useContext(FilePathContext);
  const openFileReference = useOpenFileReference();
  const menuTrigger = usePathMenuTrigger(reference);
  if (!isControl) {
    return <>{children}</>;
  }
  return (
    <a
      href={href}
      className="cursor-pointer text-blue-600 hover:underline dark:text-blue-400 [@media(pointer:coarse)]:select-none"
      onClick={(event) => {
        event.preventDefault();
        openFileReference(reference);
      }}
      // In a question, the panel around it would take the key as "send".
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.stopPropagation();
        }
      }}
      {...menuTrigger}
    >
      {children}
    </a>
  );
}
