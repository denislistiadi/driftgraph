import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { CycleGroup, detectCycles, diffCycles } from '../src/cycles';
import { Graph, GraphEdge } from '../src/scanner';

function makeCycle(id: string): CycleGroup {
  const nodes = id.split('::');
  return { id, nodes, path: [...nodes, nodes[0]] };
}

describe('detectCycles', () => {
  it('detects 2-node cycles', () => {
    const graph: Graph = {
      nodes: [{ id: 'src/a.ts' }, { id: 'src/b.ts' }],
      edges: [
        { source: 'src/a.ts', target: 'src/b.ts' },
        { source: 'src/b.ts', target: 'src/a.ts' },
      ],
    };

    expect(detectCycles(graph)).toEqual([
      {
        id: 'src/a.ts::src/b.ts',
        nodes: ['src/a.ts', 'src/b.ts'],
        path: ['src/a.ts', 'src/b.ts', 'src/a.ts'],
      },
    ]);
  });

  it('detects multi-node cycles', () => {
    const graph: Graph = {
      nodes: [{ id: 'src/a.ts' }, { id: 'src/b.ts' }, { id: 'src/c.ts' }],
      edges: [
        { source: 'src/a.ts', target: 'src/b.ts' },
        { source: 'src/b.ts', target: 'src/c.ts' },
        { source: 'src/c.ts', target: 'src/a.ts' },
      ],
    };

    expect(detectCycles(graph)).toEqual([
      {
        id: 'src/a.ts::src/b.ts::src/c.ts',
        nodes: ['src/a.ts', 'src/b.ts', 'src/c.ts'],
        path: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/a.ts'],
      },
    ]);
  });

  it('detects self-loops', () => {
    const graph: Graph = {
      nodes: [{ id: 'src/a.ts' }],
      edges: [{ source: 'src/a.ts', target: 'src/a.ts' }],
    };

    expect(detectCycles(graph)).toEqual([
      {
        id: 'src/a.ts',
        nodes: ['src/a.ts'],
        path: ['src/a.ts', 'src/a.ts'],
      },
    ]);
  });

  it('uses a shortest representative path with lexicographic tie-breaking', () => {
    const shortestGraph: Graph = {
      nodes: [{ id: 'src/a.ts' }, { id: 'src/b.ts' }, { id: 'src/c.ts' }],
      edges: [
        { source: 'src/a.ts', target: 'src/b.ts' },
        { source: 'src/b.ts', target: 'src/c.ts' },
        { source: 'src/a.ts', target: 'src/c.ts' },
        { source: 'src/c.ts', target: 'src/a.ts' },
      ],
    };

    expect(detectCycles(shortestGraph)[0].path).toEqual([
      'src/a.ts',
      'src/c.ts',
      'src/a.ts',
    ]);

    const tiedGraph: Graph = {
      nodes: [{ id: 'src/a.ts' }, { id: 'src/b.ts' }, { id: 'src/c.ts' }],
      edges: [
        { source: 'src/a.ts', target: 'src/c.ts' },
        { source: 'src/a.ts', target: 'src/b.ts' },
        { source: 'src/c.ts', target: 'src/a.ts' },
        { source: 'src/b.ts', target: 'src/a.ts' },
      ],
    };

    expect(detectCycles(tiedGraph)[0].path).toEqual([
      'src/a.ts',
      'src/b.ts',
      'src/a.ts',
    ]);
  });

  it('skips a start-node self-loop for multi-node SCC representative paths', () => {
    const graph: Graph = {
      nodes: [{ id: 'src/a.ts' }, { id: 'src/b.ts' }, { id: 'src/c.ts' }],
      edges: [
        { source: 'src/a.ts', target: 'src/a.ts' },
        { source: 'src/a.ts', target: 'src/b.ts' },
        { source: 'src/b.ts', target: 'src/c.ts' },
        { source: 'src/c.ts', target: 'src/a.ts' },
      ],
    };

    expect(detectCycles(graph)).toEqual([
      {
        id: 'src/a.ts::src/b.ts::src/c.ts',
        nodes: ['src/a.ts', 'src/b.ts', 'src/c.ts'],
        path: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/a.ts'],
      },
    ]);
  });

  it('detects multiple disjoint cycles sorted by id', () => {
    const graph: Graph = {
      nodes: [
        { id: 'src/e.ts' },
        { id: 'src/b.ts' },
        { id: 'src/d.ts' },
        { id: 'src/a.ts' },
        { id: 'src/c.ts' },
        { id: 'src/isolated.ts' },
      ],
      edges: [
        { source: 'src/c.ts', target: 'src/d.ts' },
        { source: 'src/b.ts', target: 'src/a.ts' },
        { source: 'src/d.ts', target: 'src/e.ts' },
        { source: 'src/e.ts', target: 'src/c.ts' },
        { source: 'src/a.ts', target: 'src/b.ts' },
      ],
    };

    expect(detectCycles(graph)).toEqual([
      {
        id: 'src/a.ts::src/b.ts',
        nodes: ['src/a.ts', 'src/b.ts'],
        path: ['src/a.ts', 'src/b.ts', 'src/a.ts'],
      },
      {
        id: 'src/c.ts::src/d.ts::src/e.ts',
        nodes: ['src/c.ts', 'src/d.ts', 'src/e.ts'],
        path: ['src/c.ts', 'src/d.ts', 'src/e.ts', 'src/c.ts'],
      },
    ]);
  });

  it('returns an empty array for acyclic graphs and empty graphs', () => {
    const dag: Graph = {
      nodes: [{ id: 'src/a.ts' }, { id: 'src/b.ts' }, { id: 'src/c.ts' }],
      edges: [
        { source: 'src/a.ts', target: 'src/b.ts' },
        { source: 'src/a.ts', target: 'src/c.ts' },
        { source: 'src/b.ts', target: 'src/c.ts' },
      ],
    };

    expect(detectCycles(dag)).toEqual([]);
    expect(detectCycles({ nodes: [], edges: [] })).toEqual([]);
  });

  it('is deterministic regardless of node and edge ordering', () => {
    const nodes = [
      { id: 'src/a.ts' },
      { id: 'src/b.ts' },
      { id: 'src/c.ts' },
      { id: 'src/d.ts' },
      { id: 'src/e.ts' },
    ];
    const edges: GraphEdge[] = [
      { source: 'src/a.ts', target: 'src/b.ts' },
      { source: 'src/a.ts', target: 'src/c.ts' },
      { source: 'src/b.ts', target: 'src/a.ts' },
      { source: 'src/c.ts', target: 'src/a.ts' },
      { source: 'src/d.ts', target: 'src/e.ts' },
      { source: 'src/e.ts', target: 'src/d.ts' },
      { source: 'src/e.ts', target: 'src/e.ts' },
    ];

    const expected = detectCycles({ nodes, edges });
    const scrambled = detectCycles({
      nodes: nodes.slice().reverse(),
      edges: edges.slice().reverse(),
    });

    expect(scrambled).toEqual(expected);
  });

  it('detects a 200-node dense cycle graph within 50ms', () => {
    const nodeCount = 200;
    const nodes = Array.from({ length: nodeCount }, (_, index) => ({
      id: `src/file-${String(index).padStart(3, '0')}.ts`,
    }));
    const edges: GraphEdge[] = [];
    for (let index = 0; index < nodeCount; index += 1) {
      for (let offset = 1; offset <= 50; offset += 1) {
        edges.push({
          source: nodes[index].id,
          target: nodes[(index + offset) % nodeCount].id,
        });
      }
    }

    const start = performance.now();
    const cycles = detectCycles({ nodes, edges });
    const elapsed = performance.now() - start;

    expect(cycles).toHaveLength(1);
    expect(cycles[0].nodes).toHaveLength(nodeCount);
    expect(cycles[0].path[0]).toBe(cycles[0].nodes[0]);
    expect(cycles[0].path[cycles[0].path.length - 1]).toBe(cycles[0].nodes[0]);
    expect(elapsed).toBeLessThan(50);
  });

  it('detects a deep 5,000-node cycle without stack overflow', () => {
    const nodeCount = 5000;
    const nodes = Array.from({ length: nodeCount }, (_, index) => ({
      id: `src/file-${String(index).padStart(5, '0')}.ts`,
    }));
    const edges: GraphEdge[] = nodes.map((node, index) => ({
      source: node.id,
      target: nodes[(index + 1) % nodeCount].id,
    }));

    const cycles = detectCycles({ nodes, edges });

    expect(cycles).toHaveLength(1);
    expect(cycles[0].nodes).toHaveLength(nodeCount);
    expect(cycles[0].path).toHaveLength(nodeCount + 1);
    expect(cycles[0].path[0]).toBe(nodes[0].id);
    expect(cycles[0].path[nodeCount]).toBe(nodes[0].id);
  });
});

