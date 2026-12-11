// Isolated real-browser verification for <= 1.5 min (90s) in-house compression vs > 90s Gemini Transcribe 1 chunking:
// 1. 70s heavy raw WAV (~3.08 MB) is downsampled in-house via OfflineAudioContext -> 0 transcribe calls, direct fast reply.
// 2. 105s (> 1.5 min) song invokes gemini-transcribe-1 chunking, attaches 18s highlight + View Transcript, and $0-retranscribe follow-ups.
async (page) => {
  const origin = new URL(page.url()).origin;
  const context = await page.context().browser().newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const errors = [];
  const consoleLogs = [];
  const transcribeCalls = [];
  const chatCalls = [];

  try {
    await context.route('**/api/gemini/auth', route => route.fulfill({ json: { ok: true, unlocked: true } }));
    await context.route('**/api/gemini/status', route => route.fulfill({ json: { ok: true, status: 'online' } }));
    await context.route('**/api/gemini/generate', async route => {
      const body = JSON.parse(route.request().postData() || '{}');
      if (body.action === 'transcribe') {
        transcribeCalls.push(body);
        return route.fulfill({
          status: 200,
          json: {
            ok: true,
            model: 'gemini-transcribe-1',
            transcript: `[soft indie guitar] Part ${Number(body.chunkIndex ?? 0) + 1} lyrics`,
          },
        });
      }
      chatCalls.push(body);
      const replyNum = chatCalls.length;
      return route.fulfill({
        status: 200,
        json: {
          text: replyNum === 1
            ? 'Heard that 70s clip straight away!'
            : 'That chorus hits so warm, love this 105s track!',
        },
      });
    });

    await context.addInitScript(() => {
      localStorage.setItem('whatsapp_settings', JSON.stringify({
        aiProvider: 'vertex',
        isVertexUnlocked: true,
        theme: 'light',
        shareUserInfo: true,
        enableTextStacking: false,
        sessionMemoryEnabled: false,
      }));
      localStorage.setItem('whatsapp_chats', JSON.stringify([{
        id: 'maya',
        name: 'Maya',
        avatar: '/favicon.svg',
        status: 'online',
        messages: [],
        voiceSettings: { frequency: 'off' },
      }]));
    });

    const screen = await context.newPage();
    screen.on('pageerror', err => errors.push(err.message));
    screen.on('console', msg => { if (msg.type() === 'error' || msg.type() === 'warning') consoleLogs.push(`${msg.type()}: ${msg.text()}`); });

    await screen.goto(origin);
    await screen.getByRole('button', { name: 'Open chat with Maya', exact: true }).click();

    const makeWavBase64 = (sampleRate, secs, chorusStart, chorusEnd) =>
      screen.evaluate(({ sr, sec, cs, ce }) => {
        const total = sr * sec;
        const pcmBytes = total * 2;
        const buf = new ArrayBuffer(44 + pcmBytes);
        const view = new DataView(buf);
        const ws = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
        ws(0, 'RIFF'); view.setUint32(4, 36 + pcmBytes, true); ws(8, 'WAVE');
        ws(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
        view.setUint16(22, 1, true); view.setUint32(24, sr, true); view.setUint32(28, sr * 2, true);
        view.setUint16(32, 2, true); view.setUint16(34, 16, true);
        ws(36, 'data'); view.setUint32(40, pcmBytes, true);
        let off = 44;
        for (let i = 0; i < total; i++) {
          const amp = (i > sr * cs && i < sr * ce) ? 0.5 : 0.05;
          const val = Math.sin((2 * Math.PI * 440 * i) / sr) * amp;
          view.setInt16(off, val * 0x7fff, true);
          off += 2;
        }
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x4000) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x4000));
        }
        return btoa(bin);
      }, { sr: sampleRate, sec: secs, cs: chorusStart, ce: chorusEnd });

    // 1. Test 70s (< 1.5 min) heavy WAV (22.05kHz ~3.08 MB raw -> ~4.1MB base64): must downsample in-house with 0 transcribe calls
    const shortWavB64 = await makeWavBase64(22050, 70, 10, 50);
    const audioInput = screen.locator('input[type="file"][accept*="audio/*"]').first();
    await audioInput.setInputFiles({
      name: 'voice_checkin_70s.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from(shortWavB64, 'base64'),
    });
    await screen.getByText('Audio attached', { exact: true }).waitFor({ timeout: 5000 });
    await screen.getByTitle('Send', { exact: true }).click();
    await screen.getByText('Heard that 70s clip straight away!', { exact: false }).last().waitFor({ timeout: 20000 });

    if (transcribeCalls.length !== 0) {
      throw new Error(`Expected 0 transcribe calls for 70s (<= 1.5 min) audio, got ${transcribeCalls.length}`);
    }
    const compressedClip = chatCalls[0].messageHistory.at(-1)?.audio || '';
    if (!compressedClip.startsWith('data:audio/wav;base64,') || compressedClip.length > 1_950_000) {
      throw new Error(`Expected in-house compressed <= 1.95MB WAV for 70s clip, got len=${compressedClip.length}`);
    }

    // 2. Test 105s (> 1.5 min) uploaded song -> chunked gemini-transcribe-1 + 18s highlight + View Transcript
    const longSongB64 = await makeWavBase64(8000, 105, 50, 75);
    await audioInput.setInputFiles({
      name: 'midnight_chorus_song.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from(longSongB64, 'base64'),
    });
    await screen.getByText('Audio attached', { exact: true }).waitFor({ timeout: 5000 });
    await screen.getByTitle('Send', { exact: true }).click();

    await screen.getByText('love this 105s track!', { exact: false }).last().waitFor({ timeout: 20000 }).catch(err => {
      throw new Error(`${err.message} | transcribeCalls=${transcribeCalls.length} | chatCalls=${chatCalls.length} | logs=${JSON.stringify(consoleLogs)} | errors=${JSON.stringify(errors)}`);
    });
    await screen.getByText('View Transcript', { exact: false }).first().waitFor({ timeout: 10000 });

    if (transcribeCalls.length < 3) {
      throw new Error(`Expected >= 3 chunked transcribe calls for 105s song, got ${transcribeCalls.length}`);
    }
    if (!transcribeCalls.every(c => c.isMusic === true && c.audio?.startsWith('data:audio/wav;base64,'))) {
      throw new Error('Expected resampled WAV song chunks marked isMusic: true');
    }
    const longSongSent = chatCalls[1].messageHistory.at(-1);
    if (!longSongSent?.audioTranscript?.includes('Shared Song "midnight_chorus_song.wav"')) {
      throw new Error(`Missing formatted cached song transcript: ${longSongSent?.audioTranscript}`);
    }
    if (!longSongSent?.audio?.startsWith('data:audio/wav;base64,') || longSongSent.audio.length > 900_000) {
      throw new Error(`Expected lightweight 18s WAV song highlight attached (<900KB), got len=${longSongSent?.audio?.length}`);
    }

    await screen.getByText('View Transcript', { exact: false }).first().click();
    await screen.getByText(/Part 1 lyrics/, { exact: false }).first().waitFor({ timeout: 5000 });

    // 3. Follow-up turn must not re-transcribe and must replace binary with [ATTACHED]
    const transcribeCountBeforeFollowup = transcribeCalls.length;
    const composer = screen.getByPlaceholder('Message', { exact: true });
    await composer.fill('Which part did you like best?');
    await composer.press('Enter');
    await screen.waitForTimeout(800);
    if (transcribeCalls.length !== transcribeCountBeforeFollowup) {
      throw new Error(`Follow-up turn re-transcribed unexpectedly: ${transcribeCalls.length}`);
    }
    const priorSongInFollowup = chatCalls.at(-1)?.messageHistory?.find(m => m.audioTranscript?.includes('midnight_chorus_song.wav'));
    if (!priorSongInFollowup || priorSongInFollowup.audio !== '[ATTACHED]') {
      throw new Error(`Expected cached song transcript without raw binary on follow-up, got audio=${priorSongInFollowup?.audio}`);
    }
    if (errors.length) {
      throw new Error(`Browser page errors: ${errors.join('; ')}`);
    }

    return {
      ok: true,
      inHouse70sClipLen: compressedClip.length,
      inHouse70sTranscribeCalls: 0,
      long105sTranscribeChunks: transcribeCalls.length,
      highlightLen: longSongSent.audio.length,
      chatCalls: chatCalls.length,
    };
  } finally {
    await context.close();
  }
}
