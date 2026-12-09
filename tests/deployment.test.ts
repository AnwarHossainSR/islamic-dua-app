import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

test('serverless entrypoint runs as compiled Node ESM and handles nested API requests', () => {
  const root = resolve('.');
  const scratch = join(root, 'node_modules', '.tmp');
  mkdirSync(scratch, { recursive: true });
  const output = mkdtempSync(join(scratch, 'vercel-runtime-'));
  writeFileSync(join(output, 'package.json'), '{"type":"module"}');
  function compile(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const source = join(directory, entry.name);
      if (entry.isDirectory()) {
        compile(source);
        continue;
      }
      if (!source.endsWith('.ts')) continue;
      const target = join(output, relative(root, source).replace(/\.ts$/, '.js'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(
        target,
        ts.transpileModule(readFileSync(source, 'utf8'), {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 },
        }).outputText
      );
    }
  }
  compile(join(root, 'server'));
  compile(join(root, 'api'));
  copyFileSync(join(root, 'server', 'schema.sql'), join(output, 'server', 'schema.sql'));
  const entry = readdirSync(join(output, 'api')).find((name) => name.endsWith('.js'));
  const url = pathToFileURL(join(output, 'api', entry!)).href;
  const result = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict';
    const { default: handler } = await import(${JSON.stringify(url)});
    for (const url of ['/api/auth/session', '/api/index?__path=auth%2Fsession']) {
      let status, body;
      const response = { status(code) { status = code; return this; }, json(value) { body = value; return this; } };
      await handler({ method: 'GET', url, query: { __path: 'auth/session' }, headers: {} }, response);
      assert.equal(status, 200, url);
      assert.deepEqual(body, { user: null });
    }
    console.log('Native ESM import and nested route adapter: OK');
    process.exit(0);
  `,
    ],
    {
      cwd: output,
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        VERCEL: '',
        DATABASE_URL: `file:${join(output, 'test.db').replaceAll('\\', '/')}`,
        JWT_SECRET: 'deployment-test-secret-only',
      },
      stdio: 'pipe',
    }
  );
  assert.match(result, /Native ESM import and nested route adapter: OK/);
});

test('Vercel explicitly forwards nested API routes before SPA fallback', () => {
  const config = JSON.parse(readFileSync('vercel.json', 'utf8'));
  assert.deepEqual(config.rewrites[0], {
    source: '/api/:path*',
    destination: '/api/index?__path=:path*',
  });
  assert.equal(config.functions['api/index.ts'].includeFiles, 'server/schema.sql');
});

test('serverless entrypoint type-checks using the root Vercel TypeScript configuration', () => {
  const root = resolve('.');
  const file = ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile);
  const config = ts.parseJsonConfigFileContent(file.config, ts.sys, root);
  const program = ts.createProgram([join(root, 'api', 'index.ts')], config.options);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(
    diagnostics.length,
    0,
    ts.formatDiagnostics(diagnostics, {
      getCanonicalFileName: (name) => name,
      getCurrentDirectory: () => root,
      getNewLine: () => '\n',
    })
  );
});