describe('diffCycles', () => {
  it('classifies new, existing, and resolved cycles by id', () => {
    const base = [
      makeCycle('src/b.ts::src/c.ts'),
      makeCycle('src/x.ts::src/z.ts'),
      makeCycle('src/a.ts::src/b.ts'),
    ];
    const head = [
      makeCycle('src/y.ts::src/z.ts'),
      makeCycle('src/b.ts::src/c.ts'),
      makeCycle('src/m.ts::src/n.ts'),
    ];

    const diff = diffCycles(base, head);

    expect(diff.newCycles).toEqual([head[2], head[0]]);
    expect(diff.existingCycles).toEqual([head[1]]);
    expect(diff.resolvedCycles).toEqual([base[2], base[1]]);
  });

  it('returns deterministically sorted arrays for unsorted inputs', () => {
    const base = [
      makeCycle('cycle-z'),
      makeCycle('cycle-b'),
      makeCycle('cycle-a'),
    ];
    const head = [
      makeCycle('cycle-y'),
      makeCycle('cycle-b'),
      makeCycle('cycle-m'),
    ];

    const diff = diffCycles(base, head);

    expect(diff.newCycles.map(cycle => cycle.id)).toEqual([
      'cycle-m',
      'cycle-y',
    ]);
    expect(diff.existingCycles.map(cycle => cycle.id)).toEqual(['cycle-b']);
    expect(diff.resolvedCycles.map(cycle => cycle.id)).toEqual([
      'cycle-a',
      'cycle-z',
    ]);
  });
});
