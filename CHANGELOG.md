# Changelog

## 1.1.0

### Added

- Diff-aware violation classification into new, existing, and resolved violations, with line-shift-tolerant matching by rule and source/target pair.
- `fail-on` input (`all`, `new`, or `none`, default `all`) to control which violations fail the check.
- `ratchet` input (default `false`) to fail when the total architecture violation count increases compared to the base branch.
- Deterministic circular dependency detection on both base and head graphs, including self-loops, with `detect-cycles` (default `true`) and `fail-on-cycles` (`none`, `new`, or `all`, default `none`) inputs.
- Custom `ignore` input for comma or newline-separated glob patterns merged with the built-in ignore list.
- PR comment summary table for new, existing, and resolved violations and new cycles, plus collapsible sections for existing violations and existing cycles.
- Source location (`line`, `column`) and type-only metadata on dependency edges.

### Changed

- Workflow annotations now point to the exact import or re-export line instead of always using line 1, and prioritize new violations when annotation limits apply.
- PR comments now list new violations and new circular dependencies directly, with file and line references.
- Mermaid diagrams now use collision-free hashed node IDs, escaped labels, violation class styling, and priority-based truncation that keeps violating edges and their nodes visible.
- Type-only and runtime imports between the same files are merged into one edge, preferring runtime metadata and the corresponding source location.
- Existing v1.0.x defaults are preserved: `fail-on: all`, `ratchet: false`, `detect-cycles: true`, and `fail-on-cycles: none`.

### Fixed

- Existing violations are no longer reported as new when unrelated edits shift their line numbers.
- File paths and rule names containing special characters no longer collide in Mermaid node IDs or break diagram parsing.
- Large diagrams no longer hide violating edges behind unchanged context when truncated.
- Additional custom ignore globs now consistently exclude matching files and edges from both base and head scans.

## 1.0.3

### Fixed

- Migrated the JavaScript action runtime from Node.js 20 to Node.js 24.
- Made the base branch worktree portable by using the runner temp directory, detaching the worktree, and cleaning it up after every run.
- Architecture rules are now read from the base branch by default, preventing a PR from weakening its own gate. If the base rules file is missing, Driftgraph falls back to the head file with a warning. Use `rules-source: head` to opt out.
- Base snapshot failures now fail the check instead of rendering an empty baseline as if every file was added.
- Generated directories such as `node_modules`, `dist`, `build`, and `coverage` are ignored during scanning.
- Imports that resolve to external packages or outside the repository are no longer included in the graph.
- PR comments are paginated and identified with a hidden marker, preventing duplicate Driftgraph comments on busy PRs.
- Comment creation/update failures no longer crash the action. Fork PRs fall back to workflow annotations.
- Fixed the generated comment footer URL.

### Added

- `rules-source` input.
- Rules file validation with descriptive errors.
- Workflow annotations for architecture violations.
- Vitest test suite and CI on Linux and Windows.
- `rules-file` default value and documentation.

### Changed

- Node.js 24 is now required for the action runtime and self-hosted runners.
- The action bundle is verified against `src/` in CI.

### Security

- Upgraded Vitest to 5.0.5 and added npm overrides for `@actions/http-client` 3.0.2 and `undici` 6.29.1.
- `npm audit` now reports zero known vulnerabilities.

## 1.0.2

- Fixed Mermaid link styles for GitHub rendering.

## 1.0.1

- Added Marketplace branding and documentation.

## 1.0.0

- Initial release: AST scanning, graph diffing, Mermaid diagrams, and architecture rules.
