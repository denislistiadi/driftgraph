import * as core from '@actions/core';
import * as github from '@actions/github';
import * as exec from '@actions/exec';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { scanArchitecture } from './scanner';
import { evaluateRules } from './rules';
import { diffGraphs, diffViolations } from './differ';
import { generateMermaidReport } from './mermaid';
import { detectCycles, diffCycles } from './cycles';
import type { CycleDiff } from './cycles';
import {
  parseBooleanInput,
  parseFailOn,
  parseFailOnCycles,
  parseIgnorePatterns,
  parseRulesSource,
  readRulesFile,
  resolveRulesPath,
} from './config';
import {
  buildAnnotationPlan,
  buildCommentBody,
  COMMENT_MARKER,
  evaluateGateDecision,
  MAX_ANNOTATIONS,
} from './report';
import type { AnnotationPlan } from './report';

type Octokit = ReturnType<typeof github.getOctokit>;

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function getErrorStatus(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number') {
      return status;
    }
  }
  return undefined;
}

async function prepareBaseWorktree(baseDir: string, baseSha: string, baseRef: string): Promise<void> {
  try {
    await exec.exec('git', ['fetch', 'origin', baseSha]);
    await exec.exec('git', ['worktree', 'add', '--detach', baseDir, baseSha]);
  } catch (error) {
    core.warning(`Could not fetch base SHA ${baseSha}; retrying with ${baseRef}. ${getErrorMessage(error)}`);
    fs.rmSync(baseDir, { recursive: true, force: true });
    await exec.exec('git', ['worktree', 'prune'], { ignoreReturnCode: true, silent: true });
    await exec.exec('git', ['fetch', 'origin', baseRef]);
    await exec.exec('git', ['worktree', 'add', '--detach', baseDir, 'FETCH_HEAD']);
  }
}

async function cleanupWorktree(baseDir: string | undefined, tempRoot: string | undefined): Promise<void> {
  if (baseDir) {
    try {
      await exec.exec('git', ['worktree', 'remove', '--force', baseDir], {
        ignoreReturnCode: true,
        silent: true,
      });
    } catch (error) {
      core.warning(`Failed to remove the base worktree: ${getErrorMessage(error)}`);
    }
  }

  if (tempRoot) {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch (error) {
      core.warning(`Failed to remove the temporary directory: ${getErrorMessage(error)}`);
    }
  }

  if (baseDir) {
    await exec.exec('git', ['worktree', 'prune'], {
      ignoreReturnCode: true,
      silent: true,
    });
  }
}

async function upsertComment(
  octokit: Octokit,
  owner: string,
  repo: string,
  issueNumber: number,
  body: string,
): Promise<void> {
  try {
    const comments = await octokit.paginate(octokit.rest.issues.listComments, {
      owner,
      repo,
      issue_number: issueNumber,
      per_page: 100,
    }) as Array<{ id: number; body?: string | null }>;

    const existingComment = comments.find(comment =>
      comment.body?.includes(COMMENT_MARKER) ||
      comment.body?.includes('Driftgraph Architecture Report')
    );

    if (existingComment) {
      core.info('Updating existing comment...');
      await octokit.rest.issues.updateComment({
        owner,
        repo,
        comment_id: existingComment.id,
        body,
      });
    } else {
      core.info('Creating new comment...');
      await octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number: issueNumber,
        body,
      });
    }
  } catch (error) {
    const status = getErrorStatus(error);
    if (status === 403 || status === 404) {
      core.warning(
        `Unable to write the Driftgraph comment (HTTP ${status}). ` +
        'This is expected for pull requests from forks because the token is read-only. ' +
        'Architecture violations are still reported as workflow annotations.'
      );
    } else {
      core.warning(`Failed to post the Driftgraph comment: ${getErrorMessage(error)}`);
    }
  }
}

function emitAnnotationPlan(plan: AnnotationPlan): void {
  for (const annotation of plan.annotations) {
    const properties = {
      title: annotation.title,
      file: annotation.file,
      startLine: annotation.startLine,
      endLine: annotation.endLine,
    };

    if (annotation.level === 'error') {
      core.error(annotation.message, properties);
    } else {
      core.warning(annotation.message, properties);
    }
  }

  for (const notice of plan.notices) {
    if (notice.level === 'error') {
      core.error(notice.message);
    } else {
      core.warning(notice.message);
    }
  }
}

