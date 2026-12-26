import { describe, expect, it } from 'vitest';
import { diffGraphs, diffViolations } from '../src/differ';
import { Graph } from '../src/scanner';
import { RuleViolation } from '../src/rules';

const base: Graph = {
  nodes: [{ id: 'src/a.ts' }, { id: 'src/removed.ts' }],
  edges: [
    { source: 'src/a.ts', target: 'src/removed.ts' },
  ],
};

const head: Graph = {
  nodes: [{ id: 'src/a.ts' }, { id: 'src/added.ts' }],
  edges: [
    { source: 'src/a.ts', target: 'src/added.ts' },
  ],
};

describe('diffGraphs', () => {
  it('marks added, removed, and unchanged nodes and edges', () => {
    const diff = diffGraphs(base, head);

    expect(diff.nodes).toEqual([
      { id: 'src/a.ts', status: 'unchanged' },
      { id: 'src/added.ts', status: 'added' },
      { id: 'src/removed.ts', status: 'removed' },
    ]);
    expect(diff.edges).toEqual([
      { source: 'src/a.ts', target: 'src/added.ts', status: 'added' },
      { source: 'src/a.ts', target: 'src/removed.ts', status: 'removed' },
    ]);
  });

  it('marks violating edges', () => {
    const diff = diffGraphs(base, head, [
      {
        ruleName: 'No UI imports',
        edge: { source: 'src/a.ts', target: 'src/added.ts' },
      },
    ]);

    expect(diff.edges[0]).toEqual({
      source: 'src/a.ts',
      target: 'src/added.ts',
      status: 'added',
      isViolation: true,
      violatedRules: ['No UI imports'],
    });
  });

  it('sets violationLifecycle for classified violations', () => {
    const newDiff = diffGraphs(base, head, [
      {
        ruleName: 'No UI imports',
        edge: { source: 'src/a.ts', target: 'src/added.ts' },
        lifecycle: 'new',
      },
    ]);
    expect(newDiff.edges[0].violationLifecycle).toBe('new');

    const existingDiff = diffGraphs(base, head, [
      {
        ruleName: 'No UI imports',
        edge: { source: 'src/a.ts', target: 'src/added.ts' },
        lifecycle: 'existing',
      },
    ]);
    expect(existingDiff.edges[0].violationLifecycle).toBe('existing');
  });

  it('prefers new lifecycle when an edge has both new and existing violations', () => {
    const diff = diffGraphs(base, head, [
      {
        ruleName: 'No UI imports',
        edge: { source: 'src/a.ts', target: 'src/added.ts' },
        lifecycle: 'existing',
      },
      {
        ruleName: 'No domain imports',
        edge: { source: 'src/a.ts', target: 'src/added.ts' },
        lifecycle: 'new',
      },
    ]);

    expect(diff.edges[0].violationLifecycle).toBe('new');
    expect(diff.edges[0].violatedRules).toEqual(['No UI imports', 'No domain imports']);
  });
});

describe('diffViolations', () => {
  it('classifies new, existing, and resolved violations while ignoring line shifts', () => {
    const baseViolations: RuleViolation[] = [
      {
        ruleName: 'No UI imports',
        edge: { source: 'src/a.ts', target: 'src/ui/button.ts', loc: { line: 1, column: 1 } },
      },
      {
        ruleName: 'No infra imports',
        edge: { source: 'src/b.ts', target: 'src/infra/db.ts', loc: { line: 5, column: 1 } },
      },
    ];
    const headViolations: RuleViolation[] = [
      {
        ruleName: 'No UI imports',
        edge: { source: 'src/a.ts', target: 'src/ui/button.ts', loc: { line: 12, column: 3 } },
      },
      {
        ruleName: 'No domain imports',
        edge: { source: 'src/c.ts', target: 'src/domain/model.ts', loc: { line: 2, column: 1 } },
      },
    ];

    const diff = diffViolations(baseViolations, headViolations);

    expect(diff.newViolations).toEqual([
      {
        ruleName: 'No domain imports',
        edge: { source: 'src/c.ts', target: 'src/domain/model.ts', loc: { line: 2, column: 1 } },
        lifecycle: 'new',
      },
    ]);
    expect(diff.existingViolations).toEqual([
      {
        ruleName: 'No UI imports',
        edge: { source: 'src/a.ts', target: 'src/ui/button.ts', loc: { line: 12, column: 3 } },
        lifecycle: 'existing',
      },
    ]);
    expect(diff.resolvedViolations).toEqual([
      {
        ruleName: 'No infra imports',
        edge: { source: 'src/b.ts', target: 'src/infra/db.ts', loc: { line: 5, column: 1 } },
      },
    ]);
    expect(diff.allHeadViolations).toEqual([
      {
        ruleName: 'No UI imports',
        edge: { source: 'src/a.ts', target: 'src/ui/button.ts', loc: { line: 12, column: 3 } },
        lifecycle: 'existing',
      },
      {
        ruleName: 'No domain imports',
        edge: { source: 'src/c.ts', target: 'src/domain/model.ts', loc: { line: 2, column: 1 } },
        lifecycle: 'new',
      },
    ]);
  });

  it('sorts results deterministically by source, target, then rule name', () => {
    const headViolations: RuleViolation[] = [
      { ruleName: 'Rule B', edge: { source: 'src/b.ts', target: 'src/z.ts' } },
      { ruleName: 'Rule Z', edge: { source: 'src/a.ts', target: 'src/y.ts' } },
      { ruleName: 'Rule A', edge: { source: 'src/a.ts', target: 'src/y.ts' } },
      { ruleName: 'Rule A', edge: { source: 'src/a.ts', target: 'src/x.ts' } },
    ];

    const diff = diffViolations([], headViolations);

    expect(
      diff.newViolations.map(v => `${v.edge.source}->${v.edge.target}:${v.ruleName}`),
    ).toEqual([
      'src/a.ts->src/x.ts:Rule A',
      'src/a.ts->src/y.ts:Rule A',
      'src/a.ts->src/y.ts:Rule Z',
      'src/b.ts->src/z.ts:Rule B',
    ]);
  });
});
