export interface TreeNode {
  name: string;
  length: number;
  support: string;
  children: TreeNode[];
  x: number;
  y: number;
}

export function getTreeOutgroups(newick: string) {
  const leaves: Array<{ name: string; length: number }> = [];
  const collect = (node: TreeNode) => {
    if (node.children.length === 0) {
      leaves.push({ name: node.name, length: node.length });
      return;
    }
    for (const child of node.children) collect(child);
  };

  collect(parseNewick(newick));
  return leaves;
}

export function getTreeInternalNodes(newick: string) {
  const root = parseNewick(newick);
  const nodes: Array<{
    key: string;
    leaves: string[];
    length: number;
    support: string;
  }> = [];
  const collect = (node: TreeNode, isRoot: boolean): string[] => {
    if (node.children.length === 0) return [node.name];
    const leaves = node.children.flatMap((child) => collect(child, false));
    if (!isRoot && leaves.length > 1) {
      nodes.push({
        key: internalNodeKey(leaves),
        leaves,
        length: node.length,
        support: node.support,
      });
    }
    return leaves;
  };

  collect(root, true);
  return nodes;
}

export function longestTerminalOutgroup(newick: string) {
  return getTreeOutgroups(newick).reduce((longest, leaf) =>
    leaf.length > longest.length ? leaf : longest,
  ).name;
}

export function rootNewickAtOutgroup(newick: string, outgroup: string) {
  return `${serializeNewick(rootTreeAtOutgroup(parseNewick(newick), outgroup))};`;
}

export function rootNewickAtInternalNode(newick: string, key: string) {
  return `${serializeNewick(rootTreeAtInternalNode(parseNewick(newick), key))};`;
}

export function rootNewickForSelection(newick: string, selection: string) {
  if (selection.startsWith('node:')) {
    return rootNewickAtInternalNode(newick, selection.slice('node:'.length));
  }
  if (selection.startsWith('tip:')) {
    return rootNewickAtOutgroup(newick, selection.slice('tip:'.length));
  }
  return newick;
}

export function rootTreeForSelection(root: TreeNode, selection: string) {
  if (selection.startsWith('node:')) {
    return rootTreeAtInternalNode(root, selection.slice('node:'.length));
  }
  if (selection.startsWith('tip:')) {
    return rootTreeAtOutgroup(root, selection.slice('tip:'.length));
  }
  return root;
}

export function rootTreeAtOutgroup(root: TreeNode, outgroup: string): TreeNode {
  const adjacency = new Map<
    TreeNode,
    Array<{ node: TreeNode; length: number; support: string }>
  >();
  const connect = (parent: TreeNode, child: TreeNode) => {
    adjacency.get(parent)!.push({
      node: child,
      length: child.length,
      support: child.support,
    });
    adjacency.get(child)!.push({
      node: parent,
      length: child.length,
      support: child.support,
    });
  };
  const buildAdjacency = (node: TreeNode) => {
    adjacency.set(node, []);
    for (const child of node.children) {
      buildAdjacency(child);
      connect(node, child);
    }
  };
  buildAdjacency(root);

  const leaf = [...adjacency.keys()].find(
    (node) => node.children.length === 0 && node.name === outgroup,
  );
  const leafEdge = leaf && adjacency.get(leaf)?.[0];
  if (!leaf || !leafEdge) return root;

  const orient = (
    node: TreeNode,
    parent: TreeNode,
    length: number,
    support: string,
  ): TreeNode => {
    const oriented: TreeNode = {
      name: node.name,
      length,
      support,
      children: [],
      x: 0,
      y: 0,
    };
    for (const edge of adjacency.get(node) ?? []) {
      if (edge.node === parent) continue;
      oriented.children.push(orient(edge.node, node, edge.length, edge.support));
    }
    return oriented;
  };

  const halfLength = Math.max(leafEdge.length, 0) / 2;
  return {
    name: '',
    length: 0,
    support: '',
    children: [
      orient(leaf, leafEdge.node, halfLength, ''),
      orient(leafEdge.node, leaf, halfLength, leafEdge.support),
    ],
    x: 0,
    y: 0,
  };
}

