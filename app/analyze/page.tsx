"use client";

import { useState } from "react";
import { ContractInput } from "@/components/ContractInput";
import { AnalysisResults } from "@/components/AnalysisResults";
import { AnalysisSkeleton } from "@/components/Skeleton";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import type { AnalysisResult } from "@/types/analysis";

interface ApiError {
  message: string;
  code: string;
}

/** Turns the API's error codes into something a user can act on. */
function describeError(code: string, message: string): string {
  switch (code) {
    case "provider_unconfigured":
      return `${message} Deterministic analysis (Solhint + AST detectors) still works without any keys — see /api/health for what's configured.`;
    case "rate_limited":
      return `${message} The analysis endpoint allows 10 requests per minute.`;
    case "payload_too_large":
      return `${message} Try analyzing a single contract file rather than a full flattened bundle.`;
    case "upstream_failed":
      return `${message} Check the address is correct, verified on the block explorer, and on the chain you selected.`;
    case "timeout":
      return message;
    default:
      return message;
  }
}

export default function AnalyzePage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);

  async function handleAnalyze(input: { sourceCode?: string; address?: string }) {
    setBusy(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError({
          code: data.code ?? "internal",
          message: data.error ?? `Analysis failed with status ${res.status}.`,
        });
        return;
      }

      setResult(data);
      try {
        sessionStorage.setItem("smartscribe:lastAnalysis", JSON.stringify(data));
        if (input.sourceCode) sessionStorage.setItem("smartscribe:lastSource", input.sourceCode);
      } catch {
        // Storage full or disabled: the chatbot just won't be pre-loaded with
        // this contract. Not worth failing a completed analysis over.
      }
    } catch {
      setError({
        code: "network",
        message: "Could not reach the analysis endpoint. Check your connection and try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  // The AI leg is optional; say so plainly rather than presenting a partial
  // report as if it were the full pipeline.
  const degraded = result != null && !result.meta.providersUsed.includes("gemini");

  return (
    <div className="flex flex-col gap-10">
      <div>
        <h1 className="mb-2 text-2xl font-bold">Analyze a Contract</h1>
        <p className="text-slate-400">
          Paste Solidity source or a verified contract address. Runs Solhint, a solc-js AST parse
          with security detectors, RAG retrieval against known vulnerabilities, and Gemini
          reasoning.
        </p>
      </div>

      <ContractInput onAnalyze={handleAnalyze} busy={busy} />

      {error && (
        <div className="rounded-lg border border-danger/30 bg-danger/10 p-4">
          <p className="mb-1 font-medium text-danger">Analysis failed</p>
          <p className="text-sm text-slate-300">{describeError(error.code, error.message)}</p>
          <p className="mt-2 font-mono text-xs text-slate-500">code: {error.code}</p>
        </div>
      )}

      {busy && <AnalysisSkeleton />}

      {degraded && !busy && (
        <div className="rounded-lg border border-warn/30 bg-warn/10 p-4 text-sm text-slate-300">
          <span className="font-medium text-warn">Deterministic results only. </span>
          No AI provider is configured, so these findings come from the AST detectors and Solhint
          alone — there is no LLM explanation or gas-optimization pass. Set{" "}
          <code className="rounded bg-bg px-1 py-0.5 text-xs">GEMINI_API_KEY</code> to enable the
          full pipeline.
        </div>
      )}

      {result && !busy && (
        <ErrorBoundary>
          <AnalysisResults result={result} />
        </ErrorBoundary>
      )}
    </div>
  );
}
