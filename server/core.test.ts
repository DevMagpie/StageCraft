import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BackendRegistry } from './backends';
import { calculateContextBreakdown } from './contextBudget';
import { resolveEffectiveSettings } from './overrides';
import {
  assertPathInside,
  normalizeStageId,
  validateFileName,
  validateProjectName,
} from './pathSafety';
import {
  createChildStage,
  createProject,
  listStageFiles,
  listToolRuns,
  saveStageOverride,
  saveToolRun,
  updateToolRunStatus,
} from './projectStore';
import { ensureBackendsYaml } from './registry';

test('pathSafety rejects traversal and normalizes stage IDs', () => {
  assert.throws(() => assertPathInside('/tmp/projects', '/tmp/projects/../etc/passwd'));
  assert.throws(() => validateProjectName('../bad'));
  assert.throws(() => validateFileName('sub/file.md'));
  assert.equal(normalizeStageId('3'), 'St_3');
  assert.equal(normalizeStageId('St_Chapter'), 'St_Chapter');
});

test('override resolution enforces deepest folder wins and never leaks to parent', () => {
  const layers = [
    { stagePath: '', label: 'Project Root', values: { temperature: 0.5, model: 'root-model' } },
    { stagePath: 'St_3/0', label: 'St_3/0', values: { temperature: 0.9 } },
  ];

  const rootResolved = resolveEffectiveSettings(
    { backend: 'lorem_ipsum', temperature: 0.7, num_ctx: 4096 },
    '',
    layers
  );
  assert.equal(rootResolved.values.temperature, 0.5);
  assert.equal(rootResolved.provenance.temperature.sourcePath, '');

  const childResolved = resolveEffectiveSettings(
    { backend: 'lorem_ipsum', temperature: 0.7, num_ctx: 4096 },
    'St_3/0/St_Scene/0',
    layers
  );
  assert.equal(childResolved.values.temperature, 0.9);
  assert.equal(childResolved.values.model, 'root-model');
  assert.equal(childResolved.provenance.temperature.sourcePath, 'St_3/0');
  assert.equal(childResolved.provenance.model.sourcePath, '');
});

test('context budget accounts for system, files, prompt, and free tokens', () => {
  const breakdown = calculateContextBreakdown({
    maxContextTokens: 2048,
    systemPrompt: 'You are a helpful collaborator.',
    selectedFiles: [{ name: 'outline.md', content: 'A short story outline with four beats.' }],
    prompt: 'Write opening paragraph.',
  });
  assert.equal(breakdown.maxContextTokens, 2048);
  assert.ok(breakdown.usedTokens > 0);
  assert.equal(breakdown.usedTokens + breakdown.freeTokens, 2048);
  assert.equal(breakdown.fileBreakdown.length, 1);
});

