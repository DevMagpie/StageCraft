import type {
  EffectiveSettings,
  OverrideTarget,
  ScopedOverrideRules,
  SettingProvenance,
  SettingValueMap,
} from '../src/shared/types.ts';

export interface OverrideLayer {
  stagePath: string; // '' for project root, or e.g. 'St_0/0/St_1/0'
  label: string;
  fileName?: string; // e.g. 'Ov_settings.yaml'
  values: SettingValueMap; // General (all-layers) top-level keys
  families?: Record<string, SettingValueMap>; // Targeted Stage Family rules
  stages?: Record<string, SettingValueMap>; // Targeted Layer ID rules
}

export interface TemplateLayer {
  label: string; // e.g. 'Template Family: World Building' or 'Stage Template: St_6 (Arc-Level World Building)'
  sourceId: string; // e.g. '__family__:StageWorldBuilding' or '__template__:St_6'
  values: SettingValueMap;
}

export interface ResolveSettingsOptions {
  targetStageId?: string;
  targetFamilyId?: string;
  familyLabels?: Record<string, string>;
  stageLabels?: Record<string, string>;
}

const RESERVED_OVERRIDE_KEYS = new Set(['stages', 'families']);

export const SYSTEM_DEFAULT_SETTINGS = {
  backend: 'lorem_ipsum',
  model: 'lorem-editorial-v1',
  temperature: 0.7,
  num_ctx: 4096,
  max_tokens: 1024,
  keep_alive: '5m',
  system_prompt:
    'You are a thoughtful collaborative writing partner. Respect the author’s voice, outline, and world-building notes. If essential details are missing, start your reply with "WARNING: " explaining what information is needed.',
} as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScalarSettingValue(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function extractScalarSettings(raw: Record<string, unknown>): SettingValueMap {
  const result: SettingValueMap = {};
  for (const [k, v] of Object.entries(raw)) {
    if (RESERVED_OVERRIDE_KEYS.has(k)) continue;
    if (isScalarSettingValue(v)) {
      result[k] = v;
    }
  }
  return result;
}

function extractTargetedMap(raw: unknown): Record<string, SettingValueMap> {
  const result: Record<string, SettingValueMap> = {};
  if (!isPlainObject(raw)) return result;
  for (const [targetId, nested] of Object.entries(raw)) {
    if (!targetId.trim() || !isPlainObject(nested)) continue;
    const scalars = extractScalarSettings(nested);
    if (Object.keys(scalars).length > 0) {
      result[targetId] = scalars;
    }
  }
  return result;
}

export function parseOverrideYamlDocument(raw: unknown): ScopedOverrideRules {
  if (!isPlainObject(raw)) {
    return { general: {}, families: {}, stages: {} };
  }
  return {
    general: extractScalarSettings(raw),
    families: extractTargetedMap(raw.families),
    stages: extractTargetedMap(raw.stages),
  };
}

export function mergeScopedOverrideRules(
  base: ScopedOverrideRules,
  incoming: ScopedOverrideRules
): ScopedOverrideRules {
  const families: Record<string, SettingValueMap> = {};
  for (const [id, map] of Object.entries(base.families)) {
    families[id] = { ...map };
  }
  for (const [id, map] of Object.entries(incoming.families)) {
    families[id] = { ...(families[id] ?? {}), ...map };
  }

  const stages: Record<string, SettingValueMap> = {};
  for (const [id, map] of Object.entries(base.stages)) {
    stages[id] = { ...map };
  }
  for (const [id, map] of Object.entries(incoming.stages)) {
    stages[id] = { ...(stages[id] ?? {}), ...map };
  }

  return {
    general: { ...base.general, ...incoming.general },
    families,
    stages,
  };
}

export function serializeOverrideRules(rules: ScopedOverrideRules): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rules.general)) {
    if (!RESERVED_OVERRIDE_KEYS.has(k) && v !== undefined && v !== null && v !== '') {
      out[k] = v;
    }
  }

  const families: Record<string, SettingValueMap> = {};
  for (const [id, map] of Object.entries(rules.families).sort(([a], [b]) => a.localeCompare(b))) {
    const clean = extractScalarSettings(map as Record<string, unknown>);
    if (Object.keys(clean).length > 0) {
      families[id] = clean;
    }
  }
  if (Object.keys(families).length > 0) {
    out.families = families;
  }

  const stages: Record<string, SettingValueMap> = {};
  for (const [id, map] of Object.entries(rules.stages).sort(([a], [b]) => a.localeCompare(b))) {
    const clean = extractScalarSettings(map as Record<string, unknown>);
    if (Object.keys(clean).length > 0) {
      stages[id] = clean;
    }
  }
  if (Object.keys(stages).length > 0) {
    out.stages = stages;
  }

  return out;
}

