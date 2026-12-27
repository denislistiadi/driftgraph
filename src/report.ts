import type { FailOnCyclesMode, FailOnMode } from './config';
import type { CycleDiff, CycleGroup } from './cycles';
import type { ViolationDiff } from './differ';
import type { MermaidReport } from './mermaid';
import type { RuleViolation } from './rules';

export const COMMENT_MARKER = '<!-- driftgraph-report -->';
export const MAX_ANNOTATIONS = 20;
export const MAX_SECTION_ITEMS = 20;

export interface GateDecisionInput {
  failOn: FailOnMode;
  ratchet: boolean;
  failOnCycles: FailOnCyclesMode;
  detectCycles: boolean;
  baseViolationCount: number;
  newViolationCount: number;
  existingViolationCount: number;
  newCycleCount: number;
  existingCycleCount: number;
}

export interface GateDecision {
  shouldFail: boolean;
  reasons: string[];
}

/**
 * Evaluates all gating conditions and returns a deterministic failure decision.
 */
export function evaluateGateDecision(input: GateDecisionInput): GateDecision {
  const reasons: string[] = [];
  const totalHeadViolations = input.newViolationCount + input.existingViolationCount;
  const totalCycles = input.newCycleCount + input.existingCycleCount;

  if (input.failOn === 'all' && totalHeadViolations > 0) {
    reasons.push(`fail-on "all": ${totalHeadViolations} architecture violation(s) found.`);
  }

  if (input.failOn === 'new' && input.newViolationCount > 0) {
    reasons.push(`fail-on "new": ${input.newViolationCount} new architecture violation(s) found.`);
  }

  if (input.ratchet && totalHeadViolations > input.baseViolationCount) {
    reasons.push(
      `ratchet: architecture violations increased from ${input.baseViolationCount} to ${totalHeadViolations}.`,
    );
  }

  if (input.detectCycles && input.failOnCycles === 'all' && totalCycles > 0) {
    reasons.push(`fail-on-cycles "all": ${totalCycles} circular dependency cycle(s) found.`);
  }

  if (input.detectCycles && input.failOnCycles === 'new' && input.newCycleCount > 0) {
    reasons.push(`fail-on-cycles "new": ${input.newCycleCount} new circular dependency cycle(s) found.`);
  }

  return {
    shouldFail: reasons.length > 0,
    reasons,
  };
}

export interface BuildCommentInput {
  mermaidReport: MermaidReport;
  violationDiff: ViolationDiff;
  cycleDiff: CycleDiff;
  detectCycles: boolean;
  maxItemsPerSection?: number;
}

function normalizeLimit(value: number): number {
  if (!Number.isFinite(value)) {
    return MAX_SECTION_ITEMS;
  }
  return Math.max(0, Math.floor(value));
}

function formatViolation(violation: RuleViolation): string {
  const line = violation.edge.loc?.line;
  const location = line !== undefined ? `${violation.edge.source}:${line}` : violation.edge.source;
  return `- \`${location}\` -> \`${violation.edge.target}\` (${violation.ruleName})`;
}

function formatCycle(cycle: CycleGroup): string {
  return `- \`${cycle.path.join(' -> ')}\``;
}

function capItems(lines: string[], limit: number): string[] {
  const capped = lines.slice(0, limit);
  if (lines.length > limit) {
    capped.push(`- ...and ${lines.length - limit} more`);
  }
  return capped;
}

function renderDetails(summary: string, bodyLines: string[]): string {
  return [
    '<details>',
    `<summary>${summary}</summary>`,
    '',
    ...bodyLines,
    '',
    '</details>',
  ].join('\n');
}

/**
 * Builds the pull request comment Markdown, including summary table,
 * violations, cycle listings, and the Mermaid diagram.
 */
export function buildCommentBody(input: BuildCommentInput): string {
  const { mermaidReport, violationDiff, cycleDiff, detectCycles } = input;
  const limit = normalizeLimit(input.maxItemsPerSection ?? MAX_SECTION_ITEMS);
  const newViolations = violationDiff.newViolations;
  const existingViolations = violationDiff.existingViolations;
  const resolvedViolations = violationDiff.resolvedViolations;
  const newCycles = detectCycles ? cycleDiff.newCycles : [];
  const existingCycles = detectCycles ? cycleDiff.existingCycles : [];

  const summaryTable = [
    '| New Violations | Existing Violations | Resolved Violations | New Cycles |',
    '| --- | --- | --- | --- |',
    `| ${newViolations.length} | ${existingViolations.length} | ${resolvedViolations.length} | ${
      detectCycles ? String(newCycles.length) : 'Disabled'
    } |`,
  ].join('\n');

  const sections: string[] = [];

  const newViolationLines = newViolations.map(formatViolation);
  sections.push(
    [
      `### New Violations (${newViolations.length})`,
      '',
      ...(newViolationLines.length > 0
        ? capItems(newViolationLines, limit)
        : ['_No new architecture violations detected._']),
    ].join('\n'),
  );

  if (existingViolations.length > 0) {
    sections.push(
      renderDetails(
        `Existing Violations (${existingViolations.length})`,
        capItems(existingViolations.map(formatViolation), limit),
      ),
    );
  }

  if (detectCycles) {
    const newCycleLines = newCycles.map(formatCycle);
    sections.push(
      [
        `### New Circular Dependencies (${newCycles.length})`,
        '',
        ...(newCycleLines.length > 0
          ? capItems(newCycleLines, limit)
          : ['_No new circular dependencies detected._']),
      ].join('\n'),
    );

    if (existingCycles.length > 0) {
      sections.push(
        renderDetails(
          `Existing Circular Dependencies (${existingCycles.length})`,
          capItems(existingCycles.map(formatCycle), limit),
        ),
      );
    }
  }

  const lines: string[] = [
    COMMENT_MARKER,
    '## Driftgraph Architecture Report',
    '',
    'Here is the visual diff of the architectural changes in this PR:',
    '',
    '```mermaid',
    mermaidReport.diagram,
    '```',
  ];

  if (mermaidReport.truncated) {
    lines.push(
      '',
      `> Showing ${mermaidReport.renderedNodes} of ${mermaidReport.totalActiveNodes} affected files (prioritizing violations).`,
    );
  }

  lines.push(
    '',
    summaryTable,
    '',
    sections.join('\n\n'),
    '',
    '*Generated by [Driftgraph](https://github.com/denislistiadi/driftgraph).*',
  );

  return lines.join('\n');
}

