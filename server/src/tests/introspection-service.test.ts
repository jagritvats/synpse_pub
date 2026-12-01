/**
 * Unit test for IntrospectionService. All collaborators are mocked so this runs
 * without a database or live LLM. Verifies the plan → execute → synthesize loop,
 * the admin enabled-gate, and graceful degradation when one executor throws.
 */

// ── Mocks ────────────────────────────────────────────────────────────────

const mockGenerateAuxiliaryResponse = jest.fn();
const mockGetAppSettings = jest.fn();
const mockRetrieve = jest.fn();
const mockSearchArtifactsSemantic = jest.fn();
const mockGetUserSocialGraph = jest.fn();
const mockGetGraph = jest.fn();
const mockResolveNodeByLabel = jest.fn();
const mockRecordCreate = jest.fn();

jest.mock("../services/ai.service", () => ({
  aiService: { generateAuxiliaryResponse: mockGenerateAuxiliaryResponse },
}));

jest.mock("../services/admin.service", () => ({
  adminService: { getAppSettings: mockGetAppSettings },
}));

jest.mock("../services/memory-retrieval.service", () => ({
  memoryRetrievalService: { retrieve: mockRetrieve },
}));

jest.mock("../services/artifact.service", () => ({
  artifactService: { searchArtifactsSemantic: mockSearchArtifactsSemantic },
}));

jest.mock("../services/social-graph.service", () => ({
  socialGraphService: { getUserSocialGraph: mockGetUserSocialGraph },
}));

jest.mock("../services/knowledge-graph.service", () => ({
  knowledgeGraphService: {
    getGraph: mockGetGraph,
    resolveNodeByLabel: mockResolveNodeByLabel,
  },
}));

jest.mock("../models/knowledge-node.model", () => ({
  KnowledgeNodeType: {
    PERSON: "person",
    CONCEPT: "concept",
    IDEA: "idea",
    JOURNAL: "journal",
    TOPIC: "topic",
  },
}));

jest.mock("../models/memory-v2.model", () => ({
  MemoryV2: {
    find: jest.fn(() => ({
      sort: () => ({ limit: () => ({ lean: async () => [] }) }),
    })),
  },
}));

jest.mock("../models/introspection-record.model", () => ({
  __esModule: true,
  default: { create: mockRecordCreate },
  IntrospectionRecord: { create: mockRecordCreate },
}));

import { introspectionService } from "../services/introspection.service";

const ENABLED_SETTINGS = {
  introspection: {
    enabled: true,
    thinkingTriggerEnabled: true,
    thinkingTriggerEveryNCycles: 5,
    maxSubQueries: 6,
    perDimensionLimit: 8,
  },
};

function planResponse(queries: any[]) {
  return { text: JSON.stringify({ queries }) };
}

function synthesisResponse(summary: string) {
  return {
    text: JSON.stringify({
      summary,
      keyFindings: ["finding A", "finding B"],
      relevantIds: [],
      confidence: 0.7,
    }),
  };
}

