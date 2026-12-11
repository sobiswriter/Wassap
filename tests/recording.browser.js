// Real browser encoder with a synthetic tone, isolated storage, and no physical microphone.
async (page) => {
  const context = await page.context().browser().newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  await context.route('**/api/gemini/auth', route => route.fulfill({ json: { ok: true } }));
  await context.addInitScript(() => {
    localStorage.setItem('whatsapp_settings', JSON.stringify({ aiProvider: 'vertex', isVertexUnlocked: true, theme: 'light', enableTextStacking: false, sessionMemoryEnabled: false }));
    localStorage.setItem('whatsapp_chats', JSON.stringify([{ id: 'maya', name: 'Maya', avatar: '/favicon.svg', status: 'online', messages: [], voiceSettings: { frequency: 'off' } }]));
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, writable: true, value: async constraints => {
      if (constraints && constraints.video) {
        window.__lastCameraConstraints = constraints;
        window.__videoTracks = window.__videoTracks || [];
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 240;
        const cctx = canvas.getContext('2d');
        cctx.fillStyle = '#21c063';
        cctx.fillRect(0, 0, 320, 240);
        const stream = canvas.captureStream(15);
        stream.getTracks().forEach(t => window.__videoTracks.push(t));
        return stream;
      }
      window.__micConstraints = constraints;
      const audio = new AudioContext({ sampleRate: 48000 });
      await audio.resume();
      const tone = audio.createOscillator(); tone.frequency.value = 1000;
      const gain = audio.createGain(); gain.gain.value = 0.2;
      const destination = audio.createMediaStreamDestination();
      tone.connect(gain).connect(destination); tone.start();
      window.__micAudio = audio;
      return destination.stream;
    } });
    const Recorder = MediaRecorder;
    window.MediaRecorder = class extends Recorder {
      constructor(stream, options) { super(stream, options); window.__recorder = this; }
    };
    const Reader = FileReader;
    window.FileReader = class extends Reader {
      readAsDataURL(blob) { window.__recordingBlob = blob; super.readAsDataURL(blob); }
    };
  });
  const screen = await context.newPage();
  try {
    await screen.goto(new URL(page.url()).origin);
    await screen.getByRole('button', { name: 'Open chat with Maya', exact: true }).click();
    await screen.getByTitle('Record voice note', { exact: true }).click();
    await screen.getByTitle('Attach voice note', { exact: true }).waitFor();
    await screen.waitForTimeout(1200);
    await screen.getByTitle('Attach voice note', { exact: true }).click();
    await screen.getByText('Audio attached', { exact: true }).waitFor();
    const result = await screen.evaluate(async () => {
      const blob = window.__recordingBlob;
      const decoded = await window.__micAudio.decodeAudioData(await blob.arrayBuffer());
      const samples = decoded.getChannelData(0);
      const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
      const result = { constraints: window.__micConstraints.audio, bitrate: window.__recorder.audioBitsPerSecond, mime: blob.type, recorderMime: window.__recorder.mimeType, duration: decoded.duration, rms, stopped: window.__recorder.stream.getTracks().every(track => track.readyState === 'ended') };
      await window.__micAudio.close();
      return result;
    });
    if (result.constraints.sampleRate?.ideal !== 48000 || result.constraints.echoCancellation !== false || result.constraints.noiseSuppression !== false || result.constraints.autoGainControl !== false) throw new Error('Recording used speech-processing defaults');
    if (result.bitrate !== 192000 || result.mime !== result.recorderMime || result.duration < 0.3 || result.rms < 0.05 || !result.stopped) throw new Error(JSON.stringify(result));

    // Verify in-chat Camera opens live camera viewfinder directly (with audio: false & image/* native fallback) instead of gallery
    const nativeCameraAccept = await screen.locator('input[capture="environment"]').first().getAttribute('accept');
    if (nativeCameraAccept !== 'image/*') {
      throw new Error(`Expected native camera input accept="image/*", got ${nativeCameraAccept}`);
    }

    await screen.getByTitle('Camera', { exact: true }).click();
    await screen.getByRole('dialog', { name: 'In-chat camera', exact: true }).waitFor();
    await screen.waitForTimeout(200);
    const camCheck = await screen.evaluate(() => ({
      audio: window.__lastCameraConstraints?.audio,
      facing: window.__lastCameraConstraints?.video?.facingMode,
    }));
    if (camCheck.audio !== false) {
      throw new Error(`Camera capture must request audio: false to protect Bluetooth audio, got ${JSON.stringify(camCheck)}`);
    }
    await screen.getByRole('button', { name: 'Take photo', exact: true }).click();
    await screen.getByAltText('Captured photo preview', { exact: true }).waitFor();
    await screen.getByRole('button', { name: 'Add Caption', exact: true }).click();
    await screen.getByText('Photo + Voice Note', { exact: true }).waitFor();
    const camTracksStopped = await screen.evaluate(() => window.__videoTracks.length > 0 && window.__videoTracks.every(t => t.readyState === 'ended'));
    if (!camTracksStopped) {
      throw new Error('Camera video tracks were not stopped after capture');
    }

    // Send the recorded Photo + Voice Note and verify finite duration (!= 0:00) + interactive waveform scrubbing
    await context.route('**/api/gemini/generate', route => route.fulfill({ status: 200, json: { text: 'Heard your voice note!' } }));
    await screen.getByTitle('Send', { exact: true }).click();
    const vnSeekBar = screen.getByTitle('Click or drag to seek', { exact: true }).first();
    await vnSeekBar.waitFor({ timeout: 5000 });
    const timeLabel = vnSeekBar.locator('xpath=following-sibling::div/span[1]');
    await screen.waitForFunction(el => {
      const txt = el?.textContent?.trim() || '';
      return /^\d+:\d{2}$/.test(txt) && txt !== '0:00';
    }, await timeLabel.elementHandle(), { timeout: 5000 }).catch(async e => {
      throw new Error(`First bubble duration fail (text="${await timeLabel.textContent()}" audioDur=${await screen.evaluate(() => document.querySelectorAll('audio')[0]?.duration)}): ${e.message}`);
    });
    const box = await vnSeekBar.boundingBox();
    if (!box || box.width < 20) throw new Error('Missing waveform scrubber bounds');
    await screen.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2);
    const seekTime = await screen.evaluate(() => {
      const a = document.querySelector('audio');
      return a ? a.currentTime : 0;
    });
    if (!(seekTime > 0.2)) {
      throw new Error(`Expected interactive timeline click to seek >0.2s, got ${seekTime}`);
    }

    // Also attach a multi-chunk Infinity-duration WebM (start(400), no voiceDuration preset) and verify player resolves & seeks cleanly
    const infWebmB64 = await screen.evaluate(async () => {
      const ctx = new AudioContext({ sampleRate: 48000 });
      await ctx.resume();
      const osc = ctx.createOscillator();
      const dst = ctx.createMediaStreamDestination();
      osc.connect(dst); osc.start();
      const rec = new MediaRecorder(dst.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 192000 });
      const parts = [];
      rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
      await new Promise(r => { rec.onstop = r; rec.start(500); setTimeout(() => rec.stop(), 2100); });
      dst.stream.getTracks().forEach(t => t.stop());
      await ctx.close();
      const dataUrl = await new Promise(r => {
        const fr = new FileReader(); fr.onloadend = () => r(fr.result);
        fr.readAsDataURL(new Blob(parts, { type: rec.mimeType }));
      });
      return String(dataUrl).split(',')[1];
    });
    await screen.locator('input[type="file"][accept*="audio/*"]').first().setInputFiles({
      name: 'Voice Note',
      mimeType: 'audio/webm',
      buffer: Buffer.from(infWebmB64, 'base64'),
    });
    await screen.getByText('Audio attached', { exact: true }).waitFor({ timeout: 5000 });
    await screen.getByTitle('Send', { exact: true }).click();
    const secondSeekBar = screen.getByTitle('Click or drag to seek', { exact: true }).nth(1);
    await secondSeekBar.waitFor({ timeout: 5000 });
    const secondTimeLabel = secondSeekBar.locator('xpath=following-sibling::div/span[1]');
    await screen.waitForFunction(el => {
      const txt = el?.textContent?.trim() || '';
      return /^\d+:\d{2}$/.test(txt) && txt !== '0:00';
    }, await secondTimeLabel.elementHandle(), { timeout: 5000 }).catch(async e => {
      throw new Error(`Second Infinity-WebM bubble duration fail (text="${await secondTimeLabel.textContent()}" audioDur=${await screen.evaluate(() => document.querySelectorAll('audio')[1]?.duration)}): ${e.message}`);
    });
    const box2 = await secondSeekBar.boundingBox();
    await screen.mouse.click(box2.x + box2.width * 0.6, box2.y + box2.height / 2);
    const seekTime2 = await screen.evaluate(() => {
      const audios = document.querySelectorAll('audio');
      return audios[1] ? audios[1].currentTime : 0;
    });
    if (!(seekTime2 > 0.2)) {
      throw new Error(`Expected Infinity-WebM timeline click to seek >0.2s, got ${seekTime2}`);
    }

    return result;
  } finally { await context.close(); }
}
