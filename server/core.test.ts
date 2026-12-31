import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BackendRegistry,
  buildOllamaMessages,
  GenerationTimeoutError,
  IdleTimeoutController,
  LoremIpsumBackend,
  OllamaBackend,
} from './backends';
import { calculateContextBreakdown } from './contextBudget';
import {
  buildBeatAutoContextFiles,
  loadProjectContextFiles,
} from './contextFiles';
import { resolveEffectiveSettings } from './overrides';
import {
  extractUserContextPaths,
  normalizeContextPaths,
  resolveAvailableContextPaths,
} from '../src/shared/contextPaths';
import {
  assertPathInside,
  normalizeStageId,
  validateFileName,
  validateProjectName,
} from './pathSafety';
import {
  createChildStage,
  createProject,
  deleteStageLayer,
  getStageEffectiveSettings,
  listProjectContextFiles,
  listStageFiles,
  listToolRuns,
  readProjectContextFile,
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

test('authorship.yaml tracks word-level human vs AI splits, excludes rejected AI drafts, and derives scene_assembled.md without double counting', async () => {
  const {
    AUTHORSHIP_SIDECAR_FILE,
    computeUpdatedFileAttribution,
    countRetainedWords,
    countWords,
    overrideFileAuthorshipOrigin,
    readAuthorshipManifest,
    syncProjectAuthorship,
  } = await import('./authorship');
  const { writeStageFile } = await import('./projectStore');
  const { assembleSceneProse, writeBeatRun } = await import('./beatStore');

  // 1. Pure word-diff attribution math
  assert.equal(countWords('  one two   three\nfour '), 4);
  assert.equal(countRetainedWords('the foggy pier was quiet', 'the quiet harbor was foggy today'), 4);

  const aiDraft = computeUpdatedFileAttribution({
    previousText: '',
    nextText: 'fog clung to the basalt pier at dawn',
    editor: 'ai',
    fileKind: 'ai-run',
    replaceAll: true,
    model: 'lorem-editorial-v1',
  });
  assert.equal(aiDraft.origin, 'ai');
  assert.equal(aiDraft.aiWords, 8);
  assert.equal(aiDraft.humanWords, 0);

  const humanEdited = computeUpdatedFileAttribution({
    previousRecord: aiDraft,
    previousText: 'fog clung to the basalt pier at dawn',
    nextText: 'fog clung to the pier while Maren counted each muffled bell',
    editor: 'human',
    fileKind: 'ai-run',
  });
  assert.equal(humanEdited.origin, 'mixed');
  assert.equal(humanEdited.aiWords, 5); // fog, clung, to, the, pier
  assert.equal(humanEdited.humanWords, 6); // while, Maren, counted, each, muffled, bell

  // 2. End-to-end sidecar on disk
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-authorship-'));
  try {
    await createProject(tmpDir, 'AuthBook', false);
    const initial = await readAuthorshipManifest(tmpDir, 'AuthBook');
    assert.ok(initial, 'authorship.yaml must be created with project');
    assert.equal(initial.summary.humanPercent, 100);
    assert.equal(initial.summary.aiWords, 0);
    assert.ok(!initial.files[AUTHORSHIP_SIDECAR_FILE]);

    // Refuse direct overwrite of managed sidecar
    await assert.rejects(
      () => writeStageFile(tmpDir, 'AuthBook', '', AUTHORSHIP_SIDECAR_FILE, 'bad: true'),
      /managed automatically/
    );

    // Save AI run (10 words) and reject it -> must be excluded from project totals
    const now = new Date().toISOString();
    const aiRun = await saveToolRun(tmpDir, 'AuthBook', '', 'single_shot_ai', 'To_', {
      toolId: 'single_shot_ai',
      prefix: 'To_',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      prompt: 'Draft something',
      output: 'one two three four five six seven eight nine ten',
      hasWarning: false,
      contextFiles: [],
      messages: [],
      tokenUsage: { promptTokens: 5, completionTokens: 10, totalTokens: 15, maxContextTokens: 4096 },
    });
    let manifest = await readAuthorshipManifest(tmpDir, 'AuthBook');
    assert.equal(manifest?.summary.aiWords, 10);

    await updateToolRunStatus(tmpDir, 'AuthBook', '', 'single_shot_ai', 'To_', aiRun.run.runIndex, 'rejected');
    manifest = await readAuthorshipManifest(tmpDir, 'AuthBook');
    assert.equal(manifest?.summary.aiWords, 0);
    assert.equal(manifest?.summary.excludedRejectedAiWords, 10);

    // St_12 beats: 1 AI beat (6 words) + 1 manual human beat (4 words)
    const st12Path = 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_12/0';
    await fs.mkdir(path.join(tmpDir, 'AuthBook', st12Path), { recursive: true });
    await writeBeatRun(tmpDir, 'AuthBook', st12Path, 0, {
      status: 'accepted',
      createdAt: now,
      updatedAt: now,
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      prompt: 'Draft beat 0',
      output: 'alpha beta gamma delta epsilon zeta',
      hasWarning: false,
      contextFiles: [],
      messages: [],
      tokenUsage: { promptTokens: 4, completionTokens: 6, totalTokens: 10, maxContextTokens: 4096 },
    });
    await writeBeatRun(tmpDir, 'AuthBook', st12Path, 1, {
      status: 'accepted',
      createdAt: now,
      updatedAt: now,
      backend: 'manual',
      model: 'human-author',
      prompt: '[Author-written beat]',
      output: 'hand written human prose',
      hasWarning: false,
      contextFiles: [],
      messages: [],
      tokenUsage: { promptTokens: 0, completionTokens: 4, totalTokens: 4, maxContextTokens: 4096 },
    });

    await assembleSceneProse(tmpDir, 'AuthBook', st12Path);
    manifest = await readAuthorshipManifest(tmpDir, 'AuthBook');
    const assembledKey = `${st12Path}/scene_assembled.md`;
    assert.equal(manifest?.files[assembledKey]?.origin, 'mixed');
    assert.equal(manifest?.files[assembledKey]?.humanWords, 4);
    assert.equal(manifest?.files[assembledKey]?.aiWords, 6);
    assert.equal(manifest?.files[assembledKey]?.derived, true);

    // Project totals must NOT double-count scene_assembled.md!
    const expectedAiFromBeat0Only = 6;
    assert.equal(manifest?.summary.aiWords, expectedAiFromBeat0Only);

    // Manual override on outline.md flips it to AI
    manifest = await overrideFileAuthorshipOrigin({
      projectsDir: tmpDir,
      projectName: 'AuthBook',
      relativeToProject: 'outline.md',
      origin: 'ai',
    });
    assert.equal(manifest.files['outline.md'].origin, 'ai');
    assert.equal(manifest.files['outline.md'].humanWords, 0);

    // Rescan preserves manual override when file word count is unchanged
    const rescanned = await syncProjectAuthorship(tmpDir, 'AuthBook', { forceWrite: true });
    assert.equal(rescanned.files['outline.md'].origin, 'ai');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('resolveEffectiveSettings syncs model to backend default when backend overrides at a higher layer', () => {
  const defaults = { backend: 'lorem_ipsum', model: 'lorem-editorial-v1' };
  const backendDefaults = {
    lorem_ipsum: 'lorem-editorial-v1',
    ollama: 'llama3.2:latest',
  };

  // Child overrides backend without specifying model -> syncs to ollama default
  const switchedOnly = resolveEffectiveSettings(
    defaults,
    'St_0/0',
    [{ stagePath: 'St_0/0', label: 'St_0/0', values: { backend: 'ollama' } }],
    [],
    backendDefaults
  );
  assert.equal(switchedOnly.values.backend, 'ollama');
  assert.equal(switchedOnly.values.model, 'llama3.2:latest');
  assert.equal(switchedOnly.provenance.model.isOverride, false);

  // Child overrides both backend and model -> explicit model wins
  const switchedBoth = resolveEffectiveSettings(
    defaults,
    'St_0/0',
    [
      {
        stagePath: 'St_0/0',
        label: 'St_0/0',
        values: { backend: 'ollama', model: 'mistral:7b' },
      },
    ],
    [],
    backendDefaults
  );
  assert.equal(switchedBoth.values.backend, 'ollama');
  assert.equal(switchedBoth.values.model, 'mistral:7b');
  assert.equal(switchedBoth.provenance.model.isOverride, true);
});

test('IdleTimeoutController resets on activity and aborts after inactivity', async () => {
  let triggered = 0;
  const idle = new IdleTimeoutController(80, () => {
    triggered += 1;
  });

  // Keep resetting every 40ms across 160ms (> 2x timeout)
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 40));
    idle.reset();
  }
  assert.equal(idle.timedOut, false);
  assert.equal(triggered, 0);

  // Wait past inactivity limit
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(idle.timedOut, true);
  assert.equal(idle.signal.aborted, true);
  assert.equal(triggered, 1);
  idle.clear();
});

test('OllamaBackend.generateStream resets idle timeout during active streaming and preserves partial output on stall', async () => {
  let mode: 'active' | 'stall' = 'active';
  const server = http.createServer((req, res) => {
    if (req.url === '/api/ps') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'test-model', size: 1000, size_vram: 1000 }] }));
      return;
    }
    if (req.url === '/api/chat') {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        if (mode === 'active') {
          const chunks = ['One ', 'two ', 'three ', 'four ', 'done.'];
          let i = 0;
          const interval = setInterval(() => {
            if (res.writableEnded || res.destroyed) {
              clearInterval(interval);
              return;
            }
            const isLast = i === chunks.length - 1;
            res.write(
              JSON.stringify({
                message: { content: chunks[i] },
                done: isLast,
                ...(isLast ? { eval_count: 5, eval_duration: 1_500_000_000 } : {}),
              }) + '\n'
            );
            i += 1;
            if (isLast) {
              clearInterval(interval);
              res.end();
            }
          }, 300);
        } else {
          res.write(JSON.stringify({ message: { content: 'Partial opening ' }, done: false }) + '\n');
          setTimeout(() => {
            if (!res.writableEnded && !res.destroyed) {
              res.write(JSON.stringify({ message: { content: 'sentence before stall.' }, done: false }) + '\n');
            }
          }, 200);
          // Intentionally keep connection open without further data so idle timeout triggers
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');
  const endpoint = `http://127.0.0.1:${address.port}`;

  try {
    const backend = new OllamaBackend('ollama_test', {
      endpoint,
      default_model: 'test-model',
      timeout_ms: 1000,
    });

    // 1. Active stream lasts ~1.5s (> 1s timeout), completes without timing out
    const result = await backend.generateStream(
      {
        model: 'test-model',
        systemPrompt: 'sys',
        contextFiles: [],
        prompt: 'hello',
        history: [],
        temperature: 0.7,
        numCtx: 2048,
        maxTokens: 128,
      },
      () => {}
    );
    assert.equal(result.output, 'One two three four done.');

    // 2. Stalled stream throws GenerationTimeoutError with preserved partial output
    mode = 'stall';
    await assert.rejects(
      () =>
        backend.generateStream(
          {
            model: 'test-model',
            systemPrompt: 'sys',
            contextFiles: [],
            prompt: 'stall please',
            history: [],
            temperature: 0.7,
            numCtx: 2048,
            maxTokens: 128,
          },
          () => {}
        ),
      (err: unknown) => {
        assert(err instanceof GenerationTimeoutError, 'Expected GenerationTimeoutError');
        assert.equal(err.timedOut, true);
        assert.equal(err.partialOutput, 'Partial opening sentence before stall.');
        assert.equal(err.tokens, 2);
        return true;
      }
    );
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('listProjectContextFiles and readProjectContextFile support cross-stage files and run outputs while blocking unsafe/excluded paths', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-context-'));
  try {
    await createProject(tmpDir, 'ContextBook', true);
    const st0Path = 'St_0/0';
    const st12Path = 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_12/0';

    // Save an override file and a dotfile inside St_0/0 — both must be excluded
    await saveStageOverride(tmpDir, 'ContextBook', st0Path, { temperature: 0.4 });
    await fs.writeFile(path.join(tmpDir, 'ContextBook', st0Path, '.secret.md'), 'hidden', 'utf8');

    // Save an AI run output under St_12/0/To_single_shot_ai/0/output.md
    const now = new Date().toISOString();
    await saveToolRun(tmpDir, 'ContextBook', st12Path, 'single_shot_ai', 'To_', {
      toolId: 'single_shot_ai',
      prefix: 'To_',
      status: 'accepted',
      createdAt: now,
      updatedAt: now,
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      prompt: 'Draft note',
      output: 'Run output context text.',
      hasWarning: false,
      contextFiles: [],
      messages: [],
      tokenUsage: { promptTokens: 5, completionTokens: 5, totalTokens: 10, maxContextTokens: 4096 },
    });

    const entries = await listProjectContextFiles(tmpDir, 'ContextBook');
    const paths = entries.map((e) => e.relativePath);

    assert.ok(paths.includes('outline.md'));
    assert.ok(paths.includes('St_0/0/premise.md'));
    const runOutputPath = `${st12Path}/To_single_shot_ai/0/output.md`;
    const runEntry = entries.find((e) => e.relativePath === runOutputPath);
    assert.ok(runEntry, 'Expected saved AI run output.md to be listed');
    assert.equal(runEntry.sourceType, 'run-output');

    assert.ok(!paths.some((p) => p.includes('authorship.yaml')));
    assert.ok(!paths.some((p) => p.includes('Ov_settings.yaml')));
    assert.ok(!paths.some((p) => p.includes('meta.yaml')));
    assert.ok(!paths.some((p) => p.includes('.secret.md')));
    assert.ok(!paths.some((p) => p.includes('.git')));

    // Flat filename in current stage still resolves
    const flat = await readProjectContextFile(tmpDir, 'ContextBook', st0Path, 'premise.md');
    assert.equal(flat.name, 'premise.md');
    assert.ok(flat.content.includes('Maren Solis'));

    // Project-root file (returned with no slash by listProjectContextFiles) resolves from nested stages
    const rootFromSt0 = await readProjectContextFile(tmpDir, 'ContextBook', st0Path, 'outline.md');
    assert.equal(rootFromSt0.name, 'outline.md');
    assert.ok(rootFromSt0.content.includes('Harbor Chronicle'));
    const rootFromSt12 = await readProjectContextFile(tmpDir, 'ContextBook', st12Path, 'outline.md');
    assert.equal(rootFromSt12.name, 'outline.md');
    assert.ok(rootFromSt12.content.includes('Harbor Chronicle'));

    // Safe filenames containing spaces or consecutive dots inside the name resolve cleanly
    await fs.writeFile(path.join(tmpDir, 'ContextBook', 'World Notes..v2 (draft).md'), 'Spaced canon note', 'utf8');
    const spaced = await readProjectContextFile(
      tmpDir,
      'ContextBook',
      st12Path,
      'World Notes..v2 (draft).md'
    );
    assert.equal(spaced.name, 'World Notes..v2 (draft).md');
    assert.equal(spaced.content, 'Spaced canon note');

    // Cross-stage POSIX path resolves from any stage
    const cross = await readProjectContextFile(tmpDir, 'ContextBook', st12Path, 'St_0/0/premise.md');
    assert.equal(cross.name, 'St_0/0/premise.md');
    assert.ok(cross.content.includes('Port Veridian'));

    // Reject traversal, backslashes, leading slashes, excluded overrides, and sidecar
    await assert.rejects(() =>
      readProjectContextFile(tmpDir, 'ContextBook', st0Path, '../outline.md')
    );
    await assert.rejects(() =>
      readProjectContextFile(tmpDir, 'ContextBook', st0Path, 'St_0\\0\\premise.md')
    );
    await assert.rejects(() =>
      readProjectContextFile(tmpDir, 'ContextBook', st0Path, '/etc/passwd')
    );
    await assert.rejects(() =>
      readProjectContextFile(tmpDir, 'ContextBook', st0Path, 'Ov_settings.yaml')
    );
    await assert.rejects(() =>
      readProjectContextFile(tmpDir, 'ContextBook', st0Path, 'St_0/0/Ov_settings.yaml')
    );
    await assert.rejects(() =>
      readProjectContextFile(tmpDir, 'ContextBook', st0Path, 'authorship.yaml')
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('instruction helpers resolve defaults per AI tool, compose Base + Task in order, and validate overrides', async () => {
  const {
    buildInstructionDefaults,
    composeSystemInstructions,
    MAX_INSTRUCTION_CHARS,
    validateInstructionOverride,
  } = await import('./instructions');
  const { DEFAULT_REGISTRY } = await import('./registry');

  const fakeSettings = {
    stagePath: 'St_0/0',
    ancestorScopes: [],
    values: {
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      temperature: 0.7,
      num_ctx: 4096,
      max_tokens: 1024,
      keep_alive: '5m',
      system_prompt: 'You are a careful co-author.',
    },
    provenance: {
      system_prompt: {
        value: 'You are a careful co-author.',
        sourcePath: '',
        sourceLabel: 'Global: backends.yaml',
        isOverride: false,
        sourceLayer: 'global' as const,
      },
    },
  };

  const singleShot = buildInstructionDefaults({
    registry: DEFAULT_REGISTRY,
    settings: fakeSettings,
    toolId: 'single_shot_ai',
    prefix: 'To_',
  });
  assert.equal(singleShot.baseInstruction, 'You are a careful co-author.');
  assert.equal(singleShot.baseSourceLabel, 'Global: backends.yaml');
  assert.match(singleShot.taskSourceLabel, /Single-Shot AI/);

  const interactive = buildInstructionDefaults({
    registry: DEFAULT_REGISTRY,
    settings: fakeSettings,
    toolId: 'interactive_notes_ai',
    prefix: 'To_',
    interactiveMode: true,
  });
  assert.match(interactive.taskInstruction, /follow-up questions/i);

  const beatProse = buildInstructionDefaults({
    registry: DEFAULT_REGISTRY,
    settings: fakeSettings,
    toolId: 'Sp_12_DraftBeat',
    prefix: 'Sp_',
    isBeatProse: true,
  });
  assert.match(beatProse.taskInstruction, /single assigned beat/i);

  const stageStep = buildInstructionDefaults({
    registry: DEFAULT_REGISTRY,
    settings: fakeSettings,
    toolId: 'Sp_DiagCheck',
    prefix: 'Sp_',
  });
  assert.equal(stageStep.toolLabel, 'Diagnostic Prompt Test');
  assert.match(stageStep.taskSourceLabel, /Step default:/);

  const composed = composeSystemInstructions('Base rule.', 'Task rule.');
  assert.equal(
    composed,
    'Base System Instructions:\nBase rule.\n\nTask Instructions:\nTask rule.'
  );
  assert.ok(composed.indexOf('Base System Instructions:') < composed.indexOf('Task Instructions:'));

  assert.equal(validateInstructionOverride(undefined), undefined);
  assert.equal(validateInstructionOverride('  trimmed  '), 'trimmed');
  assert.throws(() => validateInstructionOverride(123));
  assert.throws(() => validateInstructionOverride('x'.repeat(MAX_INSTRUCTION_CHARS + 1)));
});

test('every layer (Root, St_0–St_12, St_Diag) and every Sp_* step has a distinct layer-specific default task instruction', async () => {
  const { LAYER_TASK_INSTRUCTIONS, resolveDefaultTaskInstruction } = await import('./instructions');
  const { DEFAULT_REGISTRY } = await import('./registry');

  const layerPaths: Array<{ layerId: string; stagePath: string }> = [
    { layerId: 'Root', stagePath: '' },
    { layerId: 'St_0', stagePath: 'St_0/0' },
    { layerId: 'St_1', stagePath: 'St_0/0/St_1/0' },
    { layerId: 'St_2', stagePath: 'St_0/0/St_1/0/St_2/0' },
    { layerId: 'St_3', stagePath: 'St_0/0/St_1/0/St_3/0' },
    { layerId: 'St_4', stagePath: 'St_0/0/St_1/0/St_4/0' },
    { layerId: 'St_5', stagePath: 'St_0/0/St_1/0/St_4/0/St_5/0' },
    { layerId: 'St_6', stagePath: 'St_0/0/St_1/0/St_4/0/St_6/0' },
    { layerId: 'St_7', stagePath: 'St_0/0/St_1/0/St_4/0/St_7/0' },
    { layerId: 'St_8', stagePath: 'St_0/0/St_1/0/St_4/0/St_7/0/St_8/0' },
    { layerId: 'St_9', stagePath: 'St_0/0/St_1/0/St_4/0/St_7/0/St_9/0' },
    { layerId: 'St_10', stagePath: 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0' },
    { layerId: 'St_11', stagePath: 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_11/0' },
    { layerId: 'St_12', stagePath: 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_12/0' },
    { layerId: 'St_Diag', stagePath: 'St_Diag/0' },
  ];

  // Ensure registry stages (excluding St_Gen) are all represented in LAYER_TASK_INSTRUCTIONS
  for (const stage of DEFAULT_REGISTRY.stages) {
    if (stage.id === 'St_Gen') continue;
    assert.ok(
      LAYER_TASK_INSTRUCTIONS[stage.id],
      `Missing layer default task instruction for ${stage.id}`
    );
  }

  const seenSingle = new Set<string>();
  const seenInteractive = new Set<string>();

  for (const { layerId, stagePath } of layerPaths) {
    const single = resolveDefaultTaskInstruction({
      registry: DEFAULT_REGISTRY,
      toolId: 'single_shot_ai',
      prefix: 'To_',
      stagePath,
    });
    assert.ok(single.taskInstruction.length > 40, `Expected meaningful single-shot default for ${layerId}`);
    assert.ok(
      single.taskSourceLabel.includes(layerId === 'Root' ? 'Project Root' : layerId),
      `Expected layer label in single-shot source for ${layerId}, got: ${single.taskSourceLabel}`
    );
    assert.ok(!seenSingle.has(single.taskInstruction), `Duplicate single-shot default at ${layerId}`);
    seenSingle.add(single.taskInstruction);

    const interactive = resolveDefaultTaskInstruction({
      registry: DEFAULT_REGISTRY,
      toolId: 'interactive_notes_ai',
      prefix: 'To_',
      interactiveMode: true,
      stagePath,
    });
    assert.ok(interactive.taskInstruction.length > 40, `Expected meaningful interactive default for ${layerId}`);
    assert.ok(
      interactive.taskSourceLabel.includes(layerId === 'Root' ? 'Project Root' : layerId),
      `Expected layer label in interactive source for ${layerId}, got: ${interactive.taskSourceLabel}`
    );
    assert.ok(
      !seenInteractive.has(interactive.taskInstruction),
      `Duplicate interactive default at ${layerId}`
    );
    seenInteractive.add(interactive.taskInstruction);
  }

  // Every Sp_* step across the registry must include layer context and step label
  for (const stage of DEFAULT_REGISTRY.stages) {
    for (const step of stage.steps) {
      const resolved = resolveDefaultTaskInstruction({
        registry: DEFAULT_REGISTRY,
        toolId: step.id,
        prefix: 'Sp_',
        stagePath: `${stage.id}/0`,
      });
      assert.ok(resolved.taskInstruction.length > 30, `Missing task instruction for step ${step.id}`);
      assert.ok(
        resolved.taskSourceLabel.includes(stage.id),
        `Expected stage id ${stage.id} in source label for ${step.id}, got: ${resolved.taskSourceLabel}`
      );
      if (step.id === 'Sp_12_AssembleScene') {
        assert.match(resolved.taskInstruction, /scene_assembled\.md/i);
        assert.match(resolved.taskInstruction, /delta summary/i);
      } else if (step.id === 'Sp_12_DraftBeat') {
        assert.match(resolved.taskInstruction, /single assigned beat/i);
      } else {
        assert.ok(
          resolved.taskInstruction.includes(`Layer: ${stage.id}`),
          `Expected layer prefix for step ${step.id}`
        );
        assert.ok(
          resolved.taskInstruction.includes(step.label),
          `Expected step label in instruction for ${step.id}`
        );
      }
    }
  }
});

test('every Sp_* step defines handoff artifacts, extracts valid markdown/YAML, supports fallbacks, and promotes St_11 story_beats.yaml to St_12', async () => {
  const YAML = (await import('yaml')).default;
  const {
    extractGeneratedArtifacts,
    getStepArtifactSpecs,
    promoteRunArtifacts,
  } = await import('./artifacts');
  const { resolveDefaultTaskInstruction } = await import('./instructions');
  const { DEFAULT_REGISTRY } = await import('./registry');
  const { LoremIpsumBackend } = await import('./backends');
  const { loadSiblingBeats } = await import('./beatStore');
  const { readAuthorshipManifest } = await import('./authorship');

  const backend = new LoremIpsumBackend('lorem_ipsum', { enabled: true });

  // 1. Every Sp_* step except Sp_12_DraftBeat has >=1 artifact contract & produces valid artifacts via LoremIpsumBackend
  for (const stage of DEFAULT_REGISTRY.stages) {
    for (const step of stage.steps) {
      if (step.id === 'Sp_12_DraftBeat') continue;
      const specs = getStepArtifactSpecs(step.id, 'Sp_');
      assert.ok(specs.length >= 1, `Expected at least one artifact contract for ${step.id}`);
      for (const spec of specs) {
        assert.ok(spec.downstreamLayers.length >= 1, `Missing downstream target for ${spec.fileName}`);
      }

      const task = resolveDefaultTaskInstruction({
        registry: DEFAULT_REGISTRY,
        toolId: step.id,
        prefix: 'Sp_',
        stagePath: `${stage.id}/0`,
      });
      assert.ok(
        task.taskInstruction.includes('Required Handoff Artifacts'),
        `Expected artifact format prompt in ${step.id}`
      );

      const res = await backend.generate({
        model: 'lorem-editorial-v1',
        systemPrompt: task.taskInstruction,
        contextFiles: [],
        prompt: `Complete ${step.label} for Harbor Chronicle.`,
        history: [],
        temperature: 0.5,
        numCtx: 4096,
        maxTokens: 1024,
      });
      const extracted = extractGeneratedArtifacts(res.output, specs);
      assert.equal(extracted.length, specs.length, `Artifact count mismatch for ${step.id}`);
      for (const item of extracted) {
        assert.equal(
          item.fallbackGenerated,
          false,
          `Expected explicit fenced block for ${step.id}/${item.spec.fileName}`
        );
        if (item.spec.format === 'yaml') {
          const parsed = YAML.parse(item.content);
          assert.ok(parsed && typeof parsed === 'object', `Invalid YAML for ${step.id}/${item.spec.fileName}`);
        }
      }
    }
  }

  // 2. Fallback extraction when a model omits fenced artifact blocks
  const beatSpecs = getStepArtifactSpecs('Sp_11_GenerateBeats', 'Sp_');
  const fallbackBeats = extractGeneratedArtifacts(
    '1. Foggy Approach: Maren climbs the basalt pier steps.\n2. Drum Spike: Hydrophone stylus catches a triple pulse.',
    beatSpecs
  );
  assert.equal(fallbackBeats.length, 1);
  assert.equal(fallbackBeats[0].fallbackGenerated, true);
  const parsedFallbackBeats = YAML.parse(fallbackBeats[0].content) as { beats: Array<{ title: string }> };
  assert.equal(parsedFallbackBeats.beats.length, 2);
  assert.equal(parsedFallbackBeats.beats[0].title, 'Foggy Approach');

  // 3. End-to-end save, context listing, authorship accounting, and St_11 -> St_12 promotion
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-artifacts-'));
  try {
    await createProject(tmpDir, 'ArtifactBook', true);
    const st11Path = 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_11/0';
    const st12Path = 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_12/0';
    const now = new Date().toISOString();

    const warningRun = await saveToolRun(tmpDir, 'ArtifactBook', st11Path, 'Sp_11_GenerateBeats', 'Sp_', {
      toolId: 'Sp_11_GenerateBeats',
      prefix: 'Sp_',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      prompt: '[warn] Check beats',
      output: 'WARNING: Missing scene goal.',
      hasWarning: true,
      contextFiles: [],
      messages: [],
      tokenUsage: { promptTokens: 10, completionTokens: 10, totalTokens: 20, maxContextTokens: 4096 },
    });
    assert.equal(warningRun.run.artifacts, undefined, 'Warning-paused runs must not emit incomplete artifacts');

    const beatTask = resolveDefaultTaskInstruction({
      registry: DEFAULT_REGISTRY,
      toolId: 'Sp_11_GenerateBeats',
      prefix: 'Sp_',
      stagePath: st11Path,
    });
    const gen = await backend.generate({
      model: 'lorem-editorial-v1',
      systemPrompt: beatTask.taskInstruction,
      contextFiles: [],
      prompt: 'Break the lantern harbor confrontation into beats.',
      history: [],
      temperature: 0.5,
      numCtx: 4096,
      maxTokens: 1024,
    });

    const savedRun = await saveToolRun(tmpDir, 'ArtifactBook', st11Path, 'Sp_11_GenerateBeats', 'Sp_', {
      toolId: 'Sp_11_GenerateBeats',
      prefix: 'Sp_',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      prompt: 'Break the lantern harbor confrontation into beats.',
      output: gen.output,
      hasWarning: false,
      contextFiles: [],
      messages: [],
      tokenUsage: gen.tokenUsage,
    });

    assert.equal(savedRun.run.artifacts?.length, 1);
    const beatArt = savedRun.run.artifacts![0];
    assert.equal(beatArt.fileName, 'story_beats.yaml');
    assert.equal(beatArt.promoted, false);
    assert.ok(beatArt.content?.includes('Opening Grounding Beat'));

    // Run artifact is immediately attachable downstream via context-files
    const ctxEntries = await listProjectContextFiles(tmpDir, 'ArtifactBook');
    assert.ok(
      ctxEntries.some((e) => e.relativePath === beatArt.runRelativePath),
      'Expected run artifact to appear in context file picker'
    );

    // Promote artifact into St_11/0/story_beats.yaml -> sibling St_12/0 picks it up
    const promoted = await promoteRunArtifacts({
      projectsDir: tmpDir,
      projectName: 'ArtifactBook',
      stagePath: st11Path,
      toolId: 'Sp_11_GenerateBeats',
      prefix: 'Sp_',
      runIndex: savedRun.run.runIndex,
    });
    assert.deepEqual(promoted.promotedFiles, [`${st11Path}/story_beats.yaml`]);
    assert.equal(promoted.run.artifacts?.[0].promoted, true);

    const siblingBeats = await loadSiblingBeats(tmpDir, 'ArtifactBook', st12Path);
    assert.equal(siblingBeats.beatsSourcePath, `${st11Path}/story_beats.yaml`);
    assert.equal(siblingBeats.beats[0].title, 'Opening Grounding Beat');

    // Authorship sidecar tracks promoted stage file as AI and excludes immutable run /artifacts/ copy
    const manifest = await readAuthorshipManifest(tmpDir, 'ArtifactBook');
    assert.equal(manifest?.files[`${st11Path}/story_beats.yaml`]?.origin, 'ai');
    assert.equal(manifest?.files[beatArt.runRelativePath], undefined);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('think tags parse and fold cleanly, stay in chat logs/output.md, and are stripped from all artifacts and assembled prose', async () => {
  const { hasThinkTags, parseThinkSegments, stripThinkTags } = await import('../src/shared/thinkTags');
  const { extractGeneratedArtifacts, getStepArtifactSpecs } = await import('./artifacts');
  const { LoremIpsumBackend } = await import('./backends');
  const { assembleSceneProse, writeBeatRun } = await import('./beatStore');

  // 1. Parser handles multiple, case-insensitive, multiline, and unclosed trailing blocks
  const sample =
    '<think>\nFirst step:\ncheck tone.\n</think>\nOpening line.\n<THINK>Second thought.</THINK>\nClosing line.\n<think>Still streaming...';
  assert.equal(hasThinkTags(sample), true);
  assert.equal(hasThinkTags('Plain text only.'), false);

  const segments = parseThinkSegments(sample);
  assert.deepEqual(
    segments.map((s) => ({ type: s.type, unclosed: Boolean(s.unclosed) })),
    [
      { type: 'think', unclosed: false },
      { type: 'text', unclosed: false },
      { type: 'think', unclosed: false },
      { type: 'text', unclosed: false },
      { type: 'think', unclosed: true },
    ]
  );
  assert.equal(segments[0].content, 'First step:\ncheck tone.');
  assert.equal(segments[4].content, 'Still streaming...');
  assert.equal(stripThinkTags(sample), 'Opening line.\n\nClosing line.');

  // 2. extractGeneratedArtifacts strips decoy fenced artifact inside <think> and nested <think> inside real artifact
  const specs = getStepArtifactSpecs('Sp_0_PremiseInterview', 'Sp_');
  const trickyOutput = [
    '<think>',
    'Drafting ideas first.',
    '```artifact:premise.md',
    'DECOY SHOULD NEVER BE EMITTED',
    '```',
    '</think>',
    '```artifact:premise.md',
    '# Premise',
    '<think>internal note inside fence</think>',
    'A storm-battered harbor hides a drowned telegraph.',
    '```',
  ].join('\n');

  const extracted = extractGeneratedArtifacts(trickyOutput, specs);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].fallbackGenerated, false);
  assert.ok(!extracted[0].content.includes('DECOY'));
  assert.ok(!extracted[0].content.includes('internal note'));
  assert.ok(!extracted[0].content.toLowerCase().includes('<think'));
  assert.ok(extracted[0].content.includes('drowned telegraph'));

  // Fallback extraction also strips <think> blocks
  const fallbackOnly = extractGeneratedArtifacts(
    '<think>Hidden reasoning only.</think>\nReal premise prose.',
    specs
  );
  assert.equal(fallbackOnly[0].fallbackGenerated, true);
  assert.ok(!fallbackOnly[0].content.includes('Hidden reasoning'));
  assert.ok(fallbackOnly[0].content.includes('Real premise prose.'));

  // 3. LoremIpsumBackend emits <think> when prompted with [think]; saveToolRun preserves in chat log while stripping artifact
  const backend = new LoremIpsumBackend('lorem_ipsum', { enabled: true });
  const gen = await backend.generate({
    model: 'lorem-editorial-v1',
    systemPrompt: 'Premise Interview',
    contextFiles: [],
    prompt: 'Clarify the harbor tone. [think]',
    history: [],
    temperature: 0.5,
    numCtx: 4096,
    maxTokens: 1024,
  });
  assert.equal(hasThinkTags(gen.output), true);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-think-'));
  try {
    await createProject(tmpDir, 'ThinkBook', true);
    const now = new Date().toISOString();
    const st0Path = 'St_0/0';
    const saved = await saveToolRun(tmpDir, 'ThinkBook', st0Path, 'Sp_0_PremiseInterview', 'Sp_', {
      toolId: 'Sp_0_PremiseInterview',
      prefix: 'Sp_',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      prompt: 'Clarify the harbor tone. [think]',
      output: gen.output,
      hasWarning: false,
      contextFiles: [],
      messages: [
        { role: 'user', content: 'Clarify the harbor tone. [think]', timestamp: now },
        { role: 'assistant', content: gen.output, timestamp: now },
      ],
      tokenUsage: gen.tokenUsage,
    });

    // Chat log & output.md keep <think>
    const savedRunDir = path.join(tmpDir, 'ThinkBook', saved.relativeToProject);
    const rawOutput = await fs.readFile(path.join(savedRunDir, 'output.md'), 'utf8');
    assert.equal(hasThinkTags(rawOutput), true);
    assert.equal(hasThinkTags(saved.run.messages[1].content), true);

    // Extracted artifact file on disk strips <think>
    assert.ok(saved.run.artifacts && saved.run.artifacts.length >= 1);
    const artDisk = await fs.readFile(
      path.join(savedRunDir, 'artifacts', saved.run.artifacts[0].fileName),
      'utf8'
    );
    assert.equal(hasThinkTags(artDisk), false);
    assert.equal(hasThinkTags(saved.run.artifacts[0].content ?? ''), false);

    // 4. St_12 assembleSceneProse strips <think> from scene_assembled.md while keeping it in beat output.md
    const st12Path = 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_12/0';
    const beatSave = await writeBeatRun(tmpDir, 'ThinkBook', st12Path, 0, {
      status: 'accepted',
      createdAt: now,
      updatedAt: now,
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      prompt: 'Draft beat 0 [think]',
      output: '<think>Consider pacing and cold harbor light.</think>\nSalt crusted the brass railing.',
      hasWarning: false,
      contextFiles: [],
      messages: [],
      tokenUsage: { promptTokens: 10, completionTokens: 20, totalTokens: 30, maxContextTokens: 4096 },
    });
    const rawBeatOutput = await fs.readFile(
      path.join(tmpDir, 'ThinkBook', beatSave.relativeToProject, 'output.md'),
      'utf8'
    );
    assert.equal(hasThinkTags(rawBeatOutput), true);

    const assembled = await assembleSceneProse(tmpDir, 'ThinkBook', st12Path);
    assert.equal(hasThinkTags(assembled.assembledProse), false);
    assert.ok(!assembled.assembledProse.includes('Consider pacing'));
    assert.ok(assembled.assembledProse.includes('Salt crusted the brass railing.'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('OllamaBackend.loadModel and LoremIpsumBackend.loadModel preload models onto GPU and reject keep_alive=0', async () => {
  const { LoremIpsumBackend, OllamaBackend } = await import('./backends');
  const originalFetch = globalThis.fetch;

  const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ url, body });

    if (url.endsWith('/api/generate')) {
      return new Response(
        JSON.stringify({
          model: body?.model,
          done: true,
          done_reason: 'load',
          load_duration: 2_350_000_000,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/api/ps')) {
      return new Response(
        JSON.stringify({
          models: [
            {
              name: 'qwen2.5:14b',
              size: 9_000_000_000,
              size_vram: 8_100_000_000,
              expires_at: new Date(Date.now() + 900_000).toISOString(),
              details: { parameter_size: '14B', quantization_level: 'Q4_K_M' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const ollama = new OllamaBackend('ollama_preload', {
      enabled: true,
      endpoint: 'http://127.0.0.1:11434',
      default_model: 'qwen2.5:14b',
      keep_alive: '15m',
      timeout_ms: 5000,
    });

    await assert.rejects(() => ollama.loadModel('qwen2.5:14b', '0'), /keep_alive cannot be "0"/);

    const loaded = await ollama.loadModel('qwen2.5:14b', '30m');
    assert.equal(loaded.loaded, 'qwen2.5:14b');
    assert.equal(loaded.keepAlive, '30m');
    assert.equal(loaded.loadDurationMs, 2350);
    assert.equal(loaded.modelInfo?.gpuPercent, 90);

    const genCall = calls.find((c) => c.url.endsWith('/api/generate'));
    assert.equal(genCall?.body?.model, 'qwen2.5:14b');
    assert.equal(genCall?.body?.keep_alive, '30m');
    assert.equal(genCall?.body?.stream, false);
    assert.equal(genCall?.body?.prompt, undefined);

    const lorem = new LoremIpsumBackend('lorem_preload_test', { enabled: true });
    await assert.rejects(() => lorem.loadModel('lorem-longform-v2', 0), /keep_alive cannot be "0"/);
    const loremLoaded = await lorem.loadModel('lorem-longform-v2', '10m');
    assert.equal(loremLoaded.loaded, 'lorem-longform-v2');
    assert.equal(loremLoaded.keepAlive, '10m');
    assert.equal(loremLoaded.modelInfo?.name, 'lorem-longform-v2');
    const running = await lorem.listRunningModels();
    assert.equal(running[0]?.name, 'lorem-longform-v2');
    await lorem.unloadModel('lorem-longform-v2');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('LoremIpsumBackend and OllamaBackend support running without any initial user input', async () => {
  const { LoremIpsumBackend, OllamaBackend } = await import('./backends');

  const lorem = new LoremIpsumBackend('lorem_empty_prompt', { enabled: true });
  const res = await lorem.generate({
    model: 'lorem-editorial-v1',
    systemPrompt: 'Base System Instructions:\nFollow outline.\n\nTask Instructions:\nDraft premise.',
    contextFiles: [{ name: 'outline.md', content: 'A quiet harbor mystery.' }],
    prompt: '',
    history: [],
    temperature: 0.7,
    numCtx: 4096,
    maxTokens: 512,
  });
  assert.ok(res.output.includes('No initial user input'));

  const originalFetch = globalThis.fetch;
  let capturedMessages: Array<{ role: string; content: string }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/api/ps')) {
      return new Response(JSON.stringify({ models: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/api/chat')) {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      capturedMessages = parsed.messages;
      return new Response(
        JSON.stringify({ message: { content: 'Started from instructions.' }, done: true }) + '\n',
        { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } }
      );
    }
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const ollama = new OllamaBackend('ollama_empty_prompt', {
      enabled: true,
      endpoint: 'http://127.0.0.1:11434',
      default_model: 'llama3.1:8b',
      timeout_ms: 5000,
    });
    const out = await ollama.generateStream(
      {
        model: 'llama3.1:8b',
        systemPrompt: 'Task instructions here.',
        contextFiles: [{ name: 'notes.md', content: 'Context note.' }],
        prompt: '',
        history: [],
        temperature: 0.7,
        numCtx: 4096,
        maxTokens: 256,
      },
      () => {}
    );
    assert.equal(out.output, 'Started from instructions.');
    assert.equal(capturedMessages.length, 2);
    assert.equal(capturedMessages[0].role, 'system');
    assert.equal(capturedMessages[0].content, 'Task instructions here.');
    assert.equal(capturedMessages[1].role, 'user');
    assert.ok(
      capturedMessages[1].content.includes('--- BEGIN FILE: notes.md ---'),
      'Expected context file header inside user message'
    );
    assert.ok(
      capturedMessages[1].content.includes('Context note.'),
      'Expected context file body inside user message'
    );
    assert.match(capturedMessages[1].content, /system instructions/i);

    // Multi-turn history starting with assistant (e.g., after an empty-prompt first turn)
    await ollama.generateStream(
      {
        model: 'llama3.1:8b',
        systemPrompt: 'Task instructions here.',
        contextFiles: [{ name: 'outline.md', content: 'Harbor mystery brief.' }],
        prompt: 'What next?',
        history: [{ role: 'assistant', content: 'Initial questions.', timestamp: '2026-01-01T00:00:00Z' }],
        temperature: 0.7,
        numCtx: 4096,
        maxTokens: 256,
      },
      () => {}
    );
    assert.deepEqual(
      capturedMessages.map((m) => m.role),
      ['system', 'user', 'assistant', 'user']
    );
    assert.ok(capturedMessages[1].content.includes('Harbor mystery brief.'));
    assert.equal(
      capturedMessages[3].content,
      'What next?\n\n[Attached context files included above: outline.md]'
    );

    // Multi-turn history starting with user prepends context to first user turn (strict alternation)
    await ollama.generateStream(
      {
        model: 'llama3.1:8b',
        systemPrompt: 'Task instructions here.',
        contextFiles: [{ name: 'outline.md', content: 'Harbor mystery brief.' }],
        prompt: 'Follow-up note.',
        history: [
          { role: 'user', content: 'First prompt.', timestamp: '2026-01-01T00:00:00Z' },
          { role: 'assistant', content: 'First reply.', timestamp: '2026-01-01T00:00:01Z' },
        ],
        temperature: 0.7,
        numCtx: 4096,
        maxTokens: 256,
      },
      () => {}
    );
    assert.deepEqual(
      capturedMessages.map((m) => m.role),
      ['system', 'user', 'assistant', 'user']
    );
    assert.ok(capturedMessages[1].content.includes('Harbor mystery brief.'));
    assert.ok(capturedMessages[1].content.includes('First prompt.'));
    assert.equal(
      capturedMessages[3].content,
      'Follow-up note.\n\n[Attached context files included above: outline.md]'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stage notes.md and manually added root outline.md are both loaded and included in Ollama message chain', async () => {
  const { OllamaBackend } = await import('./backends');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-both-ctx-'));
  const originalFetch = globalThis.fetch;
  let capturedMessages: Array<{ role: string; content: string }> = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/api/ps')) {
      return new Response(JSON.stringify({ models: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/api/chat')) {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      capturedMessages = parsed.messages;
      return new Response(
        JSON.stringify({ message: { content: 'Read both files.' }, done: true }) + '\n',
        { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } }
      );
    }
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const projectDir = path.join(tmpDir, 'BothCtxBook');
    const st0Dir = path.join(projectDir, 'St_0', '0');
    await fs.mkdir(st0Dir, { recursive: true });
    await fs.writeFile(path.join(projectDir, 'outline.md'), '# Root Outline\nSecret brass bell.', 'utf8');
    await fs.writeFile(path.join(st0Dir, 'notes.md'), '# Stage Notes\nTide timing question.', 'utf8');

    const loaded = await Promise.all([
      readProjectContextFile(tmpDir, 'BothCtxBook', 'St_0/0', 'St_0/0/notes.md'),
      readProjectContextFile(tmpDir, 'BothCtxBook', 'St_0/0', 'outline.md'),
    ]);
    assert.deepEqual(loaded.map((f) => f.name), ['St_0/0/notes.md', 'outline.md']);

    const ollama = new OllamaBackend('ollama_both_ctx', {
      enabled: true,
      endpoint: 'http://127.0.0.1:11434',
      default_model: 'llama3.1:8b',
      timeout_ms: 5000,
    });

    // Empty-prompt first turn
    await ollama.generateStream(
      {
        model: 'llama3.1:8b',
        systemPrompt: 'Premise interview instructions.',
        contextFiles: loaded,
        prompt: '',
        history: [],
        temperature: 0.7,
        numCtx: 4096,
        maxTokens: 256,
      },
      () => {}
    );
    assert.deepEqual(capturedMessages.map((m) => m.role), ['system', 'user']);
    assert.ok(capturedMessages[1].content.includes('--- BEGIN FILE: St_0/0/notes.md ---'));
    assert.ok(capturedMessages[1].content.includes('Tide timing question.'));
    assert.ok(capturedMessages[1].content.includes('--- BEGIN FILE: outline.md ---'));
    assert.ok(capturedMessages[1].content.includes('Secret brass bell.'));

    // Follow-up turn after empty-prompt first turn
    await ollama.generateStream(
      {
        model: 'llama3.1:8b',
        systemPrompt: 'Premise interview instructions.',
        contextFiles: loaded,
        prompt: 'Compare both files.',
        history: [{ role: 'assistant', content: 'Initial questions.', timestamp: '2026-01-01T00:00:00Z' }],
        temperature: 0.7,
        numCtx: 4096,
        maxTokens: 256,
      },
      () => {}
    );
    assert.deepEqual(capturedMessages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
    assert.ok(capturedMessages[1].content.includes('--- BEGIN FILE: St_0/0/notes.md ---'));
    assert.ok(capturedMessages[1].content.includes('--- BEGIN FILE: outline.md ---'));
    assert.equal(
      capturedMessages[3].content,
      'Compare both files.\n\n[Attached context files included above: St_0/0/notes.md, outline.md]'
    );
  } finally {
    globalThis.fetch = originalFetch;
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('excludedFromHistory drops messages from context budget and AI backend payloads while preserving them in meta.yaml', async () => {
  const { OllamaBackend } = await import('./backends');
  const { updateToolRunMessageExclusion } = await import('./projectStore');

  // 1. Context budget excludes flagged messages
  const withAll = calculateContextBreakdown({
    maxContextTokens: 4096,
    systemPrompt: 'Sys',
    selectedFiles: [],
    prompt: 'Next turn',
    historyMessages: [
      { role: 'user', content: 'Keep this message in history.' },
      { role: 'assistant', content: 'Drop this long forgotten tangent from the prompt budget completely.' },
    ],
  });
  const withExcluded = calculateContextBreakdown({
    maxContextTokens: 4096,
    systemPrompt: 'Sys',
    selectedFiles: [],
    prompt: 'Next turn',
    historyMessages: [
      { role: 'user', content: 'Keep this message in history.' },
      {
        role: 'assistant',
        content: 'Drop this long forgotten tangent from the prompt budget completely.',
        excludedFromHistory: true,
      },
    ],
  });
  assert.ok(withExcluded.promptAndHistoryTokens < withAll.promptAndHistoryTokens);

  // 2. OllamaBackend filters excluded messages out of /api/chat payload
  const originalFetch = globalThis.fetch;
  let capturedMessages: Array<{ role: string; content: string }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/api/ps')) {
      return new Response(JSON.stringify({ models: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/api/chat')) {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      capturedMessages = parsed.messages;
      return new Response(
        JSON.stringify({ message: { content: 'Acknowledged.' }, done: true }) + '\n',
        { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } }
      );
    }
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const ollama = new OllamaBackend('ollama_excl_test', {
      enabled: true,
      endpoint: 'http://127.0.0.1:11434',
      default_model: 'llama3.1:8b',
      timeout_ms: 5000,
    });
    await ollama.generateStream(
      {
        model: 'llama3.1:8b',
        systemPrompt: 'Sys',
        contextFiles: [],
        prompt: 'Follow up',
        history: [
          { role: 'user', content: 'Visible turn', timestamp: '2026-01-01T00:00:00Z' },
          {
            role: 'assistant',
            content: 'Hidden tangent',
            timestamp: '2026-01-01T00:00:01Z',
            excludedFromHistory: true,
          },
        ],
        temperature: 0.5,
        numCtx: 4096,
        maxTokens: 128,
      },
      () => {}
    );
    assert.deepEqual(
      capturedMessages.map((m) => m.content),
      ['Sys', 'Visible turn', 'Follow up']
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  // 3. Persistence in meta.yaml toggles single and all messages cleanly
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-histexcl-'));
  try {
    await createProject(tmpDir, 'HistBook', true);
    const now = new Date().toISOString();
    const saved = await saveToolRun(tmpDir, 'HistBook', 'St_0/0', 'interactive_notes_ai', 'To_', {
      toolId: 'interactive_notes_ai',
      prefix: 'To_',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      prompt: 'First prompt',
      output: 'First reply',
      hasWarning: false,
      contextFiles: [],
      messages: [
        { role: 'user', content: 'First prompt', timestamp: now },
        { role: 'assistant', content: 'First reply', timestamp: now },
      ],
      tokenUsage: { promptTokens: 5, completionTokens: 5, totalTokens: 10, maxContextTokens: 4096 },
    });

    const excludedOne = await updateToolRunMessageExclusion({
      projectsDir: tmpDir,
      projectName: 'HistBook',
      stagePath: 'St_0/0',
      rawToolId: 'interactive_notes_ai',
      prefix: 'To_',
      runIndex: saved.run.runIndex,
      messageIndex: 1,
      excluded: true,
    });
    assert.equal(excludedOne.run.messages[0].excludedFromHistory, undefined);
    assert.equal(excludedOne.run.messages[1].excludedFromHistory, true);
    assert.equal(excludedOne.run.messages.length, 2);

    const includedAll = await updateToolRunMessageExclusion({
      projectsDir: tmpDir,
      projectName: 'HistBook',
      stagePath: 'St_0/0',
      rawToolId: 'interactive_notes_ai',
      prefix: 'To_',
      runIndex: saved.run.runIndex,
      excluded: false,
    });
    assert.equal(includedAll.run.messages[1].excludedFromHistory, undefined);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('unified contextFiles pipeline handles no-starter Outline.md flow, prevents root shadowing, and reports missing files', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-ctxpipe-'));
  try {
    // 1. New Project without starter files
    await createProject(tmpDir, 'NoStarterBook', false);
    const projectDir = path.join(tmpDir, 'NoStarterBook');

    // 2. Edit outline.md AND create distinct case-sensitive Outline.md in project root
    await fs.writeFile(path.join(projectDir, 'outline.md'), '# Lowercase Outline\nRoot lower lantern.', 'utf8');
    await fs.writeFile(path.join(projectDir, 'Outline.md'), '# Uppercase Outline\nRoot upper compass.', 'utf8');

    // 3. Create child St_0 (creates St_0/0/notes.md)
    const created = await createChildStage(tmpDir, 'NoStarterBook', '', 'St_0');
    assert.equal(created.stagePath, 'St_0/0');

    // Create a stage-local outline.md to verify root file is NEVER shadowed by stage file
    const st0Dir = path.join(projectDir, 'St_0', '0');
    await fs.writeFile(path.join(st0Dir, 'outline.md'), '# Stage Outline\nLocal shadow decoy.', 'utf8');
    await fs.writeFile(path.join(st0Dir, 'beat_0_spec.md'), 'User decoy beat spec.', 'utf8');

    const available = await listProjectContextFiles(tmpDir, 'NoStarterBook');
    const availablePaths = available.map((f) => f.relativePath);
    assert.ok(availablePaths.includes('outline.md'));
    assert.ok(availablePaths.includes('Outline.md'));
    assert.ok(availablePaths.includes('St_0/0/outline.md'));
    assert.ok(availablePaths.includes('St_0/0/notes.md'));

    // 4. Unified loader resolves root outline.md, root Outline.md, stage outline.md, and legacy flat notes.md
    const resolved = await loadProjectContextFiles({
      projectsDir: tmpDir,
      projectName: 'NoStarterBook',
      stagePath: 'St_0/0',
      refs: [' outline.md ', 'Outline.md', 'outline.md', 'St_0/0/outline.md', 'notes.md'],
      strict: true,
      preferProjectRoot: true,
    });
    assert.deepEqual(
      resolved.loaded.map((f) => f.name),
      ['outline.md', 'Outline.md', 'St_0/0/outline.md', 'notes.md']
    );
    assert.ok(resolved.loaded[0].content.includes('Root lower lantern.'));
    assert.ok(resolved.loaded[1].content.includes('Root upper compass.'));
    assert.ok(resolved.loaded[2].content.includes('Local shadow decoy.'));
    assert.equal(resolved.missing.length, 0);

    // 5. buildOllamaMessages includes all files on Turn 1 (empty prompt) AND manifest pointer on Turn 2
    const turn1 = buildOllamaMessages({
      model: 'llama3.1:8b',
      systemPrompt: 'Premise interview.',
      contextFiles: resolved.loaded.slice(0, 2),
      prompt: '',
      history: [],
      temperature: 0.7,
      numCtx: 4096,
      maxTokens: 256,
    });
    assert.equal(turn1.length, 2);
    assert.ok(turn1[1].content.includes('--- BEGIN FILE: outline.md ---'));
    assert.ok(turn1[1].content.includes('Root lower lantern.'));
    assert.ok(turn1[1].content.includes('--- BEGIN FILE: Outline.md ---'));
    assert.ok(turn1[1].content.includes('Root upper compass.'));

    const turn2 = buildOllamaMessages({
      model: 'llama3.1:8b',
      systemPrompt: 'Premise interview.',
      contextFiles: resolved.loaded.slice(0, 2),
      prompt: 'Now compare them.',
      history: [{ role: 'assistant', content: 'Please share the outline.', timestamp: '2026-01-01T00:00:00Z' }],
      temperature: 0.7,
      numCtx: 4096,
      maxTokens: 256,
    });
    assert.ok(turn2[1].content.includes('--- BEGIN FILE: Outline.md ---'));
    assert.ok(turn2[3].content.includes('[Attached context files included above: outline.md, Outline.md]'));

    // 6. Missing files: non-strict reports missing[], strict throws clear 400-mapped error
    const nonStrict = await loadProjectContextFiles({
      projectsDir: tmpDir,
      projectName: 'NoStarterBook',
      stagePath: 'St_0/0',
      refs: ['Outline.md', 'does_not_exist.md'],
      strict: false,
      preferProjectRoot: true,
    });
    assert.deepEqual(nonStrict.loaded.map((f) => f.name), ['Outline.md']);
    assert.deepEqual(nonStrict.missing, ['does_not_exist.md']);

    await assert.rejects(
      () =>
        loadProjectContextFiles({
          projectsDir: tmpDir,
          projectName: 'NoStarterBook',
          stagePath: 'St_0/0',
          refs: ['Outline.md', 'does_not_exist.md'],
          strict: true,
          preferProjectRoot: true,
        }),
      /Failed to load attached context file "does_not_exist\.md"/
    );

    // 7. Beat auto-context + collision guard
    const auto = buildBeatAutoContextFiles(
      { beat: { index: 0, title: 'Opening', intent: 'Introduce bell', cues: ['fog'] } },
      null
    );
    const beatExtra = await loadProjectContextFiles({
      projectsDir: tmpDir,
      projectName: 'NoStarterBook',
      stagePath: 'St_0/0',
      refs: ['beat_0_spec.md', 'Outline.md'],
      strict: true,
      preferProjectRoot: true,
      excludeNames: auto.map((f) => f.name),
    });
    assert.deepEqual(beatExtra.loaded.map((f) => f.name), ['Outline.md']);

    // 8. LoremIpsumBackend receives and reports all attached context files
    const lorem = new LoremIpsumBackend('lorem_test', {
      enabled: true,
      default_model: 'lorem-editorial-v1',
    });
    const loremRes = await lorem.generate({
      model: 'lorem-editorial-v1',
      systemPrompt: 'Sys',
      contextFiles: resolved.loaded.slice(0, 2),
      prompt: '',
      history: [],
      temperature: 0.7,
      numCtx: 4096,
      maxTokens: 256,
    });
    assert.ok(loremRes.output.includes('outline.md'));
    assert.ok(loremRes.output.includes('Outline.md'));

    // 9. Pure shared contextPaths helpers
    assert.deepEqual(
      normalizeContextPaths([' outline.md ', '', 'Outline.md', 'outline.md', null]),
      ['outline.md', 'Outline.md']
    );
    assert.deepEqual(
      resolveAvailableContextPaths(['Outline.md', 'notes.md', 'missing.md'], availablePaths, 'St_0/0'),
      ['Outline.md', 'St_0/0/notes.md']
    );
    assert.deepEqual(
      extractUserContextPaths(
        ['beat_0_spec.md', 'prev_beat_0.md', 'Outline.md', 'notes.md'],
        availablePaths,
        'St_0/0'
      ),
      ['Outline.md', 'St_0/0/notes.md']
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('deleteStageLayer rejects unsafe/root paths, deletes leaf siblings safely, and removes nested descendants + empty containers', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-dellayer-'));
  try {
    await createProject(tmpDir, 'LayerBook', false);
    const projectDir = path.join(tmpDir, 'LayerBook');

    // Create St_0/0, St_0/1, and nested St_0/0/St_1/0
    const st0_0 = await createChildStage(tmpDir, 'LayerBook', '', 'St_0');
    const st0_1 = await createChildStage(tmpDir, 'LayerBook', '', 'St_0');
    const st1_0 = await createChildStage(tmpDir, 'LayerBook', st0_0.stagePath, 'St_1');
    assert.equal(st0_0.stagePath, 'St_0/0');
    assert.equal(st0_1.stagePath, 'St_0/1');
    assert.equal(st1_0.stagePath, 'St_0/0/St_1/0');

    // Reject root, container-only, .git, and traversal paths
    await assert.rejects(() => deleteStageLayer(tmpDir, 'LayerBook', ''), /Invalid stage layer path/);
    await assert.rejects(() => deleteStageLayer(tmpDir, 'LayerBook', 'St_0'), /Invalid stage layer path/);
    await assert.rejects(() => deleteStageLayer(tmpDir, 'LayerBook', '.git/0'), /Invalid stage layer path/);
    await assert.rejects(() => deleteStageLayer(tmpDir, 'LayerBook', 'St_0/../St_0/0'), /Invalid stage layer path/);

    // Deleting leaf sibling St_0/1 leaves St_0 container and St_0/0 intact
    const delLeaf = await deleteStageLayer(tmpDir, 'LayerBook', 'St_0/1');
    assert.equal(delLeaf.stagePath, 'St_0/1');
    assert.equal(delLeaf.parentStagePath, 'St_0/1'.split('/').slice(0, -2).join('/'));
    assert.equal(delLeaf.deletedDescendantCount, 0);
    assert.equal(delLeaf.cleanedParentContainer, false);
    await fs.access(path.join(projectDir, 'St_0', '0', 'notes.md'));
    await assert.rejects(() => fs.access(path.join(projectDir, 'St_0', '1')));

    // Deleting St_0/0 removes nested St_1/0 too and cleans up empty St_0 container
    const delParent = await deleteStageLayer(tmpDir, 'LayerBook', 'St_0/0');
    assert.equal(delParent.stagePath, 'St_0/0');
    assert.equal(delParent.parentStagePath, '');
    assert.equal(delParent.deletedDescendantCount, 1);
    assert.equal(delParent.cleanedParentContainer, true);
    await assert.rejects(() => fs.access(path.join(projectDir, 'St_0')));
    // Project root still exists and authorship.yaml remains valid
    await fs.access(path.join(projectDir, 'authorship.yaml'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('every Sp_* step and stage layer returns valid recommended context entries via getStepRecommendedContext and buildInstructionDefaults', async () => {
  const {
    STEP_RECOMMENDED_CONTEXT,
    LAYER_RECOMMENDED_CONTEXT,
    getStepRecommendedContext,
  } = await import('./recommendedContext');
  const { buildInstructionDefaults } = await import('./instructions');
  const { DEFAULT_REGISTRY } = await import('./registry');

  const spStepIds: string[] = [];
  for (const stage of DEFAULT_REGISTRY.stages) {
    for (const step of stage.steps ?? []) {
      spStepIds.push(step.id);
    }
  }
  assert.ok(spStepIds.length >= 30, 'Expected full set of registered Sp_* steps');
  assert.ok(spStepIds.includes('Sp_12_DraftBeat'));
  assert.ok(spStepIds.includes('Sp_12_AssembleScene'));

  // Every registered Sp_* step must have an explicit entry with non-empty fileName, sourceLayer, reason
  for (const stepId of spStepIds) {
    const entries = STEP_RECOMMENDED_CONTEXT[stepId];
    assert.ok(Array.isArray(entries) && entries.length > 0, `Missing recommended context for ${stepId}`);
    for (const entry of entries) {
      assert.ok(entry.fileName.trim().length > 0, `Empty fileName in ${stepId}`);
      assert.ok(entry.sourceLayer.trim().length > 0, `Empty sourceLayer in ${stepId}`);
      assert.ok(entry.reason.trim().length > 0, `Empty reason in ${stepId}`);
    }

    // Works with or without Sp_ prefix when prefix === 'Sp_'
    const stripped = stepId.replace(/^Sp_/, '');
    assert.deepEqual(getStepRecommendedContext(stripped, 'Sp_'), entries);
  }

  // Every layer fallback has non-empty valid recommendations
  const expectedLayers = [
    'Root',
    'St_0',
    'St_1',
    'St_2',
    'St_3',
    'St_4',
    'St_5',
    'St_6',
    'St_7',
    'St_8',
    'St_9',
    'St_10',
    'St_11',
    'St_12',
    'St_Diag',
  ];
  for (const layerId of expectedLayers) {
    const entries = LAYER_RECOMMENDED_CONTEXT[layerId];
    assert.ok(Array.isArray(entries) && entries.length > 0, `Missing layer fallback for ${layerId}`);
    const stagePath = layerId === 'Root' ? '' : `${layerId}/0`;
    assert.deepEqual(getStepRecommendedContext('single_shot_ai', 'To_', stagePath), entries);
  }

  // buildInstructionDefaults wires recommendedContext cleanly for steps and beat-to-prose
  const fakeSettings = {
    stagePath: 'St_0/0',
    ancestorScopes: [],
    values: {
      backend: 'lorem_ipsum',
      model: 'lorem-editorial-v1',
      temperature: 0.7,
      num_ctx: 4096,
      max_tokens: 1024,
      keep_alive: '5m',
      system_prompt: 'Base prompt.',
    },
    provenance: {},
  };

  for (const check of [
    { toolId: 'Sp_0_PremiseInterview', stagePath: 'St_0/0', expectFile: 'outline.md' },
    { toolId: 'Sp_1_MacroArc', stagePath: 'St_0/0/St_1/0', expectFile: 'premise.md' },
    { toolId: 'Sp_12_DraftBeat', stagePath: 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_12/0', isBeatProse: true, expectFile: 'style_guide.md' },
    { toolId: 'Sp_12_AssembleScene', stagePath: 'St_0/0/St_1/0/St_4/0/St_7/0/St_10/0/St_12/0', expectFile: 'story_beats.yaml' },
  ]) {
    const defaults = buildInstructionDefaults({
      registry: DEFAULT_REGISTRY,
      settings: fakeSettings,
      toolId: check.toolId,
      prefix: 'Sp_',
      stagePath: check.stagePath,
      isBeatProse: check.isBeatProse,
    });
    assert.ok(
      defaults.recommendedContext?.some((r) => r.fileName === check.expectFile),
      `Expected ${check.toolId} to recommend ${check.expectFile}`
    );
  }
});

test('empty and whitespace-only context files are excluded from loader, beat auto-context, token breakdown, and AI message builders', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-emptyctx-'));
  try {
    await createProject(tmpDir, 'EmptyCtxBook', false);
    const projectDir = path.join(tmpDir, 'EmptyCtxBook');
    const st0 = await createChildStage(tmpDir, 'EmptyCtxBook', '', 'St_0');

    await fs.writeFile(path.join(projectDir, 'empty.md'), '', 'utf8');
    await fs.writeFile(path.join(projectDir, 'whitespace.md'), '   \n\t\r\n  ', 'utf8');
    await fs.writeFile(path.join(projectDir, 'filled.md'), 'Canon lore that matters.', 'utf8');

    // Non-strict load excludes empty & whitespace-only without treating them as missing
    const nonStrict = await loadProjectContextFiles({
      projectsDir: tmpDir,
      projectName: 'EmptyCtxBook',
      stagePath: st0.stagePath,
      refs: ['empty.md', 'whitespace.md', 'filled.md'],
      strict: false,
    });
    assert.deepEqual(nonStrict.loaded.map((f) => f.name), ['filled.md']);
    assert.deepEqual(nonStrict.empty, ['empty.md', 'whitespace.md']);
    assert.deepEqual(nonStrict.missing, []);

    // Strict load also safely skips empty files instead of throwing
    const strictRes = await loadProjectContextFiles({
      projectsDir: tmpDir,
      projectName: 'EmptyCtxBook',
      stagePath: st0.stagePath,
      refs: ['empty.md', 'whitespace.md', 'filled.md'],
      strict: true,
    });
    assert.deepEqual(strictRes.loaded.map((f) => f.name), ['filled.md']);
    assert.deepEqual(strictRes.empty, ['empty.md', 'whitespace.md']);

    // Beat auto-context skips empty/whitespace-only previous beat output
    const autoEmpty = buildBeatAutoContextFiles(
      { beat: { index: 1, title: 'Next Beat', intent: 'Follow up.' } },
      {
        beat: { index: 0, title: 'Prev Beat', intent: 'Setup.' },
        activeRun: { output: '   \n  ' } as never,
      }
    );
    assert.deepEqual(autoEmpty.map((f) => f.name), ['beat_1_spec.md']);

    // Token breakdown ignores empty/whitespace-only entries (no +8 header token waste)
    const breakdown = calculateContextBreakdown({
      maxContextTokens: 4096,
      systemPrompt: 'System.',
      selectedFiles: [
        { name: 'empty.md', content: '' },
        { name: 'whitespace.md', content: '  \n\t ' },
        { name: 'filled.md', content: 'Canon lore that matters.' },
      ],
      prompt: 'Draft.',
    });
    assert.deepEqual(breakdown.fileBreakdown.map((f) => f.name), ['filled.md']);

    // Direct buildOllamaMessages call filters empty files from both context block and Turn 2+ manifest
    const messages = buildOllamaMessages({
      model: 'llama3.1:8b',
      systemPrompt: 'System.',
      contextFiles: [
        { name: 'empty.md', content: '' },
        { name: 'whitespace.md', content: '\n   \t' },
        { name: 'filled.md', content: 'Canon lore that matters.' },
      ],
      prompt: 'Follow up',
      history: [
        { role: 'user', content: 'Initial turn', timestamp: new Date().toISOString() },
        { role: 'assistant', content: 'Reply', timestamp: new Date().toISOString() },
      ],
      temperature: 0.7,
      numCtx: 4096,
      maxTokens: 256,
    });
    const combined = messages.map((m) => m.content).join('\n');
    assert.ok(combined.includes('filled.md'));
    assert.ok(!combined.includes('empty.md'));
    assert.ok(!combined.includes('whitespace.md'));

    // When ALL context files are empty, no "Attached Context Files" wrapper is emitted at all
    const allEmptyMessages = buildOllamaMessages({
      model: 'llama3.1:8b',
      systemPrompt: 'System.',
      contextFiles: [
        { name: 'empty.md', content: '' },
        { name: 'whitespace.md', content: '  \n  ' },
      ],
      prompt: 'Hello',
      history: [],
      temperature: 0.7,
      numCtx: 4096,
      maxTokens: 256,
    });
    assert.equal(allEmptyMessages[1].content, 'Hello');

    // LoremIpsumBackend ignores empty files in output summary & references
    const mockBackend = new LoremIpsumBackend('lorem_ipsum', { default_model: 'lorem-editorial-v1' });
    const mockResult = await mockBackend.generate({
      model: 'lorem-editorial-v1',
      systemPrompt: 'System.',
      contextFiles: [
        { name: 'empty.md', content: '' },
        { name: 'whitespace.md', content: '   \n' },
      ],
      prompt: 'Draft something.',
      history: [],
      temperature: 0.7,
      numCtx: 4096,
      maxTokens: 256,
    });
    assert.match(mockResult.output, /No stage context files attached/);
    assert.ok(!mockResult.output.includes('empty.md'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('layer_notes_builder auto-selects expected layer files + ancestor notes.md, keeps missing-info outside notes.md, and reconciles registry.yaml', async () => {
  const {
    LAYER_NOTES_TOOL_ID,
    parseMissingInfoNotice,
    selectLayerNotesAutoContext,
  } = await import('../src/shared/layerNotesContext');
  const { extractGeneratedArtifacts, getStepArtifactSpecs } = await import('./artifacts');
  const { buildInstructionDefaults } = await import('./instructions');
  const { DEFAULT_REGISTRY, ensureRegistryYaml } = await import('./registry');

  // 1. ensureRegistryYaml reconciles layer_notes_builder into an older v2 registry.yaml without losing customizations
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-layernotes-'));
  try {
    const legacyV2 = structuredClone(DEFAULT_REGISTRY);
    const genStage = legacyV2.stages.find((s) => s.id === 'St_Gen')!;
    genStage.tools = genStage.tools.filter((t) => t.id !== LAYER_NOTES_TOOL_ID);
    const singleShot = genStage.tools.find((t) => t.id === 'single_shot_ai')!;
    singleShot.disabled = true;
    const YAML = (await import('yaml')).default;
    await fs.writeFile(path.join(tmpDir, 'registry.yaml'), YAML.stringify(legacyV2), 'utf8');

    const reconciled = await ensureRegistryYaml(tmpDir);
    const recGen = reconciled.stages.find((s) => s.id === 'St_Gen')!;
    assert.ok(recGen.tools.some((t) => t.id === LAYER_NOTES_TOOL_ID));
    assert.equal(recGen.tools.find((t) => t.id === 'single_shot_ai')?.disabled, true);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // 2. selectLayerNotesAutoContext selects expected non-empty files + ancestor notes.md, skips empty & current/descendant notes.md
  const available = [
    { relativePath: 'notes.md', name: 'notes.md', stagePath: '', sourceType: 'stage-file' as const, sizeBytes: 42, modifiedAt: '' },
    { relativePath: 'St_0/0/premise.md', name: 'premise.md', stagePath: 'St_0/0', sourceType: 'stage-file' as const, sizeBytes: 120, modifiedAt: '' },
    { relativePath: 'St_0/0/style_guide.md', name: 'style_guide.md', stagePath: 'St_0/0', sourceType: 'stage-file' as const, sizeBytes: 0, modifiedAt: '' },
    { relativePath: 'St_0/0/notes.md', name: 'notes.md', stagePath: 'St_0/0', sourceType: 'stage-file' as const, sizeBytes: 55, modifiedAt: '' },
    { relativePath: 'St_0/0/St_1/0/notes.md', name: 'notes.md', stagePath: 'St_0/0/St_1/0', sourceType: 'stage-file' as const, sizeBytes: 88, modifiedAt: '' },
    { relativePath: 'St_0/0/St_1/0/St_4/0/notes.md', name: 'notes.md', stagePath: 'St_0/0/St_1/0/St_4/0', sourceType: 'stage-file' as const, sizeBytes: 90, modifiedAt: '' },
  ];
  const st1Specs = [
    { fileName: 'premise.md', sourceLayer: 'St_0', reason: 'Foundation' },
    { fileName: 'style_guide.md', sourceLayer: 'St_0', reason: 'Voice', optional: true },
    { fileName: 'macro_narrative.md', sourceLayer: 'St_1', reason: 'Outline' },
    { fileName: 'notes.md', sourceLayer: 'Current Stage', reason: 'Local notes', optional: true },
  ];
  const selection = selectLayerNotesAutoContext('St_0/0/St_1/0', st1Specs, available);
  assert.deepEqual(selection.expectedMatchedPaths, ['St_0/0/premise.md']);
  assert.deepEqual(selection.ancestorNotesPaths, ['notes.md', 'St_0/0/notes.md']);
  assert.deepEqual(selection.selectedPaths, ['St_0/0/premise.md', 'notes.md', 'St_0/0/notes.md']);
  assert.deepEqual(selection.skippedEmptyPaths, ['St_0/0/style_guide.md']);
  assert.deepEqual(
    selection.missingExpected.map((m) => m.fileName),
    ['style_guide.md', 'macro_narrative.md']
  );

  // 3. parseMissingInfoNotice & extractGeneratedArtifacts strip missing-info strictly outside notes.md
  const rawWithFence = [
    '### Draft Output',
    '```artifact:notes.md',
    '# Layer Notes',
    '',
    'Clean synthesized facts only.',
    '```',
    '```missing-info',
    '- Clarify antagonist motive for Act 2.',
    '- Confirm timeline gap between chapters.',
    '```',
  ].join('\n');
  const parsed = parseMissingInfoNotice(rawWithFence);
  assert.deepEqual(parsed.items, [
    'Clarify antagonist motive for Act 2.',
    'Confirm timeline gap between chapters.',
  ]);
  const specs = getStepArtifactSpecs(LAYER_NOTES_TOOL_ID, 'To_');
  const extracted = extractGeneratedArtifacts(rawWithFence, specs);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].spec.fileName, 'notes.md');
  assert.ok(extracted[0].content.includes('Clean synthesized facts only.'));
  assert.ok(!extracted[0].content.includes('antagonist motive'));

  // Fallback without artifact fence still strips WARNING: lines from notes.md
  const fallbackRaw = 'WARNING: Missing setting rules.\n- Need magic cost limit.\n\n# Clean Notes\n\nHarbor storm scene.';
  const fallbackExtracted = extractGeneratedArtifacts(fallbackRaw, specs);
  assert.ok(fallbackExtracted[0].content.includes('Harbor storm scene.'));
  assert.ok(!fallbackExtracted[0].content.includes('WARNING:'));
  assert.ok(!fallbackExtracted[0].content.includes('magic cost limit'));

  // 4. buildInstructionDefaults & LoremIpsumBackend support full initial -> revision resolution loop
  const inst = buildInstructionDefaults({
    registry: DEFAULT_REGISTRY,
    settings: {
      values: {
        backend: 'lorem_ipsum',
        model: 'lorem-editorial-v1',
        temperature: 0.7,
        num_ctx: 4096,
        max_tokens: 1024,
        keep_alive: '5m',
        system_prompt: 'Base.',
      },
      provenance: {},
      ancestorScopes: [],
    },
    toolId: LAYER_NOTES_TOOL_ID,
    prefix: 'To_',
    stagePath: 'St_0/0/St_1/0',
    interactiveMode: true,
  });
  assert.equal(inst.expectedArtifacts?.[0]?.fileName, 'notes.md');
  assert.ok(inst.taskInstruction.includes('Missing Information Notice'));

  const mock = new LoremIpsumBackend('lorem_ipsum', { default_model: 'lorem-editorial-v1' });
  const initialRes = await mock.generate({
    model: 'lorem-editorial-v1',
    systemPrompt: inst.taskInstruction,
    contextFiles: [{ name: 'St_0/0/premise.md', content: 'Premise text.' }],
    prompt: '',
    history: [],
    temperature: 0.7,
    numCtx: 4096,
    maxTokens: 512,
  });
  assert.ok(parseMissingInfoNotice(initialRes.output).items.length > 0);
  const initialNotes = extractGeneratedArtifacts(initialRes.output, specs)[0].content;
  assert.ok(initialNotes.includes('St_0/0/premise.md'));
  assert.ok(!initialNotes.includes('missing-info'));

  const revisedRes = await mock.generate({
    model: 'lorem-editorial-v1',
    systemPrompt: inst.taskInstruction,
    contextFiles: [{ name: 'St_0/0/premise.md', content: 'Premise text.' }],
    prompt: 'Address the missing information below and emit an updated clean notes.md: Stakes escalate at dawn.',
    history: [{ role: 'assistant', content: initialRes.output, timestamp: new Date().toISOString() }],
    temperature: 0.7,
    numCtx: 4096,
    maxTokens: 512,
  });
  assert.equal(parseMissingInfoNotice(revisedRes.output).items.length, 0);
  assert.ok(
    extractGeneratedArtifacts(revisedRes.output, specs)[0].content.includes('Stakes escalate at dawn')
  );
});

test('targeted layer and family overrides obey tiered precedence, beat general ancestor overrides, and allow direct opt-out', () => {
  const baseLayers = [
    {
      stagePath: 'St_0/0',
      label: 'St_0/0',
      values: { model: 'model-general', temperature: 0.6 },
      families: {
        StageOutline: { model: 'model-outline', temperature: 0.45 },
      },
      stages: {
        St_12: { model: 'model-prose', temperature: 0.85 },
      },
    },
    {
      stagePath: 'St_0/0/St_4/0',
      label: 'St_4/0',
      values: { model: 'model-arc' },
    },
  ];

  // St_7/0 is in StageOutline family -> higher family rule beats intermediate general rule
  const chapterOutline = resolveEffectiveSettings(
    { backend: 'lorem_ipsum', model: 'default-m' },
    'St_0/0/St_4/0/St_7/0',
    baseLayers,
    [],
    {},
    { targetStageId: 'St_7', targetFamilyId: 'StageOutline' }
  );
  assert.equal(chapterOutline.values.model, 'model-outline');
  assert.equal(chapterOutline.provenance.model.overrideTarget?.kind, 'family');
  assert.equal(chapterOutline.provenance.model.sourcePath, 'St_0/0');

  // St_8/0 is in StagePlotPoints family -> deepest general ancestor (St_4/0) wins
  const chapterPlot = resolveEffectiveSettings(
    { backend: 'lorem_ipsum', model: 'default-m' },
    'St_0/0/St_4/0/St_8/0',
    baseLayers,
    [],
    {},
    { targetStageId: 'St_8', targetFamilyId: 'StagePlotPoints' }
  );
  assert.equal(chapterPlot.values.model, 'model-arc');
  assert.equal(chapterPlot.provenance.model.overrideTarget?.kind, 'all');
  assert.equal(chapterPlot.provenance.model.sourcePath, 'St_0/0/St_4/0');

  // St_12/0 under St_4/0 -> higher targeted St_12 rule beats intermediate general rule
  const proseInherited = resolveEffectiveSettings(
    { backend: 'lorem_ipsum', model: 'default-m' },
    'St_0/0/St_4/0/St_7/0/St_12/0',
    baseLayers,
    [],
    {},
    { targetStageId: 'St_12', targetFamilyId: 'StageProse' }
  );
  assert.equal(proseInherited.values.model, 'model-prose');
  assert.equal(proseInherited.values.temperature, 0.85);
  assert.equal(proseInherited.provenance.model.overrideTarget?.kind, 'stage');
  assert.equal(proseInherited.provenance.model.sourcePath, 'St_0/0');

  // Deeper targeted St_12 rule at St_7/0 beats St_0/0's St_12 rule
  const withDeeperStageRule = [
    ...baseLayers,
    {
      stagePath: 'St_0/0/St_4/0/St_7/0',
      label: 'St_0/0/St_4/0/St_7/0',
      values: {},
      stages: { St_12: { model: 'model-chapter-prose' } },
    },
  ];
  const proseChapterRefined = resolveEffectiveSettings(
    { backend: 'lorem_ipsum', model: 'default-m' },
    'St_0/0/St_4/0/St_7/0/St_12/0',
    withDeeperStageRule,
    [],
    {},
    { targetStageId: 'St_12', targetFamilyId: 'StageProse' }
  );
  assert.equal(proseChapterRefined.values.model, 'model-chapter-prose');
  assert.equal(proseChapterRefined.provenance.model.sourcePath, 'St_0/0/St_4/0/St_7/0');

  // Direct override on St_12/0 itself beats inherited targeted St_12 rule
  const withDirectOverride = [
    ...withDeeperStageRule,
    {
      stagePath: 'St_0/0/St_4/0/St_7/0/St_12/0',
      label: 'St_0/0/St_4/0/St_7/0/St_12/0',
      values: { model: 'model-scene-special' },
    },
  ];
  const proseDirect = resolveEffectiveSettings(
    { backend: 'lorem_ipsum', model: 'default-m' },
    'St_0/0/St_4/0/St_7/0/St_12/0',
    withDirectOverride,
    [],
    {},
    { targetStageId: 'St_12', targetFamilyId: 'StageProse' }
  );
  assert.equal(proseDirect.values.model, 'model-scene-special');
  assert.equal(proseDirect.provenance.model.sourcePath, 'St_0/0/St_4/0/St_7/0/St_12/0');
  assert.equal(proseDirect.provenance.model.overrideTarget?.kind, 'all');

  // Targeted backend override syncs model to backend default even if intermediate folder sets general model
  const backendSync = resolveEffectiveSettings(
    { backend: 'lorem_ipsum', model: 'lorem-editorial-v1' },
    'St_0/0/St_4/0/St_12/0',
    [
      {
        stagePath: 'St_0/0',
        label: 'St_0/0',
        values: {},
        stages: { St_12: { backend: 'ollama' } },
      },
      {
        stagePath: 'St_0/0/St_4/0',
        label: 'St_4/0',
        values: { model: 'lorem-concise-v1' },
      },
    ],
    [],
    { lorem_ipsum: 'lorem-editorial-v1', ollama: 'llama3.2:latest' },
    { targetStageId: 'St_12', targetFamilyId: 'StageProse' }
  );
  assert.equal(backendSync.values.backend, 'ollama');
  assert.equal(backendSync.values.model, 'llama3.2:latest');
  assert.equal(backendSync.provenance.model.isOverride, false);
});

test('saveStageOverride stores nested families/stages in Ov_settings.yaml, isolates siblings, validates targets, and prunes cleanly on revert', async () => {
  const { DEFAULT_REGISTRY } = await import('./registry');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-targeted-ov-'));
  try {
    await createProject(tmpDir, 'OverrideBook', false);
    const st0a = await createChildStage(tmpDir, 'OverrideBook', '', 'St_0');
    const st0b = await createChildStage(tmpDir, 'OverrideBook', '', 'St_0');
    const st4 = await createChildStage(tmpDir, 'OverrideBook', st0a.stagePath, 'St_4');
    const st12 = await createChildStage(tmpDir, 'OverrideBook', st4.stagePath, 'St_12');

    // Write backward-compatible flat Ov_settings.yaml first
    await saveStageOverride(tmpDir, 'OverrideBook', st0a.stagePath, { model: 'general-v1' });
    await saveStageOverride(
      tmpDir,
      'OverrideBook',
      st0a.stagePath,
      { model: 'outline-v1', temperature: 0.4 },
      { kind: 'family', id: 'StageOutline' },
      DEFAULT_REGISTRY
    );
    await saveStageOverride(
      tmpDir,
      'OverrideBook',
      st0a.stagePath,
      { model: 'prose-v1' },
      { kind: 'stage', id: 'St_12' },
      DEFAULT_REGISTRY
    );
    await saveStageOverride(tmpDir, 'OverrideBook', st4.stagePath, { model: 'arc-general-v1' });

    // Unknown targets are rejected
    await assert.rejects(() =>
      saveStageOverride(
        tmpDir,
        'OverrideBook',
        st0a.stagePath,
        { model: 'bad' },
        { kind: 'stage', id: 'St_999' },
        DEFAULT_REGISTRY
      )
    );
    await assert.rejects(() =>
      saveStageOverride(
        tmpDir,
        'OverrideBook',
        st0a.stagePath,
        { model: 'bad' },
        { kind: 'family', id: 'UnknownFamily' },
        DEFAULT_REGISTRY
      )
    );

    // Check physical YAML contains flat key + nested families + nested stages
    const ovPath = path.join(tmpDir, 'OverrideBook', st0a.stagePath, 'Ov_settings.yaml');
    const rawYaml = await fs.readFile(ovPath, 'utf8');
    assert.ok(rawYaml.includes('model: general-v1'));
    assert.ok(rawYaml.includes('families:'));
    assert.ok(rawYaml.includes('StageOutline:'));
    assert.ok(rawYaml.includes('stages:'));
    assert.ok(rawYaml.includes('St_12:'));

    // Effective settings verify precedence + sibling isolation
    const defaults = { backend: 'lorem_ipsum', model: 'global-v1', temperature: 0.7 };
    const proseSettings = await getStageEffectiveSettings(
      tmpDir,
      'OverrideBook',
      st12.stagePath,
      defaults,
      DEFAULT_REGISTRY
    );
    assert.equal(proseSettings.values.model, 'prose-v1');
    assert.equal(proseSettings.provenance.model.overrideTarget?.kind, 'stage');
    assert.equal(proseSettings.scopedRules?.[st0a.stagePath]?.stages?.St_12?.model, 'prose-v1');

    const arcSettings = await getStageEffectiveSettings(
      tmpDir,
      'OverrideBook',
      st4.stagePath,
      defaults,
      DEFAULT_REGISTRY
    );
    assert.equal(arcSettings.values.model, 'arc-general-v1');
    assert.equal(arcSettings.values.temperature, 0.4); // from StageOutline family override

    const siblingSettings = await getStageEffectiveSettings(
      tmpDir,
      'OverrideBook',
      st0b.stagePath,
      defaults,
      DEFAULT_REGISTRY
    );
    assert.equal(siblingSettings.values.model, 'global-v1'); // zero leak from St_0/0 to St_0/1

    // Scoped revert deletes ONLY St_12 rule, preserving general & family rules
    await saveStageOverride(
      tmpDir,
      'OverrideBook',
      st0a.stagePath,
      { model: undefined },
      { kind: 'stage', id: 'St_12' },
      DEFAULT_REGISTRY
    );
    const afterRevertProse = await getStageEffectiveSettings(
      tmpDir,
      'OverrideBook',
      st12.stagePath,
      defaults,
      DEFAULT_REGISTRY
    );
    assert.equal(afterRevertProse.values.model, 'arc-general-v1');
    assert.equal(afterRevertProse.scopedRules?.[st0a.stagePath]?.general?.model, 'general-v1');
    assert.equal(
      afterRevertProse.scopedRules?.[st0a.stagePath]?.families?.StageOutline?.model,
      'outline-v1'
    );
    assert.equal(afterRevertProse.scopedRules?.[st0a.stagePath]?.stages?.St_12, undefined);

    // Clearing all keys in St_4/0 removes Ov_settings.yaml file cleanly
    await saveStageOverride(
      tmpDir,
      'OverrideBook',
      st4.stagePath,
      { model: undefined },
      { kind: 'all' },
      DEFAULT_REGISTRY
    );
    await assert.rejects(() =>
      fs.access(path.join(tmpDir, 'OverrideBook', st4.stagePath, 'Ov_settings.yaml'))
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 3 character workflow helpers parse minimal roster, build strict 1-to-1 pairs, classify notes, and render Markdown table', async () => {
  const {
    appendCoreCharacterMarkdown,
    buildCharacterPairs,
    getCharacterFileName,
    parseCoreCharactersMarkdown,
    parseIntegrationReviewSentence,
    renderIntegrationReviewMarkdown,
  } = await import('../src/shared/characterWorkflow');

  let md = appendCoreCharacterMarkdown('', {
    name: 'Mara Vance',
    blurb: 'Adoptive sister, antagonist, girlfriend of Tracy Davis.',
  });
  md = appendCoreCharacterMarkdown(md, {
    name: 'Tracy Davis',
    blurb: 'Protagonist, harbor inspector.',
  });
  const parsed = parseCoreCharactersMarkdown(md);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].fileName, 'char_mara_vance.md');
  assert.equal(parsed[0].blurb, 'Adoptive sister, antagonist, girlfriend of Tracy Davis.');
  assert.equal(getCharacterFileName("O'Brien Jr."), 'char_obrien_jr.md');

  // Bullet fallback parsing
  const bullets = parseCoreCharactersMarkdown(
    '- **Devon Hale**: Dock mechanic and secret informant.\n- Nora Lin: Archivist at the tidal station.'
  );
  assert.equal(bullets.length, 2);
  assert.equal(bullets[1].fileName, 'char_nora_lin.md');

  // Strict unique 1-to-1 pairs (3 files => 3 pairs, no self-pairs)
  const files = ['char_a.md', 'char_b.md', 'char_c.md'];
  const allPairs = buildCharacterPairs(files);
  assert.equal(allPairs.length, 3);
  for (const p of allPairs) {
    assert.notEqual(p.fileA, p.fileB);
  }
  const focused = buildCharacterPairs(files, 'char_b.md');
  assert.equal(focused.length, 2);
  assert.ok(focused.every((p) => p.fileA === 'char_b.md' || p.fileB === 'char_b.md'));

  // Sentence parser strips <think> and classifies clear vs conflict
  const clear = parseIntegrationReviewSentence(
    '<think>No contradictions found.</think>\nNo discrepancies found.'
  );
  assert.equal(clear.status, 'clear');
  assert.equal(clear.note, 'No discrepancies found.');

  const conflict = parseIntegrationReviewSentence(
    'Mara describes herself as an only child while Tracy describes her as her adoptive sister. Extra trailing sentence.'
  );
  assert.equal(conflict.status, 'conflict');
  assert.ok(!conflict.note.includes('Extra trailing sentence'));

  const table = renderIntegrationReviewMarkdown([
    {
      pairKey: 'char_mara_vance.md__vs__char_tracy_davis.md',
      fileA: 'char_mara_vance.md',
      nameA: 'Mara Vance',
      fileB: 'char_tracy_davis.md',
      nameB: 'Tracy Davis',
      status: 'conflict',
      note: 'Sibling status conflicts.',
      checkedAt: '2026-12-30T10:00:00Z',
    },
  ]);
  assert.ok(table.includes('| Character A | Character B | Status | Conflict Note | Checked |'));
  assert.ok(table.includes('Sibling status conflicts.'));
});

test('characterStore persists dossiers and 1-to-1 integration reviews with mock contradiction detection', async () => {
  const {
    buildIntegrationReviewPrompt,
    getCharacterWorkflowState,
    readCharacterDossierFile,
    saveCharacterReviewEntry,
    updateCharacterReviewEntry,
  } = await import('./characterStore');
  const { LoremIpsumBackend } = await import('./backends');
  const {
    CHARACTER_REVIEW_MARKDOWN_FILE,
    CHARACTER_REVIEW_SIDECAR_FILE,
    parseIntegrationReviewSentence,
  } = await import('../src/shared/characterWorkflow');
  const { writeStageFile } = await import('./projectStore');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-chars-'));
  try {
    await createProject(tmpDir, 'CharBook', false);
    const st3Path = 'St_3/0';
    const stageDir = path.join(tmpDir, 'CharBook', st3Path);
    await fs.mkdir(stageDir, { recursive: true });

    await writeStageFile(
      tmpDir,
      'CharBook',
      st3Path,
      'core_characters.md',
      '## Mara Vance\nAdoptive sister, antagonist.\n\n## Tracy Davis\nProtagonist, harbor inspector.\n'
    );
    await writeStageFile(
      tmpDir,
      'CharBook',
      st3Path,
      'char_mara_vance.md',
      '# Mara Vance\nRaised as an only child in Port Veridian.\n'
    );
    await writeStageFile(
      tmpDir,
      'CharBook',
      st3Path,
      'char_tracy_davis.md',
      '# Tracy Davis\nProtectively watches over her adoptive sister Mara.\n'
    );

    const charA = await readCharacterDossierFile(tmpDir, 'CharBook', st3Path, 'char_mara_vance.md');
    const charB = await readCharacterDossierFile(tmpDir, 'CharBook', st3Path, 'char_tracy_davis.md');

    const backend = new LoremIpsumBackend('lorem_ipsum', { enabled: true });
    const conflictGen = await backend.generate({
      model: 'lorem-editorial-v1',
      systemPrompt: buildIntegrationReviewPrompt(charA.characterName, charB.characterName),
      contextFiles: [
        { name: charA.fileName, content: charA.content },
        { name: charB.fileName, content: charB.content },
      ],
      prompt: '',
      history: [],
      temperature: 0.2,
      numCtx: 4096,
      maxTokens: 160,
    });
    const parsedConflict = parseIntegrationReviewSentence(conflictGen.output);
    assert.equal(parsedConflict.status, 'conflict');

    const saved = await saveCharacterReviewEntry(tmpDir, 'CharBook', st3Path, {
      fileA: charA.fileName,
      nameA: charA.characterName,
      fileB: charB.fileName,
      nameB: charB.characterName,
      status: parsedConflict.status,
      note: parsedConflict.note,
      model: conflictGen.model,
    });

    // Clear check with [clear]
    const clearGen = await backend.generate({
      model: 'lorem-editorial-v1',
      systemPrompt: buildIntegrationReviewPrompt('A', 'B'),
      contextFiles: [
        { name: charA.fileName, content: charA.content },
        { name: charB.fileName, content: charB.content },
      ],
      prompt: '[clear]',
      history: [],
      temperature: 0.2,
      numCtx: 4096,
      maxTokens: 160,
    });
    assert.equal(parseIntegrationReviewSentence(clearGen.output).status, 'clear');

    await updateCharacterReviewEntry(tmpDir, 'CharBook', st3Path, saved.entry.pairKey, {
      status: 'resolved',
      note: 'Updated Mara to be adopted at age 10.',
    });

    const ws = await getCharacterWorkflowState(tmpDir, 'CharBook', st3Path);
    assert.equal(ws.coreCharacters.length, 2);
    assert.equal(ws.characterFiles.length, 2);
    assert.equal(ws.totalUniquePairs, 1);
    assert.equal(ws.reviews[0].status, 'resolved');

    const mdTable = await fs.readFile(path.join(stageDir, CHARACTER_REVIEW_MARKDOWN_FILE), 'utf8');
    const sidecar = await fs.readFile(path.join(stageDir, CHARACTER_REVIEW_SIDECAR_FILE), 'utf8');
    assert.ok(mdTable.includes('Updated Mara to be adopted at age 10.'));
    assert.ok(sidecar.includes('resolved'));

    // Reject path traversal / non-character filenames
    await assert.rejects(() =>
      readCharacterDossierFile(tmpDir, 'CharBook', st3Path, '../core_characters.md')
    );
    await assert.rejects(() =>
      readCharacterDossierFile(tmpDir, 'CharBook', st3Path, 'notes.md')
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('ensureRegistryYaml migrates legacy Sp_3_CharacterBible into the new Stage 3 Character Studio workflow', async () => {
  const YAML = (await import('yaml')).default;
  const { ensureRegistryYaml } = await import('./registry');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stagecraft-reg-st3-'));
  try {
    const legacy = {
      version: 2,
      families: [],
      stages: [
        {
          id: 'St_3',
          label: 'Character Bibles',
          description: 'Legacy St_3',
          family: 'StageWorld',
          recommendedChildren: [],
          hidden: false,
          disabled: false,
          inheritGeneralTools: true,
          tools: [],
          steps: [
            {
              id: 'Sp_3_CharacterBible',
              label: 'Character Bible Build',
              description: 'Old step',
              mode: 'sync',
              toolKind: 'interactive-notes-ai',
            },
            {
              id: 'Sp_3_CanonAudit',
              label: 'Canon Audit',
              description: 'Keep me',
              mode: 'async',
              toolKind: 'single-shot-ai',
            },
          ],
        },
      ],
    };
    await fs.writeFile(path.join(tmpDir, 'registry.yaml'), YAML.stringify(legacy), 'utf8');

    const migrated = await ensureRegistryYaml(tmpDir);
    const st3 = migrated.stages.find((s) => s.id === 'St_3');
    assert.ok(st3, 'Expected St_3 stage');
    assert.ok(st3.tools.some((t) => t.id === 'character_studio' && t.kind === 'character-workflow'));
    assert.ok(!st3.steps.some((s) => s.id === 'Sp_3_CharacterBible'));
    assert.ok(st3.steps.some((s) => s.id === 'Sp_3_CoreCharacterList'));
    assert.ok(st3.steps.some((s) => s.id === 'Sp_3_CharacterExpansion'));
    assert.ok(st3.steps.some((s) => s.id === 'Sp_3_IntegrationReview'));
    assert.ok(st3.steps.some((s) => s.id === 'Sp_3_CharacterRevision' && s.disabled === true));
    assert.ok(st3.steps.some((s) => s.id === 'Sp_3_CanonAudit'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});





