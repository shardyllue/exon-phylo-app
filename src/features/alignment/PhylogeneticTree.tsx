import {
  parseNewick,
  rootTreeForSelection,
  type TreeNode,
} from './treeNewick';

interface PhylogeneticTreeProps {
  newick: string;
  rootSelection: string;
}

const BASE_TREE_WIDTH = 1_000;
const ROW_HEIGHT = 34;
const LEFT_PADDING = 24;
const TOP_PADDING = 48;

export function PhylogeneticTree({ newick, rootSelection }: PhylogeneticTreeProps) {
  let root: TreeNode;
  try {
    root = rootTreeForSelection(parseNewick(newick), rootSelection);
  } catch {
    return <p className="alignment-error">Не удалось отобразить дерево.</p>;
  }

  const leaves = collectLeaves(root);
  const branchDepth = Math.max(1, ...leaves.map((leaf) => leaf.depth));
  const rootStemLength =
    root.length || Math.max(branchDepth * 0.16, 0.015);
  const maxDepth = branchDepth + rootStemLength;
  const leafCount = Math.max(1, leaves.length);
  const labelWidth = Math.max(
    200,
    ...leaves.map((leaf) => leaf.name.length * 9 + 20),
  );
  const treeWidth = BASE_TREE_WIDTH + labelWidth;
  const height = TOP_PADDING * 2 + (leafCount - 1) * ROW_HEIGHT;
  const branchWidth = treeWidth - LEFT_PADDING - labelWidth - 24;
  const scaleX = branchWidth / maxDepth;
  let nextLeaf = 0;
  assignCoordinates(root, rootStemLength);

  return (
    <div
      className="tree-visualization"
      role="img"
      aria-label="Графическое филогенетическое дерево"
    >
      <svg
        className="tree-svg"
        viewBox={`0 0 ${treeWidth} ${height}`}
        role="presentation"
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width={treeWidth} height={height} fill="#ffffff" />
        {renderScaleBar()}
        {renderRootStem()}
        {renderBranches(root)}
        {renderLabels(root)}
      </svg>
    </div>
  );

  function assignCoordinates(node: TreeNode, depth: number): number {
    node.x = LEFT_PADDING + depth * scaleX;
    if (node.children.length === 0) {
      node.y = TOP_PADDING + nextLeaf * ROW_HEIGHT;
      nextLeaf += 1;
      return node.y;
    }
    const childYs = node.children.map((child) =>
      assignCoordinates(child, depth + Math.max(child.length, 0.015)),
    );
    node.y = (childYs[0]! + childYs.at(-1)!) / 2;
    return node.y;
  }

  function renderBranches(node: TreeNode): ReactElement[] {
    if (node.children.length === 0) return [];
    const childYs = node.children.map((child) => child.y);
    const branches: ReactElement[] = [
      <line
        key={`vertical-${node.x}-${node.y}`}
        x1={node.x}
        y1={Math.min(...childYs)}
        x2={node.x}
        y2={Math.max(...childYs)}
        stroke="#303030"
        strokeWidth="2"
      />,
    ];
    for (const child of node.children) {
      branches.push(
        <line
          key={`branch-${child.x}-${child.y}`}
          x1={node.x}
          y1={child.y}
          x2={child.x}
          y2={child.y}
          stroke="#303030"
          strokeWidth="2"
        />,
      );
      if (child.support) {
        branches.push(
          <text
            key={`support-${child.x}-${child.y}`}
            x={node.x - 4}
            y={child.y - 5}
            fill="#303030"
            fontSize="15"
            textAnchor="end"
          >
            {child.support}
          </text>,
        );
      }
      branches.push(...renderBranches(child));
    }
    return branches;
  }

  function renderRootStem() {
    if (rootStemLength <= 0) return null;
    return (
      <line
        x1={LEFT_PADDING}
        y1={root.y}
        x2={root.x}
        y2={root.y}
        stroke="#303030"
        strokeWidth="2"
      />
    );
  }

  function renderScaleBar() {
    const scaleBarWidth = scaleX;
    return (
      <g fill="#303030" fontSize="12">
        <text x={LEFT_PADDING} y={16}>
          Tree scale: 1
        </text>
        <line
          x1={LEFT_PADDING}
          y1={28}
          x2={LEFT_PADDING + scaleBarWidth}
          y2={28}
          stroke="#303030"
          strokeWidth="1"
        />
        <line
          x1={LEFT_PADDING}
          y1={25}
          x2={LEFT_PADDING}
          y2={31}
          stroke="#303030"
          strokeWidth="1"
        />
        <line
          x1={LEFT_PADDING + scaleBarWidth}
          y1={25}
          x2={LEFT_PADDING + scaleBarWidth}
          y2={31}
          stroke="#303030"
          strokeWidth="1"
        />
      </g>
    );
  }

  function renderLabels(node: TreeNode): ReactElement[] {
    const labels: ReactElement[] = [];
    if (node.children.length === 0) {
      labels.push(
        <text
          key={`label-${node.x}-${node.y}`}
          x={node.x + 7}
          y={node.y + 4}
          fill="#202020"
          fontSize="15"
          fontStyle="italic"
        >
          {node.name}
        </text>,
      );
    }
    for (const child of node.children) labels.push(...renderLabels(child));
    return labels;
  }
}

function collectLeaves(root: TreeNode) {
  const leaves: Array<{ name: string; depth: number }> = [];
  const visit = (node: TreeNode, depth: number) => {
    if (node.children.length === 0) {
      leaves.push({ name: node.name, depth });
      return;
    }
    for (const child of node.children) {
      visit(child, depth + Math.max(child.length, 0.015));
    }
  };
  visit(root, 0);
  return leaves;
}
import type { ReactElement } from 'react';
