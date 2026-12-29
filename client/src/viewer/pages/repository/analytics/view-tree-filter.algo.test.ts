/**
 * Table test for `filterViewTree` against the rows of
 * docs/knowledgebase/algorithms/view-selector-filter.md. The two sets are compared without order.
 */
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { filterViewTree, type ViewTreeNode } from './view-tree-filter';

// Vite would transform the .cjs loader as ESM; node's own require loads it as-is.
const loader: typeof import('../../../../../../scripts/algo-docs/load-examples.cjs') =
  createRequire(import.meta.url)(
    '../../../../../../scripts/algo-docs/load-examples.cjs',
  );

interface DocNode {
  id: string;
  label: string;
  synonyms?: string[];
  description?: string;
  children?: DocNode[];
}

interface FilterInput {
  query: string;
  tree: DocNode[];
}

interface FilterExpected {
  visible: string[];
  expanded: string[];
  firstMatch: string | null;
}

function toNode(spec: DocNode): ViewTreeNode {
  return {
    id: spec.id,
    label: spec.label,
    description: spec.description ?? '',
    synonyms: spec.synonyms ?? [],
    children: spec.children?.map(toNode),
  };
}

const rows = loader.loadExamples<FilterInput, FilterExpected>(
  'view-selector-filter',
);

it.each(rows)('$id', ({ input, expected }) => {
  expect(filterViewTree(input.tree.map(toNode), input.query)).toEqual({
    visible: new Set(expected.visible),
    expanded: new Set(expected.expanded),
    firstMatch: expected.firstMatch,
  });
});
