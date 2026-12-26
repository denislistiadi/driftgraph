import { Graph, GraphNode, GraphEdge } from './scanner';
import { RuleViolation } from './rules';

export type DiffStatus = 'added' | 'removed' | 'unchanged';

export type ViolationLifecycle = 'new' | 'existing';

export interface ClassifiedViolation extends RuleViolation {
  lifecycle: ViolationLifecycle;
}

export interface ViolationDiff {
  newViolations: ClassifiedViolation[];
  existingViolations: ClassifiedViolation[];
  resolvedViolations: RuleViolation[];
  allHeadViolations: ClassifiedViolation[];
}

export interface DiffNode extends GraphNode {
  status: DiffStatus;
}

export interface DiffEdge extends GraphEdge {
  status: DiffStatus;
  isViolation?: boolean;
  violatedRules?: string[];
  violationLifecycle?: ViolationLifecycle;
}

export interface DiffGraph {
  nodes: DiffNode[];
  edges: DiffEdge[];
}

function edgeToString(edge: GraphEdge): string {
  return `${edge.source}::${edge.target}`;
}

function violationKey(violation: RuleViolation): string {
  return `${violation.ruleName}::${violation.edge.source}::${violation.edge.target}`;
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

function compareViolations(a: RuleViolation, b: RuleViolation): number {
  return (
    compareStrings(a.edge.source, b.edge.source) ||
    compareStrings(a.edge.target, b.edge.target) ||
    compareStrings(a.ruleName, b.ruleName)
  );
}

/**
 * Classifies head violations as new or existing relative to base violations,
 * and reports base violations that no longer exist in head.
 */
export function diffViolations(
  baseViolations: RuleViolation[],
  headViolations: RuleViolation[],
): ViolationDiff {
  const baseByKey = new Map<string, RuleViolation>();
  for (const violation of baseViolations) {
    const key = violationKey(violation);
    if (!baseByKey.has(key)) {
      baseByKey.set(key, violation);
    }
  }

  const headKeys = new Set<string>();
  const newViolations: ClassifiedViolation[] = [];
  const existingViolations: ClassifiedViolation[] = [];
  const allHeadViolations: ClassifiedViolation[] = [];

  for (const violation of headViolations) {
    const key = violationKey(violation);
    headKeys.add(key);
    const lifecycle: ViolationLifecycle = baseByKey.has(key) ? 'existing' : 'new';
    const classified: ClassifiedViolation = { ...violation, lifecycle };
    allHeadViolations.push(classified);
    if (lifecycle === 'new') {
      newViolations.push(classified);
    } else {
      existingViolations.push(classified);
    }
  }

  const resolvedViolations: RuleViolation[] = [];
  for (const [key, violation] of baseByKey) {
    if (!headKeys.has(key)) {
      resolvedViolations.push(violation);
    }
  }

  newViolations.sort(compareViolations);
  existingViolations.sort(compareViolations);
  resolvedViolations.sort(compareViolations);
  allHeadViolations.sort(compareViolations);

  return {
    newViolations,
    existingViolations,
    resolvedViolations,
    allHeadViolations,
  };
}

/**
 * Compares the base graph and the head graph to produce a diffed graph.
 * Also integrates architecture rule violations into the diffed edges.
 */
export function diffGraphs(
  base: Graph,
  head: Graph,
  violations: RuleViolation[] | ClassifiedViolation[] = [],
): DiffGraph {
  const diffNodes: DiffNode[] = [];
  const diffEdges: DiffEdge[] = [];

  const baseNodeIds = new Set(base.nodes.map(n => n.id));
  const headNodeIds = new Set(head.nodes.map(n => n.id));

  const baseEdgeSet = new Set(base.edges.map(edgeToString));
  const headEdgeSet = new Set(head.edges.map(edgeToString));

  for (const headNode of head.nodes) {
    diffNodes.push({
      ...headNode,
      status: baseNodeIds.has(headNode.id) ? 'unchanged' : 'added',
    });
  }

  for (const baseNode of base.nodes) {
    if (!headNodeIds.has(baseNode.id)) {
      diffNodes.push({
        ...baseNode,
        status: 'removed',
      });
    }
  }

  interface ViolationInfo {
    ruleNames: string[];
    hasNew: boolean;
    allExisting: boolean;
  }

  const violationsMap = new Map<string, ViolationInfo>();
  for (const violation of violations) {
    const edgeStr = edgeToString(violation.edge);
    let info = violationsMap.get(edgeStr);
    if (!info) {
      info = { ruleNames: [], hasNew: false, allExisting: true };
      violationsMap.set(edgeStr, info);
    }
    info.ruleNames.push(violation.ruleName);
    const lifecycle = 'lifecycle' in violation ? violation.lifecycle : undefined;
    if (lifecycle === 'new') {
      info.hasNew = true;
    }
    if (lifecycle !== 'existing') {
      info.allExisting = false;
    }
  }

  for (const headEdge of head.edges) {
    const edgeStr = edgeToString(headEdge);
    const violationInfo = violationsMap.get(edgeStr);
    const violationLifecycle: ViolationLifecycle | undefined = violationInfo
      ? violationInfo.hasNew
        ? 'new'
        : violationInfo.allExisting
          ? 'existing'
          : undefined
      : undefined;

    diffEdges.push({
      ...headEdge,
      status: baseEdgeSet.has(edgeStr) ? 'unchanged' : 'added',
      ...(violationInfo
        ? {
            isViolation: true,
            violatedRules: violationInfo.ruleNames,
            ...(violationLifecycle ? { violationLifecycle } : {}),
          }
        : {}),
    });
  }

  for (const baseEdge of base.edges) {
    const edgeStr = edgeToString(baseEdge);
    if (!headEdgeSet.has(edgeStr)) {
      diffEdges.push({
        ...baseEdge,
        status: 'removed',
      });
    }
  }

  return {
    nodes: diffNodes,
    edges: diffEdges,
  };
}
