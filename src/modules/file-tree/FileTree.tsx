import { useCallback, useMemo, useState, useEffect, useRef } from 'react';
import type { ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, X, Loader2, Folder, Upload } from 'lucide-react';

import { cn } from '@/shared/utils';
import { ICON_SIZE_CLASS, getFileIconData } from '@/modules/file-tree/utils/fileIcons';
import { useExpandedDirectories } from '@/modules/file-tree/hooks/useExpandedDirectories';
import { useFileTreeServerSearch } from '@/modules/file-tree/hooks/useFileTreeServerSearch';
import { useFileTreeOperations } from '@/modules/file-tree/hooks/useFileTreeOperations';
import { useLazyFileTree } from '@/modules/file-tree/hooks/useLazyFileTree';
import { useShowHiddenFiles } from '@/modules/file-tree/hooks/useShowHiddenFiles';
import { RevealInFileManagerContext } from '@/modules/file-tree/context/RevealInFileManagerContext';
import { useFileTreeViewMode } from '@/modules/file-tree/hooks/useFileTreeViewMode';
import { useFileTreeUpload } from '@/modules/file-tree/hooks/useFileTreeUpload';
import type { DirectoryRevealRequest, FileTreeImageSelection, FileTreeNode,Project } from '@/shared/types';
import {
  collectExpandedDirectoryPaths,
  formatFileSize,
  formatRelativeTime,
  isImageFile,
  toProjectRelativePath,
} from '@/modules/file-tree/utils/fileTreeUtils';
import { directoryRevealPaths } from '@/modules/file-tree/utils/revealDirectory';
import { useFileManager } from '@/shared/hooks/useFileManager';
import { ScrollArea, Input } from '@/shared/ui';
import FileTreeBody from '@/modules/file-tree/FileTreeBody';
import FileTreeDetailedColumns from '@/modules/file-tree/FileTreeDetailedColumns';
import FileTreeHeader from '@/modules/file-tree/FileTreeHeader';
import FileTreeLoadingState from '@/modules/file-tree/FileTreeLoadingState';
import FileTreeUploadProgress from '@/modules/file-tree/FileTreeUploadProgress';
import ImageViewer from '@/modules/file-tree/ImageViewer';


type FileTreeProps = {
  selectedProject: Project | null;
  onFileOpen?: (filePath: string) => void;
  // Directory to reveal (from an in-chat `path/` reference): its ancestors are
  // expanded so the folder is visible without hunting through the tree.
  revealDirectory?: DirectoryRevealRequest | null;
};

