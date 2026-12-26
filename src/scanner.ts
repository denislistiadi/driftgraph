import { Project, type ExportDeclaration, type ImportDeclaration } from 'ts-morph';
import * as path from 'path';
import * as fs from 'fs';
import fg from 'fast-glob';
import { minimatch } from 'minimatch';

export interface GraphNode {
  id: string;
}

export interface SourceLocation {
  line: number;
  column: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  loc?: SourceLocation;
  isTypeOnly?: boolean;
}

export interface ScanOptions {
  ignore?: string[];
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export const DEFAULT_IGNORES = [
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/build/**',
  '**/out/**',
  '**/coverage/**',
  '**/.next/**',
  '**/.turbo/**',
  '**/vendor/**',
];

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

/**
 * Normalizes a file path to use forward slashes and removes the base directory prefix.
 */
function normalizePath(filePath: string, baseDir: string): string {
  return toPosix(path.relative(baseDir, filePath));
}

function isOutsideRelativePath(relativePath: string): boolean {
  return relativePath === '..' ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath);
}

function getRelativePath(filePath: string, rootDir: string): string | undefined {
  const relativePath = path.relative(rootDir, filePath);

  if (relativePath.length === 0 || isOutsideRelativePath(relativePath)) {
    return undefined;
  }

  return toPosix(relativePath);
}

function normalizeIgnorePatterns(patterns: readonly string[]): string[] {
  return patterns
    .map(pattern => pattern.trim().replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, ''))
    .filter(pattern => pattern.length > 0);
}

function isIgnoredRelativePath(relativePath: string, ignorePatterns: readonly string[]): boolean {
  return ignorePatterns.some(pattern => minimatch(relativePath, pattern, { dot: true }));
}

function isPathIncluded(
  filePath: string,
  rootDir: string,
  ignorePatterns: readonly string[],
): boolean {
  const relativePath = getRelativePath(filePath, rootDir);
  return relativePath !== undefined && !isIgnoredRelativePath(relativePath, ignorePatterns);
}

function isEarlierLocation(candidate: SourceLocation, current: SourceLocation): boolean {
  return candidate.line < current.line ||
    (candidate.line === current.line && candidate.column < current.column);
}

function isImportTypeOnly(importDecl: ImportDeclaration): boolean {
  if (importDecl.isTypeOnly()) {
    return true;
  }

  if (importDecl.getDefaultImport() || importDecl.getNamespaceImport()) {
    return false;
  }

  const namedImports = importDecl.getNamedImports();
  return namedImports.length > 0 && namedImports.every(specifier => specifier.isTypeOnly());
}

function isExportTypeOnly(exportDecl: ExportDeclaration): boolean {
  if (exportDecl.isTypeOnly()) {
    return true;
  }

  const namedExports = exportDecl.getNamedExports();
  return namedExports.length > 0 && namedExports.every(specifier => specifier.isTypeOnly());
}

/**
 * Scans a directory and builds a dependency graph of the TypeScript/JavaScript files.
 * @param targetDir The directory to scan (e.g., the checked out branch)
 * @param tsconfigPath Optional path to a tsconfig.json file for path alias resolution
 * @param options Optional scan settings, including additional ignore patterns
 */
export function scanArchitecture(
  targetDir: string,
  tsconfigPath?: string,
  options?: ScanOptions,
): Graph {
  const targetRoot = path.resolve(targetDir);
  const ignorePatterns = [
    ...DEFAULT_IGNORES,
    ...normalizeIgnorePatterns(options?.ignore ?? []),
  ];
  const project = new Project({
    compilerOptions: {
      allowJs: true,
      resolveJsonModule: true,
    },
    ...(tsconfigPath && fs.existsSync(tsconfigPath)
      ? { tsConfigFilePath: tsconfigPath, skipAddingFilesFromTsConfig: true }
      : {}),
  });

  const files = fg.sync('**/*.{ts,tsx,js,jsx}', {
    cwd: targetRoot,
    absolute: true,
    dot: false,
    followSymbolicLinks: false,
    ignore: ignorePatterns,
  });

  for (const filePath of files) {
    const absolutePath = path.resolve(filePath);
    if (isPathIncluded(absolutePath, targetRoot, ignorePatterns)) {
      project.addSourceFileAtPath(absolutePath);
    }
  }

  const nodes: Map<string, GraphNode> = new Map();
  const edges: GraphEdge[] = [];
  const edgesByKey: Map<string, GraphEdge> = new Map();

  const addNode = (id: string): void => {
    if (!nodes.has(id)) {
      nodes.set(id, { id });
    }
  };

  const addEdge = (
    source: string,
    target: string,
    loc: SourceLocation,
    isTypeOnly: boolean,
  ): void => {
    const key = `${source}::${target}`;
    const existing = edgesByKey.get(key);

    if (!existing) {
      const edge: GraphEdge = { source, target, loc, isTypeOnly };
      edgesByKey.set(key, edge);
      edges.push(edge);
      return;
    }

    const existingTypeOnly = existing.isTypeOnly ?? false;
    if (existingTypeOnly && !isTypeOnly) {
      existing.isTypeOnly = false;
      existing.loc = loc;
      return;
    }

    if (existingTypeOnly !== isTypeOnly) {
      return;
    }

    if (!existing.loc || isEarlierLocation(loc, existing.loc)) {
      existing.loc = loc;
    }
  };

  for (const sourceFile of project.getSourceFiles()) {
    const sourceFilePath = sourceFile.getFilePath();
    if (!isPathIncluded(sourceFilePath, targetRoot, ignorePatterns)) {
      continue;
    }

    const sourceId = normalizePath(sourceFilePath, targetRoot);
    addNode(sourceId);

    for (const importDecl of sourceFile.getImportDeclarations()) {
      const importedSourceFile = importDecl.getModuleSpecifierSourceFile();

      if (
        importedSourceFile &&
        isPathIncluded(importedSourceFile.getFilePath(), targetRoot, ignorePatterns)
      ) {
        const targetId = normalizePath(importedSourceFile.getFilePath(), targetRoot);
        const { line, column } = sourceFile.getLineAndColumnAtPos(importDecl.getStart());
        addNode(targetId);
        addEdge(sourceId, targetId, { line, column }, isImportTypeOnly(importDecl));
      }
    }

    for (const exportDecl of sourceFile.getExportDeclarations()) {
      if (!exportDecl.hasModuleSpecifier()) {
        continue;
      }

      const exportedSourceFile = exportDecl.getModuleSpecifierSourceFile();
      if (
        exportedSourceFile &&
        isPathIncluded(exportedSourceFile.getFilePath(), targetRoot, ignorePatterns)
      ) {
        const targetId = normalizePath(exportedSourceFile.getFilePath(), targetRoot);
        const { line, column } = sourceFile.getLineAndColumnAtPos(exportDecl.getStart());
        addNode(targetId);
        addEdge(sourceId, targetId, { line, column }, isExportTypeOnly(exportDecl));
      }
    }
  }

  return {
    nodes: Array.from(nodes.values()).sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target)),
  };
}
