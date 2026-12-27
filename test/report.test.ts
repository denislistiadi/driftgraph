import { describe, expect, it } from 'vitest';
import type { CycleDiff, CycleGroup } from '../src/cycles';
import type { ClassifiedViolation, ViolationDiff } from '../src/differ';
import type { MermaidReport } from '../src/mermaid';
import {
  buildAnnotationPlan,
  buildCommentBody,
  COMMENT_MARKER,
  evaluateGateDecision,
} from '../src/report';
import type { AnnotationPlanInput, BuildCommentInput } from '../src/report';

function makeViolation(
  lifecycle: 'new' | 'existing',
  source: string,
  target: string,
  ruleName: string,
  line?: number,
): ClassifiedViolation {
  return {
    ruleName,
    lifecycle,
    edge: line === undefined
      ? { source, target }
      : { source, target, loc: { line, column: 1 } },
  };
}

function makeViolationDiff(overrides: Partial<ViolationDiff> = {}): ViolationDiff {
  const newViolations = overrides.newViolations ?? [];
  const existingViolations = overrides.existingViolations ?? [];
  const resolvedViolations = overrides.resolvedViolations ?? [];

  return {
    newViolations,
    existingViolations,
    resolvedViolations,
    allHeadViolations: overrides.allHeadViolations ?? [...newViolations, ...existingViolations],
  };
}

function makeCycle(path: string[]): CycleGroup {
  const nodes = Array.from(new Set(path.slice(0, -1))).sort();
  return {
    id: nodes.join('::'),
    nodes,
    path,
  };
}

function makeCycleDiff(overrides: Partial<CycleDiff> = {}): CycleDiff {
  return {
    newCycles: overrides.newCycles ?? [],
    existingCycles: overrides.existingCycles ?? [],
    resolvedCycles: overrides.resolvedCycles ?? [],
  };
}

function makeMermaidReport(overrides: Partial<MermaidReport> = {}): MermaidReport {
  return {
    diagram: 'graph TD\n    n_a["src/a.ts"]',
    truncated: false,
    totalActiveNodes: 1,
    renderedNodes: 1,
    ...overrides,
  };
}

function makeComment(overrides: Partial<BuildCommentInput> = {}): string {
  return buildCommentBody({
    mermaidReport: makeMermaidReport(),
    violationDiff: makeViolationDiff(),
    cycleDiff: makeCycleDiff(),
    detectCycles: true,
    ...overrides,
  });
}

function makeAnnotationPlan(overrides: Partial<AnnotationPlanInput> = {}) {
  return buildAnnotationPlan({
    failOn: 'all',
    detectCycles: true,
    failOnCycles: 'none',
    violationDiff: makeViolationDiff(),
    cycleDiff: makeCycleDiff(),
    ...overrides,
  });
}

const FAIL_ON_MODES = ['all', 'new', 'none'] as const;
const FAIL_ON_CYCLES_MODES = ['none', 'new', 'all'] as const;

