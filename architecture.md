# Wassap System Architecture (`architecture.md`)

## Diary Studio (v2.0.0 Phase 4, 20 December 2026)
The app version stays `1.9.9.9`; only a `v1.9.9.9 · Phase 4` Updates card was added.
- **Chunks**: `DiaryStudioModal` (Shelf, notebook, composer, Voice Book, exports), `DiarySaveFromChatModal` (chat bridge) and `UpdatesAndGuidePanel` are lazy; the diary CSS ships in its own file. The main bundle stays under 600 kB.
- **Data and compatibility**: entries are still `MemoryBubble`s on `Chat.memories`, with new optional fields (type, mood, photos, audio pins, highlights, capsule, narration meta). Notebook settings are `Chat.diaryNotebookMeta`, carried by persona backups and validated in `utils/personaBackup.ts`. Media sits in the existing IndexedDB store under `diary-*` keys (`diary-narration-<id>` for Voice Books); reader prefs are localStorage `wassap_diary_prefs`. No existing key or format changed.
- **History**: the studio joins App's Back handling (Notebook → Shelf → close); hardware Back closes sheets first.
- **Import/export**: legacy 7-key memory JSON and V2 envelope; `.zip` bundle (`manifest.json`, `memories-legacy.json`, media, optional `keepsake.html`) read by `parseZipArchive`; Word `.docx`, single-file offline HTML (strict CSP, no user data in script) and a printed A4 album.
- **Voice Book**: `utils/diaryAudio.ts` prepares and splits text, `synthesizeDiaryChunkTTS` in `services/geminiService.ts` reuses the voice-note TTS path for both Built-in Cloud and Custom API key, and parts are joined into one 24 kHz WAV with timing data for read-along.
- **Endpoints**: none added; `api/` stays at 12 files.
- **Privacy lock limits**: the PIN is salted and hashed, but entries are not encrypted; anyone with device storage access can read them. Sealed capsule text is kept out of the page, search and snippets, but is in storage.
## Release 1.9.9.9 (4 December 2026)

Package/lockfile, document/PWA titles, manifest, metadata and the newest Updates entry identify `1.9.9.9`. Shell cache `wassap-shell-v28` installs refreshed assets while keeping app identity, storage, 12-function Vercel Hobby compliance, and member access intact:
- **Rolling 2-Day Session Memory**: `utils/sessionMemory.ts` maintains per-chat `SessionMemoryState` (`todayDate`, `todayTimeline`, `currentLocation`, `currentCompany`, `pendingTransition`, `yesterdayDate`, `yesterdaySummary`) strictly bounded to 2 days, resetting on Clear Chat, prioritizing User/`[EVENT]` cues → Persona cues → History with a 2-stage `pendingTransition` location verdict (requiring arrival confirmation or 3 unopposed turns). Background extraction piggybacks on `/api/gemini/diary` (`kind: 'session-memory'`) and Studio `gemini-3.8-flash` (`thinkingLevel: 'minimal'`, `maxOutputTokens: 240`) only on scene cues, pending transitions, 8-message deltas, or day rollover, with an optional Local-Only zero-AI mode. `SettingsPopover.tsx` hosts the global ON/OFF switch + cost mode; `ProfilePanel.tsx` exposes `components/SessionMemoryEditor.tsx` inside its own `Sentience: Session Memory (2-Day)` section (separate from Memory Bubbles) with `userEditedAt`/`userEditedAfterMessageId` authoritative guardrails.
- **Recent Turn Retry & Permanent Failure Deletion**: `utils/retryTurn.ts` + `utils/offlineQueue.ts:requeueTurnForRetry` enable regenerating trailing AI turns or editing+retrying recent/failed user turns with optional hints from the selection bar. `removeOfflineMessages` atomically clears `pending_outbox` and `synced_background` so deleted failed messages are not resurrected by `flushOfflineQueue`.
- **Google Account Auth & Persistent Firestore Sync**: `services/firebaseAccount.ts` integrates Firebase Authentication (Google Sign-In / Create Account / Sign Out) and Cloud Firestore (`gen-lang-client-0100408368` dedicated `wassap` database, `asia-southeast1`) inside lazy-loaded `UserProfilePanel.tsx`. Server-side passkey validation (`CLOUD_ACCOUNT_PASSKEY` / `wassap_cloud_pass` `HttpOnly` cookie on `/api/gemini/backup?action=account-session|unlock-account|lock-account|authorize-create`) keeps passkeys and Firebase Web config off static client bundles while minting per-UID `enrollmentProof` hashes verified by `authorize-create` (using Google JWKS RS256 ID token verification) and enforced by Firestore Security Rules on `accounts/{uid}`. Backups sanitize busy runtime statuses and chunk UTF-8 payloads (`<= 450 KB` per chunk doc under `sync/primary/chunks` and `slots/{slotId}/chunks`) to support multi-megabyte exports without hitting Firestore's 1 MiB document cap or Vercel's 12-function limit, and replace ephemeral `/tmp` backups safely with explicit overwrite/restore confirmations.
- **Presence & Audio**: `isPersonaPresent` treats `'online'`, `'typing...'`, and `'recording audio...'` as active presence for instant read and zero-delay dispatch across both presence modes; startup clears persisted busy/online statuses; `setChatStatus` updates `chatsRef.current` synchronously. `utils/audio.ts:createVoiceNoteRecorder` isolates voice notes from call audio sessions, supports mic `deviceId` selection, and mixes `getDisplayMedia` system/tab audio on supported desktop browsers.

