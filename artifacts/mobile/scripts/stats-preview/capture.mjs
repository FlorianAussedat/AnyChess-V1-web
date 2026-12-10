// Connect to a dedicated headless Chromium via its local debugging port.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [previewUrl = 'http://localhost:39829/', out = '/tmp/anychess-captures', port = '33341', mode = 'standard'] = process.argv.slice(2);
const target = await (await fetch(`http://localhost:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
const pending = new Map();
let seq = 0;
let errors = [];
socket.addEventListener('message', ({ data }) => {
  const message = JSON.parse(data);
  if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
  if (!pending.has(message.id)) return;
  const { resolve, reject } = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) reject(new Error(JSON.stringify(message.error)));
  else resolve(message.result);
});
const run = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  const timeout = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)); }, 12000);
  pending.set(id, { resolve: (value) => { clearTimeout(timeout); resolve(value); },
    reject: (error) => { clearTimeout(timeout); reject(error); } });
  socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const response = await run('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) throw Error(JSON.stringify(response.exceptionDetails));
  return response.result.value;
};
const waitFor = async (expression) => {
  for (let i = 0; i < 60; i += 1) {
    if (errors.length) throw Error(JSON.stringify(errors));
    if (await evaluate(`Boolean(${expression})`)) return;
    await delay(100);
  }
  throw Error(`Timeout at ${expression}: ${await evaluate('document.body.innerText')}`);
};
const testId = (id) => `document.querySelector("[data-testid='${id}']")`;
const click = async (query) => {
  await waitFor(query);
  await evaluate(`${query}.click()`);
  await delay(180);
};
const shot = async (name) => {
  console.log('Capture', name);
  const { data } = await run('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(join(out, `${name}.png`), Buffer.from(data, 'base64'));
};

try {
  await mkdir(out, { recursive: true });
  await run('Runtime.enable');
  await run('Page.enable');
  const resize = (width, height) => run('Emulation.setDeviceMetricsOverride', {
    width, height, mobile: true, deviceScaleFactor: 1,
  });
  const url = previewUrl;
  const navigate = async (query, selector) => {
    errors = [];
    await run('Page.navigate', { url: url + query });
    await waitFor(`location.search.startsWith(${JSON.stringify(query)}) && Boolean(${selector})`);
  };
  if (mode === 'lot12d') {
    await resize(412, 860);
    await navigate('?profile=regular&screen=hub', testId('openings-hub-review'));
    await waitFor(`${testId('openings-hub-review')}.innerText.includes('Intelligent')`);
    assert.equal(await evaluate("document.querySelectorAll('[data-testid=openings-hub-personal-games]').length"), 1);
    await shot('01-mes-ouvertures-web');
    await navigate('?profile=regular&screen=review', testId('review-play-btn'));
    await shot('02-reviser-repertoire-web');
    await click(testId('review-strategy-manual'));
    await shot('04-revision-personnalisee-web');
    for (const [id, name] of [
      ['tree-knowledge', '09-arbre-connaissances-web'],
      ['tree-difficulty', '10-arbre-difficultes-web'],
      ['tree-list', '11-arbre-liste-web'],
    ]) {
      await navigate(`?profile=regular&screen=${id}`, testId('lot12d-tree-fixture'));
      await shot(name);
    }
    await navigate('?screen=duplicates', testId('repertoire-duplicate-groups'));
    await shot('12-sante-repertoire-web');
    await click(`[...document.querySelectorAll('[role="button"]')].find(button => button.textContent === 'Comparer')`);
    await waitFor(`document.body.innerText.includes('Commentaires · Différent')`);
    await shot('13-comparer-doublons-web');
    await navigate('?screen=personal-games', testId('openings-personal-game-library'));
    await waitFor(testId('parties-lichess-fetch'));
    await shot('14-analyser-parties-web');
    await navigate('?screen=community', testId('community-migration-unavailable'));
    await click(testId('community-retry'));
    await waitFor(testId('community-migration-unavailable'));
    await shot('15-communaute-indisponible-web');

    await navigate('?profile=regular', testId('stats-knowledge-overview'));
    await shot('05-progression-resume-web');
    await click(testId('stats-section-progress'));
    await waitFor(testId('stats-mode-comparison'));
    await shot('06-progression-historique-web');
    await click(testId('stats-section-lines'));
    await waitFor(testId('stats-search'));
    await shot('07-progression-lignes-web');
    await click(testId('stats-repertoire-toggle'));
    await waitFor(testId('stats-filters-reset'));
    await shot('08-options-filtrage-web');
    await resize(360, 720);
    await navigate('?profile=regular&lang=en', testId('stats-knowledge-overview'));
    await click(testId('stats-section-progress'));
    await waitFor(testId('stats-mode-comparison'));
    await shot('06-progression-historique-360-en-web');
    await navigate('?profile=beginner', testId('stats-knowledge-overview'));
    await click(testId('stats-section-weak'));
    await shot('18-progression-difficultes-web');
    await click(`${testId('stats-recent-errors')}.querySelector('[role=button]')`);
    await waitFor(testId('stats-attempt-detail'));
    await shot('19-detail-tentative-web');
  }
  for (const profile of (mode === 'standard' ? ['beginner', 'regular'] : [])) {
    await resize(412, 1260);
    await navigate(`?profile=${profile}`, testId('stats-discovered-hero'));
    if (profile === 'beginner') {
      const text = await evaluate('document.body.innerText');
      assert.match(text, /9\/108/);
      assert.match(text, /54\/63/);
      assert.match(text, /99 non travaillées/i);
      assert.match(text, /Réviser \(6\)/);
      assert.match(text, /6 min/);
      assert.match(text, /0\/1/);
      assert.match(text, /1\/1/);
      assert.match(text, /83\s*%/);
      assert.match(text, /33 coups historiques/);
      assert.equal(await evaluate(`${testId('stats-visual-history-grid')}.children.length`), 9);
    }
    await shot(`${profile}-resume`);
    await click(testId('stats-section-progress'));
    await waitFor('document.querySelectorAll("[data-testid=stats-multi-chart] svg").length === 3');
    assert.equal(await evaluate('Array.from(document.querySelectorAll("[data-testid=stats-multi-chart] svg")).every(svg => svg.getBoundingClientRect().right <= innerWidth)'), true);
    if (profile === 'beginner') {
      assert.equal(await evaluate(`Boolean(${testId('stats-progress-quality')}.querySelector('rect[fill="#D9B543"]'))`), true);
      const ticks = await evaluate(`[...${testId('stats-progress-quality')}.querySelectorAll('[dir=auto]')].map(node => node.textContent).filter(text => /^[0-9]+$/.test(text))`);
      assert.deepEqual(ticks, ['0', '1']);
    }
    await waitFor(`!${testId('stats-refreshing')}`);
    await shot(`${profile}-progression`);
    const precisionPoint = `${testId('stats-progress-firstTry')}.querySelector('[data-testid^=stats-chart-bucket-]')`;
    await click(precisionPoint);
    assert.match(await evaluate(`${testId('stats-chart-detail')}.textContent`), /[0-9]+\/[0-9]+/);
    if (profile === 'beginner') {
      const day = await evaluate(`[...window.statsFixture.sessions].reverse()[0].endedAtIso.slice(0, 10)`);
      await click(testId(`stats-activity-day-${day}`));
      assert.match(await evaluate(`${testId('stats-activity-day-detail')}.textContent`), /Sessions 3 · Tentatives 3 · Exercices terminés 1 · Interruptions 2/);
      await evaluate(`${testId('stats-activity-day-detail')}.scrollIntoView({ block: 'end' })`);
      await shot('beginner-calendrier-jour');
      await click(testId('stats-activity-view-year'));
      assert.ok(await evaluate(`Boolean(${testId('stats-activity-year-grid')})`));
    }
    await click(testId('stats-section-lines'));
    await click(`${testId('stats-folder-dragon')}.querySelector('[role=button]')`);
    await shot(`${profile}-ouvertures`);
    await click(testId('stats-section-weak'));
    await shot(`${profile}-difficultes`);
    if (profile === 'beginner') {
      assert.ok(await evaluate(`Boolean(${testId('stats-recent-errors')}) && Boolean(${testId('stats-difficulties-empty')})`));
      await click(`${testId('stats-recent-errors')}.querySelector('[role=button]')`);
      await waitFor(testId('stats-attempt-board'));
      // Coups révélés must never render NaN (0 = confirmed none, — = unavailable).
      const revealedBeforeFeeling = await evaluate(`${testId('stats-attempt-revealed-count')}.textContent`);
      assert.ok(revealedBeforeFeeling === '0' || revealedBeforeFeeling === '—' || /^[0-9]+$/.test(revealedBeforeFeeling));
      assert.notEqual(revealedBeforeFeeling, 'NaN');
      await shot('beginner-detail-tentative');
      await click(testId('feeling-hard'));
      assert.equal(await evaluate(`sessionStorage.getItem('fixture-feeling:' + new URLSearchParams(location.search).get('sessionId'))`), 'hard');
      await click(testId('feeling-comfortable'));
      const attemptQuery = await evaluate('location.search');
      await navigate(attemptQuery, testId('feeling-picker'));
      assert.equal(await evaluate(`getComputedStyle(${testId('feeling-comfortable')}).backgroundColor !== getComputedStyle(${testId('feeling-hard')}).backgroundColor`), true);
      const revealedAfterFeeling = await evaluate(`${testId('stats-attempt-revealed-count')}.textContent`);
      assert.notEqual(revealedAfterFeeling, 'NaN');
      assert.equal(revealedAfterFeeling, revealedBeforeFeeling);
      await shot('beginner-ressenti');
      await navigate('?profile=beginner', testId('stats-discovered-hero'));
      await click(testId('stats-section-overview'));
      await click(testId('stats-work-unworked'));
      await waitFor(testId('stats-line-detail'));
      assert.equal(await evaluate(`(() => {
        const query = new URLSearchParams(location.search);
        const fileId = query.get('fileId');
        return window.statsFixture.sessions.every(session => !session.fileIds.includes(fileId)) &&
          !Object.keys(window.statsFixture.legacy).some(key => key.startsWith(fileId + ':'));
      })()`), true);
    }
    if (profile === 'regular') {
      await click(`[...document.querySelectorAll('[role=button]')].find(button => button.textContent === 'Voir la position')`);
      await waitFor(testId('stats-line-weak-board'));
    }
    await navigate(`?profile=${profile}&screen=line`, testId('stats-line-detail'));
    await shot(`${profile}-fiche`);
    const legendChoice = `${testId('stats-line-visual-legend')}.querySelector('[role=button]')`;
    const cells = `${testId('stats-line-visual-grid')}.children.length`;
    const all = await evaluate(cells);
    await click(legendChoice);
    assert.ok(await evaluate(cells) < all);
    await click(legendChoice);
    assert.equal(await evaluate(cells), all);
  }
  if (mode === 'narrow') {
    for (const width of [320, 360, 412]) {
      for (const lang of ['fr', 'en']) {
        await resize(width, 1050);
        await navigate(`?profile=regular&lang=${lang}`, testId('stats-discovered-hero'));
        assert.match(await evaluate('document.body.innerText'), lang === 'en' ? /Difficulties/ : /Difficultés/);
        await click(testId('stats-section-progress'));
        await waitFor('document.querySelectorAll("[data-testid=stats-multi-chart] svg").length === 3');
        assert.equal(await evaluate('Array.from(document.querySelectorAll("[data-testid=stats-multi-chart] svg")).every(svg => svg.getBoundingClientRect().right <= innerWidth)'), true);
        await shot(`regular-progress-${width}-${lang}`);
      }
    }
  }
  if (mode === 'standard') {
    await resize(360, 1050);
    await navigate('?profile=single', testId('stats-discovered-hero'));
    assert.match(await evaluate('document.body.innerText'), /7\/8[\s\S]+Peu de données/);
    await click(testId('stats-section-progress'));
    const single = `${testId('stats-progress-firstTry')}.querySelectorAll('svg circle')`;
    await waitFor(`${single}.length === 1`);
    await shot('point-isole-360');
  }
  if (mode === 'filters') {
    await resize(360, 1050);
    await navigate('?profile=regular', testId('stats-discovered-hero'));
    const periodToggle = `[...document.querySelectorAll('[role=button]')].find(button =>
      /^(7 jours|30 jours|90 jours|Depuis le début) ▾$/.test(button.textContent))`;
    for (const period of ['7d', '90d', 'all', '30d']) {
      await click(periodToggle);
      await click(testId(`stats-period-${period}`));
      await waitFor(`!${testId('stats-refreshing')}`);
      await click(testId('stats-section-progress'));
      await waitFor('document.querySelectorAll("[data-testid=stats-multi-chart] svg").length === 3');
      assert.equal(await evaluate('Array.from(document.querySelectorAll("[data-testid=stats-multi-chart] svg")).every(svg => svg.getBoundingClientRect().right <= innerWidth)'), true);
    }
  }
  if (mode === 'lot13c-ter') {
    await resize(412, 860);
    await navigate('?profile=regular&screen=hub', testId('openings-hub-review'));
    await waitFor(`${testId('openings-hub-review')}.innerText.includes('Réviser')`);
    assert.equal(await evaluate(`Boolean(${testId('openings-hub-training')})`), false);
    assert.equal(await evaluate(`Boolean(${testId('openings-hub-summary')})`), false);
    assert.equal(await evaluate(`Boolean(${testId('openings-hub-personal-games')})`), true);
    await shot('01-accueil-ouvertures');
    await navigate('?profile=regular&screen=review', testId('review-strategies'));
    await waitFor(testId('review-strategy-intelligent'));
    assert.equal(await evaluate(`Boolean(${testId('review-strategy-frequent-errors')})`), false);
    await shot('02-reviser-intelligent');
    await click(testId('review-strategy-manual'));
    await waitFor(testId('review-manual-empty'));
    await shot('03-reviser-manuel-vide');
    await navigate('?profile=regular', testId('stats-knowledge-overview'));
    assert.equal(await evaluate(`Boolean(${testId('stats-what-to-work')})`), false);
    await shot('04-progression-connaissances');
    for (const [id, name] of [
      ['tree-list', '05-arbre-standard-liste'],
      ['tree-knowledge', '06-arbre-connaissances'],
      ['tree-difficulty', '07-arbre-difficultes'],
    ]) {
      await navigate(`?profile=regular&screen=${id}`, testId('lot12d-tree-fixture'));
      await shot(name);
    }
  }
  console.log('Capture checks passed:', mode);
} finally {
  socket.close();
  await fetch(`http://localhost:${port}/json/close/${target.id}`);
}
