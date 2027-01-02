import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImageOff } from 'lucide-react';

import { isBrowserLoadableSrc, parseFileSrc } from '@/shared/fileReference';
import { useProjectImage } from '@/shared/hooks/useProjectImage';
import { useMarkdownWorkspaceProjectId } from '@/modules/chat/context/MarkdownWorkspaceContext';
import { ChatMessageImage, ImageLightbox } from '@/modules/chat/transcript/ChatMessageImages';

type MarkdownImageProps = {
  node?: unknown;
  src?: string;
  alt?: string;
  title?: string;
};

/**
 * `img` renderer for chat markdown. Shows images the model references by
 * workspace path (screenshots it took, files it generated) inline, with the
 * same click-to-expand lightbox as user attachments. Used by the shared
 * Markdown component overrides.
 *
 * An image the server addressed under its own `/api/` routes — an Antigravity
 * screenshot the backend pointed at its media route — is not a workspace path:
 * it is fetched with the auth header the way chat shows every other fetched
 * image, a thumbnail that opens a lightbox and a labelled placeholder when the
 * fetch fails.
 */
export function MarkdownImage(props: MarkdownImageProps) {
  if (typeof props.src === 'string' && props.src.startsWith('/api/')) {
    return <ChatMessageImage image={{ url: props.src, name: props.alt }} />;
  }

  return <WorkspaceMarkdownImage {...props} />;
}

function WorkspaceMarkdownImage({ node: _node, src, alt, title }: MarkdownImageProps) {
  const { t } = useTranslation();
  const projectId = useMarkdownWorkspaceProjectId();
  const source = src ?? '';
  const isOnWeb = isBrowserLoadableSrc(source);
  const { url, failed } = useProjectImage(projectId, isOnWeb ? null : parseFileSrc(source));
  const resolved = isOnWeb ? source : url;
  const [expanded, setExpanded] = useState(false);

  if (!source) {
    return null;
  }

  const label = alt || title || source;

  if (failed) {
    return (
      <span
        className="my-1 inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/60 bg-muted px-2 py-1 text-xs text-muted-foreground"
        title={source}
      >
        <ImageOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </span>
    );
  }

  if (!resolved) {
    return <span className="my-2 block h-40 max-w-md animate-pulse rounded-xl border border-border/50 bg-muted" />;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setExpanded(true)}
        aria-label={t('chat:misc.expandImage', { name: label })}
        className="my-2 block max-w-full overflow-hidden rounded-xl border border-border/50 bg-muted/30 shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/60"
      >
        <img
          src={resolved}
          alt={alt ?? ''}
          title={title}
          loading="lazy"
          className="block max-h-96 max-w-full cursor-zoom-in object-contain"
        />
      </button>
      {expanded && <ImageLightbox src={resolved} alt={label} onClose={() => setExpanded(false)} />}
    </>
  );
}