## Release 1.9.9.5 (22 October 2026)

Package/lockfile, document/PWA titles, manifest, metadata and the newest Updates entry identify 1.9.9.5. Shell cache v27 installs its assets while retaining the previous shell for existing tabs; app identity, browser storage, queued data and member access remain compatible. See release-1.9.9.5.md for verification and the remaining build-tool advisory. Historical version/cache numbers below describe their original changes.

## Manual failed-turn recovery (22 October 2026)

Message.deliveryGroupId is an optional additive boundary for the original prompt/stack. The existing pending_outbox retains failed records using message.status=failed; pendingDeliveryTurn excludes these until setPendingDeliveryStatus resets the selected batch and retry budget. beginPendingAttempt returns its captured IDs/deadline; deliveryHistory ends at those prompts and excludes unrelated failed input. Unstacked sends serialize per chat. Successful persistence/receipt recovery acknowledges only captured IDs or their explicit group, never every earlier user message. An interrupted status save restores failed inputs from the outbox, including missing bubbles.

Foreground single/group/automated generation opts into throwing on unavailable replies while retaining bounded provider retries. Local and standalone Cloud handlers return errors instead of successful glitch text. Failed photo requests use the same original-message retry path. Notification workers park exhausted inputs, persist a failed-input exchange without a persona reply, and show system retry copy; reconciliation ignores stale failed snapshots after a retry/success. Read actions cannot overwrite failed/pending outgoing state. Worker shell v26 and the release smoke expectation match. Existing IndexedDB versions/stores, passkey and provider credentials remain unchanged.

## Fragment delivery pacing (20 October 2026)

App.tsx shares a length-based fragmentTypingDelay across single, group and automated text delivery: subsequent fragments type for 2350–3750 ms after a 150–250 ms inter-bubble beat, totaling 2.5–4 seconds. Existing first-fragment waits, splitting, cancellation guards, saving and notification accumulation remain intact. Worker persistence is not delayed for presentation effects.

## Slow-response transport tolerance (20 October 2026)

Cloud fetchVertexChat and Studio SDK text generation allow 40 seconds on the initial request and 10 seconds on retries. The previous 20-second initial cutoff could discard a healthy slow provider response and start redundant generation. Foreground cancellation and the outbox's three-attempt/60-second total budget remain unchanged. Worker reply fetches allow 40 seconds, clamped to the remaining delivery budget; their 45-second lease still exceeds the request timeout. Shell cache v25 installs the updated worker. No network-priority override, credential change or data migration is involved.

## Live voice continuity and Extended Thinking (19 October 2026)

AppSettings.selectedLiveModel is additive and normalized to one of the two documented Live IDs; missing/invalid saved settings use gemini-3.8-live. PersonaCall captures model/voice at construction and caches the setup prompt after compact context preparation. All resume attempts reuse those values and the same custom sample. The Cloud relay validates the model allowlist before connecting and does not retry another model/voice after a provider rejection. No arbitrary model routing is exposed.

Extended Thinking alone sends thinkingConfig.thinkingLevel=LOW. The normal model omits thinkingConfig. Incoming interactionStatus is read from SDK serverContent or top-level camel/snake variants; processing remains true for IN_PROGRESS even after turnComplete, until IDLE/interruption/disconnect/end. Utterances still commit independently and all later audio parts continue through the existing playback queue. No tools or extra AI jobs run during the call. Proactivity is left at the provider default, compatible with Thinking's required proactive behavior.

personaLiveStyle separates conversation delivery from configured speaker identity: omit automatic voice descriptors, duplicated custom reference design and pitch overrides. Keep explicit non-duplicate style and pacing; voice-note synthesis settings remain unchanged. ProfilePanel pauses detached preview players on unmount and wassap:call-start, and ignores completed preview audio when unmounted or a call surface is open. This closes an actual audio-overlap path missed by document audio queries. See the source-backed audit for observed facts versus unverified provider drift.

## Explicit persona language preference (19 October 2026)

Chat and persona backups add optional language; legacy missing/blank/Auto values select description-led language. ProfilePanel offers a labeled free-text field (160 characters), trims on save and includes the value in export/import. ChatWindow explicitly carries it into diary generation; liveCall carries it into Live instructions and recap payloads. Voice previews generate a localized introduction through the normal persona reply path; synthesis keeps that text verbatim.

utils/personaLanguage.ts defines explicit-language priority and description-led Auto instructions. Client/local Cloud share it; standalone Vercel endpoints and the plain-JS worker retain matching self-contained copies. Apply it to normal/media/group/automated replies, diary/call recap prompts, photo captions/excuses and TTS delivery metadata. Explicit selection supersedes contradictory profile/history language. Voice-prompting toggles do not disable the language preference. Deterministic network/camera fallbacks avoid inventing English/Hinglish for explicit-language personas; empty generated captions use a camera symbol.

