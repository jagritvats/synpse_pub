<div align="center">
  <img src="./public/icons/icon-192x192.png" alt="Synpse Logo" width="88" height="88" />
  <h1>Synpse</h1>
  <p><strong>Async AI Companion &amp; Cognitive Agent Runtime</strong></p>
  <p>
    Persistent multi-tier memory &middot; Dual-provider resilient embeddings &middot; 6-signal semantic retrieval with spreading activation &middot; Sleep-like background consolidation &middot; Multi-channel continuity across Web, Android (500+ installs), Telegram &amp; Desktop Companion Bridge
  </p>
</div>

---

## Overview

**Synpse** (home of **Synapy**) is an asynchronous AI companion runtime designed for long-horizon continuity rather than stateless chat turns. Every conversation turn runs a latency-sensitive response pipeline while offloading cognition — memory encoding, multi-hop graph enrichment, psychological analysis, strategy updates, scheduled reflections, and sleep-like memory consolidation — to an asynchronous background loop.

This public repository contains the **Next.js 14 Web Frontend (`src/`)**, the **Express + TypeScript Backend (`server/`)**, the **Embedding & Cognitive Memory Engine**, the **Dual-Mode Event Bus (Kafka KRaft / In-Process Sync)**, and the **Local-First Desktop Companion Bridge**.

---

## System Architecture

Synpse separates the **synchronous response hot path** (bounded latency, streaming SSE, fail-fast embedding circuit breaker) from the **asynchronous cognitive loop** (Kafka topics + DLQs or in-process sync mode, background thinking, memory consolidation, and proactive outreach).

```mermaid
flowchart TD
    subgraph Channels["Multi-Channel Ingress"]
        Web["Web App & PWA<br/>(Next.js 14 + SSE)"]
        Mobile["Android Client<br/>(500+ Installs)"]
        TG["Telegram Bot<br/>(Proactive & Inbound)"]
        Bridge["Desktop Companion Bridge<br/>(OpenAI Shim + WS Peer)"]
    end

    subgraph HotPath["Synchronous Request Path (Latency-Bounded)"]
        Chat["EnhancedChatService<br/>(Session + Stream + Action Hooks)"]
        Ctx["13-Layer ContextService<br/>(Persona, State, Goals, Activities)"]
        Ret["MemoryRetrievalService<br/>(6-Signal Scoring + Spreading Activation)"]
        Emb["EmbeddingService<br/>(Gemini 3072d / Ollama nomic-embed-text<br/>LRU Cache + 4s Timeout + Circuit Breaker)"]
        LLM["AIService / ModelService<br/>(Gemini, OpenAI, xAI, Ollama)"]
        Trace["AiSessionTraceService<br/>(Turn-Level Chronological Telemetry)"]
    end

    subgraph AsyncBus["Async Event Bus (Kafka KRaft w/ 15 Topics + DLQs | Sync Fallback)"]
        Bus["IEventBus<br/>(KAFKA_ENABLED=true|false)"]
    end

    subgraph CognitiveLoop["Asynchronous Background Cognitive Loop"]
        Think["CompanionThinkingService<br/>(Psychology, Strategy, Emotion, 3-Tier Goals)"]
        Encode["MemoryEncoderService<br/>(Shallow / Moderate / Deep Encoding)"]
        Intro["IntrospectionService<br/>(Sub-Agentic Plan -> Multi-Store Sweep -> Synthesize)"]
        Consol["MemoryConsolidationService<br/>(4h Sleep Cycle: Promote, Merge, Reconsolidate,<br/>Distill, Decay, Auto-Crystallize, Patterns)"]
        Graphs["KnowledgeGraph & SocialGraph<br/>(Concept/Person Extraction & Vector Indexing)"]
        Jobs["Scheduled & Proactive Jobs<br/>(Telegram Scheduler, Auto-Journals, Win-Back)"]
    end

    subgraph Storage["Persistence & Vector Store"]
        Mongo["MongoDB + VectorDocument Store<br/>(MemoryV2, Associations, Graphs, Traces)"]
    end

    Web & Mobile & TG & Bridge --> Chat
    Chat --> Ctx
    Ctx --> Ret
    Ret --> Emb
    Ret --> Mongo
    Ctx --> LLM
    LLM -->|Stream Tokens + Deferred Action Deltas| Chat
    Chat --> Trace
    Trace --> Mongo

    Chat -->|Emit CHAT_RESPONSE_COMPLETED| Bus
    Bus --> Think
    Bus --> Encode
    Bus --> Graphs
    Bus --> Jobs

    Think -->|Open Questions| Intro
    Intro --> Ret
    Intro --> Graphs
    Encode --> Emb
    Encode --> Mongo
    Consol --> Emb
    Consol --> Mongo
    Jobs --> TG
    Jobs --> Web
```

---

## Embeddings & Cognitive Memory Architecture

For reviewers inspecting the core retrieval, embeddings, and memory subsystems, jump directly to these files:

