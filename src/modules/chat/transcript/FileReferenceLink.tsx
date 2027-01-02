import type { ReactNode } from 'react';

import { useOpenFileReference } from '@/modules/chat/hooks/useOpenFileReference';
import { usePathMenuTrigger } from '@/modules/chat/hooks/usePathMenuTrigger';
import type { FileReference } from '@/shared/fileReference';

type FileReferenceLinkProps = {
  href: string;
  reference: FileReference;
  children?: ReactNode;
};

/** A link to a file or folder on this machine. Used by the chat's Markdown renderer. */
export function FileReferenceLink({ href, reference, children }: FileReferenceLinkProps) {
  const openFileReference = useOpenFileReference();
  const menuTrigger = usePathMenuTrigger(reference);
  return (
    <a
      href={href}
      className="cursor-pointer text-blue-600 hover:underline dark:text-blue-400 [@media(pointer:coarse)]:select-none"
      onClick={(event) => {
        event.preventDefault();
        openFileReference(reference);
      }}
      {...menuTrigger}
    >
      {children}
    </a>
  );
}