export function hasAnyOverrideRule(rules: ScopedOverrideRules): boolean {
  if (Object.keys(rules.general).length > 0) return true;
  if (Object.values(rules.families).some((m) => Object.keys(m).length > 0)) return true;
  if (Object.values(rules.stages).some((m) => Object.keys(m).length > 0)) return true;
  return false;
}

export function normalizeOverrideTarget(raw: unknown): OverrideTarget {
  if (!isPlainObject(raw)) return { kind: 'all' };
  const kind = raw.kind;
  if (kind === 'family' && typeof raw.id === 'string' && raw.id.trim()) {
    return { kind: 'family', id: raw.id.trim() };
  }
  if (kind === 'stage' && typeof raw.id === 'string' && raw.id.trim()) {
    return { kind: 'stage', id: raw.id.trim() };
  }
  return { kind: 'all' };
}

export function formatOverrideTargetLabel(
  target: OverrideTarget,
  familyLabels?: Record<string, string>,
  stageLabels?: Record<string, string>
): string {
  if (target.kind === 'family') {
    const label = familyLabels?.[target.id];
    return label ? `${label} (${target.id})` : target.id;
  }
  if (target.kind === 'stage') {
    const label = stageLabels?.[target.id];
    return label ? `${target.id} (${label})` : target.id;
  }
  return 'All layers';
}

function inferStageIdFromPath(stagePath: string): string | undefined {
  const segments = stagePath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    if (segments[i].startsWith('St_')) {
      return segments[i];
    }
  }
  return undefined;
}

export function buildAncestorStagePaths(stagePath: string): string[] {
  const clean = stagePath.replace(/^\/+|\/+$/g, '');
  if (!clean) {
    return [''];
  }
  const segments = clean.split('/').filter(Boolean);
  const paths: string[] = [''];
  let running = '';
  for (const seg of segments) {
    running = running ? `${running}/${seg}` : seg;
    paths.push(running);
  }
  return paths;
}

/**
 * Precedence (lowest to highest):
 * 1. System built-in defaults (rank 0)
 * 2. Global defaults from backends.yaml (rank 1)
 * 3. Like-With-Like template chain (StageFamily -> ancestor stage extends -> stage) (rank 2+)
 * 4. Ancestor general Ov_settings.yaml overrides (deepest ancestor wins, rank 100+depth)
 * 5. Ancestor targeted Stage Family overrides (families.<FamilyId>, deepest ancestor wins, rank 200+depth)
 * 6. Ancestor targeted Layer ID overrides (stages.<St_X>, deepest ancestor wins, rank 300+depth)
 * 7. Direct overrides on the target folder itself (general=400, own family=401, own stage=402)
 */
