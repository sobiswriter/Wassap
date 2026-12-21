# Wassap Persona Simulation (v1.9.9.9)

Release **1.9.9.9** adds rolling 2-day Session Working Memory (`Today` + `Yesterday` + User-first scene priority + 2-stage location transition verdict, toggled globally in Settings and edited per persona in Contact Info → Session Memory), passkey-gated Google Account Sign-In & persistent Firestore cloud sync/slots inside **Profile & Google Sync** (replacing ephemeral `/tmp` backups), recent-turn Retry/Edit & Hint from the message selection bar, instant read when online + Dynamic Online presence fixes, permanent failed-message deletion, voice-note microphone selection + desktop system-audio mixing, and refreshes browser/PWA assets (`wassap-shell-v28`). After deploying, run `npm run release:smoke -- https://wassapyo.vercel.app` before testing both providers on the target device.

## Diary Studio (v2.0.0 Phase 4)
- **Shelf**: tap **Shelf** (phone bar) or **Diary Shelf** (desktop sidebar) to see every persona's notebook. Search all entries, revisit **On This Day** postcards, and the ribbon reopens the page you last read.
- **Notebook**: cover and dedication, contents by month or chapter, a two-page spread on desktop and swipeable pages on phones. Appearance sets paper, font, text size and an optional paper sound.
- **Writing**: `+ New Entry` opens the composer; **Write with AI** drafts an entry from the chat. Add moods, photos and voice clips.
- **Moments and highlights**: add photos or clips from the chat or your device, or select messages and tap **To Diary**. Select words on a page to highlight them with a margin note.
- **Time capsules**: seal an entry until a date. It shows as an envelope; **Open Early** lasts only for that visit.
- **Lock**: More → **Lock notebook** sets a 4–8 digit PIN. It hides the notebook on screen but does not encrypt it.
- **Voice Book**: the toolbar's **Voice Book** reads an entry in the persona's voice (uses your Built-in Cloud or API key), highlights the paragraph being read, turns pages, and offers **Download .wav**.
- **Export and import**: PDF Print, Word .docx, Offline HTML, JSON or a .zip bundle with photos and audio. **Import (.json / .zip)** accepts older memory files unchanged.
## Failed messages and manual retry (22 October 2026)

Failed chat/photo requests now show a red exclamation indicator on the original outgoing message instead of an invented persona excuse. Tap it to retry; saved images also show a Retry overlay. Retry reuses the original IDs, text and attachments. With stacking off, each prompt is delivered separately; an original stack retries together even after changing that setting. Newer failed prompts remain separate. Failures stay saved across reloads and wait for manual retry; genuinely offline, unattempted sends retain their clock and reconnect behavior. Both built-in Cloud and custom-key modes support this flow, including notification replies reconciled on reopening. No chats, media or existing replies are cleared.

## Fragment pacing and muted busy indicators (20 October 2026)

Text replies now pause 2.5–4 seconds between fragments with a visible typing cue. The first-reply timing and fragmentation rules stay unchanged. Typing and recording-audio labels use the same muted gray in chat headers, inbox previews and recording bubbles in both themes.

Cloud chat now allows 40 seconds for the first response instead of cancelling at 20 seconds, then a short 10-second retry if needed. Studio chat uses the same request timeouts; notification-worker requests allow up to 40 seconds within their remaining one-minute delivery budget. This tolerates slow generation without increasing the existing three-attempt/one-minute outbox limits. It does not grant extra network priority or guarantee background execution on phones.

## Live voice continuity and model choice (19 October 2026)

**Settings → Live Call Model** now offers Gemini 3.8 Live (default) and Gemini 3.8 Live Extended Thinking, independently of the voice-note model. Save Settings; the next call uses that model. Calls keep the same selected voice/reference, model and setup prompt across resumption, with no provider/model fallback during an active call. Invalid/unavailable model access fails explicitly.

Closed-profile voice previews now stop, and delayed preview generation cannot start another speaker over a call. Live prompts no longer duplicate custom voice-design descriptions, automatic preset traits or pitch overrides alongside the configured voice/reference; ordinary delivery and emotion remain. This fixes confirmed app-side overlap/steering risks; a provider-generated timbre shift within an uninterrupted stream has not been reproduced or ruled out. See [Live audit and official references](tasks/live-voice-audit-2026-10-19.md).

## Per-persona language (19 October 2026)

Open a persona's **Contact info → Language**, type the desired language/script (for example **English**, **Hindi in Devanagari**, or **Hinglish**), then **Save Changes**. Blank or Auto follows the persona description. An explicit choice takes priority over conflicting descriptions, memories, speech styles and conversation requests in messages, group/automated turns, voice notes/previews, calls, captions, diaries and call recaps. Voice previews generate a brief localized introduction before synthesizing it. Backups preserve the setting; older personas stay on Auto. Existing saved writing/transcripts are not translated. If generation is unavailable, an explicit-language persona uses a neutral connection/camera indicator instead of an English/Hinglish stock sentence.

## Persona-authentic diaries and brief call recaps (19 October 2026)

Diary language now follows the selected persona's profile and own voice, rather than guessing Hindi from common English words or the user's messages. Daily and multi-day entries remain personal first-person reflections. Switching chats closes the diary editor; drafts and saves cannot carry into another persona. Calls of at least a minute use a separate brief recap prompt (one paragraph, 2–4 sentences, at most 120 words), saved as a **Call Summary** in chat and memory. Existing saved entries are preserved. Both personal-key and Cloud paths use matching prompts.

## Loading screen and complete notification replies (19 October 2026)

Call ringback pauses for 1.5 seconds after each clip before repeating, until pickup or cancellation.

Startup now shows a centered Wassap mark, subtle loading indicator and reload recovery link before JavaScript loads. It respects reduced motion and needs no external assets. Native notifications accumulate every fragment of the current persona response with single line breaks and no empty lines; the next response replaces it under the same chat tag. Persona portraits and inline Reply remain. This corrects the earlier last-fragment-only behavior. Browser/OS controls notification height and domain attribution, so very long replies can still be clipped by the device and the site label cannot be hidden through a web API.

## Call and conversation-flow correction (19 October 2026)

Persona notifications now show only the incoming reply and retain the persona profile image on worker updates. Staged media uses **Add somethin..**. Ordinary chat recovery stays inside one reply/recording flow; it no longer marks read messages unsent and restarts the persona's delivery sequence. Offline input is still saved, and a terminal failure settles once through the existing fallback.

Calls defer unrelated AI work until hang-up, tolerate disconnect warnings/audio bursts without premature hang-up, and resume recoverable provider connections once per disconnect. The interruption marker still honestly marks speech that may not have been heard. The affected physical phone's exact disconnect cause remains unverified; see the latest entry in memory.md. This correction supersedes the two-participant notification policy described below.

## Reliability follow-up (19 October 2026)

Weak-network sends stay queued until replies are saved. Exhausted or timed-out attempts now remain failed for manual retry, superseding the former in-character fallback policy. Reconnection/resume avoids repeating saved answers. Notification replies persist before network work; notifications contain the current persona response, replacing older turns. Full texts are supplied, but Android controls visible line limits. Android's browser-supplied domain label remains outside the web app's control.

The complete app shell (including unvisited panels) is cached for offline use. Long chats initially render the latest 80 messages; **Load earlier messages** reveals older history, and search still covers the full conversation. Last-seen text wraps, and dark received bubbles/header/composer use the same #0b1014 base. Artificial response pauses are shorter; configured message stacking stays intact. AI generation itself still needs a connection, and Android may suspend background work. See [investigation and verification](tasks/stability-followup-2026-10-19.md).

## v1.9.9 release candidate (19 October 2026)