describe('evaluateGateDecision', () => {
  const matrixCases = FAIL_ON_MODES.flatMap(failOn =>
    [false, true].flatMap(ratchet =>
      FAIL_ON_CYCLES_MODES.map(failOnCycles => ({
        failOn,
        ratchet,
        failOnCycles,
        expected: failOn !== 'none' || ratchet || failOnCycles !== 'none',
      })),
    ),
  );

  it.each(matrixCases)(
    'fail-on=$failOn ratchet=$ratchet fail-on-cycles=$failOnCycles fails=$expected',
    ({ failOn, ratchet, failOnCycles, expected }) => {
      const decision = evaluateGateDecision({
        failOn,
        ratchet,
        failOnCycles,
        detectCycles: true,
        baseViolationCount: 1,
        newViolationCount: 1,
        existingViolationCount: 1,
        newCycleCount: 1,
        existingCycleCount: 1,
      });

      expect(decision.shouldFail).toBe(expected);
      expect(decision.reasons.length > 0).toBe(expected);
    },
  );

  it('does not fail under fail-on "new" when only existing violations remain', () => {
    const decision = evaluateGateDecision({
      failOn: 'new',
      ratchet: false,
      failOnCycles: 'none',
      detectCycles: true,
      baseViolationCount: 2,
      newViolationCount: 0,
      existingViolationCount: 2,
      newCycleCount: 0,
      existingCycleCount: 0,
    });

    expect(decision).toEqual({ shouldFail: false, reasons: [] });
  });

  it('fails under fail-on "all" when only existing violations remain', () => {
    const decision = evaluateGateDecision({
      failOn: 'all',
      ratchet: false,
      failOnCycles: 'none',
      detectCycles: true,
      baseViolationCount: 1,
      newViolationCount: 0,
      existingViolationCount: 1,
      newCycleCount: 0,
      existingCycleCount: 0,
    });

    expect(decision.shouldFail).toBe(true);
    expect(decision.reasons.join(' ')).toMatch(/fail-on "all"/);
  });

  it('does not fail under fail-on "none" without ratchet or cycle gating', () => {
    const decision = evaluateGateDecision({
      failOn: 'none',
      ratchet: false,
      failOnCycles: 'none',
      detectCycles: true,
      baseViolationCount: 0,
      newViolationCount: 3,
      existingViolationCount: 2,
      newCycleCount: 1,
      existingCycleCount: 1,
    });

    expect(decision).toEqual({ shouldFail: false, reasons: [] });
  });

  it('ratchet fails only when total head violations exceed the base count', () => {
    const equal = evaluateGateDecision({
      failOn: 'none',
      ratchet: true,
      failOnCycles: 'none',
      detectCycles: true,
      baseViolationCount: 2,
      newViolationCount: 1,
      existingViolationCount: 1,
      newCycleCount: 0,
      existingCycleCount: 0,
    });
    const lower = evaluateGateDecision({
      failOn: 'none',
      ratchet: true,
      failOnCycles: 'none',
      detectCycles: true,
      baseViolationCount: 3,
      newViolationCount: 1,
      existingViolationCount: 1,
      newCycleCount: 0,
      existingCycleCount: 0,
    });
    const higher = evaluateGateDecision({
      failOn: 'none',
      ratchet: true,
      failOnCycles: 'none',
      detectCycles: true,
      baseViolationCount: 1,
      newViolationCount: 1,
      existingViolationCount: 1,
      newCycleCount: 0,
      existingCycleCount: 0,
    });

    expect(equal.shouldFail).toBe(false);
    expect(lower.shouldFail).toBe(false);
    expect(higher.shouldFail).toBe(true);
    expect(higher.reasons.join(' ')).toMatch(/ratchet/i);
  });

  it('fail-on-cycles "new" fails only when new cycles exist', () => {
    const existingOnly = evaluateGateDecision({
      failOn: 'none',
      ratchet: false,
      failOnCycles: 'new',
      detectCycles: true,
      baseViolationCount: 0,
      newViolationCount: 0,
      existingViolationCount: 0,
      newCycleCount: 0,
      existingCycleCount: 2,
    });
    const hasNew = evaluateGateDecision({
      failOn: 'none',
      ratchet: false,
      failOnCycles: 'new',
      detectCycles: true,
      baseViolationCount: 0,
      newViolationCount: 0,
      existingViolationCount: 0,
      newCycleCount: 1,
      existingCycleCount: 0,
    });

    expect(existingOnly.shouldFail).toBe(false);
    expect(hasNew.shouldFail).toBe(true);
    expect(hasNew.reasons.join(' ')).toMatch(/fail-on-cycles "new"/);
  });

  it('fail-on-cycles "all" fails on existing cycles as well', () => {
    const decision = evaluateGateDecision({
      failOn: 'none',
      ratchet: false,
      failOnCycles: 'all',
      detectCycles: true,
      baseViolationCount: 0,
      newViolationCount: 0,
      existingViolationCount: 0,
      newCycleCount: 0,
      existingCycleCount: 1,
    });

    expect(decision.shouldFail).toBe(true);
    expect(decision.reasons.join(' ')).toMatch(/fail-on-cycles "all"/);
  });

  it('ignores cycle gating when cycle detection is disabled', () => {
    const decision = evaluateGateDecision({
      failOn: 'none',
      ratchet: false,
      failOnCycles: 'all',
      detectCycles: false,
      baseViolationCount: 0,
      newViolationCount: 0,
      existingViolationCount: 0,
      newCycleCount: 2,
      existingCycleCount: 2,
    });

    expect(decision).toEqual({ shouldFail: false, reasons: [] });
  });

  it('reports every failing condition deterministically', () => {
    const decision = evaluateGateDecision({
      failOn: 'all',
      ratchet: true,
      failOnCycles: 'all',
      detectCycles: true,
      baseViolationCount: 0,
      newViolationCount: 1,
      existingViolationCount: 1,
      newCycleCount: 1,
      existingCycleCount: 0,
    });

    expect(decision.shouldFail).toBe(true);
    expect(decision.reasons).toHaveLength(3);
    expect(decision.reasons[0]).toMatch(/fail-on "all"/);
    expect(decision.reasons[1]).toMatch(/ratchet/);
    expect(decision.reasons[2]).toMatch(/fail-on-cycles "all"/);
  });
});