export function resolveEffectiveSettings(
  globalDefaults: SettingValueMap,
  targetStagePath: string,
  overrideLayers: OverrideLayer[],
  templateLayers: TemplateLayer[] = [],
  backendDefaultModels: Record<string, string> = {},
  options: ResolveSettingsOptions = {}
): EffectiveSettings {
  const cleanTarget = targetStagePath.replace(/^\/+|\/+$/g, '');
  const ancestorPaths = buildAncestorStagePaths(cleanTarget);
  const targetStageId = options.targetStageId ?? inferStageIdFromPath(cleanTarget);
  const targetFamilyId = options.targetFamilyId;
  const familyLabels = options.familyLabels;
  const stageLabels = options.stageLabels;

  const layerMap = new Map<string, OverrideLayer>();
  for (const layer of overrideLayers) {
    layerMap.set(layer.stagePath.replace(/^\/+|\/+$/g, ''), layer);
  }

  const values: EffectiveSettings['values'] = {
    backend: SYSTEM_DEFAULT_SETTINGS.backend,
    model: SYSTEM_DEFAULT_SETTINGS.model,
    temperature: SYSTEM_DEFAULT_SETTINGS.temperature,
    num_ctx: SYSTEM_DEFAULT_SETTINGS.num_ctx,
    max_tokens: SYSTEM_DEFAULT_SETTINGS.max_tokens,
    keep_alive: SYSTEM_DEFAULT_SETTINGS.keep_alive,
    system_prompt: SYSTEM_DEFAULT_SETTINGS.system_prompt,
  };

  const provenance: Record<string, SettingProvenance> = {};
  const keyRanks: Record<string, number> = {};

  const applySetting = (
    key: string,
    val: string | number | boolean,
    rank: number,
    prov: Omit<SettingProvenance, 'value'>
  ) => {
    const prevRank = keyRanks[key] ?? -1;
    if (rank < prevRank) return;
    values[key] = val;
    keyRanks[key] = rank;
    provenance[key] = {
      value: val,
      ...prov,
    };
  };

  for (const [key, val] of Object.entries(values)) {
    applySetting(key, val, 0, {
      sourceLabel: 'System Built-in Default',
      sourcePath: '__system__',
      sourceLayer: 'system',
      isOverride: false,
    });
  }

  for (const [key, val] of Object.entries(globalDefaults)) {
    if (val !== undefined && val !== null) {
      applySetting(key, val, 1, {
        sourceLabel: 'Global Default (backends.yaml)',
        sourcePath: '__global__',
        sourceLayer: 'global',
        isOverride: false,
      });
    }
  }

  templateLayers.forEach((tpl, idx) => {
    const rank = 2 + idx;
    for (const [key, val] of Object.entries(tpl.values)) {
      if (val !== undefined && val !== null) {
        applySetting(key, val, rank, {
          sourceLabel: tpl.label,
          sourcePath: tpl.sourceId,
          sourceLayer: 'template',
          isOverride: false,
        });
      }
    }
  });

  const scopedRules: Record<string, ScopedOverrideRules> = {};
  const ancestorScopes: EffectiveSettings['ancestorScopes'] = ancestorPaths.map(
    (ancestorPath, depth) => {
      const layer = layerMap.get(ancestorPath);
      const label = ancestorPath === '' ? 'Project Root' : ancestorPath;
      const rules: ScopedOverrideRules = {
        general: layer?.values ? { ...layer.values } : {},
        families: layer?.families ? { ...layer.families } : {},
        stages: layer?.stages ? { ...layer.stages } : {},
      };
      scopedRules[ancestorPath] = rules;

      const hasOverride = hasAnyOverrideRule(rules);
      const fileName = layer?.fileName ?? 'Ov_settings.yaml';
      const isDirectTarget = ancestorPath === cleanTarget;

      // 1) General (all-layers) keys
      const generalRank = isDirectTarget ? 400 : 100 + depth;
      for (const [key, val] of Object.entries(rules.general)) {
        if (val !== undefined && val !== null && !RESERVED_OVERRIDE_KEYS.has(key)) {
          applySetting(key, val, generalRank, {
            sourceLabel: `${label} (${fileName})`,
            sourcePath: ancestorPath,
            sourceLayer: 'override',
            isOverride: true,
            overrideTarget: { kind: 'all' },
            overrideTargetLabel: 'All layers',
          });
        }
      }

      // 2) Targeted Stage Family keys
      if (targetFamilyId && rules.families[targetFamilyId]) {
        const famTarget: OverrideTarget = { kind: 'family', id: targetFamilyId };
        const famRank = isDirectTarget ? 401 : 200 + depth;
        const targetLabel = formatOverrideTargetLabel(famTarget, familyLabels, stageLabels);
        for (const [key, val] of Object.entries(rules.families[targetFamilyId])) {
          if (val !== undefined && val !== null) {
            applySetting(key, val, famRank, {
              sourceLabel: `${label} (${fileName} → ${targetFamilyId})`,
              sourcePath: ancestorPath,
              sourceLayer: 'override',
              isOverride: true,
              overrideTarget: famTarget,
              overrideTargetLabel: targetLabel,
            });
          }
        }
      }

      // 3) Targeted Layer ID keys
      if (targetStageId && rules.stages[targetStageId]) {
        const stageTarget: OverrideTarget = { kind: 'stage', id: targetStageId };
        const stageRank = isDirectTarget ? 402 : 300 + depth;
        const targetLabel = formatOverrideTargetLabel(stageTarget, familyLabels, stageLabels);
        for (const [key, val] of Object.entries(rules.stages[targetStageId])) {
          if (val !== undefined && val !== null) {
            applySetting(key, val, stageRank, {
              sourceLabel: `${label} (${fileName} → ${targetStageId})`,
              sourcePath: ancestorPath,
              sourceLayer: 'override',
              isOverride: true,
              overrideTarget: stageTarget,
              overrideTargetLabel: targetLabel,
            });
          }
        }
      }

      return {
        stagePath: ancestorPath,
        label,
        hasOverride,
      };
    }
  );

  // If backend was selected/overridden at a higher precedence rank than model,
  // sync model to that backend's configured default instead of keeping a stale model.
  const resolvedBackend = String(values.backend || '');
  const backendDefaultModel = backendDefaultModels[resolvedBackend];
  const backendRank = keyRanks.backend ?? 0;
  const modelRank = keyRanks.model ?? 0;
  if (backendDefaultModel && backendRank > modelRank) {
    const backendProv = provenance.backend;
    values.model = backendDefaultModel;
    provenance.model = {
      value: backendDefaultModel,
      sourceLabel: `Default for ${resolvedBackend} (backends.yaml)`,
      sourcePath: backendProv?.sourcePath ?? '__global__',
      sourceLayer: backendProv?.sourceLayer === 'system' ? 'system' : 'global',
      isOverride: false,
    };
  }

  return {
    values,
    provenance,
    ancestorScopes,
    scopedRules,
  };
}