test('backends.yaml bootstrapper creates commented Ollama block and rejects unreachable Ollama', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-backends-'));
  try {
    const parsed = await ensureBackendsYaml(tmpDir);
    const raw = await fs.readFile(path.join(tmpDir, 'backends.yaml'), 'utf8');
    assert.ok(raw.includes('# ollama:'));
    assert.equal(parsed.active_backend, 'lorem_ipsum');

    const registry = new BackendRegistry({
      active_backend: 'ollama',
      defaults: {},
      backends: {
        ollama: {
          type: 'ollama',
          enabled: true,
          endpoint: 'http://127.0.0.1:19999',
          default_model: 'llama3.1:8b',
          timeout_ms: 1000,
        },
      },
    });
    const ollama = registry.getBackend('ollama');
    await assert.rejects(
      () =>
        ollama.generate({
          model: 'llama3.1:8b',
          systemPrompt: 'test',
          contextFiles: [],
          prompt: 'hello',
          history: [],
          temperature: 0.7,
          numCtx: 4096,
          maxTokens: 256,
        }),
      /Request rejected:/
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('stage creation uses iteration folders, excludes child stages from file list, and preserves rejected AI runs', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-store-'));
  try {
    await createProject(tmpDir, 'TestBook', false);
    const st0 = await createChildStage(tmpDir, 'TestBook', '', '3');
    const st1 = await createChildStage(tmpDir, 'TestBook', '', '3');
    assert.equal(st0.stagePath, 'St_3/0');
    assert.equal(st1.stagePath, 'St_3/1');

    // Root file listing must NOT include St_3 folders
    const rootFiles = await listStageFiles(tmpDir, 'TestBook', '');
    assert.ok(rootFiles.some((f) => f.name === 'outline.md'));
    assert.ok(!rootFiles.some((f) => f.name.startsWith('St_')));

    // Overrides in St_3/0 do not affect Root
    await saveStageOverride(tmpDir, 'TestBook', 'St_3/0', { temperature: 0.25 });
    const filesInSt0 = await listStageFiles(tmpDir, 'TestBook', 'St_3/0');
    assert.ok(filesInSt0.some((f) => f.name === 'Ov_settings.yaml'));

    // Save two AI runs and reject the first: rejected run must remain retrievable
    const now = new Date().toISOString();
    const run0 = await saveToolRun(tmpDir, 'TestBook', 'St_3/0', 'single_shot_ai', 'To_', {
      toolId: 'single_shot_ai',
      prefix: 'To_',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      prompt: 'First draft',
      output: 'First draft text',
      hasWarning: false,
      contextFiles: [],
      messages: [],
      tokenUsage: { promptTokens: 10, completionTokens: 20, totalTokens: 30, maxContextTokens: 4096 },
    });
    assert.equal(run0.run.folderName, 'To_single_shot_ai/0');

    await updateToolRunStatus(
      tmpDir,
      'TestBook',
      'St_3/0',
      'single_shot_ai',
      'To_',
      0,
      'rejected'
    );

    const run1 = await saveToolRun(tmpDir, 'TestBook', 'St_3/0', 'single_shot_ai', 'To_', {
      toolId: 'single_shot_ai',
      prefix: 'To_',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      prompt: 'Second draft',
      output: 'Second draft text',
      hasWarning: false,
      contextFiles: [],
      messages: [],
      tokenUsage: { promptTokens: 12, completionTokens: 25, totalTokens: 37, maxContextTokens: 4096 },
    });
    assert.equal(run1.run.folderName, 'To_single_shot_ai/1');

    const runs = await listToolRuns(tmpDir, 'TestBook', 'St_3/0', 'single_shot_ai', 'To_');
    assert.equal(runs.length, 2);
    const rejectedRun = runs.find((r) => r.runIndex === 0);
    assert.equal(rejectedRun?.status, 'rejected');
    assert.equal(rejectedRun?.output, 'First draft text');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Like-With-Like template chain merges beneath physical Ov_ overrides and recommends exact physical children', async () => {
  const { DEFAULT_REGISTRY } = await import('./registry');
  const { extractStageIdFromPath, getRecommendedChildStages, resolveStageTemplateChain } =
    await import('./stageTemplates');

  assert.equal(extractStageIdFromPath('St_0/0/St_1/0/St_4/0/St_6/0'), 'St_6');
  const tpl = resolveStageTemplateChain(DEFAULT_REGISTRY, 'St_6');
  assert.equal(tpl.familyId, 'StageWorldBuilding');
  assert.equal(tpl.familyLabel, 'World Building');

  const resolved = resolveEffectiveSettings(
    { temperature: 0.7 },
    'St_0/0/St_1/0/St_4/0/St_6/0',
    [
      {
        stagePath: 'St_0/0/St_1/0/St_4/0',
        label: 'St_4/0',
        values: { temperature: 0.45 },
      },
    ],
    tpl.inheritanceChain
  );
  // Physical Ov_ override beats Like-With-Like family default (0.3)
  assert.equal(resolved.values.temperature, 0.45);
  assert.equal(resolved.provenance.temperature.sourceLayer, 'override');
  // System prompt comes from Like-With-Like template family
  assert.equal(resolved.provenance.system_prompt.sourceLayer, 'template');

  const arcChildren = getRecommendedChildStages(DEFAULT_REGISTRY, 'St_4').map((s) => s.id);
  assert.deepEqual(arcChildren, ['St_5', 'St_6', 'St_7']);
  const sceneChildren = getRecommendedChildStages(DEFAULT_REGISTRY, 'St_10').map((s) => s.id);
  assert.deepEqual(sceneChildren, ['St_11', 'St_12']);
});

test('St_12 beat-by-beat supports all 4 downstream modes, warning dismissal, and scene assembly', async () => {
  const {
    applyDownstreamBeatChange,
    assembleSceneProse,
    buildDeltaWarning,
    getBeatWorkspaceState,
    updateBeatRunMeta,
    writeBeatRun,
  } = await import('./beatStore');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-beats-'));
  try {
    await createProject(tmpDir, 'BeatBook', true);
    const st12Path = 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_12/0';
    const now = new Date().toISOString();

    for (const idx of [0, 1, 2]) {
      const saved = await writeBeatRun(tmpDir, 'BeatBook', st12Path, idx, {
        status: 'accepted',
        createdAt: now,
        updatedAt: now,
        backend: 'lorem_ipsum',
        model: 'lorem-editorial-v1',
        prompt: `Beat ${idx}`,
        output: `Prose for beat ${idx}.`,
        hasWarning: idx === 0,
        upwardWarning:
          idx === 0
            ? buildDeltaWarning({
                sourceStagePath: st12Path,
                targetStagePath: 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_11/0',
                targetLabel: 'St_11/0',
                summary: 'New brass key prop mentioned.',
              })
            : undefined,
        contextFiles: [],
        messages: [],
        tokenUsage: { promptTokens: 10, completionTokens: 10, totalTokens: 20, maxContextTokens: 4096 },
      });
      if (idx === 0) {
        // Dismiss warning on beat 0
        let ws = await getBeatWorkspaceState(tmpDir, 'BeatBook', st12Path);
        assert.equal(ws.upwardWarnings.length, 1);
        await updateBeatRunMeta(tmpDir, 'BeatBook', st12Path, 0, saved.run.runIndex, {
          upwardWarning: { ...saved.run.upwardWarning!, dismissed: true },
        });
        ws = await getBeatWorkspaceState(tmpDir, 'BeatBook', st12Path);
        assert.equal(ws.upwardWarnings.length, 0);
      }
    }

    // Mode 1: mark_stale
    await applyDownstreamBeatChange(tmpDir, 'BeatBook', st12Path, 0, 'mark_stale');
    let ws = await getBeatWorkspaceState(tmpDir, 'BeatBook', st12Path);
    assert.equal(ws.beats[1].stale, true);
    assert.equal(ws.beats[2].stale, true);

    // Mode 2: ignore ("trust me") clears stale flags without touching prose
    await applyDownstreamBeatChange(tmpDir, 'BeatBook', st12Path, 0, 'ignore');
    ws = await getBeatWorkspaceState(tmpDir, 'BeatBook', st12Path);
    assert.equal(ws.beats[1].stale, false);
    assert.equal(ws.beats[1].activeRun?.output, 'Prose for beat 1.');

    // Mode 3: resummarize_only writes scene_delta.md while keeping beats intact
    const resumm = await applyDownstreamBeatChange(tmpDir, 'BeatBook', st12Path, 0, 'resummarize_only');
    assert.equal(resumm.deltaWritten, true);

    // Mode 4: reset_later archives beats 1 & 2 as rejected (still preserved!)
    await applyDownstreamBeatChange(tmpDir, 'BeatBook', st12Path, 0, 'reset_later');
    ws = await getBeatWorkspaceState(tmpDir, 'BeatBook', st12Path);
    assert.equal(ws.beats[0].status, 'accepted');
    assert.equal(ws.beats[1].status, 'rejected');
    assert.equal(ws.beats[1].runs[0].output, 'Prose for beat 1.');
    assert.equal(ws.beats[2].status, 'rejected');

    // Assemble scene includes beat 0 and notes missing beats 1 & 2
    const assembled = await assembleSceneProse(tmpDir, 'BeatBook', st12Path);
    assert.ok(assembled.assembledProse.includes('Prose for beat 0.'));
    assert.deepEqual(assembled.missingOrStaleIndices, [1, 2]);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('server.yaml bootstraps defaults, applies env overrides, validates port, and enforces expected_domain + CORS', async () => {
  const {
    ensureServerConfigYaml,
    isHostAllowed,
    isOriginAllowed,
    normalizeExpectedDomain,
  } = await import('./serverConfig');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-servercfg-'));
  try {
    // Default bootstrap ignores unrelated container PORT env var and keeps port 3000
    const initial = await ensureServerConfigYaml(tmpDir, {
      env: { PORT: '8080' } as unknown as NodeJS.ProcessEnv,
    });
    assert.equal(initial.config.port, 3000);
    assert.equal(initial.config.host, '0.0.0.0');
    assert.equal(initial.config.expected_domain, '');

    // YAML changes take effect on reload
    await fs.writeFile(
      initial.configPath,
      [
        'host: "127.0.0.1"',
        'port: 4123',
        'expected_domain: "https://Writing.Example.com/"',
        'allow_loopback: true',
        'allowed_origins:',
        '  - "https://companion.example.com"',
        'trust_proxy: false',
        'max_request_body_mb: 12',
      ].join('\n'),
      'utf8'
    );

    const reloaded = await ensureServerConfigYaml(tmpDir, {
      env: {} as NodeJS.ProcessEnv,
    });
    assert.equal(reloaded.config.host, '127.0.0.1');
    assert.equal(reloaded.config.port, 4123);
    assert.equal(reloaded.config.expected_domain, 'writing.example.com');
    assert.equal(reloaded.config.trust_proxy, false);
    assert.equal(reloaded.config.max_request_body_mb, 12);

    // Explicit STAGECRAFT_* env vars override server.yaml
    const envOverridden = await ensureServerConfigYaml(tmpDir, {
      env: {
        STAGECRAFT_PORT: '4500',
        STAGECRAFT_EXPECTED_DOMAIN: 'studio.local:4500',
      } as unknown as NodeJS.ProcessEnv,
    });
    assert.equal(envOverridden.config.port, 4500);
    assert.equal(envOverridden.config.expected_domain, 'studio.local:4500');

    // Invalid port throws explicit error
    await assert.rejects(
      () =>
        ensureServerConfigYaml(tmpDir, {
          env: { STAGECRAFT_PORT: '70000' } as unknown as NodeJS.ProcessEnv,
        }),
      /Invalid server port/
    );

    // Host header & CORS checks
    assert.equal(normalizeExpectedDomain('https://App.Domain.Test:8443/'), 'app.domain.test:8443');
    assert.equal(isHostAllowed('writing.example.com', reloaded.config).allowed, true);
    assert.equal(isHostAllowed('localhost:4123', reloaded.config).allowed, true);
    assert.equal(isHostAllowed('evil.attacker.test', reloaded.config).allowed, false);
    assert.equal(isHostAllowed('studio.local:9999', envOverridden.config).allowed, false);
    assert.equal(isHostAllowed('studio.local:4500', envOverridden.config).allowed, true);

    assert.equal(isOriginAllowed('https://writing.example.com', reloaded.config), true);
    assert.equal(isOriginAllowed('https://companion.example.com', reloaded.config), true);
    assert.equal(isOriginAllowed('https://evil.attacker.test', reloaded.config), false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('keep_alive normalization, GPU percent calculation, and comment-preserving backends.yaml updates', async () => {
  const { computeGpuPercent } = await import('./backends');
  const { ensureBackendsYaml, normalizeKeepAlive, updateBackendsKeepAliveYaml } = await import(
    './registry'
  );

  assert.deepEqual(normalizeKeepAlive('5m'), { apiValue: '5m', label: '5m' });
  assert.deepEqual(normalizeKeepAlive('1h30m'), { apiValue: '1h30m', label: '1h30m' });
  assert.deepEqual(normalizeKeepAlive(0), { apiValue: 0, label: '0' });
  assert.deepEqual(normalizeKeepAlive(-1), { apiValue: -1, label: '-1' });
  assert.deepEqual(normalizeKeepAlive(120), { apiValue: 120, label: '120s' });
  assert.throws(() => normalizeKeepAlive('forever'));
  assert.throws(() => normalizeKeepAlive(-5));

  assert.equal(computeGpuPercent(0, 0), 0);
  assert.equal(computeGpuPercent(1000, 850), 85);
  assert.equal(computeGpuPercent(1000, 1200), 100);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-keepalive-'));
  try {
    await ensureBackendsYaml(tmpDir);
    const updated = await updateBackendsKeepAliveYaml(tmpDir, '30m');
    assert.equal(updated.defaults?.keep_alive, '30m');
    const raw = await fs.readFile(path.join(tmpDir, 'backends.yaml'), 'utf8');
    assert.ok(raw.includes('# ollama:'), 'Commented # ollama: block must be preserved');
    assert.ok(raw.includes('30m'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('OllamaBackend queries /api/ps GPU split, unloads via keep_alive=0, and streams swap + tok/s telemetry', async () => {
  const { OllamaBackend } = await import('./backends');
  const originalFetch = globalThis.fetch;

  const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? 'GET';
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ url, method, body });

    if (url.endsWith('/api/ps')) {
      return new Response(
        JSON.stringify({
          models: [
            {
              name: 'llama3.1:8b',
              size: 5_000_000_000,
              size_vram: 4_000_000_000,
              expires_at: new Date(Date.now() + 300_000).toISOString(),
              details: { parameter_size: '8B', quantization_level: 'Q4_K_M' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/api/generate')) {
      return new Response(JSON.stringify({ done: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.endsWith('/api/chat')) {
      const ndjson =
        [
          JSON.stringify({ message: { content: 'Hello ' }, done: false }),
          JSON.stringify({
            message: { content: 'world.' },
            done: true,
            prompt_eval_count: 100,
            prompt_eval_duration: 200_000_000,
            eval_count: 50,
            eval_duration: 500_000_000,
            load_duration: 1_200_000_000,
            total_duration: 1_900_000_000,
          }),
        ].join('\n') + '\n';
      return new Response(ndjson, {
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson' },
      });
    }

    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const backend = new OllamaBackend('ollama', {
      enabled: true,
      endpoint: 'http://127.0.0.1:11434',
      default_model: 'llama3.1:8b',
      keep_alive: '15m',
      timeout_ms: 5000,
    });

    const running = await backend.listRunningModels();
    assert.equal(running.length, 1);
    assert.equal(running[0].name, 'llama3.1:8b');
    assert.equal(running[0].gpuPercent, 80);

    const unloaded = await backend.unloadModel('llama3.1:8b');
    assert.deepEqual(unloaded.unloaded, ['llama3.1:8b']);
    const unloadCall = calls.find((c) => c.url.endsWith('/api/generate'));
    assert.equal(unloadCall?.body?.keep_alive, 0);
    assert.equal(unloadCall?.body?.model, 'llama3.1:8b');

    const events: Array<{ type: string; phase?: string; previousModel?: string }> = [];
    const result = await backend.generateStream(
      {
        model: 'mistral:7b',
        systemPrompt: 'Sys',
        contextFiles: [],
        prompt: 'Write a line.',
        history: [],
        temperature: 0.7,
        numCtx: 4096,
        maxTokens: 128,
        keepAlive: '30m',
      },
      (ev) => events.push({ type: ev.type, phase: ev.type === 'status' ? ev.phase : undefined, previousModel: ev.type === 'status' ? ev.previousModel : undefined })
    );

    const swapEvent = events.find((e) => e.phase === 'swapping');
    assert.ok(swapEvent, 'Expected swapping event when requesting a different model');
    assert.equal(swapEvent.previousModel, 'llama3.1:8b');

    assert.equal(result.output, 'Hello world.');
    assert.equal(result.telemetry?.tokensPerSecond, 100);
    assert.equal(result.telemetry?.loadDurationMs, 1200);
    const chatCall = calls.find((c) => c.url.endsWith('/api/chat'));
    assert.equal(chatCall?.body?.keep_alive, '30m');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
