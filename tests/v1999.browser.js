// Isolated browser regression for v1.9.9.9: failed message deletion, instant online read, recent retry/edit with hint, and session memory editing.
async (page) => {
  const origin = new URL(page.url()).origin;
  const context = await page.context().browser().newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const errors = [];

  const generatePayloads = [];
  await context.route('**/api/gemini/auth', route => route.fulfill({ json: { ok: true } }));
  await context.route('**/api/gemini/generate', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    generatePayloads.push(body);
    if (body.initiationContext && body.initiationContext.includes('teasing tone')) {
      return route.fulfill({ json: { text: 'Oh really now?' } });
    }
    return route.fulfill({ json: { text: `Reply #${generatePayloads.length}` } });
  });
  await context.route('**/api/gemini/diary', route => route.fulfill({
    json: { text: JSON.stringify({ currentLocation: 'Cafe', currentCompany: 'With You', todayTimeline: ['Met at cafe'] }) }
  }));

  await context.addInitScript(() => {
    Math.random = () => 0.5;
    if (sessionStorage.getItem('__v1999_seeded')) return;
    sessionStorage.setItem('__v1999_seeded', '1');
    const failedMsg = { id: 'failed-1', text: 'Failed to send', sender: 'me', status: 'failed', timestamp: '10:00', date: '2026-12-04' };
    const prevUser = { id: 'u-1', text: 'Original prompt', sender: 'me', status: 'read', timestamp: '10:01', date: '2026-12-04' };
    const prevAi = { id: 'a-1', text: 'Original reply', sender: 'other', responseToMessageId: 'u-1', timestamp: '10:02', date: '2026-12-04' };
    localStorage.setItem('whatsapp_settings', JSON.stringify({
      aiProvider: 'vertex',
      theme: 'dark',
      enableTextStacking: true,
      textStackingDelay: 10,
      enableDynamicOnlinePresence: false,
      enableNotifications: false,
      sessionMemoryEnabled: true,
      sessionMemoryMode: 'auto'
    }));
    localStorage.setItem('whatsapp_chats', JSON.stringify([
      {
        id: 'maya',
        name: 'Maya',
        avatar: '/favicon.svg',
        status: 'offline',
        messages: [failedMsg, prevUser, prevAi],
        voiceSettings: { frequency: 'off' }
      }
    ]));
  });

  const screen = await context.newPage();
  screen.setDefaultTimeout(15000);
  screen.on('pageerror', err => errors.push(err.message));

  try {
    await screen.goto(origin);
    await screen.evaluate(async () => {
      const failedMsg = { id: 'failed-1', text: 'Failed to send', sender: 'me', status: 'failed', timestamp: '10:00', date: '2026-12-04' };
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('whatsapp_offline_db', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('pending_outbox', { keyPath: 'id' });
          req.result.createObjectStore('synced_background', { keyPath: 'id' });
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('pending_outbox', 'readwrite');
          tx.objectStore('pending_outbox').put({ id: 'failed-1', chatId: 'maya', message: failedMsg, queuedAt: Date.now() - 10000 });
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => reject(tx.error);
        };
      });
    });

    await screen.getByRole('button', { name: 'Open chat with Maya', exact: true }).click();

    // 1. Delete failed message and verify outbox stays empty past 5s flush interval and after reload
    const failedBubble = screen.getByText('Failed to send', { exact: true });
    const box = await failedBubble.boundingBox();
    await screen.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await screen.mouse.down();
    await screen.waitForTimeout(500);
    await screen.mouse.up();
    await screen.getByTitle('Delete message', { exact: true }).click();
    await screen.getByRole('button', { name: 'Delete', exact: true }).click();
    await screen.waitForTimeout(5500);
    await screen.reload();
    await screen.getByRole('button', { name: 'Open chat with Maya', exact: true }).click();
    const remainingAfterDelete = await screen.evaluate(async () => {
      const chats = JSON.parse(localStorage.getItem('whatsapp_chats'));
      const outboxCount = await new Promise(resolve => {
        const req = indexedDB.open('whatsapp_offline_db', 1);
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('pending_outbox').objectStore('pending_outbox').getAll();
          r.onsuccess = () => { db.close(); resolve(r.result.length); };
        };
      });
      return { hasFailed: chats[0].messages.some(m => m.id === 'failed-1'), outboxCount };
    });
    if (remainingAfterDelete.hasFailed || remainingAfterDelete.outboxCount !== 0) {
      throw new Error(`Failed message resurrected: ${JSON.stringify(remainingAfterDelete)}`);
    }

    // 2. Touch/hold recent user message -> Edit & Retry with optional hint
    const userBubble = screen.getByText('Original prompt', { exact: true });
    const uBox = await userBubble.boundingBox();
    await screen.mouse.move(uBox.x + uBox.width / 2, uBox.y + uBox.height / 2);
    await screen.mouse.down();
    await screen.waitForTimeout(500);
    await screen.mouse.up();
    await screen.getByTitle('Edit & Retry message', { exact: true }).click();
    await screen.getByPlaceholder('Edit your message before retrying...', { exact: true }).fill('Edited prompt text');
    await screen.getByPlaceholder(/Optional: e\.g\./).fill('use a teasing tone');
    await screen.getByRole('button', { name: 'Save Edit & Retry', exact: true }).click();
    await screen.getByText('Oh really now?', { exact: true }).last().waitFor();

    // 3. Normal mode instant read & fast reply when persona is online
    await screen.waitForFunction(() => JSON.parse(localStorage.getItem('whatsapp_chats'))[0].status === 'online');
    const input = screen.getByRole('textbox', { name: 'Message', exact: true });
    await input.fill('Fast online follow-up');
    await input.press('Enter');
    await screen.waitForFunction(() => {
      const msgs = JSON.parse(localStorage.getItem('whatsapp_chats'))[0].messages;
      const m = msgs.find(x => x.text === 'Fast online follow-up');
      return m && m.status === 'read';
    }, undefined, { timeout: 1500 });
    await screen.getByText(/Reply #2/, { exact: true }).last().waitFor({ timeout: 4000 });

    // 4. Settings Session Memory Inspector: manual correction persists & shows User Locked
    await screen.getByRole('button', { name: 'Back to chats', exact: true }).click();
    await screen.getByRole('button', { name: 'Settings', exact: true }).click();
    const locInput = screen.getByPlaceholder('e.g. Cafe near college, My apartment', { exact: true });
    await locInput.fill('City Library');
    await screen.getByRole('button', { name: 'Save Correction', exact: true }).click();
    await screen.getByText('User Locked', { exact: true }).waitFor();

    if (errors.length) throw new Error(errors.join('\n'));
    return 'v1.9.9.9 browser checks passed: failed deletion permanent, edit & retry with hint works, instant online read works in normal mode, and session memory user lock persists.';
  } finally {
    await context.close();
  }
}
