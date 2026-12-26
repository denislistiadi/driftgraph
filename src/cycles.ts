import { Graph } from './scanner';

export interface CycleGroup {
  id: string;
  nodes: string[];
  path: string[];
}

export interface CycleDiff {
  newCycles: CycleGroup[];
  existingCycles: CycleGroup[];
  resolvedCycles: CycleGroup[];
}

interface DfsFrame {
  node: string;
  neighbors: string[];
  nextIndex: number;
}

function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function compareCycles(a: CycleGroup, b: CycleGroup): number {
  return compareStrings(a.id, b.id);
}

function buildAdjacency(graph: Graph): Map<string, string[]> {
  const nodeIds = new Set<string>();
  for (const node of graph.nodes) {
    nodeIds.add(node.id);
  }
  for (const edge of graph.edges) {
    nodeIds.add(edge.source);
    nodeIds.add(edge.target);
  }

  const neighborSets = new Map<string, Set<string>>();
  for (const id of nodeIds) {
    neighborSets.set(id, new Set<string>());
  }
  for (const edge of graph.edges) {
    const neighbors = neighborSets.get(edge.source);
    if (neighbors) {
      neighbors.add(edge.target);
    }
  }

  const adjacency = new Map<string, string[]>();
  for (const id of Array.from(nodeIds).sort(compareStrings)) {
    const neighbors = neighborSets.get(id);
    adjacency.set(id, neighbors ? Array.from(neighbors).sort(compareStrings) : []);
  }
  return adjacency;
}

/**
 * Iterative Tarjan SCC traversal. Explicit frames avoid recursion depth
 * limits on large or deeply chained graphs.
 */
function findSccs(adjacency: Map<string, string[]>): string[][] {
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowlinks = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  for (const root of adjacency.keys()) {
    if (indices.has(root)) {
      continue;
    }

    indices.set(root, nextIndex);
    lowlinks.set(root, nextIndex);
    nextIndex += 1;
    stack.push(root);
    onStack.add(root);

    const frames: DfsFrame[] = [
      { node: root, neighbors: adjacency.get(root) ?? [], nextIndex: 0 },
    ];

    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      if (frame.nextIndex < frame.neighbors.length) {
        const neighbor = frame.neighbors[frame.nextIndex];
        frame.nextIndex += 1;

        if (!indices.has(neighbor)) {
          const neighborIndex = nextIndex;
          indices.set(neighbor, neighborIndex);
          lowlinks.set(neighbor, neighborIndex);
          nextIndex += 1;
          stack.push(neighbor);
          onStack.add(neighbor);
          frames.push({
            node: neighbor,
            neighbors: adjacency.get(neighbor) ?? [],
            nextIndex: 0,
          });
        } else if (onStack.has(neighbor)) {
          const currentLow = lowlinks.get(frame.node);
          const neighborIndex = indices.get(neighbor);
          if (currentLow !== undefined && neighborIndex !== undefined) {
            lowlinks.set(frame.node, Math.min(currentLow, neighborIndex));
          }
        }
      } else {
        frames.pop();
        const nodeIndex = indices.get(frame.node);
        const nodeLow = lowlinks.get(frame.node);
        if (nodeIndex === undefined || nodeLow === undefined) {
          continue;
        }

        if (nodeLow === nodeIndex) {
          const component: string[] = [];
          while (stack.length > 0) {
            const member = stack.pop();
            if (member === undefined) {
              break;
            }
            onStack.delete(member);
            component.push(member);
            if (member === frame.node) {
              break;
            }
          }
          sccs.push(component);
        }

        if (frames.length > 0) {
          const parentFrame = frames[frames.length - 1];
          const parentLow = lowlinks.get(parentFrame.node);
          if (parentLow !== undefined) {
            lowlinks.set(parentFrame.node, Math.min(parentLow, nodeLow));
          }
        }
      }
    }
  }

  return sccs;
}

/**
 * Finds a shortest closed walk from the lexicographically first SCC node back
 * to itself. For multi-node SCCs, a self-loop on the start node is skipped so
 * the representative path demonstrates the multi-node cycle.
 */
function findRepresentativePath(
  nodes: string[],
  adjacency: Map<string, string[]>,
): string[] {
  const start = nodes[0];
  if (nodes.length === 1) {
    return [start, start];
  }

  const members = new Set(nodes);
  const queue: string[] = [start];
  const parents = new Map<string, string | null>();
  parents.set(start, null);
  let head = 0;

  while (head < queue.length) {
    const current = queue[head];
    head += 1;

    for (const neighbor of adjacency.get(current) ?? []) {
      if (!members.has(neighbor)) {
        continue;
      }

      if (neighbor === start) {
        if (current === start) {
          continue;
        }

        const path: string[] = [];
        let cursor: string | null = current;
        while (cursor !== null) {
          path.push(cursor);
          cursor = parents.get(cursor) ?? null;
        }
        path.reverse();
        path.push(start);
        return path;
      }

      if (parents.has(neighbor)) {
        continue;
      }
      parents.set(neighbor, current);
      queue.push(neighbor);
    }
  }

  return [start, start];
}

/**
 * Detects strongly connected components that form cycles using iterative
 * Tarjan SCC plus a bounded BFS for a deterministic representative path.
 */
export function detectCycles(graph: Graph): CycleGroup[] {
  const adjacency = buildAdjacency(graph);
  const sccs = findSccs(adjacency);
  const cycles: CycleGroup[] = [];

  for (const component of sccs) {
    const nodes = component.slice().sort(compareStrings);
    if (nodes.length === 0) {
      continue;
    }

    const hasSelfLoop =
      nodes.length === 1 && (adjacency.get(nodes[0])?.includes(nodes[0]) ?? false);
    if (nodes.length === 1 && !hasSelfLoop) {
      continue;
    }

    cycles.push({
      id: nodes.join('::'),
      nodes,
      path: findRepresentativePath(nodes, adjacency),
    });
  }

  cycles.sort(compareCycles);
  return cycles;
}

/**
 * Classifies cycles as new, existing, or resolved by their deterministic id.
 */
export function diffCycles(
  baseCycles: CycleGroup[],
  headCycles: CycleGroup[],
): CycleDiff {
  const baseById = new Map<string, CycleGroup>();
  for (const cycle of baseCycles) {
    if (!baseById.has(cycle.id)) {
      baseById.set(cycle.id, cycle);
    }
  }

  const headById = new Map<string, CycleGroup>();
  for (const cycle of headCycles) {
    if (!headById.has(cycle.id)) {
      headById.set(cycle.id, cycle);
    }
  }

  const newCycles: CycleGroup[] = [];
  const existingCycles: CycleGroup[] = [];
  const resolvedCycles: CycleGroup[] = [];

  for (const [id, cycle] of headById) {
    if (baseById.has(id)) {
      existingCycles.push(cycle);
    } else {
      newCycles.push(cycle);
    }
  }

  for (const [id, cycle] of baseById) {
    if (!headById.has(id)) {
      resolvedCycles.push(cycle);
    }
  }

  newCycles.sort(compareCycles);
  existingCycles.sort(compareCycles);
  resolvedCycles.sort(compareCycles);

  return {
    newCycles,
    existingCycles,
    resolvedCycles,
  };
}
