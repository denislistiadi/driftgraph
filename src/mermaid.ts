import * as crypto from 'node:crypto';
import { DiffEdge, DiffGraph, DiffNode } from './differ';

export interface MermaidOptions {
  maxNodes?: number;
  cycleNodeIds?: Set<string>;
}

export interface MermaidReport {
  diagram: string;
  truncated: boolean;
  totalActiveNodes: number;
  renderedNodes: number;
}

type PriorityTier = 1 | 2 | 3 | 4;

interface RankedNode {
  node: DiffNode;
  tier: PriorityTier;
}

function nodeId(filePath: string): string {
  const hash = crypto.createHash('sha256').update(filePath).digest('hex').slice(0, 10);
  return `n_${hash}`;
}

function escapeLabel(label: string): string {
  return label
    .replace(/\r?\n/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/#/g, '&#35;')
    .replace(/\|/g, '&#124;');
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

function compareEdges(a: DiffEdge, b: DiffEdge): number {
  return compareStrings(a.source, b.source) || compareStrings(a.target, b.target);
}

export function generateMermaidReport(
  graph: DiffGraph,
  options: MermaidOptions = {},
): MermaidReport {
  const maxNodes = Math.max(0, Math.floor(options.maxNodes ?? 100));
  const lines: string[] = [];
  lines.push('graph TD');

  lines.push('    classDef added fill:#e6ffed,stroke:#2ea043,stroke-width:2px,color:#000;');
  lines.push('    classDef removed fill:#ffebe9,stroke:#cf222e,stroke-width:2px,stroke-dasharray: 5 5,color:#000;');
  lines.push('    classDef unchanged fill:#f6f8fa,stroke:#d0d7de,color:#000;');
  lines.push('    classDef violation fill:#ffebe9,stroke:#cf222e,stroke-width:4px,color:#cf222e;');

  const graphNodeIds = new Set<string>();
  const activeNodeIds = new Set<string>();
  const tier1NodeIds = new Set<string>();
  const tier2NodeIds = new Set<string>();
  const tier3NodeIds = new Set<string>();
  const violationSourceIds = new Set<string>();

  for (const node of graph.nodes) {
    graphNodeIds.add(node.id);
    if (node.status !== 'unchanged') {
      activeNodeIds.add(node.id);
      tier3NodeIds.add(node.id);
    }
  }

  for (const edge of graph.edges) {
    if (edge.status !== 'unchanged' || edge.isViolation) {
      activeNodeIds.add(edge.source);
      activeNodeIds.add(edge.target);
    }

    if (edge.isViolation) {
      violationSourceIds.add(edge.source);
      if (edge.violationLifecycle !== 'existing') {
        tier1NodeIds.add(edge.source);
        tier1NodeIds.add(edge.target);
      } else {
        tier2NodeIds.add(edge.source);
        tier2NodeIds.add(edge.target);
      }
    }

    if (edge.status !== 'unchanged') {
      tier3NodeIds.add(edge.source);
      tier3NodeIds.add(edge.target);
    }
  }

  for (const cycleNodeId of options.cycleNodeIds ?? []) {
    if (graphNodeIds.has(cycleNodeId)) {
      activeNodeIds.add(cycleNodeId);
      tier2NodeIds.add(cycleNodeId);
    }
  }

  if (activeNodeIds.size === 0) {
    if (graph.nodes.length > 0) {
      lines.push('    no_change["No architectural changes detected"]:::unchanged');
    }

    return {
      diagram: lines.join('\n'),
      truncated: false,
      totalActiveNodes: 0,
      renderedNodes: 0,
    };
  }

  const activeNodes = graph.nodes.filter(node => activeNodeIds.has(node.id));
  const totalActiveNodes = activeNodes.length;
  const truncated = totalActiveNodes > maxNodes;

  const getTier = (id: string): PriorityTier => {
    if (tier1NodeIds.has(id)) {
      return 1;
    }
    if (tier2NodeIds.has(id)) {
      return 2;
    }
    if (tier3NodeIds.has(id)) {
      return 3;
    }
    return 4;
  };

  const rankedNodes: RankedNode[] = activeNodes
    .map(node => ({ node, tier: getTier(node.id) }))
    .sort((a, b) => a.tier - b.tier || compareStrings(a.node.id, b.node.id));

  const nodesToRender = truncated ? rankedNodes.slice(0, maxNodes) : rankedNodes;

  if (truncated) {
    lines.push(`    %% WARNING: Diagram truncated from ${totalActiveNodes} to ${maxNodes} nodes`);
  }

  const renderedNodeIds = new Set(nodesToRender.map(entry => entry.node.id));

  for (const { node } of nodesToRender) {
    const id = nodeId(node.id);
    const label = escapeLabel(node.id);
    const className = violationSourceIds.has(node.id) ? 'violation' : node.status;
    lines.push(`    ${id}["${label}"]:::${className}`);
  }

  const renderedEdges = graph.edges
    .filter(edge => renderedNodeIds.has(edge.source) && renderedNodeIds.has(edge.target))
    .sort(compareEdges);

  let linkIndex = 0;
  const linkStyles: string[] = [];

  for (const edge of renderedEdges) {
    const src = nodeId(edge.source);
    const tgt = nodeId(edge.target);

    let arrow = '-->';
    if (edge.status === 'removed') {
      arrow = '-.->';
    }

    let edgeLabel = '';
    if (edge.isViolation && edge.violatedRules && edge.violatedRules.length > 0) {
      edgeLabel = `|"${escapeLabel(edge.violatedRules.join(', '))}"|`;
    }

    lines.push(`    ${src} ${arrow}${edgeLabel} ${tgt}`);

    if (edge.isViolation) {
      linkStyles.push(`    linkStyle ${linkIndex} stroke:#cf222e,stroke-width:3px,color:#cf222e`);
    } else if (edge.status === 'added') {
      linkStyles.push(`    linkStyle ${linkIndex} stroke:#2ea043,stroke-width:2px`);
    } else if (edge.status === 'removed') {
      linkStyles.push(`    linkStyle ${linkIndex} stroke:#cf222e,stroke-width:2px,stroke-dasharray: 5 5`);
    } else {
      linkStyles.push(`    linkStyle ${linkIndex} stroke:#d0d7de`);
    }

    linkIndex += 1;
  }

  lines.push(...linkStyles);

  return {
    diagram: lines.join('\n'),
    truncated,
    totalActiveNodes,
    renderedNodes: nodesToRender.length,
  };
}

export function generateMermaid(graph: DiffGraph, maxNodes: number = 100): string {
  return generateMermaidReport(graph, { maxNodes }).diagram;
}