Notification payloads carry language; group payloads also identify the responding persona's language owner. Saving a profile mirrors only the language preference to the wassap-persona-settings cache at /__persona_language/{encodedChatId}. The worker reads it before generating or settling a queued reply, so older notification snapshots use the latest preference (including clearing to Auto). Cache failure falls back to the snapshot. Existing databases, provider access and stored history remain unchanged; already-started Live sessions retain their setup snapshot until the next call.

## Diary ownership and call-summary separation (19 October 2026)

Removed keyword language detection from Studio, local Cloud and the standalone diary endpoint: ordinary English words such as the/main had triggered a forced Hinglish mandate. The author/language instruction uses the selected persona profile plus up to 12 of that persona's own non-event messages, excluding user/other named participants. Daily/multi-day emotional diary prompts remain; grounded events and language stay with the author. Chat changes clear diary selection state and key the editor by persona ID; handleSaveMemory rejects mismatched owner IDs.

generateCallSummary rejects a mismatched call.chatId/chat.id. It sends kind=call-summary to the existing authenticated diary endpoint; Studio uses the matching buildCallSummaryPrompt. The dedicated prompt asks for a first-person 2–4-sentence recap of the full call, at most 120 words, with no invented platforms or unheard details. The old diary instructions embedded in the transcript were removed. Cloud and Studio use a 1024-token output budget for recaps. New memory titles say Call Summary; legacy diary status/storage fields and existing records are unchanged. Regression tests compare actual SDK prompt requests across all three paths so the self-contained deployed endpoint cannot drift from local/client behavior unnoticed.

## Boot shell and complete reply notifications (19 October 2026)

Call ringback schedules its next playback 1500 ms after the audio ended event rather than looping continuously. Pickup/end removes the handler and cancels the repeat timer.

The static index.html root contains a scoped, asset-independent loading screen, replaced by React on mount. Its background is explicit so the app's light stylesheet cannot override the dark boot surface. Reduced-motion preference stops the indeterminate animation; the reload link remains usable if the bundle fails.

Normal, group and automated browser notifications send chunks.slice(0, index + 1) joined by two newlines. Worker inline replies send all persisted personaReplies; read-triggered replies likewise accumulate fragments. The response-local chunk list resets each turn, while the chat tag replaces the previous card. Per-tag revisions discard stale asynchronous avatar/worker lookups without delaying chat delivery. Persona icon, actions, durable transactions and both provider paths remain intact. No app-side truncation is applied; browser-owned notification limits and site attribution remain.

## Call continuity and single-turn recovery correction (19 October 2026)

Current notifications are persona-only; notificationConversation returns the persona text, and chatAvatar carries the foreground's square persona icon for standalone worker replacements. This supersedes the paired-body policy below. Staged media placeholders are short.

Foreground ordinary chat uses existing bounded provider retries inside one turn instead of throwing into a repeated outbox/presence cycle. Terminal errors acknowledge one fallback without reverting read ticks to pending. Offline-first queueing and the one-minute in-flight ceiling remain. Calls globally gate foreground/group/automation/outbox/diary generation; starting a call aborts browser-side chat/diary requests and clears stacking timers, preserving durable work for after hang-up.

Live ignores GoAway warnings until actual closure, uses generation invalidation to deduplicate close/error callbacks, and resumes post-setup provider failures. Audio queues tolerate normal bursts up to 30 seconds. Suspended or overflow playback is cleared/marked interrupted without killing the network session. Recovered diary jobs receive cancellation signals and restart after hang-up. These changes address confirmed code paths, not a proven reproduction of the reported physical Android disconnection.

## Retry deadline and notification pair policy (19 October 2026)

PendingQueueItem optionally stores retryStartedAt, attempts and nextAttemptAt; old records remain valid. beginPendingAttempt commits the first-attempt timestamp and increments the attempt count. retryExpired terminates after 60 seconds or three attempts. Durable text generation does not nest additional provider retry loops. Foreground request controllers use remaining time; the lifecycle poll checks every five seconds but schedules network attempts no more often than every 15 seconds. A deterministic fallback message receipt prevents repeated fallback/late-response delivery and acknowledges the exhausted captured turn. Worker delivery mirrors this persisted budget and atomically commits/acknowledges fallback. An unattempted offline/call-held send has no running deadline; browser suspension can delay settlement until execution resumes.

notificationConversation formats the complete current persona reply with single line breaks and no empty lines; user text is omitted. Older pairs are replaced under the same chat tag. No CSS/custom native card or truncation trick is used; platform line limits still apply. Tests cover exact budget boundaries, terminal replay, pair preservation and an active-request deadline in Chrome.

## Reliability and delivery follow-up (19 October 2026)

Vite's offlineShellPlugin injects emitted JS/CSS paths into the built worker and validates its syntax. Worker cache v25 precaches these required chunks before activation, keeps one previous shell cache for existing tabs, and extends fetch-event lifetime through cache writes. Same-origin app resources ignore Vary during lookup so Origin-bearing module imports match precached responses. APIs/remote origins are excluded from dynamic shell caching. Navigation has a 1.5-second cached fallback; failed setup gives a readable offline response.

