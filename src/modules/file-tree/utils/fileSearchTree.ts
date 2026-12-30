import type { FileSearchResult, FileTreeNode } from '@/shared/types';

const compareNames = new Intl.Collator().compare;

function sortTree(nodes: FileTreeNode[]): FileTreeNode[] {
  nodes.sort((left, right) => (
    left.type === right.type
      ? compareNames(left.name, right.name)
      : left.type === 'directory' ? -1 : 1
  ));
  nodes.forEach((node) => node.children && sortTree(node.children));
  return nodes;
}

/**
 * Puts a flat list of search matches back into a tree, with the folders above
 * each match. A matching folder with no match below it has no `children`, so
 * opening it reads its real content. Used by `useFileTreeServerSearch`.
 */
export function buildSearchTree(matches: FileSearchResult['entries']): FileTreeNode[] {
  const roots: FileTreeNode[] = [];
  // By path relative to the project root.
  const directories = new Map<string, FileTreeNode>();

  const siblingsOf = (path: string, relativePath: string): FileTreeNode[] => {
    const parentLength = relativePath.lastIndexOf('/');
    if (parentLength < 0) {
      return roots;
    }
    const parentRelativePath = relativePath.slice(0, parentLength);
    let parent = directories.get(parentRelativePath);
    if (!parent) {
      parent = {
        name: parentRelativePath.slice(parentRelativePath.lastIndexOf('/') + 1),
        type: 'directory',
        // Cut from the server's own path, so it equals the one a listing returns.
        path: path.slice(0, path.length - (relativePath.length - parentLength)),
      };
      directories.set(parentRelativePath, parent);
      siblingsOf(parent.path, parentRelativePath).push(parent);
    }
    parent.children ??= [];
    return parent.children;
  };

  for (const match of matches) {
    const known = directories.get(match.relativePath);
    if (known) {
      // Already here as the folder above another match; take over its metadata.
      Object.assign(known, match);
      continue;
    }
    const node: FileTreeNode = { ...match };
    if (node.type === 'directory') {
      directories.set(match.relativePath, node);
    }
    siblingsOf(match.path, match.relativePath).push(node);
  }

  return sortTree(roots);
}
