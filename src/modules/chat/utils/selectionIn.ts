/** Whether selected text reaches into `element`. Used by the chat's inline paths and by their menu, which both leave such text alone. */
export function isSelectionIn(element: Element): boolean {
  const selection = window.getSelection();
  return !!selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(element);
}
