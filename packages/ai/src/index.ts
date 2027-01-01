/** @ai-path/tb-ai — AI-native spreadsheet primitives for Taible. */

export {
  MockProvider,
  type AIProvider,
  type AIUsage,
  type GenerateTextRequest,
  type GenerateObjectRequest,
  type GenerateTextResult,
  type GenerateObjectResult,
  type MockProviderOptions,
} from './provider.js';
export { withProvenance, type Provenance, type AICommand } from './provenance.js';
export { AIClient, type AILimits } from './client.js';
export {
  nlToFormula,
  explainFormula,
  fixFormula,
  type NlFormulaResult,
} from './nl-formula.js';
export {
  inferCellType,
  inferColumnType,
  normalizeValue,
  detectDuplicateRows,
  type InferredType,
  type DetectDuplicateRowsOptions,
} from './schema-infer.js';
export {
  cosineSimilarity,
  SemanticIndex,
  type Embedder,
  type SearchHit,
} from './semantic-search.js';
export {
  renderTemplate,
  generateColumn,
  type AiColumnCell,
  type AiColumnOptions,
} from './ai-column.js';
export {
  inferRule,
  applyRule,
  smartFill,
  type FillRule,
  type FillExample,
} from './smart-fill.js';
export { isValidOperation, nlToOperation, type GridOperation } from './nl-transform.js';
export {
  mean,
  stddev,
  zScoreOutliers,
  iqrOutliers,
  detectColumnOutliers,
  type Outlier,
} from './anomaly.js';
export {
  matchesSpec,
  fitRate,
  suggestRule,
  type RuleSpec,
  type SuggestRuleOptions,
} from './rule-gen.js';
export {
  summarizeValues,
  translateValues,
  classifyValues,
  type SummarizeOptions,
} from './text-ops.js';
export {
  planWorkflow,
  WorkflowRunner,
  type WorkflowStep,
  type AuditEntry,
  type StepExecutor,
  type PlanResult,
} from './workflow.js';
export type { TableProposalScope, TableProposal, TableSettings, TableAnalysisPlan } from './table-policy.js';
export {
  proposeTable,
  validateTableProposal,
  previewTableProposal,
  type TableChange,
  type TablePreview,
} from './table-proposal.js';
export { analyzeTable, type TableAnalysis, type TableAnalysisLimits } from './table-analysis.js';
export {
  lookupMetricTerms, measureMetric, metricShare,
  type MetricTerm, type MetricDefinition, type MetricTimeAxis, type MetricAggregation, type MetricReason,
  type MetricNumber, type MetricValue, type MetricRecord,
} from './metric.js';
export {
  analyzeMetric, inspectMetric, metricCell, type MetricPeriod, type MetricQuery, type MetricSource,
  type MetricPeriods, type MetricReport, type MetricSelection,
} from './metric-report.js';
export {
  metricEvidence, verifyMetricExplanation, requestMetricExplanation, planMetricExecution,
  type MetricEvidence, type MetricExplanation, type MetricExecution, type MetricFact,
} from './metric-evidence.js';
export {
  TableApproval, type TableApprovalOptions, type TableAuthority, type TableDecision, type TableReview,
} from './table-approval.js';
export {
  TableAdvisor, advisorLimits, type AdvisorLimits, type AdvisorProfile, type AdvisorRequest,
  type AdvisorRoute, type AdvisorPreferences,
} from './table-advisor.js';