The existing pending_outbox now covers online sends too. Per-chat sequential flushes preserve pending work until a saved reply acknowledges captured user IDs, respect active turns/calls and worker leases, and retry on online/visibility/visible-page intervals. Optional Message.responseToMessageId is a backward-compatible receipt for acknowledgement recovery; it does not change quote/reply UI or existing keys. Foreground reply commits synchronously persist chat state before queue acknowledgement. Background notification replies atomically write synced_background and delete pending_outbox in the same transaction. Interim input and final exchange records have separate IDs; reconciliation saves its snapshot before deleting only those IDs. Supported Background Sync retries notification entries; suspended browsers may defer ordinary generation until resume.

ChatWindow renders 80 recent messages at first, with incremental older history and full-history search; data is never trimmed in storage. Secondary panels load on demand rather than all evaluating at startup. SDK request timeouts/cancellation replace leaking Promise.race timers; brief presence cues overlap eager text/TTS generation. The emergency busy-state watchdog is 90 seconds, beyond normal bounded provider requests. No server push job queue or offline model has been added.

## v1.9.9 release boundaries (19 October 2026)

All isolated Gemini endpoints mirror the canonical same-origin guard in `api/gemini/auth.ts`; tests detect drift. Requests without Origin remain available to server clients; WebSocket upgrades require an Origin and member authentication. APIs are non-cacheable. Public health exposes only availability/provider; authenticated diagnostics retain configuration presence checks. Streamed JSON is decoded as UTF-8 and capped at 4 MiB, ignoring subsequent chunks after rejection; Vercel's pre-parsed body limit is separately enforced by the platform. Remote-media DNS pinning also blocks 240.0.0.0/4.

Vercel and local production preview share CSP, anti-framing, MIME-sniffing, referrer and permission policies. Development HMR is unaffected. The PWA identity/storage names remain stable; shell cache v25 refreshes assets without clearing user databases. Dedicated image-generate/image-synthesize functions are self-contained production entry points and receive the same photo intent rules as local/Studio paths, with parity and entry-point tests. Node 22 and the reviewed lockfile are used in CI. See `release-1.9.9.md` for verification and deployment limits.

## Generation context boundaries (19 October 2026)

`buildPersonaPrompt` returns native system instructions separately from the established history text; the compatibility wrapper still builds a complete snapshot. All three chat routes retain names/events/media and use the native system field. Notification `systemRules` omit historical clock/gap context, while the worker builds contents from its latest available ledger and recomputes the clock with the saved custom offset. Legacy payloads retain a fallback. TTS on SDK 2.24.0 separates 3.8 speech metadata from verbatim text and uses the selected voice identity. `utils/photoPrompt.ts` unifies final photo composition, mirrored in the isolated Vercel handler with parity coverage; App forwards the original photo request through every route. Diaries and user storage remain compatible.

## Persona calling implementation (18 October 2026)

`services/liveCall.ts` owns the call lifecycle independently of the full/compact `CallOverlay` presentation. It uses the installed GenAI Live SDK directly for personal-key mode, or binary PCM over a same-origin `/api/gemini/live` WebSocket relay for Built-in Cloud. That standalone HTTP server validates the existing member cookie and Origin before upgrade, resolves server credentials, bounds frames/buffers/duration and closes its upstream session with its client. Vite dev/preview attach its upgrade handler; Vercel serves the exported HTTP server and requires WebSocket/Fluid Compute support. The relay uses `VERTEX_LIVE_LOCATION` (`us-central1` default), a fixed Live model and a dedicated 300-second function duration.

`public/call-capture.js` captures/resamples microphone audio off the UI thread to 16 kHz mono PCM. Response PCM is scheduled at 24 kHz through Web Audio and an audio element. Interruption stops queued sources; mute stops transmission/disables microphone tracks; hang-up releases tracks, nodes, sockets, timers and the cross-tab Web Lock. Session handles are ephemeral in memory; resume excludes reconnect gaps from connected duration. No shared cloud credential reaches browser code.

`utils/voiceSelection.ts` shares voice identity priority and delivery settings between voice notes and calls. Built-in Live voice names match the persona's selection. Custom TTS IDs are not sent as Live voice names: an available session-cached designed/replicated preview can be converted by the existing audio resampler to 10–20 seconds of mono 24 kHz PCM and submitted as `replicatedVoiceConfig` over the authenticated Cloud relay. Google restricts this to enabled Vertex projects. Personal-key mode or missing/short previews explicitly disclose a prebuilt fallback; submitted custom sample rejection ends the call. No new persistent sample storage is introduced; audible identity still requires testing.

Startup summarizes only the latest 20 text messages (2,000 characters each) while the bundled CC0 ringback loops for 6–12 seconds. Authenticated HTTP POST `/api/gemini/live` summarizes with the existing text location (global default); personal keys call the text model directly. Live receives only persona name/description, voice delivery and the capped 1,600-character summary. Full persona instructions, user profile, diary memories, schedules, clock context and raw messages are excluded. Summary failures stop setup; End aborts preparation. Ringback and reconnect time do not count toward connected duration, and microphone frames wait for pickup.