### 1. Fail-Fast Dual-Provider Embeddings
- **[`server/src/services/embedding.service.ts`](server/src/services/embedding.service.ts)** — Supports cloud (`gemini-embedding-001`, 3072-dim) and local-first/fallback Ollama (`nomic-embed-text`), with:
  - **In-memory LRU cache** (500 entries, MD5-keyed) + cache-aware batch embedding (`embedTexts`)
  - **Hard per-call timeouts** (`EMBEDDING_TIMEOUT_MS=4000`, `maxRetries: 0`) so quota/429 failures never stall the chat critical path
  - **Half-open circuit breaker** (`EMBEDDING_CB_THRESHOLD`, `EMBEDDING_CB_COOLDOWN_MS`) that trips on consecutive cloud errors and probes recovery automatically
- **[`server/src/services/mongo-vector-db.service.ts`](server/src/services/mongo-vector-db.service.ts)** — Stores `VectorDocument` embeddings with dimension/provider metadata, cosine similarity search over bounded candidate pools, and automatic keyword-matching fallback when embeddings are unavailable.
- **[`server/src/scripts/migrate-embeddings.ts`](server/src/scripts/migrate-embeddings.ts)** — CLI backfill/migration utility for re-embedding documents across provider/model upgrades.

### 2. Depth-of-Processing Encoding & 6-Signal Retrieval
- **[`server/src/services/memory-encoder.service.ts`](server/src/services/memory-encoder.service.ts)** — Classifies every interaction into three encoding depths (*Shallow* buffer, *Moderate* episodic/emotional, *Deep* semantic facts/reflections), attaching emotional valence tags and episodic context.
- **[`server/src/services/memory-retrieval.service.ts`](server/src/services/memory-retrieval.service.ts)** — Ranks candidate memories across **6 weighted cognitive signals**:
  1. `semantic` (0.35) — vector cosine similarity
  2. `recency` (0.15) — exponential temporal decay
  3. `importance` (0.15) — base strength & emotional salience
  4. `associative` (0.15) — multi-hop **spreading activation** over [`MemoryAssociation`](server/src/models/memory-association.model.ts) edges
  5. `moodCongruence` (0.10) — emotional valence alignment with current companion state
  6. `contextMatch` (0.10) — local time-of-day, active activity, and folder scoping

### 3. Sleep-Like Background Consolidation & Sub-Agentic Introspection
- **[`server/src/services/memory-consolidation.service.ts`](server/src/services/memory-consolidation.service.ts)** — Periodic 4-hour background cycle that promotes working buffers, merges semantically redundant memories (`>0.85`), reconsolidates dense clusters (`>0.80`), distills episodic clusters into semantic facts, builds associative graph edges, decays/forgets low-activation items, auto-crystallizes core memories, extracts procedural interaction patterns, and automatically pauses for inactive users. Includes a read-only `previewForUser` planner for non-destructive admin dry-runs.
- **[`server/src/services/introspection.service.ts`](server/src/services/introspection.service.ts)** — On-demand sub-agentic memory loop (**Plan LLM → Parallel Multi-Store Execute → Synthesize LLM**) sweeping across 6 dimensions (`memory`, `concepts`, `people`, `places`, `time`, `journals`), triggerable by the AI via `introspect_memory` or automatically by the thinking loop.
- **[`server/src/services/knowledge-graph.service.ts`](server/src/services/knowledge-graph.service.ts)** & **[`server/src/services/social-graph.service.ts`](server/src/services/social-graph.service.ts)** — Extracts concepts, ideas, topics, and people mentioned in conversation, indexing nodes into the vector store and projecting edges for UI exploration.

---

## Async Event Runtime, Observability & Key Code Paths

| Subsystem | Key Files | What It Does |
|---|---|---|
| **Chat & 13-Layer Prompting** | [`enhanced-chat.service.ts`](server/src/services/enhanced-chat.service.ts), [`context.service.ts`](server/src/services/context.service.ts), [`ai.service.ts`](server/src/services/ai.service.ts) | Orchestrates session state, SSE token streaming, deferred post-response actions, and 13-layer system prompt assembly. |
| **Dual-Mode Event Bus** | [`server/src/events/`](server/src/events) (`topics.ts`, `kafka-event-bus.ts`, `sync-event-bus.ts`) | 15 domain Kafka topics (`synapse.*`) with automatic DLQs (`synapse.dlq.*`) and a zero-infra in-process fallback (`KAFKA_ENABLED=false`). |
| **Background Thinking** | [`companion-thinking.service.ts`](server/src/services/companion-thinking.service.ts), [`companion-state.service.ts`](server/src/services/companion-state.service.ts) | Post-turn autonomous analysis updating companion emotions, thought loops, 3-tier goals, and interaction strategy. |
| **AI Session Inspector** | [`ai-session-trace.service.ts`](server/src/services/ai-session-trace.service.ts), [`src/app/admin/ai-sessions/page.tsx`](src/app/admin/ai-sessions/page.tsx) | Full turn-level chronological timeline tracing prompt layers, retrieval hits, LLM latency/tokens, and async job execution. |
| **Extraction Dry-Run Lab** | [`dry-run.service.ts`](server/src/services/dry-run.service.ts), [`src/app/admin/ai-extraction/page.tsx`](src/app/admin/ai-extraction/page.tsx) | Non-destructive admin workbench to preview memory consolidation, knowledge graph extraction, and introspection plans before mutating state. |
| **Desktop Companion Bridge** | [`server/src/companion-bridge/`](server/src/companion-bridge) | Local-first, loopback-gated OpenAI-compatible `/v1` shim + WebSocket peer transport with vision, image passthrough, and emotion markers. |
| **Telegram & Journaling** | [`server/src/services/telegram/`](server/src/services/telegram), [`journal-generation.service.ts`](server/src/services/journal-generation.service.ts) | Multi-channel Telegram bot with scheduled proactive outreach, plus automated reflection journals and voice-note artifacts. |
| **Web Frontend & Graphs** | [`src/app/chat/page.tsx`](src/app/chat/page.tsx), [`src/app/journal/page.tsx`](src/app/journal/page.tsx), [`src/components/settings/`](src/components/settings) | Next.js 14 App Router PWA with offline queue/cache (`IndexedDB` + Serwist), Memory Timeline, Knowledge Graph, Social Graph, and Admin Suite. |

