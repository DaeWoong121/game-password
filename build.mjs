// Single-file build: node build.mjs  ->  dist/index.html (+ the same file as play.html at the repo root)
// Concatenates the src modules in dependency order, strips import/export
// statements and inlines the result into src/index.template.html at /*APP*/.
// Fails if two modules declare the same top-level name (bundling rule R3).
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ORDER = ['balance', 'format', 'rng', 'logic', 'gacha', 'cards', 'battle', 'auth', 'net-fake', 'net-supabase', 'net', 'login-ui',
  'play', 'sprites', 'render', 'audio', 'ui-lobby', 'ui-round', 'ui-result', 'main'];

// Remove import/export syntax from one module's source; declarations stay.
export function stripModule(src, file = '?') {
  let out = src
    // import x from '...';  import { a, b } from "...";  (may span lines)  /  import '...';
    .replace(/^[ \t]*import\b[\s\S]*?\bfrom\s*(['"])[^'"\n]*\1[ \t]*;?/gm, '')
    .replace(/^[ \t]*import\s*(['"])[^'"\n]*\1[ \t]*;?/gm, '')
    // export { a, b as c };  export * from '...';  (may span lines)
    .replace(/^[ \t]*export\s*\{[\s\S]*?\}(?:\s*from\s*(['"])[^'"\n]*\1)?[ \t]*;?/gm, '')
    // export const / let / var / function / async function / class
    .replace(/^([ \t]*)export\s+(?=(?:async\s+)?(?:function\b|const\b|let\b|var\b|class\b))/gm, '$1');
  const left = out.match(/^[ \t]*(?:import|export)\b.*$/m);
  if (left) throw new Error(`build: unsupported module syntax in ${file}: "${left[0].trim()}"`);
  return out;
}

// Names declared at the top level (column 0) of a module, one per line.
export function topLevelNames(src) {
  const names = [];
  const re = /^(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm;
  let m;
  while ((m = re.exec(src))) names.push(m[1]);
  return names;
}

// modules: [{ file, src }] -> throws on duplicate top-level identifiers.
export function checkDuplicates(modules) {
  const seen = new Map();
  const dups = [];
  for (const { file, src } of modules) {
    for (const n of topLevelNames(src)) {
      if (seen.has(n) && seen.get(n) !== file) dups.push(`"${n}" in ${seen.get(n)} and ${file}`);
      else if (seen.has(n)) dups.push(`"${n}" twice in ${file}`);
      else seen.set(n, file);
    }
  }
  if (dups.length) throw new Error('build: duplicate top-level identifiers (R3):\n  ' + dups.join('\n  '));
}

export function bundle(modules) {
  checkDuplicates(modules);
  return modules.map(({ file, src }) => `// ---- ${file} ----\n` + stripModule(src, file).trim() + '\n').join('\n');
}

// Parse the bundle as an ES module (catches anything the regex scan missed).
function syntaxCheck(code) {
  const dir = mkdtempSync(join(tmpdir(), 'gamepw-'));
  const f = join(dir, 'bundle.mjs');
  try {
    writeFileSync(f, code);
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    throw new Error('build: bundle does not parse:\n' + String(e.stderr || e.message));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function build(root) {
  const modules = ORDER.map((n) => ({ file: n + '.js', src: readFileSync(join(root, 'src', n + '.js'), 'utf8') }));
  const code = bundle(modules);
  syntaxCheck(code);
  const tpl = readFileSync(join(root, 'src', 'index.template.html'), 'utf8');
  if (!tpl.includes('/*APP*/')) throw new Error('build: template has no /*APP*/ marker');
  if (/<\/script/i.test(code)) throw new Error('build: bundle contains "</script"');
  const html = tpl.replace('/*APP*/', () => code);
  mkdirSync(join(root, 'dist'), { recursive: true });
  writeFileSync(join(root, 'dist', 'index.html'), html);
  writeFileSync(join(root, 'play.html'), html); // GitHub Pages: the game page (index.html will be the landing page)
  return html.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const n = build(fileURLToPath(new URL('.', import.meta.url)));
    console.log(`dist/index.html + play.html written (${(n / 1024).toFixed(1)} KB)`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