/** Whether the last of the `paths` found for an in-chat `reference` is the folder it names. */
function reachesDirectory(paths: string[], reference: string, projectRoot: string): boolean {
  const reached = toProjectRelativePath(paths[paths.length - 1] ?? '', projectRoot);
  return reached === toProjectRelativePath(reference, projectRoot).replace(/^\.\//, '');
}

/** Exported through the file-tree barrel; the project-workspace module renders it as the Files sidebar tab. */
export default function FileTree({ selectedProject, onFileOpen, revealDirectory }: FileTreeProps) {
  const { t } = useTranslation();
  const [selectedImage, setSelectedImage] = useState<FileTreeImageSelection | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const newItemInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  // Show toast notification
  const showToast = useCallback((message: string, type: 'success' | 'error') => {
    setToast({ message, type });
  }, []);

  // Auto-hide toast
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const showLoadError = useCallback((message: string) => showToast(message, 'error'), [showToast]);

  const reveal = useFileManager(selectedProject?.projectId);
  const revealInFileManager = useMemo(() => reveal && ((path: string) => {
    reveal(path).catch((error: unknown) => showToast(error instanceof Error ? error.message : String(error), 'error'));
  }), [reveal, showToast]);

  const { viewMode, changeViewMode } = useFileTreeViewMode();
  const { showHidden, toggleShowHidden } = useShowHiddenFiles();
  // Text in the search box; anything but blanks shows matches instead of the project.
  const [searchQuery, setSearchQuery] = useState('');
  // Counts the refreshes, by hand or after a change made here: the tree and the
  // search read again whenever it changes.
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshFiles = useCallback(() => setRefreshKey((current) => current + 1), []);
  const { searchTree, searchNotice } = useFileTreeServerSearch({
    projectId: selectedProject?.projectId,
    searchQuery,
    refreshKey,
    onError: showLoadError,
  });

  // Search results open and close on their own, so clearing the search brings
  // back the project as it was.
  const projectDirectories = useExpandedDirectories();
  const searchDirectories = useExpandedDirectories();
  const { expandDirectories } = projectDirectories;
  const { expandDirectories: expandSearchDirectories } = searchDirectories;
  const { expandedDirs, toggleDirectory, collapseAll } = searchTree ? searchDirectories : projectDirectories;

  // Open every folder that holds a match, so the matches are in view.
  useEffect(() => {
    expandSearchDirectories(collectExpandedDirectoryPaths(searchTree ?? []));
  }, [expandSearchDirectories, searchTree]);

  const { files, loading, refreshing, error } = useLazyFileTree({
    projectId: selectedProject?.projectId,
    showHidden,
    searchTree,
    expandedDirs,
    refreshKey,
    onDirectoryError: showLoadError,
  });

  // The reveal request already served, so a later tree refresh does not fold
  // the folders open again over a collapse the user has since made.
  const revealedRef = useRef<DirectoryRevealRequest | null>(null);
  // The reveal request the tree was already read again for.
  const refreshedForRevealRef = useRef<DirectoryRevealRequest | null>(null);

  // A search would hide the folder the user just asked for.
  useEffect(() => {
    if (revealDirectory) {
      setSearchQuery('');
    }
  }, [revealDirectory]);

  // Expand every ancestor between the project root and the requested folder.
  // Each level is read once the one above it is open, so this runs again
  // whenever `files` changes, until the folder is there or the user opens or
  // closes one themselves.
  useEffect(() => {
    const projectRoot = selectedProject?.path || selectedProject?.fullPath;
    if (
      !revealDirectory || !projectRoot || searchTree || loading
      || revealedRef.current === revealDirectory
    ) {
      return;
    }
    const paths = directoryRevealPaths(files, projectRoot, revealDirectory.path);
    if (reachesDirectory(paths, revealDirectory.path, projectRoot)) {
      revealedRef.current = revealDirectory;
    } else if (refreshedForRevealRef.current !== revealDirectory) {
      // An agent often names a folder it has just made, which a tree read
      // before that does not know yet.
      refreshedForRevealRef.current = revealDirectory;
      refreshFiles();
    }
    expandDirectories(paths);
  }, [
    revealDirectory, selectedProject?.path, selectedProject?.fullPath,
    expandDirectories, files, loading, refreshFiles, searchTree,
  ]);

  // File operations
  const operations = useFileTreeOperations({
    selectedProject,
    showHidden,
    onRefresh: refreshFiles,
    showToast,
  });

  // File upload (drag and drop). `treeRef` is pulled out of the returned object
  // so the remaining plain values are not treated as render-time ref reads.
  const { treeRef, ...upload } = useFileTreeUpload({
    selectedProject,
    onRefresh: refreshFiles,
    showToast,
  });
  const operationLoading = operations.operationLoading || upload.operationLoading;

  // Folder-targeted uploads (context menu / hover button) share one hidden
  // input; the target path is remembered until the user picks the files.
  const folderUploadInputRef = useRef<HTMLInputElement>(null);
  const folderUploadTargetRef = useRef('');
  const { uploadFiles } = upload;

  const handleUploadToFolder = useCallback((targetPath: string) => {
    folderUploadTargetRef.current = targetPath;
    folderUploadInputRef.current?.click();
  }, []);

  const handleFolderUploadInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const { files: pickedFiles } = event.target;
      if (pickedFiles && pickedFiles.length > 0) {
        uploadFiles(Array.from(pickedFiles), folderUploadTargetRef.current);
      }
      event.target.value = '';
    },
    [uploadFiles],
  );

  // Focus input when creating new item
  useEffect(() => {
    if (operations.isCreating && newItemInputRef.current) {
      newItemInputRef.current.focus();
      newItemInputRef.current.select();
    }
  }, [operations.isCreating]);

  // Focus input when renaming
  useEffect(() => {
    if (operations.renamingItem && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [operations.renamingItem]);

  const renderFileIcon = useCallback((filename: string) => {
    const { icon: Icon, color } = getFileIconData(filename);
    return <Icon className={cn(ICON_SIZE_CLASS, color)} />;
  }, []);

  // Centralized click behavior keeps file actions identical across all presentation modes.
  const handleItemClick = useCallback(
    (item: FileTreeNode) => {
      if (item.type === 'directory') {
        revealedRef.current = revealDirectory ?? null;
        toggleDirectory(item.path);
        return;
      }

      if (isImageFile(item.name) && selectedProject) {
        setSelectedImage({
          name: item.name,
          path: item.path,
          projectPath: selectedProject.path,
          // Image URL uses the DB projectId so ImageViewer can hit the
          // /api/file-tree/projects/:projectId/files/content endpoint directly.
          projectId: selectedProject.projectId,
        });
        return;
      }

      onFileOpen?.(item.path);
    },
    [onFileOpen, revealDirectory, selectedProject, toggleDirectory],
  );

  const formatRelativeTimeLabel = useCallback(
    (date?: string) => formatRelativeTime(date, t),
    [t],
  );

  if (loading) {
    return <FileTreeLoadingState />;
  }

  return (
    <div
      ref={treeRef}
      className="relative flex h-full flex-col bg-background"
      onDragEnter={upload.handleDragEnter}
      onDragOver={upload.handleDragOver}
      onDragLeave={upload.handleDragLeave}
      onDrop={upload.handleDrop}
    >
      {/* Hidden input for folder-targeted uploads (context menu / hover button) */}
      <input
        ref={folderUploadInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFolderUploadInputChange}
        tabIndex={-1}
        aria-hidden="true"
      />

      {/* Drag overlay; pointer-events-none keeps folder rows reachable as drop targets */}
      {upload.isDragOver && (
        <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center border-2 border-dashed border-blue-500 bg-blue-500/10">
          <div className="flex items-center gap-3 rounded-lg bg-background/95 px-6 py-4 shadow-lg">
            <Upload className="h-6 w-6 text-blue-500" />
            <span className="text-sm font-medium">
              {upload.dropTarget
                ? t('fileTree.dropToUploadTo', 'Drop files to upload to "{{folder}}"', {
                    folder: upload.dropTarget.split(/[\\/]/).pop(),
                  })
                : t('fileTree.dropToUpload', 'Drop files to upload')}
            </span>
          </div>
        </div>
      )}

      <FileTreeHeader
        viewMode={viewMode}
        onViewModeChange={changeViewMode}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onUploadFiles={upload.handleFileSelect}
        onNewFile={() => operations.handleStartCreate('', 'file')}
        onNewFolder={() => operations.handleStartCreate('', 'directory')}
        onRefresh={refreshFiles}
        onCollapseAll={() => {
          revealedRef.current = revealDirectory ?? null;
          collapseAll();
        }}
        showHidden={showHidden}
        onToggleShowHidden={toggleShowHidden}
        loading={refreshing}
        operationLoading={operationLoading}
        isUploading={upload.uploadProgress?.status === 'uploading'}
        uploadProgress={upload.uploadProgress?.progress ?? null}
        maxUploadSizeLabel={upload.maxUploadSizeLabel}
      />

      <FileTreeUploadProgress upload={upload.uploadProgress} />

      {searchNotice && (
        <p role="status" className="border-b border-border px-3 py-1 text-xs text-muted-foreground">
          {searchNotice === 'indexing'
            ? t('fileTree.searchIndexing', 'Still searching this project…')
            : searchNotice === 'capped'
            ? t('fileTree.searchCapped', 'This project is too large to search in full; some files are missing here.')
            : t('fileTree.searchLimited', 'Only the first matches are shown. Type more to narrow them down.')}
        </p>
      )}

      {viewMode === 'detailed' && files.length > 0 && <FileTreeDetailedColumns />}

      <ScrollArea className="flex-1 px-2 py-1">
        {/* New item input */}
        {operations.isCreating && (
          <div
            className="mb-1 flex items-center gap-1.5 py-[3px] pr-2"
            style={{ paddingLeft: `${(operations.newItemParent.split('/').length - 1) * 16 + 4}px` }}
          >
            {operations.newItemType === 'directory' ? (
              <Folder className={cn(ICON_SIZE_CLASS, 'text-blue-500')} />
            ) : (
              <span className="ml-[18px]">{renderFileIcon(operations.newItemName)}</span>
            )}
            <Input
              ref={newItemInputRef}
              type="text"
              value={operations.newItemName}
              onChange={(e) => operations.setNewItemName(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') operations.handleConfirmCreate();
                if (e.key === 'Escape') operations.handleCancelCreate();
              }}
              onBlur={() => {
                setTimeout(() => {
                  if (operations.isCreating) operations.handleConfirmCreate();
                }, 100);
              }}
              className="h-6 flex-1 text-sm"
              disabled={operationLoading}
            />
          </div>
        )}

        <RevealInFileManagerContext.Provider value={revealInFileManager}>
        <FileTreeBody
          files={files}
          isSearch={searchTree !== null}
          error={error}
          viewMode={viewMode}
          expandedDirs={expandedDirs}
          onItemClick={handleItemClick}
          renderFileIcon={renderFileIcon}
          formatFileSize={formatFileSize}
          formatRelativeTime={formatRelativeTimeLabel}
          onRename={operations.handleStartRename}
          onDelete={operations.handleStartDelete}
          onNewFile={(path) => operations.handleStartCreate(path, 'file')}
          onNewFolder={(path) => operations.handleStartCreate(path, 'directory')}
          onCopyPath={operations.handleCopyPath}
          onCopyRelativePath={operations.handleCopyRelativePath}
          onDownload={operations.handleDownload}
          onUpload={handleUploadToFolder}
          onRefresh={refreshFiles}
          dropTarget={upload.dropTarget}
          onItemDragOver={upload.handleItemDragOver}
          // Pass rename state and handlers for inline editing
          renamingItem={operations.renamingItem}
          renameValue={operations.renameValue}
          setRenameValue={operations.setRenameValue}
          handleConfirmRename={operations.handleConfirmRename}
          handleCancelRename={operations.handleCancelRename}
          renameInputRef={renameInputRef}
          operationLoading={operationLoading}
        />
        </RevealInFileManagerContext.Provider>
      </ScrollArea>

      {selectedImage && (
        <ImageViewer
          file={selectedImage}
          onClose={() => setSelectedImage(null)}
        />
      )}

      {/* Delete Confirmation Dialog */}
      {operations.deleteConfirmation.isOpen && operations.deleteConfirmation.item && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50">
          <div className="mx-4 max-w-sm rounded-lg border border-border bg-background p-4 shadow-lg">
            <div className="mb-4 flex items-center gap-3">
              <div className="rounded-full bg-red-100 p-2 dark:bg-red-900/30">
                <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" />
              </div>
              <div>
                <h3 className="font-medium text-foreground">
                  {t('fileTree.delete.title', 'Delete {{type}}', {
                    type: operations.deleteConfirmation.item.type === 'directory' ? 'Folder' : 'File'
                  })}
                </h3>
                <p className="text-sm text-muted-foreground">
                  {operations.deleteConfirmation.item.name}
                </p>
              </div>
            </div>
            <p className="mb-4 text-sm text-muted-foreground">
              {operations.deleteConfirmation.item.type === 'directory'
                ? t('fileTree.delete.folderWarning', 'This folder and all its contents will be permanently deleted.')
                : t('fileTree.delete.fileWarning', 'This file will be permanently deleted.')}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={operations.handleCancelDelete}
                disabled={operationLoading}
                className="rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-accent"
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                onClick={operations.handleConfirmDelete}
                disabled={operationLoading}
                className="flex items-center gap-2 rounded-md bg-red-600 px-3 py-1.5 text-sm text-white transition-colors hover:bg-red-700 disabled:opacity-50"
              >
                {operationLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                {t('fileTree.delete.confirm', 'Delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className={cn(
            'fixed bottom-4 right-4 z-[9999] px-4 py-2 rounded-lg shadow-lg flex items-center gap-2 animate-in slide-in-from-bottom-2',
            toast.type === 'success'
              ? 'bg-green-600 text-white'
              : 'bg-red-600 text-white'
          )}
        >
          {toast.type === 'success' ? (
            <Check className="h-4 w-4" />
          ) : (
            <X className="h-4 w-4" />
          )}
          <span className="text-sm">{toast.message}</span>
        </div>
      )}
    </div>
  );
}
