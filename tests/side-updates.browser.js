// Synthetic browser verification for v1.9.9.9 side updates:
// 1. OG WhatsApp last-seen left slide marquee & stability
// 2. Dynamic online presence expiration (not stuck online)
// 3. 3-minute cooldown labels & Discord-style green memory-sync dot strictly during active sync
async (page) => {
  const origin = new URL(page.url()).origin;
  const check = (cond, msg) => { if (!cond) throw new Error(msg); };
  const context = await page.context().browser().newContext({ serviceWorkers: 'block', hasTouch: true, viewport: { width: 360, height: 800 } });
  const errors = [];

  let releaseDiary = null;
  let diaryResolvePayload = JSON.stringify({
    currentLocation: 'Cafe',
    currentCompany: 'With You',
    todayTimeline: ['09:15 Met at cafe'],
  });

  await context.route('**/api/gemini/auth', route => route.fulfill({ json: { ok: true } }));
  await context.route('**/api/gemini/generate', async route => {
    await route.fulfill({ json: { text: 'Got it, see you in a bit!' } });
  });
  await context.route('**/api/gemini/diary', async route => {
    await new Promise(resolve => { releaseDiary = resolve; });
    await route.fulfill({ json: { text: diaryResolvePayload } });
  });

  await context.addInitScript(() => {
    Math.random = () => 0.5;
    if (localStorage.getItem('__side_updates_seeded')) return;
    localStorage.setItem('__side_updates_seeded', '1');
    localStorage.setItem('whatsapp_settings', JSON.stringify({
      aiProvider: 'vertex',
      isVertexUnlocked: true,
      theme: 'dark',
      enableTextStacking: true,
      textStackingDelay: 4,
      enableDynamicOnlinePresence: true,
      sessionMemoryEnabled: true,
    }));
    const today = new Date().toISOString().slice(0, 10);
    localStorage.setItem('whatsapp_chats', JSON.stringify([
      {
        id: 'sohali',
        name: 'Sohali',
        avatar: '/favicon.svg',
        status: 'offline',
        lastSeenTime: '15:48',
        lastMessage: 'See you around 4',
        lastMessageTime: '15:48',
        voiceSettings: { frequency: 'off' },
        messages: [
          { id: 's-1', sender: 'me', text: 'Hey Sohali!', timestamp: '15:45', date: today, status: 'read' },
          { id: 's-p1', sender: 'other', text: 'Morning coffee shot', timestamp: '15:46', date: today, image: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="#2d4a53"/><circle cx="120" cy="120" r="60" fill="#e0b589"/></svg>') },
          { id: 's-p2', sender: 'me', text: 'Walking back now', timestamp: '15:47', date: today, status: 'read', image: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="#3a2d53"/><rect x="60" y="60" width="120" height="120" fill="#b89ed6"/></svg>') },
          { id: 's-st1', sender: 'other', text: 'Sticker 1', timestamp: '15:47', date: today, isSticker: true, image: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><circle cx="80" cy="80" r="65" fill="#21c063"/></svg>') },
          { id: 's-st2', sender: 'me', text: 'Sticker 2', timestamp: '15:48', date: today, status: 'read', isSticker: true, image: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><circle cx="80" cy="80" r="65" fill="#f59e0b"/></svg>') },
          { id: 's-2', sender: 'other', text: 'See you around 4', timestamp: '15:48', date: today },
        ],
      },
    ]));
  });

  const screen = await context.newPage();
  screen.setDefaultTimeout(15000);
  screen.on('pageerror', e => errors.push(e.message));

  try {
    // --- Mobile check first: Settings copy (`3 min quiet rest pass`) & Nano Banana 3 default ---
    await screen.goto(origin);
    await screen.getByRole('button', { name: 'Settings', exact: true }).click();
    await screen.getByText(/3 min quiet rest pass/i).waitFor();
    check(
      await screen.evaluate(() => Array.from(document.querySelectorAll('select')).some(s => s.value === 'gemini-nano-banana-3')),
      'Expected Nano Banana 3 (gemini-nano-banana-3) to be the default selected image model in Settings'
    );
    await screen.getByTitle('Close Settings', { exact: true }).click();

    // --- Desktop check: Desktop static last-seen ---
    await screen.setViewportSize({ width: 1280, height: 800 });
    await screen.waitForTimeout(150);
    await screen.getByRole('button', { name: /^Open chat with Sohali/ }).click();
    const presence = screen.locator('.chat-presence');
    await presence.waitFor();
    check(
      await presence.evaluate(el => el.getAttribute('data-presence-marquee') === 'static'),
      'Expected static last-seen label on 1280px desktop header'
    );

    // --- Mobile viewports: OG WhatsApp marquee slide ---
    await screen.setViewportSize({ width: 320, height: 800 });
    await screen.waitForTimeout(150);
    check(
      await presence.evaluate(el => el.getAttribute('data-presence-marquee') === 'sliding' && getComputedStyle(el).textOverflow !== 'ellipsis' && el.scrollWidth <= el.clientWidth + 1),
      'Last-seen marquee did not activate cleanly at 320px'
    );

    await screen.setViewportSize({ width: 412, height: 800 });
    await screen.waitForTimeout(150);
    check(
      await presence.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().bottom <= el.closest('.app-header').getBoundingClientRect().bottom),
      'Last-seen header overflowed vertically at 412px'
    );

    // Reload cleanly on 360x800 mobile to verify initial position -> smooth slide left -> settled timestamp
    await screen.setViewportSize({ width: 360, height: 800 });
    await screen.goto(origin);
    await screen.getByRole('button', { name: /^Open chat with Sohali/ }).click();
    await presence.waitFor();
    await screen.waitForTimeout(200);

    const initialMetrics = await presence.evaluate(el => {
      const vp = el.closest('.chat-presence-viewport');
      return {
        marquee: el.getAttribute('data-presence-marquee'),
        leftDiff: Math.round(el.getBoundingClientRect().left - vp.getBoundingClientRect().left),
        text: el.textContent?.trim(),
        textOverflow: getComputedStyle(el).textOverflow,
      };
    });
    check(initialMetrics.marquee === 'sliding', `Expected sliding marquee at 360px, got ${JSON.stringify(initialMetrics)}`);
    check(initialMetrics.textOverflow !== 'ellipsis', 'textOverflow must not be ellipsis');
    check(Math.abs(initialMetrics.leftDiff) <= 2, `Expected initial X ~0 before slide, got ${initialMetrics.leftDiff}`);
    await screen.screenshot({ path: 'output/playwright/side-updates-marquee-start-360.png' });

    // Wait past the 4.4s animation duration for forwards settlement: whole "last seen today at " off-screen left, ONLY time remains
    await screen.waitForTimeout(4500);
    const settledMetrics = await presence.evaluate(el => {
      const vp = el.closest('.chat-presence-viewport');
      const prefixEl = el.querySelector('.chat-presence-prefix');
      const timeEl = el.querySelector('.chat-presence-time');
      const rEl = el.getBoundingClientRect();
      const rVp = vp.getBoundingClientRect();
      const rPrefix = prefixEl.getBoundingClientRect();
      const rTime = timeEl.getBoundingClientRect();
      return {
        leftDiff: Math.round(rEl.left - rVp.left),
        rightDiff: Math.round(rEl.right - rVp.right),
        prefixRightRelativeToViewportLeft: Math.round(rPrefix.right - rVp.left),
        timeLeftRelativeToViewportLeft: Math.round(rTime.left - rVp.left),
        timeText: timeEl.textContent?.trim(),
        transform: getComputedStyle(el).transform,
      };
    });
    check(settledMetrics.leftDiff < -50, `Expected full prefix slide left at 360px, got ${JSON.stringify(settledMetrics)}`);
    check(settledMetrics.prefixRightRelativeToViewportLeft <= 1, `Expected entire "last seen today at " prefix off-screen left, got ${JSON.stringify(settledMetrics)}`);
    check(Math.abs(settledMetrics.timeLeftRelativeToViewportLeft) <= 2, `Expected ONLY time ("15:48") aligned at left edge, got ${JSON.stringify(settledMetrics)}`);
    check(settledMetrics.timeText === '15:48', `Expected time text "15:48", got ${settledMetrics.timeText}`);
    check(settledMetrics.rightDiff <= 2, `Expected time to fit inside viewport right edge, got ${JSON.stringify(settledMetrics)}`);
    await screen.screenshot({ path: 'output/playwright/side-updates-marquee-settled-360.png' });

    // --- Swipeable In-Chat Lightbox + Contact Info Gallery (Media & Stickers) ---
    // 1. In-chat swipe across photos + stickers directly inside conversation
    await screen.locator('.mobile-conversation img[alt="Sent photo"]').first().click();
    await screen.locator('[data-lightbox-gallery="true"]').waitFor();
    await screen.getByText('1 / 4', { exact: true }).waitFor();
    await screen.evaluate(() => {
      const stage = document.querySelector('[data-testid="lightbox-stage"]');
      const makeTouch = (x, y) => new Touch({ identifier: 1, target: stage, clientX: x, clientY: y });
      stage.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [makeTouch(300, 350)] }));
      stage.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [makeTouch(140, 352)] }));
      stage.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, changedTouches: [makeTouch(140, 352)] }));
    });
    await screen.getByText('2 / 4', { exact: true }).waitFor();
    await screen.keyboard.press('ArrowRight');
    await screen.getByText('3 / 4', { exact: true }).waitFor();
    await screen.keyboard.press('ArrowLeft');
    await screen.getByText('2 / 4', { exact: true }).waitFor();
    await screen.keyboard.press('Escape');

    // 2. Shared Media Gallery Modal: swipe across Media tab AND Stickers & GIFs tab
    await screen.locator('.mobile-conversation .app-header h2').first().click();
    await screen.getByText(/Media \(2\)/i).click();
    await screen.locator('[data-shared-media-gallery="true"] button img').first().click();
    await screen.getByText('1 / 2', { exact: true }).waitFor();
    await screen.keyboard.press('ArrowRight');
    await screen.getByText('2 / 2', { exact: true }).waitFor();
    await screen.screenshot({ path: 'output/playwright/gallery-swipe-media.png' });
    await screen.keyboard.press('Escape');

    await screen.locator('[data-shared-media-gallery="true"] button').filter({ hasText: 'Stickers & GIFs' }).click();
    await screen.locator('[data-shared-media-gallery="true"] button img').first().click();
    await screen.getByText('1 / 2', { exact: true }).waitFor();
    await screen.keyboard.press('ArrowRight');
    await screen.getByText('2 / 2', { exact: true }).waitFor();
    await screen.screenshot({ path: 'output/playwright/gallery-swipe-stickers.png' });
    await screen.keyboard.press('Escape');
    await screen.getByRole('button', { name: 'Close shared media gallery' }).click();

    // --- Discord green syncing dot across Mobile Profile + Desktop ChatList / Header / Profile ---
    await screen.getByText('Sentience: Active Memory (2-Day)', { exact: true }).click();
    await screen.getByText(/\(3m quiet sync\)/i).waitFor();

    check((await screen.locator('[data-testid="memory-sync-dot"]').count()) === 0, 'Sync dot must not appear before syncing starts');

    const updateBtn = screen.getByRole('button', { name: /Update Active/i });
    await updateBtn.click();
    await screen.waitForFunction(() => !!document.querySelector('[data-testid="memory-sync-dot"]'));
    await screen.waitForTimeout(150);

    const mobileDotCount = await screen.locator('[data-testid="memory-sync-dot"]').count();
    check(mobileDotCount >= 1, `Expected syncing dot while manual sync is in-flight on mobile, got ${mobileDotCount}`);
    await screen.getByText(/Syncing memory/i).waitFor();
    await screen.screenshot({ path: 'output/playwright/side-updates-sync-dot-mobile.png' });

    // Switch to Desktop while still in-flight to verify ChatList + ChatWindow header + ProfilePanel all show green dot simultaneously
    await screen.setViewportSize({ width: 1280, height: 800 });
    await screen.waitForTimeout(150);
    const desktopDotCount = await screen.locator('[data-testid="memory-sync-dot"]').count();
    check(desktopDotCount === 3, `Expected 3 syncing dots on Desktop (ChatList + Header + Profile), got ${desktopDotCount}`);
    await screen.screenshot({ path: 'output/playwright/side-updates-sync-dot-desktop.png' });

    // Complete diary sync and verify every green dot disappears cleanly
    check(typeof releaseDiary === 'function', 'Expected /api/gemini/diary request handler to pause response');
    releaseDiary();
    await screen.waitForFunction(() => document.querySelectorAll('[data-testid="memory-sync-dot"]').length === 0);
    check((await screen.getByText(/Syncing memory/i).count()) === 0, 'Syncing memory pill remained visible after sync completed');
    await screen.screenshot({ path: 'output/playwright/side-updates-sync-dot-cleared.png' });

    // --- Online presence expiration (does not stay stuck online) ---
    await screen.setViewportSize({ width: 360, height: 800 });
    await screen.locator('[data-panel-close]').click();
    const input = screen.getByRole('textbox', { name: 'Message' }).last();
    await input.fill('Ping test');
    await input.press('Enter');
    await screen.getByText('Got it, see you in a bit!').last().waitFor();
    await screen.waitForFunction(() => document.querySelector('.chat-presence')?.textContent?.toLowerCase().includes('last seen today at'), undefined, { timeout: 14000 });

    check(errors.length === 0, `Page errors occurred: ${errors.join('\n')}`);
    return 'All side updates verified: OG last-seen marquee slides & settles cleanly, online expires cleanly, 3m rest labels updated, and Discord green syncing dot appears strictly while syncing across ChatList, Header, and Profile.';
  } finally {
    await context.close();
  }
}