---

## Repository Structure

```text
.
├── src/                      # Next.js 14 App Router web app & PWA (TypeScript, Tailwind, Shadcn UI)
│   ├── app/                  # Chat, Journal, Social, Onboarding, Settings, Admin Inspector & Dry-Run
│   ├── components/           # Modular UI, admin trace viewers, graph views, PWA offline indicators
│   ├── hooks/                # Online status, push notifications, toasts
│   └── lib/                  # Typed API clients, IndexedDB offline cache/queue, SSE streaming
├── public/                   # PWA manifest, service worker, icons
├── server/                   # Express 4 + TypeScript backend
│   ├── src/
│   │   ├── companion-bridge/ # Local-first OpenAI-compatible shim & WS peer transport
│   │   ├── controllers/      # REST & SSE controllers (chat, memory, graphs, artifacts, admin)
│   │   ├── events/           # Kafka KRaft event bus, sync fallback bus, topic & schema definitions
│   │   ├── models/           # Mongoose schemas (MemoryV2, VectorDocument, Graphs, Traces, Plans)
│   │   ├── routes/           # Express API routing
│   │   ├── scripts/          # Kafka topic provisioning & embedding/memory migration scripts
│   │   ├── services/         # 50+ domain services (embeddings, retrieval, consolidation, thinking)
│   │   └── tests/            # Jest unit test suite
│   ├── scripts/              # Optional local image-generation bridge
│   └── .env.example          # Complete documented backend configuration template
├── docker-compose.yml        # Optional local Apache Kafka (KRaft) + Kafka UI stack
├── Dockerfile.frontend       # Standalone Next.js container build
├── server/Dockerfile         # Backend container build
└── .env.example              # Frontend public environment template
```

---

## Local Setup

### Prerequisites

- **Node.js** v18+ (v20 recommended)
- **MongoDB** (local instance or MongoDB Atlas)
- At least one AI provider key (**Google Gemini**, **OpenAI**, **xAI**) or a local **Ollama** instance
- *(Optional)* **Docker** if enabling Kafka (`KAFKA_ENABLED=true`) via `docker-compose.yml`

### 1. Install Dependencies

```bash
# Frontend (root)
npm install

# Backend
cd server && npm install
```

### 2. Configure Environment Variables

Copy the example templates and fill in your credentials (never commit `.env` files):

```bash
cp .env.example .env.local
cp server/.env.example server/.env
```

Minimum required backend variables in `server/.env`:
- `PORT=5000`
- `MONGODB_URI=mongodb://localhost:27017/synapse`
- `JWT_SECRET=YOUR_JWT_SECRET_HERE`
- `GOOGLE_API_KEY=YOUR_GOOGLE_API_KEY_HERE` (or `OPENAI_API_KEY` / `XAI_API_KEY` / local `OLLAMA_BASE_URL`)

For local-first embeddings with Ollama (zero cloud embedding latency):
```env
EMBEDDING_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434
DISABLE_OLLAMA=false
```

See [`.env.example`](.env.example) and [`server/.env.example`](server/.env.example) for all options (embedding circuit breaker tuning, Kafka, Telegram bot, Web Push VAPID, Companion Bridge, and email).

### 3. (Optional) Start Kafka in KRaft Mode

By default `KAFKA_ENABLED=false` runs all async events through the in-process `SyncEventBus`. To run with Kafka:

```bash
docker compose up -d
# Set KAFKA_ENABLED=true in server/.env, then provision topics:
cd server && npx ts-node src/scripts/kafka-setup.ts
```

### 4. Run Development Servers

```bash
# Terminal 1 — Backend API (http://localhost:5000)
cd server && npm run dev

# Terminal 2 — Web Frontend (http://localhost:3000)
npm run dev
```

### 5. Typecheck & Tests

```bash
# Backend typecheck & unit tests
cd server && npx tsc --noEmit && npm test

# Frontend typecheck
npx tsc --noEmit
```
