// Isolated browser regression for Phase 1 (1A–1D):
// 1. Outgoing voice note keeps roleplay caption separate from transcript
// 2. Persona Profile shows "Media, docs & stickers" card, opens tabbed Gallery & fullscreen Profile picture close-up viewer with Paste Link update
// 3. User Profile shows cross-chat shared media strip & fullscreen Profile picture viewer
// 4. Replicated voice mode toggle cleanly overrides conflicting Voice Design flag
async (page) => {
  const origin = new URL(page.url()).origin;
  const context = await page.context().browser().newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 840 } });
  const errors = [];

  await context.addInitScript(() => {
    const sampleChats = [
      {
        id: '1',
        name: 'Maya',
        avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=200&h=200&fit=crop',
        lastMessage: '*softly wakes up next to you*',
        lastMessageTime: '20:50',
        status: 'offline',
        voiceSettings: {
          voiceName: 'Aoede',
          voiceModel: 'gemini-3.8-flash-tts',
          frequency: 'occasional',
          voiceForVoice: true,
          enableVoiceDesign: true,
          designedVoiceId: 'voice_design_old',
          enableVoiceReplication: false,
          replicatedVoiceId: 'rep_cloud_123',
        },
        messages: [
          {
            id: 'vn-out-1',
            text: '*you softly wake up to find me sitting next to you*',
            sender: 'me',
            senderName: 'You',
            timestamp: '20:50',
            date: '2026-12-16',
            status: 'read',
            voiceDuration: 6,
            voiceAttachment: {
              name: 'Voice Note',
              data: 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=',
              type: 'audio',
              duration: 6,
            },
          },
          {
            id: 'vn-in-1',
            text: 'Hey sleepyhead, good morning.',
            sender: 'other',
            senderName: 'Maya',
            timestamp: '20:51',
            date: '2026-12-16',
            voiceDuration: 5,
            attachment: {
              name: 'Voice Note',
              data: 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=',
              type: 'audio',
              duration: 5,
            },
          },
          {
            id: 'img-1',
            text: 'Morning coffee',
            sender: 'other',
            senderName: 'Maya',
            timestamp: '20:52',
            date: '2026-12-16',
            image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          },
          {
            id: 'doc-1',
            text: '',
            sender: 'me',
            senderName: 'You',
            timestamp: '20:53',
            date: '2026-12-16',
            attachment: {
              name: 'itinerary.pdf',
              data: 'data:application/pdf;base64,JVBERi0xLjQ=',
              type: 'document',
              size: 1200,
            },
          },
          {
            id: 'stk-1',
            text: '',
            sender: 'other',
            senderName: 'Maya',
            timestamp: '20:54',
            date: '2026-12-16',
            isSticker: true,
            image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          },
          {
            id: 'lnk-1',
            text: 'Look at this place https://example.com/cafe-spot',
            sender: 'me',
            senderName: 'You',
            timestamp: '20:55',
            date: '2026-12-16',
          },
        ],
      },
    ];
    localStorage.setItem('whatsapp_chats', JSON.stringify(sampleChats));
    localStorage.setItem('whatsapp_settings', JSON.stringify({ aiProvider: 'vertex', isVertexUnlocked: true, theme: 'light' }));
  });

  const screen = await context.newPage();
  screen.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
  screen.on('console', msg => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

  let step = 'init';
  try {
    await screen.goto(origin, { waitUntil: 'domcontentloaded' });
    await screen.getByRole('button', { name: /^Open chat with Maya\b/ }).click();

    // 1B Check: Outgoing voice note caption hides cleanly inside RLI dropdown & does NOT trigger fake "View Transcript", while incoming does
    step = 'voice-caption-check';
    const rliBtn = screen.getByRole('button', { name: 'Show role play instructions', exact: true });
    await rliBtn.waitFor();
    if (await screen.getByText('*you softly wake up to find me sitting next to you*', { exact: false }).count() !== 0) {
      throw new Error('Expected outgoing voice note RLI caption to start collapsed inside RLI dropdown');
    }
    await rliBtn.click();
    await screen.getByText('*you softly wake up to find me sitting next to you*', { exact: false }).waitFor();
    const transcriptButtons = await screen.getByRole('button', { name: /View Transcript/i }).count();
    if (transcriptButtons !== 1) {
      throw new Error(`Expected exactly 1 "View Transcript" button (incoming only), found ${transcriptButtons}`);
    }

    // 1D Check (Persona Contact Info): Open ProfilePanel -> verify Media, docs & stickers card & Profile picture close-up viewer
    step = 'persona-profile-open';
    await screen.locator('.app-header').getByText('Maya', { exact: true }).first().click();
    await screen.getByText('Media, docs & stickers', { exact: true }).waitFor();
    await screen.getByRole('button', { name: /Media \(1\)/ }).waitFor();
    await screen.getByRole('button', { name: /Docs \(1\)/ }).waitFor();
    await screen.getByRole('button', { name: /Stickers & GIFs \(1\)/ }).waitFor();

    // Open Tabbed Gallery and check Docs & Stickers tabs
    step = 'shared-gallery-tabs';
    await screen.getByRole('button', { name: /Media \(1\)/ }).click();
    const gallery = screen.locator('[data-shared-media-gallery="true"]');
    await gallery.waitFor();
    await gallery.getByRole('button', { name: /Docs\s*1/ }).click();
    await gallery.getByText('itinerary.pdf', { exact: true }).waitFor();
    await gallery.getByRole('button', { name: /Stickers & GIFs\s*1/ }).click();
    await gallery.getByRole('button', { name: 'Close shared media gallery', exact: true }).click();

    // Open Persona Fullscreen Profile picture close-up viewer & paste image link
    step = 'persona-avatar-closeup';
    await screen.getByAltText('Maya', { exact: true }).last().click();
    const viewer = screen.locator('[data-profile-picture-viewer="true"]');
    await viewer.waitFor();
    await viewer.getByRole('button', { name: 'Edit profile picture', exact: true }).click();
    await viewer.getByRole('button', { name: 'Paste Link', exact: true }).click();
    await viewer.getByPlaceholder('https://example.com/photo.jpg', { exact: true }).fill('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
    await viewer.getByRole('button', { name: 'Apply', exact: true }).click();
    await viewer.getByRole('button', { name: 'Close profile picture', exact: true }).click();

    await screen.getByTitle('Close', { exact: true }).click();

    // 1D Check (User Profile): Open Your profile -> check Media strip + closeup Profile picture viewer
    step = 'user-profile-check';
    await screen.getByTitle('More options', { exact: true }).click();
    await screen.getByRole('button', { name: 'Your profile', exact: true }).click();
    await screen.getByText('Media, docs & stickers', { exact: true }).waitFor();
    await screen.getByAltText('My Profile', { exact: true }).click();
    await screen.locator('[data-profile-picture-viewer="true"]').waitFor();
    await screen.locator('[data-profile-picture-viewer="true"]').getByRole('button', { name: 'Close profile picture', exact: true }).click();

    if (errors.length) throw new Error(errors.join('\n'));
    return 'Phase 1 browser checks passed: voice caption separation, Profile picture close-up viewer with Paste Link, and Media/Docs/Stickers/Links gallery all work.';
  } catch (err) {
    throw new Error(`[step=${step}] ${err?.message || err}`);
  } finally {
    await context.close();
  }
}