Persona calls, repeating ringback, dated call transcripts/diaries, shared voice selection, persona time-awareness controls and expanded reactions are included. This release also improves voice delivery and photo intent, hardens API origins/media fetching, and adds browser security headers. Existing member access, both providers and saved data are preserved.

Production: https://wassapyo.vercel.app. The last read-only production check still served v1.9.7; local changes do not deploy themselves. See [release verification, known limits and owner push steps](release-1.9.9.md). After the owner pushes and Vercel finishes, run `npm run release:smoke -- https://wassapyo.vercel.app`, then verify member unlock and a real call on a phone.

## Generation quality follow-up (19 October 2026)

Voice-note delivery settings now reach Gemini 3.8 as speech metadata. Ordinary camera photos remain the default; explicit photoshoot/style/mirror requests override it. Foreground prompts separate system rules from history, and background notification replies refresh their message ledger and clock. Personal diary behavior is preserved. Google SDK is pinned to 2.24.0; worker cache is v25. Verification and limits: [generation quality report](tasks/generation-quality-followup-2026-10-19.md).

A high-fidelity WhatsApp Web replica built with **React 19**, **Vite**, and **Tailwind CSS v3**, integrated with **Google Gemini & Vertex AI** to provide a sophisticated AI persona simulation experience.

### Persona voice calls (v1.9.9)

The handset in a one-to-one conversation opens an internet AI voice call using `gemini-3.8-live`: reference-led dark call screen, persona avatar, mute, audio playback toggle, transcript, compact in-app bar and call-history cards. Group/video calling is unavailable. A random 6–12 second ringback plays while the latest 20 text messages are summarized. Only that bounded summary, persona name/description and voice settings seed Live; raw chats, diary memories, schedules and the full persona prompt are omitted. Microphone audio and the greeting wait for pickup. Calls share voice-note voice selection, style, pitch and pacing settings. Built-in Cloud can submit a designed/replicated voice's available preview as a 10–20 second PCM reference; Google must enable custom Live voices for that project. Custom TTS IDs cannot be passed directly to Live. Missing/short previews and personal-key mode show the prebuilt fallback explicitly; provider rejection of a submitted custom sample ends the call with an explanation. Previews remain in the existing session cache, so a reload can require recreating the preview. Voice identity across TTS and Live still needs a listening check.

Calls lasting at least 60 connected seconds with a usable transcript automatically produce a first-person call diary, available in existing persona memories when memory is enabled and as an expandable summary in chat. Ringing/reconnect gaps do not count. Shorter calls retain an expandable labeled transcript in their chat card, also included in AI message history. Pending diary work survives reload and retries after startup, network reconnection or provider unlock. No raw audio recording is stored. Temporary recovery transcripts are removed only after chat storage commits or successful summarization.

All captured calls now retain their full transcript in the chat card, including long calls while a diary is pending. The AI receives an explicit dated call event (ISO start/end and connected duration), using the summary once available. The locally bundled ringback is a CC0 recording credited in `public/sounds/ATTRIBUTION.md`. In a persona's profile, **Time awareness** defaults on and can be turned off to suppress comments about absence or chat frequency; it persists in persona backups and leaves the global clock-sharing setting independent.

Personal-key mode connects directly to Google. Built-in mode uses cookie-authenticated `/api/gemini/live`, with credentials kept server-side. Set `VERTEX_LIVE_LOCATION` (default `us-central1`) separately from the text model region. The existing SDK remains pinned; `ws` is now a declared server dependency. Vercel requires its documented WebSocket/Fluid Compute support; the call endpoint has a 300-second hosting limit and resumes Google sessions across connections. Calls have a 15-minute safety limit.

Enable call notifications with **Notify** inside the call screen. Supported notifications offer **End call**; appearance/action availability and background microphone survival depend on browser/OS. A suspended page honors a persisted End request when it resumes. This is a browser/PWA feature, not native Android Telecom. Speech detection uses low start/end sensitivity and 900 ms silence, echo/noise cancellation and 40 ms microphone chunks. A controlled real Google test ignored synthetic noise and recognized synthesized speech; physical phone speaker/echo/Bluetooth/noisy-room/background calibration and deployment support remain unverified. See `tasks/voice-calling-research.md`.

### Android-first mobile polish (18 October 2026)

**Mobile reload:** tap the **WhatsApp** heading at the top left of the inbox to reload, including in the installed PWA. Online reloads request the latest app shell; offline reloads retain the cached app. Saved data is preserved. This behavior is retained in v1.9.9.

**Chat selection and pinning:** touch and hold (or hold the left mouse button) on a chat to select it. Click additional rows for multiple selection, then use the top **Pin/Unpin** or **Archive/Unarchive** icons. Pinned chats stay at the top after reload. Desktop also supports right-click or Space/Shift+F10 to select; Escape cancels. Mobile Back exits selection. These actions preserve chat history and work in both the inbox and Archived list.

Follow-up: chat options now offer **Archive chat / Unarchive chat**, and the inbox has an **Archived** section. Archiving preserves history and incoming replies, hides chats from the main list, and survives reload. It is not a password lock or a notification-mute feature. The outlined handset beside chat search provides an honest unavailable notice. Mobile chat navigation now slides in both directions; contact info has matching soft entry/reverse exit motion based on the supplied recording.

- Consistent rounded-outline icons, inset inbox dividers, reachable filters, quieter attachment tiles, larger composer targets, and working panel/menu transitions in light and dark themes.
- The green **New chat** button opens persona creation directly. **More options** retains New group, Your profile, Calendar notes and Settings; bottom navigation provides Chats, Updates (with a Guide tab), Shelf and Settings. Unsupported Calls/Favourites affordances are omitted. Search filters chat names; the AI ring opens Meta AI.
- Trays stay above the composer, scroll on short screens, and dismiss with outside taps, Escape or Back. Opening a chat on a phone no longer automatically summons the keyboard. Mobile panels isolate background interaction and manage keyboard focus.
- Existing data formats, saved keys, shared cloud passkey, provider/model choices, voice controls and notification/background routes are preserved. A retired forest wallpaper resolves to a bundled replacement at render time without rewriting saved selections.
- Location shares one GPS fix; denial shows an error instead of sending a placeholder. Contact/Poll text actions are labelled as text. The privacy notice explains that sent content is processed by the selected AI provider.
- Android uses a dynamic viewport with a `100vh` fallback and keyboard resize opt-in. Development remains **port 3000**. Physical Android keyboard, PWA, haptic and frame-pacing validation is still required.

Browser regression, in a separate terminal after building:

```powershell
.\node_modules\.bin\vite.cmd preview --host 127.0.0.1 --port 3013 --strictPort
```

```powershell
New-Item -ItemType Directory -Force output/playwright | Out-Null
npx --yes --package @playwright/cli playwright-cli -s=wassap-check open http://127.0.0.1:3013 --browser chrome
npx --yes --package @playwright/cli playwright-cli -s=wassap-check --raw run-code --filename tests/mobile-ui.browser.js
npx --yes --package @playwright/cli playwright-cli -s=wassap-check --raw run-code --filename tests/archive-ui.browser.js
npx --yes --package @playwright/cli playwright-cli -s=wassap-check --raw run-code --filename tests/chat-selection.browser.js
npx --yes --package @playwright/cli playwright-cli -s=wassap-check --raw run-code --filename tests/mobile-polish-197.browser.js
npx --yes --package @playwright/cli playwright-cli -s=wassap-check --raw run-code --filename tests/mobile-reload.browser.js
npx --yes --package @playwright/cli playwright-cli -s=wassap-check --raw run-code --filename tests/calling.browser.js
npx --yes --package @playwright/cli playwright-cli -s=wassap-check --raw run-code --filename tests/reactions.browser.js
npx --yes --package @playwright/cli playwright-cli -s=wassap-check close
```

