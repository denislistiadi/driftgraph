import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { scanArchitecture } from '../src/scanner';

const tempRoots: string[] = [];

function createProject(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'driftgraph-test-'));
  tempRoots.push(root);

  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }

  return root;
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('scanArchitecture', () => {
  it('builds nodes and edges for internal imports and re-exports', () => {
    const root = createProject({
      'src/a.ts': "import { b } from './b';\nexport { c } from './c';\nexport const a = b;\n",
      'src/b.ts': 'export const b = 1;\n',
      'src/c.ts': 'export const c = 2;\n',
    });

    const graph = scanArchitecture(root);

    expect(graph.nodes.map(node => node.id)).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
    expect(graph.edges).toEqual([
      { source: 'src/a.ts', target: 'src/b.ts', loc: { line: 1, column: 1 }, isTypeOnly: false },
      { source: 'src/a.ts', target: 'src/c.ts', loc: { line: 2, column: 1 }, isTypeOnly: false },
    ]);
  });

  it('ignores generated directories and external packages', () => {
    const root = createProject({
      'src/a.ts': [
        "import external from 'external-package';",
        "import { generated } from '../dist/generated';",
        "import { b } from './b';",
        'export const value = external + generated + b;',
        '',
      ].join('\n'),
      'src/b.ts': 'export const b = 1;\n',
      'dist/generated.ts': 'export const generated = 1;\n',
      'build/generated.ts': 'export const generated = 2;\n',
      'coverage/report.ts': 'export const report = 1;\n',
      'node_modules/external-package/package.json': JSON.stringify({
        name: 'external-package',
        version: '1.0.0',
        types: 'index.d.ts',
      }),
      'node_modules/external-package/index.d.ts': 'declare const external: number;\nexport default external;\n',
    });

    const graph = scanArchitecture(root);

    expect(graph.nodes.map(node => node.id)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(graph.edges).toEqual([
      { source: 'src/a.ts', target: 'src/b.ts', loc: { line: 3, column: 1 }, isTypeOnly: false },
    ]);
  });

  it('resolves path aliases from tsconfig without scanning node_modules', () => {
    const root = createProject({
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: {
            '@app/*': ['src/*'],
          },
        },
      }),
      'src/a.ts': "import { b } from '@app/b';\nexport const a = b;\n",
      'src/b.ts': 'export const b = 1;\n',
    });

    const graph = scanArchitecture(root, path.join(root, 'tsconfig.json'));

    expect(graph.nodes.map(node => node.id)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(graph.edges).toEqual([
      { source: 'src/a.ts', target: 'src/b.ts', loc: { line: 1, column: 1 }, isTypeOnly: false },
    ]);
  });

  it('does not include imports that resolve outside the scanned root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'driftgraph-test-'));
    tempRoots.push(root);

    const outsideName = `outside-${path.basename(root)}.ts`;
    const outsidePath = path.join(path.dirname(root), outsideName);
    fs.writeFileSync(outsidePath, 'export const outside = 1;\n', 'utf8');

    try {
      fs.mkdirSync(path.join(root, 'src'), { recursive: true });
      fs.writeFileSync(
        path.join(root, 'src', 'a.ts'),
        `import { outside } from '../../${outsideName}';\nexport const a = outside;\n`,
        'utf8',
      );

      const graph = scanArchitecture(root);

      expect(graph.nodes.map(node => node.id)).toEqual(['src/a.ts']);
      expect(graph.edges).toEqual([]);
    } finally {
      fs.rmSync(outsidePath, { force: true });
    }
  });

  it('records 1-based source locations for imports and re-exports', () => {
    const root = createProject({
      'src/a.ts': [
        '// leading comment',
        "  import { b } from './b';",
        '',
        "export { c } from './c';",
        'export const a = b;',
        '',
      ].join('\n'),
      'src/b.ts': 'export const b = 1;\n',
      'src/c.ts': 'export const c = 2;\n',
    });

    const graph = scanArchitecture(root);

    expect(graph.edges).toEqual([
      { source: 'src/a.ts', target: 'src/b.ts', loc: { line: 2, column: 3 }, isTypeOnly: false },
      { source: 'src/a.ts', target: 'src/c.ts', loc: { line: 4, column: 1 }, isTypeOnly: false },
    ]);
  });

  it('marks type-only imports and re-exports including all-type named specifiers', () => {
    const root = createProject({
      'src/a.ts': [
        "import type { B } from './b';",
        "import { type X, type Y } from './x';",
        "export type { C } from './c';",
        "export { type Z } from './z';",
        "import defaultExport, { type D } from './d';",
        "import { type E, runtimeE } from './e';",
        'export const value = [defaultExport, runtimeE];',
        '',
      ].join('\n'),
      'src/b.ts': 'export interface B { value: number }\n',
      'src/x.ts': 'export interface X { x: number }\nexport interface Y { y: number }\n',
      'src/c.ts': 'export interface C { value: number }\n',
      'src/z.ts': 'export interface Z { value: number }\n',
      'src/d.ts': 'export interface D { value: number }\nexport default 1;\n',
      'src/e.ts': 'export interface E { value: number }\nexport const runtimeE = 1;\n',
    });

    const graph = scanArchitecture(root);

    expect(graph.edges).toEqual([
      { source: 'src/a.ts', target: 'src/b.ts', loc: { line: 1, column: 1 }, isTypeOnly: true },
      { source: 'src/a.ts', target: 'src/c.ts', loc: { line: 3, column: 1 }, isTypeOnly: true },
      { source: 'src/a.ts', target: 'src/d.ts', loc: { line: 5, column: 1 }, isTypeOnly: false },
      { source: 'src/a.ts', target: 'src/e.ts', loc: { line: 6, column: 1 }, isTypeOnly: false },
      { source: 'src/a.ts', target: 'src/x.ts', loc: { line: 2, column: 1 }, isTypeOnly: true },
      { source: 'src/a.ts', target: 'src/z.ts', loc: { line: 4, column: 1 }, isTypeOnly: true },
    ]);
  });

  it('keeps side-effect imports and star re-exports runtime', () => {
    const root = createProject({
      'src/a.ts': [
        "import './side-effect';",
        "export * from './b';",
        '',
      ].join('\n'),
      'src/side-effect.ts': 'export {};\n',
      'src/b.ts': 'export const b = 1;\n',
    });

    const graph = scanArchitecture(root);

    expect(graph.edges).toEqual([
      { source: 'src/a.ts', target: 'src/b.ts', loc: { line: 2, column: 1 }, isTypeOnly: false },
      { source: 'src/a.ts', target: 'src/side-effect.ts', loc: { line: 1, column: 1 }, isTypeOnly: false },
    ]);
  });

  it('prefers runtime location when type-only and runtime references share a target', () => {
    const root = createProject({
      'src/a.ts': [
        "import type { BType } from './b';",
        "import { b } from './b';",
        "import { c } from './c';",
        "import type { CType } from './c';",
        "export type { DType } from './d';",
        "export { d } from './d';",
        'export const value = [b, c, d];',
        '',
      ].join('\n'),
      'src/b.ts': 'export interface BType { a: number }\nexport const b = 1;\n',
      'src/c.ts': 'export interface CType { a: number }\nexport const c = 1;\n',
      'src/d.ts': 'export interface DType { a: number }\nexport const d = 1;\n',
    });

    const graph = scanArchitecture(root);

    expect(graph.edges).toEqual([
      { source: 'src/a.ts', target: 'src/b.ts', loc: { line: 2, column: 1 }, isTypeOnly: false },
      { source: 'src/a.ts', target: 'src/c.ts', loc: { line: 3, column: 1 }, isTypeOnly: false },
      { source: 'src/a.ts', target: 'src/d.ts', loc: { line: 6, column: 1 }, isTypeOnly: false },
    ]);
  });

  it('preserves the earliest location for duplicate runtime references', () => {
    const root = createProject({
      'src/a.ts': [
        "export { c } from './c';",
        "import { c as importedC } from './c';",
        'export const value = importedC;',
        '',
      ].join('\n'),
      'src/c.ts': 'export const c = 1;\n',
    });

    const graph = scanArchitecture(root);

    expect(graph.edges).toEqual([
      { source: 'src/a.ts', target: 'src/c.ts', loc: { line: 1, column: 1 }, isTypeOnly: false },
    ]);
  });

  it('applies custom ignore patterns with sanitization alongside defaults', () => {
    const root = createProject({
      'src/a.ts': [
        "import { b } from './b';",
        "import { generated } from './generated/g';",
        "import { legacy } from './legacy/l';",
        "import { spec } from './specs/s.test';",
        "import { dist } from '../dist/generated';",
        'export const value = b + generated + legacy + spec + dist;',
        '',
      ].join('\n'),
      'src/b.ts': 'export const b = 1;\n',
      'src/generated/g.ts': 'export const generated = 1;\n',
      'src/legacy/l.ts': 'export const legacy = 1;\n',
      'src/specs/s.test.ts': 'export const spec = 1;\n',
      'dist/generated.ts': 'export const dist = 1;\n',
    });

    const graph = scanArchitecture(root, undefined, {
      ignore: [
        '  ./src/generated/**  ',
        '/src/legacy/**',
        '  src\\specs\\**  ',
        '',
        '   ',
      ],
    });

    expect(graph.nodes.map(node => node.id)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(graph.edges).toEqual([
      { source: 'src/a.ts', target: 'src/b.ts', loc: { line: 1, column: 1 }, isTypeOnly: false },
    ]);
  });
});
