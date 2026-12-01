# Seam 2 — AIRI brain peer (transport)

Status: **IMPLEMENTED & verified** against a mock channel server. Goes live the
moment a real AIRI `@proj-airi/server-runtime` is reachable and
`COMPANION_BRIDGE_AIRI_PEER_ENABLED=true`.

## What this is

A `Transport` that connects to AIRI's channel server
(`@proj-airi/server-runtime`, default `ws://localhost:6121/ws`) as a peer —
exactly how AIRI's Discord/Telegram/Minecraft bots join. The difference:
**Synapse is the brain**, so the data flow is reversed.

```
user speaks to avatar ──input:text──▶ AiriPeerTransport ──userSpoke──▶ CompanionBridge.runTurn()
companion reply  ◀──output:gen-ai:chat:message/complete── AiriPeerTransport ◀─ speak  (+ <|ACT|> emotion)
proactive thought ◀──output:gen-ai:chat:message────────── AiriPeerTransport ◀─ speak{proactive}
```

## Files

- `airi-channel-client.ts` — **self-contained** WS client (`ws` + `superjson`).
  Implements the real protocol: handshake (`module:authenticate` →
  `module:announce` → `module:announced`/ready), heartbeat
  (`transport:connection:heartbeat` ping/pong ~15s), reconnect with backoff,
  superjson framing. No dependency on `@proj-airi/server-sdk`.
- `airi-peer.transport.ts` — the `Transport`: subscribes `input:text` /
  `input:text:voice` → `userSpoke`; emits `speak` as
  `output:gen-ai:chat:message`/`:complete` with the emotion `<|ACT|>` token.
- `airi-events.ts` — vendored protocol **types** (types only), transcribed from
  `external/airi/packages/{plugin-protocol,server-sdk}`.

## Why a reimplemented client (not their SDK)

`@proj-airi/server-sdk` / `@proj-airi/server-shared` are pnpm-workspace packages
not cleanly installable from npm. Rather than vendor their full runtime (eventa,
superjson wrappers, injeca, …) we reimplemented just the wire protocol — small,
auditable, and dependency-light (`ws` + `superjson` are standard). Wire format
confirmed from the cloned source:

- serialization: `superjson.stringify`/`parse` (`server-sdk/src/client.ts:275,631`)
- handshake order + envelope `{type,data,metadata:{source,event:{id}}}`
  (`client.ts` connect logic; `plugin-protocol` ModuleIdentity)
- heartbeat enum + message (`plugin-protocol/.../events.ts`)

## Verification

`AiriChannelClient` was driven against a mock `ws` server that mimics AIRI's
handshake: connect → `module:authenticated` → our `module:announce` →
`module:announced` → **ready**, then inbound `input:text` dispatched to the
handler and outbound `output:gen-ai:chat:message`/`:complete` (carrying the
`<|ACT {"emotion":...}|>` token) received server-side. All checks pass.

## Remaining (real-AIRI hardening, optional)

- Confirm `AssistantMessage.content` string vs parts-array against the live
  stage (we send string; AIRI's xsai path accepts string).
- Optional: map `speakDelta` to incremental `output:gen-ai:chat:message` if a
  future stage consumes partials.
- Optional: `module:configure` handshake fields so AIRI's UI can configure the
  peer (name/url) instead of env.
