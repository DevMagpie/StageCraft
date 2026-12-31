import type { RecommendedContextSpec } from '../src/shared/types.ts';
import { extractStageIdFromPath } from './stageTemplates.ts';

/**
 * Curated recommended context files for every built-in Stagecraft step (`Sp_*`).
 * Filenames intentionally mirror `STEP_ARTIFACT_CONTRACTS` in `./artifacts.ts`
 * so upstream handoffs flow cleanly into downstream steps.
 */
export const STEP_RECOMMENDED_CONTEXT: Record<string, RecommendedContextSpec[]> = {
  // St_0 — Premise, Intent & Style
  Sp_0_PremiseInterview: [
    {
      fileName: 'outline.md',
      sourceLayer: 'Root',
      reason: 'Seed premise, genre, and core story intent from your project outline.',
    },
    {
      fileName: 'notes.md',
      sourceLayer: 'Current Stage',
      reason: 'Include existing brainstorming notes for this foundation layer.',
      optional: true,
    },
  ],
  Sp_0_StyleSheet: [
    {
      fileName: 'premise.md',
      sourceLayer: 'St_0',
      reason: 'Align POV, tense, tone, and prose guardrails to the agreed premise.',
    },
    {
      fileName: 'outline.md',
      sourceLayer: 'Root',
      reason: 'Cross-check target audience, genre conventions, and stylistic cues.',
      optional: true,
    },
    {
      fileName: 'notes.md',
      sourceLayer: 'Current Stage',
      reason: 'Include author voice preferences or comp titles.',
      optional: true,
    },
  ],
  Sp_0_FreezeCheck: [
    {
      fileName: 'premise.md',
      sourceLayer: 'St_0',
      reason: 'Audit premise clarity, promise, and core themes for contradictions.',
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Verify tone, POV, tense, and style guardrails match the premise.',
    },
    {
      fileName: 'outline.md',
      sourceLayer: 'Root',
      reason: 'Check that the frozen foundation covers the original project plan.',
      optional: true,
    },
  ],

  // St_1 — Macro Outline
  Sp_1_MacroArc: [
    {
      fileName: 'premise.md',
      sourceLayer: 'St_0',
      reason: 'Anchor major movements, central conflict, and ending to the premise.',
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Keep pacing, structural ambition, and tone consistent with style rules.',
    },
    {
      fileName: 'outline.md',
      sourceLayer: 'Root',
      reason: 'Preserve key plot beats or series plans sketched at project root.',
      optional: true,
    },
    {
      fileName: 'foundation_audit.md',
      sourceLayer: 'St_0',
      reason: 'Address open risks or questions raised during the freeze check.',
      optional: true,
    },
  ],
  Sp_1_CorePillars: [
    {
      fileName: 'premise.md',
      sourceLayer: 'St_0',
      reason: 'Ground non-negotiable world rules in the story promise and themes.',
    },
    {
      fileName: 'macro_narrative.md',
      sourceLayer: 'St_1',
      reason: 'Identify constraints and lore pillars required by the macro arc.',
    },
    {
      fileName: 'outline.md',
      sourceLayer: 'Root',
      reason: 'Carry forward any fixed setting rules noted in the root outline.',
      optional: true,
    },
  ],
  Sp_1_CohesionReview: [
    {
      fileName: 'premise.md',
      sourceLayer: 'St_0',
      reason: 'Check macro structure against the core promise and themes.',
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Ensure tonal consistency across all macro movements.',
    },
    {
      fileName: 'macro_narrative.md',
      sourceLayer: 'St_1',
      reason: 'Inspect major turns, escalation, and climax payoff for gaps.',
    },
    {
      fileName: 'world_pillars.md',
      sourceLayer: 'St_1',
      reason: 'Verify plot reversals respect core world constraints.',
    },
  ],

  // St_2 — Story-Level Plot Points
  Sp_2_PlotPointDraft: [
    {
      fileName: 'macro_narrative.md',
      sourceLayer: 'St_1',
      reason: 'Break macro movements into concrete, ordered plot milestones.',
    },
    {
      fileName: 'premise.md',
      sourceLayer: 'St_0',
      reason: 'Keep stakes and turning points faithful to the reader promise.',
    },
    {
      fileName: 'world_pillars.md',
      sourceLayer: 'St_1',
      reason: 'Ensure plot events obey core world rules and limitations.',
      optional: true,
    },
  ],
  Sp_2_SubplotWeave: [
    {
      fileName: 'plot_points.md',
      sourceLayer: 'St_2',
      reason: 'Interlace secondary threads directly into the main milestone spine.',
    },
    {
      fileName: 'macro_narrative.md',
      sourceLayer: 'St_1',
      reason: 'Align subplot arcs with act breaks and thematic peaks.',
    },
    {
      fileName: 'premise.md',
      sourceLayer: 'St_0',
      reason: 'Ensure subplots reinforce rather than dilute core themes.',
      optional: true,
    },
  ],
  Sp_2_DeltaSync: [
    {
      fileName: 'plot_points.md',
      sourceLayer: 'St_2',
      reason: 'Reconcile the updated story-level plot milestones.',
    },
    {
      fileName: 'subplots.md',
      sourceLayer: 'St_2',
      reason: 'Surface subplot shifts that impact macro pacing or promises.',
      optional: true,
    },
    {
      fileName: 'macro_narrative.md',
      sourceLayer: 'St_1',
      reason: 'Compare revised plot points against the parent macro outline.',
    },
    {
      fileName: 'macro_cohesion_review.md',
      sourceLayer: 'St_1',
      reason: 'Confirm previously flagged cohesion issues are resolved.',
      optional: true,
    },
  ],

  // St_3 — Story-Level World Building
  Sp_3_WorldIndex: [
    {
      fileName: 'world_pillars.md',
      sourceLayer: 'St_1',
      reason: 'Expand high-level pillars into durable canon locations, rules, and factions.',
    },
    {
      fileName: 'macro_narrative.md',
      sourceLayer: 'St_1',
      reason: 'Prioritize world elements actively demanded by the main story arc.',
    },
    {
      fileName: 'plot_points.md',
      sourceLayer: 'St_2',
      reason: 'Ensure every setting required by key milestones is indexed.',
      optional: true,
    },
  ],
  Sp_3_CoreCharacterList: [
    {
      fileName: 'premise.md',
      sourceLayer: 'St_0',
      reason: 'Keep each character’s core role and tension anchored to the premise.',
    },
    {
      fileName: 'macro_narrative.md',
      sourceLayer: 'St_1',
      reason: 'Identify essential named roles across the macro narrative.',
    },
    {
      fileName: 'plot_points.md',
      sourceLayer: 'St_2',
      reason: 'Ensure every major milestone has its necessary cast members listed.',
      optional: true,
    },
  ],
  Sp_3_CharacterExpansion: [
    {
      fileName: 'core_characters.md',
      sourceLayer: 'St_3',
      reason: 'Start from the character’s 1–2 sentence core blurb and relationships.',
    },
    {
      fileName: 'world_index.md',
      sourceLayer: 'St_3',
      reason: 'Ground background, occupation, and faction ties in established world canon.',
      optional: true,
    },
    {
      fileName: 'premise.md',
      sourceLayer: 'St_0',
      reason: 'Align personal flaws and drives with book-level themes.',
      optional: true,
    },
  ],
  Sp_3_IntegrationReview: [
    {
      fileName: 'core_characters.md',
      sourceLayer: 'St_3',
      reason: 'Verify pairwise details against the concise roster roles (use Character Studio for strict 1-to-1 file checks).',
      optional: true,
    },
  ],
  Sp_3_CharacterRevision: [
    {
      fileName: 'character_integration_review.md',
      sourceLayer: 'St_3',
      reason: 'Planned future step: pull pairwise discrepancy notes to revise character files.',
    },
  ],
  Sp_3_CanonAudit: [
    {
      fileName: 'world_index.md',
      sourceLayer: 'St_3',
      reason: 'Cross-check setting rules, factions, and timeline entries for conflicts.',
    },
    {
      fileName: 'core_characters.md',
      sourceLayer: 'St_3',
      reason: 'Check concise character roles and relationships against world canon.',
    },
    {
      fileName: 'character_integration_review.md',
      sourceLayer: 'St_3',
      reason: 'Include unresolved 1-to-1 character discrepancies in the canon audit.',
      optional: true,
    },
    {
      fileName: 'world_pillars.md',
      sourceLayer: 'St_1',
      reason: 'Verify detailed canon does not violate invariant world pillars.',
    },
    {
      fileName: 'macro_cohesion_review.md',
      sourceLayer: 'St_1',
      reason: 'Address world or cast inconsistencies flagged upstream.',
      optional: true,
    },
  ],

  // St_4 — Arc Outline
  Sp_4_ArcScope: [
    {
      fileName: 'macro_narrative.md',
      sourceLayer: 'St_1',
      reason: 'Position this arc accurately inside the macro story movement.',
    },
    {
      fileName: 'plot_points.md',
      sourceLayer: 'St_2',
      reason: 'Select the story-level milestones assigned to this arc.',
    },
    {
      fileName: 'subplots.md',
      sourceLayer: 'St_2',
      reason: 'Identify subplot threads advancing or resolving within this arc.',
      optional: true,
    },
    {
      fileName: 'world_pillars.md',
      sourceLayer: 'St_1',
      reason: 'Keep arc constraints consistent with core world rules.',
      optional: true,
    },
  ],
  Sp_4_ArcDraft: [
    {
      fileName: 'arc_scope.md',
      sourceLayer: 'St_4',
      reason: 'Draft the arc outline inside its defined entry, exit, and scope.',
    },
    {
      fileName: 'plot_points.md',
      sourceLayer: 'St_2',
      reason: 'Deliver every assigned story-level plot milestone.',
    },
    {
      fileName: 'subplots.md',
      sourceLayer: 'St_2',
      reason: 'Weave active secondary threads through the arc chapters.',
      optional: true,
    },
    {
      fileName: 'character_bible.md',
      sourceLayer: 'St_3',
      reason: 'Keep cast behavior and growth aligned with story canon.',
      optional: true,
    },
  ],
  Sp_4_ArcCloseout: [
    {
      fileName: 'arc_outline.md',
      sourceLayer: 'St_4',
      reason: 'Compare planned arc outcomes against what actually happened.',
    },
    {
      fileName: 'arc_plot_points.md',
      sourceLayer: 'St_5',
      reason: 'Verify all arc-level milestones were hit or deliberately shifted.',
      optional: true,
    },
    {
      fileName: 'arc_delta.md',
      sourceLayer: 'St_5',
      reason: 'Roll up beat-level changes into the arc delta summary.',
      optional: true,
    },
    {
      fileName: 'chapter_closeout.md',
      sourceLayer: 'St_7',
      reason: 'Include finalized chapter summaries from inside this arc.',
      optional: true,
    },
  ],

  // St_5 — Arc-Level Plot Points
  Sp_5_BeatSequence: [
    {
      fileName: 'arc_outline.md',
      sourceLayer: 'St_4',
      reason: 'Decompose the arc outline into sequenced arc plot points.',
    },
    {
      fileName: 'plot_points.md',
      sourceLayer: 'St_2',
      reason: 'Preserve alignment with parent story-level turning points.',
    },
    {
      fileName: 'subplots.md',
      sourceLayer: 'St_2',
      reason: 'Place subplot touchpoints naturally across the arc sequence.',
      optional: true,
    },
  ],
  Sp_5_TensionCheck: [
    {
      fileName: 'arc_plot_points.md',
      sourceLayer: 'St_5',
      reason: 'Evaluate pacing, escalation, and cause-effect links across the sequence.',
    },
    {
      fileName: 'arc_outline.md',
      sourceLayer: 'St_4',
      reason: 'Check that the climax and payoff fulfill the arc promise.',
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Calibrate rhythm and tension curve to the target genre tone.',
      optional: true,
    },
  ],
  Sp_5_DeltaSync: [
    {
      fileName: 'arc_plot_points.md',
      sourceLayer: 'St_5',
      reason: 'Inspect the latest arc milestone sequence for drift.',
    },
    {
      fileName: 'arc_tension_review.md',
      sourceLayer: 'St_5',
      reason: 'Fold tension-check adjustments into the synced sequence.',
      optional: true,
    },
    {
      fileName: 'arc_outline.md',
      sourceLayer: 'St_4',
      reason: 'Flag deviations affecting the parent arc outline.',
    },
    {
      fileName: 'plot_points.md',
      sourceLayer: 'St_2',
      reason: 'Check whether changes ripple upward to story-level milestones.',
      optional: true,
    },
  ],

  // St_6 — Arc-Level World Building
  Sp_6_ExtractCastAndLore: [
    {
      fileName: 'arc_outline.md',
      sourceLayer: 'St_4',
      reason: 'Identify characters, locations, and lore elements appearing in this arc.',
    },
    {
      fileName: 'arc_plot_points.md',
      sourceLayer: 'St_5',
      reason: 'Catch props, clues, and secondary figures introduced by arc beats.',
      optional: true,
    },
    {
      fileName: 'world_index.md',
      sourceLayer: 'St_3',
      reason: 'Pull established world canon relevant to this arc.',
    },
    {
      fileName: 'character_bible.md',
      sourceLayer: 'St_3',
      reason: 'Pull established profiles for the active arc cast.',
    },
  ],
  Sp_6_ArcStateNotes: [
    {
      fileName: 'arc_characters.md',
      sourceLayer: 'St_6',
      reason: 'Track starting goals, injuries, secrets, and attitudes per character.',
    },
    {
      fileName: 'arc_lore.md',
      sourceLayer: 'St_6',
      reason: 'Track active setting conditions and arc-specific constraints.',
      optional: true,
    },
    {
      fileName: 'arc_outline.md',
      sourceLayer: 'St_4',
      reason: 'Ground opening states in where this arc begins.',
    },
    {
      fileName: 'character_bible.md',
      sourceLayer: 'St_3',
      reason: 'Cross-check baseline character canon before noting state changes.',
      optional: true,
    },
  ],
  Sp_6_PromoteDeltas: [
    {
      fileName: 'arc_state_notes.md',
      sourceLayer: 'St_6',
      reason: 'Identify permanent changes or reveals worth promoting to canon.',
    },
    {
      fileName: 'arc_characters.md',
      sourceLayer: 'St_6',
      reason: 'Capture new characters or major status updates for St_3.',
    },
    {
      fileName: 'arc_lore.md',
      sourceLayer: 'St_6',
      reason: 'Capture newly coined locations, rules, or artifacts for St_3.',
      optional: true,
    },
    {
      fileName: 'canon_audit.md',
      sourceLayer: 'St_3',
      reason: 'Check new deltas against existing canon risks.',
      optional: true,
    },
  ],

  // St_7 — Chapter Outline
  Sp_7_ChapterPlan: [
    {
      fileName: 'arc_outline.md',
      sourceLayer: 'St_4',
      reason: 'Anchor chapter purpose and emotional shift inside the arc.',
    },
    {
      fileName: 'arc_plot_points.md',
      sourceLayer: 'St_5',
      reason: 'Assign concrete arc milestones to this chapter.',
    },
    {
      fileName: 'arc_state_notes.md',
      sourceLayer: 'St_6',
      reason: 'Reflect current character knowledge, injuries, and setting state.',
      optional: true,
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Preserve POV, tense, and pacing conventions.',
      optional: true,
    },
  ],
  Sp_7_HookAndTransition: [
    {
      fileName: 'chapter_outline.md',
      sourceLayer: 'St_7',
      reason: 'Shape opening hook and closing turn around the chapter goal.',
    },
    {
      fileName: 'arc_plot_points.md',
      sourceLayer: 'St_5',
      reason: 'Link handoffs smoothly between neighboring arc beats.',
      optional: true,
    },
    {
      fileName: 'chapter_closeout.md',
      sourceLayer: 'St_7',
      reason: 'Carry momentum cleanly from the previous chapter closeout.',
      optional: true,
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Match voice and cliffhanger intensity to book style rules.',
      optional: true,
    },
  ],
  Sp_7_ChapterCloseout: [
    {
      fileName: 'chapter_outline.md',
      sourceLayer: 'St_7',
      reason: 'Compare finalized prose against the planned chapter outline.',
    },
    {
      fileName: 'chapter_plot_points.md',
      sourceLayer: 'St_8',
      reason: 'Check which planned chapter events landed or changed.',
      optional: true,
    },
    {
      fileName: 'scene_assembled.md',
      sourceLayer: 'St_12',
      reason: 'Summarize what actually happened in the drafted scene prose.',
      optional: true,
    },
    {
      fileName: 'scene_delta.md',
      sourceLayer: 'St_12',
      reason: 'Propagate scene-level drift upward to arc and chapter layers.',
      optional: true,
    },
  ],

  // St_8 — Chapter-Level Plot Points
  Sp_8_ChapterEvents: [
    {
      fileName: 'chapter_outline.md',
      sourceLayer: 'St_7',
      reason: 'Expand the chapter plan into ordered, actionable story events.',
    },
    {
      fileName: 'chapter_transitions.md',
      sourceLayer: 'St_7',
      reason: 'Honor the intended opening hook and closing turn.',
      optional: true,
    },
    {
      fileName: 'arc_plot_points.md',
      sourceLayer: 'St_5',
      reason: 'Keep chapter events tightly linked to assigned arc milestones.',
      optional: true,
    },
  ],
  Sp_8_ContinuityCheck: [
    {
      fileName: 'chapter_plot_points.md',
      sourceLayer: 'St_8',
      reason: 'Verify cause-effect order, reactions, and stakes across events.',
    },
    {
      fileName: 'chapter_outline.md',
      sourceLayer: 'St_7',
      reason: 'Ensure events still achieve the chapter goal and POV shift.',
    },
    {
      fileName: 'arc_state_notes.md',
      sourceLayer: 'St_6',
      reason: 'Catch contradictions with inventory, injuries, or active secrets.',
      optional: true,
    },
    {
      fileName: 'chapter_setting.md',
      sourceLayer: 'St_9',
      reason: 'Cross-check props and spatial constraints in the chapter setting.',
      optional: true,
    },
  ],

  // St_9 — Chapter-Level World Building
  Sp_9_BuildContextPacket: [
    {
      fileName: 'chapter_outline.md',
      sourceLayer: 'St_7',
      reason: 'Scope the compact context packet to this chapter only.',
    },
    {
      fileName: 'chapter_plot_points.md',
      sourceLayer: 'St_8',
      reason: 'Include every location, prop, and figure needed by chapter events.',
      optional: true,
    },
    {
      fileName: 'arc_characters.md',
      sourceLayer: 'St_6',
      reason: 'Pull the active cast slice without dumping full story canon.',
    },
    {
      fileName: 'arc_lore.md',
      sourceLayer: 'St_6',
      reason: 'Pull arc locations and rules relevant to this chapter.',
      optional: true,
    },
    {
      fileName: 'arc_state_notes.md',
      sourceLayer: 'St_6',
      reason: 'Carry forward current character states and open secrets.',
      optional: true,
    },
  ],
  Sp_9_DetailNotes: [
    {
      fileName: 'chapter_setting.md',
      sourceLayer: 'St_9',
      reason: 'Enrich the active setting packet with concrete sensory cues.',
    },
    {
      fileName: 'chapter_outline.md',
      sourceLayer: 'St_7',
      reason: 'Tune atmosphere, weather, and layout to the chapter mood.',
    },
    {
      fileName: 'world_index.md',
      sourceLayer: 'St_3',
      reason: 'Keep added details consistent with established world canon.',
      optional: true,
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Match sensory density and imagery style to the style guide.',
      optional: true,
    },
  ],
  Sp_9_ChapterDelta: [
    {
      fileName: 'chapter_setting.md',
      sourceLayer: 'St_9',
      reason: 'Review new local details introduced during this chapter.',
    },
    {
      fileName: 'chapter_context_packet.md',
      sourceLayer: 'St_9',
      reason: 'Compare structured props and cast lists against arc canon.',
      optional: true,
    },
    {
      fileName: 'chapter_closeout.md',
      sourceLayer: 'St_7',
      reason: 'Confirm which details became canon in finalized prose.',
      optional: true,
    },
    {
      fileName: 'arc_state_notes.md',
      sourceLayer: 'St_6',
      reason: 'Identify updates to roll back up into arc state notes.',
      optional: true,
    },
  ],

  // St_10 — Scene Outline
  Sp_10_SceneBrief: [
    {
      fileName: 'chapter_outline.md',
      sourceLayer: 'St_7',
      reason: 'Align Goal, Conflict, and Outcome with the parent chapter plan.',
    },
    {
      fileName: 'chapter_plot_points.md',
      sourceLayer: 'St_8',
      reason: 'Assign exact chapter events to this scene brief.',
    },
    {
      fileName: 'chapter_setting.md',
      sourceLayer: 'St_9',
      reason: 'Ground scene staging, lighting, and atmosphere in the setting packet.',
    },
    {
      fileName: 'chapter_context_packet.md',
      sourceLayer: 'St_9',
      reason: 'Pull structured cast, props, and location cues for the scene.',
      optional: true,
    },
  ],
  Sp_10_SceneDialogueNotes: [
    {
      fileName: 'scene_outline.md',
      sourceLayer: 'St_10',
      reason: 'Anchor subtext and key exchanges in the scene conflict and turn.',
    },
    {
      fileName: 'arc_characters.md',
      sourceLayer: 'St_6',
      reason: 'Match voice, agenda, and emotional friction for present characters.',
      optional: true,
    },
    {
      fileName: 'character_bible.md',
      sourceLayer: 'St_3',
      reason: 'Keep speech patterns and secrets consistent with character canon.',
      optional: true,
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Respect dialogue formatting, restraint, and voice rules.',
      optional: true,
    },
  ],

  // St_11 — Scene Story Beats
  Sp_11_GenerateBeats: [
    {
      fileName: 'scene_outline.md',
      sourceLayer: 'St_10',
      reason: 'Convert scene Goal/Conflict/Outcome into structured story beats.',
    },
    {
      fileName: 'scene_dialogue_notes.md',
      sourceLayer: 'St_10',
      reason: 'Weave subtext cues and key lines into individual beats.',
      optional: true,
    },
    {
      fileName: 'chapter_setting.md',
      sourceLayer: 'St_9',
      reason: 'Attach accurate props, locations, and sensory cues per beat.',
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Calibrate pacing and target word counts to the prose style.',
      optional: true,
    },
  ],
  Sp_11_BeatReview: [
    {
      fileName: 'story_beats.yaml',
      sourceLayer: 'St_11',
      reason: 'Audit beat transitions, props, micro-turns, and reveals directly.',
    },
    {
      fileName: 'scene_outline.md',
      sourceLayer: 'St_10',
      reason: 'Confirm the beat list achieves the full scene brief.',
    },
    {
      fileName: 'chapter_context_packet.md',
      sourceLayer: 'St_9',
      reason: 'Verify active characters and props match chapter context.',
      optional: true,
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Catch tone or POV slips before moving into beat prose.',
      optional: true,
    },
  ],

  // St_12 — Beat to Prose
  Sp_12_DraftBeat: [
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Maintain exact POV, tense, voice, and prose rules on every beat.',
    },
    {
      fileName: 'scene_outline.md',
      sourceLayer: 'St_10',
      reason: 'Keep each beat aimed at the scene conflict and outcome.',
    },
    {
      fileName: 'chapter_setting.md',
      sourceLayer: 'St_9',
      reason: 'Keep sensory cues, props, and staging consistent across beats.',
    },
    {
      fileName: 'scene_dialogue_notes.md',
      sourceLayer: 'St_10',
      reason: 'Hit planned subtext and character-specific dialogue beats.',
      optional: true,
    },
    {
      fileName: 'beat_review.md',
      sourceLayer: 'St_11',
      reason: 'Apply pre-draft notes on pacing, props, and transitions.',
      optional: true,
    },
  ],
  Sp_12_AssembleScene: [
    {
      fileName: 'story_beats.yaml',
      sourceLayer: 'St_11',
      reason: 'Check assembled scene coverage against the planned beat order.',
    },
    {
      fileName: 'scene_outline.md',
      sourceLayer: 'St_10',
      reason: 'Verify scene goal, turn, and ending land in the compiled prose.',
    },
    {
      fileName: 'style_guide.md',
      sourceLayer: 'St_0',
      reason: 'Ensure seamless transitions, rhythm, and voice consistency.',
      optional: true,
    },
    {
      fileName: 'beat_review.md',
      sourceLayer: 'St_11',
      reason: 'Double-check flagged continuity items in the delta summary.',
      optional: true,
    },
  ],

  // St_Diag — Diagnostic Stage
  Sp_DiagCheck: [
    {
      fileName: 'notes.md',
      sourceLayer: 'Current Stage',
      reason: 'Sample stage-local notes to test context attachment end-to-end.',
      optional: true,
    },
    {
      fileName: 'outline.md',
      sourceLayer: 'Root',
      reason: 'Sample root-level file to verify cross-stage context lookup.',
      optional: true,
    },
  ],
};

