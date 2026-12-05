import * as d3 from 'd3';
import type { AgentNode } from '../chart-data';

export interface LayoutNode {
  node: AgentNode;
  x: number;
  y: number;
  width: number;
  height: number;
  children: LayoutNode[];
}

export const NODE_WIDTH = 120;
export const NODE_HEIGHT = 48;
export const GROUP_PAD = 8;
export const GAP_X = 40;
export const GAP_Y = 16;

export function subtreeRight(layout: LayoutNode): number {
  let right = layout.x + layout.width;
  for (const child of layout.children) {
    const childRight = subtreeRight(child);
    if (childRight > right) right = childRight;
  }
  return right;
}

export function subtreeBottom(layout: LayoutNode): number {
  let bottom = layout.y + layout.height;
  for (const child of layout.children) {
    const childBottom = subtreeBottom(child);
    if (childBottom > bottom) bottom = childBottom;
  }
  return bottom;
}

/**
 * A layout-only view of the agent tree in which synthetic "parallel group"
 * nodes are dissolved: each group member becomes a direct child of the
 * group's parent and remembers the group it belongs to. The group then gets
 * no column of its own — its frame is drawn around its members afterwards.
 */
interface FlatNode {
  node: AgentNode;
  group: AgentNode | null;
  kids: FlatNode[];
}

function flattenChildren(node: AgentNode): FlatNode[] {
  const out: FlatNode[] = [];
  const push = (child: AgentNode, group: AgentNode | null) => {
    if (child.isGroup) {
      // A nested group folds into the outermost one.
      for (const member of child.children) push(member, group ?? child);
      return;
    }
    out.push({ node: child, group, kids: flattenChildren(child) });
  };
  for (const child of node.children) push(child, null);
  return out;
}

/**
 * Lays out the agent tree left-to-right using d3's Reingold-Tilford tree
 * algorithm (`d3.hierarchy` + `d3.tree`), swapping its default top-down axes
 * (depth → x here, breadth → y here). This is what makes `main` land
 * vertically centered among the full spread of its descendants — the
 * algorithm centers every parent between its children's midpoint,
 * recursively — and why sibling subtrees never overlap regardless of how
 * bushy or deep the tree gets (unlike a hand-rolled left-to-right placement,
 * which has to reimplement that centering/collision logic itself).
 *
 * Parallel groups are laid out as their members (see `FlatNode`), with extra
 * breadth at a group boundary so the dashed frame and its label fit between
 * neighbours. The returned tree still has the group node, sized to the
 * bounding box of its members' cards.
 */
export function computeLayout(root: AgentNode): LayoutNode {
  const flatRoot: FlatNode = {
    node: root,
    group: null,
    kids: flattenChildren(root),
  };
  const hierarchyRoot = d3.hierarchy(flatRoot, (d) =>
    d.kids.length > 0 ? d.kids : undefined,
  );

  const layoutTree = d3
    .tree<FlatNode>()
    .nodeSize([NODE_HEIGHT + GAP_Y, NODE_WIDTH + GAP_X])
    .separation((a, b) => {
      const base = a.parent === b.parent ? 1 : 2;
      const groupBoundary =
        (a.data.group !== null || b.data.group !== null) &&
        a.data.group !== b.data.group;
      return groupBoundary ? base + 0.5 : base;
    });
  const positioned = layoutTree(hierarchyRoot);

  // d3 centers the tree around x=0, which can go negative — re-base so the
  // topmost node sits at screen-y 0 (the group frame label above it is
  // covered by the svg viewBox's top margin).
  let minBreadth = Infinity;
  positioned.each((d) => {
    if (d.x < minBreadth) minBreadth = d.x;
  });

  function toLayoutNode(d: d3.HierarchyPointNode<FlatNode>): LayoutNode {
    const children: LayoutNode[] = [];
    let openGroup: LayoutNode | null = null;
    for (const childPoint of d.children ?? []) {
      const child = toLayoutNode(childPoint);
      const group = childPoint.data.group;
      if (group === null) {
        openGroup = null;
        children.push(child);
        continue;
      }
      if (openGroup === null || openGroup.node !== group) {
        openGroup = {
          node: group,
          x: child.x,
          y: child.y,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
          children: [],
        };
        children.push(openGroup);
      }
      openGroup.children.push(child);
      openGroup.height = child.y + child.height - openGroup.y;
    }
    return {
      node: d.data.node,
      x: d.y,
      y: d.x - minBreadth,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      children,
    };
  }

  return toLayoutNode(positioned);
}