Both provider routes use automatic VAD with low start/end sensitivity, 200 ms prefix padding, 900 ms silence and normal speech interruption. Capture requests echo/noise cancellation without automatic gain and emits 40 ms PCM batches. Playback retains a small scheduling margin; server-confirmed interruptions clear queued sources and mark partly heard transcript turns. All captured transcripts are committed to dated chat event cards before clearing recovery data. Calls of at least 60 seconds with usable text receive a diary plus an expandable card summary; ordinary AI history then uses that dated summary while the full transcript stays in the card. Start/end timestamps and connected duration make call timing explicit. Shell cache v25 includes the bundled CC0 ringback recording and capture worklet; browser storage keys remain unchanged.

Ringback uses a dedicated HTML audio element, exempt from competing-media pauses, looping throughout the random 6–12-second pickup delay and connection handshake. Audio toggles it and pickup/End stop it. `Chat.timeAwarenessEnabled` defaults on when absent and is preserved in profile updates and persona backups. All gap/frequency-context callers and text prompt paths honor off, including notification replies, while the independent global clock-sharing and scheduled automation controls are retained.

`utils/calls.ts` adds a separate `wassap_calls` IndexedDB database/store for incremental recovery and diary jobs, without changing existing databases/keys. Optional `Message.call` renders call-history cards; optional `MemoryBubble.callId` deduplicates automatic diary memories. Full-call text is sent as one explicitly labeled event to the existing diary pipeline to avoid its 80-message single-day tail limit. Jobs keep their generated result until chat-memory storage succeeds; temporary recovery turns are discarded only after the short-call transcript or long-call summary is committed to chat storage. Memory toggles are preserved. Chat deletion/clear/message deletion remove corresponding recovery records.

The root retains the called persona while browsing; sends queue and automations/foreground responses pause for that persona. The service worker defers notification replies into the existing outbox, and handles a call-specific notification End intent with a durable call-ID-scoped CacheStorage marker. Native notification appearance/background execution are browser-dependent. This cache is preserved by shell-cache refreshes. Generic real Google probes verified tuned Live setup/noise rejection/synthesized speech recognition and global text summarization; physical Android and deployed hosting validation remain outstanding.

## v1.9.7 conversation layout

The mobile inbox heading invokes a normal location reload. Existing service-worker network-first navigation requests the current shell online, with cached fallback offline; startup checks for service-worker updates. No cache deletion, worker unregistration or storage reset is performed. This behavior is retained in v1.9.9.

`ChatWallpaper` renders once behind both the message viewport and composer. A ResizeObserver tracks the conversation pane; on mobile it retains the largest height for the current width, so keyboard/composer height changes reveal or hide the photo instead of changing its crop. Width/orientation changes reset the size, and desktop follows pane resizing. No storage migration is involved; the observer disconnects on unmount. `utils/wallpaper.ts` owns sizing and retired-preset resolution.

The composer textarea suppresses its clipped outline; keyboard focus indicators remain on buttons and other inputs. Dedicated low-alpha divider tokens soften decorative chat-list/navigation lines without weakening form borders. Shell cache v18 refreshes release assets; existing localStorage/IndexedDB keys and PWA identity are unchanged.

This document provides a comprehensive technical overview of the architecture, data flow, tech stack, and directory structure of the **Wassap Persona Simulation** platform (v1.9.9.9).

## Android mobile polish (18 October 2026)

Chat-list selection is local UI state in `ChatList.tsx`; row pointer timers cancel on movement/unmount. Batched `onSetChatFlags` updates from `App.tsx` merge only `archived`/`pinned` metadata into selected records. Optional `Chat.pinned` uses the existing localStorage format and defaults false; stable sorting changes presentation without rearranging or replacing persisted chat arrays. Selection uses a temporary mobile history entry, removed when selection ends. Desktop selection remains active alongside an open conversation. This follow-up originally shipped with shell cache v17; no provider/backend changes.

Archive follow-up adds only optional `Chat.archived` metadata to existing records; no schema/store rename or destructive migration. Filters hide archived records from the main inbox while generation and background replies still use the full chat collection. Mobile navigation transitions keep inbox/chat mounted; profile exit waits 220ms before normal close/history cleanup. This archive follow-up originally shipped with shell cache v16. The focused archive/navigation browser check is `tests/archive-ui.browser.js`.

Presentation changes reuse the existing React components and Lucide icon dependency. No new runtime packages, API endpoints, authentication paths, model choices or storage schemas were introduced. Desktop and mobile now share a consistent 768px breakpoint; `.app-shell` uses a dynamic viewport with a legacy fallback.

`App.tsx` manages mobile panel focus/background isolation through `data-app-panel` and `data-panel-close`. Its observer handles lazily mounted panels. Existing history handling consumes entries on explicit panel close; cancelable `wassap:back` events let chat menus/selection/trays dismiss before leaving a conversation. Component effects remove listeners and timers on cleanup. These UI events do not send messages or modify provider settings.

`utils/wallpaper.ts` resolves one known retired forest URL only at render time, leaving saved settings and custom URLs intact. The new forest SVG is bundled. Service-worker shell cache v15 refreshes presentation assets while leaving IndexedDB/localStorage and notification-generation logic unchanged.

`tests/mobile-ui.browser.js` is a Playwright CLI function using a fresh context, blocked service workers, synthetic keys/voice/media/outbox fixtures and browser UI interaction. It complements `npm test`'s provider/security checks and the wallpaper resolver test; physical Android and live paid-provider verification remain separate.

