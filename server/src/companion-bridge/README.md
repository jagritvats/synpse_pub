# Companion Bridge (Project AIRI ↔ Synapse)

A scalable, **feature-flagged, additive** bridge that lets a desktop companion
shell — primarily [Project AIRI](https://github.com/moeru-ai/airi)
(`@proj-airi/stage-tamagotchi`, Electron + Vue) — use **Synapse as its brain**:
the full 13-layer context prompt, persistent decaying memory, emotional state,
and the autonomous contemplative thinking loop.

The companion's intelligence **scales with whatever model Synapse is configured
to run**. The bridge never pins a model — every turn flows through
`EnhancedChatService` → `AIService` → `ModelService`, which picks the provider
(Google / OpenAI / Ollama / xAI) exactly as the web and Telegram surfaces do.

> This is a local-first, private surface for a desktop pet — **not** a web/Android
> client. The web↔Android platform-sync gate does **not** apply; the contract is
> documented here and in `docs/roadmap/phases/phase-12-airi-companion-bridge/`.

---

## Architecture

```
            ┌──────────────────────── Synapse cognition ────────────────────────┐
            │  EnhancedChatService.handleMessage()                               │
            │    → ContextService.buildSystemPromptForAI()  (13 layers, free)    │
            │    → AIService.generateResponse()  (model-agnostic via ModelService)│
            │    → setTimeout → CompanionThinkingService.processThinking()        │
            │         └─ emits "proactiveImpulse"  ◀── (new, additive seam)       │
            └────────────────────────────────────────────────────────────────────┘
                       ▲ runTurn()                         │ proactiveImpulse
                       │                                   ▼
                ┌──────┴───────────────  CompanionBridge (core)  ──────────────┐
                │  in:  userSpoke, sensorUpdate                                 │
                │  out: speakDelta, speak, setEmotion, action                   │
                └───────┬───────────────────────────────────┬──────────────────┘
            Transport   │                                    │   Transport
        ┌───────────────▼──────────┐            ┌────────────▼─────────────────┐
        │ Seam 1: OpenAI shim      │            │ Seam 2: AIRI brain peer       │
        │ (request-driven router)  │            │ (self-contained ws+superjson) │
        │ POST /v1/chat/completions│            │ in: input:text  out: output:* │
        │ + <|ACT|> emotion tokens │            │ + proactive push + emotion    │
        │ — BUILT & VERIFIED       │            │ — IMPLEMENTED & verified      │
        └──────────────────────────┘            └───────────────────────────────┘
```

- **Core** (`companion-bridge.ts`) is transport-agnostic. It speaks only in
  abstract `CompanionInboundEvent` / `CompanionOutboundEvent` (`types.ts`).
- **`Transport`** interface lets seams plug in without rewrites. The AIRI peer is
  a push-style transport; the OpenAI shim is request-driven (calls
  `runTurn()` directly per HTTP request, so it isn't registered as a Transport).

---

## Seam 1 — OpenAI-compatible provider shim (BUILT)

The "it's alive" milestone. AIRI's LLM calls go through `useProvidersStore` +
the `xsAI` library, which speaks the OpenAI request format against a **custom
base URL**. Point that base URL at Synapse and the avatar is driven by Synapse
cognition — **no AIRI code required** to test (works with curl / any OpenAI SDK).

### Endpoints (mounted at `/api/companion-bridge`)

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/v1/chat/completions` | One Synapse turn. Streaming + non-streaming. |
| `GET`  | `/v1/models` | Lists the virtual `synapse-companion` model. |
| `POST` | `/senses` | Ambient sensor ingress (active window / idle / screen text). |
| `GET`  | `/state/emotion` | Current companion emotion (diagnostics). |
| `GET`  | `/persona` | The companion's identity (name/appearance/personality). |
| `GET`  | `/v1/info` | Capabilities (vision, image-gen, emotions list…). |
| `GET`  | `/health` | Liveness. |

### Auth (local-first)

- **Loopback-only** by default (`COMPANION_BRIDGE_LOOPBACK_ONLY=true`): non-
  `127.0.0.1/::1` clients get `403`. This is how we stay "bound to localhost"
  while reusing the shared PORT=5000 server (enforced at the app layer, not a
  second listener).
- Optional static `COMPANION_BRIDGE_TOKEN`: presented as
  `Authorization: Bearer <token>` (which **doubles as the OpenAI API key** AIRI
  sends) or `x-api-key: <token>`. No JWT — this is a private, local surface.

### Identity resolution (external channel → Synapse userId)

Memory and companion-state are **user-scoped**, so any session for a userId
shares the same brain. Resolution priority:

1. `X-Synapse-User-Id` header — an existing Synapse userId.
2. `X-Synapse-Identity` header **or** the OpenAI `user` request field — find-or-
   create a Synapse user keyed by a deterministic email
   (`<slug>@companion.bridge.local`).
3. `COMPANION_BRIDGE_USER_ID` / `COMPANION_BRIDGE_USER_EMAIL` env.
4. `COMPANION_BRIDGE_DEFAULT_IDENTITY` (default `airi`) — the lone desktop pet.

Sessions use a dedicated `companion-<userId>` thread by default
(`COMPANION_BRIDGE_SESSION=dedicated`) so AIRI turns don't pollute the web
"Global" history — flip to `global` to share it.

### curl examples

```bash
# List models
curl -s http://127.0.0.1:5000/api/companion-bridge/v1/models \
  -H "Authorization: Bearer local-test-key"

# Non-streaming turn
curl -s http://127.0.0.1:5000/api/companion-bridge/v1/chat/completions \
  -H "Authorization: Bearer local-test-key" \
  -H "Content-Type: application/json" \
  -H "X-Synapse-Identity: my-desktop" \
  -d '{"model":"gpt-4o","messages":[{"role":"user","content":"hi"}]}'

# Streaming turn (OpenAI chat.completion.chunk deltas + [DONE])
curl -N http://127.0.0.1:5000/api/companion-bridge/v1/chat/completions \
  -H "Authorization: Bearer local-test-key" \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-4o","stream":true,"messages":[{"role":"user","content":"tell me a joke"}]}'

# Ambient senses ingress
curl -s http://127.0.0.1:5000/api/companion-bridge/senses \
  -H "Authorization: Bearer local-test-key" -H "Content-Type: application/json" \
  -d '{"user":"my-desktop","activeWindowTitle":"VS Code — bug.ts","idleSeconds":0}'
```

> **Note on history**: AIRI/xsAI sends the full `messages[]` each call, but
> Synapse maintains its own session history + 13-layer system prompt. The shim
> therefore uses only the **newest user message** as the turn; incoming `system`
> messages and history are intentionally ignored (Synapse owns cognition).

---

## Seam 2 — AIRI brain peer (IMPLEMENTED)

A WebSocket peer that joins AIRI's channel server (`@proj-airi/server-runtime`,
default `ws://localhost:6121/ws`) the same way AIRI's Discord/Telegram bots join
— but with the direction **reversed**: Synapse is the brain.

- Subscribes to `input:text` / `input:text:voice` → feeds `userSpoke` into the core.
- Emits the reply as `output:gen-ai:chat:message` + `output:gen-ai:chat:complete`,
  with the companion's emotion folded in as an `<|ACT|>` token (avatar emotes).
- Subscribes to the **`proactiveImpulse`** hook (CompanionThinkingService) and
  pushes unprompted `speak` events — this is where the contemplative loop becomes
  visible on the avatar (server→avatar push, which the provider seam can't do).

**Dependency decision**: `@proj-airi/server-sdk` is a pnpm-workspace package not
cleanly installable from npm, so we **reimplemented the wire protocol** in a
self-contained `transports/airi/airi-channel-client.ts` using `ws` + `superjson`
(the protocol's serializer). It does the full handshake
(`module:authenticate` → `module:announce` → ready), heartbeat
(`transport:connection:heartbeat` ping/pong ~15s), and reconnect-with-backoff —
transcribed from the cloned source and **verified against a mock channel server**
(handshake, inbound `input:text` dispatch, outbound `output:gen-ai:chat:*`). The
protocol _types_ are vendored in `transports/airi/airi-events.ts`. Enable with
`COMPANION_BRIDGE_AIRI_PEER_ENABLED=true` + `COMPANION_BRIDGE_AIRI_SERVER_URL`.

---

## Seam 3 — MCP (DOCUMENTED, not built)

AIRI ships `tauri-plugin-mcp` + an MCP REPL. Synapse could expose tools to AIRI
over MCP:

- `memory.search` / `memory.add` → `MemoryService` / `MemoryRetrievalService`
- `companion.getEmotion` / `companion.getState` → `CompanionStateService`
- `action.invoke` → `ActionManager` (already an action registry)

Cleanest home: a new `transports/mcp/` exposing an MCP server that wraps those
singletons. Deferred — not trivial enough to build inline.

---

## Emotion delivery (the "fun" — avatar actually emotes)

Confirmed from AIRI's source (`packages/pipelines-audio/src/llm-streaming-control`):
AIRI parses **`<|ACT {"emotion":...}|>`** control tokens out of the LLM's streamed
text — **provider-agnostic** — strips them from spoken/displayed text, and drives
the Live2D/VRM/Spine expression + motion. Supported emotions:
`happy, sad, angry, think, surprised, awkward, question, curious, neutral`
(intensity 0–1, optional `"motion"`).

`emotion-map.ts` maps Synapse's 10 `CompanionEmotion` → those values and builds
the token, e.g. `<|ACT {"emotion":{"name":"happy","intensity":0.8}}|>`.

- **Provider seam (Seam 1)**: the shim injects an ACT token at the **start** of
  the stream (companion's current mood, so it emotes _while_ speaking) and a
  **settle** token at the end if the reply shifted the mood. Non-streaming
  prepends one token. Synapse's model isn't prompted to emit these — we
  synthesize them from `CompanionState`, so emotion scales with Synapse's own
  emotional model.
- **Peer seam (Seam 2)**: the ACT token rides inside the `speak` content; a
  `setEmotion`-only event is sent as a content-only ACT token (nothing spoken).

Toggle with `COMPANION_BRIDGE_EMIT_EMOTION_MARKERS` (default `true`). Set it
`false` for **raw** (non-AIRI) OpenAI clients, which would otherwise see the
`<|ACT|>` token as literal text. `GET /state/emotion` exposes the raw emotion.

---

## Images — two-way (she sees you, she sends pictures)

- **Vision (she sees what you share)**: incoming OpenAI `image_url` parts on the
  newest user message are decoded (`data:` or `http(s)`), saved via
  `ImageStorageService`, and passed to `handleMessage` as attachments — Synapse
  routes them to its vision model. Toggle `COMPANION_BRIDGE_VISION_ENABLED`.
- **Generation (she sends selfies/art)**: when a turn produces `ai_generated`
  attachments (Synapse's `generate-image` action fires on intent, e.g. "draw
  me…", gated by the `imageGeneration` plan feature — bridge users are
  provisioned `max`), the shim appends them as markdown
  `![](http://host:5000/uploads/...?token=…)`. A per-user access token is minted
  so the overlay can fetch from the JWT-gated `/uploads`. Toggle
  `COMPANION_BRIDGE_IMAGE_PASSTHROUGH`; set `COMPANION_BRIDGE_PUBLIC_BASE_URL` to
  the reachable host. **Image model is Synapse-side** (`IMAGE_GEN_PROVIDER` =
  `forge`/local Stable Diffusion or `grok`/xAI) — see the customization guide.

## Senses

`POST /senses` (or a future peer event) accepts
`{ activeWindowTitle, idleSeconds, screenText?, extra? }`. The latest snapshot is
held per-user and woven as a compact `[ambient: …]` prefix into the next turn, so
it flows through the full ContextService + thinking pipeline.

AIRI-side capture is **not** implemented here (out of scope). It would be fed by
`tauri-plugin-rdev` (global input → idle/activity) and Electron `desktopCapturer`
(screen → optional OCR), POSTed to `/senses`.

---

## Config (env)

| Var | Default | Meaning |
|-----|---------|---------|
| `COMPANION_BRIDGE_ENABLED` | `false` | Master feature flag. |
| `COMPANION_BRIDGE_LOOPBACK_ONLY` | `true` | Reject non-loopback clients. |
| `COMPANION_BRIDGE_TOKEN` | `""` | Static token / OpenAI API key. |
| `COMPANION_BRIDGE_USER_ID` | `""` | Pin to an existing Synapse userId. |
| `COMPANION_BRIDGE_USER_EMAIL` | `""` | Find-or-create by this email. |
| `COMPANION_BRIDGE_DEFAULT_IDENTITY` | `airi` | Fallback identity. |
| `COMPANION_BRIDGE_PROVISION_PLAN` | `max` | Plan for auto-provisioned users. |
| `COMPANION_BRIDGE_SESSION` | `dedicated` | `dedicated` (`companion-<id>`) or `global`. |
| `COMPANION_BRIDGE_HONOR_MODEL` | `false` | Honor incoming `model` as override. |
| `COMPANION_BRIDGE_EMIT_EMOTION_MARKERS` | `true` | Inject `<|ACT|>` emotion tokens (set `false` for raw OpenAI clients). |
| `COMPANION_BRIDGE_VISION_ENABLED` | `true` | Companion sees incoming images. |
| `COMPANION_BRIDGE_IMAGE_PASSTHROUGH` | `true` | Companion sends generated images. |
| `COMPANION_BRIDGE_PUBLIC_BASE_URL` | `http://localhost:5000` | Host for image URLs. |
| `COMPANION_BRIDGE_AIRI_PEER_ENABLED` | `false` | Connect the Seam-2 peer. |
| `COMPANION_BRIDGE_AIRI_SERVER_URL` | `ws://localhost:6121/ws` | AIRI channel server. |
| `COMPANION_BRIDGE_AIRI_SERVER_TOKEN` | `""` | AIRI channel token. |
| `COMPANION_BRIDGE_AIRI_PEER_NAME` | `synapse-brain` | Peer name announced to AIRI. |

## Pointing AIRI at the bridge

In AIRI (`@proj-airi/stage-tamagotchi`) → Settings → Providers → add an
**OpenAI-compatible** provider:

- **Base URL**: `http://localhost:5000/api/companion-bridge/v1`
- **API key**: the value of `COMPANION_BRIDGE_TOKEN` (any non-empty string if
  unset)
- **Model**: `synapse-companion` (ignored by Synapse unless `HONOR_MODEL=true`)
