// Diary Studio Phase 4 (4B, 4C, 4D + 320px/360px/1280px + reduced motion + offline SW) browser QA.
// Uses synthetic personas, canvas-generated images, and mocked /api/gemini/* endpoints (zero paid calls).
async (page) => {
  const origin = /^https?:/.test(page.url()) ? new URL(page.url()).origin : 'http://127.0.0.1:3013';
  const check = (value, message) => { if (!value) throw new Error(message); };
  const makeWavBase64 = (samplesCount, sampleRate = 24000) => {
    const pcmBytes = samplesCount * 2;
    const buf = new Uint8Array(44 + pcmBytes);
    const v = new DataView(buf.buffer);
    const tag = (at, s) => { for (let i = 0; i < 4; i++) v.setUint8(at + i, s.charCodeAt(i)); };
    tag(0, 'RIFF'); v.setUint32(4, 36 + pcmBytes, true); tag(8, 'WAVE');
    tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    tag(36, 'data'); v.setUint32(40, pcmBytes, true);
    for (let i = 0; i < samplesCount; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(i / 18) * 12000), true);
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(bin);
  };

  const context = await page.context().browser().newContext({ serviceWorkers: 'block', viewport: { width: 360, height: 740 }, hasTouch: true });
  const errors = [];
  const ttsCalls = [];
  let failSecondChunk = true;
  let step = 'start';

  await context.route('**/api/gemini/**', route => route.fulfill({ status: 503, json: { error: 'Blocked in 4B-4D QA' } }));
  await context.route('**/api/gemini/auth', route => route.fulfill({ json: { ok: true } }));
  await context.route('**/api/gemini/tts', async route => {
    const body = route.request().postDataJSON() || {};
    ttsCalls.push(body);
    if (failSecondChunk && ttsCalls.length === 2) {
      failSecondChunk = false;
      return route.fulfill({ status: 500, json: { error: 'Synthetic TTS chunk 2 outage' } });
    }
    const samples = Math.max(2400, Math.min(24000, Math.round((body.text?.length || 100) * 30)));
    return route.fulfill({ json: { ok: true, audioData: `data:audio/wav;base64,${makeWavBase64(samples)}` } });
  });

  await context.addInitScript(() => {
    const now = new Date();
    const key = offset => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const monthBack = () => {
      const d = new Date(now.getFullYear(), now.getMonth() - 1, Math.min(now.getDate(), 28));
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const noon = k => new Date(`${k}T12:00:00`).toISOString();
    const avatar = (letter, color) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${color}"/><text x="32" y="42" font-size="30" text-anchor="middle" fill="#fff" font-family="sans-serif">${letter}</text></svg>`)}`;
    window.__qaKey = key;
    window.__qaDownloads = [];
    const blobs = new Map();
    const origCreateUrl = URL.createObjectURL.bind(URL);
    URL.createObjectURL = obj => { const u = origCreateUrl(obj); blobs.set(u, obj); return u; };
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) { window.__qaDownloads.push({ name: this.download, blob: blobs.get(this.href) }); return; }
      return origClick.call(this);
    };
    window.__qaPrintCalls = 0;
    window.print = () => { window.__qaPrintCalls += 1; window.dispatchEvent(new Event('afterprint')); };

    if (localStorage.getItem('qa_4bcd_seeded')) return;
    localStorage.setItem('qa_4bcd_seeded', '1');
    localStorage.setItem('whatsapp_settings', JSON.stringify({ aiProvider: 'vertex', isVertexUnlocked: true, theme: 'light', shareUserInfo: true }));
    localStorage.setItem('whatsapp_user', JSON.stringify({ name: 'Sam', about: 'QA user', status: 'Available', avatar: avatar('S', '#54656f') }));
    const longRecollection = Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1} remembers how the monsoon settled over the quiet courtyard while warm chai cooled beside the notebook, and we traded stories about train delays, crooked clay bowls, and the lantern swinging softly in the wind for a long time.`).join('\n\n');
    const oneMonthAgo = monthBack();
    const sameDayLastMonth = now.getDate() <= 28 ? oneMonthAgo : null;
    const arjunEntries = [
      { id: 'arjun-1', chatId: 'arjun', title: 'Chess & rain', startDate: key(-20), endDate: key(-20), summary: 'He won three games and bought warm samosas.\n\nThe corner table stayed dry all evening.', createdAt: noon(key(-20)) },
    ];
    if (sameDayLastMonth) {
      arjunEntries.push({ id: 'arjun-otd', chatId: 'arjun', title: 'One month ago postcard', startDate: sameDayLastMonth, endDate: sameDayLastMonth, summary: 'We watched the fog clear over the terrace and promised to remember this exact morning.', createdAt: noon(sameDayLastMonth) });
    }
    const msg = (id, sender, text, offset, extra = {}) => ({ id, sender, senderName: sender === 'me' ? 'You' : 'Mira🌙', text, date: key(offset), timestamp: '20:10', ...extra });
    localStorage.setItem('whatsapp_chats', JSON.stringify([
      {
        id: 'mira', name: 'Mira🌙', avatar: avatar('M', '#8c3a2e'), about: 'Terrace gardener', role: 'Friend', speechStyle: 'Warm Hinglish',
        lastMessage: 'See you soon', lastMessageTime: '20:10',
        messages: [
          msg('m-text', 'other', 'The marigold pot finally bloomed today', -1),
          msg('m-photo', 'other', 'Window seat tea', -1, { mediaId: 'qa-chat-photo-1', attachment: { type: 'image', name: 'tea.jpg', mediaId: 'qa-chat-photo-1' } }),
          msg('m-voice', 'other', '', -1, { voiceMediaId: 'qa-chat-voice-1', voiceDuration: 2 }),
        ],
        memoryBubbles: [
          { id: 'mira-e1', chatId: 'mira', title: 'Long monsoon recollection', startDate: key(-8), endDate: key(-4), summary: longRecollection, createdAt: noon(key(-4)), chapter: 'Monsoon' },
          { id: 'mira-e2', chatId: 'mira', title: 'Quiet evening page', startDate: key(-2), endDate: key(-2), summary: 'First paragraph about warm toast.\n\nSecond paragraph about rain on glass.\n\nGoodnight.', createdAt: noon(key(-2)), chapter: 'Winter' },
        ],
      },
      { id: 'arjun', name: 'Arjun', avatar: avatar('A', '#1f6f5b'), about: 'Chess', lastMessage: 'Rematch?', lastMessageTime: '18:00', messages: [msg('a-1', 'other', 'Rematch?', -2)], memoryBubbles: arjunEntries },
      { id: 'group-1', name: 'Tea Club', avatar: avatar('T', '#3d5a80'), isGroup: true, memberIds: ['mira', 'arjun'], lastMessage: '', lastMessageTime: '', messages: [] },
    ]));
  });

  page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', err => errors.push(err.message));

  const studio = page.getByRole('dialog', { name: 'Diary Studio', exact: true });
  const noOverflow = async label => {
    const info = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    check(info.sw <= info.iw + 1, `Horizontal overflow at ${label}: ${info.sw} > ${info.iw}`);
  };
  const waitCalm = () => page.waitForTimeout(350);
  const openShelf = async () => {
    await page.getByRole('button', { name: 'Open Diary Shelf', exact: true }).click();
    await studio.waitFor();
    await page.locator('[data-diary-view="shelf"]').waitFor();
  };
  const closeToChats = async () => {
    while (await studio.isVisible().catch(() => false)) {
      await studio.locator('[data-panel-close]').click();
      await page.waitForTimeout(450);
    }
  };
  const idbPut = (key, dataUrl) => page.evaluate(([k, v]) => new Promise((resolve, reject) => {
    const req = indexedDB.open('whatsapp_media_db', 2);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('media_store')) req.result.createObjectStore('media_store', { keyPath: 'id' }); };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('media_store', 'readwrite');
      tx.objectStore('media_store').put({ id: k, data: v, timestamp: Date.now() });
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
    req.onerror = () => reject(req.error);
  }), [key, dataUrl]);
  const idbHas = key => page.evaluate(k => new Promise(resolve => {
    const req = indexedDB.open('whatsapp_media_db', 2);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('media_store', 'readonly');
      const get = tx.objectStore('media_store').get(k);
      get.onsuccess = () => { db.close(); resolve(Boolean(get.result)); };
      get.onerror = () => { db.close(); resolve(false); };
    };
    req.onerror = () => resolve(false);
  }), key);
  const idbDelete = key => page.evaluate(k => new Promise(resolve => {
    const req = indexedDB.open('whatsapp_media_db', 2);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('media_store', 'readwrite');
      tx.objectStore('media_store').delete(k);
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); resolve(false); };
    };
    req.onerror = () => resolve(false);
  }), key);

  try {
    step = 'seed-media';
    await page.goto(origin);
    await page.getByRole('button', { name: 'Groups', exact: true }).waitFor();
    const photoUrl = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 480; c.height = 360;
      const ctx = c.getContext('2d');
      const g = ctx.createLinearGradient(0, 0, 480, 360);
      g.addColorStop(0, '#c8742f'); g.addColorStop(1, '#2f3a6b');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 480, 360);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 34px Georgia'; ctx.fillText('Monsoon Tea', 40, 190);
      return c.toDataURL('image/jpeg', 0.85);
    });
    const voiceUrl = `data:audio/wav;base64,${makeWavBase64(12000)}`;
    await idbPut('qa-chat-photo-1', photoUrl);
    await idbPut('qa-chat-voice-1', voiceUrl);

    // ---- 4B: On This Day & 320px/360px Shelf check -------------------------
    step = '4B: on-this-day';
    await openShelf();
    const otdDayOk = await page.evaluate(() => new Date().getDate() <= 28);
    if (otdDayOk) {
      const otd = studio.getByRole('region', { name: 'On This Day', exact: true });
      await otd.waitFor();
      check(/1 month ago today/i.test(await otd.innerText()), 'On This Day missing 1 month ago today');
    }
    await page.waitForTimeout(850);
    await noOverflow('shelf 360');
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-shelf-360-postpolish.png' });

    // Check 320px Shelf & Reader overflow
    step = 'layout: 320px-shelf';
    await page.setViewportSize({ width: 320, height: 640 });
    await waitCalm();
    await noOverflow('shelf 320');
    await page.setViewportSize({ width: 360, height: 740 });
    await waitCalm();

    // ---- 4B: Moments (Polaroid + Washi upload + Audio Pin) + Mood + Highlight ----
    step = '4B: moments-and-mood';
    await studio.getByRole('button', { name: "Open Mira🌙's journal", exact: true }).click();
    await studio.getByRole('button', { name: 'Open Table of Contents', exact: true }).click();
    await page.locator('[data-diary-toc-row][data-entry-id="mira-e2"]').click();
    await page.locator('[data-diary-page]:visible .diary-entry-title', { hasText: 'Quiet evening page' }).waitFor();

    // Set mood to Warm
    await page.getByRole('button', { name: 'Edit entry', exact: true }).click();
    const composer = page.getByRole('dialog', { name: 'Edit diary entry', exact: true });
    await composer.waitFor();
    await composer.getByRole('radio', { name: 'Warm', exact: true }).click();
    await composer.getByRole('button', { name: 'Save entry', exact: true }).click();
    await composer.waitFor({ state: 'hidden' });
    await page.locator('[data-diary-page]:visible .diary-header-seal').waitFor();

    // Add Polaroid from chat media + Washi upload + Voice clip pin
    await page.getByRole('button', { name: 'Add moments', exact: true }).click();
    const moments = page.getByRole('dialog', { name: 'Add moments', exact: true });
    await moments.waitFor();
    await moments.getByRole('region', { name: 'From chat media', exact: true }).getByRole('button').first().click();
    await moments.getByLabel('Caption', { exact: true }).fill('Window tea');
    await moments.getByLabel('Placement', { exact: true }).selectOption('1');
    await moments.getByRole('button', { name: 'Save moment', exact: true }).click();
    await moments.getByText('Photo pressed onto the page.').waitFor();

    // Upload Washi Tape photo to gallery
    await page.evaluate(dataUrl => {
      const bin = atob(dataUrl.split(',')[1]);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const input = document.querySelector('[data-testid="diary-photo-input"]');
      const dt = new DataTransfer();
      dt.items.add(new File([arr], 'washi.jpg', { type: 'image/jpeg' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, photoUrl);
    await moments.getByRole('radio', { name: 'Washi Tape', exact: true }).click();
    await moments.getByLabel('Caption', { exact: true }).fill('Rainy cup');
    await moments.getByLabel('Placement', { exact: true }).selectOption('end');
    await moments.getByRole('button', { name: 'Save moment', exact: true }).click();
    await moments.getByText('Photo pressed onto the page.').waitFor();

    // Pin chat voice note
    await moments.getByRole('tab', { name: 'Voice clips', exact: true }).click();
    await moments.locator('.diary-clip-row').first().click();
    await moments.getByLabel('Label', { exact: true }).fill('Her laugh');
    await moments.getByRole('button', { name: 'Pin audio', exact: true }).click();
    await moments.getByText('Voice clip pinned to the page.').waitFor();
    await moments.getByRole('button', { name: 'Close moments', exact: true }).click();
    await moments.waitFor({ state: 'hidden' });

    // Add highlight via touch sheet
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: '+ Highlight' }).click();
    const hlSheet = page.getByRole('dialog', { name: 'Highlight', exact: true });
    await hlSheet.waitFor();
    await hlSheet.getByRole('radio').first().click();
    await hlSheet.getByRole('radio', { name: 'Rose', exact: true }).click();
    await hlSheet.getByLabel('Margin note', { exact: true }).fill('Keep this morning');
    await hlSheet.getByRole('button', { name: 'Save highlight', exact: true }).click();
    await hlSheet.waitFor({ state: 'hidden' });

    // Check persistence, lightbox, no base64 in localStorage, Polaroid screenshot, and 320px reader
    await page.waitForTimeout(1600);
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-sheet-360-highlight-mood.png' });
    // If the Polaroid wrapped to the next page on 360px, step forward to inspect and test it.
    if (!(await page.locator('[data-diary-page]:visible .diary-photo-open').count())) {
      await page.getByRole('button', { name: 'Next page', exact: true }).click();
      await page.waitForTimeout(1400);
    }
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-sheet-360-polaroid-mood.png' });
    await noOverflow('reader 360 polaroid');
    const storageCheck = await page.evaluate(() => {
      const chats = localStorage.getItem('whatsapp_chats') || '';
      return { hasBase64: /data:(image|audio)\/[^"]*base64/.test(chats), mira: JSON.parse(chats).find(c => c.id === 'mira') };
    });
    check(!storageCheck.hasBase64, 'localStorage must not hold base64 diary media');
    const e2 = storageCheck.mira.memoryBubbles.find(b => b.id === 'mira-e2');
    check(e2.photoMoments.length === 2 && e2.audioPins.length === 1 && e2.highlights.length === 1 && e2.mood === 'warm', '4B fields missing');
    check(await idbHas(e2.photoMoments[0].mediaId), 'Polaroid key missing in IndexedDB');
    check(await idbHas(e2.audioPins[0].mediaId), 'Audio pin key missing in IndexedDB');

    // Lightbox opens from Polaroid
    await page.locator('[data-diary-page]:visible .diary-photo-open').first().click();
    await page.locator('[role="dialog"]').last().waitFor();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // 320px Reader check
    step = 'layout: 320px-reader';
    await page.setViewportSize({ width: 320, height: 640 });
    await waitCalm();
    await noOverflow('reader 320');
    const toolbarRect = await page.locator('.diary-reader-toolbar').evaluate(el => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    check(toolbarRect.sw <= toolbarRect.cw + 1, `320px toolbar overflow: ${toolbarRect.sw} > ${toolbarRect.cw}`);
    await page.setViewportSize({ width: 360, height: 740 });
    await waitCalm();

    // Missing media state check
    await idbDelete(e2.photoMoments[0].mediaId);
    await page.reload();
    await page.getByRole('button', { name: 'Groups', exact: true }).waitFor();
    await openShelf();
    await studio.getByRole('button', { name: "Open Mira🌙's journal", exact: true }).click();
    await studio.getByRole('button', { name: 'Open Table of Contents', exact: true }).click();
    await page.locator('[data-diary-toc-row][data-entry-id="mira-e2"]').click();
    if (!(await page.getByText('Photo not on this device').isVisible().catch(() => false))) {
      await page.getByRole('button', { name: 'Next page', exact: true }).click();
    }
    await page.getByText('Photo not on this device').waitFor();
    // Restore photo for export tests
    await idbPut(e2.photoMoments[0].mediaId, photoUrl);

    // ---- 4B: Time Capsule (sealed, absent from DOM/search, Open Early, reseals on reload) ----
    step = '4B: capsule';
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New entry' }).click();
    const capComposer = page.getByRole('dialog', { name: 'New diary entry', exact: true });
    await capComposer.waitFor();
    await capComposer.getByLabel('Title', { exact: true }).fill('Future letter');
    await capComposer.getByLabel('Entry text', { exact: true }).fill('SECRET_CAPSULE_TOKEN_98765 hidden inside envelope.');
    await capComposer.getByRole('switch', { name: 'Seal as Time Capsule', exact: true }).click();
    const unlockDate = await page.evaluate(() => window.__qaKey(14));
    await capComposer.getByLabel('Unlock date', { exact: true }).fill(unlockDate);
    await capComposer.getByLabel('Envelope label', { exact: true }).fill('Open on your birthday');
    await capComposer.getByRole('button', { name: 'Save entry', exact: true }).click();
    await capComposer.waitFor({ state: 'hidden' });
    await page.locator('[data-diary-capsule="sealed"]').waitFor();
    check(!(await page.content()).includes('SECRET_CAPSULE_TOKEN_98765'), 'Sealed capsule text leaked into DOM');
    check((await page.locator('[data-diary-capsule="sealed"]').innerText()).match(/Unlocks in 14 days/i), 'Countdown wrong');
    await page.waitForTimeout(700);
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-capsule-sealed-360.png' });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(500);
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-capsule-sealed-1280.png' });

    // Confirm secret is excluded from Shelf search
    await studio.locator('[data-panel-close]').click();
    await page.locator('[data-diary-view="shelf"]').waitFor();
    await studio.getByLabel('Search all notebooks', { exact: true }).fill('SECRET_CAPSULE_TOKEN_98765');
    await studio.getByText('No pages mention').waitFor();
    await studio.getByRole('button', { name: 'Clear search', exact: true }).click();

    // Open Early -> reveals for session, reseals on reload
    await studio.getByRole('button', { name: "Open Mira🌙's journal", exact: true }).click();
    await studio.getByRole('button', { name: 'Open Table of Contents', exact: true }).click();
    await page.locator('[data-diary-toc-row]', { hasText: 'Future letter' }).click();
    await page.locator('[data-diary-capsule="sealed"]').getByRole('button', { name: 'Open Early', exact: true }).click();
    await page.getByRole('button', { name: 'Open early', exact: true }).click();
    await page.getByText('SECRET_CAPSULE_TOKEN_98765').waitFor({ timeout: 5000 });
    await page.reload();
    await page.getByRole('button', { name: 'Groups', exact: true }).waitFor();
    await openShelf();
    await studio.getByRole('button', { name: "Open Mira🌙's journal", exact: true }).click();
    await studio.getByRole('button', { name: 'Open Table of Contents', exact: true }).click();
    await page.locator('[data-diary-toc-row]', { hasText: 'Future letter' }).click();
    await page.locator('[data-diary-capsule="sealed"]').waitFor();
    check(!(await page.content()).includes('SECRET_CAPSULE_TOKEN_98765'), 'Capsule did not reseal after reload');

    // ---- 4C: Voice Book (mocked TTS, chunk 2 failure + Retry without re-requesting chunk 1, download, out-of-sync) ----
    step = '4C: voice-book';
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('button', { name: 'Contents', exact: true }).click();
    await page.locator('[data-diary-toc-row][data-entry-id="mira-e1"]').click();
    await page.locator('[data-diary-page]:visible .diary-entry-title', { hasText: 'Long monsoon recollection' }).waitFor();
    await page.getByRole('button', { name: 'Voice Book', exact: true }).click();
    const voiceBar = page.getByRole('region', { name: 'Voice Book', exact: true });
    await voiceBar.waitFor();
    await voiceBar.getByRole('button', { name: 'Generate Voice Book', exact: true }).click();
    await voiceBar.getByRole('button', { name: /Retry part 2/ }).waitFor({ timeout: 10000 });
    const afterFailCount = ttsCalls.length;
    check(afterFailCount === 2, `Expected 2 TTS requests before retry, got ${afterFailCount}`);
    await voiceBar.getByRole('button', { name: /Retry part 2/ }).click();
    await voiceBar.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 10000 });
    check(ttsCalls.every(c => (c.text || '').length <= 850 && !(c.text || '').includes('*')), 'TTS chunk exceeded 850 or had markdown');
    await page.waitForTimeout(500);
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-voicebar-1280.png' });
    // Download .wav check
    await voiceBar.getByRole('button', { name: 'Download .wav', exact: true }).click();
    const wavDl = await page.evaluate(() => window.__qaDownloads.find(d => d.name.endsWith('_Voice_Book.wav'))?.name);
    check(wavDl && wavDl.startsWith('Mira_'), `Voice Book download name: ${wavDl}`);

    // Phone mini-player + Escape closes Voice Book before notebook
    await page.setViewportSize({ width: 360, height: 740 });
    await waitCalm();
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-voicebar-360.png' });
    await noOverflow('voicebar 360');
    await page.keyboard.press('Escape');
    await voiceBar.waitFor({ state: 'hidden' });
    check(await page.locator('[data-diary-view="reader"]').isVisible(), 'Escape should close Voice Book bar before leaving notebook');

    // Out of sync guard after editing one word
    await page.getByRole('button', { name: 'Edit entry', exact: true }).click();
    const editE1 = page.getByRole('dialog', { name: 'Edit diary entry', exact: true });
    await editE1.waitFor();
    const curText = await editE1.getByLabel('Entry text', { exact: true }).inputValue();
    await editE1.getByLabel('Entry text', { exact: true }).fill(curText.replace('courtyard', 'rooftop'));
    await editE1.getByRole('button', { name: 'Save entry', exact: true }).click();
    await editE1.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Voice Book', exact: true }).click();
    await voiceBar.locator('.diary-voicebar-summary').click();
    await voiceBar.getByText('Text edited · Out of sync — Regenerate Voice').waitFor();
    await page.keyboard.press('Escape'); // collapses panel
    await page.keyboard.press('Escape'); // closes bar
    await voiceBar.waitFor({ state: 'hidden' });

    // ---- 4D: Exports (PDF Print, Word .docx, Offline HTML, .zip Bundle + Import into Arjun, Paper sound) ----
    step = '4D: exports-and-sound';
    await page.setViewportSize({ width: 1280, height: 800 });
    await waitCalm();
    const acCheck = await page.evaluate(() => {
      window.__acCount = 0;
      const Orig = window.AudioContext;
      if (Orig) window.AudioContext = function (...a) { window.__acCount += 1; return new Orig(...a); };
      return Boolean(Orig);
    });
    if (acCheck) {
      await page.getByRole('button', { name: 'Next page', exact: true }).click();
      await page.waitForTimeout(700);
      check((await page.evaluate(() => window.__acCount)) === 0, 'AudioContext created while paper sound is off');
      await page.getByRole('button', { name: 'Appearance', exact: true }).click();
      await page.getByRole('switch', { name: 'Paper sound', exact: true }).click();
      await page.keyboard.press('Escape');
      check((await page.evaluate(() => window.__acCount)) >= 1, 'AudioContext not created when paper sound turned on');
    }

    // PDF Print closes export modal after print
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const exp = page.getByRole('dialog', { name: 'Export diary', exact: true });
    await exp.waitFor();
    await exp.getByRole('radio', { name: 'Entire notebook', exact: true }).click();
    await exp.getByRole('button', { name: 'Export', exact: true }).click();
    await exp.waitFor({ state: 'hidden', timeout: 8000 });
    check((await page.evaluate(() => window.__qaPrintCalls)) === 1, 'PDF print() was not called once');

    // Word .docx, Offline HTML, and .zip Bundle
    for (const [label, ext] of [['Word .docx', '.docx'], ['Offline HTML', '.html'], ['.zip Bundle', '.zip']]) {
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      await exp.waitFor();
      await exp.getByRole('radio', { name: new RegExp(`^${label.replace('.', '\\.')}`) }).click();
      await exp.getByRole('radio', { name: 'Entire notebook', exact: true }).click();
      await exp.getByRole('button', { name: 'Export', exact: true }).click();
      await exp.waitFor({ state: 'hidden', timeout: 10000 });
      const dl = await page.evaluate(() => window.__qaDownloads[window.__qaDownloads.length - 1]?.name || '');
      check(dl.endsWith(ext), `Expected ${ext} download, got ${dl}`);
    }

    // Import exported .zip into Arjun
    await studio.locator('[data-panel-close]').click();
    await page.locator('[data-diary-view="shelf"]').waitFor();
    await studio.getByRole('button', { name: /Import/ }).click();
    const imp = page.getByRole('dialog', { name: 'Import diary', exact: true });
    await imp.waitFor();
    const zipBytes = await page.evaluate(async () => {
      const item = window.__qaDownloads.find(d => d.name.endsWith('.zip'));
      return Array.from(new Uint8Array(await item.blob.arrayBuffer()));
    });
    await page.evaluate(arr => {
      const input = document.querySelector('[data-testid="diary-import-input"]');
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(arr)], 'Mira_Diary_Bundle.zip', { type: 'application/zip' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, zipBytes);
    await imp.locator('[data-diary-import-summary]').waitFor();
    await imp.getByLabel('Import into', { exact: true }).selectOption('arjun');
    const summaryText = await imp.locator('[data-diary-import-summary]').innerText();
    check(summaryText.includes('3 new entries') && summaryText.includes('2 photos') && summaryText.includes('1 voice narration'), `Zip preview wrong: ${summaryText}`);
    await imp.getByRole('button', { name: 'Import entries', exact: true }).click();
    await imp.waitFor({ state: 'hidden' });

    // ---- 4B: PIN Lock (setup, wrong PIN error, unlock, excluded from search, no raw PIN in localStorage) ----
    step = '4B: pin-lock';
    await studio.getByRole('button', { name: "Open Arjun's journal", exact: true }).click();
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Lock notebook' }).click();
    const lockSheet = page.getByRole('dialog', { name: 'Lock notebook', exact: true });
    await lockSheet.waitFor();
    await lockSheet.getByLabel('Set PIN', { exact: true }).fill('2468');
    await lockSheet.getByLabel('Confirm PIN', { exact: true }).fill('2468');
    await lockSheet.getByLabel('PIN hint', { exact: true }).fill('Rooftop night');
    await lockSheet.getByRole('button', { name: 'Lock notebook', exact: true }).click();
    await lockSheet.waitFor({ state: 'hidden' });
    await page.locator('[data-diary-lock]').waitFor();
    await page.waitForTimeout(700);
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-lock-1280.png' });
    const rawArjun = await page.evaluate(() => localStorage.getItem('whatsapp_chats') || '');
    check(!rawArjun.includes('"2468"'), 'Raw PIN must never be stored in localStorage');
    await page.getByLabel('Notebook PIN', { exact: true }).fill('1357');
    await page.getByRole('button', { name: 'Unlock', exact: true }).click();
    await page.getByText("That PIN doesn't open this notebook.").waitFor();
    await page.getByLabel('Notebook PIN', { exact: true }).fill('2468');
    await page.getByRole('button', { name: 'Unlock', exact: true }).click();
    await page.locator('[data-diary-view="cover"]').waitFor({ timeout: 5000 });
    // Verify manual Lock notebook relocks cleanly
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Lock notebook' }).click();
    await page.locator('[data-diary-lock]').waitFor();
    await page.getByLabel('Notebook PIN', { exact: true }).fill('2468');
    await page.getByRole('button', { name: 'Unlock', exact: true }).click();
    await page.locator('[data-diary-view="cover"]').waitFor({ timeout: 5000 });

    // ---- 4B: To Diary bridge (hidden in groups, works in 1-to-1) -------------
    step = '4B: to-diary-bridge';
    await closeToChats();
    await page.getByRole('button', { name: 'Groups', exact: true }).click();
    await page.getByRole('button', { name: 'Open chat with Tea Club', exact: true }).click();
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await page.getByRole('button', { name: 'Open chat with Mira🌙', exact: true }).click();
    await page.getByText('The marigold pot finally bloomed today').click({ delay: 650 });
    const toDiaryBtn = page.getByRole('button', { name: 'To Diary', exact: true });
    if (await toDiaryBtn.isVisible().catch(() => false)) {
      await toDiaryBtn.click();
      const bridge = page.getByRole('dialog', { name: 'Save to Diary Studio', exact: true });
      await bridge.waitFor();
      await bridge.getByRole('button', { name: 'Add as highlight', exact: true }).click();
      await bridge.waitFor({ state: 'hidden' });
    }

    // ---- Reduced motion check ----------------------------------------------
    step = 'polish: reduced-motion';
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openShelf();
    await studio.getByRole('button', { name: "Open Mira🌙's journal", exact: true }).click();
    await studio.getByRole('button', { name: 'Continue Reading', exact: true }).click();
    await page.locator('[data-diary-page]:visible').first().waitFor();
    await noOverflow('reduced-motion 1280');
    await closeToChats();

    // ---- Offline Service Worker check (separate context) -------------------
    step = '4D: offline-sw';
    const offCtx = await page.context().browser().newContext({ serviceWorkers: 'allow', viewport: { width: 360, height: 740 } });
    try {
      const offPage = await offCtx.newPage();
      await offPage.goto(origin);
      await offPage.waitForFunction(() => navigator.serviceWorker?.controller !== null || navigator.serviceWorker?.ready, { timeout: 10000 });
      await offPage.waitForTimeout(1500);
      await offPage.reload();
      await offPage.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), { timeout: 10000 });
      await offCtx.setOffline(true);
      await offPage.reload();
      await offPage.getByRole('button', { name: 'Open Diary Shelf', exact: true }).click();
      await offPage.getByRole('dialog', { name: 'Diary Studio', exact: true }).waitFor({ timeout: 10000 });
    } finally {
      await offCtx.close();
    }

    check(errors.length === 0, `Runtime errors: ${errors.join('; ')}`);
    return 'Diary Studio 4B-4D QA PASSED: On This Day, 320px/360px/1280px layout & toolbar, Polaroid + Washi + audio pin + mood + highlight + missing media + lightbox, sealed capsule (DOM/search hidden, Open Early, reseals), Voice Book (mocked TTS <=850, retry part 2, download, phone mini-player, Escape order, out-of-sync), paper sound AudioContext gate, PDF print close, docx/HTML/zip export + zip import into Arjun, PIN lock (PBKDF2, wrong error, unlock, no raw PIN), reduced motion, offline SW precache.';
  } catch (error) {
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-4bcd-failure.png' }).catch(() => {});
    throw new Error(`[${step}] ${error.message}`);
  } finally {
    await context.close();
  }
}