describe("IntrospectionService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAppSettings.mockResolvedValue(ENABLED_SETTINGS);
    mockRetrieve.mockResolvedValue([
      {
        memory: { _id: "m1", text: "User loves hiking", importance: 7 },
        score: 0.9,
        signals: {},
      },
    ]);
    mockSearchArtifactsSemantic.mockResolvedValue([]);
    mockGetUserSocialGraph.mockResolvedValue([]);
    mockGetGraph.mockResolvedValue({ nodes: [], edges: [] });
    mockResolveNodeByLabel.mockResolvedValue(null);
    mockRecordCreate.mockResolvedValue({ _id: "rec1" });
  });

  it("runs plan → execute → synthesize and persists a record", async () => {
    mockGenerateAuxiliaryResponse
      .mockResolvedValueOnce(planResponse([{ dimension: "memory", query: "hobbies" }]))
      .mockResolvedValueOnce(synthesisResponse("I know the user enjoys hiking."));

    const result = await introspectionService.run("u1", {
      purpose: "what hobbies does the user have",
      trigger: "ai",
    });

    // Planned + executed the memory dimension.
    expect(mockRetrieve).toHaveBeenCalledWith(
      "u1",
      "hobbies",
      expect.any(Object),
      expect.objectContaining({ limit: 8 })
    );
    expect(result.dimensions).toHaveLength(1);
    expect(result.dimensions[0].dimension).toBe("memory");
    expect(result.dimensions[0].count).toBe(1);

    // Synthesized.
    expect(result.summary).toBe("I know the user enjoys hiking.");
    expect(result.keyFindings).toEqual(["finding A", "finding B"]);
    expect(result.relevantMemoryIds).toContain("m1");

    // Persisted.
    expect(mockRecordCreate).toHaveBeenCalledTimes(1);
    expect(result.recordId).toBe("rec1");
  });

  it("short-circuits when introspection is disabled in admin settings", async () => {
    mockGetAppSettings.mockResolvedValue({
      introspection: { ...ENABLED_SETTINGS.introspection, enabled: false },
    });

    const result = await introspectionService.run("u1", {
      purpose: "anything",
      trigger: "thinking",
    });

    expect(result.summary).toBe("");
    expect(result.dimensions).toHaveLength(0);
    expect(mockGenerateAuxiliaryResponse).not.toHaveBeenCalled();
    expect(mockRetrieve).not.toHaveBeenCalled();
  });

  it("ignores the enabled-gate for admin dry-runs (ignoreEnabled + persist:false)", async () => {
    mockGetAppSettings.mockResolvedValue({
      introspection: { ...ENABLED_SETTINGS.introspection, enabled: false },
    });
    mockGenerateAuxiliaryResponse
      .mockResolvedValueOnce(planResponse([{ dimension: "memory", query: "x" }]))
      .mockResolvedValueOnce(synthesisResponse("recalled."));

    const result = await introspectionService.run(
      "u1",
      { purpose: "admin probe", trigger: "admin" },
      {},
      { persist: false, ignoreEnabled: true }
    );

    expect(result.summary).toBe("recalled.");
    expect(mockRecordCreate).not.toHaveBeenCalled();
  });

  it("falls back to a broad memory query when planning yields nothing", async () => {
    mockGenerateAuxiliaryResponse
      .mockResolvedValueOnce({ text: "not json at all" })
      .mockResolvedValueOnce(synthesisResponse("fallback recall."));

    const result = await introspectionService.run("u1", {
      purpose: "deep question",
      trigger: "ai",
    });

    expect(mockRetrieve).toHaveBeenCalledWith(
      "u1",
      "deep question",
      expect.any(Object),
      expect.any(Object)
    );
    expect(result.plan[0].dimension).toBe("memory");
  });

  it("survives a failing dimension executor (Promise.allSettled)", async () => {
    mockGenerateAuxiliaryResponse
      .mockResolvedValueOnce(
        planResponse([
          { dimension: "memory", query: "ok" },
          { dimension: "journals", query: "boom" },
        ])
      )
      .mockResolvedValueOnce(synthesisResponse("partial recall."));
    mockSearchArtifactsSemantic.mockRejectedValue(new Error("vector down"));

    const result = await introspectionService.run("u1", {
      purpose: "mixed",
      trigger: "ai",
    });

    const journals = result.dimensions.find((d) => d.dimension === "journals");
    const memory = result.dimensions.find((d) => d.dimension === "memory");
    expect(memory?.count).toBe(1);
    expect(journals?.error).toContain("vector down");
    expect(result.summary).toBe("partial recall.");
  });

  it("requires a purpose", async () => {
    await expect(
      introspectionService.run("u1", { purpose: "   ", trigger: "ai" })
    ).rejects.toThrow(/purpose/i);
  });
});
