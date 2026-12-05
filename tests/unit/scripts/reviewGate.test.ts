import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  findImportantDeclarations,
  findPartialCssSupportFeatures,
} from '../../../scripts/reviewCss.js';
import { getReviewSourceEslintArgs } from '../../../scripts/reviewSource.js';

interface PackageJson {
  scripts: Record<string, string>;
}

function readPackageJson(): PackageJson {
  return JSON.parse(readFileSync('package.json', 'utf8')) as PackageJson;
}

function runDependencyGate(packages: Record<string, { version?: string }>) {
  const fixtureDir = mkdtempSync(join(tmpdir(), 'grimoire-review-deps-'));
  const fixturePath = join(fixtureDir, 'package-lock.json');
  writeFileSync(fixturePath, JSON.stringify({ lockfileVersion: 3, packages }));

  try {
    return spawnSync(process.execPath, ['scripts/check-review-dependencies.mjs', fixturePath], {
      encoding: 'utf8',
    });
  } finally {
    rmSync(fixtureDir, { force: true, recursive: true });
  }
}

describe('Obsidian review gate', () => {
  it('runs source, CSS, and dependency review checks before release builds', () => {
    const scripts = readPackageJson().scripts;

    expect(scripts['review:source']).toBe('node scripts/check-review-source.mjs');
    expect(scripts['review:css']).toBe('node scripts/check-review-css.mjs');
    expect(scripts['prebuild:release']).toBe('npm run lint && npm run review:source && npm run review:css && npm run review:deps');
  });

  it('lints source and tests', () => {
    const scripts = readPackageJson().scripts;

    expect(scripts.lint).toBe('eslint "src/**/*.ts" "tests/**/*.ts" --max-warnings=0');
  });

  it('uses an isolated npm 12 prefix in CI and release workflows', () => {
    for (const workflow of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
      const contents = readFileSync(workflow, 'utf8');

      expect(contents).toContain('npm install --global --prefix "${RUNNER_TEMP}/npm-12.2.2" npm@12.2.2 --ignore-scripts --no-audit --no-fund');
      expect(contents).toContain('echo "${RUNNER_TEMP}/npm-12.2.2/bin" >> "${GITHUB_PATH}"');
      expect(contents).toContain('test "$(npm --version)" = "12.2.2"');
      expect(contents).not.toContain('npm install --global npm@12.2.2');
    }
  });

  it('allows the community scanner to install with its npm version', () => {
    const npmConfig = readFileSync('.npmrc', 'utf8');

    expect(npmConfig).not.toContain('engine-strict=true');
  });

  it('tracks the current Hono, Fast URI, and brace-expansion advisory floors', () => {
    const dependencyGate = readFileSync('scripts/check-review-dependencies.mjs', 'utf8');

    expect(dependencyGate).toContain('GHSA-8j4g-w8fx-2239');
    expect(dependencyGate).toContain('lessThan(version, "4.12.34")');
    expect(dependencyGate).toContain('GHSA-7p8r-x3mc-p8w7');
    // 3.1.5 moved from the first patched release to the last vulnerable one
    // when the September 2026 fast-uri advisories landed.
    expect(dependencyGate).toContain('GHSA-jqff-g426-hqxp');
    expect(dependencyGate).toContain('lessThanOrEqual(version, "3.1.5")');
    expect(dependencyGate).toContain('GHSA-4mjr-xmp4-gh2g');
    expect(dependencyGate).toContain('lessThan(version, "6.16.0")');
    expect(dependencyGate).toContain('GHSA-rgw5-rvv9-x895');
    expect(dependencyGate).toContain('lessThan(version, "1.1.18")');
    expect(dependencyGate).toContain('lessThan(version, "2.1.4")');
    expect(dependencyGate).toContain('lessThan(version, "5.0.9")');
  });

  it('rejects vulnerable hoisted, scoped, and nested lockfile packages', () => {
    const result = runDependencyGate({
      '': { version: '1.0.0' },
      'node_modules/hono': { version: '4.12.33' },
      'node_modules/@hono/node-server': { version: '2.0.4' },
      'node_modules/brace-expansion': { version: '5.0.8' },
      'node_modules/example/node_modules/brace-expansion': { version: '1.1.17' },
      'node_modules/fast-uri': { version: '3.1.5' },
      'node_modules/qs': { version: '6.15.3' },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('hono@4.12.33');
    expect(result.stderr).toContain('@hono/node-server@2.0.4');
    expect(result.stderr).toContain('brace-expansion@5.0.8');
    expect(result.stderr).toContain('brace-expansion@1.1.17');
    expect(result.stderr).toContain('fast-uri@3.1.5');
    expect(result.stderr).toContain('qs@6.15.3');
  });

  it('accepts patched hoisted, scoped, and nested lockfile packages', () => {
    const result = runDependencyGate({
      '': { version: '1.0.0' },
      'node_modules/hono': { version: '4.13.16' },
      'node_modules/@hono/node-server': { version: '2.1.6' },
      'node_modules/fast-uri': { version: '3.1.7' },
      'node_modules/qs': { version: '6.16.0' },
      'node_modules/brace-expansion': { version: '5.0.9' },
      'node_modules/example/node_modules/brace-expansion': { version: '1.1.18' },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Obsidian review dependency check passed.');
  });

  it.each([
    ['hono', '4.13.13', 'GHSA-46wx-v44x-9hh2'],
    ['hono', '4.13.15', 'GHSA-46wx-v44x-9hh2'],
    ['hono', '4.13.15', 'GHSA-4m76-xfj5-7975'],
    ['hono', '4.13.15', 'GHSA-3gg2-335m-rxc6'],
    ['hono', '4.13.15', 'GHSA-4h7h-rv7c-7m2v'],
    ['hono', '4.13.15', 'GHSA-h7mg-cq63-vhpq'],
    ['@hono/node-server', '2.1.5', 'GHSA-qv5m-9pm6-hqp3'],
    ['@hono/node-server', '2.1.5', 'GHSA-jpvv-r467-5p4w'],
    ['@hono/node-server', '2.1.2', 'GHSA-rmxm-3fg6-px4f'],
    ['fast-uri', '2.4.5', 'GHSA-58mr-gqgx-xq4g'],
    ['fast-uri', '3.1.6', 'GHSA-58mr-gqgx-xq4g'],
    ['fast-uri', '4.1.3', 'GHSA-58mr-gqgx-xq4g'],
    ['ip-address', '10.2.0', 'GHSA-2vr4-cq9g-pvrc'],
    ['ip-address', '10.4.0', 'GHSA-2vr4-cq9g-pvrc'],
    ['ip-address', '10.5.0', 'GHSA-2vr4-cq9g-pvrc'],
    ['@modelcontextprotocol/sdk', '1.12.0', 'GHSA-6qxp-vccf-f47h'],
    ['@modelcontextprotocol/sdk', '1.30.1', 'GHSA-6qxp-vccf-f47h'],
    ['handlebars', '3.0.0', 'GHSA-xw65-4hp5-5hc7'],
    ['handlebars', '4.7.9', 'GHSA-8r5x-fm3f-whwj'],
    ['handlebars', '4.7.9', 'GHSA-p8wg-vrv2-v86f'],
    ['proxy-addr', '1.1.0', 'GHSA-jqcg-44mw-7w3h'],
    ['proxy-addr', '2.0.7', 'GHSA-jqcg-44mw-7w3h'],
    ['smol-toml', '1.8.0', 'GHSA-r4xh-jqrq-34v2'],
    ['sprintf-js', '1.0.3', 'GHSA-hp3w-g68c-fv3c'],
    ['sprintf-js', '1.1.3', 'GHSA-hp3w-g68c-fv3c'],
  ])('rejects %s@%s for %s, including nested dependencies', (name, version, advisory) => {
    const result = runDependencyGate({
      [`node_modules/example/node_modules/${name}`]: { version },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${name}@${version}`);
    expect(result.stderr).toContain(advisory);
  });

  it.each([
    ['fast-uri', '2.4.6'],
    ['fast-uri', '3.1.7'],
    ['fast-uri', '4.1.4'],
    ['ip-address', '10.1.1'],
    ['ip-address', '10.5.1'],
    ['@modelcontextprotocol/sdk', '1.31.0'],
    ['handlebars', '4.7.10'],
    ['proxy-addr', '2.0.8'],
    ['smol-toml', '1.9.0'],
  ])('accepts %s@%s outside the tracked advisory ranges', (name, version) => {
    expect(runDependencyGate({ [`node_modules/${name}`]: { version } }).status).toBe(0);
  });

  it('passes Obsidian source-review rules to eslint without shell quoting', () => {
    const args = getReviewSourceEslintArgs();

    expect(args).toEqual(expect.arrayContaining([
      'src/**/*.ts',
      '--max-warnings=0',
      '--rule',
      '@typescript-eslint/no-deprecated:error',
      '@typescript-eslint/no-require-imports:error',
      '@typescript-eslint/no-unsafe-assignment:error',
      '@typescript-eslint/no-unsafe-return:error',
      '@typescript-eslint/no-unsafe-call:error',
      '@typescript-eslint/no-unsafe-member-access:error',
      '@typescript-eslint/no-unsafe-argument:error',
    ]));
    expect(args.some((arg) => arg.includes("'"))).toBe(false);
  });

  it('reports important CSS declarations but ignores comments', () => {
    const findings = findImportantDeclarations([
      {
        file: 'src/style/example.css',
        contents: [
          '.example {',
          '  color: var(--text-normal) !important;',
          '  background: transparent;',
          '}',
          '/* docs: avoid !important in new styles */',
        ].join('\n'),
      },
    ]);

    expect(findings).toEqual([
      {
        declaration: 'color: var(--text-normal) !important;',
        file: 'src/style/example.css',
        line: 2,
      },
    ]);
  });

  it('reports the Level 3 text-decoration longhands, and leaves the plain shorthand alone', () => {
    // Obsidian flagged `text-decoration-color` on the picker's match underline
    // while eight plain `text-decoration: underline | line-through | none`
    // declarations in the same sheet went unmentioned, so the denylist has to
    // separate the two rather than ban the property.
    const findings = findPartialCssSupportFeatures([
      {
        file: 'src/style/example.css',
        contents: [
          '.match {',
          '  text-decoration: underline;',
          '  text-decoration-color: var(--grimoire-accent);',
          '  text-underline-offset: 2px;',
          '  text-decoration: underline dotted;',
          '}',
          '.plain { text-decoration: none; }',
          '.struck { text-decoration: line-through; }',
        ].join('\n'),
      },
    ]);

    expect(findings.map(finding => ({ line: finding.line, declaration: finding.declaration }))).toEqual([
      { line: 3, declaration: 'text-decoration-color: var(--grimoire-accent);' },
      { line: 4, declaration: 'text-underline-offset: 2px;' },
      { line: 5, declaration: 'text-decoration: underline dotted;' },
    ]);
    expect(findings.every(finding => finding.featureId === 'text-decoration')).toBe(true);
    expect(findings[0].message).toBe(
      'Unexpected browser feature "text-decoration" is only partially supported by Obsidian 1.11.4',
    );
  });

  it('does not read a minified sheet\'s next rule as a second shorthand value', () => {
    // The built `styles.css` is one line, and it is scanned: a run of
    // `build:release` leaves it in the root for the next run's gate to read.
    // The value has to stop at the brace, or every plain `text-decoration`
    // in the sheet borrows the next rule's spacing and is reported.
    const findings = findPartialCssSupportFeatures([
      {
        file: 'styles.css',
        contents: '.a{text-decoration:underline}.b{flex:0 0 auto}'
          + '.c{text-decoration:none}.d{margin:0 auto}',
      },
    ]);

    expect(findings).toEqual([]);
  });

  it('still reports a multi-value shorthand inside a minified sheet', () => {
    const findings = findPartialCssSupportFeatures([
      {
        file: 'styles.css',
        contents: '.a{color:red}.b{text-decoration:underline dotted}.c{flex:0 0 auto}',
      },
    ]);

    expect(findings.map(finding => finding.featureId)).toEqual(['text-decoration']);
  });

  it('reports CSS features that Obsidian review only partially supports', () => {
    const findings = findPartialCssSupportFeatures([
      {
        file: 'src/style/example.css',
        contents: [
          '.section {',
          '  display: contents;',
          '  color: var(--text-normal);',
          '}',
          '/* display: contents is fine inside comments */',
        ].join('\n'),
      },
    ]);

    expect(findings).toEqual([
      {
        declaration: 'display: contents;',
        featureId: 'css-display-contents',
        file: 'src/style/example.css',
        line: 2,
        message:
          'Unexpected browser feature "css-display-contents" is only partially supported by Obsidian 1.11.4',
      },
    ]);
  });
});
