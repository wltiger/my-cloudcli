import { defaultUrlTransform } from 'react-markdown';

import { api } from '@/shared/api';

/**
 * Reading a file reference out of what an agent wrote. This only takes the text
 * apart into a path and a line; which file that is, the server decides
 * (`…/resolve`). Used by the chat and code-editor modules for links, images and
 * inline code, and by the project-workspace module to place a path in its project.
 */

/** A file or folder as it was named, with the line it asks for. */
export type FileReference = { path: string; line: number | null };

/** What the server found for a path, written the way its system writes it. */
export type FoundReference = { path: string; type: 'file' | 'directory' } | { path: null; type: null };

const NOT_FOUND: FoundReference = { path: null, type: null };

// `:12`, `:12:3`, `:12-20`, `#L36` and `#L36-L44` at the end; the first number counts.
const LINE_SUFFIX = /(?::(\d+)(?:[:-]\d+)?|#L(\d+)(?:-L?\d+)?)$/i;
const DRIVE_PATH = /^[a-z]:[\\/]/i;
const FILE_NAME_WITH_LINE = /^[^/?#:]+\.[a-z0-9]+:\d+(?:[:-]\d+)?$/i;

const SOURCE_AND_DOCUMENT_EXTENSIONS = new Set((
  'ts tsx mts cts js jsx mjs cjs vue svelte astro html htm css scss sass less '
  + 'py ipynb rb php java kt kts scala groovy swift go rs c h cc cpp cxx hpp hh cs fs lua dart ex exs erl clj zig sol '
  + 'sh bash zsh fish ps1 bat cmd sql graphql proto prisma tf gradle '
  + 'json jsonc json5 jsonl yaml yml toml ini cfg conf xml csv tsv '
  + 'md mdx markdown rst adoc txt tex pdf doc docx xls xlsx ppt pptx png jpg jpeg gif webp svg diff patch'
).split(' '));
// Words that follow a dot in code as well (`console.log`, `process.env`), so
// they only count in a name that has a folder in front of it.
const OTHER_FILE_EXTENSIONS = new Set((
  'log env lock map out bak tmp db sqlite zip gz tar tgz 7z exe dll so wasm jar apk '
  + 'ico bmp tif tiff avif heic mp3 wav ogg mp4 mov webm mkv ttf otf woff woff2 pem crt key snap tpl tmpl hbs ejs pug r m mm pl vb'
).split(' '));
const FILE_NAMES_WITHOUT_EXTENSION = new Set([
  'Dockerfile', 'Containerfile', 'Makefile', 'Jenkinsfile', 'Procfile', 'Gemfile', 'Rakefile', 'Vagrantfile', 'Caddyfile',
  'CODEOWNERS', 'LICENSE', 'README', 'CHANGELOG',
  '.gitignore', '.gitattributes', '.gitmodules', '.dockerignore', '.npmignore', '.npmrc', '.nvmrc', '.editorconfig',
  '.prettierrc', '.prettierignore', '.eslintrc', '.eslintignore', '.babelrc', '.bashrc', '.zshrc', '.profile',
]);
const PRODUCT_NAMES = new Set(['Node.js', 'Vue.js', 'Next.js']);

/** Links to the web, or to a place in the same page. Everything else names a file. */
export function isExternalHref(href?: string): boolean {
  return !!href && (/^(https?:|mailto:|tel:|data:)/i.test(href) || href.startsWith('#'));
}

/** Images the browser can load on its own. Anything else is a file and has to be fetched with the auth header. */
export function isBrowserLoadableSrc(src: string): boolean {
  return /^(https?:|data:|blob:)/i.test(src);
}

/** Markdown hrefs are URLs, while the server needs a filesystem path. Decode once at this boundary; repeated decoding would rename literal `%20` files. */
export function decodeFileHref(value: string): string {
  // Match one UTF-8 character at a time so a literal percent or an invalid
  // byte sequence cannot prevent valid escapes elsewhere from decoding.
  return value.replace(
    /%(?:[0-7][\da-f]|[cd][\da-f]%[89ab][\da-f]|e[\da-f](?:%[89ab][\da-f]){2}|f[0-4](?:%[89ab][\da-f]){3})/gi,
    (encodedCharacter) => {
      try {
        return decodeURIComponent(encodedCharacter);
      } catch {
        // Preserve invalid UTF-8 (including overlong or surrogate encodings).
        return encodedCharacter;
      }
    },
  );
}

/** Takes the line off text that is a path as it stands: link text, inline code. Nothing is decoded. */
export function parseFileText(text: string): FileReference {
  const reference = text.trim();
  const match = reference.match(LINE_SUFFIX);
  return match
    ? { path: reference.slice(0, match.index), line: Number(match[1] ?? match[2]) }
    : { path: reference, line: null };
}

/** Whether a text holds a usable path: one with a separator, or a file name with an extension. */
export function looksLikeFilePath(value?: string): value is string {
  const path = value ? parseFileText(value).path : '';
  return /[\\/]/.test(path) || /\.[a-z0-9]+$/i.test(path);
}

// `file:///D:/a`, `file://localhost/a` and `/D:/a` all mean a plain path, while
// `file://host/a` is a share and stays one, for the server to refuse. `URL`
// would read a `#` in a file name as the start of a fragment.
function readFileUrl(value: string): string {
  const path = value.replace(/^file:(?:\/\/(?:localhost)?(?=\/))?/i, '');
  return decodeFileHref(path).replace(/^\/+(?=[a-z]:[\\/])/i, '');
}

/** The file a link address names. An encoded `%23L36` or `%3A12` is part of the file name, so the line is taken off before decoding. */
export function parseFileHref(href: string): FileReference {
  const { path, line } = parseFileText(href);
  // `guide.md#install` names a heading; a `#` before the extension is the file's own.
  return { path: readFileUrl(path.replace(/(\.[a-z0-9]+)#[^#./\\]*$/i, '$1')), line };
}

/** The file an image address names. An image has no line to go to. */
export function parseFileSrc(src: string): string {
  return readFileUrl(src.trim()).replace(/^(?:\.\/)+/, '');
}

/** A path written in a document, from the folder that document is in; a full one stays as it is. The server makes sense of any `..` in it. */
export function fromDocument(path: string, documentPath: string): string {
  return /^(?:(?:[a-z]:)?[\\/]|~[\\/])/i.test(path)
    ? path
    : documentPath.slice(0, Math.max(documentPath.lastIndexOf('/'), documentPath.lastIndexOf('\\')) + 1) + path;
}

/** Given to react-markdown as its `urlTransform`: its own filter empties `D:/…`, `file:///…` and `foo.ts:12` as unsafe links. */
export function keepFileUrl(url: string): string {
  return DRIVE_PATH.test(decodeFileHref(url)) || /^file:/i.test(url) || FILE_NAME_WITH_LINE.test(url)
    ? url
    : defaultUrlTransform(url);
}

/**
 * The file or folder a piece of inline code names, or null when it is anything
 * else. Strict, because most inline code is a command, a branch or a symbol:
 * only a full path may hold spaces, and a name needs a known extension.
 */
export function parseInlinePath(text: string): FileReference | null {
  const reference = parseFileText(text);
  const { path } = reference;
  if (!path || path.includes('://') || /[*?<>|"\r\n]/.test(path)) {
    return null;
  }
  if (DRIVE_PATH.test(path)) {
    return reference;
  }
  if (/\s/.test(path)) {
    return null;
  }
  if (/^(~|\.{1,2})[\\/]/.test(path)) {
    return reference;
  }
  const segments = path.split(/[\\/]/);
  const name = segments[segments.length - 1];
  const isInFolder = segments.length > 1;
  if (!name) {
    return segments.some(Boolean) ? reference : null;
  }
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  const isFile = FILE_NAMES_WITHOUT_EXTENSION.has(name)
    || /^\.env(\.|$)/.test(name)
    || (SOURCE_AND_DOCUMENT_EXTENSIONS.has(extension) && !PRODUCT_NAMES.has(name))
    || (isInFolder && OTHER_FILE_EXTENSIONS.has(extension));
  return isFile ? reference : null;
}

/** An absolute path seen from its project root, with forward slashes: `''` for the root itself, null for a path outside it. */
export function toProjectRelative(absolutePath: string, projectRoot: string): string | null {
  const level = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '');
  const path = level(absolutePath);
  const root = level(projectRoot);
  if (path.toLowerCase() === root.toLowerCase()) {
    return '';
  }
  return path.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? path.slice(root.length + 1) : null;
}

/** The same for the clipboard: with the slashes `absolutePath` has, and `.` for the root itself. */
export function copyableRelativePath(absolutePath: string, projectRoot: string): string | null {
  const path = toProjectRelative(absolutePath, projectRoot);
  if (path === null) {
    return null;
  }
  return (absolutePath.includes('\\') ? path.replace(/\//g, '\\') : path) || '.';
}

/**
 * Asks the server which file or folder a path in a message means. It is a bare
 * name (`foo.ts`), a partial path (`utils/foo.ts`) or a full one, on a machine
 * whose system may not be this browser's. Anything that goes wrong counts as
 * not found: opening the path then shows the reason.
 */
export async function findFileReference(projectId: string | undefined, path: string): Promise<FoundReference> {
  if (!projectId || !path) {
    return NOT_FOUND;
  }
  try {
    const response = await api.resolveFileReference(projectId, path);
    return response.ok ? await response.json() as FoundReference : NOT_FOUND;
  } catch {
    return NOT_FOUND;
  }
}
