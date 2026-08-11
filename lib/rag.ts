import { getSupabaseAdmin } from "./supabase";
import { embedText } from "./ai";
import type { RetrievedVulnerability } from "@/types/analysis";

const DEFAULT_MATCH_COUNT = 5;
const DEFAULT_SIMILARITY_THRESHOLD = 0.72;

export interface RetrievalOutcome {
  results: RetrievedVulnerability[];
  /** Why retrieval returned nothing, when it did. Surfaced by /api/health. */
  skippedReason?: string;
  providerId?: string;
}

/**
 * Embeds the contract and asks Supabase (pgvector) for similar known
 * vulnerabilities via the `match_vulnerabilities` RPC in supabase/schema.sql.
 *
 * Never throws. RAG context is one input to the reasoning stage, not a hard
 * dependency: an unseeded knowledge base, a missing key, or a Supabase outage
 * must degrade to "no precedents" so the detectors and the model still answer.
 */
export async function retrieveWithDiagnostics(
  sourceCode: string,
  matchCount = DEFAULT_MATCH_COUNT
): Promise<RetrievalOutcome> {
  let embedding: Awaited<ReturnType<typeof embedText>>;

  try {
    embedding = await embedText(sourceCode);
  } catch (err) {
    return { results: [], skippedReason: `embedding unavailable: ${(err as Error).message}` };
  }

  try {
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase.rpc("match_vulnerabilities", {
      query_embedding: embedding.vector,
      match_threshold: DEFAULT_SIMILARITY_THRESHOLD,
      match_count: matchCount,
    });

    if (error) {
      // A dimension mismatch is the one failure worth naming precisely: it
      // means the knowledge base was seeded by a different embedding model
      // than the one now configured, and no amount of retrying fixes it.
      // pgvector reports it as "expected N dimensions, not M".
      const isDimensionMismatch = /expected \d+ dimensions/i.test(error.message);
      const reason = isDimensionMismatch
        ? `embedding dimension mismatch: the knowledge base was seeded with a different model than ` +
          `${embedding.providerId}/${embedding.model} (${embedding.dimensions} dims). ` +
          `Re-seed with 'npm run seed:kb' after setting EMBEDDING_PROVIDER, or restore the original provider. ` +
          `(${error.message})`
        : `supabase rpc failed: ${error.message}`;

      console.error(`[rag] ${reason}`);
      return { results: [], skippedReason: reason, providerId: embedding.providerId };
    }

    return {
      results: (data ?? []).map((row: any) => ({
        id: row.id,
        content: row.content,
        metadata: row.metadata ?? {},
        similarity: row.similarity,
      })),
      providerId: embedding.providerId,
    };
  } catch (err) {
    const reason = `retrieval skipped: ${(err as Error).message}`;
    console.error(`[rag] ${reason}`);
    return { results: [], skippedReason: reason };
  }
}

/** Back-compat wrapper for callers that only need the rows. */
export async function retrieveSimilarVulnerabilities(
  sourceCode: string,
  matchCount = DEFAULT_MATCH_COUNT
): Promise<RetrievedVulnerability[]> {
  return (await retrieveWithDiagnostics(sourceCode, matchCount)).results;
}
