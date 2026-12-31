import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ChatMessage,
  DownstreamChangeMode,
  GenerationStreamEvent,
  OverrideTarget,
  RunStatus,
  SettingValueMap,
} from './src/shared/types.ts';
import { formatOverrideTargetLabel, normalizeOverrideTarget } from './server/overrides.ts';
import { BackendRegistry, GenerationTimeoutError } from './server/backends.ts';
import {
  applyDownstreamBeatChange,
  assembleSceneProse,
  buildDeltaWarning,
  getBeatWorkspaceState,
  resolveDirectParentStagePath,
  resolveParentScenePath,
  updateBeatRunMeta,
  writeBeatRun,
} from './server/beatStore.ts';
import {
  buildCharacterExpansionPrompt,
  buildIntegrationReviewPrompt,
  getCharacterFileName,
  getCharacterWorkflowState,
  readCharacterDossierFile,
  saveCharacterReviewEntry,
  updateCharacterReviewEntry,
} from './server/characterStore.ts';
import {
  CORE_CHARACTERS_FILE,
  isCharacterDossierFile,
  parseIntegrationReviewSentence,
} from './src/shared/characterWorkflow.ts';
import {
  AUTHORSHIP_SIDECAR_FILE,
  getOrCreateAuthorshipManifest,
  overrideFileAuthorshipOrigin,
  syncProjectAuthorship,
} from './server/authorship.ts';
import { promoteRunArtifacts } from './server/artifacts.ts';
import { calculateContextBreakdown } from './server/contextBudget.ts';
import {
  buildBeatAutoContextFiles,
  loadProjectContextFiles,
  logContextDispatch,
} from './server/contextFiles.ts';
import {
  buildInstructionDefaults,
  composeSystemInstructions,
  resolveDefaultTaskInstruction,
  validateInstructionOverride,
} from './server/instructions.ts';
import { commitProjectChanges, getUncommittedCount, hasGitRepo } from './server/gitService.ts';
import { assertPathInside, validateProjectName } from './server/pathSafety.ts';
import {
  buildStageTree,
  createChildStage,
  createProject,
  deleteProject,
  deleteStageLayer,
  dismissRunUpwardWarning,
  ensureStarterProject,
  getStageEffectiveSettings,
  listProjectContextFiles,
  listProjects,
  listStageFiles,
  listToolRuns,
  readStageFile,
  saveStageOverride,
  saveToolRun,
  updateToolRunMessageExclusion,
  updateToolRunStatus,
  writeStageFile,
} from './server/projectStore.ts';
import {
  ensureBackendsYaml,
  ensureRegistryYaml,
  updateBackendsKeepAliveYaml,
  type ParsedBackendsFile,
} from './server/registry.ts';
import {
  createDomainAndCorsMiddleware,
  ensureServerConfigYaml,
  parseHostHeader,
  resolveProjectsDir,
} from './server/serverConfig.ts';

const PROJECTS_DIR = resolveProjectsDir();

function buildBackendDefaults(backendsCfg: ParsedBackendsFile): {
  globalDefaults: SettingValueMap;
  backendDefaultModels: Record<string, string>;
} {
  const backendDefaultModels: Record<string, string> = {};
  for (const [id, entry] of Object.entries(backendsCfg.backends)) {
    if (entry.default_model) {
      backendDefaultModels[id] = entry.default_model;
    }
  }
  const globalDefaults: SettingValueMap = {
    backend: backendsCfg.active_backend,
    ...backendsCfg.defaults,
  };
  const activeDefaultModel = backendDefaultModels[backendsCfg.active_backend];
  if (activeDefaultModel && !globalDefaults.model) {
    globalDefaults.model = activeDefaultModel;
  }
  return { globalDefaults, backendDefaultModels };
}

function getErrorStatus(err: unknown): number {
  if (err instanceof GenerationTimeoutError) return 504;
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('Request rejected:') || msg.includes('unresponsive')) return 503;
  if (msg.includes('Invalid') || msg.includes('escapes') || msg.includes('cannot be empty') || msg.includes('Failed to load attached context file')) {
    return 400;
  }
  if (msg.includes('already exists')) return 409;
  if (msg.includes('ENOENT')) return 404;
  return 500;
}

function sendError(res: express.Response, err: unknown) {
  const status = getErrorStatus(err);
  const message = err instanceof Error ? err.message : String(err);
  res.status(status).json({ error: message });
}

