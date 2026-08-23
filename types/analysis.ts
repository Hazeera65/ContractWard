export type Severity = "critical" | "high" | "medium" | "low" | "informational" | "gas";

export interface VulnerabilityFinding {
  id: string;
  title: string;
  severity: Severity;
  swcId?: string;
  line?: number;
  evidence: string;
  explanation: string;
  risk: string;
  recommendedFix: string;
  source: "solhint" | "detector" | "ai" | "hybrid";
}

export interface GasOptimizationTip {
  title: string;
  line?: number;
  explanation: string;
  estimatedSavings?: string | null;
  confidence: "low" | "medium" | "high";
  evidence: "heuristic" | "compiler" | "benchmark";
}

export interface SolhintIssue {
  ruleId: string;
  /** Solhint severity: 1 = warn, 2 = error, 3 = "off"-configured gas rules. */
  severity: number;
  message: string;
  line: number;
  column: number;
}

export interface AstSummary {
  contractName: string | null;
  solidityVersion: string | null;
  functions: Array<{ name: string; visibility: string; stateMutability: string; line?: number }>;
  stateVariables: Array<{ name: string; type: string; visibility: string }>;
  modifiers: string[];
  inherits: string[];
  usesExternalCalls: boolean;
  usesDelegateCall: boolean;
  compileError?: string;
}

export interface RetrievedVulnerability {
  id: string;
  content: string;
  metadata: {
    vulnerabilityType: string;
    swcId?: string;
    severity?: string;
    category?: string;
  };
  similarity: number;
}

/**
 * Which arm of the pipeline produced a result. The evaluation harness compares
 * these directly, so the field has to name the real engine — not always
 * "hybrid".
 */
export type EngineName = "hybrid" | "llm-only" | "solhint-only" | "static-only";

export interface AnalysisResult {
  contractName: string | null;
  findings: VulnerabilityFinding[];
  gasOptimizations: GasOptimizationTip[];
  overallRisk: Severity;
  summary: string;
  staticAnalysis: SolhintIssue[];
  astSummary: AstSummary;
  retrievedContext: RetrievedVulnerability[];
  meta: {
    analyzedAt: string;
    engine: EngineName;
    providersUsed: string[];
    /** Which AI provider actually served the reasoning call (waterfall winner). */
    aiProvider?: string;
    aiModel?: string;
    /** Providers that failed before the waterfall reached the one that answered. */
    aiFallbackFrom?: string[];
    /** Wall-clock duration of the analysis, for the evaluation write-up. */
    durationMs?: number;
  };
}

export interface AnalyzeRequestBody {
  sourceCode?: string;
  address?: string;
  chainId?: number;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequestBody {
  messages: ChatMessage[];
  contractContext?: {
    sourceCode: string;
    analysis?: AnalysisResult;
  };
}
