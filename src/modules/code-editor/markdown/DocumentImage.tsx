import { fromDocument, isBrowserLoadableSrc, parseFileSrc } from '@/shared/fileReference';
import { useProjectImage } from '@/shared/hooks/useProjectImage';
import type { MarkdownPreviewDocument } from '@/shared/types';

type DocumentImageProps = { src: string; alt: string; title?: string; sourceFile?: MarkdownPreviewDocument };

/** An image in the Markdown preview; a local one is read from the folder of `sourceFile`. Used by the preview's renderers. */
export function DocumentImage({ src, alt, title, sourceFile }: DocumentImageProps) {
  const isOnWeb = isBrowserLoadableSrc(src);
  const localPath = isOnWeb ? null : parseFileSrc(src);
  const { url, failed } = useProjectImage(
    sourceFile?.projectId,
    sourceFile && localPath ? fromDocument(localPath, sourceFile.path) : null,
  );
  if (isOnWeb) {
    return <img src={src} alt={alt} title={title} />;
  }
  if (!sourceFile || failed) {
    return <span className="text-gray-500 dark:text-gray-400" title={localPath ?? undefined}>{alt || localPath}</span>;
  }
  // Takes no room until it is there: how much it needs is not known.
  return url ? <img src={url} alt={alt} title={title} /> : null;
}