describe('buildCommentBody', () => {
  it('preserves the marker, mermaid diagram, summary table, and footer', () => {
    const body = makeComment();

    expect(body.startsWith(`${COMMENT_MARKER}\n`)).toBe(true);
    expect(body).toContain('## Driftgraph Architecture Report');
    expect(body).toContain('```mermaid\ngraph TD');
    expect(body).toContain('| New Violations | Existing Violations | Resolved Violations | New Cycles |');
    expect(body).toContain('| 0 | 0 | 0 | 0 |');
    expect(body).toContain('### New Violations (0)');
    expect(body).toContain('_No new architecture violations detected._');
    expect(body).toContain('### New Circular Dependencies (0)');
    expect(body).toContain('_No new circular dependencies detected._');
    expect(body).toContain('*Generated by [Driftgraph](https://github.com/denislistiadi/driftgraph).*');
  });

  it('lists new violations with line numbers and falls back when loc is missing', () => {
    const body = makeComment({
      violationDiff: makeViolationDiff({
        newViolations: [
          makeViolation('new', 'src/new.ts', 'src/target.ts', 'No UI imports', 12),
          makeViolation('new', 'src/no-loc.ts', 'src/target.ts', 'No UI imports'),
        ],
        existingViolations: [
          makeViolation('existing', 'src/existing.ts', 'src/target.ts', 'No UI imports', 7),
        ],
        resolvedViolations: [
          { ruleName: 'Old rule', edge: { source: 'src/resolved.ts', target: 'src/target.ts' } },
        ],
      }),
    });

    expect(body).toContain('| 2 | 1 | 1 | 0 |');
    expect(body).toContain('- `src/new.ts:12` -> `src/target.ts` (No UI imports)');
    expect(body).toContain('- `src/no-loc.ts` -> `src/target.ts` (No UI imports)');
    expect(body).not.toContain('src/no-loc.ts:');
    expect(body).toContain(
      '<details>\n' +
      '<summary>Existing Violations (1)</summary>\n\n' +
      '- `src/existing.ts:7` -> `src/target.ts` (No UI imports)\n\n' +
      '</details>',
    );
  });

  it('lists new cycles directly and nests existing cycles in details', () => {
    const body = makeComment({
      cycleDiff: makeCycleDiff({
        newCycles: [makeCycle(['src/a.ts', 'src/b.ts', 'src/a.ts'])],
        existingCycles: [makeCycle(['src/legacy-a.ts', 'src/legacy-b.ts', 'src/legacy-a.ts'])],
      }),
    });

    expect(body).toContain('| 0 | 0 | 0 | 1 |');
    expect(body).toContain('### New Circular Dependencies (1)');
    expect(body).toContain('- `src/a.ts -> src/b.ts -> src/a.ts`');
    expect(body).toContain(
      '<details>\n' +
      '<summary>Existing Circular Dependencies (1)</summary>\n\n' +
      '- `src/legacy-a.ts -> src/legacy-b.ts -> src/legacy-a.ts`\n\n' +
      '</details>',
    );
  });

  it('shows Disabled in the summary and omits cycle sections when cycle detection is off', () => {
    const body = makeComment({
      detectCycles: false,
      cycleDiff: makeCycleDiff({
        newCycles: [makeCycle(['src/a.ts', 'src/b.ts', 'src/a.ts'])],
        existingCycles: [makeCycle(['src/legacy-a.ts', 'src/legacy-b.ts', 'src/legacy-a.ts'])],
      }),
    });

    expect(body).toContain('| 0 | 0 | 0 | Disabled |');
    expect(body).not.toContain('Circular Dependencies');
    expect(body).not.toContain('src/a.ts -> src/b.ts -> src/a.ts');
    expect(body).not.toContain('src/legacy-a.ts -> src/legacy-b.ts -> src/legacy-a.ts');
  });

  it('shows a truncation notice only when the Mermaid report was truncated', () => {
    const truncated = makeComment({
      mermaidReport: makeMermaidReport({
        truncated: true,
        renderedNodes: 12,
        totalActiveNodes: 40,
      }),
    });
    const notTruncated = makeComment();

    expect(truncated).toContain('Showing 12 of 40 affected files (prioritizing violations).');
    expect(notTruncated).not.toContain('Showing 12 of 40');
    expect(notTruncated).not.toContain('affected files (prioritizing violations)');
  });

  it('caps long lists at 20 items per section with an overflow marker', () => {
    const newViolations = Array.from({ length: 25 }, (_, index) =>
      makeViolation(
        'new',
        `src/new-violation-${index}.ts`,
        `src/target-${index}.ts`,
        'Rule',
        index + 1,
      ),
    );
    const existingViolations = Array.from({ length: 23 }, (_, index) =>
      makeViolation(
        'existing',
        `src/existing-violation-${index}.ts`,
        `src/target-${index}.ts`,
        'Rule',
        index + 1,
      ),
    );
    const newCycles = Array.from({ length: 22 }, (_, index) =>
      makeCycle([
        `src/new-cycle-${index}.ts`,
        `src/new-cycle-target-${index}.ts`,
        `src/new-cycle-${index}.ts`,
      ]),
    );
    const existingCycles = Array.from({ length: 21 }, (_, index) =>
      makeCycle([
        `src/existing-cycle-${index}.ts`,
        `src/existing-cycle-target-${index}.ts`,
        `src/existing-cycle-${index}.ts`,
      ]),
    );

    const body = makeComment({
      violationDiff: makeViolationDiff({ newViolations, existingViolations }),
      cycleDiff: makeCycleDiff({ newCycles, existingCycles }),
    });

    expect(body).toContain('### New Violations (25)');
    expect(body).toContain('<summary>Existing Violations (23)</summary>');
    expect(body).toContain('### New Circular Dependencies (22)');
    expect(body).toContain('<summary>Existing Circular Dependencies (21)</summary>');

    expect((body.match(/^- `src\/new-violation-/gm) ?? []).length).toBe(20);
    expect((body.match(/^- `src\/existing-violation-/gm) ?? []).length).toBe(20);
    expect((body.match(/^- `src\/new-cycle-/gm) ?? []).length).toBe(20);
    expect((body.match(/^- `src\/existing-cycle-/gm) ?? []).length).toBe(20);

    expect(body).not.toContain('src/new-violation-20.ts');
    expect(body).not.toContain('src/existing-violation-20.ts');
    expect(body).not.toContain('src/new-cycle-20.ts');
    expect(body).not.toContain('src/existing-cycle-20.ts');

    expect(body).toContain('- ...and 5 more');
    expect(body).toContain('- ...and 3 more');
    expect(body).toContain('- ...and 2 more');
    expect(body).toContain('- ...and 1 more');
    expect(body.length).toBeLessThan(65536);
  });

  it('allows overriding the per-section item limit', () => {
    const body = makeComment({
      maxItemsPerSection: 2,
      violationDiff: makeViolationDiff({
        newViolations: Array.from({ length: 4 }, (_, index) =>
          makeViolation('new', `src/v-${index}.ts`, 'src/target.ts', 'Rule', index + 1),
        ),
      }),
    });

    expect(body).toContain('- `src/v-0.ts:1` -> `src/target.ts` (Rule)');
    expect(body).toContain('- `src/v-1.ts:2` -> `src/target.ts` (Rule)');
    expect(body).not.toContain('src/v-2.ts');
    expect(body).toContain('- ...and 2 more');
  });
});

