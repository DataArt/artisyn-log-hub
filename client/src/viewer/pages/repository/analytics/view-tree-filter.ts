// Filter of the Analytics view selector tree (groups → views → metrics).
// Rules: docs/knowledgebase/algorithms/view-selector-filter.md. The word rules are those of the
// All views map (nav-filter-match); unlike there, a group or view can match by itself.

import { fieldMatches, queryWords } from '../../map/nav-tree';

export interface ViewTreeNode {
  id: string;
  label: string;
  description: string;
  synonyms: readonly string[];
  children?: readonly ViewTreeNode[];
}

export interface ViewTreeFilterResult {
  /** Ids of the nodes to show. */
  visible: Set<string>;
  /** Ids of the nodes the filter forces open. */
  expanded: Set<string>;
  /** The first node in tree order that matches by itself. */
  firstMatch: string | null;
}

function nodeMatches(node: ViewTreeNode, words: readonly string[]): boolean {
  const fields = [node.label, ...node.synonyms, node.description];
  return words.every((word) => fields.some((f) => fieldMatches(word, f)));
}

export function filterViewTree(
  tree: readonly ViewTreeNode[],
  query: string,
): ViewTreeFilterResult {
  const words = queryWords(query);
  const isFiltering = words.length > 0;
  const visible = new Set<string>();
  const expanded = new Set<string>();
  let firstMatch: string | null = null;

  /** Returns whether the node is shown. */
  const visit = (node: ViewTreeNode, isParentMatched: boolean): boolean => {
    const isMatch = isFiltering && nodeMatches(node, words);
    if (isMatch) firstMatch ??= node.id;
    const isBranchMatched = isParentMatched || isMatch;

    let hasVisibleChild = false;
    for (const child of node.children ?? []) {
      if (visit(child, isBranchMatched)) hasVisibleChild = true;
    }

    if (isFiltering && !isBranchMatched && !hasVisibleChild) return false;
    visible.add(node.id);
    if (isFiltering && hasVisibleChild) expanded.add(node.id);
    return true;
  };

  for (const node of tree) visit(node, false);
  return { visible, expanded, firstMatch };
}
