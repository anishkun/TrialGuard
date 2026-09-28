export { evaluate, type EvaluateInput } from './engine.ts';
export { decide, actionForScore, type Action, type Decision, type DecisionInput, type Thresholds } from './decide.ts';
export {
  defaultRuleset,
  parseRuleset,
  loadRulesetFile,
  rulesetByVersion,
  RulesetSchema,
  CURRENT_RULESET_VERSION,
  type Ruleset,
} from './ruleset.ts';
export { REASON_CODES, REASON_CATEGORY, MESSAGES, CATEGORIES, type ReasonCode, type Category } from './codes.ts';
export type {
  Signals,
  Link,
  IdentifierKind,
  SignupStatus,
  EngineSettings,
  EngineResult,
  Reason,
  VelocityThresholds,
} from './types.ts';
export { TEST_EMAIL_DOMAIN, TEST_INPUTS, testInputFor, type TestInput } from './test-inputs.ts';
