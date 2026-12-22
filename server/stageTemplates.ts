import type {
  RegistryConfig,
  SettingValueMap,
  StageDefinition,
  StageFamilyDefinition,
} from '../src/shared/types.ts';

export interface TemplateInheritanceResult {
  stageId: string;
  familyId?: string;
  familyLabel?: string;
  inheritanceChain: Array<{ label: string; sourceId: string; values: SettingValueMap }>;
}

/**
 * Extracts the deepest St_* stage ID from a physical stagePath.
 * Example: "St_0/0/St_1/0/St_4/0" -> "St_4"
 */
export function extractStageIdFromPath(stagePath: string): string | null {
  const segments = stagePath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i].startsWith('St_')) {
      return segments[i];
    }
  }
  return null;
}

/**
 * Resolves the Like-With-Like inheritance chain for a given stage ID:
 * Family default -> ancestor template (extends) -> ... -> target stage.
 * Guards against accidental cycles in registry.yaml.
 */
export function resolveStageTemplateChain(
  registry: RegistryConfig,
  stageId: string | null
): TemplateInheritanceResult {
  if (!stageId) {
    return {
      stageId: 'Root',
      inheritanceChain: [],
    };
  }

  const stageMap = new Map<string, StageDefinition>(registry.stages.map((s) => [s.id, s]));
  const familyMap = new Map<string, StageFamilyDefinition>(
    (registry.families ?? []).map((f) => [f.id, f])
  );

  const target = stageMap.get(stageId);
  if (!target) {
    return {
      stageId,
      inheritanceChain: [],
    };
  }

  // Walk `extends` chain from target up to root Like-With-Like stage
  const stageChain: StageDefinition[] = [];
  const visited = new Set<string>();
  let cursor: StageDefinition | undefined = target;
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    stageChain.unshift(cursor);
    cursor = cursor.extends ? stageMap.get(cursor.extends) : undefined;
  }

  const topFamilyId = target.family ?? stageChain.find((s) => s.family)?.family;
  const familyDef = topFamilyId ? familyMap.get(topFamilyId) : undefined;

  const inheritanceChain: TemplateInheritanceResult['inheritanceChain'] = [];
  if (familyDef && Object.keys(familyDef.defaultSettings ?? {}).length > 0) {
    inheritanceChain.push({
      label: `Template Family: ${familyDef.label}`,
      sourceId: `__family__:${familyDef.id}`,
      values: familyDef.defaultSettings,
    });
  }

  for (const st of stageChain) {
    if (st.defaultSettings && Object.keys(st.defaultSettings).length > 0) {
      inheritanceChain.push({
        label: `Stage Template: ${st.id} (${st.label})`,
        sourceId: `__template__:${st.id}`,
        values: st.defaultSettings,
      });
    }
  }

  return {
    stageId: target.id,
    familyId: topFamilyId,
    familyLabel: familyDef?.label,
    inheritanceChain,
  };
}

/**
 * Returns the recommended physical child stage definitions allowed directly under parentStageId.
 * Project root recommends St_0 (Premise, Intent & Style).
 */
export function getRecommendedChildStages(
  registry: RegistryConfig,
  parentStageId: string | null
): StageDefinition[] {
  const visibleStages = registry.stages.filter(
    (s) => !s.hidden && !s.disabled && s.id !== 'St_Gen'
  );
  const stageMap = new Map(visibleStages.map((s) => [s.id, s]));

  if (!parentStageId) {
    const st0 = stageMap.get('St_0');
    return st0 ? [st0] : visibleStages;
  }

  const parentDef = stageMap.get(parentStageId);
  if (!parentDef?.recommendedChildren || parentDef.recommendedChildren.length === 0) {
    return [];
  }

  return parentDef.recommendedChildren
    .map((id) => stageMap.get(id))
    .filter((s): s is StageDefinition => Boolean(s));
}
