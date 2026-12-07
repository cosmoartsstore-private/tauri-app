import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';

const SOURCE_ROOT = path.resolve(process.cwd(), 'src');
const RUST_SOURCE_ROOT = path.resolve(process.cwd(), 'src-tauri', 'src');
const CLICKABLE_GENERIC_TAGS = new Set(['div', 'span', 'tr', 'td', 'li', 'section', 'article']);
const INVALID_BUTTON_DESCENDANTS = new Set([
  'a',
  'article',
  'aside',
  'button',
  'div',
  'footer',
  'header',
  'input',
  'main',
  'nav',
  'ol',
  'p',
  'section',
  'select',
  'table',
  'textarea',
  'ul',
]);

interface AstNode {
  type: string;
  start?: number;
  [key: string]: unknown;
}

function isAstNode(value: unknown): value is AstNode {
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
}

function collectFiles(root: string, extensions: ReadonlySet<string>): string[] {
  const files: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'testing' || entry.name === 'coverage') continue;
      const filePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(filePath);
      } else if (
        extensions.has(path.extname(entry.name)) &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.endsWith('.test.tsx')
      ) {
        files.push(filePath);
      }
    }
  };
  visit(root);
  return files;
}

/** cfg(test)のfile参照だけから到達するRust sourceを区別し、通常参照と共有するfileは検査へ残す。 */
function getProductionRustFiles(sources: ReadonlyMap<string, string>): string[] {
  const directTestTargets = new Set<string>();
  const ordinaryTargets = new Map<string, string[]>();
  const allTargets = new Map<string, string[]>();
  const resolveTarget = (
    owner: string,
    included: string | undefined,
    module: string | undefined,
  ): string | null => {
    const dir = path.dirname(owner);
    if (included !== undefined) {
      const target = path.resolve(dir, included);
      return sources.has(target) ? target : null;
    }
    if (module === undefined) return null;
    const ownerStem = path.basename(owner, '.rs');
    const candidates = [
      path.resolve(dir, `${module}.rs`),
      path.resolve(dir, module, 'mod.rs'),
      path.resolve(dir, ownerStem, `${module}.rs`),
      path.resolve(dir, ownerStem, module, 'mod.rs'),
    ];
    return candidates.find((candidate) => sources.has(candidate)) ?? null;
  };
  const targets = (owner: string, source: string) =>
    [...source.matchAll(/\binclude!\(\s*"([^"]+)"\s*\)\s*;|\bmod\s+([A-Za-z_]\w*)\s*;/g)]
      .map((match) => resolveTarget(owner, match[1], match[2]))
      .filter((file): file is string => file !== null);
  for (const [file, source] of sources) {
    const ordinary = source.replace(
      /^\s*#\[cfg\(test\)\]\s*(?:include!\(\s*"([^"]+)"\s*\)\s*;|mod\s+([A-Za-z_]\w*)\s*;)/gm,
      (_item, included: string | undefined, module: string | undefined) => {
        const target = resolveTarget(file, included, module);
        if (target !== null) directTestTargets.add(target);
        return '';
      },
    );
    const ordinaryWithoutMessages = ordinary.replace(
      /\binclude!\(\s*concat!\(\s*env!\(\s*"OUT_DIR"\s*\)\s*,\s*"\/messages\.rs"\s*\)\s*\)\s*;/g,
      '',
    );
    if (
      /\binclude!/.test(ordinaryWithoutMessages.replace(/\binclude!\(\s*"[^"]+"\s*\)\s*;/g, '')) ||
      /#\[path\s*=/.test(source)
    ) {
      return [...sources.keys()];
    }
    ordinaryTargets.set(file, targets(file, ordinary));
    allTargets.set(file, targets(file, source));
  }
  const testOnly = new Set(directTestTargets);
  const testQueue = [...testOnly];
  for (let index = 0; index < testQueue.length; index++) {
    for (const target of allTargets.get(testQueue[index]) ?? []) {
      if (!testOnly.has(target)) {
        testOnly.add(target);
        testQueue.push(target);
      }
    }
  }
  const productionQueue = [...sources.keys()].filter((file) => !testOnly.has(file));
  for (let index = 0; index < productionQueue.length; index++) {
    for (const target of ordinaryTargets.get(productionQueue[index]) ?? []) {
      if (testOnly.delete(target)) productionQueue.push(target);
    }
  }
  return [...sources.keys()].filter((file) => !testOnly.has(file));
}

function getJsxTagName(nameNode: unknown): string {
  if (!isAstNode(nameNode)) return '';
  if (nameNode.type === 'JSXIdentifier' && typeof nameNode.name === 'string') return nameNode.name;
  if (nameNode.type === 'JSXMemberExpression') {
    return `${getJsxTagName(nameNode.object)}.${getJsxTagName(nameNode.property)}`;
  }
  if (nameNode.type === 'JSXNamespacedName') {
    return `${getJsxTagName(nameNode.namespace)}:${getJsxTagName(nameNode.name)}`;
  }
  return '';
}

function getJsxAttributeName(attribute: AstNode): string | null {
  if (attribute.type !== 'JSXAttribute' || !isAstNode(attribute.name)) return null;
  return getJsxTagName(attribute.name) || null;
}

function getJsxStringLiteralValue(attribute: AstNode): string | null {
  if (!isAstNode(attribute.value)) return null;
  if (attribute.value.type === 'Literal' && typeof attribute.value.value === 'string') {
    return attribute.value.value;
  }
  return null;
}

function containsIntrinsicDescendant(children: unknown, tagNames: ReadonlySet<string>): boolean {
  let found = false;
  const visit = (value: unknown): void => {
    if (found) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!isAstNode(value)) return;
    if (value.type === 'JSXElement' && isAstNode(value.openingElement)) {
      if (tagNames.has(getJsxTagName(value.openingElement.name))) {
        found = true;
        return;
      }
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
      visit(child);
    }
  };
  visit(children);
  return found;
}

function formatLocation(file: string, source: string, startOffset: number): string {
  const line = source.slice(0, startOffset).split('\n').length;
  return `${path.relative(process.cwd(), file)}:${line}`;
}

function auditSemanticMarkup(): string[] {
  const issues: string[] = [];
  const files = collectFiles(SOURCE_ROOT, new Set(['.tsx']));

  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const parsed = parseSync(file, source, { lang: 'tsx' });
    if (parsed.errors.length > 0) {
      issues.push(`${path.relative(process.cwd(), file)}: TSX parse failed (${parsed.errors[0].message})`);
      continue;
    }

    const visitWithAncestors = (node: unknown, jsxAncestors: readonly string[]): void => {
      if (Array.isArray(node)) {
        for (const item of node) visitWithAncestors(item, jsxAncestors);
        return;
      }
      if (!isAstNode(node)) return;

      let nextAncestors = jsxAncestors;
      if (node.type === 'JSXElement' && isAstNode(node.openingElement)) {
        const opening = node.openingElement;
        const tagName = getJsxTagName(opening.name);
        const rawAttributes = Array.isArray(opening.attributes) ? opening.attributes.filter(isAstNode) : [];
        const attributes = new Set(
          rawAttributes.map(getJsxAttributeName).filter((name): name is string => name !== null),
        );
        const location = formatLocation(file, source, typeof opening.start === 'number' ? opening.start : 0);

        if (tagName === 'button' && !attributes.has('type')) {
          issues.push(`${location} buttonにtypeがありません。`);
        }
        if (tagName === 'input' && !attributes.has('type')) {
          issues.push(`${location} inputにtypeがありません。`);
        }
        if (CLICKABLE_GENERIC_TAGS.has(tagName) && attributes.has('onClick')) {
          issues.push(`${location} クリック操作に汎用要素${tagName}を使用しています。`);
        }
        if (
          tagName === 'AppSelect' &&
          !attributes.has('ariaLabel') &&
          !attributes.has('ariaLabelledBy')
        ) {
          issues.push(`${location} AppSelectにアクセシブル名がありません。`);
        }
        if (tagName === 'main' && jsxAncestors.includes('main')) {
          issues.push(`${location} mainが入れ子になっています。`);
        }
        if (tagName === 'button' && containsIntrinsicDescendant(node.children, INVALID_BUTTON_DESCENDANTS)) {
          issues.push(`${location} buttonに構造要素または別の操作要素が含まれています。`);
        }

        const roleAttr = rawAttributes.find((attribute) => getJsxAttributeName(attribute) === 'role');
        if (
          roleAttr &&
          getJsxStringLiteralValue(roleAttr) === 'tablist' &&
          !attributes.has('aria-label') &&
          !attributes.has('aria-labelledby')
        ) {
          issues.push(`${location} tablistにアクセシブル名がありません。`);
        }

        nextAncestors = [...jsxAncestors, tagName];
      }

      for (const [key, value] of Object.entries(node)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
        visitWithAncestors(value, nextAncestors);
      }
    };

    visitWithAncestors(parsed.program, []);
  }

  return issues;
}

describe('production source invariants', () => {
  it('cfg(test)専用includeの推移先を区別し、通常のserviceの出力検査を維持する', () => {
    const file = (name: string) => path.resolve(RUST_SOURCE_ROOT, name);
    const sources = new Map([
      [
        file('lib.rs'),
        'include!(concat!(env!("OUT_DIR"), "/messages.rs"));\n#[cfg(test)]\ninclude!("helper.rs");\nmod service;',
      ],
      [file('helper.rs'), 'include!("startup.rs");'],
      [file('startup.rs'), 'eprintln!("専用診断");'],
      [file('service.rs'), 'eprintln!("本体出力");'],
    ]);
    expect(getProductionRustFiles(sources)).toEqual([file('lib.rs'), file('service.rs')]);
  });

  it.each(['unguarded', 'shared', 'dynamic'] as const)(
    'Rustの%s参照は出力検査から除外しない',
    (kind) => {
      const file = (name: string) => path.resolve(RUST_SOURCE_ROOT, name);
      const reference =
        kind === 'unguarded'
          ? 'include!("helper_tests.rs");'
          : kind === 'shared'
            ? '#[cfg(test)]\ninclude!("helper_tests.rs");\ninclude!("helper_tests.rs");'
            : '#[cfg(test)]\ninclude!("helper_tests.rs");\ninclude!(concat!("helper_", "tests.rs"));';
      const sources = new Map([
        [file('lib.rs'), reference],
        [file('helper_tests.rs'), 'include!("startup.rs");'],
        [file('startup.rs'), 'eprintln!("本体出力");'],
      ]);
      expect(getProductionRustFiles(sources)).toEqual([...sources.keys()]);
    },
  );

  it('操作と文書構造に対応するHTML・ARIA契約を維持する', () => {
    expect(auditSemanticMarkup()).toEqual([]);
  });

  it('開発者向け標準出力をproduction sourceへ追加しない', () => {
    const rustSources = new Map(
      collectFiles(RUST_SOURCE_ROOT, new Set(['.rs'])).map((file) => [
        file,
        fs.readFileSync(file, 'utf8'),
      ]),
    );
    const files = [
      ...collectFiles(SOURCE_ROOT, new Set(['.ts', '.tsx'])),
      ...getProductionRustFiles(rustSources),
    ];
    const outputPattern =
      /console\.(?:log|error|warn|info|debug)|\breportDiagnosticError\b|\b(?:println|eprintln|dbg)!/;
    const violations = files
      .filter((file) => outputPattern.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(process.cwd(), file));

    expect(violations).toEqual([]);
  });
});
