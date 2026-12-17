// Isolated browser regression for v1.9.9.9: failed message deletion, instant online read, recent retry/edit with hint, and session memory editing.
async (page) => {
  const origin = new URL(page.url()).origin;
  const context = await page.context().browser().newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const errors = [];

  const generatePayloads = [];
  let mockAccountUnlocked = false;
  await context.route('**/api/gemini/backup*', async route => {
    const reqUrl = new URL(route.request().url());
    const body = route.request().method() === 'POST' ? JSON.parse(route.request().postData() || '{}') : {};
    const action = body.action || reqUrl.searchParams.get('action');
    if (action === 'account-session') {
      return route.fulfill({
        status: 200,
        json: {
          ok: true,
          accountUnlocked: mockAccountUnlocked,
          ...(mockAccountUnlocked ? {
            firebaseConfig: {
              apiKey: 'AIzaSyTestSyntheticKey123456',
              authDomain: 'gen-lang-client-0100408368.firebaseapp.com',
              projectId: 'gen-lang-client-0100408368',
              storageBucket: 'gen-lang-client-0100408368.firebasestorage.app',
              messagingSenderId: '157534643202',
              appId: '1:157534643202:web:bf6d95c83364a4c219b31b',
              databaseId: 'wassap',
            },
          } : {}),
        },
      });
    }
    if (action === 'unlock-account') {
      if (body.passcode === 'synthetic-cloud-passkey') {
        mockAccountUnlocked = true;
        return route.fulfill({
          status: 200,
          json: {
            ok: true,
            accountUnlocked: true,
            firebaseConfig: {
              apiKey: 'AIzaSyTestSyntheticKey123456',
              authDomain: 'gen-lang-client-0100408368.firebaseapp.com',
              projectId: 'gen-lang-client-0100408368',
              storageBucket: 'gen-lang-client-0100408368.firebasestorage.app',
              messagingSenderId: '157534643202',
              appId: '1:157534643202:web:bf6d95c83364a4c219b31b',
              databaseId: 'wassap',
            },
          },
        });
      }
      return route.fulfill({ status: 401, json: { ok: false, locked: true, error: 'Incorrect account passkey.' } });
    }
    if (action === 'lock-account') {
      mockAccountUnlocked = false;
      return route.fulfill({ status: 200, json: { ok: true, accountUnlocked: false } });
    }
    return route.fulfill({ status: 200, json: { ok: true } });
  });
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

  let step = 'init';
  try {
    step = 'goto';
    await screen.goto(origin);
    step = 'seed-idb';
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

    step = 'open-maya-1';
    await screen.getByRole('button', { name: 'Open chat with Maya', exact: true }).click();

    // 1. Delete failed message and verify outbox stays empty past 5s flush interval and after reload
    step = 'delete-failed-msg';
    const failedBubble = screen.getByText('Failed to send', { exact: true });
    const box = await failedBubble.boundingBox();
    await screen.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await screen.mouse.down();
    await screen.waitForTimeout(500);
    await screen.mouse.up();
    await screen.getByTitle('Delete message', { exact: true }).click();
    await screen.getByRole('button', { name: 'Delete', exact: true }).click();
    await screen.waitForTimeout(5500);
    step = 'reload-after-delete';
    await screen.reload();
    step = 'open-maya-2';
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
    step = 'edit-and-retry';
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
    step = 'instant-online-read';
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

    // 4. Global Settings keeps only the ON/OFF toggle + mode; per-persona editor lives in Contact Info -> Sentience: Active Memory (2-Day)
    step = 'back-to-chats';
    await screen.getByRole('button', { name: 'Back to chats', exact: true }).click();
    step = 'open-settings';
    await screen.getByRole('button', { name: 'Settings', exact: true }).click();
    await screen.getByRole('switch', { name: 'Active Memory (2-Day)', exact: true }).waitFor();
    const btSwitch = screen.getByRole('switch', { name: 'Keep Bluetooth Audio Hi-Fi', exact: true });
    await btSwitch.waitFor();
    if (await btSwitch.getAttribute('aria-checked') !== 'true') {
      throw new Error('Expected Keep Bluetooth Audio Hi-Fi switch to default to ON');
    }
    const settingsEditorCount = await screen.getByPlaceholder('e.g. Cafe near college, My apartment', { exact: true }).count();
    if (settingsEditorCount !== 0) {
      throw new Error(`Expected per-persona Session Memory editor to be removed from Global Settings, found ${settingsEditorCount}`);
    }
    step = 'close-settings';
    await screen.getByTitle('Close Settings', { exact: true }).click();

    step = 'open-maya-profile';
    await screen.getByRole('button', { name: /^Open chat with Maya\b/ }).click();
    await screen.locator('.mobile-conversation').getByAltText('Maya', { exact: true }).click();
    await screen.getByText('Sentience: Active Memory (2-Day)', { exact: true }).click();
    await screen.getByRole('button', { name: 'Update Active', exact: true }).waitFor();
    // Verify background turns auto-populated Today timeline automatically before manual edits
    await screen.getByText(/Synced /, { exact: false }).waitFor();
    // Test In-House Local & Smart Auto diagnostic buttons directly inside persona settings
    await screen.getByRole('button', { name: 'Test Modes', exact: true }).click();
    await screen.getByLabel('Custom test message', { exact: true }).fill('Just arrived at the library together');
    await screen.getByRole('button', { name: 'Test In-House Local', exact: true }).click();
    await screen.getByText('PASS · In-House Local', { exact: true }).waitFor();
    await screen.getByRole('button', { name: 'Test Smart Auto (AI)', exact: true }).click();
    await screen.getByText('PASS · Smart Auto (AI)', { exact: true }).waitFor();
    await screen.getByRole('button', { name: 'Hide Tester', exact: true }).click();
    const locInput = screen.getByPlaceholder('e.g. Cafe near college, My apartment', { exact: true });
    await locInput.fill('City Library');
    await screen.getByRole('button', { name: 'Save Correction', exact: true }).click();
    await screen.getByText('User Locked', { exact: true }).waitFor();

    // 5. Profile & Google Sync: starts locked/optional, rejects wrong passkey, unlocks to Sign in / Create Account options
    step = 'open-user-profile';
    await screen.getByTitle('Close', { exact: true }).click();
    await screen.getByRole('button', { name: 'Back to chats', exact: true }).click();
    await screen.getByTitle('More options', { exact: true }).click();
    await screen.getByRole('button', { name: 'Your profile', exact: true }).click();
    await screen.getByText('Google Account & Cloud Sync', { exact: true }).waitFor();
    const passInput = screen.getByLabel('Account Passkey', { exact: true });
    await passInput.fill('wrong-key');
    await screen.getByRole('button', { name: 'Unlock', exact: true }).click();
    await screen.getByText('Incorrect account passkey.', { exact: true }).waitFor();
    await passInput.fill('synthetic-cloud-passkey');
    await screen.getByRole('button', { name: 'Unlock', exact: true }).click();
    await screen.getByRole('button', { name: 'Sign in with Google', exact: true }).waitFor();
    await screen.getByRole('button', { name: 'Create Account', exact: true }).waitFor();

    if (errors.length) throw new Error(errors.join('\n'));
    return 'v1.9.9.9 browser checks passed: failed deletion permanent, edit & retry with hint works, instant online read works in normal mode, Global Settings holds toggle only, Persona Profile session memory user lock persists, and Google Cloud Account lock/unlock gate works.';
  } catch (err) {
    const snap = await screen.evaluate(() => ({
      buttons: Array.from(document.querySelectorAll('[aria-label], button')).slice(0, 20).map(el => el.getAttribute('aria-label') || el.textContent?.trim()).filter(Boolean),
      heading: document.querySelector('h1,h2,h3')?.textContent?.trim(),
      panels: Array.from(document.querySelectorAll('[data-app-panel]')).map(el => el.getAttribute('data-app-panel')),
    })).catch(() => ({}));
    throw new Error(`[step=${step}] ${err?.message || err} | dom=${JSON.stringify(snap)}`);
  } finally {
    await context.close();
  }
}