export type AnnotationLevel = 'error' | 'warning';

export interface FileAnnotation {
  level: AnnotationLevel;
  message: string;
  title: string;
  file: string;
  startLine: number;
  endLine: number;
}

export interface AnnotationNotice {
  level: AnnotationLevel;
  message: string;
}

export interface AnnotationPlan {
  annotations: FileAnnotation[];
  notices: AnnotationNotice[];
}

export interface AnnotationPlanInput {
  failOn: FailOnMode;
  detectCycles: boolean;
  failOnCycles: FailOnCyclesMode;
  violationDiff: ViolationDiff;
  cycleDiff: CycleDiff;
  maxAnnotations?: number;
}

function toViolationAnnotation(violation: RuleViolation, level: AnnotationLevel): FileAnnotation {
  const line = violation.edge.loc?.line ?? 1;
  return {
    level,
    message: `[${violation.ruleName}] ${violation.edge.source} -> ${violation.edge.target}`,
    title: 'Driftgraph architecture violation',
    file: violation.edge.source,
    startLine: line,
    endLine: line,
  };
}

function toCycleAnnotation(cycle: CycleGroup): FileAnnotation {
  const pathText = cycle.path.join(' -> ');
  const file = cycle.path[0] ?? cycle.nodes[0] ?? '';
  return {
    level: 'error',
    message: `Circular dependency detected: ${pathText}`,
    title: 'Driftgraph circular dependency',
    file,
    startLine: 1,
    endLine: 1,
  };
}

/**
 * Produces line-accurate workflow annotations and summary notices while
 * respecting the annotation cap and the configured failure thresholds.
 */
export function buildAnnotationPlan(input: AnnotationPlanInput): AnnotationPlan {
  const { failOn, violationDiff } = input;
  const maxAnnotations = normalizeLimit(input.maxAnnotations ?? MAX_ANNOTATIONS);
  const notices: AnnotationNotice[] = [];
  const candidates: FileAnnotation[] = [];

  if (failOn === 'all') {
    const ordered = [...violationDiff.newViolations, ...violationDiff.existingViolations];
    for (const violation of ordered) {
      candidates.push(toViolationAnnotation(violation, 'error'));
    }
  } else if (failOn === 'new') {
    for (const violation of violationDiff.newViolations) {
      candidates.push(toViolationAnnotation(violation, 'error'));
    }

    if (violationDiff.existingViolations.length > 0) {
      notices.push({
        level: 'warning',
        message:
          `${violationDiff.existingViolations.length} existing architecture violation(s) ` +
          'were not annotated because fail-on is set to "new". See the Driftgraph comment for details.',
      });
    }
  } else {
    const ordered = [...violationDiff.newViolations, ...violationDiff.existingViolations];
    for (const violation of ordered) {
      candidates.push(toViolationAnnotation(violation, 'warning'));
    }
  }

  const violationCandidateCount = candidates.length;

  if (input.detectCycles && input.failOnCycles !== 'none') {
    const failingCycles = input.failOnCycles === 'all'
      ? [...input.cycleDiff.newCycles, ...input.cycleDiff.existingCycles]
      : input.cycleDiff.newCycles;

    for (const cycle of failingCycles) {
      candidates.push(toCycleAnnotation(cycle));
    }
  }

  const annotations = candidates.slice(0, maxAnnotations);
  const omitted = candidates.length - annotations.length;

  if (omitted > 0) {
    const hasCycleCandidates = candidates.length > violationCandidateCount;
    notices.push({
      level: 'warning',
      message: hasCycleCandidates
        ? `Showing the first ${maxAnnotations} annotations (architecture violations and circular dependencies). ${omitted} more are listed in the Driftgraph comment when available.`
        : `Showing the first ${maxAnnotations} architecture violations as annotations. ${omitted} more are listed in the Driftgraph comment when available.`,
    });
  }

  return {
    annotations,
    notices,
  };
}