async function createApp() {
  const { config: serverConfig, configPath: serverConfigPath } =
    await ensureServerConfigYaml(PROJECTS_DIR);
  await ensureBackendsYaml(PROJECTS_DIR);
  await ensureRegistryYaml(PROJECTS_DIR);
  await ensureStarterProject(PROJECTS_DIR);

  const app = express();
  app.set('trust proxy', serverConfig.trust_proxy);
  app.use(createDomainAndCorsMiddleware(serverConfig));
  app.use(express.json({ limit: `${serverConfig.max_request_body_mb}mb` }));

  app.get('/api/backends', async (_req, res) => {
    try {
      const cfg = await ensureBackendsYaml(PROJECTS_DIR);
      const registry = new BackendRegistry(cfg);
      const status = await registry.getStatusSummary();
      res.json(status);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/backends/defaults', async (req, res) => {
    try {
      const keepAlive = req.body?.keepAlive;
      const backendId =
        typeof req.body?.backendId === 'string' && req.body.backendId.trim()
          ? req.body.backendId.trim()
          : undefined;
      if (keepAlive === undefined) {
        res.status(400).json({ error: 'keepAlive value is required.' });
        return;
      }
      const cfg = await updateBackendsKeepAliveYaml(PROJECTS_DIR, keepAlive, backendId);
      const registry = new BackendRegistry(cfg);
      const status = await registry.getStatusSummary();
      res.json(status);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/backends/:id/load', async (req, res) => {
    try {
      const backendId = String(req.params.id ?? '').trim();
      const model =
        typeof req.body?.model === 'string' && req.body.model.trim()
          ? req.body.model.trim()
          : undefined;
      if (model && (model.length > 200 || /[\r\n\0]/.test(model))) {
        res.status(400).json({ error: 'Invalid model name.' });
        return;
      }
      const keepAliveRaw = req.body?.keepAlive;
      if (
        keepAliveRaw !== undefined &&
        typeof keepAliveRaw !== 'string' &&
        typeof keepAliveRaw !== 'number'
      ) {
        res.status(400).json({ error: 'Invalid keepAlive value.' });
        return;
      }
      const cfg = await ensureBackendsYaml(PROJECTS_DIR);
      const registry = new BackendRegistry(cfg);
      const backend = registry.getBackend(backendId);
      const result = await backend.loadModel(model, keepAliveRaw);
      const status = await registry.getStatusSummary();
      res.json({
        loaded: result.loaded,
        keepAlive: result.keepAlive,
        loadDurationMs: result.loadDurationMs,
        modelInfo: result.modelInfo,
        status,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/backends/:id/unload', async (req, res) => {
    try {
      const backendId = String(req.params.id ?? '').trim();
      const model =
        typeof req.body?.model === 'string' && req.body.model.trim()
          ? req.body.model.trim()
          : undefined;
      if (model && (model.length > 200 || /[\r\n\0]/.test(model))) {
        res.status(400).json({ error: 'Invalid model name.' });
        return;
      }
      const cfg = await ensureBackendsYaml(PROJECTS_DIR);
      const registry = new BackendRegistry(cfg);
      const backend = registry.getBackend(backendId);
      const result = await backend.unloadModel(model);
      const status = await registry.getStatusSummary();
      res.json({ unloaded: result.unloaded, status });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects', async (_req, res) => {
    try {
      await ensureStarterProject(PROJECTS_DIR);
      const projects = await listProjects(PROJECTS_DIR);
      res.json({ projects });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects', async (req, res) => {
    try {
      const name = String(req.body?.name ?? '');
      const seedStarterFiles = Boolean(req.body?.seedStarterFiles ?? true);
      const project = await createProject(PROJECTS_DIR, name, seedStarterFiles);
      res.status(201).json({ project });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/projects/:name', async (req, res) => {
    try {
      await deleteProject(PROJECTS_DIR, req.params.name);
      const projects = await listProjects(PROJECTS_DIR);
      res.json({ deleted: true, projects });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:name/workspace', async (req, res) => {
    try {
      const projectName = validateProjectName(req.params.name);
      const projectDir = assertPathInside(PROJECTS_DIR, path.join(PROJECTS_DIR, projectName));
      const stat = await fs.stat(projectDir);

      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);
      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const backendRegistry = new BackendRegistry(backendsCfg);

      const [tree, backends, hasGit, uncommittedCount, authorship] = await Promise.all([
        buildStageTree(PROJECTS_DIR, projectName, registryConfig),
        backendRegistry.getStatusSummary(),
        hasGitRepo(projectDir),
        getUncommittedCount(projectDir),
        getOrCreateAuthorshipManifest(PROJECTS_DIR, projectName),
      ]);

      const countNodes = (n: typeof tree): number =>
        n.children.reduce((acc, c) => acc + 1 + countNodes(c), 0);

      res.json({
        project: {
          name: projectName,
          createdAt: stat.birthtime.toISOString(),
          stageCount: countNodes(tree),
          hasGit,
          uncommittedCount,
          authorship: authorship.summary,
        },
        tree,
        registry: registryConfig,
        backends,
        authorship,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:name/authorship', async (req, res) => {
    try {
      const projectName = validateProjectName(req.params.name);
      const manifest = await getOrCreateAuthorshipManifest(PROJECTS_DIR, projectName);
      res.json({ manifest });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/authorship/rescan', async (req, res) => {
    try {
      const projectName = validateProjectName(req.params.name);
      const manifest = await syncProjectAuthorship(PROJECTS_DIR, projectName, { forceWrite: true });
      res.json({
        manifest,
        commitSuggestion: {
          recommendedMessage: `Rescan authorship.yaml for ${projectName}`,
          summary: `Synced ${manifest.summary.trackedFiles} tracked files (${manifest.summary.humanPercent}% human / ${manifest.summary.aiPercent}% AI)`,
          changedPaths: [AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/projects/:name/authorship/file', async (req, res) => {
    try {
      const projectName = validateProjectName(req.params.name);
      const relativePath = String(req.body?.relativePath ?? '').trim();
      const origin = req.body?.origin;
      if (!relativePath) {
        res.status(400).json({ error: 'relativePath is required.' });
        return;
      }
      if (origin !== 'human' && origin !== 'ai') {
        res.status(400).json({ error: 'origin must be "human" or "ai".' });
        return;
      }
      const manifest = await overrideFileAuthorshipOrigin({
        projectsDir: PROJECTS_DIR,
        projectName,
        relativeToProject: relativePath,
        origin,
      });
      res.json({
        manifest,
        commitSuggestion: {
          recommendedMessage: `Mark ${path.posix.basename(relativePath)} as ${origin}-written`,
          summary: `Updated authorship attribution for ${relativePath} in authorship.yaml`,
          changedPaths: [AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:name/files', async (req, res) => {
    try {
      const stagePath = String(req.query.stagePath ?? '');
      const files = await listStageFiles(PROJECTS_DIR, req.params.name, stagePath);
      res.json({ files });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:name/context-files', async (req, res) => {
    try {
      const files = await listProjectContextFiles(PROJECTS_DIR, req.params.name);
      res.json({ files });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:name/file', async (req, res) => {
    try {
      const stagePath = String(req.query.stagePath ?? '');
      const fileName = String(req.query.fileName ?? '');
      const file = await readStageFile(PROJECTS_DIR, req.params.name, stagePath, fileName);
      res.json(file);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.put('/api/projects/:name/file', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const fileName = String(req.body?.fileName ?? '');
      const content = String(req.body?.content ?? '');
      const result = await writeStageFile(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        fileName,
        content
      );
      const scopeLabel = stagePath || 'Project Root';
      res.json({
        saved: true,
        fileName: result.fileName,
        commitSuggestion: {
          recommendedMessage: `Update ${result.fileName} in ${scopeLabel}`,
          summary: `Saved edits to ${result.relativeToProject}`,
          changedPaths: [result.relativeToProject, AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/stages', async (req, res) => {
    try {
      const parentStagePath = String(req.body?.parentStagePath ?? '');
      const stageId = String(req.body?.stageId ?? '');
      const created = await createChildStage(
        PROJECTS_DIR,
        req.params.name,
        parentStagePath,
        stageId
      );
      res.status(201).json({
        created,
        commitSuggestion: {
          recommendedMessage: `Create child stage ${created.stageId}/${created.iteration}`,
          summary: `Initialized stage folder ${created.relativeToProject}`,
          changedPaths: [created.relativeToProject, AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/projects/:name/stages', async (req, res) => {
    try {
      const stagePath = String(req.query.stagePath ?? req.body?.stagePath ?? '');
      const deleted = await deleteStageLayer(PROJECTS_DIR, req.params.name, stagePath);
      const nestedNote =
        deleted.deletedDescendantCount > 0
          ? ` (+${deleted.deletedDescendantCount} nested ${
              deleted.deletedDescendantCount === 1 ? 'layer' : 'layers'
            })`
          : '';
      res.json({
        deleted,
        commitSuggestion: {
          recommendedMessage: `Delete layer ${deleted.stagePath}${nestedNote}`,
          summary: `Removed stage folder ${deleted.relativeToProject}${nestedNote}`,
          changedPaths: [deleted.relativeToProject, AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:name/settings', async (req, res) => {
    try {
      const stagePath = String(req.query.stagePath ?? '');
      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const { globalDefaults, backendDefaultModels } = buildBackendDefaults(backendsCfg);
      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);
      const settings = await getStageEffectiveSettings(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        globalDefaults,
        registryConfig,
        backendDefaultModels
      );
      res.json({ settings });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.put('/api/projects/:name/overrides', async (req, res) => {
    try {
      const scopePath = String(req.body?.scopePath ?? '');
      const targetStagePath = String(req.body?.targetStagePath ?? scopePath);
      const updates = (req.body?.updates ?? {}) as SettingValueMap;
      const targetScope: OverrideTarget = normalizeOverrideTarget(req.body?.targetScope);

      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);

      const saved = await saveStageOverride(
        PROJECTS_DIR,
        req.params.name,
        scopePath,
        updates,
        targetScope,
        registryConfig
      );

      const { globalDefaults, backendDefaultModels } = buildBackendDefaults(backendsCfg);
      const settings = await getStageEffectiveSettings(
        PROJECTS_DIR,
        req.params.name,
        targetStagePath,
        globalDefaults,
        registryConfig,
        backendDefaultModels
      );
      const scopeLabel = scopePath || 'Project Root';
      const familyLabels: Record<string, string> = {};
      for (const fam of registryConfig.families ?? []) familyLabels[fam.id] = fam.label;
      const stageLabels: Record<string, string> = {};
      for (const st of registryConfig.stages) stageLabels[st.id] = st.label;
      const targetSuffix =
        saved.targetScope.kind === 'all'
          ? ''
          : ` for ${formatOverrideTargetLabel(saved.targetScope, familyLabels, stageLabels)}`;

      res.json({
        saved,
        settings,
        commitSuggestion: {
          recommendedMessage: `Update Ov_settings.yaml at ${scopeLabel}${targetSuffix}`,
          summary: `Applied overrides at ${scopeLabel}${targetSuffix}`,
          changedPaths: [saved.relativeToProject],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:name/instructions', async (req, res) => {
    try {
      const stagePath = String(req.query.stagePath ?? '');
      const toolId = String(req.query.toolId ?? 'single_shot_ai');
      const prefix: 'To_' | 'Sp_' = req.query.prefix === 'Sp_' ? 'Sp_' : 'To_';
      const interactiveMode = req.query.interactiveMode === 'true';
      const isBeatProse = req.query.isBeatProse === 'true';

      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);
      const { globalDefaults, backendDefaultModels } = buildBackendDefaults(backendsCfg);
      const settings = await getStageEffectiveSettings(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        globalDefaults,
        registryConfig,
        backendDefaultModels
      );

      const instructions = buildInstructionDefaults({
        registry: registryConfig,
        settings,
        toolId,
        prefix,
        interactiveMode,
        isBeatProse,
        stagePath,
      });
      res.json({ instructions });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/context-estimate', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const contextFiles = Array.isArray(req.body?.contextFiles)
        ? (req.body.contextFiles as string[])
        : [];
      const prompt = String(req.body?.prompt ?? '');
      const history = Array.isArray(req.body?.history)
        ? (req.body.history as ChatMessage[])
        : [];
      const baseOverride = validateInstructionOverride(req.body?.systemInstruction);
      const taskOverride = validateInstructionOverride(req.body?.taskInstruction);

      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);
      const { globalDefaults, backendDefaultModels } = buildBackendDefaults(backendsCfg);
      const settings = await getStageEffectiveSettings(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        globalDefaults,
        registryConfig,
        backendDefaultModels
      );

      const beatIndex =
        typeof req.body?.beatIndex === 'number' && Number.isInteger(req.body.beatIndex)
          ? req.body.beatIndex
          : undefined;
      let autoContextFiles: Array<{ name: string; content: string }> = [];
      if (beatIndex !== undefined && beatIndex >= 0) {
        const ws = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath).catch(
          () => null
        );
        const slot = ws?.beats.find((b) => b.beat.index === beatIndex);
        if (slot) {
          const prevSlot = ws?.beats.find((b) => b.beat.index === beatIndex - 1);
          autoContextFiles = buildBeatAutoContextFiles(slot, prevSlot);
        }
      }

      const contextResult = await loadProjectContextFiles({
        projectsDir: PROJECTS_DIR,
        projectName: req.params.name,
        stagePath,
        refs: contextFiles,
        strict: false,
        preferProjectRoot: true,
        excludeNames: autoContextFiles.map((f) => f.name),
      });
      const selectedFiles = [...autoContextFiles, ...contextResult.loaded];
      const effectiveBaseInstruction =
        baseOverride !== undefined ? baseOverride : String(settings.values.system_prompt || '');
      const composedSystemPrompt = composeSystemInstructions(
        effectiveBaseInstruction,
        taskOverride
      );

      const breakdown = calculateContextBreakdown({
        maxContextTokens: Number(settings.values.num_ctx) || 4096,
        systemPrompt: composedSystemPrompt,
        selectedFiles,
        prompt,
        historyMessages: history.filter((m) => !m.excludedFromHistory),
      });

      res.json({
        breakdown,
        missingFiles: contextResult.missing,
        emptyFiles: contextResult.empty,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/projects/:name/runs', async (req, res) => {
    try {
      const stagePath = String(req.query.stagePath ?? '');
      const toolId = String(req.query.toolId ?? 'single_shot_ai');
      const prefix = req.query.prefix === 'Sp_' ? 'Sp_' : 'To_';
      const runs = await listToolRuns(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        toolId,
        prefix
      );
      res.json({ runs });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/ai-run', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const toolId = String(req.body?.toolId ?? 'single_shot_ai');
      const prefix: 'To_' | 'Sp_' = req.body?.prefix === 'Sp_' ? 'Sp_' : 'To_';
      const prompt = String(req.body?.prompt ?? '').trim();
      const contextFiles = Array.isArray(req.body?.contextFiles)
        ? (req.body.contextFiles as string[])
        : [];
      const history = Array.isArray(req.body?.history)
        ? (req.body.history as ChatMessage[])
        : [];
      const forceContinue = Boolean(req.body?.forceContinue);
      const existingRunIndex =
        typeof req.body?.runIndex === 'number' ? req.body.runIndex : undefined;

      // Allow running with no initial user input (instructions + attached context only).

      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);
      for (const st of registryConfig.stages) {
        const matchedTool = st.tools.find((t) => t.id === toolId);
        const matchedStep = st.steps.find((s) => s.id === toolId);
        if (matchedTool?.disabled || matchedStep?.disabled) {
          res.status(403).json({
            error: `Tool or step "${toolId}" is disabled in registry.yaml.`,
          });
          return;
        }
      }

      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const { globalDefaults, backendDefaultModels } = buildBackendDefaults(backendsCfg);
      const settings = await getStageEffectiveSettings(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        globalDefaults,
        registryConfig,
        backendDefaultModels
      );

      const backendRegistry = new BackendRegistry(backendsCfg);
      const backendId = String(settings.values.backend || backendsCfg.active_backend);
      const backend = backendRegistry.getBackend(backendId);

      const { loaded: loadedFiles } = await loadProjectContextFiles({
        projectsDir: PROJECTS_DIR,
        projectName: req.params.name,
        stagePath,
        refs: contextFiles,
        strict: true,
        preferProjectRoot: true,
      });

      const effectiveModel =
        String(settings.values.model || '') || backend.defaultModel;
      const baseOverride = validateInstructionOverride(req.body?.systemInstruction);
      const taskOverride = validateInstructionOverride(req.body?.taskInstruction);
      const defaultTask = resolveDefaultTaskInstruction({
        registry: registryConfig,
        toolId,
        prefix,
        stagePath,
      });
      const effectiveBaseInstruction =
        baseOverride !== undefined ? baseOverride : String(settings.values.system_prompt || '');
      const effectiveTaskInstruction =
        taskOverride !== undefined ? taskOverride : defaultTask.taskInstruction;
      const composedSystemPrompt = composeSystemInstructions(
        effectiveBaseInstruction,
        effectiveTaskInstruction
      );

      const activeHistory = history.filter((m) => !m.excludedFromHistory);
      const effectivePrompt = prompt || (forceContinue ? 'Continue and expand the previous response.' : '');
      logContextDispatch(toolId, backendId, effectiveModel, loadedFiles);
      const result = await backend.generate({
        model: effectiveModel,
        systemPrompt: composedSystemPrompt,
        contextFiles: loadedFiles,
        prompt: effectivePrompt,
        history: activeHistory,
        temperature: Number(settings.values.temperature) || 0.7,
        numCtx: Number(settings.values.num_ctx) || 4096,
        maxTokens: Number(settings.values.max_tokens) || 1024,
        keepAlive: String(
          settings.values.keep_alive ?? backend.defaultKeepAlive ?? '5m'
        ),
        forceContinue,
      });

      const now = new Date().toISOString();
      const recordedUserPrompt = prompt || (forceContinue ? 'Continue anyway.' : '');
      const updatedMessages: ChatMessage[] = [
        ...history,
        ...(recordedUserPrompt
          ? [{ role: 'user' as const, content: recordedUserPrompt, timestamp: now }]
          : []),
        {
          role: 'assistant',
          content: result.output,
          timestamp: now,
          isWarning: result.hasWarning,
        },
      ];

      const parentPath = resolveDirectParentStagePath(stagePath);
      const upwardWarning =
        result.hasWarning || prompt.toLowerCase().includes('[delta]')
          ? buildDeltaWarning({
              sourceStagePath: stagePath,
              targetStagePath: parentPath,
              targetLabel: parentPath || 'Project Root',
              summary:
                result.warningReason ||
                `Potential drift or new details flagged for parent stage (${parentPath || 'Project Root'}).`,
            })
          : undefined;

      const saved = await saveToolRun(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        toolId,
        prefix,
        {
          toolId,
          prefix,
          status: 'pending',
          createdAt: now,
          updatedAt: now,
          backend: result.backendId,
          model: result.model,
          prompt: recordedUserPrompt,
          output: result.output,
          hasWarning: result.hasWarning,
          warningReason: result.warningReason,
          upwardWarning,
          contextFiles: loadedFiles.map((f) => f.name),
          systemInstruction: effectiveBaseInstruction,
          taskInstruction: effectiveTaskInstruction,
          messages: updatedMessages,
          tokenUsage: result.tokenUsage,
          telemetry: result.telemetry,
        },
        existingRunIndex
      );

      const scopeLabel = stagePath || 'Project Root';
      res.json({
        run: saved.run,
        commitSuggestion: {
          recommendedMessage: `Save AI run ${saved.run.folderName} in ${scopeLabel}`,
          summary: `Recorded AI output in ${saved.relativeToProject}`,
          changedPaths: [saved.relativeToProject, AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/ai-run/stream', async (req, res) => {
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const sendEvent = (event: GenerationStreamEvent) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const toolId = String(req.body?.toolId ?? 'single_shot_ai');
      const prefix: 'To_' | 'Sp_' = req.body?.prefix === 'Sp_' ? 'Sp_' : 'To_';
      const prompt = String(req.body?.prompt ?? '').trim();
      const contextFiles = Array.isArray(req.body?.contextFiles)
        ? (req.body.contextFiles as string[])
        : [];
      const history = Array.isArray(req.body?.history)
        ? (req.body.history as ChatMessage[])
        : [];
      const forceContinue = Boolean(req.body?.forceContinue);
      const existingRunIndex =
        typeof req.body?.runIndex === 'number' ? req.body.runIndex : undefined;

      // Allow running with no initial user input (instructions + attached context only).

      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);
      for (const st of registryConfig.stages) {
        const matchedTool = st.tools.find((t) => t.id === toolId);
        const matchedStep = st.steps.find((s) => s.id === toolId);
        if (matchedTool?.disabled || matchedStep?.disabled) {
          res.status(403).json({
            error: `Tool or step "${toolId}" is disabled in registry.yaml.`,
          });
          return;
        }
      }

      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const { globalDefaults, backendDefaultModels } = buildBackendDefaults(backendsCfg);
      const settings = await getStageEffectiveSettings(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        globalDefaults,
        registryConfig,
        backendDefaultModels
      );

      const backendRegistry = new BackendRegistry(backendsCfg);
      const backendId = String(settings.values.backend || backendsCfg.active_backend);
      const backend = backendRegistry.getBackend(backendId);

      const { loaded: loadedFiles } = await loadProjectContextFiles({
        projectsDir: PROJECTS_DIR,
        projectName: req.params.name,
        stagePath,
        refs: contextFiles,
        strict: true,
        preferProjectRoot: true,
      });

      const effectiveModel =
        String(settings.values.model || '') || backend.defaultModel;
      const baseOverride = validateInstructionOverride(req.body?.systemInstruction);
      const taskOverride = validateInstructionOverride(req.body?.taskInstruction);
      const defaultTask = resolveDefaultTaskInstruction({
        registry: registryConfig,
        toolId,
        prefix,
        stagePath,
      });
      const effectiveBaseInstruction =
        baseOverride !== undefined ? baseOverride : String(settings.values.system_prompt || '');
      const effectiveTaskInstruction =
        taskOverride !== undefined ? taskOverride : defaultTask.taskInstruction;
      const composedSystemPrompt = composeSystemInstructions(
        effectiveBaseInstruction,
        effectiveTaskInstruction
      );

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const activeHistory = history.filter((m) => !m.excludedFromHistory);
      const effectivePrompt = prompt || (forceContinue ? 'Continue and expand the previous response.' : '');
      logContextDispatch(toolId, backendId, effectiveModel, loadedFiles);
      const result = await backend.generateStream(
        {
          model: effectiveModel,
          systemPrompt: composedSystemPrompt,
          contextFiles: loadedFiles,
          prompt: effectivePrompt,
          history: activeHistory,
          temperature: Number(settings.values.temperature) || 0.7,
          numCtx: Number(settings.values.num_ctx) || 4096,
          maxTokens: Number(settings.values.max_tokens) || 1024,
          keepAlive: String(
            settings.values.keep_alive ?? backend.defaultKeepAlive ?? '5m'
          ),
          forceContinue,
        },
        sendEvent,
        controller.signal
      );

      const now = new Date().toISOString();
      const recordedUserPrompt = prompt || (forceContinue ? 'Continue anyway.' : '');
      const updatedMessages: ChatMessage[] = [
        ...history,
        ...(recordedUserPrompt
          ? [{ role: 'user' as const, content: recordedUserPrompt, timestamp: now }]
          : []),
        {
          role: 'assistant',
          content: result.output,
          timestamp: now,
          isWarning: result.hasWarning,
        },
      ];

      const parentPath = resolveDirectParentStagePath(stagePath);
      const upwardWarning =
        result.hasWarning || prompt.toLowerCase().includes('[delta]')
          ? buildDeltaWarning({
              sourceStagePath: stagePath,
              targetStagePath: parentPath,
              targetLabel: parentPath || 'Project Root',
              summary:
                result.warningReason ||
                `Potential drift or new details flagged for parent stage (${parentPath || 'Project Root'}).`,
            })
          : undefined;

      const saved = await saveToolRun(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        toolId,
        prefix,
        {
          toolId,
          prefix,
          status: 'pending',
          createdAt: now,
          updatedAt: now,
          backend: result.backendId,
          model: result.model,
          prompt: recordedUserPrompt,
          output: result.output,
          hasWarning: result.hasWarning,
          warningReason: result.warningReason,
          upwardWarning,
          contextFiles: loadedFiles.map((f) => f.name),
          systemInstruction: effectiveBaseInstruction,
          taskInstruction: effectiveTaskInstruction,
          messages: updatedMessages,
          tokenUsage: result.tokenUsage,
          telemetry: result.telemetry,
        },
        existingRunIndex
      );

      const scopeLabel = stagePath || 'Project Root';
      sendEvent({
        type: 'done',
        run: saved.run,
        commitSuggestion: {
          recommendedMessage: `Save AI run ${saved.run.folderName} in ${scopeLabel}`,
          summary: `Recorded AI output in ${saved.relativeToProject}`,
          changedPaths: [saved.relativeToProject, AUTHORSHIP_SIDECAR_FILE],
        },
      });
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        sendError(res, err);
      } else {
        if (err instanceof GenerationTimeoutError) {
          sendEvent({
            type: 'error',
            error: msg,
            timedOut: true,
            partialOutput: err.partialOutput,
            model: err.model,
            tokens: err.tokens,
            tokensPerSecond: err.tokensPerSecond,
            elapsedMs: err.elapsedMs,
          });
        } else {
          sendEvent({ type: 'error', error: msg });
        }
        res.end();
      }
    }
  });

  app.patch('/api/projects/:name/runs/:runIndex', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const toolId = String(req.body?.toolId ?? 'single_shot_ai');
      const prefix: 'To_' | 'Sp_' = req.body?.prefix === 'Sp_' ? 'Sp_' : 'To_';
      const status = String(req.body?.status ?? 'pending') as RunStatus;
      const editedOutput =
        typeof req.body?.output === 'string' ? req.body.output : undefined;
      const runIndex = Number(req.params.runIndex);

      if (!['pending', 'accepted', 'rejected'].includes(status)) {
        res.status(400).json({ error: 'Invalid run status.' });
        return;
      }

      const updated = await updateToolRunStatus(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        toolId,
        prefix,
        runIndex,
        status,
        editedOutput
      );

      let finalRun = updated.run;
      let promotedFiles: string[] = [];
      if (status === 'accepted' && (updated.run.artifacts?.length ?? 0) > 0) {
        const promo = await promoteRunArtifacts({
          projectsDir: PROJECTS_DIR,
          projectName: req.params.name,
          stagePath,
          toolId,
          prefix,
          runIndex,
        });
        finalRun = promo.run;
        promotedFiles = promo.promotedFiles;
      }

      const scopeLabel = stagePath || 'Project Root';
      const verb =
        status === 'accepted' ? 'Accept' : status === 'rejected' ? 'Reject' : 'Update';

      res.json({
        run: finalRun,
        promotedFiles,
        commitSuggestion: {
          recommendedMessage: `${verb} ${finalRun.folderName} in ${scopeLabel}`,
          summary:
            promotedFiles.length > 0
              ? `${verb}ed output and promoted ${promotedFiles.length} handoff artifact(s) to ${scopeLabel}`
              : `${verb}ed output preserved at ${updated.relativeToProject}`,
          changedPaths: [updated.relativeToProject, ...promotedFiles, AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/runs/:runIndex/artifacts/promote', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const toolId = String(req.body?.toolId ?? 'single_shot_ai');
      const prefix: 'To_' | 'Sp_' = req.body?.prefix === 'Sp_' ? 'Sp_' : 'To_';
      const fileName =
        typeof req.body?.fileName === 'string' && req.body.fileName.trim()
          ? req.body.fileName.trim()
          : undefined;
      const runIndex = Number(req.params.runIndex);

      const promo = await promoteRunArtifacts({
        projectsDir: PROJECTS_DIR,
        projectName: req.params.name,
        stagePath,
        toolId,
        prefix,
        runIndex,
        fileName,
      });

      const scopeLabel = stagePath || 'Project Root';
      res.json({
        run: promo.run,
        promotedFiles: promo.promotedFiles,
        commitSuggestion: {
          recommendedMessage: `Promote ${
            fileName || `${promo.promotedFiles.length} artifact(s)`
          } from ${promo.run.folderName} to ${scopeLabel}`,
          summary: `Handed off ${promo.promotedFiles.join(', ')} into ${scopeLabel}`,
          changedPaths: [promo.relativeRunDir, ...promo.promotedFiles, AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/runs/:runIndex/dismiss-warning', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const toolId = String(req.body?.toolId ?? 'single_shot_ai');
      const prefix: 'To_' | 'Sp_' = req.body?.prefix === 'Sp_' ? 'Sp_' : 'To_';
      const runIndex = Number(req.params.runIndex);
      const updated = await dismissRunUpwardWarning(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        toolId,
        prefix,
        runIndex
      );
      res.json({
        run: updated.run,
        commitSuggestion: {
          recommendedMessage: `Dismiss upward warning on ${updated.run.folderName}`,
          summary: `Marked upward Delta Sync warning as ignored at ${updated.relativeToProject}`,
          changedPaths: [updated.relativeToProject],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/projects/:name/runs/:runIndex/messages/:messageIndex', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const toolId = String(req.body?.toolId ?? 'single_shot_ai');
      const prefix: 'To_' | 'Sp_' = req.body?.prefix === 'Sp_' ? 'Sp_' : 'To_';
      const runIndex = Number(req.params.runIndex);
      const messageIndex = Number(req.params.messageIndex);
      const excluded = req.body?.excluded;

      if (!Number.isInteger(runIndex) || runIndex < 0) {
        res.status(400).json({ error: 'Invalid run index.' });
        return;
      }
      if (!Number.isInteger(messageIndex) || messageIndex < 0) {
        res.status(400).json({ error: 'Invalid message index.' });
        return;
      }
      if (typeof excluded !== 'boolean') {
        res.status(400).json({ error: 'excluded must be a boolean.' });
        return;
      }

      const updated = await updateToolRunMessageExclusion({
        projectsDir: PROJECTS_DIR,
        projectName: req.params.name,
        stagePath,
        rawToolId: toolId,
        prefix,
        runIndex,
        messageIndex,
        excluded,
      });
      res.json({ run: updated.run });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/projects/:name/runs/:runIndex/messages', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const toolId = String(req.body?.toolId ?? 'single_shot_ai');
      const prefix: 'To_' | 'Sp_' = req.body?.prefix === 'Sp_' ? 'Sp_' : 'To_';
      const runIndex = Number(req.params.runIndex);
      const excluded = req.body?.excluded;

      if (!Number.isInteger(runIndex) || runIndex < 0) {
        res.status(400).json({ error: 'Invalid run index.' });
        return;
      }
      if (typeof excluded !== 'boolean') {
        res.status(400).json({ error: 'excluded must be a boolean.' });
        return;
      }

      const updated = await updateToolRunMessageExclusion({
        projectsDir: PROJECTS_DIR,
        projectName: req.params.name,
        stagePath,
        rawToolId: toolId,
        prefix,
        runIndex,
        excluded,
      });
      res.json({ run: updated.run });
    } catch (err) {
      sendError(res, err);
    }
  });

  // --- St_12 Beat-by-Beat Prose Studio Endpoints ---

  app.get('/api/projects/:name/beats', async (req, res) => {
    try {
      const stagePath = String(req.query.stagePath ?? '');
      const state = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath);
      res.json({ state });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/beats/:beatIndex/run', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const beatIndex = Number(req.params.beatIndex);
      const customPrompt = String(req.body?.prompt ?? '').trim();
      const forceContinue = Boolean(req.body?.forceContinue);

      const ws = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath);
      const slot = ws.beats.find((b) => b.beat.index === beatIndex);
      if (!slot) {
        res.status(404).json({ error: `Beat ${beatIndex} not found.` });
        return;
      }

      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);
      const { globalDefaults, backendDefaultModels } = buildBackendDefaults(backendsCfg);
      const settings = await getStageEffectiveSettings(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        globalDefaults,
        registryConfig,
        backendDefaultModels
      );
      const backendRegistry = new BackendRegistry(backendsCfg);
      const backendId = String(settings.values.backend || backendsCfg.active_backend);
      const backend = backendRegistry.getBackend(backendId);

      // Build rolling context from beat spec + preceding accepted beat
      const prevSlot = ws.beats.find((b) => b.beat.index === beatIndex - 1);
      const autoContextFiles = buildBeatAutoContextFiles(slot, prevSlot);
      const { loaded: extraFiles } = await loadProjectContextFiles({
        projectsDir: PROJECTS_DIR,
        projectName: req.params.name,
        stagePath,
        refs: req.body?.contextFiles,
        strict: true,
        preferProjectRoot: true,
        excludeNames: autoContextFiles.map((f) => f.name),
      });
      const contextFiles = [...autoContextFiles, ...extraFiles];

      const effectivePrompt =
        customPrompt ||
        `Draft prose for Beat ${slot.beat.index} ("${slot.beat.title}"): ${slot.beat.intent}`;
      const effectiveModel = String(settings.values.model || '') || backend.defaultModel;
      const baseOverride = validateInstructionOverride(req.body?.systemInstruction);
      const taskOverride = validateInstructionOverride(req.body?.taskInstruction);
      const defaultTask = resolveDefaultTaskInstruction({
        registry: registryConfig,
        toolId: 'Sp_12_DraftBeat',
        prefix: 'Sp_',
        isBeatProse: true,
        stagePath,
      });
      const effectiveBaseInstruction =
        baseOverride !== undefined ? baseOverride : String(settings.values.system_prompt || '');
      const effectiveTaskInstruction =
        taskOverride !== undefined ? taskOverride : defaultTask.taskInstruction;
      const composedSystemPrompt = composeSystemInstructions(
        effectiveBaseInstruction,
        effectiveTaskInstruction
      );

      logContextDispatch(`beat_${beatIndex}`, backendId, effectiveModel, contextFiles);
      const result = await backend.generate({
        model: effectiveModel,
        systemPrompt: composedSystemPrompt,
        contextFiles,
        prompt: effectivePrompt,
        history: [],
        temperature: Number(settings.values.temperature) || 0.8,
        numCtx: Number(settings.values.num_ctx) || 4096,
        maxTokens: Number(settings.values.max_tokens) || 768,
        keepAlive: String(
          settings.values.keep_alive ?? backend.defaultKeepAlive ?? '5m'
        ),
        forceContinue,
      });

      const sceneParent = resolveParentScenePath(stagePath);
      const st11Target = sceneParent ? `${sceneParent}/St_11/0` : 'St_11/0';
      const upwardWarning =
        result.hasWarning || effectivePrompt.toLowerCase().includes('[delta]')
          ? buildDeltaWarning({
              sourceStagePath: stagePath,
              targetStagePath: st11Target,
              targetLabel: st11Target,
              summary:
                result.warningReason ||
                `Beat ${beatIndex} flagged potential beat/canon drift for ${st11Target}.`,
            })
          : undefined;

      const now = new Date().toISOString();
      const saved = await writeBeatRun(PROJECTS_DIR, req.params.name, stagePath, beatIndex, {
        status: 'pending',
        createdAt: now,
        updatedAt: now,
        backend: result.backendId,
        model: result.model,
        prompt: effectivePrompt,
        output: result.output,
        hasWarning: result.hasWarning,
        warningReason: result.warningReason,
        upwardWarning,
        contextFiles: contextFiles.map((f) => f.name),
        systemInstruction: effectiveBaseInstruction,
        taskInstruction: effectiveTaskInstruction,
        messages: [],
        tokenUsage: result.tokenUsage,
        telemetry: result.telemetry,
      });

      const state = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath);
      res.json({
        run: saved.run,
        state,
        commitSuggestion: {
          recommendedMessage: `Draft beat ${beatIndex} (${saved.run.folderName})`,
          summary: `Saved beat ${beatIndex} draft at ${saved.relativeToProject}`,
          changedPaths: [saved.relativeToProject, AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/beats/:beatIndex/run/stream', async (req, res) => {
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const sendEvent = (event: GenerationStreamEvent) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const beatIndex = Number(req.params.beatIndex);
      const customPrompt = String(req.body?.prompt ?? '').trim();
      const forceContinue = Boolean(req.body?.forceContinue);

      const ws = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath);
      const slot = ws.beats.find((b) => b.beat.index === beatIndex);
      if (!slot) {
        res.status(404).json({ error: `Beat ${beatIndex} not found.` });
        return;
      }

      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);
      const { globalDefaults, backendDefaultModels } = buildBackendDefaults(backendsCfg);
      const settings = await getStageEffectiveSettings(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        globalDefaults,
        registryConfig,
        backendDefaultModels
      );
      const backendRegistry = new BackendRegistry(backendsCfg);
      const backendId = String(settings.values.backend || backendsCfg.active_backend);
      const backend = backendRegistry.getBackend(backendId);

      const prevSlot = ws.beats.find((b) => b.beat.index === beatIndex - 1);
      const autoContextFiles = buildBeatAutoContextFiles(slot, prevSlot);
      const { loaded: extraFiles } = await loadProjectContextFiles({
        projectsDir: PROJECTS_DIR,
        projectName: req.params.name,
        stagePath,
        refs: req.body?.contextFiles,
        strict: true,
        preferProjectRoot: true,
        excludeNames: autoContextFiles.map((f) => f.name),
      });
      const contextFiles = [...autoContextFiles, ...extraFiles];

      const effectivePrompt =
        customPrompt ||
        `Draft prose for Beat ${slot.beat.index} ("${slot.beat.title}"): ${slot.beat.intent}`;
      const effectiveModel = String(settings.values.model || '') || backend.defaultModel;
      const baseOverride = validateInstructionOverride(req.body?.systemInstruction);
      const taskOverride = validateInstructionOverride(req.body?.taskInstruction);
      const defaultTask = resolveDefaultTaskInstruction({
        registry: registryConfig,
        toolId: 'Sp_12_DraftBeat',
        prefix: 'Sp_',
        isBeatProse: true,
        stagePath,
      });
      const effectiveBaseInstruction =
        baseOverride !== undefined ? baseOverride : String(settings.values.system_prompt || '');
      const effectiveTaskInstruction =
        taskOverride !== undefined ? taskOverride : defaultTask.taskInstruction;
      const composedSystemPrompt = composeSystemInstructions(
        effectiveBaseInstruction,
        effectiveTaskInstruction
      );

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      logContextDispatch(`beat_${beatIndex}`, backendId, effectiveModel, contextFiles);
      const result = await backend.generateStream(
        {
          model: effectiveModel,
          systemPrompt: composedSystemPrompt,
          contextFiles,
          prompt: effectivePrompt,
          history: [],
          temperature: Number(settings.values.temperature) || 0.8,
          numCtx: Number(settings.values.num_ctx) || 4096,
          maxTokens: Number(settings.values.max_tokens) || 768,
          keepAlive: String(
            settings.values.keep_alive ?? backend.defaultKeepAlive ?? '5m'
          ),
          forceContinue,
        },
        sendEvent,
        controller.signal
      );

      const sceneParent = resolveParentScenePath(stagePath);
      const st11Target = sceneParent ? `${sceneParent}/St_11/0` : 'St_11/0';
      const upwardWarning =
        result.hasWarning || effectivePrompt.toLowerCase().includes('[delta]')
          ? buildDeltaWarning({
              sourceStagePath: stagePath,
              targetStagePath: st11Target,
              targetLabel: st11Target,
              summary:
                result.warningReason ||
                `Beat ${beatIndex} flagged potential beat/canon drift for ${st11Target}.`,
            })
          : undefined;

      const now = new Date().toISOString();
      const saved = await writeBeatRun(PROJECTS_DIR, req.params.name, stagePath, beatIndex, {
        status: 'pending',
        createdAt: now,
        updatedAt: now,
        backend: result.backendId,
        model: result.model,
        prompt: effectivePrompt,
        output: result.output,
        hasWarning: result.hasWarning,
        warningReason: result.warningReason,
        upwardWarning,
        contextFiles: contextFiles.map((f) => f.name),
        systemInstruction: effectiveBaseInstruction,
        taskInstruction: effectiveTaskInstruction,
        messages: [],
        tokenUsage: result.tokenUsage,
        telemetry: result.telemetry,
      });

      const state = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath);
      sendEvent({
        type: 'done',
        run: saved.run,
        state,
        commitSuggestion: {
          recommendedMessage: `Draft beat ${beatIndex} (${saved.run.folderName})`,
          summary: `Saved beat ${beatIndex} draft at ${saved.relativeToProject}`,
          changedPaths: [saved.relativeToProject, AUTHORSHIP_SIDECAR_FILE],
        },
      });
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        sendError(res, err);
      } else {
        if (err instanceof GenerationTimeoutError) {
          sendEvent({
            type: 'error',
            error: msg,
            timedOut: true,
            partialOutput: err.partialOutput,
            model: err.model,
            tokens: err.tokens,
            tokensPerSecond: err.tokensPerSecond,
            elapsedMs: err.elapsedMs,
          });
        } else {
          sendEvent({ type: 'error', error: msg });
        }
        res.end();
      }
    }
  });

  app.post('/api/projects/:name/beats/:beatIndex/manual', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const beatIndex = Number(req.params.beatIndex);
      const output = String(req.body?.output ?? '').trim();
      if (!output) {
        res.status(400).json({ error: 'Manual beat text cannot be empty.' });
        return;
      }

      const now = new Date().toISOString();
      const saved = await writeBeatRun(PROJECTS_DIR, req.params.name, stagePath, beatIndex, {
        status: 'accepted',
        createdAt: now,
        updatedAt: now,
        backend: 'manual',
        model: 'author-manual',
        prompt: '[Author-written beat]',
        output,
        hasWarning: false,
        contextFiles: [],
        messages: [],
        tokenUsage: {
          promptTokens: 0,
          completionTokens: Math.ceil(output.length / 4),
          totalTokens: Math.ceil(output.length / 4),
          maxContextTokens: 4096,
        },
      });

      const state = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath);
      res.json({
        run: saved.run,
        state,
        commitSuggestion: {
          recommendedMessage: `Save manual prose for beat ${beatIndex}`,
          summary: `Author-written beat saved at ${saved.relativeToProject}`,
          changedPaths: [saved.relativeToProject, AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/projects/:name/beats/:beatIndex/runs/:runIndex', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const beatIndex = Number(req.params.beatIndex);
      const runIndex = Number(req.params.runIndex);
      const status = req.body?.status as RunStatus | undefined;
      const dismissWarning = Boolean(req.body?.dismissWarning);
      const output = typeof req.body?.output === 'string' ? req.body.output : undefined;

      const wsBefore = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath);
      const slot = wsBefore.beats.find((b) => b.beat.index === beatIndex);
      const existing = slot?.runs.find((r) => r.runIndex === runIndex);
      if (!existing) {
        res.status(404).json({ error: `Beat ${beatIndex} run ${runIndex} not found.` });
        return;
      }

      const patch: Parameters<typeof updateBeatRunMeta>[5] = {};
      if (status) {
        if (!['pending', 'accepted', 'rejected'].includes(status)) {
          res.status(400).json({ error: 'Invalid run status.' });
          return;
        }
        patch.status = status;
        if (status === 'accepted') {
          patch.stale = false;
          patch.staleReason = undefined;
        }
      }
      if (output !== undefined) patch.output = output;
      if (dismissWarning && existing.upwardWarning) {
        patch.upwardWarning = {
          ...existing.upwardWarning,
          dismissed: true,
          dismissedAt: new Date().toISOString(),
        };
      }

      const updated = await updateBeatRunMeta(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        beatIndex,
        runIndex,
        patch
      );
      const state = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath);
      const label = dismissWarning
        ? `Dismiss upward warning on beat ${beatIndex} run ${runIndex}`
        : `Update beat ${beatIndex} run ${runIndex} (${status ?? 'edited'})`;
      res.json({
        run: updated.run,
        state,
        commitSuggestion: {
          recommendedMessage: label,
          summary: `Updated ${updated.relativeToProject}`,
          changedPaths: [updated.relativeToProject, AUTHORSHIP_SIDECAR_FILE],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/beats/:beatIndex/downstream', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const beatIndex = Number(req.params.beatIndex);
      const mode = String(req.body?.mode ?? '') as DownstreamChangeMode;
      if (!['reset_later', 'mark_stale', 'resummarize_only', 'ignore'].includes(mode)) {
        res.status(400).json({ error: 'Invalid downstream change mode.' });
        return;
      }

      const result = await applyDownstreamBeatChange(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        beatIndex,
        mode
      );
      const state = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath);
      res.json({
        result,
        state,
        commitSuggestion:
          result.changedPaths.length > 0
            ? {
                recommendedMessage: `Handle beats after beat ${beatIndex} (${mode})`,
                summary: result.summary,
                changedPaths: [...result.changedPaths, AUTHORSHIP_SIDECAR_FILE],
              }
            : null,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/beats/assemble', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const assembled = await assembleSceneProse(PROJECTS_DIR, req.params.name, stagePath);
      const state = await getBeatWorkspaceState(PROJECTS_DIR, req.params.name, stagePath);
      res.json({
        assembled,
        state,
        commitSuggestion: {
          recommendedMessage: `Assemble scene prose in ${stagePath}`,
          summary: `Updated scene_assembled.md and scene_delta.md`,
          changedPaths: assembled.changedPaths,
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Character Workflow (Stage 3 — Core List, Expansion, 1-to-1 Integration Review)
  app.get('/api/projects/:name/characters', async (req, res) => {
    try {
      const stagePath = String(req.query.stagePath ?? '');
      const state = await getCharacterWorkflowState(
        PROJECTS_DIR,
        req.params.name,
        stagePath
      );
      res.json({ state });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/characters/core', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const content = String(req.body?.content ?? '');
      const written = await writeStageFile(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        CORE_CHARACTERS_FILE,
        content
      );
      const state = await getCharacterWorkflowState(
        PROJECTS_DIR,
        req.params.name,
        stagePath
      );
      res.json({
        state,
        commitSuggestion: {
          recommendedMessage: `Update ${CORE_CHARACTERS_FILE} in ${stagePath || 'Project Root'}`,
          summary: `Saved Core Character List (${state.coreCharacters.length} character(s))`,
          changedPaths: [written.relativeToProject],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/characters/dossier', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const characterName = String(req.body?.characterName ?? '').trim();
      const rawFileName = String(req.body?.fileName ?? '').trim();
      const content = String(req.body?.content ?? '');
      const fileName = rawFileName || getCharacterFileName(characterName);
      if (!isCharacterDossierFile(fileName)) {
        res.status(400).json({
          error: `Invalid character dossier file name "${fileName}". Expected char_<name>.md.`,
        });
        return;
      }

      const written = await writeStageFile(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        fileName,
        content
      );
      const state = await getCharacterWorkflowState(
        PROJECTS_DIR,
        req.params.name,
        stagePath
      );
      res.json({
        fileName,
        state,
        commitSuggestion: {
          recommendedMessage: `Save character dossier ${fileName} in ${stagePath || 'Project Root'}`,
          summary: `Saved ${fileName}`,
          changedPaths: [written.relativeToProject],
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/characters/expand', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const characterName = String(req.body?.characterName ?? '').trim();
      if (!characterName) {
        res.status(400).json({ error: 'characterName is required.' });
        return;
      }
      const blurb = String(req.body?.blurb ?? '').trim();
      const saveToDisk = Boolean(req.body?.saveToDisk);
      const fileName = getCharacterFileName(characterName);

      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);
      const { globalDefaults, backendDefaultModels } = buildBackendDefaults(backendsCfg);
      const settings = await getStageEffectiveSettings(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        globalDefaults,
        registryConfig,
        backendDefaultModels
      );

      // Load only concise core_characters.md (empty files are excluded automatically)
      const loadedContext = await loadProjectContextFiles({
        projectsDir: PROJECTS_DIR,
        projectName: req.params.name,
        stagePath,
        refs: [CORE_CHARACTERS_FILE],
        strict: false,
        preferProjectRoot: true,
      });

      const expansionTask = buildCharacterExpansionPrompt(characterName, blurb);
      const systemPrompt = composeSystemInstructions(
        String(settings.values.system_prompt || ''),
        expansionTask
      );

      const backendRegistry = new BackendRegistry(backendsCfg);
      const backendId = String(settings.values.backend || backendsCfg.active_backend);
      const backend = backendRegistry.getBackend(backendId);
      const effectiveModel = String(settings.values.model || '') || backend.defaultModel;
      logContextDispatch('character_expand', backendId, effectiveModel, loadedContext.loaded);
      const genResult = await backend.generate({
        model: effectiveModel,
        systemPrompt,
        contextFiles: loadedContext.loaded,
        prompt:
          String(req.body?.instructions ?? '').trim() ||
          `Expand ${characterName} into a detailed dossier.`,
        history: [],
        temperature: Number(settings.values.temperature ?? 0.65),
        numCtx: Number(settings.values.num_ctx ?? 4096),
        maxTokens: Number(settings.values.max_tokens ?? 1024),
        keepAlive: String(settings.values.keep_alive ?? backend.defaultKeepAlive ?? '5m'),
      });

      const cleanContent =
        genResult.output.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() + '\n';
      let changedPaths: string[] = [];
      if (saveToDisk) {
        const written = await writeStageFile(
          PROJECTS_DIR,
          req.params.name,
          stagePath,
          fileName,
          cleanContent
        );
        changedPaths = [written.relativeToProject];
      }

      const state = await getCharacterWorkflowState(
        PROJECTS_DIR,
        req.params.name,
        stagePath
      );

      res.json({
        fileName,
        content: cleanContent,
        model: genResult.model,
        saved: saveToDisk,
        state,
        ...(saveToDisk
          ? {
              commitSuggestion: {
                recommendedMessage: `Expand character dossier ${fileName}`,
                summary: `Expanded ${characterName} using ${genResult.model}`,
                changedPaths,
              },
            }
          : {}),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/characters/review-pair', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const rawFileA = String(req.body?.fileA ?? '').trim();
      const rawFileB = String(req.body?.fileB ?? '').trim();
      if (!rawFileA || !rawFileB || rawFileA === rawFileB) {
        res.status(400).json({
          error: 'Two distinct character files (fileA and fileB) are required.',
        });
        return;
      }

      // Strictly 1-to-1: load ONLY these two character files to preserve context space!
      const [charA, charB] = await Promise.all([
        readCharacterDossierFile(PROJECTS_DIR, req.params.name, stagePath, rawFileA),
        readCharacterDossierFile(PROJECTS_DIR, req.params.name, stagePath, rawFileB),
      ]);

      if (!charA.content.trim() || !charB.content.trim()) {
        res.status(400).json({
          error:
            'Both character files must contain text before running a 1-to-1 integration review.',
        });
        return;
      }

      const backendsCfg = await ensureBackendsYaml(PROJECTS_DIR);
      const registryConfig = await ensureRegistryYaml(PROJECTS_DIR);
      const { globalDefaults, backendDefaultModels } = buildBackendDefaults(backendsCfg);
      const settings = await getStageEffectiveSettings(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        globalDefaults,
        registryConfig,
        backendDefaultModels
      );

      const reviewTask = buildIntegrationReviewPrompt(charA.characterName, charB.characterName);
      const systemPrompt = composeSystemInstructions(
        String(settings.values.system_prompt || ''),
        reviewTask
      );

      const backendRegistry = new BackendRegistry(backendsCfg);
      const backendId = String(settings.values.backend || backendsCfg.active_backend);
      const backend = backendRegistry.getBackend(backendId);
      const effectiveModel = String(settings.values.model || '') || backend.defaultModel;
      const pairContextFiles = [
        { name: charA.fileName, content: charA.content },
        { name: charB.fileName, content: charB.content },
      ];
      logContextDispatch('character_review_pair', backendId, effectiveModel, pairContextFiles);
      const genResult = await backend.generate({
        model: effectiveModel,
        systemPrompt,
        contextFiles: pairContextFiles,
        prompt: String(req.body?.prompt ?? '').trim(),
        history: [],
        temperature: Math.min(Number(settings.values.temperature ?? 0.3), 0.4),
        numCtx: Number(settings.values.num_ctx ?? 4096),
        maxTokens: 160,
        keepAlive: String(settings.values.keep_alive ?? backend.defaultKeepAlive ?? '5m'),
      });

      const parsed = parseIntegrationReviewSentence(genResult.output);
      const saved = await saveCharacterReviewEntry(PROJECTS_DIR, req.params.name, stagePath, {
        fileA: charA.fileName,
        nameA: charA.characterName,
        fileB: charB.fileName,
        nameB: charB.characterName,
        status: parsed.status,
        note: parsed.note,
        model: genResult.model,
      });

      const state = await getCharacterWorkflowState(
        PROJECTS_DIR,
        req.params.name,
        stagePath
      );

      res.json({
        entry: saved.entry,
        state,
        commitSuggestion: {
          recommendedMessage: `Update character integration review (${charA.characterName} vs ${charB.characterName})`,
          summary: parsed.note,
          changedPaths: saved.changedPaths,
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.put('/api/projects/:name/characters/review', async (req, res) => {
    try {
      const stagePath = String(req.body?.stagePath ?? '');
      const pairKey = String(req.body?.pairKey ?? '').trim();
      if (!pairKey) {
        res.status(400).json({ error: 'pairKey is required.' });
        return;
      }
      const updates: { status?: 'conflict' | 'clear' | 'resolved'; note?: string } = {};
      if (req.body?.status !== undefined) {
        updates.status = req.body.status;
      }
      if (req.body?.note !== undefined) {
        updates.note = String(req.body.note);
      }

      const saved = await updateCharacterReviewEntry(
        PROJECTS_DIR,
        req.params.name,
        stagePath,
        pairKey,
        updates
      );
      const state = await getCharacterWorkflowState(
        PROJECTS_DIR,
        req.params.name,
        stagePath
      );
      res.json({
        entry: saved.entry,
        state,
        commitSuggestion: {
          recommendedMessage: `Update integration review note for ${saved.entry.nameA} vs ${saved.entry.nameB}`,
          summary: `Status: ${saved.entry.status}`,
          changedPaths: saved.changedPaths,
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/projects/:name/git/commit', async (req, res) => {
    try {
      const projectName = validateProjectName(req.params.name);
      const projectDir = assertPathInside(PROJECTS_DIR, path.join(PROJECTS_DIR, projectName));
      const message = String(req.body?.message ?? '');
      const paths = Array.isArray(req.body?.paths)
        ? (req.body.paths as string[])
        : undefined;
      const result = await commitProjectChanges(projectDir, message, paths);
      const uncommittedCount = await getUncommittedCount(projectDir);
      res.json({ ...result, uncommittedCount });
    } catch (err) {
      sendError(res, err);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const parsedExpected = parseHostHeader(serverConfig.expected_domain);
    const viteAllowedHosts: string[] | true = parsedExpected
      ? [
          parsedExpected.hostname,
          ...(serverConfig.allow_loopback ? ['localhost', '127.0.0.1'] : []),
        ]
      : true;
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: viteAllowedHosts },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(serverConfig.port, serverConfig.host, () => {
    const domainNote = serverConfig.expected_domain
      ? ` · expected_domain=${serverConfig.expected_domain}`
      : '';
    const publicNote = serverConfig.public_url ? ` · public_url=${serverConfig.public_url}` : '';
    console.log(
      `Stagecraft server listening on http://${serverConfig.host}:${serverConfig.port} (config: ${serverConfigPath}${domainNote}${publicNote})`
    );
  });
}

createApp().catch((err) => {
  console.error('Failed to start Stagecraft server:', err);
  process.exit(1);
});
