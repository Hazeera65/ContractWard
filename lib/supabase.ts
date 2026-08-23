import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import type { AnalysisResult } from "@/types/analysis";

let client: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !key) return false;

  try {
    const parsed = new URL(url);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(key);
  } catch {
    return false;
  }
}

/**
 * Service-role client for server-only code (API routes, scripts).
 * Never import this from a client component — the service role key
 * must not reach the browser bundle.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (client) return client;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !key || !isSupabaseConfigured()) {
    throw new Error(
      "Supabase is not configured. Set a valid HTTP(S) NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
    );
  }

  client = createClient(url, key, {
    auth: { persistSession: false },
  });
  return client;
}

export function hashSourceCode(sourceCode: string): string {
  return createHash("sha256").update(sourceCode).digest("hex");
}

export async function saveAnalysisReport(sourceCode: string, analysis: AnalysisResult): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("contract_scan_reports").insert({
    source_hash: hashSourceCode(sourceCode),
    contract_name: analysis.contractName,
    source_length: sourceCode.length,
    overall_risk: analysis.overallRisk,
    engine: analysis.meta.engine,
    providers_used: analysis.meta.providersUsed,
    finding_count: analysis.findings.length,
    analysis,
  });

  if (error) {
    throw new Error(`Failed to save analysis report: ${error.message}`);
  }
}