---

## 🏗️ 1. High-Level System Architecture

Wassap is structured as a client-first Single Page Application (SPA) designed to run with zero external database dependencies. All state is maintained client-side via `localStorage` and `IndexedDB`, while AI intelligence is routed through a dual-provider gateway:

```mermaid
graph TD
    User([User in Browser]) -->|UI Interactions| ReactApp[React 19 Frontend SPA]

    subgraph Client Storage & Audio
        ReactApp -->|Settings, Personas, Chats| LocalStorage[(localStorage)]
        ReactApp -->|Voice Notes, Images, Blobs| IndexedDB[(IndexedDB utils/storage.ts)]
        ReactApp -->|Dual Web Audio| AudioEngine[Web Audio API Engine: msgsentpop.mp3 & whatapp.wav]
        ReactApp -->|Background / Offline| SW[Service Worker sw.js: Shell v14 Cache]
    end

    subgraph AI Gateway Routing geminiService.ts
        ReactApp -->|Direct SDK calls with Custom Key| GeminiStudio[Google AI Studio API]
        ReactApp -->|Proxy calls with Passcode| Serverless[Vercel Serverless / Local Vite Middleware]
    end

    subgraph Backend Services
        Serverless -->|/api/gemini/generate| ChatService[Gemini Chat Streaming]
        Serverless -->|/api/gemini/image-synthesize| SynthesizerService[Context & Intent Synthesizer]
        Serverless -->|/api/gemini/image-generate| ImageService[Image Generator with Reference]
        Serverless -->|/api/gemini/image-excuse| ExcuseService[Fail-Safe Persona Excuse]
        Serverless -->|/api/gemini/tts| TTSService[Gemini 30-Voice TTS]
        Serverless -->|/api/gemini/diary| DiaryService[AI Memory Diary Generator]
    end

    subgraph Google Cloud Platform
        ChatService --> VertexAI[Google Cloud Vertex AI]
        SynthesizerService --> VertexAI
        ImageService --> VertexAI
        ExcuseService --> VertexAI
        TTSService --> VertexAI
        DiaryService --> VertexAI
    end
```

---

## 🔄 2. Core Workflows & Data Pipelines

### A. In-Chat Realistic Smartphone Photo Generation (`@img` / `@image`)

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Input as MessageInput.tsx
    participant Service as geminiService.ts
    participant Synthesizer as /api/gemini/image-synthesize
    participant Generator as /api/gemini/image-generate
    participant Excuse as /api/gemini/image-excuse
    participant Chat as ChatWindow.tsx

    User->>Input: Types "what are you doing? @img"
    Input->>Input: Strip "@img" from user message bubble
    Input->>Service: triggerImageGeneration(userPrompt, persona, history)
    Service->>Synthesizer: POST { userPrompt, persona, messageHistory, clientTimeContext }
    Note over Synthesizer: gemini-3.8-flash analyzes intent,<br/>samples diverse everyday activities (no phone cliché),<br/>steers selfie, candid, or pov
    Synthesizer-->>Service: JSON { mode: "selfie"|"candid"|"pov", caption, action_and_setting, user_wants_posed }
    
    alt Generation Success
        Service->>Generator: POST { prompt, mode, avatarBase64, user_wants_posed }
        Note over Generator: Invokes gemini-3.1-flash-lite-image<br/>attaching avatar as [Input Image 1]<br/>with smartphone camera styling (3:4)
        Generator-->>Service: Base64 Image (JPEG/PNG)
        Service->>Chat: Render .media-message-bubble (tight wrap, caption, lightbox)
    else Generation Fails / Times out / Content Filter
        Service->>Excuse: POST { persona, userPrompt, mood }
        Excuse-->>Service: In-character excuse text (e.g. "camera crashed!")
        Service->>Chat: Render regular text bubble with excuse
    end
```

### B. Dual-Engine Audio & Gemini-TTS Pipeline

```mermaid
sequenceDiagram
    autonumber
    participant App as App.tsx
    participant Persona as ProfilePanel.tsx (Voice Lab)
    participant TTS as /api/gemini/tts
    participant Player as VoiceNotePlayer.tsx

    Note over Persona: User configures 1 of 30 voices<br/>and Voice Frequency (20%, 50%, 100%)
    App->>TTS: POST { text, voiceName, pitch, speed }
    Note over TTS: Converts markdown, extracts cues [laughs],<br/>applies Gemini prompt steering
    TTS-->>App: Audio Buffer (WAV with headers)
    App->>Player: Pass audio blob URL + duration
    Note over Player: Renders green play button, interactive scrubbing<br/>waveform, 1x/1.5x/2x speed pill, mic badge
```

### C. Dual In-App Audio Sound System (`msgsentpop.mp3` & `whatapp.wav`)

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant App as App.tsx (Audio Engine)
    participant Persona as AI Persona
    participant AudioCtx as Web Audio API AudioContext

    Note over App: App mounts -> Preloads buffers for<br/>msgsentpop.mp3 & whatapp.wav
    User->>App: Sends message (text, media, audio, event)
    App->>App: Check document.hidden (strictly foreground only)
    App->>AudioCtx: playSentMessageSound() -> AudioBufferSourceNode (gain 0.85)
    Note over AudioCtx: Non-blocking parallel playback (sent pop)

    Persona-->>App: Persona reply arrives
    App->>App: Check document.hidden
    App->>AudioCtx: playIncomingMessageSound() -> AudioBufferSourceNode (gain 1.0)
    Note over AudioCtx: Plays incoming chime simultaneously without cutting off sent pop
```

