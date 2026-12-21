// Diary Studio (v2.0.0 Phase 4) browser regression. Run with an isolated playwright-cli session against a local
// build (README "Browser regression"). Synthetic personas and prose only; every /api/gemini call is mocked.
async (page) => {
  const origin = /^https?:/.test(page.url()) ? new URL(page.url()).origin : 'http://127.0.0.1:3013';
  const check = (value, message) => { if (!value) throw new Error(message); };
  const AI_TEXT = '*Late evening, after the rain*\n\nDear Diary,\nThe terrace smelled of wet soil and somebody downstairs was frying pakoras, which felt personal.\n\n"Bas ek photo bhej do," I said, and the tomato plant posed like it had an agent.\n\nI think small evenings like this are why I keep a notebook at all. Goodnight, little pages.';
  const context = await page.context().browser().newContext({ serviceWorkers: 'block', viewport: { width: 360, height: 740 }, hasTouch: true });
  const errors = [];
  let step = 'start';
  const diaryRequests = [];
  let diaryMode = 'ok';
  // Anything not mocked below would be a paid call: refuse it.
  await context.route('**/api/gemini/**', route => route.fulfill({ status: 503, json: { error: 'Blocked in the diary regression' } }));
  await context.route('**/api/gemini/auth', route => route.fulfill({ json: { ok: true } }));
  await context.route('**/api/gemini/diary', route => {
    diaryRequests.push(route.request().postDataJSON());
    return diaryMode === 'ok'
      ? route.fulfill({ json: { text: AI_TEXT } })
      : route.fulfill({ status: 500, json: { error: 'Vertex AI Diary generation failed: synthetic outage for the regression' } });
  });
  await context.addInitScript(() => {
    const now = new Date();
    const key = offset => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const noon = dateKey => new Date(`${dateKey}T12:00:00`).toISOString();
    const avatar = (letter, color) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${color}"/><text x="32" y="42" font-size="30" text-anchor="middle" fill="#fff" font-family="sans-serif">${letter}</text></svg>`)}`;
    window.__diaryKey = key;
    // 22 legacy-shaped entries in the same mix as tests/diary-studio.test.ts (original prose; the capsule is already open).
    window.__diaryFixture = () => {
      const persona = 'Mira🌙';
      const foreign = ['old-phone-chat', 'tablet-chat-2', 'backup-chat-9'];
      const chronicle = [
        'The interaction began a little after nine, with a photo of a lopsided clay bowl from the pottery class.',
        'We traded opinions on whether a bowl with character is still a bowl, and agreed it is mostly character.',
        'Later the talk drifted to the monsoon timetable and the 7:40 local that never keeps its promises.',
        'She mentioned a terrace garden that needs a pep talk before every storm, so we wrote it one together.',
        'The conversation closed with plans to try the new kulfi stall near the old library steps.',
      ];
      const diary = [
        'Aaj office mein itna kaam tha ki lunch bhi chai ke saath hi khatam hua... phir bhi shaam ko uska message dekh ke sab halka lagne laga.',
        '"Bas paanch minute aur," he said, and then we talked for an hour about clay bowls, train delays and the exact colour of wet rooftops.',
        'I bought two kulfis for ₹500 at the fancy place near the station and immediately regretted the **math**, but the pista one was worth every rupee.',
        'The auto driver hummed old film songs the whole way home and refused the extra ten rupees, which felt like a tiny blessing on a long day 👩🏽‍🍳.',
        'My handwriting gets worse the happier I am, which explains the state of this page 🤦🏻‍♀️ and the ink blot shaped like a tortoise.',
        'Thoda sa dar bhi lag raha tha, par usne kaha "tension mat le" aur sach mein tension chali gayi... kitna ajeeb hai na.',
        'Rain on a tin roof sounds exactly like applause if you are tired enough, and tonight the whole colony clapped for us 🌧️.',
      ];
      const closings = ['Bas, ab so jaati hoon... kal phir likhungi 🌙', 'Lights off now, little notebook. Tomorrow has its own pages.', 'Chalo, neend aa rahi hai... see you after sunrise ✨'];
      const recollection = [
        'Looking back over these days feels like turning a jar of buttons onto the floor and sorting them by colour.',
        'It started with the pottery class, the one where the wheel spun faster than my patience and the teacher called my bowl brave.',
        'Then came the long weekend of rain, when the 7:40 local gave up entirely and we spent the evening describing our windows to each other.',
        '"Stay till the chai gets cold."',
        'On Tuesday the power went out across the lane, and the silence was so sudden that the dogs forgot to bark for a full minute.',
        'Wednesday was the library card saga, which involved a missing photo, a very stern clerk and a surprising amount of laughter.',
        'Thursday we planned a picnic that turned into sitting on the steps of the old library until the guard sighed at us twice.',
        'Friday brought a parcel of seeds for the terrace garden, labelled in handwriting so tiny that we guessed half the names.',
        'Saturday was quiet in the best way, the kind of quiet that settles after a good call, like a room still humming with music.',
        'Sunday deserves its own page, so here it is in one breath: we woke up early for no reason at all, walked to the flower market before the shutters were fully up, bargained badly for marigolds, bought a paper cone of roasted peanuts that we did not need, watched a man repair a bicycle chain with the patience of a monk, got caught in a drizzle that could not decide whether to commit, sheltered under the awning of a shop that sold only brass bells, listened to every single bell being tested by a very serious child, shared one umbrella that was clearly built for a single person, missed the first bus on purpose because the conversation was not finished, caught the second one by running in the most undignified way possible, and reached home soaked, sunburnt and somehow completely rested, which I still cannot explain properly even now that I am writing it all down carefully.',
        'If someone asked me what these days were about, I would say they were about small things done slowly with someone who notices them.',
        'Okay, enough remembering for one night. The buttons are back in the jar, mostly sorted. 🌻',
      ];
      const entries = [];
      ['Clay day', 'Late train', 'Terrace pep talk', 'Kulfi plans', 'Umbrella casualty', 'Seed parcel', 'Quiet lane', 'Window report'].forEach((title, index) => {
        const date = key(-140 + index * 3);
        const lines = chronicle.map((_, offset) => chronicle[(index + offset) % chronicle.length]);
        entries.push({ id: `memory-17860${index}0000`, chatId: foreign[index % 3], title, startDate: date, endDate: date, summary: `Memory from ${date} with ${persona}\n${lines.join(' ')}\n\n${lines.slice(1).join(' ')}\n\n${lines.slice(2).join(' ')}\n\n${lines[0]}\n\n${lines[4]}`, createdAt: noon(date) });
      });
      for (let index = 0; index < 9; index++) {
        const date = key(-110 + index * 8);
        const paragraphs = diary.map((_, offset) => diary[(index + offset) % diary.length]).slice(0, 4 + (index % 4));
        const [, month, day] = date.split('-').map(Number);
        const monthName = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][month - 1];
        const opening = `*${day} ${monthName}*\n*Dear Diary,*\n${paragraphs[0]}`;
        const written = index === 2 ? key(-110 + index * 8 + 2) : date;
        entries.push({ id: `memory-17870${index}0000`, chatId: foreign[(index + 1) % 3], title: `${persona}'s Diary - ${date}`, startDate: date, endDate: date, summary: [opening, ...paragraphs.slice(1), closings[index % closings.length]].join('\n\n'), createdAt: noon(written) });
      }
      entries.push({ id: 'memory-1788800000000', chatId: foreign[0], title: `${persona}'s Recollection of Events - ${key(-34)} - ${key(-28)}`, startDate: key(-34), endDate: key(-28), summary: recollection.join('\n\n'), createdAt: noon(key(-28)) });
      entries.push({ id: 'memory-1788900000000', chatId: foreign[1], title: `${persona}'s Recollection of Events - ${key(-24)} - ${key(-18)}`, startDate: key(-24), endDate: key(-18), summary: [...recollection.slice(0, 9), recollection[10], recollection[11]].join('\n\n'), createdAt: noon(key(-17)) });
      entries.push({ id: 'memory-1789000000000', chatId: foreign[2], callId: 'call-1789000000000', title: 'Call with Mira', startDate: key(-12), endDate: key(-12), summary: 'We talked for forty minutes about the seed parcel and which pots get the sunniest corner.\n\nShe promised to send photos once the first leaves show up.', createdAt: noon(key(-12)) });
      entries.push({ id: 'memory-1789100000000', chatId: foreign[0], title: 'For the first rainy morning', startDate: key(-9), endDate: key(-9), summary: 'A letter that was sealed for a while: open the window, smell the rain, and remember the terrace looked like this once.', createdAt: noon(key(-9)), unlockAt: key(-2), sealedPrompt: 'Open on the first rainy morning' });
      entries.push({ id: 'memory-1789200000000', chatId: foreign[1], title: 'Notes from the window seat', startDate: key(-6), endDate: key(-6), summary: 'A page I wrote myself, about the window seat and the pigeons that judge my breakfast.\n\nThey were especially judgmental today.', createdAt: noon(key(-6)), entryType: 'custom', tags: ['window', 'pigeons'], chapter: 'Window Notes', weather: 'Winter sun', location: 'Window seat' });
      const order = [13, 2, 19, 7, 0, 21, 11, 16, 4, 18, 9, 1, 14, 20, 6, 12, 3, 17, 10, 5, 15, 8];
      return order.map(index => entries[index]);
    };
    // Capture downloads instead of writing files.
    window.__diaryDownloads = [];
    const blobs = new Map();
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = object => { const url = createObjectURL(object); blobs.set(url, object); return url; };
    const anchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) { window.__diaryDownloads.push({ name: this.download, blob: blobs.get(this.href) }); return; }
      return anchorClick.call(this);
    };
    if (localStorage.getItem('diary_test_seeded')) return;
    localStorage.setItem('diary_test_seeded', '1');
    localStorage.setItem('whatsapp_settings', JSON.stringify({ aiProvider: 'vertex', theme: 'light', shareUserInfo: true }));
    localStorage.setItem('whatsapp_user', JSON.stringify({ name: 'Sam', about: 'Collector of small moments.', status: 'Available', avatar: avatar('S', '#54656f') }));
    const msg = (id, sender, text, offset, time) => ({ id, sender, senderName: sender === 'me' ? 'You' : 'Mira🌙', text, date: key(offset), timestamp: time });
    localStorage.setItem('whatsapp_chats', JSON.stringify([
      { id: 'mira', name: 'Mira🌙', avatar: avatar('M', '#8c3a2e'), about: 'Terrace gardener and night owl.', role: 'Close friend', speechStyle: 'Warm Hinglish', lastMessage: 'Kal milte hain', lastMessageTime: '21:44', messages: [
        msg('mira-1', 'other', 'Terrace pe baarish aa gayi, tomatoes are thrilled', -1, '21:30'),
        msg('mira-2', 'me', 'Send a photo of the brave little plant', -1, '21:32'),
        msg('mira-3', 'other', 'It is posing like a film star, honestly', -1, '21:35'),
        msg('mira-4', 'other', 'Kal milte hain', -1, '21:44'),
      ] },
      { id: 'arjun', name: 'Arjun', avatar: avatar('A', '#1f6f5b'), about: 'Chess, chai, bad puns.', lastMessage: 'Rematch on Sunday?', lastMessageTime: '18:10', messages: [msg('arjun-1', 'other', 'Rematch on Sunday?', -3, '18:10')], memoryBubbles: [
        { id: 'arjun-note-1', chatId: 'arjun', title: 'Arjun - Chess at the corner cafe', startDate: key(-60), endDate: key(-60), summary: 'Lost two games and won one by accident. He insists the accident counts.\n\nThe cafe owner now saves us the corner table.', createdAt: noon(key(-60)) },
        { id: 'arjun-note-2', chatId: 'arjun', title: 'Arjun - The pun war', startDate: key(-45), endDate: key(-44), summary: 'Two days, forty puns, zero winners.\n\nI will never look at a bishop the same way.', createdAt: noon(key(-44)) },
        { id: 'arjun-note-3', chatId: 'arjun', title: 'Arjun - Monsoon rematch', startDate: key(-20), endDate: key(-20), summary: 'Rain kept us inside, so the rematch went to five games.\n\nHe won three and bought the samosas, which feels fair.', createdAt: noon(key(-19)) },
      ] },
      { id: 'rooftop-club', name: 'Rooftop Club', avatar: avatar('R', '#3d5a80'), isGroup: true, memberIds: ['mira', 'arjun'], lastMessage: '', lastMessageTime: '', messages: [] },
    ]));
  });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  const studio = page.getByRole('dialog', { name: 'Diary Studio', exact: true });
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
  const visiblePages = () => page.locator('[data-diary-page]:visible');
  const leftIndex = async () => Number(await visiblePages().first().getAttribute('data-page-index'));
  const stored = id => page.evaluate(chatId => JSON.parse(localStorage.getItem('whatsapp_chats')).find(chat => chat.id === chatId), id);
  const noDocumentOverflow = async label => check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Document overflow: ${label}`);
  const openShelf = async () => {
    await page.getByRole('button', { name: 'Open Diary Shelf', exact: true }).click();
    await studio.waitFor();
    await page.locator('[data-diary-view="shelf"]').waitFor();
  };
  // A notebook opened from the Shelf goes back to the Shelf first; the Shelf's control closes the studio.
  const closeStudio = async () => {
    if (await page.locator('[data-diary-view]:not([data-diary-view="shelf"])').count()) {
      await studio.locator('[data-panel-close]').click();
      await page.locator('[data-diary-view="shelf"]').waitFor();
    }
    check(await studio.locator('[data-panel-close]').getAttribute('aria-label') === 'Close Diary Studio', 'Shelf close control label');
    await studio.locator('[data-panel-close]').click();
    await studio.waitFor({ state: 'hidden' });
  };
  const importFile = async (json, name) => {
    await studio.getByRole('button', { name: 'Import', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Import diary', exact: true });
    await sheet.waitFor();
    await page.evaluate(([text, fileName]) => {
      const input = document.querySelector('[data-testid="diary-import-input"]');
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], fileName, { type: 'application/json' }));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, [json, name]);
    await sheet.locator('[data-diary-import-summary]').waitFor();
    return sheet;
  };
  const auditVisible = () => page.evaluate(() => {
    const lum = hex => {
      const value = hex.trim().replace('#', '');
      const channels = [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const pages = [...document.querySelectorAll('[data-diary-page]')].filter(element => element.checkVisibility({ visibilityProperty: true }));
    const problems = [];
    let minInk = Infinity;
    let minMuted = Infinity;
    for (const pageElement of pages) {
      const body = pageElement.querySelector('[data-diary-page-body]');
      if (body.scrollHeight > body.clientHeight + 1) problems.push(`page ${pageElement.dataset.pageIndex} overflows (${body.scrollHeight} > ${body.clientHeight})`);
      for (const title of pageElement.querySelectorAll('.diary-entry-title')) if (title.scrollWidth > title.clientWidth + 1) problems.push(`title clipped on page ${pageElement.dataset.pageIndex}`);
      const style = getComputedStyle(pageElement);
      const css = name => style.getPropertyValue(name).trim();
      for (const paper of [css('--diary-paper'), css('--diary-paper-edge')]) {
        minInk = Math.min(minInk, ratio(css('--diary-ink'), paper));
        minMuted = Math.min(minMuted, ratio(css('--diary-muted'), paper));
      }
    }
    const heading = document.querySelector('.diary-topbar-title h1');
    if (heading && heading.scrollWidth > heading.clientWidth + 1) problems.push('studio title clipped');
    if (document.documentElement.scrollWidth > innerWidth) problems.push(`document overflow ${document.documentElement.scrollWidth} > ${innerWidth}`);
    return { count: pages.length, problems, minInk, minMuted };
  });
  const auditSettled = async label => {
    let audit;
    for (let attempt = 0; attempt < 12; attempt++) {
      await settle();
      audit = await auditVisible();
      if (audit.count && !audit.problems.length) break;
      await page.waitForTimeout(80);
    }
    check(audit.count > 0, `${label}: no visible pages`);
    check(!audit.problems.length, `${label}: ${audit.problems.join('; ')}`);
    check(audit.minInk >= 4.5 && audit.minMuted >= 3, `${label}: contrast ink ${audit.minInk.toFixed(2)} muted ${audit.minMuted.toFixed(2)}`);
    return audit;
  };
  const jumpTo = async pageNumber => {
    await page.evaluate(value => {
      const input = document.querySelector('input[aria-label="Page scrubber"]');
      input.focus({ preventScroll: true });
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.blur(); // ends the scrub, like lifting a finger
    }, pageNumber);
  };
  const tocRows = async () => {
    await page.getByRole('button', { name: 'Contents', exact: true }).click();
    const rows = page.locator('[data-diary-toc-row]');
    await rows.first().waitFor();
    const info = await rows.evaluateAll(list => list.map(row => ({ id: row.dataset.entryId, title: row.querySelector('.diary-toc-title')?.textContent || '', page: Number((row.querySelector('.diary-toc-page')?.textContent || '').replace(/\D+/g, '')) })));
    return info;
  };

  try {
    await page.goto(origin);
    await page.getByRole('button', { name: 'Groups', exact: true }).waitFor();

    step = 'nav';
    // ---- 4A-nav --------------------------------------------------------------------------------------
    const navLabels = await page.locator('nav[aria-label="Main navigation"] button').evaluateAll(buttons => buttons.map(button => button.innerText.replace(/\s+/g, ' ').trim()));
    check(JSON.stringify(navLabels) === JSON.stringify(['Chats', 'Updates', 'Shelf', 'Settings']), `Mobile nav labels: ${navLabels.join(', ')}`);
    await page.getByRole('button', { name: 'App updates', exact: true }).click();
    const updates = page.getByRole('dialog', { name: 'App updates', exact: true });
    await updates.waitFor();
    const updatesText = (await updates.innerText()).toUpperCase();
    check(updatesText.includes('V1.9.9.9 · PHASE 4') && updatesText.indexOf('V1.9.9.9 · PHASE 4') < updatesText.indexOf('ROLLING 2-DAY SESSION MEMORY'), 'Updates tab must show v1.9.9.9 · Phase 4 card first');
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-updates-360.png' });
    const tabs = await updates.getByRole('tab').allInnerTexts();
    check(JSON.stringify(tabs.map(tab => tab.trim())) === JSON.stringify(['Updates', 'Guide']), `Updates tabs: ${tabs.join(', ')}`);
    await updates.locator('[data-panel-close]').click();
    await updates.waitFor({ state: 'hidden' });

    step = 'import';
    const arjunBefore = JSON.stringify((await stored('arjun')).memoryBubbles);
    await openShelf();
    check(await studio.getByRole('button', { name: /^Open .+'s journal$/ }).count() === 2, 'Shelf should list exactly the two personas (no group)');
    check((await studio.getByRole('button', { name: "Open Mira🌙's journal", exact: true }).innerText()).includes('Begin this journal'), 'Empty notebook should invite a first entry');
    await noDocumentOverflow('shelf 360');
    const legacyJson = await page.evaluate(() => JSON.stringify(window.__diaryFixture(), null, 2));
    let sheet = await importFile(legacyJson, 'Mira_Memories.json');
    await sheet.getByLabel('Import into').selectOption('mira');
    const firstSummary = (await sheet.locator('[data-diary-import-summary]').innerText()).trim();
    check(firstSummary === '22 new entries · 0 already present · 0 photos · 0 voice narrations', `Import summary: ${firstSummary}`);
    await sheet.getByRole('button', { name: 'Import entries', exact: true }).click();
    await sheet.waitFor({ state: 'hidden' });
    await studio.getByText("Imported 22 entries into Mira🌙's journal").waitFor();
    sheet = await importFile(legacyJson, 'Mira_Memories.json');
    await sheet.getByLabel('Import into').selectOption('mira');
    const secondSummary = (await sheet.locator('[data-diary-import-summary]').innerText()).trim();
    check(secondSummary.startsWith('0 new entries · 22 already present'), `Second import summary: ${secondSummary}`);
    check(await sheet.getByRole('button', { name: 'Import entries', exact: true }).isDisabled(), 'Nothing new should leave the import button disabled');
    await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
    await sheet.waitFor({ state: 'hidden' });
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-shelf-360.png' });
    await closeStudio();
    await page.reload();
    await page.getByRole('button', { name: 'Groups', exact: true }).waitFor();
    const mira = await stored('mira');
    check(mira.memoryBubbles.length === 22 && mira.memoryBubbles.every(entry => entry.chatId === 'mira'), 'Imported entries must all belong to Mira after reload');
    check(JSON.stringify((await stored('arjun')).memoryBubbles) === arjunBefore, "Arjun's notebook changed during Mira's import");
    const miraAfterImport = JSON.stringify(mira.memoryBubbles);

    await page.setViewportSize({ width: 1280, height: 800 });
    await openShelf();
    await noDocumentOverflow('shelf 1280');
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-shelf-1280.png' });

    step = 'reader: spread';
    // ---- 4A-reader ---------------------------------------------------------------------------------------
    await studio.getByRole('button', { name: "Open Mira🌙's journal", exact: true }).click();
    await page.locator('[data-diary-view="cover"]').waitFor();
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-cover-1280.png' });
    await studio.getByRole('button', { name: 'Continue Reading', exact: true }).click();
    await page.locator('[data-diary-view="reader"]').waitFor();
    await visiblePages().nth(1).waitFor();
    check(await visiblePages().count() === 2, 'Desktop spread should show exactly two pages');
    const spreadStart = await leftIndex();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(previous => {
      const pages = [...document.querySelectorAll('[data-diary-page]')].filter(element => element.checkVisibility({ visibilityProperty: true }));
      return pages.length === 2 && Number(pages[0].dataset.pageIndex) === previous + 2;
    }, spreadStart);
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(previous => {
      const pages = [...document.querySelectorAll('[data-diary-page]')].filter(element => element.checkVisibility({ visibilityProperty: true }));
      return pages.length === 2 && Number(pages[0].dataset.pageIndex) === previous;
    }, spreadStart);
    await auditSettled('first spread');
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-spread-1280-cream-parchment.png' });

    step = 'reader: contents';
    // Contents: 22 rows grouped by month; the Chronicles filter shows the 8 chronicle logs.
    const rows = await tocRows();
    check(rows.length === 22, `Contents rows: ${rows.length}`);
    const months = await page.locator('.diary-toc-group h3').allInnerTexts();
    check(months.length >= 4 && months.every(label => /^[a-z]+ \d{4}$/i.test(label.trim())), `Month groups: ${months.join(' | ')}`);
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-toc-1280.png' });
    await page.getByRole('radio', { name: 'Chronicles', exact: true }).click();
    check(await page.locator('[data-diary-toc-row]').count() === 8, 'Chronicles filter should show 8 entries');
    await page.getByRole('radio', { name: 'All', exact: true }).click();
    await page.getByRole('button', { name: 'Close contents', exact: true }).click();
    await visiblePages().first().waitFor();

    step = 'reader: matrix';
    // Every paper x font at both sizes: no clipped page, no clipped title, no overflow, readable contrast.
    const papers = ['Warm Cream Parchment', 'Midnight Ink & Gold', 'Kraft Scrapbook', 'Pressed Floral Linen', 'Classic Ruled Ledger', 'Rainy Dusk Paper'];
    const fonts = ['Literary Serif', 'Handwritten', 'Typewriter', 'Clean Sans'];
    let audits = 0;
    for (const [width, height] of [[1280, 800], [360, 740]]) {
      await page.setViewportSize({ width, height });
      await visiblePages().first().waitFor();
      for (const paper of papers) {
        for (const font of fonts) {
          await page.getByRole('button', { name: 'Appearance', exact: true }).click();
          const appearance = page.getByRole('dialog', { name: 'Appearance', exact: true });
          await appearance.waitFor();
          await appearance.getByRole('radio', { name: paper, exact: true }).click();
          await appearance.getByRole('radio', { name: font, exact: true }).click();
          await page.keyboard.press('Escape');
          await appearance.waitFor({ state: 'hidden' });
          const toc = await tocRows();
          await page.getByRole('button', { name: 'Close contents', exact: true }).click();
          const recollections = toc.filter(row => row.title.includes('Recollection')).map(row => row.page);
          const last = Math.max(...toc.map(row => row.page)) + 1;
          for (const target of [1, recollections[0], recollections[0] + 1, recollections[0] + 2, recollections[1], last]) {
            step = `matrix ${width} ${paper} ${font} page ${target}`;
            await jumpTo(target);
            await auditSettled(`${width}px ${paper} / ${font} near page ${target}`);
            audits += 1;
          }
          if (width === 1280 && font === 'Literary Serif' && paper === 'Midnight Ink & Gold') {
            await jumpTo(recollections[0]);
            await page.waitForTimeout(1600);
            await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-spread-1280-midnight-gold.png' });
          }
        }
      }
    }
    // Back to the default paper and font.
    await page.getByRole('button', { name: 'Appearance', exact: true }).click();
    await page.getByRole('radio', { name: 'Warm Cream Parchment', exact: true }).click();
    await page.getByRole('radio', { name: 'Literary Serif', exact: true }).click();
    await page.keyboard.press('Escape');

    step = 'reader: swipe';
    // Phone sheet: exactly one page; a touch swipe (changedTouches) turns it.
    await jumpTo(3);
    await settle();
    check(await visiblePages().count() === 1, 'Phone should show exactly one sheet');
    const sheetStart = await leftIndex();
    await page.evaluate(() => {
      const element = document.querySelector('[data-diary-sheet]');
      const rect = element.getBoundingClientRect();
      const y = rect.top + rect.height / 2;
      const touchEvent = (type, x) => {
        const touch = new Touch({ identifier: 7, target: element, clientX: x, clientY: y, pageX: x, pageY: y });
        return new TouchEvent(type, { touches: type === 'touchend' ? [] : [touch], targetTouches: type === 'touchend' ? [] : [touch], changedTouches: [touch], bubbles: true, cancelable: true });
      };
      element.dispatchEvent(touchEvent('touchstart', rect.right - 30));
      element.dispatchEvent(touchEvent('touchmove', rect.right - 52));
      element.dispatchEvent(touchEvent('touchmove', rect.right - 150));
      element.dispatchEvent(touchEvent('touchmove', rect.left + 50));
      element.dispatchEvent(touchEvent('touchend', rect.left + 50));
    });
    await page.waitForFunction(previous => {
      const pages = [...document.querySelectorAll('[data-diary-page]')].filter(element => element.checkVisibility({ visibilityProperty: true }));
      return pages.length === 1 && Number(pages[0].dataset.pageIndex) === previous + 1;
    }, sheetStart);
    await auditSettled('after swipe');
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-sheet-360.png' });

    step = 'reader: flags';
    // Bookmark and favorite persist; nothing else in the entries changes while browsing.
    const flaggedId = await visiblePages().first().getAttribute('data-entry-id');
    await page.getByRole('button', { name: 'Bookmark entry', exact: true }).click();
    await page.getByRole('button', { name: 'Favorite entry', exact: true }).click();
    check(await page.getByRole('button', { name: 'Bookmark entry', exact: true }).getAttribute('aria-pressed') === 'true', 'Bookmark not pressed');
    await page.locator('[data-diary-page]:visible .diary-ribbon').first().waitFor();
    await closeStudio();
    await page.reload();
    await page.getByRole('button', { name: 'Groups', exact: true }).waitFor();
    await openShelf();
    await studio.getByRole('button', { name: 'Continue where you stopped', exact: true }).click();
    await page.locator('[data-diary-view="reader"]').waitFor();
    await visiblePages().first().waitFor();
    check(await visiblePages().first().getAttribute('data-entry-id') === flaggedId, 'Ribbon did not return to the last page read');
    check(await page.getByRole('button', { name: 'Bookmark entry', exact: true }).getAttribute('aria-pressed') === 'true', 'Bookmark lost after reload');
    check(await page.getByRole('button', { name: 'Favorite entry', exact: true }).getAttribute('aria-pressed') === 'true', 'Favorite lost after reload');
    const browsed = (await stored('mira')).memoryBubbles.map(entry => {
      const copy = { ...entry };
      if (copy.id === flaggedId) { check(copy.isBookmarked === true && copy.isFavorite === true, 'Flags not stored'); delete copy.isBookmarked; delete copy.isFavorite; }
      return copy;
    });
    check(JSON.stringify(browsed) === miraAfterImport, 'Browsing changed stored entries beyond the two flags');

    step = 'compose: custom';
    // ---- 4A-compose ----------------------------------------------------------------------------------------
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New entry' }).click();
    let composer = page.getByRole('dialog', { name: 'New diary entry', exact: true });
    await composer.waitFor();
    await composer.getByLabel('Title', { exact: true }).fill('Terrace evening 🌻');
    await composer.getByLabel('Entry text', { exact: true }).fill('The basil finally forgave me for the week I forgot it.\n\nWe ate dinner on the steps and counted the planes instead of stars.');
    await composer.getByLabel('Chapter', { exact: true }).fill('December Notes');
    await composer.getByLabel('Tags', { exact: true }).fill('terrace');
    await composer.getByLabel('Tags', { exact: true }).press('Enter');
    await composer.getByRole('button', { name: 'Winter sun', exact: true }).click();
    await composer.getByRole('button', { name: 'Preview', exact: true }).click();
    await composer.locator('.diary-preview-paper').getByText('counted the planes').waitFor();
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-composer-360.png' });
    await composer.getByRole('button', { name: 'Save entry', exact: true }).click();
    await composer.waitFor({ state: 'hidden' });
    await studio.getByText("Saved to Mira🌙's journal").waitFor();
    await page.locator('[data-diary-page]:visible .diary-entry-title', { hasText: 'Terrace evening' }).waitFor();
    let custom = (await stored('mira')).memoryBubbles.find(entry => entry.title === 'Terrace evening 🌻');
    check(custom && custom.entryType === 'custom' && custom.chapter === 'December Notes' && custom.weather === 'Winter sun' && JSON.stringify(custom.tags) === '["terrace"]', `Custom entry fields: ${JSON.stringify(custom)}`);
    check((await stored('mira')).memoryBubbles[22].id === custom.id, 'New entries must be appended, never re-sorted into the stored array');
    await page.reload();
    await page.getByRole('button', { name: 'Groups', exact: true }).waitFor();
    check((await stored('mira')).memoryBubbles.some(entry => entry.id === custom.id), 'Custom entry lost after reload');

    await page.setViewportSize({ width: 1280, height: 800 });
    await openShelf();
    await studio.getByRole('button', { name: "Open Mira🌙's journal", exact: true }).click();
    await studio.getByRole('button', { name: 'Open Table of Contents', exact: true }).click();
    await page.locator(`[data-diary-toc-row][data-entry-id="${custom.id}"]`).click();
    await page.locator('[data-diary-page]:visible .diary-entry-title', { hasText: 'Terrace evening' }).waitFor();
    await page.getByRole('button', { name: 'Edit entry', exact: true }).click();
    composer = page.getByRole('dialog', { name: 'Edit diary entry', exact: true });
    await composer.waitFor();
    await composer.getByLabel('Title', { exact: true }).fill('Terrace evening, revised 🌻');
    await composer.getByRole('button', { name: 'Save entry', exact: true }).click();
    await composer.waitFor({ state: 'hidden' });
    custom = (await stored('mira')).memoryBubbles.find(entry => entry.id === custom.id);
    check(custom.title === 'Terrace evening, revised 🌻' && typeof custom.updatedAt === 'string' && custom.entryType === 'custom', 'Edit did not update the title and updatedAt');
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-spread-1280-custom.png' });
    await studio.locator('[data-panel-close]').click(); // Back to Shelf
    await page.locator('[data-diary-view="shelf"]').waitFor();

    step = 'compose: ai';
    // AI diary through the mocked /api/gemini/diary, then a routed failure that must never become prose.
    await studio.getByRole('button', { name: 'Generate AI Diary', exact: true }).click();
    await page.getByRole('dialog', { name: 'Choose a journal', exact: true }).getByRole('button', { name: /Mira🌙's Journal/ }).click();
    composer = page.getByRole('dialog', { name: 'New diary entry', exact: true });
    await composer.waitFor();
    await composer.getByRole('button', { name: 'Write with AI', exact: true }).click();
    await page.waitForFunction(text => document.querySelector('#diary-compose-body')?.value === text, AI_TEXT);
    const aiRequest = diaryRequests[diaryRequests.length - 1];
    check(aiRequest?.persona?.name === 'Mira🌙' && aiRequest.messageHistory.length === 4, 'AI diary request should carry only Mira and her 4 messages from that day');
    await composer.getByRole('button', { name: 'Save entry', exact: true }).click();
    await composer.waitFor({ state: 'hidden' });
    const aiEntry = (await stored('mira')).memoryBubbles.find(entry => entry.summary === AI_TEXT.trim());
    check(aiEntry && aiEntry.entryType === undefined && /Diary -/.test(aiEntry.title), 'AI entry should be saved with a classified (not custom) title');
    await studio.locator('[data-panel-close]').click();
    await page.locator('[data-diary-view="shelf"]').waitFor();
    diaryMode = 'fail';
    await studio.getByRole('button', { name: 'Generate AI Diary', exact: true }).click();
    await page.getByRole('dialog', { name: 'Choose a journal', exact: true }).getByRole('button', { name: /Mira🌙's Journal/ }).click();
    composer = page.getByRole('dialog', { name: 'New diary entry', exact: true });
    await composer.getByRole('button', { name: 'Write with AI', exact: true }).click();
    await composer.getByRole('alert').filter({ hasText: 'synthetic outage' }).waitFor();
    check(await composer.getByLabel('Entry text', { exact: true }).inputValue() === '', 'A failure string leaked into the entry text');
    await composer.getByRole('button', { name: 'Cancel', exact: true }).click();
    await composer.waitFor({ state: 'hidden' });
    diaryMode = 'ok';

    step = 'export';
    // Legacy JSON export: an array with only the legacy keys, one item per stored entry.
    await studio.getByRole('button', { name: "Open Mira🌙's journal", exact: true }).click();
    await studio.getByRole('button', { name: 'Continue Reading', exact: true }).click();
    await visiblePages().first().waitFor();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const exportSheet = page.getByRole('dialog', { name: 'Export diary', exact: true });
    await exportSheet.waitFor();
    await exportSheet.getByRole('radio', { name: /^JSON/ }).click();
    await exportSheet.getByRole('radio', { name: 'Entire notebook', exact: true }).click();
    await exportSheet.getByRole('button', { name: 'Export', exact: true }).click();
    await exportSheet.waitFor({ state: 'hidden' });
    const download = await page.evaluate(async () => { const item = window.__diaryDownloads[window.__diaryDownloads.length - 1]; return { name: item.name, text: await item.blob.text() }; });
    const exported = JSON.parse(download.text);
    const storedCount = (await stored('mira')).memoryBubbles.length;
    const legacyKeys = new Set(['id', 'chatId', 'title', 'startDate', 'endDate', 'summary', 'createdAt', 'updatedAt', 'callId']);
    check(download.name === 'Mira_Memories.json', `Export file name: ${download.name}`);
    check(Array.isArray(exported) && exported.length === storedCount && storedCount === 24, `Exported ${exported.length} of ${storedCount}`);
    check(exported.every(item => Object.keys(item).every(name => legacyKeys.has(name))), 'Legacy export carried non-legacy keys');

    step = 'delete';
    // Delete the custom entry: confirmation, then gone after reload.
    await page.getByRole('button', { name: 'Contents', exact: true }).click();
    await page.locator(`[data-diary-toc-row][data-entry-id="${custom.id}"]`).click();
    await page.locator('[data-diary-page]:visible .diary-entry-title', { hasText: 'revised' }).waitFor();
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete entry' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await studio.getByText('Entry deleted').waitFor();
    check(!(await stored('mira')).memoryBubbles.some(entry => entry.id === custom.id), 'Deleted entry still stored');
    await closeStudio();
    await page.reload();
    await page.getByRole('button', { name: 'Groups', exact: true }).waitFor();
    check(!(await stored('mira')).memoryBubbles.some(entry => entry.id === custom.id), 'Deleted entry came back after reload');

    step = 'profile';
    // ---- 4A-profile -----------------------------------------------------------------------------------------
    for (const [width, height] of [[1280, 800], [360, 740]]) {
      await page.setViewportSize({ width, height });
      if (width === 360) {
        await page.reload();
        await page.getByRole('button', { name: 'Groups', exact: true }).waitFor();
      }
      await page.getByRole('button', { name: 'Open chat with Arjun', exact: true }).click();
      await page.getByRole('heading', { name: 'Arjun', exact: true, level: 2 }).click();
      const profile = page.locator('[data-app-panel="Contact info"]');
      await profile.waitFor();
      await profile.getByRole('heading', { name: 'Sentience: Memories', exact: true }).click();
      const card = profile.getByRole('region', { name: 'Diary notebook', exact: true });
      await card.waitFor();
      await card.scrollIntoViewIfNeeded();
      const cardText = await card.innerText();
      check(cardText.includes("Arjun's Journal") && cardText.includes('3 entries'), `Profile card text: ${cardText}`);
      await page.waitForTimeout(850);
      await card.screenshot({ animations: 'disabled', path: `output/playwright/diary-profile-card-${width}.png` });
      await noDocumentOverflow(`profile ${width}`);
      await card.getByRole('button', { name: 'Open Notebook', exact: true }).click();
      await studio.waitFor();
      check(await studio.locator('[data-panel-close]').getAttribute('aria-label') === 'Back to Contact info', 'Profile-opened notebook should go back to Contact info');
      check((await studio.locator('.diary-topbar-title h1').innerText()).includes("Arjun's Journal"), 'Opened the wrong notebook from Contact info');
      if (width === 360) await page.goBack();
      else await studio.locator('[data-panel-close]').click();
      await studio.waitFor({ state: 'hidden' });
      await profile.waitFor();
      check(await profile.isVisible(), 'Contact info should stay open behind the notebook');
      await card.getByRole('button', { name: '+ New Entry', exact: true }).click();
      const arjunComposer = page.getByRole('dialog', { name: 'New diary entry', exact: true });
      await arjunComposer.waitFor();
      check((await studio.locator('.diary-topbar-title h1').innerText()).includes("Arjun's Journal"), 'New Entry opened for the wrong persona');
      await arjunComposer.getByRole('button', { name: 'Cancel', exact: true }).click();
      await studio.waitFor({ state: 'hidden' });
      await profile.waitFor();
      if (width === 1280) await page.reload();
    }
    check(JSON.stringify((await stored('arjun')).memoryBubbles) === arjunBefore, "Arjun's entries changed although only Mira's were edited");
    check(errors.length === 0, `Runtime errors: ${errors.join('; ')}`);
    return `Diary Studio 4A passed: nav (Chats | Updates | Shelf | Settings, Updates | Guide tabs), legacy import 22 + dedupe 22, spread 2 pages + arrows, sheet 1 page + swipe, ${audits} theme/font audits (6 papers x 4 fonts x 2 sizes), contents 22/8, bookmark + favorite persistence, custom entry create/edit/delete, AI diary + failure banner, legacy export of 24 entries, profile cover card at 1280 and 360.`;
  } catch (error) {
    await page.screenshot({ animations: 'disabled', path: 'output/playwright/diary-failure.png' }).catch(() => {});
    throw new Error(`[${step}] ${error.message}`);
  } finally {
    await context.close();
  }
}
