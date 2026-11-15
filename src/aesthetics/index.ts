/**
 * src/aesthetics/index.ts
 *
 * Barrel export untuk Core Aesthetic Logic Engine Arscity.
 */

// 1. Rules & Definitions
export {
  type AestheticRuleId,
  type AestheticRuleDefinition,
  AESTHETIC_RULE_WEIGHTS,
  AESTHETIC_RULE_DEFINITIONS,
  AESTHETIC_NUMERICAL_BOUNDS,
  validateRuleWeights
} from './AestheticRules';

// 2. Facade Feature Extraction
export {
  type CardinalDirection,
  type WindowSizeClass,
  type FacadeVisualElement,
  type FacadeSideFeature,
  type BuildingAestheticFeatures,
  calculateCV,
  checkABAPattern,
  extractBuildingAestheticFeatures,
  extractFromCustomBuilding
} from './FacadeFeatures';

// 3. Scorer & Evaluator
export {
  type StarRating,
  type AestheticRatingTier,
  type AestheticSubScore,
  type AestheticEvaluationResult,
  type ContextualEnvironmentOptions,
  evaluateBuildingAesthetics,
  evaluateCustomBuildingConfig,
  evaluateCustomBuildingInstance,
  clearAestheticScoreCache
} from './AestheticScorer';

// 4. Street Analyzer
export {
  type StreetSpatialStatus,
  type StreetCorridorSegmentInput,
  type StreetCorridorAnalysisResult,
  classifyStreetHWRatio,
  calculateHeightVariationScore,
  calculateSetbackConsistencyScore,
  analyzeStreetCorridor
} from './StreetAnalyzer';

// 5. Style Packs & Palettes
export {
  type BuildingCategoryType,
  type ArchitecturalStyleType,
  type TropicalPaletteColor,
  type BuildingTypeRule,
  type ArchitecturalStylePreset,
  TROPICAL_NEUTRAL_PALETTES,
  TROPICAL_ACCENT_HUES,
  BUILDING_TYPE_RULES,
  ARCHITECTURAL_STYLES,
  generateAestheticCuratedDesign
} from './StylePacks';

// 6. Aesthetic Advisor
export {
  type AdviceCategory,
  type AestheticAdviceItem,
  type AdvisorAnalysisResult,
  generateTopAestheticAdvice,
  adviseBuildingDesign
} from './AestheticAdvisor';