### D. Pure AI Diary Generation & `@rem` Memory Recall Pipeline

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Modal as DateMemoryModal.tsx
    participant DiaryAPI as /api/gemini/diary
    participant ChatInput as MessageInput.tsx
    participant GeminiService as geminiService.ts

    User->>Modal: Clicks "Generate AI Diary"
    Modal->>DiaryAPI: POST { persona, chatSummary, clientTimeContext }
    Note over DiaryAPI: Multi-model fallback retry loop<br/>(3.8-flash -> 3.5-flash-lite)<br/>Generates first-person private journal reflection
    DiaryAPI-->>Modal: Pure diary entry text
    Modal->>Modal: User saves -> stored in chat.memories

    User->>ChatInput: Types "@rem Kyoto" (or /rem, \rem)
    ChatInput->>GeminiService: Tokenized relevance scoring (filters stop words)
    Note over GeminiService: Matches keywords in title (5pts), dates (4pts),<br/>summary (2pts) + exact match bonus (10pts)
    GeminiService->>GeminiService: Injects [MEMORY RECALL] top-priority prompt directive
    GeminiService-->>ChatInput: Persona reminisces in-character with genuine nostalgia
```

---

## 📂 3. Folder & File Structure

```
Wassap/
├── .github/                      # CI/CD and repository workflows
├── api/                          # Vercel Production Serverless Functions
│   └── gemini/
│       ├── generate.ts           # Streaming and non-streaming persona chat responses
│       ├── image.ts              # Consolidated multi-action image endpoint
│       ├── image-synthesize.ts   # Step 1: Context & intent synthesizer
│       ├── image-generate.ts     # Step 2: Realistic smartphone image generator
│       ├── image-excuse.ts       # Step 3: Camera error in-character excuses
│       ├── tts.ts                # 30-Voice Gemini-TTS voice synthesis
│       ├── diary.ts              # Persona diary generator for memory bubbles
│       └── status.ts             # Health check & credentials diagnostic endpoint
├── components/                   # Modular React UI Components
│   ├── CalendarNotesWidget.tsx   # Shared notes & real-time context panel
│   ├── ChatList.tsx              # Left sidebar conversation list with unread counters
│   ├── ChatWindow.tsx            # Main chat viewport, message cards, grouping, media bubbles
│   ├── ConfirmationModal.tsx     # Generic confirmation dialog for deletions/resets
│   ├── EmojiPickerTray.tsx       # WhatsApp-native unclipped emoji drawer with search & recents
│   ├── GuidePanel.tsx            # In-app user manual & tips
│   ├── ImageLightboxModal.tsx    # Full-screen media viewer with download capability
│   ├── MessageInput.tsx          # Message composer, @img trigger, audio recording, emoji/events
│   ├── MobileActionFAB.tsx       # Floating Action Button for mobile screen transitions
│   ├── MobileNavigation.tsx      # Bottom navigation bar for mobile viewports
│   ├── NewChatPanel.tsx          # Persona creation & search interface
│   ├── NewGroupPanel.tsx         # Multi-persona group chat creator
│   ├── ProfilePanel.tsx          # Comprehensive persona editor (Voice, Sentience, Schedule, Humane)
│   ├── ReactionTray.tsx          # Anchored spring-animated floating emoji reaction tray
│   ├── SettingsPopover.tsx       # Global preferences (Providers, Keys, Passcode, Wallpaper, Models)
│   ├── Sidebar.tsx               # Left navigation rail (Chats, Communities/Guide, Updates, Settings)
│   ├── UpdatesPanel.tsx          # In-app changelog timeline
│   ├── UpdatesAndGuidePanel.tsx  # Updates | Guide tabs (lazy)
│   ├── diary/                    # Diary Studio: Shelf, reader, composer, moments, Voice Book, exports (lazy)
│   ├── UserProfilePanel.tsx      # Personal user profile info
│   └── VoiceNotePlayer.tsx       # WhatsApp audio note card with waveform scrubber & speed pill
├── server/                       # Local Development Backend
│   ├── api.ts                    # Vite Connect middleware forwarding /api/gemini/*
│   └── vertexHandler.ts          # Server-side Vertex AI implementation mirror
├── services/
│   └── geminiService.ts          # Client-side gateway orchestrator (routes Vertex vs AI Studio)
├── utils/
│   ├── diary*.ts(x)              # Diary model, assets, themes, markdown, pagination, audio, export, sound
│   ├── audio.ts                  # Web Audio API recording, PCM converter, WAV header builder
│   ├── dates.ts                  # Monotonic chronological date grouping ("Today", "Yesterday", 24h clock)
│   ├── haptics.ts                # Multi-pattern tactile haptic vibration engine
│   ├── imageCompressor.ts        # Client-side canvas image compression
│   └── storage.ts                # IndexedDB persistence for large audio & image blobs
├── public/                       # Static public assets
│   ├── msgsentpop.mp3            # Authentic low-pop sent message sound
│   ├── whatapp.wav               # Incoming message chime
│   ├── sw.js                     # Service Worker (PWA offline shell v14 & background push)
│   ├── manifest.json             # Web App Manifest
│   └── images/                   # Wallpapers and default avatars
├── App.tsx                       # Root application component, Web Audio engine, & global state orchestrator
├── constants.ts                  # Default personas, templates, wallpapers, model catalogues
├── index.css                     # Tailwind CSS base & custom WhatsApp variables
├── index.html                    # HTML entry point
├── index.tsx                     # React DOM root mounting
├── tailwind.config.js            # Tailwind v3 layout configuration
├── tsconfig.json                 # TypeScript compiler options
├── types.ts                      # Core TypeScript domain models
├── vercel.json                   # Vercel serverless routing & function definitions
└── vite.config.ts                # Vite build and dev server configuration
```

---

## 🛠️ 4. Technology Stack

| Layer | Technology | Purpose & Details |
| :--- | :--- | :--- |
| **Frontend Framework** | **React 19** (`react`, `react-dom`) | Modern component architecture, state management with hooks |
| **Language** | **TypeScript 5.8** | Static typing across frontend, models, and serverless handlers; strict mode is not enabled |
| **Build Tooling** | **Vite 6** (`@vitejs/plugin-react`) | High-speed HMR development and production asset bundling |
| **Styling** | **Tailwind CSS v3.4** + Custom CSS | WhatsApp theme tokens, CSS variables, dark mode class strategy |
| **Icons** | **Lucide React** (`lucide-react`) | Pixel-accurate WhatsApp UI icon representations |
| **Client AI SDK** | **`@google/genai` v1.38+** | Official Google GenAI SDK for AI Studio and Vertex AI |
| **Audio Processing** | **Web Audio API** | Microphone PCM capture, sample-rate resampling, buffer preloading (`msgsentpop.mp3`, `whatapp.wav`), and parallel non-blocking playback |
| **PWA & Offline** | **Service Worker** (`sw.js`) | Offline app shell caching (`wassap-shell-v14`), background push handling, and action dispatch |
| **Local Backend** | **Vite Connect middleware** | Local development proxy for Vertex AI endpoints |
| **Serverless Engine** | **Vercel Functions** (`@vercel/node`) | Zero-config serverless API deployment in `/api/gemini/*` |
| **Client Storage** | **`localStorage` & IndexedDB** | Lightweight text state + robust binary blob persistence |

---

## 🔐 5. Authentication & Environment Configuration

Wassap employs a dual-credential resolution architecture:

1. **Service Account JSON**:
   - `GCP_SERVICE_ACCOUNT_KEY`, `GOOGLE_APPLICATION_CREDENTIALS_JSON`, or `GOOGLE_CREDENTIALS`.
2. **Individual Service Account Keys**:
   - `GCP_CLIENT_EMAIL` (or `VERTEX_CLIENT_EMAIL`)
   - `GCP_PRIVATE_KEY` (or `VERTEX_PRIVATE_KEY`) with automated `\n` normalization and PEM reconstruction.
3. **API Key Fallback**:
   - `VERTEX_API_KEY`, `GEMINI_API_KEY`, or `API_KEY`.
4. **Passcode Protection**:
   - `/api/gemini/auth` verifies the member passkey on the server and sets an HTTP-only, SameSite=Strict cookie (Secure over HTTPS). All paid endpoints validate it, including voice management and service-worker replies. Explicit legacy passcode headers remain accepted for older clients. `VERTEX_PASSCODE` overrides the compatible legacy validator.


## Maintenance safeguards (18 October 2026)

- The browser contains no shared cloud credential. Custom Gemini keys remain local user settings and are sent only to the Google API in custom-key mode.
- Settings verify the HTTP-only cloud cookie after startup. Existing unlocked installations require one re-entry of their unchanged passkey; data stores and record formats are unchanged.
- Text generation (chat, diary, image caption/excuse, and notification reply) is restricted to `gemini-3.8-flash` and `gemini-3.5-flash-lite`. Separate image and TTS model IDs are unchanged.
- `server/remoteMedia.ts` resolves all DNS answers, blocks non-public IPs, pins the checked IP for the HTTP request, rechecks redirects, and bounds the entire download by time and byte count. The same guard is embedded in standalone image/chat endpoints to preserve Vercel self-containment. Tests enforce parity.
- `utils/personaBackup.ts` validates flat legacy exports and wrapped exports before adding a persona; it leaves valid profile data intact.
- `api/gemini/auth.ts` is self-contained. The local Vite middleware reuses it; production API handlers do not import other local files.
- `.github/workflows/verify.yml` uses a frozen install, tests, TypeScript, production build, and a production dependency audit. Tailwind 3 build-only advisories are recorded in README with a review date.

- Legacy inline images without media IDs are preserved during load/save. Media writes/deletes report completion only after IndexedDB commit and close their connections. Pending sends are held while cloud access is locked, then resumed after successful unlock.
- The invalid Google Fonts request for the system Segoe UI font was removed; existing system-font styling is unchanged.