export function rootTreeAtInternalNode(root: TreeNode, key: string): TreeNode {
  const adjacency = buildAdjacency(root);
  const parentByNode = new Map<TreeNode, TreeNode>();
  const setParents = (node: TreeNode) => {
    for (const child of node.children) {
      parentByNode.set(child, node);
      setParents(child);
    }
  };
  setParents(root);
  let selectedNode: TreeNode | undefined;
  const find = (node: TreeNode): string[] => {
    if (node.children.length === 0) return [node.name];
    const leaves = node.children.flatMap(find);
    if (internalNodeKey(leaves) === key) selectedNode = node;
    return leaves;
  };
  find(root);
  if (!selectedNode || selectedNode === root) return root;

  const parent = parentByNode.get(selectedNode);
  const selectedEdge = parent && adjacency.get(selectedNode)?.find((edge) => edge.node === parent);
  if (!parent || !selectedEdge) return root;

  const orient = (
    node: TreeNode,
    parentNode: TreeNode | null,
    edgeLength: number,
    edgeSupport: string,
  ): TreeNode => {
    const oriented: TreeNode = {
      name: node.name,
      length: edgeLength,
      support: edgeSupport,
      children: [],
      x: 0,
      y: 0,
    };
    for (const edge of adjacency.get(node) ?? []) {
      if (edge.node === parentNode) continue;
      oriented.children.push(orient(edge.node, node, edge.length, edge.support));
    }
    return oriented;
  };

  const halfLength = Math.max(selectedEdge.length, 0) / 2;
  return {
    name: '',
    length: 0,
    support: '',
    children: [
      orient(selectedNode, parent, halfLength, selectedEdge.support),
      orient(parent, selectedNode, halfLength, ''),
    ],
    x: 0,
    y: 0,
  };
}

function buildAdjacency(root: TreeNode) {
  const adjacency = new Map<
    TreeNode,
    Array<{ node: TreeNode; length: number; support: string }>
  >();
  const connect = (parent: TreeNode, child: TreeNode) => {
    adjacency.get(parent)!.push({
      node: child,
      length: child.length,
      support: child.support,
    });
    adjacency.get(child)!.push({
      node: parent,
      length: child.length,
      support: child.support,
    });
  };
  const visit = (node: TreeNode) => {
    adjacency.set(node, []);
    for (const child of node.children) {
      visit(child);
      connect(node, child);
    }
  };
  visit(root);
  return adjacency;
}

function internalNodeKey(leaves: string[]) {
  return JSON.stringify([...leaves].sort());
}

function serializeNewick(node: TreeNode): string {
  const children = node.children.length
    ? `(${node.children.map(serializeNewick).join(',')})`
    : '';
  const label = node.name || node.support;
  const length = node.length > 0 ? `:${node.length}` : '';
  return `${children}${label}${length}`;
}

export function parseNewick(content: string): TreeNode {
  const tokens = content.match(/[(),:;]|[^(),:;\s]+/g) ?? [];
  let position = 0;

  const parseNode = (): TreeNode => {
    const node: TreeNode = {
      name: '',
      length: 0,
      support: '',
      children: [],
      x: 0,
      y: 0,
    };
    if (tokens[position] === '(') {
      position += 1;
      while (true) {
        node.children.push(parseNode());
        if (tokens[position] === ')') {
          position += 1;
          break;
        }
        if (tokens[position] !== ',') throw new Error('Invalid Newick');
        position += 1;
      }
    }
    const label = tokens[position];
    if (label && !['(', ')', ',', ':', ';'].includes(label)) {
      node.name = label;
      if (node.children.length > 0 && /^\d+(?:\.\d+)?$/.test(label)) {
        node.support = label;
      }
      position += 1;
    }
    if (tokens[position] === ':') {
      position += 1;
      node.length = Number(tokens[position]);
      position += 1;
    }
    return node;
  };

  const tree = parseNode();
  if (tokens[position] === ';') position += 1;
  if (position !== tokens.length) throw new Error('Invalid Newick');
  return tree;
}