async function run(): Promise<void> {
  let tempRoot: string | undefined;
  let baseDir: string | undefined;

  try {
    const context = github.context;

    if (context.eventName !== 'pull_request') {
      core.info('Not a pull request event. Skipping Driftgraph.');
      return;
    }

    const token = core.getInput('github-token', { required: true });
    const rulesFile = core.getInput('rules-file') || '.driftgraph.yml';
    const rulesSource = parseRulesSource(core.getInput('rules-source') || 'base');
    const failOn = parseFailOn(core.getInput('fail-on') || 'all');
    const ratchet = parseBooleanInput(core.getInput('ratchet') || 'false', 'ratchet');
    const detectCyclesEnabled = parseBooleanInput(
      core.getInput('detect-cycles') || 'true',
      'detect-cycles',
    );
    const failOnCycles = parseFailOnCycles(core.getInput('fail-on-cycles') || 'none');
    const ignore = parseIgnorePatterns(core.getInput('ignore'));

    if (!detectCyclesEnabled && failOnCycles !== 'none') {
      core.warning(
        `Cycle detection is disabled (detect-cycles: false), so fail-on-cycles "${failOnCycles}" ` +
        'will not be enforced. Skipping cycle scanning.'
      );
    }

    const octokit = github.getOctokit(token);
    const pr = context.payload.pull_request;
    if (!pr) {
      throw new Error('Pull request payload is missing');
    }

    const baseSha = pr.base.sha;
    const baseRef = pr.base.ref;
    const headDir = process.cwd();

    core.info(`Base ref: ${baseRef}, SHA: ${baseSha}`);

    tempRoot = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'driftgraph-'));
    baseDir = path.join(tempRoot, 'base');

    core.info(`Checking out base branch into ${baseDir}...`);
    await prepareBaseWorktree(baseDir, baseSha, baseRef);

    const resolvedRules = resolveRulesPath({
      baseDir,
      headDir,
      rulesFile,
      rulesSource,
    });

    if (resolvedRules.usedHeadFallback) {
      core.warning(
        `No rules file found on the base branch. Using the rules file from the PR head: ${resolvedRules.path}`
      );
    }

    if (!resolvedRules.exists) {
      core.info(`No rules file found at ${resolvedRules.path}. Gatekeeping skipped.`);
    } else {
      core.info(`Using rules file at ${resolvedRules.path}`);
    }

    const rules = readRulesFile(resolvedRules.path);

    const tsconfigBase = fs.existsSync(path.join(baseDir, 'tsconfig.json'))
      ? path.join(baseDir, 'tsconfig.json')
      : undefined;
    const tsconfigHead = fs.existsSync(path.join(headDir, 'tsconfig.json'))
      ? path.join(headDir, 'tsconfig.json')
      : undefined;

    core.info('Scanning base architecture...');
    const baseGraph = scanArchitecture(baseDir, tsconfigBase, { ignore });

    core.info('Scanning head architecture...');
    const headGraph = scanArchitecture(headDir, tsconfigHead, { ignore });

    core.info('Evaluating architecture rules...');
    const baseViolations = evaluateRules(baseGraph, rules);
    const headViolations = evaluateRules(headGraph, rules);
    const violationDiff = diffViolations(baseViolations, headViolations);

    let cycleDiff: CycleDiff = {
      newCycles: [],
      existingCycles: [],
      resolvedCycles: [],
    };

    if (detectCyclesEnabled) {
      core.info('Detecting circular dependencies...');
      cycleDiff = diffCycles(detectCycles(baseGraph), detectCycles(headGraph));
    }

    core.info('Diffing graphs...');
    const diff = diffGraphs(baseGraph, headGraph, violationDiff.allHeadViolations);

    const cycleGroupsForDiagram = failOnCycles === 'all'
      ? [...cycleDiff.newCycles, ...cycleDiff.existingCycles]
      : cycleDiff.newCycles;
    const cycleNodeIds = new Set<string>();
    for (const cycle of cycleGroupsForDiagram) {
      for (const nodeId of cycle.nodes) {
        cycleNodeIds.add(nodeId);
      }
    }

    core.info('Generating Mermaid.js diagram...');
    const mermaidReport = generateMermaidReport(diff, { cycleNodeIds });
    const commentBody = buildCommentBody({
      mermaidReport,
      violationDiff,
      cycleDiff,
      detectCycles: detectCyclesEnabled,
    });

    const { owner, repo } = context.repo;
    const issueNumber = pr.number;

    core.info('Updating PR comment...');
    await upsertComment(octokit, owner, repo, issueNumber, commentBody);

    const annotationPlan = buildAnnotationPlan({
      failOn,
      detectCycles: detectCyclesEnabled,
      failOnCycles,
      violationDiff,
      cycleDiff,
      maxAnnotations: MAX_ANNOTATIONS,
    });
    emitAnnotationPlan(annotationPlan);

    const gateDecision = evaluateGateDecision({
      failOn,
      ratchet,
      failOnCycles,
      detectCycles: detectCyclesEnabled,
      baseViolationCount: baseViolations.length,
      newViolationCount: violationDiff.newViolations.length,
      existingViolationCount: violationDiff.existingViolations.length,
      newCycleCount: cycleDiff.newCycles.length,
      existingCycleCount: cycleDiff.existingCycles.length,
    });

    if (gateDecision.shouldFail) {
      core.setFailed(gateDecision.reasons.join(' '));
    }
  } catch (error) {
    if (error instanceof Error && error.stack) {
      core.debug(error.stack);
    }
    core.setFailed(getErrorMessage(error));
  } finally {
    await cleanupWorktree(baseDir, tempRoot);
  }
}

void run();