describe('buildAnnotationPlan', () => {
  it('uses exact line numbers and falls back to line 1 when loc is missing', () => {
    const plan = makeAnnotationPlan({
      failOn: 'all',
      violationDiff: makeViolationDiff({
        newViolations: [
          makeViolation('new', 'src/new.ts', 'src/target.ts', 'New rule', 42),
        ],
        existingViolations: [
          makeViolation('existing', 'src/existing.ts', 'src/target.ts', 'Old rule', 7),
          makeViolation('existing', 'src/no-loc.ts', 'src/target.ts', 'Old rule'),
        ],
      }),
    });

    expect(plan.annotations).toEqual([
      {
        level: 'error',
        message: '[New rule] src/new.ts -> src/target.ts',
        title: 'Driftgraph architecture violation',
        file: 'src/new.ts',
        startLine: 42,
        endLine: 42,
      },
      {
        level: 'error',
        message: '[Old rule] src/existing.ts -> src/target.ts',
        title: 'Driftgraph architecture violation',
        file: 'src/existing.ts',
        startLine: 7,
        endLine: 7,
      },
      {
        level: 'error',
        message: '[Old rule] src/no-loc.ts -> src/target.ts',
        title: 'Driftgraph architecture violation',
        file: 'src/no-loc.ts',
        startLine: 1,
        endLine: 1,
      },
    ]);
    expect(plan.notices).toEqual([]);
  });

  it('annotates new violations as errors and summarizes existing ones under fail-on "new"', () => {
    const plan = makeAnnotationPlan({
      failOn: 'new',
      violationDiff: makeViolationDiff({
        newViolations: [
          makeViolation('new', 'src/new.ts', 'src/target.ts', 'New rule', 10),
        ],
        existingViolations: [
          makeViolation('existing', 'src/old-1.ts', 'src/target.ts', 'Old rule', 4),
          makeViolation('existing', 'src/old-2.ts', 'src/target.ts', 'Old rule', 5),
        ],
      }),
    });

    expect(plan.annotations).toHaveLength(1);
    expect(plan.annotations[0]).toMatchObject({
      level: 'error',
      file: 'src/new.ts',
      startLine: 10,
      endLine: 10,
    });
    expect(plan.notices).toHaveLength(1);
    expect(plan.notices[0].level).toBe('warning');
    expect(plan.notices[0].message).toMatch(/2 existing architecture violation/);
    expect(plan.notices[0].message).toMatch(/fail-on is set to "new"/);
  });

  it('emits the existing-violations summary even when there are no new violations', () => {
    const plan = makeAnnotationPlan({
      failOn: 'new',
      violationDiff: makeViolationDiff({
        existingViolations: [
          makeViolation('existing', 'src/old.ts', 'src/target.ts', 'Old rule', 4),
        ],
      }),
    });

    expect(plan.annotations).toEqual([]);
    expect(plan.notices).toHaveLength(1);
    expect(plan.notices[0].level).toBe('warning');
  });

  it('emits warnings for violations under fail-on "none"', () => {
    const plan = makeAnnotationPlan({
      failOn: 'none',
      violationDiff: makeViolationDiff({
        newViolations: [
          makeViolation('new', 'src/new.ts', 'src/target.ts', 'New rule', 9),
        ],
        existingViolations: [
          makeViolation('existing', 'src/old.ts', 'src/target.ts', 'Old rule', 3),
        ],
      }),
    });

    expect(plan.annotations).toHaveLength(2);
    expect(plan.annotations.every(annotation => annotation.level === 'warning')).toBe(true);
    expect(plan.notices).toEqual([]);
  });

  it('prioritizes new violations and caps annotations at 20 under fail-on "all"', () => {
    const newViolations = Array.from({ length: 10 }, (_, index) =>
      makeViolation('new', `src/new-${index}.ts`, 'src/target.ts', 'New rule', index + 1),
    );
    const existingViolations = Array.from({ length: 15 }, (_, index) =>
      makeViolation('existing', `src/existing-${index}.ts`, 'src/target.ts', 'Old rule', index + 1),
    );

    const plan = makeAnnotationPlan({
      failOn: 'all',
      violationDiff: makeViolationDiff({ newViolations, existingViolations }),
    });

    expect(plan.annotations).toHaveLength(20);
    expect(plan.annotations.every(annotation => annotation.level === 'error')).toBe(true);
    expect(plan.annotations[0].file).toBe('src/new-0.ts');
    expect(plan.annotations[9].file).toBe('src/new-9.ts');
    expect(plan.annotations[10].file).toBe('src/existing-0.ts');
    expect(plan.annotations[19].file).toBe('src/existing-9.ts');
    expect(plan.notices).toHaveLength(1);
    expect(plan.notices[0].level).toBe('warning');
    expect(plan.notices[0].message).toMatch(/Showing the first 20 architecture violations as annotations/);
    expect(plan.notices[0].message).toMatch(/5 more/);
  });

  it('annotates failing new cycles as errors pointing at the cycle start file', () => {
    const plan = makeAnnotationPlan({
      failOn: 'none',
      failOnCycles: 'new',
      detectCycles: true,
      cycleDiff: makeCycleDiff({
        newCycles: [makeCycle(['src/a.ts', 'src/b.ts', 'src/a.ts'])],
        existingCycles: [makeCycle(['src/legacy-a.ts', 'src/legacy-b.ts', 'src/legacy-a.ts'])],
      }),
    });

    expect(plan.annotations).toEqual([
      {
        level: 'error',
        message: 'Circular dependency detected: src/a.ts -> src/b.ts -> src/a.ts',
        title: 'Driftgraph circular dependency',
        file: 'src/a.ts',
        startLine: 1,
        endLine: 1,
      },
    ]);
  });

  it('annotates new and existing failing cycles as errors under fail-on-cycles "all"', () => {
    const plan = makeAnnotationPlan({
      failOn: 'none',
      failOnCycles: 'all',
      detectCycles: true,
      cycleDiff: makeCycleDiff({
        newCycles: [makeCycle(['src/a.ts', 'src/b.ts', 'src/a.ts'])],
        existingCycles: [makeCycle(['src/legacy-a.ts', 'src/legacy-b.ts', 'src/legacy-a.ts'])],
      }),
    });

    expect(plan.annotations).toHaveLength(2);
    expect(plan.annotations.map(annotation => annotation.file)).toEqual([
      'src/a.ts',
      'src/legacy-a.ts',
    ]);
    expect(plan.annotations.every(annotation =>
      annotation.level === 'error' &&
      annotation.startLine === 1 &&
      annotation.endLine === 1 &&
      annotation.title === 'Driftgraph circular dependency'
    )).toBe(true);
  });

  it('does not annotate cycles when cycle detection is off or fail-on-cycles is "none"', () => {
    const cycleDiff = makeCycleDiff({
      newCycles: [makeCycle(['src/a.ts', 'src/b.ts', 'src/a.ts'])],
      existingCycles: [makeCycle(['src/legacy-a.ts', 'src/legacy-b.ts', 'src/legacy-a.ts'])],
    });

    const detectionOff = makeAnnotationPlan({
      failOn: 'none',
      failOnCycles: 'all',
      detectCycles: false,
      cycleDiff,
    });
    const gatingOff = makeAnnotationPlan({
      failOn: 'none',
      failOnCycles: 'none',
      detectCycles: true,
      cycleDiff,
    });

    expect(detectionOff.annotations).toEqual([]);
    expect(gatingOff.annotations).toEqual([]);
  });

  it('keeps cycle annotations within the shared MAX_ANNOTATIONS cap', () => {
    const newViolations = Array.from({ length: 18 }, (_, index) =>
      makeViolation('new', `src/new-${index}.ts`, 'src/target.ts', 'New rule', index + 1),
    );
    const newCycles = Array.from({ length: 4 }, (_, index) =>
      makeCycle([
        `src/cycle-${index}.ts`,
        `src/cycle-target-${index}.ts`,
        `src/cycle-${index}.ts`,
      ]),
    );

    const plan = makeAnnotationPlan({
      failOn: 'all',
      failOnCycles: 'new',
      detectCycles: true,
      violationDiff: makeViolationDiff({ newViolations }),
      cycleDiff: makeCycleDiff({ newCycles }),
    });

    expect(plan.annotations).toHaveLength(20);
    expect(
      plan.annotations.filter(annotation => annotation.title === 'Driftgraph circular dependency'),
    ).toHaveLength(2);
    expect(plan.notices).toHaveLength(1);
    expect(plan.notices[0].message).toMatch(/Showing the first 20 annotations/);
    expect(plan.notices[0].message).toMatch(/2 more/);
  });
});