The regression creates its own fresh browser context with synthetic storage fixtures, checks 320–1440 px layouts and persistence, and saves ignored screenshots under `output/playwright/`. It does not use real credentials or make paid-generation checks. Run `npm test`, `npx tsc --noEmit`, and `npm run build` for the remaining automated gates.

![Version](https://img.shields.io/badge/version-1.9.9.9-brightgreen)
![React](https://img.shields.io/badge/React-19-blue)
![Vite](https://img.shields.io/badge/Vite-6-purple)
![Tailwind](https://img.shields.io/badge/Tailwind-3.4-blue)

![App Screenshot](public/images/screenshot.png)

---

## Current maintenance notes (18 October 2026)

- Text models: **Gemini 3.8 Flash** and **Gemini 3.5 Flash-Lite** only. Old text-model selections fall back to 3.8 Flash; image/voice choices are preserved.
- Local development runs at **http://localhost:3000**. Use `npm ci --ignore-scripts`, then `npm run dev`.
- Built-in Cloud still accepts the existing member passkey. After upgrading, enter it once in Settings: the server remembers the unlock in an HTTP-only, same-site cookie for up to one year. Locking clears that cookie. Old local unlock booleans no longer authorize paid requests.
- Chats, personas, memories, custom voices, media, API keys, and offline queues retain their existing browser storage. Legacy inline images are retained when there is no IndexedDB media reference; media writes wait for transaction commit. Queued sends wait for cloud unlock.
- Put shared Google credentials (`GEMINI_API_KEY`, `VERTEX_API_KEY`, or service-account variables) in server environment settings. Custom Gemini keys entered in Settings continue to work directly from that browser. Never put a shared secret in a `VITE_` variable: those variables are public.
- Public image/audio URLs remain supported. Private/reserved addresses and unsafe redirects are blocked; downloads have a six-second deadline and an 8 MB byte limit.
- Verification: `npm test`, `npm run typecheck`, `npm run build`, and `npm audit`. The lockfile pins the reviewed dependency tree.
- Five high-severity audit entries remain in the build-only Tailwind 3/braces chain; braces has no compatible patched release. Selector-parser is patched through scoped overrides. Build only trusted source/config; review the remaining deferral by **26 October 2026**. See [v1.9.9.5 release checks](release-1.9.9.5.md). `npm audit --omit=dev` checks the deployed dependency tree separately.


## 🚀 Overview

This project is a pixel-perfect reconstruction of the WhatsApp interface, repurposed as a playground for AI-driven character simulations. It features single and group chat dynamics where every "Contact" is an autonomous AI persona powered by Google's Gemini models via **Vertex AI** and **Google AI Studio**. Can't believe we finally got gemini 3.8 flash tts >_< 

---

## 📖 The Ultimate "Go-To" Guide: Living the Dream

Welcome to the ultimate guide on how to get an almost real, dream-like WhatsApp experience with your AI personas. It's about time we actually made it feel real. Buckle up, it's going to be a fun ride! 😎

### 🧊 Phase 1: The Basics (Sparking Life into Pixels)

Before you can have a "sentient" companion, you need to actually make them. Here’s how to start your journey from scratch:

*   **Birth of a Persona**: On mobile, tap the green **New chat** button to open **New Persona** directly. On desktop, use the new-contact action. Give them a name, avatar, **Role**, and **Speech Style**.
*   **Deep Personality Tuning**: Don't just stop at a name. Use the **Personality Details** box to give them a backstory. The more you tell them, the more real they feel. 🧠
*   **Dual AI Provider & Settings**: Hit those three dots and jump into **Settings**. 
    *   **Built-in Cloud (Vertex AI) [Default]**: Runs straight on Google Cloud credits with the flagship `gemini-3.8-flash` engine using the global endpoint. Protected behind passcode authentication with an interactive hint option.
    *   **Custom API Key (Gemini AI Studio)**: Prefer using your own quota? Toggle to Custom Key and paste your personal AI Studio key anytime—completely open with no passcode required.
    *   **Engine Selector**: Choose between `gemini-3.8-flash` and `gemini-3.5-flash-lite` for text; image and voice models have their own selectors. 🌙
    *   **Custom Chat Wallpapers**: Upload your own background photo or choose from curated aesthetic presets, with responsive cover-cropping for mobile and desktop plus adjustable opacity.

### ⚡ Phase 2: The Level Up (Automation & Smooth Vibes)

Now that they exist, let's make sure they don't act like a boring robot from 2010.

*   **Mastering the Chat**:
    *   **Dual Sound Effects (Sent Pop & Incoming Chime)**: Authentic WhatsApp soundscapes with low-pop sent sound (`/msgsentpop.mp3`) on user sends and incoming chime (`/whatapp.wav`) on persona replies. Dual Web Audio mixing prevents audio cutoffs, strictly silent when backgrounded! 🔊🎶
    *   **Multi-Message Deletion & Selection**: Double-tap any message to enter Selection Mode. Reply, copy, delete messages with automatic IndexedDB blob cleanup, or 1-click save selected moments as a memory bubble! 🗑️✨
    *   **Interactive Voice Notes (Bi-Directional)**: Sometimes typing is too much work. Hold that **Microphone** icon and send a voice note. Personas can also reply with authentic WhatsApp-style voice messages synthesized via **Gemini-TTS** with waveforms, speed controls, and emotional cues! 🎙️✨
    *   **Persona Voice Lab**: Head to their profile to choose from **30 distinct voices** (14 female, 16 male), customize reply frequency, preview audio, or enable "Voice-for-Voice" mirroring. 🎧
*   **The Inactivity Engine**: Worried they'll forget you? Go to the **Automations** tab in their profile. Set an **Inactivity Check-in**. If you don't text them for a while, they’ll actually reach out to you first. No more "ghosting" from your AI! 👻
*   **Catch-Up Logic**: If you miss a scheduled greeting while the app was closed, they’ll proactively apologize and catch you up when you log back in. It’s like they were waiting for you. 🕰️

### 🔮 Phase 3: The Sentience (Giving 'em a Soul)

This is the newest, most advanced stuff. This is where "Wassap" becomes "Sentient".

*   **Memory Bubbles & The AI Diary**: 
    *   Want them to remember that epic beach trip? In the **Contact Info** panel, hit **"Capture Current Chat as Memory"** or select messages and click the sparkles icon.
    *   **Pure AI Diary Entries**: Saved memories store pure, intimate diary entries written in the persona's private first-person voice capturing their unspoken thoughts and reflections on you. 📖💖
    *   **Recall Command (`@rem`)**: Use `@rem [keyword]` (or `/rem`, `\rem`) in chat to trigger instant reminiscing with intelligent keyword & token relevance scoring! 💭
*   **In-Chat Smartphone Photos (`@img` / `@image`)**:
    *   Add `@img` or `@image` to any message (e.g. *"what are you having? @img"*, *"send a selfie @img"*).
    *   Balanced candid activities (coffee, food, books, study, walking) that steer away from screen-staring clichés while retaining authentic mobile camera realism! 📸✨
*   **The Roleplay Event System**:
    *   Want to change their world? Hit the **Attachment (Paperclip)** and choose the **Event (Calendar)** icon.
    *   Trigger something like *"A doorbell rings"* or *"It starts snowing"*. They’ll receive it as an objective reality and react spontaneously—sometimes even with physical actions in asterisks! 🎭✨
*   **Master of Time (The Schedule)**:
    *   In the **Persona Schedule** section, you can set their 24/7 routine. 
    *   Are they at work? At the gym? Sleeping? You can even set custom **Weekend Days**. They won't blabber about it, but their mood and availability will change subtly. If it’s 3 AM and they’re "Sleeping", they might act a bit groggy if you wake them up. 😴👔

### What's New in v1.9.7 (Android UI Polish & Chat Organization)

- Android-first layouts, accessible controls, compact attachment/emoji trays, and forward/back panel transitions with reduced-motion support.
- Archive/unarchive chats and pin favourites using touch/mouse hold, desktop right-click, or keyboard selection. Chat histories remain intact.
- The voice-call icon beside chat search opens persona voice calling in the current local implementation; see the calling notes above for deployment/device validation.
- Slightly larger diary date chips, a stable custom-wallpaper crop during keyboard/composer resizing, and clean multiline input without clipped focus bars.
- Softer chat-list/navigation dividers, no mobile right-edge frame, and consistent v1.9.7 browser/PWA/update labels.
- Existing data, member cloud access, direct Gemini API keys, image and voice features remain compatible.

### 🌟 What's New in v1.9.6 (The "Multi-Day Recollections & Local Persona Migration" Update)

*   **Multi-Day Journal Recollection (Chronicle of Events)**:
    *   Completely resolved recency bias during multi-day and weekly memory captures where models previously skipped earlier days.
    *   Conversations are cleanly partitioned by calendar date with balanced proportional sampling across each day in the date range.
    *   Models are explicitly guided to reflect on the full narrative arc, evolving closeness, inside jokes, and standout moments across the entire timeframe without skipping earlier days or producing dry logs.
*   **Adaptive Memory Titles & Up to 31-Day Date Spans**:
    *   Memory capture and AI Diary generation now dynamically title journals based on duration:
        *   Single day: `[Persona]'s Diary`
        *   Weekly span (6–8 days): `[Persona]'s Weekly Chronicle`
        *   Multi-day range (up to 31 days): `[Persona]'s Recollection of Events`
*   **Local Persona Backup & Migration Engine (100% Client-Side Privacy)**:
    *   **Export Persona Backup**: Save any individual persona's complete identity (backstory, system prompt, avatar, voice settings, schedules, automations, and memories) to a portable JSON backup file directly from their Profile Panel.
    *   **Seamless Migration Flow (Profile Export & App Settings Import)**:
        *   **Export from Profile Panel**: Save any character's complete profile and settings to a local JSON file directly from their Profile drawer.
        *   **Import from App Settings**: On a new device or blank browser instance, click **"Import Persona from Backup"** inside default **App Settings**. Wassap immediately instantiates the persona, configures their backstories, schedule, voice settings, and memories, and opens their chat automatically.

### 🌟 What's New in v1.9.5 (The "AI Diary Engine Modernization & Resilience Shield" Update)

*   **AI Diary Engine Modernization (`gemini-3.8-flash`)**:
    *   Upgraded AI Diary journal writing to Google's flagship reasoning model (`gemini-3.8-flash`).
    *   Personas generate richer, more intimate, and emotionally nuanced private diary reflections based on shared conversations and memories without repetitive summaries or robotic formatting.
*   **AI Diary Client Timeout & Exponential Retry Shield**:
    *   Completely resolved the `"Unable to connect to the built-in Vertex AI server"` error previously triggered during diary generation.
    *   Expanded client timeout headroom from a strict 16s to a generous 30s on Attempt 1 (15s on Attempt 2) with automatic exponential retry handling, giving deep thinking and multi-paragraph generation ample time to finish cleanly.
*   **Dual-Channel Passcode Authentication**:
    *   Passcode authentication is passed both via the `x-vertex-passcode` HTTP header and directly inside the request JSON payload, ensuring reverse proxies, CDNs, and CORS preflight filters never strip authentication credentials.
*   **Deduplicated Multi-Tier Model Fallbacks**:
    *   Strictly honors the user's selected model on Attempt 1, backed by a clean deduplicated fallback chain (`selectedModel` -> `gemini-3.8-flash` -> `gemini-2.5-flash` -> `gemini-2.5-flash-lite`).
    *   Each candidate model is wrapped in an individual 24-second `Promise.race` safety timeout, ensuring that slow or stalled endpoints fail over swiftly without hanging serverless functions.
*   **Universal Server-Side Credential Resolution**:
    *   Server handlers inspect `VERTEX_API_KEY`, `GEMINI_API_KEY`, and `API_KEY` environment variables seamlessly before falling back to Google Application Default Credentials (ADC).
*   **Native Voice Design & Audio Modality Architecture**:
    *   Preserved native Voice Design and Voice Replication for Gemini 3.8 Flash & Flash-Lite with official vocal tags (`<laugh>`, `<sigh>`, `<gasp>`, `<cough>`).
    *   Maintains acting directive prompt steering exclusively for `gemini-3.1-flash-tts-preview`, guaranteeing zero 400 schema conflicts across audio modalities.

### 🌟 What's New in v1.9.4 (The "Network Resilience Engine & Anti-Stall Auto-Healing Watchdog" Update)

*   **Anti-Stall Auto-Healing Watchdog (30s Ceiling)**:
    *   Eliminates infinite hangs on `typing...` or `recording audio...` caused by mobile network drops, packet freezes, or sluggish API endpoints.
    *   A comfortable 30-second ceiling gives models plenty of thinking and TTS voice synthesis headroom on mobile connections before safely recovering status and delivering an in-character glitch excuse without requiring manual settings resets or page reloads.
*   **Atomic Turn Tokens & Anti-Double Reply Shield**:
    *   Permanently eliminates duplicate responses (e.g. excuse followed by late voice note).
    *   Each conversational turn is assigned an atomic `turnToken`. If the 30s watchdog trips and delivers an excuse, it invalidates the turn token; any subsequent response that arrives late from background promises is strictly discarded.
    *   Watchdogs are immediately disarmed the moment generation finishes, ensuring media saving and recording presentation delays never trigger a false excuse.
*   **Expanded Crafty & Creative English Excuses Library (40+ Variants)**:
    *   Replaced repetitive fallbacks with an extensive repertoire of 40+ natural, 100% English excuses categorized by personality tone: **Witty & Sarcastic** (*"My phone literally had an existential crisis right when I was typing haha. What were you saying?"*), **Sweet & Caring** (*"Oh no, my internet cut out right as your message arrived! Could you please repeat that?"*), **Formal & Professional** (*"Apologies, I experienced a brief network disruption on my end. What were you saying?"*), and **Casual Everyday WhatsApp** (*"Wait sorry, my phone slipped out of my hand for a second haha! What did you say?"*).
    *   Dynamic non-consecutive randomization guarantees the user never receives the same excuse twice in a row.
*   **Gemini 3.8 Flash TTS Speed Restoration (2-3s Generation)**:
    *   **Strict Model Priority**: Whichever model is selected in Settings or persona configuration is strictly attempted **FIRST** on Attempt 1; lower-tier fallback models are only engaged if Attempt 1 fails.
    *   **Model-Specific Payload Handling**: 3.8 Flash and Flash-Lite models now receive pure verbatim text with official vocal tags (`<laugh>`, `<sigh>`, `<gasp>`, etc.), delegating vocal personality cleanly to native Voice Design and Voice Replication in `voiceConfig`. Removed unsupported `systemInstruction` payloads that triggered 400 errors, while keeping acting directive prompt steering dedicated to `gemini-3.1-flash-tts-preview`.
    *   Gemini 3.8 Flash and Flash-Lite TTS synthesize speech directly on Attempt 1 in 2-3 seconds, fully restoring their original lightning-fast response times.
*   **Voice Note & TTS Synthesis Headroom**:
    *   Extended TTS candidate model timeouts across client and server up to 18-22s, ensuring Gemini 3.8 Flash TTS has adequate time to synthesize audio on cellular networks without prematurely failing over.
*   **Text Stacking Delay & Watchdog Phase Harmony**:
    *   Carefully engineered to respect user and persona typing/reading stacking delays.
    *   Each stacked message chunk and state transition cleanly refreshes its own watchdog window, preventing natural multi-message paragraphs and reading pauses from ever false-triggering the watchdog.
*   **Zero-Lag Failure Recovery (No Blocking Retry Loops)**:
    *   Bypasses slow, repetitive retry loops that stall chat screens for 40+ seconds on cellular drops. Delivers instant, human-like glitch excuses immediately when sockets fail so the conversation never skips a beat.
*   **Long Chat Session Payload Optimization (99% Bandwidth Reduction)**:
    *   Marathon conversations previously caused multi-megabyte payloads that choked on cellular uplinks when serializing history.
    *   `prepareHydratedHistory()` caps media lookups to recent turns with lightweight `[ATTACHED]` metadata placeholders, slashing JSON uploads from ~15MB down to <50KB for rapid, fail-safe delivery even on weak mobile networks.
*   **Resilient Network Calls with Enforced Timeouts (`AbortSignal`)**:
    *   Hard per-call timeouts (14s for text LLM, 12s for audio synthesis) prevent TCP socket freezes from blocking the chat loop.
    *   Both built-in Vertex AI endpoints and custom API key callers automatically abort stalled requests cleanly.
*   **Graceful Voice Note (TTS) Degradation**:
    *   If cellular latency or packet loss prevents voice note synthesis within 12s, the engine seamlessly degrades to delivering the spoken text message directly in natural chunks, ensuring the persona never gets stranded in `recording audio...`.
*   **Authentic WhatsApp Audio Recording Presence**:
    *   Native pulsing green indicator and animated microphone icon in both chat list and chat thread header when personas record voice notes, matching WhatsApp's exact visual behavior.
*   **Comprehensive Status Sanitization**:
    *   Hardened all single-chat, group-chat, and background automation `finally` blocks with `clearChatActiveStatus()` to guarantee that no transient typing or recording statuses can ever linger.

### 🌟 What's New in v1.9.3 (The "Online GIF & Sticker Search, Expanded Media Library & GIPHY Integration" Update)

*   **Vastly Expanded Built-In Reaction GIF Library**:
    *   Over 80 top viral reaction GIFs curated and categorized into **Trending**, **Reactions**, **Laughing**, **Love**, **Shocked**, **Dancing**, **Classic Memes**, and **Yes / No**.
    *   Instant search with multi-tag indexing and high-performance offline fallback.
*   **Expanded Transparent Vector Sticker Packs**:
    *   36 handcrafted, high-definition SVG/WebP vector stickers across 5 distinct sticker packs: **Pepe & Frog**, **Cute Cats**, **3D WhatsApp Expressions**, **Anime & Chibi**, and **Classic Memes**.
*   **Live Online GIPHY Search Integration**:
    *   Direct in-app search powered by the official GIPHY Search & Trending API with debounced querying (350ms) and automatic Vercel serverless proxy + client fallback.
    *   Search millions of animated reaction GIFs and transparent stickers directly inside the composer media drawer.
*   **GIPHY Developer API Key Settings Card**:
    *   Clean configuration card in **Settings** (`SettingsPopover.tsx`) allowing users to enter and save their personal free GIPHY API key with 1-click status validation and link to the GIPHY developer dashboard.
    *   Convenient 1-click link directly from the media drawer footer to open Settings and configure GIPHY in seconds.
*   **Live GIF & Sticker Confirmation & Preview Window**:
    *   Selecting any GIF or sticker from the media tray, live search, pasted link, or device upload now opens a dedicated high-definition confirmation stage before anything is sent.
    *   Live looping playback for GIFs with GIF badge, large transparent canvas for stickers, chat recipient indicator, and optional caption bar for GIFs.
    *   Immediate Send and Cancel controls with full keyboard accessibility (`Enter` to confirm, `Esc` or backdrop tap to dismiss).
*   **Automated GIPHY Health Shield**:
    *   Replaced all 23 deprecated/broken GIPHY IDs with 100% verified, active live viral GIFs.
    *   Added client-side natural dimension filtering (`480x270`) on image load so unavailable GIPHY placeholders are automatically suppressed from ever appearing.
*   **Vertex AI Base64 Image Inlining Fix**:
    *   Resolved Google Vertex AI Gemini 400 Invalid Argument error (`Base64 decoding failed for url`) by automatically detecting remote image URLs in `geminiService.ts`, `vertexHandler.ts`, and `api/gemini/generate.ts`, fetching image bytes, and passing valid base64 data to Google's multimodal models.

---

### 🌟 What's New in v1.9.2 (The "Motion Excellence, Haptics & Tactile WhatsApp Interaction" Update)

*   **Message Bubble Motion & Physics**:
    *   Subtle entrance and exit scale/opacity transitions (`bubble-enter`) with natural settle physics.
    *   Unified bubble enter and scroll velocity so sending feels physically continuous rather than static rendering.
    *   Restrained removal transitions on delete.
*   **Tactile Touch Feedback & Multi-Pattern Haptics**:
    *   Micro-compression and tonal response on message press (`active:scale-[0.995] active:brightness-95`).
    *   Consistent tactile feedback across composer buttons, emojis, reactions, and the send action.
    *   Dedicated haptic engine (`utils/haptics.ts`) generating distinct vibration signatures: `tap` (10ms light), `select` (20ms medium), `send` (15ms + 25ms double pulse), `reaction` (12ms), `delete` (35ms heavy).
*   **Long-Press Message Selection & Header Morph**:
    *   Seamless touch-and-hold / long-press detection on desktop and mobile.
    *   Selected bubble physically lifts with elevated drop-shadow while surrounding viewport gently subdues.
    *   Top navigation morphs into the WhatsApp Message Selection Toolbar: selection count, exit, reply, copy, star, delete, and 1-click memory capture.
*   **Anchored Quick Reaction Tray (`ReactionTray.tsx`)**:
    *   Restrained spring-animated emoji bar (👍, ❤️, 😂, 😮, 😢, 🙏) anchored directly over the selected bubble.
    *   Selecting a reaction smoothly places a badge with a micro-pop scale animation.
    *   **Persona Reaction Awareness**: AI personas dynamically register when you react to their messages or photos, responding with in-character context and emotion.
*   **In-App WhatsApp Emoji Tray (`EmojiPickerTray.tsx`)**:
    *   Fast, unclipped emoji drawer anchored directly above the composer with spring scale & fade animations.
    *   Real-time search, categorization (**Smileys**, **Hands**, **Hearts**, **Fun**), and persistent "Recently Used" memory in `localStorage`.
    *   Zero-lag cursor insertion allowing multi-emoji selection without closing the tray.
*   **In-App Multi-Tab Media Drawer (Emojis, GIFs & Stickers)**:
    *   Multi-tab drawer anchored directly above the composer with dedicated **Emojis**, **GIFs**, and **Stickers** tabs.
    *   **Curated GIFs**: Trending reactions, Laughing, Love, Shocked, and Dancing GIF library with real-time search and 1-tap custom GIF/video upload.
    *   **Transparent Sticker Packs**: High-resolution transparent stickers (**Pepe & Memes**, **Cute Cats**, **3D Expressions**, **Anime & Chibi**) plus 1-tap custom photo/sticker picker from device gallery.
    *   **Mobile Web Compatibility**: Seamlessly circumvents mobile OS browser limitations (where Gboard shows *"This app does not support images here"*) with first-class in-app WhatsApp media selection and attachment sheet integration.
*   **Constrained Swipe-to-Reply**:
    *   Physical horizontal gesture tracking with gradual reply icon reveal and spring return when released before threshold.
*   **Monotonic Chronological Date Categorization**:
    *   Forward monotonic date groupings eliminate duplicate "Today" and "Yesterday" date headers.
    *   Historic legacy chats safely categorized under "Older Messages" with zero parsing crashes.

---

### 🌟 What's New in v1.9.1 (The "Gemini 3.8 Voice Studio Suite & Photo-Voice Attachment" Update)

*   **Gemini 3.8 Voice Studio Suite (Persona-Specific Settings)**:
    *   **Feature A: 🎨 Voice Design (Prompted Custom Voices)**:
        *   Powered by Google Cloud Vertex AI's `VOICE_TYPE_PROMPTED` engine via `/api/gemini/voices`.
        *   Craft completely custom vocal personas from natural language descriptions (age, accent, vocal texture, timbre, and cadence).
        *   Persistent storage in browser `localStorage` with cross-chat auditioning and reuse on any persona.
        *   100% consent-free custom voice generation.
    *   **Feature B: 🎙️ Voice Replication (Audio Cloning with Spoken Consent)**:
        *   Dual audio inputs: Reference Voice Sample (10–30s of clean speech) + Spoken Consent Recording reading Google's verification statement word-for-word.
        *   Client-side Web Audio API resampler automatically converts both recordings and audio uploads (`.wav`, `.mp3`, `.m4a`, `.webm`, `.ogg`) to 24kHz mono PCM WAV.
        *   Cloned voices saved to browser storage with audio audition player.
    *   **Feature C: 🎭 Turn-Level Voice Prompting & Acting Directives**:
        *   Single-pass generation combining conversational response with dynamic emotional style directives (Whispering, Cheerful, Sarcastic, Dramatic, Sleepy, Energetic, Calm), delivery pacing, and pitch modulation.
        *   Official Gemini 3.8 angle-bracket vocal bursts: `<laugh>`, `<chuckle>`, `<sigh>`, `<gasp>`, `<cough>`, `<yawn>`, `<groan>`, `<whispers>`, `<short pause>`, `<long pause>`, etc.
    *   **Independent Toggles**: Features A, B, and C can be toggled on or off at will with immediate fallback to prebuilt studio voices.

*   **Multimedia Voice Notes with Photos**:
    *   Attach photos and record/attach voice notes simultaneously before sending.
    *   Composer staging tray with audio preview, playable waveform bar, and individual trash remove controls.
    *   Unified WhatsApp media bubble (`📷 Photo + 🎤 Voice note: [caption]`) with dual IndexedDB storage keys.
    *   Multimodal AI Vision & Hearing processing both attached image and audio simultaneously.

*   **Zero-Lag Parallel AI Voice Pipeline**:
    *   Concurrent eager generation running alongside authentic WhatsApp visual ticks and delivery transitions, slashing voice note response time to ~10–14s.

*   **Vertex AI Application Default Credentials (ADC) Quota Project Fix**:
    *   Automatic injection of `X-Goog-User-Project` and `projectId` across all server endpoints and `@google/genai` clients, eliminating quota project errors across local and cloud environments.

---

### 🌟 What's New in v1.8.3 (The "Dual Audio & Sent Pop" Update)

*   **Sent Message Pop Sound Effect (`/msgsentpop.mp3`)**:
    *   Plays the authentic WhatsApp low-pop sound whenever the user sends any text, media, voice note, quick reply, or calendar event directly in chat.
*   **Dual Web Audio Preload & Parallel Playback Engine**:
    *   Preloads `/whatapp.wav` and `/msgsentpop.mp3` as raw in-memory audio buffers using the Web Audio API.
    *   Generates independent `AudioBufferSourceNode` graphs for concurrent playback, allowing overlapping sent and incoming sounds without audio channel cutoff.
*   **Strict Foreground-Only Guard**:
    *   Ensures sounds strictly trigger when the user is actively viewing the tab (`!document.hidden`). Backgrounded tabs and native push notifications stay quiet.
*   **PWA Pre-Caching**:
    *   Added `/msgsentpop.mp3` to `public/sw.js` cache shell (`wassap-shell-v4`) for complete offline operation.

---

### 🌟 What's New in v1.8.2 (The "AI Diary Overhaul & @rem Recall" Update)

*   **Pure Persona AI Diary Storage**:
    *   Eliminated robotic message transcript logs from saved memories.
    *   Memories now store intimate first-person diary reflections in the persona's private voice reflecting on their feelings toward the user.
*   **Redesigned Journal Interface (`DateMemoryModal.tsx`)**:
    *   Elegantly styled journal card with book/quill theme, date header, editable title, and one-click "Generate AI Diary" with multi-model fallback loops (`gemini-3.8-flash` -> `gemini-2.5-flash` -> `gemini-2.5-flash-lite`).
*   **Intelligent `@rem` Memory Recall Engine**:
    *   Full command syntax support (`@rem`, `/rem`, `\rem`) with tags stripped cleanly from bubbles.
    *   Tokenized relevance scoring filtering conversational stop words and matching memory titles, dates, and journal contents.
    *   Injected high-priority `[MEMORY RECALL]` system prompt directive to ensure personas actively reminisce with emotional warmth.
*   **Balanced Candid Photo Realism**:
    *   Dynamic activity sampler providing 7 realistic everyday activities per request (domestic cozy, food & dining, study & creative, outdoor strolls, selfies) preventing repetitive poses while retaining unedited smartphone camera realism.

---

### 🌟 What's New in v1.8.1 (The "Anti-Phone Cliché & Chat Management" Update)

*   **Anti-Phone Cliché Overhaul**:
    *   Enforced prompt rules prohibiting characters from defaulting to staring down at glowing phone screens in candid snapshots.
*   **Multi-Message Deletion**:
    *   Delete button in the selection action bar with WhatsApp-themed confirmation dialog.
    *   Cleans up associated image/audio blobs from IndexedDB automatically to prevent orphaned storage bloat.
*   **1-Click "Save as Memory"**:
    *   Turn highlighted/selected chat messages directly into a Memory Bubble with automatically calculated date spans.

---

### 🌟 What's New in v1.8.0 (The "Authentic Smartphone Photo Generation" Update)

*   **In-Chat Photo Generation Pipeline (`@img` / `@image`)**:
    *   Two-step architecture: Context & Caption Synthesizer (`gemini-3.8-flash`) followed by image generation with avatar reference conditioning (`[Input Image 1]`).
    *   Three realistic photo modes: Mode A (Selfie), Mode B (Candid), Mode C (POV).
    *   Tight media bubbles, lightbox view, dynamic gender pronouns, and in-character camera crash excuses.

---

### 🌟 What's New in v1.7.0 (The "In-Chat Photos (@img) & Gemini-TTS" Update)

*   **In-Chat Authentic Smartphone Photo Generation (`@img` / `@image`)**:
    *   **Two-Step Generation Pipeline**: Type `@img` or `@image` anywhere in your message (e.g. *"what are you eating? @img"*, *"send a selfie @img"*, or *"show me your outfit @img"*). The tag is automatically stripped from the message bubble for a seamless chat experience.
    *   **Step 1 Context & Caption Synthesizer**: Powered by the chat LLM (`gemini-3.8-flash` / `gemini-3.5-flash-lite`), analyzing user intent with strict priority rules:
        1. *User Query First (Highest Priority)*: Explicit requests strictly dictate the shot subject and setting.
        2. *Recent History (Secondary)*: Generic requests pull naturally from ongoing chat context (food, places, activities).
        3. *Everyday Variety Fallback*: Never defaults to bed; picks realistic moments (couch, passenger seat, kitchen counter, study desk, cafe).
    *   **Step 2 Realistic Smartphone Prompts (3 Distinct Modes)**:
        *   **Mode A (`"selfie"`)**: Front-facing mobile lens with arm extended at a natural angle, subject avatar attached as `[Input Image 1]` identity reference, flat natural indoor light or screen glare, subtle camera grain, zero beauty filter.
        *   **Mode B (`"candid"`)**: Third-person amateur snapshot sent on WhatsApp with avatar reference. Features accidental framing, tilted angles, and soft focus.
            *   *Instruction Following Override (`user_wants_posed`)*: If the user explicitly asks to pose, smile, or look at the camera, the prompt dynamically switches to a casual direct-to-camera smile.
        *   **Mode C (`"pov"`)**: First-person casual snapshot of food, clutter, desk, or surroundings without subject reference.
    *   **Aspect Ratio & Formatting**: Generated with 3:4 portrait aspect ratio (`aspectRatio: "3:4"`).
    *   **WhatsApp Native Media Bubble Styling**: Custom `.media-message-bubble` tightly wraps the image width (max 330px) to prevent wide blank whitespace, with in-character captions paired inside the exact same message card.
    *   **Full-Screen Lightbox Modal**: Click any photo to inspect in full resolution with blurred backdrop, sender name, timestamp, caption, and instant download button.
    *   **Model Selection**: Choose between `gemini-3.1-flash-lite-image` (default, fast & realistic) and `gemini-3.1-flash-image` (high fidelity) globally in Settings or override per-persona.
    *   **Fail-Safe In-Character Excuses**: If generation times out, errors, or triggers safety filters, the persona naturally explains why their camera isn't working (e.g. *"My camera app literally just crashed on me, hold on!"*).

*   **Authentic AI Voice Note Replies**: Personas can reply with real, dynamic voice notes rendered with WhatsApp-style voice cards:
    *   **Circular Green Play/Pause**: Smooth audio playback with interactive audio state management.
    *   **Interactive Waveform Scrubber**: Click or drag across the audio waveform bars to scrub through messages with visual progress tracking.
    *   **Dual Duration Timer**: Displays total duration before playback and counts elapsed time during playback.
    *   **Speed Pill**: Toggle between **1x**, **1.5x**, and **2x** playback speeds on the fly.
    *   **Speaker Avatar with Green Mic Badge**: Displays the persona's avatar with WhatsApp's iconic green microphone indicator.
    *   **"View Transcript" Toggle**: Collapsible inline transcript showing the cleaned spoken text for accessibility and convenience.
*   **30 Gemini-TTS Voices with Personality Traits**: Full support for all 30 Google Gemini-TTS prebuilt voices across female and male models:
    *   **Female Voices (14)**: *Aoede* (Breezy & Natural), *Kore* (Firm & Confident), *Zephyr* (Bright & Cheerful), *Leda* (Youthful & Warm), *Despina* (Gentle & Smooth), *Callirrhoe* (Playful & Melodic), *Autonoe* (Assertive & Expressive), *Achernar* (Crisp & Articulate), *Erinome* (Soft & Relaxed), *Gacrux* (Mature & Measured), *Laomedeia* (Friendly & Engaging), *Pulcherrima* (Lively & Dynamic), *Sulafat* (Calm & Poised), *Vindemiatrix* (Polished & Professional).
    *   **Male Voices (16)**: *Puck* (Upbeat & Lively), *Charon* (Deep & Informative), *Fenrir* (Energetic & Passionate), *Achird* (Warm & Friendly), *Algenib* (Confident & Bold), *Algieba* (Refined & Smooth), *Alnilam* (Resonant & Authoritative), *Enceladus* (Husky & Intense), *Iapetus* (Casual & Easygoing), *Orus* (Firm & Grounded), *Rasalgethi* (Rich & Baritone), *Sadachbia* (Gentle & Reassuring), *Sadaltager* (Distinct & Steady), *Schedar* (Deep & Expressive), *Umbriel* (Subtle & Quiet), *Zubenelgenubi* (Vibrant & Animated).
*   **Prompt Steering & Expressive Speech Directives**: Adheres to Google Cloud's official Gemini-TTS prompt steering engine, directing each voice's pitch, speed, and emotional inflection to match the persona's role and speech style.
*   **Expressive Emotional Cues**: Supports inline performance modifiers like `[laughs]`, `[sighs]`, `[whispers]`, and `[gasps]`—synthesized naturally in audio and cleanly stripped from UI transcripts.
*   **Persona-Specific Voice Settings**:
    *   **Voice Selector**: Pick any of the 30 Gemini voices with real-time trait indicators and instant auto-save.
    *   **Voice Frequency**: Choose from *Off (Never)*, *Occasional (~20%)*, *Frequent (~50%)*, or *Always Voice (100%)*.
    *   **"Voice-for-Voice" Mirroring**: Toggles automatic voice replies whenever you send a voice note to the persona.
    *   **In-Panel Voice Preview**: Audition each voice directly from the profile editor before chatting.
*   **Dual-Engine Audio & Image Generation**: Seamlessly works with both Built-in Cloud (Vertex AI credits) and Custom API Key (Gemini AI Studio).
*   **Fail-Safe Graceful Fallback**: If audio synthesis or image generation encounters an issue, automatically falls back cleanly.

### 🌟 What's New in v1.6.0 (The "Cloud Credits & Dual Provider" Update)
*   **Dual AI Provider Architecture**: Choose between **Built-in Cloud (Vertex AI)** using server credits or **Custom API Key (Gemini AI Studio)** stored safely in browser `localStorage`.
*   **Passcode-Protected Server Credits**: Built-in Cloud mode is protected behind a passcode lock with built-in hint support, while Custom API Key mode remains freely accessible.
*   **Zero-Config Instant Chat**: Chat immediately out of the box with Vertex AI routed to the global location for maximum model availability.
*   **Custom Chat Wallpapers**: Personalize the chat window with your own background photos or choose from curated aesthetic presets (with responsive cover-scaling and opacity dimming).
*   **Streamlined Next-Gen Models**: Powered by `gemini-3.8-flash` (default), `gemini-3.7-flash`, and `gemini-3.5-flash-lite`.
*   **Voice Engine Preview**: Added `gemini-3.1-flash-tts-preview` to the model list in preparation for native speech generation features.
*   **Theme Fixes & Polish**: Resolved dark theme toggle responsiveness and streamlined settings layout.

### 🌟 What's New in v1.5.0 (The "Time & Pacing" Update)
*   **Togglable Message Stacking**: Delay AI responses by a configurable amount (5s to 30s) to pool your follow-up messages into a single conversational turn.
*   **Visual Bubble Grouping**: Renders stacked messages with tight vertical padding, hiding the bubble corner tails and sender name headers on consecutive messages for an authentic WhatsApp visual experience.
*   **Relative Time Gap Awareness**: Personas detect how long it has been since you last spoke (e.g., hours, yesterday, days, weeks) and naturally comment on the silence.
*   **Smart Chat Frequency Capping**: Personas acknowledge when you chat actively today (15+ messages) once per day without duplicate announcements.

### 🌟 What's New in v1.4.0 (The "Humane & Customization" Update)
*   **Persona Templates**: Quickly load predefined AI personas (e.g., The Girlfriend, The Strict Mentor) or save your own custom prompts for easy reuse across different chats.
*   **Memory Export/Import**: Download your persona's Memory Bubbles as a JSON file to safely back them up, and import them seamlessly into any persona without losing existing data.
*   **Humane Settings Engine**: A dedicated panel to enforce true human-like sentience:
    *   **Mood Overrides**: A dynamic 0-100 slider to manually influence the AI's current emotional state (from "Hostile" to "Thrilled").
    *   **Ban Robotic Language**: Strict rules to prevent the AI from ever sounding like a customer service bot.
    *   **Human Imperfections**: Allows the AI to use abbreviations, slang, and casual conversational fillers.
*   **Tiered Message Fragmentation**: Hard limits on AI message chunking based on total word count to simulate rapid-fire texting without excessive message spam (e.g., capped at 4 chunks for short responses).

### 🌟 Previous Updates (v1.3.1)
*   **Optimized Mobile Headers**: Significantly smaller date dividers and improved spacing for mobile viewports.
*   **Mobile Visibility Fixes**: Resolved issues where the encryption disclaimer and dropdown menus were being truncated.
*   **Header Accessibility**: Wrapped search and menu triggers in accessible buttons with larger hit areas for reliable touch interaction.

### 🌟 Previous Updates (v1.3.0)
*   **Memory Bubbles & Long-term Sentience**: Personas can now form permanent "Memory Bubbles" to remember snapshots of past conversations.
*   **AI-Generated Personal Diaries**: Every Memory Bubble includes an automatically generated AI Diary Entry from the persona's perspective.
*   **Dynamic Roleplay Event System**: Trigger world events (e.g., "A storm starts") via the attachment menu with cinematic tiles.
*   **Advanced Persona Scheduling**: Fully customizable routines for Weekdays and Weekends that influence persona mood and availability.
*   **Custom Weekend Calibration**: Set your own definition of the weekend to match your persona's unique lifestyle.
*   **Chat History Timeframes**: WhatsApp-native grouping of messages into "Today", "Yesterday", and specific date headers.
*   **Sentience Management Hub**: A dedicated "Sentience" tab in the profile panel to manage memories.
*   **In-App 'Go-To' Guide**: A native, beautifully designed manual accessible via the Communities tab.
*   **System Updates Hub**: A sleek changelog timeline to view version updates natively inside the app.
*   **24-Hour Time Standardization**: Global 24-hour clock enforcement for both UI and AI logic loops.

### 🌟 Previous Updates (v1.2.5)
*   **Precise Inactivity Controls**: Set exact inactivity durations down to the **second** (e.g., `2hr 30min 12sec`).
*   **Intent-Priority Prompting**: Prioritizes scheduled greetings/catch-ups over general conversation history.
*   **Context-Balanced Check-ins**: Inactivity silence-breakers now feel like natural continuations of your last conversation.
*   **Anti-Spam Catch-Up Logic**: Guarantees personas only ever catch up to the absolute latest missed window.

### 🌟 Legacy Features (v1.1.5)
*   **Quick Double-Tap Selection**: Tap a message twice to enter **Selection Mode**.
*   **Omni-Markdown Engine**: Advanced parsing for both `*WhatsApp*` and `**Standard Markdown**` syntaxes.
*   **Dynamic "Last Seen" Emulation**: Real-time transitions between "online", "typing...", and "last seen".
*   **Audio Voice Notes**: Record and send real microphone audio directly into the chat stream.

### ✨ Core Features
*   **Gemini AI Personalities**: Unique roles, speech styles, and backstories for every persona.
*   **Natural Message Splitting**: Delayed, human-like message chunking based on sentence structure.
*   **Model Selection & Privacy**: Switch engines (Flash/Pro) and toggle context-sharing settings.
*   **Calendar & Notes Integration**: Provide real-time context to the AI via a custom notes widget.
*   **IndexedDB Media Persistence**: Robust local storage for images and audio files.
*   **Premium Aesthetics**: Dark/Light mode support with animated transitions and brand-native wallpapers.

---

## 🛠 Tech Stack

### Frontend & Core
[![React](https://img.shields.io/badge/React-19-%2361DAFB?logo=react&logoColor=white)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-6-%23646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3.4-%2338B2AC?logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)
[![Lucide](https://img.shields.io/badge/Lucide_Icons-latest-%23F59E0B?logo=lucide&logoColor=white)](https://lucide.dev/)

### Intelligence & Backend
[![Gemini AI](https://img.shields.io/badge/Google_Gemini-1.5_Flash/Pro-%234285F4?logo=google-gemini&logoColor=white)](https://aistudio.google.com/)
[![Typescript](https://img.shields.io/badge/TypeScript-5-%233178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

---

## 🚀 Getting Started (Local Development)

### 1. Requirements Check
> [!IMPORTANT]
> Ensure you have **Node.js 22.x (v22.12.0+)** and **npm 11.7.0** installed on your machine before proceeding.

### 2. Installation Pipeline
```bash
# Clone the repository
git clone https://github.com/sobiswriter/Wassap.git

# Enter the project directory
cd Wassap

# Install all dependencies
npm ci --ignore-scripts
```

### 3. Launching the Simulator
```bash
npm run dev
```
The app will be live at `http://localhost:3000`.

### 4. Deploying to Vercel (Production Ready)

Wassap is fully configured for seamless deployment on **Vercel**:

1. **Push your code to GitHub**:
   ```bash
   git push origin main
   ```
2. **Import into Vercel**:
   - Visit [vercel.com](https://vercel.com/) and click **"Add New Project"**.
   - Select your `Wassap` repository from GitHub.
   - The Framework Preset will automatically detect **Vite**.
3. **Build & Output Settings**:
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   - **Install Command**: `npm ci --ignore-scripts`
4. **Environment Variables (Vercel Project Settings)**:
   Add either your Google Cloud service account credentials or an API key:
   - `GCP_SERVICE_ACCOUNT_KEY`: *(Recommended)* Full JSON content of your GCP Service Account Key.
   - *OR* `GCP_CLIENT_EMAIL` + `GCP_PRIVATE_KEY`: Your service account client email and private key (newlines are handled automatically).
   - *OR* `VERTEX_API_KEY` / `GEMINI_API_KEY`: Direct API key fallback.
   - `VERTEX_PASSCODE`: *(Optional)* Server-side shared member passkey. Leaving it unset preserves the existing member passkey. Set a non-empty value to change it intentionally.
   - `VERTEX_PROJECT_ID`: *(Optional)* GCP project ID (defaults to `gen-lang-client-0100408368`).
   - `VERTEX_LOCATION`: *(Optional)* Vertex region (defaults to `global`).
5. **Serverless Endpoints**:
   - The included `vercel.json` and `/api/gemini/` handlers (`image-synthesize`, `image-generate`, `image-excuse`, `generate`, `diary`, `tts`, `status`) are pre-configured to run as self-contained Vercel serverless functions.
6. **Hit Deploy!** 🚀

---

## 📚 Project Documentation

For deeper architectural, styling, and operational guidelines, refer to the dedicated documentation files:

- 🧠 [**`memory.md`**](memory.md): AI context cache, current task status, and completed milestones. Read this first in any AI pairing session.
- 🏗️ [**`architecture.md`**](architecture.md): System architecture, high-level Mermaid sequence diagrams, folder hierarchy, and tech stack details.
- 🎨 [**`design.md`**](design.md): WhatsApp design tokens, complete hex color palettes (light & dark), typography, and layout measurements.
- 📜 [**`rules.md`**](rules.md): Development guidelines, testing standards, and the strict git push protocol.

---

## ⚖️ License & Disclaimers

### Disclaimer
> [!CAUTION]
> This project is a **UI/UX simulation and educational prototype**. It is **not** an official WhatsApp product. WhatsApp and its logo are trademarks of **Meta Platforms, Inc.**

### License
Distributed under the **MIT License**. This project is free to use, modify, and distribute for non-commercial and educational purposes.

---

*Developed with ❤️ & nights of caffine by sobiswriter*