/**
 * Layer-level fallback recommendations for generic tools (Single-Shot AI / Interactive Notes AI)
 * when opened inside a stage rather than a specific `Sp_*` workflow step.
 */
export const LAYER_RECOMMENDED_CONTEXT: Record<string, RecommendedContextSpec[]> = {
  Root: [
    { fileName: 'outline.md', sourceLayer: 'Root', reason: 'Keep project-level guidance anchored to the root outline.', optional: true },
    { fileName: 'premise.md', sourceLayer: 'St_0', reason: 'Reference the agreed premise and core themes.', optional: true },
  ],
  St_0: [
    { fileName: 'outline.md', sourceLayer: 'Root', reason: 'Start from project-level intent and story outline.', optional: true },
    { fileName: 'premise.md', sourceLayer: 'St_0', reason: 'Reference the current premise draft.', optional: true },
    { fileName: 'style_guide.md', sourceLayer: 'St_0', reason: 'Reference current voice, POV, and style constraints.', optional: true },
  ],
  St_1: [
    { fileName: 'premise.md', sourceLayer: 'St_0', reason: 'Ground macro decisions in the frozen premise.' },
    { fileName: 'style_guide.md', sourceLayer: 'St_0', reason: 'Match tone and scope to the style guide.', optional: true },
    { fileName: 'macro_narrative.md', sourceLayer: 'St_1', reason: 'Iterate on the current macro outline.', optional: true },
  ],
  St_2: [
    { fileName: 'macro_narrative.md', sourceLayer: 'St_1', reason: 'Align plot points with the parent macro outline.' },
    { fileName: 'plot_points.md', sourceLayer: 'St_2', reason: 'Refine the active story-level plot points.', optional: true },
    { fileName: 'subplots.md', sourceLayer: 'St_2', reason: 'Keep subplot threads woven into milestones.', optional: true },
  ],
  St_3: [
    { fileName: 'world_pillars.md', sourceLayer: 'St_1', reason: 'Respect invariant story pillars when expanding canon.' },
    { fileName: 'world_index.md', sourceLayer: 'St_3', reason: 'Reference existing world canon entries.', optional: true },
    { fileName: 'character_bible.md', sourceLayer: 'St_3', reason: 'Reference established character profiles.', optional: true },
  ],
  St_4: [
    { fileName: 'macro_narrative.md', sourceLayer: 'St_1', reason: 'Keep the arc aligned with the story spine.' },
    { fileName: 'plot_points.md', sourceLayer: 'St_2', reason: 'Track story milestones assigned to this arc.' },
    { fileName: 'arc_outline.md', sourceLayer: 'St_4', reason: 'Refine the active arc outline.', optional: true },
  ],
  St_5: [
    { fileName: 'arc_outline.md', sourceLayer: 'St_4', reason: 'Sequence plot points against the parent arc outline.' },
    { fileName: 'arc_plot_points.md', sourceLayer: 'St_5', reason: 'Update the active arc plot-point list.', optional: true },
  ],
  St_6: [
    { fileName: 'arc_outline.md', sourceLayer: 'St_4', reason: 'Scope canon pulls to entities active in this arc.' },
    { fileName: 'world_index.md', sourceLayer: 'St_3', reason: 'Reference global world canon.', optional: true },
    { fileName: 'character_bible.md', sourceLayer: 'St_3', reason: 'Reference global character profiles.', optional: true },
  ],
  St_7: [
    { fileName: 'arc_outline.md', sourceLayer: 'St_4', reason: 'Align chapter planning with the parent arc.' },
    { fileName: 'arc_plot_points.md', sourceLayer: 'St_5', reason: 'Deliver assigned arc milestones.' },
    { fileName: 'chapter_outline.md', sourceLayer: 'St_7', reason: 'Refine the current chapter outline.', optional: true },
  ],
  St_8: [
    { fileName: 'chapter_outline.md', sourceLayer: 'St_7', reason: 'Derive chapter events from the chapter outline.' },
    { fileName: 'chapter_plot_points.md', sourceLayer: 'St_8', reason: 'Refine current chapter plot points.', optional: true },
  ],
  St_9: [
    { fileName: 'chapter_outline.md', sourceLayer: 'St_7', reason: 'Keep setting packets scoped to this chapter.' },
    { fileName: 'arc_characters.md', sourceLayer: 'St_6', reason: 'Pull active cast context from the parent arc.', optional: true },
    { fileName: 'chapter_setting.md', sourceLayer: 'St_9', reason: 'Update the current setting packet.', optional: true },
  ],
  St_10: [
    { fileName: 'chapter_outline.md', sourceLayer: 'St_7', reason: 'Align scene goals with the chapter outline.' },
    { fileName: 'chapter_plot_points.md', sourceLayer: 'St_8', reason: 'Cover assigned chapter events.' },
    { fileName: 'chapter_setting.md', sourceLayer: 'St_9', reason: 'Ground staging in the chapter setting packet.', optional: true },
  ],
  St_11: [
    { fileName: 'scene_outline.md', sourceLayer: 'St_10', reason: 'Build beats directly from the scene brief.' },
    { fileName: 'chapter_setting.md', sourceLayer: 'St_9', reason: 'Include active props and setting cues.', optional: true },
    { fileName: 'story_beats.yaml', sourceLayer: 'St_11', reason: 'Refine the current story beats file.', optional: true },
  ],
  St_12: [
    { fileName: 'style_guide.md', sourceLayer: 'St_0', reason: 'Keep prose voice, POV, and tense consistent.' },
    { fileName: 'scene_outline.md', sourceLayer: 'St_10', reason: 'Stay focused on the scene goal and turn.' },
    { fileName: 'chapter_setting.md', sourceLayer: 'St_9', reason: 'Keep local setting and sensory details accurate.', optional: true },
  ],
  St_Diag: [
    { fileName: 'notes.md', sourceLayer: 'Current Stage', reason: 'Stage-local diagnostic notes.', optional: true },
    { fileName: 'outline.md', sourceLayer: 'Root', reason: 'Root-level diagnostic reference.', optional: true },
  ],
};

export function getStepRecommendedContext(
  toolId: string,
  prefix?: 'To_' | 'Sp_',
  stagePath?: string
): RecommendedContextSpec[] {
  if (STEP_RECOMMENDED_CONTEXT[toolId]) {
    return STEP_RECOMMENDED_CONTEXT[toolId];
  }
  if (prefix === 'Sp_') {
    const prefixed = `Sp_${toolId}`;
    if (STEP_RECOMMENDED_CONTEXT[prefixed]) {
      return STEP_RECOMMENDED_CONTEXT[prefixed];
    }
  }
  const layerId = extractStageIdFromPath(stagePath ?? '') ?? 'Root';
  return LAYER_RECOMMENDED_CONTEXT[layerId] ?? LAYER_RECOMMENDED_CONTEXT.Root ?? [];
}
