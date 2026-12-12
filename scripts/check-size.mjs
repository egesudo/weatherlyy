import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

export function evaluateAssetBudget(stats, budget) {
  const failures = [];
  if (stats.jsKB > budget.maxJsKB) {
    failures.push(`Initial JS ${stats.jsKB.toFixed(2)} KB > maxJsKB ${budget.maxJsKB} KB`);
  }
  if (stats.jsGzipKB > budget.maxJsGzipKB) {
    failures.push(
      `Initial JS gzip ${stats.jsGzipKB.toFixed(2)} KB > maxJsGzipKB ${budget.maxJsGzipKB} KB`
    );
  }
  if (stats.cssKB > budget.maxCssKB) {
    failures.push(`CSS ${stats.cssKB.toFixed(2)} KB > maxCssKB ${budget.maxCssKB} KB`);
  }
  return {
    ok: failures.length === 0,
    failures,
  };
}

export function measureDistAssets(distDir) {
  const assetsDir = path.join(distDir, 'assets');
  if (!fs.existsSync(assetsDir)) {
    throw new Error(`Missing build assets directory: ${assetsDir}`);
  }

  const files = fs.readdirSync(assetsDir);
  const jsFiles = files.filter((f) => f.endsWith('.js'));
  const cssFiles = files.filter((f) => f.endsWith('.css'));

  // Initial entry JS chunk is index-*.js (fallback to largest JS chunk)
  const entryJs =
    jsFiles.find((f) => /^index-.*\.js$/i.test(f)) ??
    jsFiles.sort(
      (a, b) =>
        fs.statSync(path.join(assetsDir, b)).size -
        fs.statSync(path.join(assetsDir, a)).size
    )[0];

  if (!entryJs) {
    throw new Error('No JavaScript bundles found in dist/assets');
  }

  const jsBuf = fs.readFileSync(path.join(assetsDir, entryJs));
  const jsKB = jsBuf.byteLength / 1024;
  const jsGzipKB = zlib.gzipSync(jsBuf).byteLength / 1024;

  let totalJsKB = 0;
  for (const jf of jsFiles) {
    totalJsKB += fs.statSync(path.join(assetsDir, jf)).size / 1024;
  }

  let cssKB = 0;
  let cssGzipKB = 0;
  for (const cf of cssFiles) {
    const cBuf = fs.readFileSync(path.join(assetsDir, cf));
    cssKB += cBuf.byteLength / 1024;
    cssGzipKB += zlib.gzipSync(cBuf).byteLength / 1024;
  }

  return {
    entryJs,
    chunkCount: jsFiles.length,
    jsKB,
    jsGzipKB,
    totalJsKB,
    cssKB,
    cssGzipKB,
  };
}

function runCli() {
  const rootDir = process.cwd();
  const budgetPath = path.join(rootDir, 'perf-budget.json');
  const distDir = path.join(rootDir, 'dist');

  if (!fs.existsSync(budgetPath)) {
    console.error(`Missing perf-budget.json at ${budgetPath}`);
    process.exit(1);
  }

  const budget = JSON.parse(fs.readFileSync(budgetPath, 'utf8'));
  const stats = measureDistAssets(distDir);
  const verdict = evaluateAssetBudget(stats, budget);

  console.log(
    `[check-size] entry=${stats.entryJs} (${stats.chunkCount} JS chunks, total JS ${stats.totalJsKB.toFixed(2)} KB)`
  );
  console.log(
    `[check-size] initial JS: ${stats.jsKB.toFixed(2)} KB / budget ${budget.maxJsKB} KB`
  );
  console.log(
    `[check-size] initial JS (gzip): ${stats.jsGzipKB.toFixed(2)} KB / budget ${budget.maxJsGzipKB} KB`
  );
  console.log(
    `[check-size] CSS: ${stats.cssKB.toFixed(2)} KB (gzip ${stats.cssGzipKB.toFixed(2)} KB) / budget ${budget.maxCssKB} KB`
  );

  if (!verdict.ok) {
    for (const msg of verdict.failures) {
      console.error(`[check-size] FAIL: ${msg}`);
    }
    process.exit(1);
  }
  console.log('[check-size] PASS');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runCli();
}
