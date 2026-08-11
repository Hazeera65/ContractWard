import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * RAG retrieval must NEVER throw: it is one input to the reasoning stage, not
 * a hard dependency. An unseeded knowledge base, a missing key, or a Supabase
 * outage has to degrade to "no precedents" so the deterministic detectors and
 * the model still produce an answer.
 */
describe("retrieveSimilarVulnerabilities", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.GEMINI_API_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  it("returns [] instead of throwing when no providers are configured", async () => {
    const { retrieveSimilarVulnerabilities } = await import("@/lib/rag");
    await expect(retrieveSimilarVulnerabilities("contract A {}")).resolves.toEqual([]);
  });

  it("returns [] when the embedding call fails", async () => {
    vi.doMock("@/lib/ai", () => ({
      embedText: vi.fn().mockRejectedValue(new Error("quota exceeded")),
    }));

    const { retrieveSimilarVulnerabilities } = await import("@/lib/rag");
    await expect(retrieveSimilarVulnerabilities("contract A {}")).resolves.toEqual([]);
  });

  it("returns [] when Supabase reports an error", async () => {
    vi.doMock("@/lib/ai", () => ({
      embedText: vi.fn().mockResolvedValue({ vector: [0.1, 0.2], providerId: "gemini", model: "text-embedding-004", dimensions: 768 }),
    }));
    vi.doMock("@/lib/supabase", () => ({
      getSupabaseAdmin: () => ({
        rpc: vi.fn().mockResolvedValue({ data: null, error: { message: "relation does not exist" } }),
      }),
    }));

    const { retrieveSimilarVulnerabilities } = await import("@/lib/rag");
    await expect(retrieveSimilarVulnerabilities("contract A {}")).resolves.toEqual([]);
  });

  it("maps returned rows into RetrievedVulnerability shape", async () => {
    vi.doMock("@/lib/ai", () => ({
      embedText: vi.fn().mockResolvedValue({ vector: [0.1, 0.2], providerId: "gemini", model: "text-embedding-004", dimensions: 768 }),
    }));
    vi.doMock("@/lib/supabase", () => ({
      getSupabaseAdmin: () => ({
        rpc: vi.fn().mockResolvedValue({
          data: [
            {
              id: "row-1",
              content: "Reentrancy description",
              metadata: { vulnerabilityType: "Reentrancy", swcId: "SWC-107" },
              similarity: 0.91,
            },
          ],
          error: null,
        }),
      }),
    }));

    const { retrieveSimilarVulnerabilities } = await import("@/lib/rag");
    const result = await retrieveSimilarVulnerabilities("contract A {}");

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("row-1");
    expect(result[0].similarity).toBe(0.91);
    expect(result[0].metadata.swcId).toBe("SWC-107");
  });

  it("tolerates rows with missing metadata", async () => {
    vi.doMock("@/lib/ai", () => ({
      embedText: vi.fn().mockResolvedValue({ vector: [0.1], providerId: "gemini", model: "text-embedding-004", dimensions: 768 }),
    }));
    vi.doMock("@/lib/supabase", () => ({
      getSupabaseAdmin: () => ({
        rpc: vi.fn().mockResolvedValue({
          data: [{ id: "x", content: "c", metadata: null, similarity: 0.8 }],
          error: null,
        }),
      }),
    }));

    const { retrieveSimilarVulnerabilities } = await import("@/lib/rag");
    const result = await retrieveSimilarVulnerabilities("contract A {}");
    expect(result[0].metadata).toEqual({});
  });

  it("passes the requested match count through to the RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    vi.doMock("@/lib/ai", () => ({
      embedText: vi.fn().mockResolvedValue({ vector: [0.1], providerId: "gemini", model: "text-embedding-004", dimensions: 768 }),
    }));
    vi.doMock("@/lib/supabase", () => ({ getSupabaseAdmin: () => ({ rpc }) }));

    const { retrieveSimilarVulnerabilities } = await import("@/lib/rag");
    await retrieveSimilarVulnerabilities("contract A {}", 3);

    expect(rpc).toHaveBeenCalledWith(
      "match_vulnerabilities",
      expect.objectContaining({ match_count: 3 })
    );
  });
});
