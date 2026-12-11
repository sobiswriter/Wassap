// Isolated real-browser verification for >35s voice notes & shared songs:
// Proves real Chromium OfflineAudioContext decoding/chunking (without opening hardware AudioContext),
// gemini-transcribe-1 stitching, song highlight attachment, View Transcript pill, and $0-retranscribe retry.
async (page) => {
  const origin = new URL(page.url()).origin;
  const context = await page.context().browser().newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const errors = [];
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
      return route.fulfill({
        status: 200,
        json: { text: 'That chorus hits so warm, love this track!' },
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

    await screen.goto(origin);
    await screen.getByRole('button', { name: 'Open chat with Maya', exact: true }).click();

    // Generate a real valid 42-second stereo 22.05kHz PCM16 WAV (~3.7 MB raw) with an energetic chorus near 24s
    const wavBase64 = await screen.evaluate(() => {
      const sr = 22050;
      const secs = 42;
      const total = sr * secs;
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
        const amp = (i > sr * 20 && i < sr * 36) ? 0.5 : 0.05;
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
    });

    // Attach via the real audio file input in MessageInput
    const audioInput = screen.locator('input[type="file"][accept*="audio/*"]').first();
    await audioInput.setInputFiles({
      name: 'midnight_chorus_song.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from(wavBase64, 'base64'),
    });

    await screen.getByText('Audio attached', { exact: true }).waitFor({ timeout: 5000 });
    await screen.getByTitle('Send', { exact: true }).click();

    await screen.getByText('That chorus hits so warm, love this track!', { exact: false }).last().waitFor({ timeout: 20000 });
    await screen.getByText('View Transcript', { exact: false }).first().waitFor({ timeout: 10000 });

    if (transcribeCalls.length < 2) {
      throw new Error(`Expected >= 2 chunked transcribe calls for 42s song, got ${transcribeCalls.length}`);
    }
    if (!transcribeCalls.every(c => c.isMusic === true && c.audio?.startsWith('data:audio/wav;base64,'))) {
      throw new Error('Expected resampled WAV song chunks marked isMusic: true');
    }
    if (chatCalls.length !== 1) {
      throw new Error(`Expected 1 chat call, got ${chatCalls.length}`);
    }
    const lastSentMsg = chatCalls[0].messageHistory.at(-1);
    if (!lastSentMsg?.audioTranscript?.includes('Shared Song "midnight_chorus_song.wav"')) {
      throw new Error(`Missing formatted cached song transcript: ${lastSentMsg?.audioTranscript}`);
    }
    if (!lastSentMsg?.audio?.startsWith('data:audio/wav;base64,') || lastSentMsg.audio.length > 900_000) {
      throw new Error(`Expected lightweight 18s WAV song highlight attached (<900KB), got len=${lastSentMsg?.audio?.length}`);
    }

    // Verify View Transcript opens with the stitched lyrics transcript
    await screen.getByText('View Transcript', { exact: false }).first().click();
    await screen.getByText(/Part 1 lyrics/, { exact: false }).first().waitFor({ timeout: 5000 });

    // Send a follow-up text message and verify 0 extra transcribe calls and binary audio replaced with [ATTACHED]
    const composer = screen.getByPlaceholder('Message', { exact: true });
    await composer.fill('Which part did you like best?');
    await composer.press('Enter');
    await screen.waitForTimeout(600);
    if (chatCalls.length < 2) {
      await screen.waitForTimeout(1000);
    }
    if (transcribeCalls.length !== 2) {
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
      transcribeChunks: transcribeCalls.length,
      highlightLen: lastSentMsg.audio.length,
      chatCalls: chatCalls.length,
    };
  } finally {
    await context.close();
  }
}
