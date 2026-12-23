import type { EffectiveSettings, SettingProvenance, SettingValueMap } from '../src/shared/types';

export interface OverrideLayer {
  stagePath: string; // '' for project root, or e.g. 'St_0/0/St_1/0'
  label: string;
  fileName?: string; // e.g. 'Ov_settings.yaml'
  values: SettingValueMap;
}

export interface TemplateLayer {
  label: string; // e.g. 'Template Family: World Building' or 'Stage Template: St_6 (Arc-Level World Building)'
  sourceId: string; // e.g. '__family__:StageWorldBuilding' or '__template__:St_6'
  values: SettingValueMap;
}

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
 * 1. System built-in defaults
 * 2. Global defaults (backends.yaml)
 * 3. Like-With-Like template chain (StageFamily -> ancestor stage extends -> stage)
 * 4. Physical data folder Ov_settings.yaml overrides (Project Root -> ... -> target stage, deepest wins)
 */
export function resolveEffectiveSettings(
  globalDefaults: SettingValueMap,
  targetStagePath: string,
  overrideLayers: OverrideLayer[],
  templateLayers: TemplateLayer[] = []
): EffectiveSettings {
  const ancestorPaths = buildAncestorStagePaths(targetStagePath);
  const layerMap = new Map<string, OverrideLayer>();
  for (const layer of overrideLayers) {
    layerMap.set(layer.stagePath, layer);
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

  for (const [key, val] of Object.entries(values)) {
    provenance[key] = {
      value: val,
      sourceLabel: 'System Built-in Default',
      sourcePath: '__system__',
      sourceLayer: 'system',
      isOverride: false,
    };
  }

  for (const [key, val] of Object.entries(globalDefaults)) {
    if (val !== undefined) {
      values[key] = val;
      provenance[key] = {
        value: val,
        sourceLabel: 'Global Default (backends.yaml)',
        sourcePath: '__global__',
        sourceLayer: 'global',
        isOverride: false,
      };
    }
  }

  for (const tpl of templateLayers) {
    for (const [key, val] of Object.entries(tpl.values)) {
      if (val !== undefined) {
        values[key] = val;
        provenance[key] = {
          value: val,
          sourceLabel: tpl.label,
          sourcePath: tpl.sourceId,
          sourceLayer: 'template',
          isOverride: false,
        };
      }
    }
  }

  const ancestorScopes: EffectiveSettings['ancestorScopes'] = ancestorPaths.map((ancestorPath) => {
    const layer = layerMap.get(ancestorPath);
    const label = ancestorPath === '' ? 'Project Root' : ancestorPath;
    const hasOverride = Boolean(layer && Object.keys(layer.values).length > 0);
    if (layer) {
      for (const [key, val] of Object.entries(layer.values)) {
        if (val !== undefined) {
          values[key] = val;
          provenance[key] = {
            value: val,
            sourceLabel: `${label} (${layer.fileName ?? 'Ov_settings.yaml'})`,
            sourcePath: ancestorPath,
            sourceLayer: 'override',
            isOverride: true,
          };
        }
      }
    }
    return {
      stagePath: ancestorPath,
      label,
      hasOverride,
    };
  });

  return {
    values,
    provenance,
    ancestorScopes,
  };
}
