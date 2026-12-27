import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { DiffEdge, DiffGraph, DiffNode } from '../src/differ';
import { generateMermaid, generateMermaidReport } from '../src/mermaid';
import type { MermaidOptions, MermaidReport } from '../src/mermaid';

function node(id: string, status: DiffNode['status'] = 'unchanged'): DiffNode {
  return { id, status };
}

function edge(source: string, target: string, overrides: Partial<DiffEdge> = {}): DiffEdge {
  return { source, target, status: 'unchanged', ...overrides };
}

function expectedNodeId(filePath: string): string {
  const hash = createHash('sha256').update(filePath).digest('hex').slice(0, 10);
  return `n_${hash}`;
}

describe('generateMermaidReport', () => {
  it('renders an unchanged diff with the no-change placeholder and zero counts', () => {
    const report: MermaidReport = generateMermaidReport({
      nodes: [node('src/a.ts'), node('src/b.ts')],
      edges: [edge('src/a.ts', 'src/b.ts')],
    });

    expect(report.diagram).toContain('graph TD');
    expect(report.diagram).toContain(
      '    classDef violation fill:#ffebe9,stroke:#cf222e,stroke-width:4px,color:#cf222e;',
    );
    expect(report.diagram).toContain(
      '    no_change["No architectural changes detected"]:::unchanged',
    );
    expect(report.diagram).not.toContain(expectedNodeId('src/a.ts'));
    expect(report.truncated).toBe(false);
    expect(report.totalActiveNodes).toBe(0);
    expect(report.renderedNodes).toBe(0);
  });

  it('handles a completely empty graph', () => {
    const report = generateMermaidReport({ nodes: [], edges: [] });

    expect(report.diagram.startsWith('graph TD\n    classDef added')).toBe(true);
    expect(report.diagram).not.toContain('no_change');
    expect(report.diagram).not.toContain('linkStyle');
    expect(report.truncated).toBe(false);
    expect(report.totalActiveNodes).toBe(0);
    expect(report.renderedNodes).toBe(0);
  });

  it('renders added, removed, unchanged, and violating edges with violation styling only on sources', () => {
    const a = 'src/a.ts';
    const ui = 'src/ui/button.ts';
    const legacy = 'src/legacy.ts';
    const keep = 'src/keep.ts';

    const graph: DiffGraph = {
      nodes: [
        node(a, 'added'),
        node(ui, 'added'),
        node(legacy, 'removed'),
        node(keep),
      ],
      edges: [
        edge(keep, a, { status: 'added' }),
        edge(a, ui, {
          status: 'added',
          isViolation: true,
          violatedRules: ['No UI imports'],
          violationLifecycle: 'new',
        }),
        edge(keep, legacy, { status: 'removed' }),
        edge(keep, ui, { status: 'unchanged' }),
      ],
    };

    const report = generateMermaidReport(graph);
    const diagram = report.diagram;

    expect(diagram).toContain(`    ${expectedNodeId(a)}["${a}"]:::violation`);
    expect(diagram).toContain(`    ${expectedNodeId(ui)}["${ui}"]:::added`);
    expect(diagram).toContain(`    ${expectedNodeId(legacy)}["${legacy}"]:::removed`);
    expect(diagram).toContain(`    ${expectedNodeId(keep)}["${keep}"]:::unchanged`);
    expect(diagram).not.toContain(`    ${expectedNodeId(ui)}["${ui}"]:::violation`);

    expect(diagram).toContain(
      `    ${expectedNodeId(a)} -->|"No UI imports"| ${expectedNodeId(ui)}`,
    );
    expect(diagram).toContain(
      `    ${expectedNodeId(keep)} --> ${expectedNodeId(a)}`,
    );
    expect(diagram).toContain(
      `    ${expectedNodeId(keep)} -.-> ${expectedNodeId(legacy)}`,
    );
    expect(diagram).toContain(
      `    ${expectedNodeId(keep)} --> ${expectedNodeId(ui)}`,
    );

    expect(diagram).toContain(
      '    linkStyle 0 stroke:#cf222e,stroke-width:3px,color:#cf222e',
    );
    expect(diagram).toContain(
      '    linkStyle 1 stroke:#2ea043,stroke-width:2px',
    );
    expect(diagram).toContain(
      '    linkStyle 2 stroke:#cf222e,stroke-width:2px,stroke-dasharray: 5 5',
    );
    expect(diagram).toContain('    linkStyle 3 stroke:#d0d7de');
    expect(report.truncated).toBe(false);
    expect(report.totalActiveNodes).toBe(4);
    expect(report.renderedNodes).toBe(4);
  });

  it('renders violating self-loops with violation node styling', () => {
    const self = 'src/self.ts';

    const report = generateMermaidReport({
      nodes: [node(self)],
      edges: [
        edge(self, self, {
          isViolation: true,
          violatedRules: ['No self imports'],
        }),
      ],
    });

    expect(report.diagram).toContain(`    ${expectedNodeId(self)}["${self}"]:::violation`);
    expect(report.diagram).toContain(
      `    ${expectedNodeId(self)} -->|"No self imports"| ${expectedNodeId(self)}`,
    );
    expect(report.diagram).toContain(
      '    linkStyle 0 stroke:#cf222e,stroke-width:3px,color:#cf222e',
    );
    expect(report.totalActiveNodes).toBe(1);
    expect(report.renderedNodes).toBe(1);
  });

  it('uses collision-free deterministic hashed node IDs', () => {
    const dashed = 'src/a-b.ts';
    const underscored = 'src/a_b.ts';

    expect(expectedNodeId(dashed)).toMatch(/^n_[0-9a-f]{10}$/);
    expect(expectedNodeId(dashed)).not.toBe(expectedNodeId(underscored));

    const report = generateMermaidReport({
      nodes: [node(dashed, 'added'), node(underscored, 'added')],
      edges: [],
    });

    expect(report.diagram).toContain(`    ${expectedNodeId(dashed)}["${dashed}"]:::added`);
    expect(report.diagram).toContain(
      `    ${expectedNodeId(underscored)}["${underscored}"]:::added`,
    );
    expect(report.diagram).not.toContain(`    ${expectedNodeId(dashed)}["${underscored}"]`);
    expect(report.renderedNodes).toBe(2);
  });

  it('escapes node and rule labels with HTML entities and collapses newlines', () => {
    const weirdPath = 'src/a&b"c<d>e#f|g\\h.ts';
    const multilinePath = 'src/line1\r\nline2\nline3.ts';
    const ruleName = 'No "UI" <imports> #1 & | \\ path\r\nnext';

    const report = generateMermaidReport({
      nodes: [node(weirdPath, 'added'), node(multilinePath, 'added')],
      edges: [
        edge(weirdPath, multilinePath, {
          status: 'added',
          isViolation: true,
          violatedRules: [ruleName],
        }),
      ],
    });

    const weirdLabel = 'src/a&amp;b&quot;c&lt;d&gt;e&#35;f&#124;g\\h.ts';
    const multilineLabel = 'src/line1 line2 line3.ts';
    const escapedRuleName =
      'No &quot;UI&quot; &lt;imports&gt; &#35;1 &amp; &#124; \\ path next';

    expect(report.diagram).toContain(
      `    ${expectedNodeId(weirdPath)}["${weirdLabel}"]:::violation`,
    );
    expect(report.diagram).toContain(
      `    ${expectedNodeId(multilinePath)}["${multilineLabel}"]:::added`,
    );
    expect(report.diagram).toContain(
      `    ${expectedNodeId(weirdPath)} -->|"${escapedRuleName}"| ${expectedNodeId(multilinePath)}`,
    );
    expect(report.diagram).not.toContain('No "UI"');
    expect(report.diagram).not.toContain('src/a&b"c');
    expect(report.diagram).not.toContain('\\"');
  });

  it('activates unchanged cycle nodes present in graph.nodes only', () => {
    const a = 'src/a.ts';
    const missing = 'src/missing.ts';

    const report = generateMermaidReport(
      {
        nodes: [node(a), node('src/b.ts')],
        edges: [],
      },
      { cycleNodeIds: new Set([a, missing]) },
    );

    expect(report.diagram).not.toContain('no_change');
    expect(report.diagram).toContain(`    ${expectedNodeId(a)}["${a}"]:::unchanged`);
    expect(report.diagram).not.toContain(expectedNodeId('src/b.ts'));
    expect(report.diagram).not.toContain(expectedNodeId(missing));
    expect(report.diagram).not.toContain(missing);
    expect(report.truncated).toBe(false);
    expect(report.totalActiveNodes).toBe(1);
    expect(report.renderedNodes).toBe(1);
  });

  it('sorts active nodes by priority tier and then code point', () => {
    const ids = ['src/a.ts', 'src/B.ts', 'src/_x.ts', 'src/A.ts'];
    const report = generateMermaidReport({
      nodes: ids.map(id => node(id, 'added')),
      edges: [],
    });

    const nodeLines = report.diagram
      .split('\n')
      .filter(line => line.startsWith('    n_') && line.includes('["'));

    expect(nodeLines).toEqual([
      `    ${expectedNodeId('src/A.ts')}["src/A.ts"]:::added`,
      `    ${expectedNodeId('src/B.ts')}["src/B.ts"]:::added`,
      `    ${expectedNodeId('src/_x.ts')}["src/_x.ts"]:::added`,
      `    ${expectedNodeId('src/a.ts')}["src/a.ts"]:::added`,
    ]);
  });

  it('prioritizes new violations, then existing violations and cycles, then changed context', () => {
    const t1Source = 'src/t1-source.ts';
    const t1Target = 'src/t1-target.ts';
    const t2Source = 'src/t2-existing-source.ts';
    const t2Target = 'src/t2-existing-target.ts';
    const cycleA = 'src/cycle-a.ts';
    const cycleB = 'src/cycle-b.ts';
    const changedSource = 'src/m3-edge-source.ts';
    const changedTarget = 'src/m3-edge-target.ts';
    const changedNode = 'src/m3-node.ts';
    const unrelated = 'src/unrelated.ts';
    const missingCycle = 'src/cycle-missing.ts';

    const graph: DiffGraph = {
      nodes: [
        node(t1Source),
        node(t1Target),
        node(t2Source),
        node(t2Target),
        node(cycleA),
        node(cycleB),
        node(changedSource),
        node(changedTarget),
        node(changedNode, 'added'),
        node(unrelated),
      ],
      edges: [
        edge(t1Source, t1Target, {
          isViolation: true,
          violatedRules: ['New violation'],
          violationLifecycle: 'new',
        }),
        edge(t2Source, t2Target, {
          isViolation: true,
          violatedRules: ['Existing violation'],
          violationLifecycle: 'existing',
        }),
        edge(cycleA, cycleB),
        edge(cycleB, cycleA),
        edge(changedSource, changedTarget, { status: 'added' }),
      ],
    };

    const options: MermaidOptions = {
      maxNodes: 4,
      cycleNodeIds: new Set([cycleA, cycleB, missingCycle]),
    };
    const report = generateMermaidReport(graph, options);

    expect(report.truncated).toBe(true);
    expect(report.totalActiveNodes).toBe(9);
    expect(report.renderedNodes).toBe(4);
    expect(report.diagram).toContain(
      '    %% WARNING: Diagram truncated from 9 to 4 nodes',
    );

    for (const renderedId of [t1Source, t1Target, cycleA, cycleB]) {
      expect(report.diagram).toContain(`["${renderedId}"]`);
    }
    for (const omittedId of [
      t2Source,
      t2Target,
      changedSource,
      changedTarget,
      changedNode,
      unrelated,
      missingCycle,
    ]) {
      expect(report.diagram).not.toContain(expectedNodeId(omittedId));
    }

    const withExisting = generateMermaidReport(graph, {
      maxNodes: 6,
      cycleNodeIds: options.cycleNodeIds,
    });
    expect(withExisting.renderedNodes).toBe(6);
    expect(withExisting.diagram).toContain(`["${t2Source}"]`);
    expect(withExisting.diagram).toContain(`["${t2Target}"]`);
    expect(withExisting.diagram).not.toContain(expectedNodeId(changedSource));

    const full = generateMermaidReport(graph, {
      maxNodes: 9,
      cycleNodeIds: options.cycleNodeIds,
    });
    expect(full.truncated).toBe(false);
    expect(full.totalActiveNodes).toBe(9);
    expect(full.renderedNodes).toBe(9);
    expect(full.diagram).not.toContain('WARNING: Diagram truncated');
    for (const renderId of [changedSource, changedTarget, changedNode]) {
      expect(full.diagram).toContain(`["${renderId}"]`);
    }
    expect(full.diagram).not.toContain(expectedNodeId(missingCycle));
    expect(full.diagram).not.toContain(expectedNodeId(unrelated));
  });

  it('treats unclassified violations as tier 1 priority', () => {
    const source = 'src/u-source.ts';
    const target = 'src/u-target.ts';
    const added = 'src/a-added.ts';

    const report = generateMermaidReport(
      {
        nodes: [node(source), node(target), node(added, 'added')],
        edges: [
          edge(source, target, {
            isViolation: true,
            violatedRules: ['Unclassified violation'],
          }),
        ],
      },
      { maxNodes: 2 },
    );

    expect(report.truncated).toBe(true);
    expect(report.totalActiveNodes).toBe(3);
    expect(report.renderedNodes).toBe(2);
    expect(report.diagram).toContain(`    ${expectedNodeId(source)}["${source}"]:::violation`);
    expect(report.diagram).toContain(`    ${expectedNodeId(target)}["${target}"]:::unchanged`);
    expect(report.diagram).not.toContain(expectedNodeId(added));
  });

  it('always keeps violating edge endpoints when truncating a 10-node graph to 4 nodes', () => {
    const context = Array.from({ length: 8 }, (_, index) =>
      node(`src/context-${index}.ts`, 'added'),
    );
    const violationSource = 'src/z-violation-source.ts';
    const violationTarget = 'src/z-violation-target.ts';

    const buildReport = (nodes: DiffNode[]): MermaidReport =>
      generateMermaidReport(
        {
          nodes,
          edges: [
            edge(violationSource, violationTarget, {
              isViolation: true,
              violatedRules: ['No UI imports'],
              violationLifecycle: 'new',
            }),
          ],
        },
        { maxNodes: 4 },
      );

    const report = buildReport([
      ...context,
      node(violationSource),
      node(violationTarget),
    ]);

    expect(report.truncated).toBe(true);
    expect(report.totalActiveNodes).toBe(10);
    expect(report.renderedNodes).toBe(4);
    expect(report.diagram).toContain(`["${violationSource}"]:::violation`);
    expect(report.diagram).toContain(`["${violationTarget}"]:::unchanged`);
    expect(report.diagram).toContain(`["src/context-0.ts"]:::added`);
    expect(report.diagram).toContain(`["src/context-1.ts"]:::added`);
    expect(report.diagram).not.toContain(expectedNodeId('src/context-2.ts'));
    expect(report.diagram).toContain(
      `    ${expectedNodeId(violationSource)} -->|"No UI imports"| ${expectedNodeId(violationTarget)}`,
    );

    const reversed = buildReport([
      node(violationTarget),
      node(violationSource),
      ...context.slice().reverse(),
    ]);
    expect(reversed).toEqual(report);
  });

  it('sorts rendered edges by source then target and keeps linkStyle indices stable', () => {
    const a = 'src/a.ts';
    const b = 'src/b.ts';
    const z = 'src/z.ts';

    const graph: DiffGraph = {
      nodes: [node(z, 'added'), node(a, 'added'), node(b, 'added')],
      edges: [
        edge(z, a, { status: 'added' }),
        edge(a, z, { status: 'removed' }),
        edge(a, b, {
          status: 'added',
          isViolation: true,
          violatedRules: ['Rule'],
        }),
      ],
    };

    const report = generateMermaidReport(graph);
    const diagram = report.diagram;

    const violationIndex = diagram.indexOf(
      `${expectedNodeId(a)} -->|"Rule"| ${expectedNodeId(b)}`,
    );
    const removedIndex = diagram.indexOf(
      `${expectedNodeId(a)} -.-> ${expectedNodeId(z)}`,
    );
    const addedIndex = diagram.indexOf(
      `${expectedNodeId(z)} --> ${expectedNodeId(a)}`,
    );

    expect(violationIndex).toBeGreaterThan(-1);
    expect(removedIndex).toBeGreaterThan(violationIndex);
    expect(addedIndex).toBeGreaterThan(removedIndex);

    expect(diagram).toContain(
      '    linkStyle 0 stroke:#cf222e,stroke-width:3px,color:#cf222e',
    );
    expect(diagram).toContain(
      '    linkStyle 1 stroke:#cf222e,stroke-width:2px,stroke-dasharray: 5 5',
    );
    expect(diagram).toContain(
      '    linkStyle 2 stroke:#2ea043,stroke-width:2px',
    );

    const scrambled = generateMermaidReport({
      nodes: [graph.nodes[1], graph.nodes[2], graph.nodes[0]],
      edges: [graph.edges[2], graph.edges[0], graph.edges[1]],
    });
    expect(scrambled).toEqual(report);
  });

  it('clamps maxNodes and renders zero nodes at zero', () => {
    const graph: DiffGraph = {
      nodes: [
        node('src/a.ts', 'added'),
        node('src/b.ts', 'added'),
        node('src/c.ts', 'added'),
      ],
      edges: [],
    };

    const fractional = generateMermaidReport(graph, { maxNodes: 2.9 });
    expect(fractional.truncated).toBe(true);
    expect(fractional.totalActiveNodes).toBe(3);
    expect(fractional.renderedNodes).toBe(2);
    expect(fractional.diagram).toContain(
      '    %% WARNING: Diagram truncated from 3 to 2 nodes',
    );
    expect(fractional.diagram).toContain(`["src/a.ts"]`);
    expect(fractional.diagram).toContain(`["src/b.ts"]`);
    expect(fractional.diagram).not.toContain(expectedNodeId('src/c.ts'));

    const negative = generateMermaidReport(graph, { maxNodes: -5 });
    expect(negative.truncated).toBe(true);
    expect(negative.totalActiveNodes).toBe(3);
    expect(negative.renderedNodes).toBe(0);
    expect(negative.diagram).toContain(
      '    %% WARNING: Diagram truncated from 3 to 0 nodes',
    );
    expect(negative.diagram).not.toContain(expectedNodeId('src/a.ts'));

    const zero = generateMermaidReport(graph, { maxNodes: 0 });
    expect(zero.diagram).toBe(negative.diagram);
  });

  it('defaults maxNodes to 100', () => {
    const nodes = Array.from({ length: 101 }, (_, index) =>
      node(`src/file-${String(index).padStart(3, '0')}.ts`, 'added'),
    );

    const report = generateMermaidReport({ nodes, edges: [] });

    expect(report.truncated).toBe(true);
    expect(report.totalActiveNodes).toBe(101);
    expect(report.renderedNodes).toBe(100);
    expect(report.diagram).toContain(
      '    %% WARNING: Diagram truncated from 101 to 100 nodes',
    );
    expect(report.diagram).not.toContain(expectedNodeId('src/file-100.ts'));
  });
});

describe('generateMermaid', () => {
  it('remains backward-compatible by delegating to generateMermaidReport', () => {
    const graph: DiffGraph = {
      nodes: [
        node('src/a.ts', 'added'),
        node('src/b.ts', 'added'),
        node('src/c.ts', 'added'),
      ],
      edges: [edge('src/a.ts', 'src/b.ts', { status: 'added' })],
    };

    expect(generateMermaid(graph)).toBe(generateMermaidReport(graph).diagram);
    expect(generateMermaid(graph, 2)).toBe(
      generateMermaidReport(graph, { maxNodes: 2 }).diagram,
    );
    expect(generateMermaid(graph, 2)).not.toBe(generateMermaid(graph));
  });
});
