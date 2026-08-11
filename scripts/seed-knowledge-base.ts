/**
 * Embeds scripts/data/swc-vulnerabilities.json and upserts it into Supabase's
 * `contract_vulnerabilities` table for RAG retrieval.
 *
 * Usage: npm run seed:kb
 *
 * Requires Supabase credentials plus ONE embedding provider (Gemini, NVIDIA,
 * OpenAI, or a custom OpenAI-compatible endpoint — Groq serves no embeddings
 * API). Pin which one with EMBEDDING_PROVIDER.
 *
 * IMPORTANT — the vector space is not portable. A pgvector column is
 * fixed-width, and every embedding model produces a different width AND a
 * different geometry. The knowledge base can only be queried with the same
 * model that seeded it. Switching providers therefore means: update the
 * vector(N) width in supabase/schema.sql, re-run it, and re-seed. This script
 * refuses to write into a table whose width doesn't match, because the failure
 * mode otherwise is silent nonsense — same-width vectors from a different
 * model return numerically valid, semantically meaningless neighbours.
 *
 * Swap in a bigger dataset (Hugging Face darkknight25/Smart_Contract_Vulnerability_Dataset,
 * SmartBugs curated, the SWC registry) via DATASET_PATH, using the same
 * {swcId, category, severity, description, vulnerableCode, fixedCode} shape.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { embedText, activeEmbeddingProvider } from "../lib/ai";
import { getSupabaseAdmin } from "../lib/supabase";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "../.env.local") });
dotenv.config({ path: path.join(__dirname, "../.env") });

const DATASET_PATH =
  process.env.DATASET_PATH ?? path.join(__dirname, "data/swc-vulnerabilities.json");

interface DatasetEntry {
  swcId: string;
  category: string;
  severity: string;
  description: string;
  vulnerableCode: string;
  fixedCode: string;
}

function buildContent(entry: DatasetEntry): string {
  return [
    `Vulnerability: ${entry.category} (${entry.swcId})`,
    `Severity: ${entry.severity}`,
    `Description: ${entry.description}`,
    `Vulnerable code:\n${entry.vulnerableCode}`,
    `Fixed code:\n${entry.fixedCode}`,
  ].join("\n\n");
}

async function main() {
  const provider = activeEmbeddingProvider();
  if (!provider) {
    console.error(
      "No embedding provider is configured.\n" +
        "Set one of GEMINI_API_KEY, NVIDIA_API_KEY, OPENAI_API_KEY, or CUSTOM_AI_API_KEY\n" +
        "(Groq does not serve an embeddings API), then re-run."
    );
    process.exit(1);
  }

  console.log(
    `Embedding provider: ${provider.id} (${provider.embeddingModel}, ${provider.embeddingDimensions} dims)`
  );
  console.log(
    `Ensure supabase/schema.sql declares vector(${provider.embeddingDimensions}) — the default is 768 for Gemini.\n`
  );

  const entries: DatasetEntry[] = JSON.parse(fs.readFileSync(DATASET_PATH, "utf-8"));
  console.log(`Loaded ${entries.length} entries from ${DATASET_PATH}`);

  const supabase = getSupabaseAdmin();
  let succeeded = 0;
  let failed = 0;

  for (const [i, entry] of entries.entries()) {
    const content = buildContent(entry);
    const label = `[${i + 1}/${entries.length}] ${entry.swcId}`;

    try {
      const embedding = await embedText(content);

      if (embedding.vector.length !== provider.embeddingDimensions) {
        // The provider returned a width other than the one declared. Trusting
        // it would seed rows the retrieval side can never match.
        throw new Error(
          `expected ${provider.embeddingDimensions} dimensions, got ${embedding.vector.length}. ` +
            `Set ${provider.id.toUpperCase()}_EMBEDDING_DIMENSIONS to the real width.`
        );
      }

      const { error } = await supabase.from("contract_vulnerabilities").insert({
        content,
        embedding: embedding.vector,
        metadata: {
          vulnerabilityType: entry.category,
          swcId: entry.swcId,
          severity: entry.severity,
          // Stamped so a later reader can tell which model owns these vectors.
          embeddingProvider: embedding.providerId,
          embeddingModel: embedding.model,
          embeddingDimensions: embedding.dimensions,
        },
      });

      if (error) throw new Error(error.message);

      succeeded++;
      console.log(`${label} seeded — ${entry.category}`);
    } catch (err) {
      failed++;
      const message = (err as Error).message;
      console.error(`${label} FAILED: ${message}`);

      if (/expected \d+ dimensions/i.test(message)) {
        console.error(
          `\nThe table's vector width does not match ${provider.embeddingModel}.\n` +
            `Edit supabase/schema.sql to vector(${provider.embeddingDimensions}), re-run it, then re-seed.\n` +
            `Note this DROPS existing rows — they were embedded by a different model and are not reusable.`
        );
        process.exit(1);
      }
    }
  }

  console.log(`\nDone. ${succeeded} seeded, ${failed} failed.`);
  if (succeeded > 0) {
    console.log("Run `ANALYZE contract_vulnerabilities;` in Supabase to refresh index stats.");
  }
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
