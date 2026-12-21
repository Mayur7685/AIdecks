const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('a discontinued search never replaces the league snapshot with zeroes', async t => {
    // Exercise the real file store and dynamic import without touching the server's data.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-scorer-'));
    const previousKey = process.env.TWITTERAPI_IO_KEY;
    t.after(() => {
        if (previousKey === undefined) delete process.env.TWITTERAPI_IO_KEY;
        else process.env.TWITTERAPI_IO_KEY = previousKey;
        fs.rmSync(root, { recursive: true, force: true });
    });
    for (const file of ['services/daily-scorer.js', 'jobs/twitter-league-scorer.mjs']) {
        fs.mkdirSync(path.dirname(path.join(root, file)));
        fs.copyFileSync(path.join(__dirname, '..', file), path.join(root, file));
    }
    fs.writeFileSync(path.join(root, 'config.js'),
        "exports.STARTUPS = [{ id: 1, name: 'OpenAI' }, { id: 2, name: 'Anthropic' }];");
    process.env.TWITTERAPI_IO_KEY = 'offline';
    const { runDailyScorer, getDailyScores } = require(path.join(root, 'services/daily-scorer.js'));
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ code: 'service_discontinued' }, { status: 410 }));

    assert.equal(await runDailyScorer(), null);
    assert.deepEqual(getDailyScores(), []);
    assert.equal(fetch.mock.callCount(), 1);

    fetch.mock.mockImplementation(async () => Response.json({ tweets: [] }));
    const { date, scores } = await runDailyScorer();
    assert.deepEqual(scores, { s1: 0, s2: 0 });
    assert.equal(fetch.mock.callCount(), 3);

    const stored = [{ date, scores: { s1: 7, s2: 4 } }];
    fs.writeFileSync(path.join(root, 'data/daily-scores.json'), JSON.stringify({ [date]: stored[0].scores }));
    fetch.mock.mockImplementation(async url => new URL(url).searchParams.has('cursor')
        ? Response.json({ code: 'service_discontinued' }, { status: 410 })
        : Response.json({ tweets: [], has_next_page: true, next_cursor: 'page2' }));
    assert.equal(await runDailyScorer({ force: true }), null);
    assert.deepEqual(getDailyScores(), stored);
    assert.equal(fetch.mock.callCount(), 5);

    fetch.mock.mockImplementation(async () => new Response('gone', { status: 410 }));
    assert.ok(await runDailyScorer({ force: true }));
    assert.equal(fetch.mock.callCount(), 7);
});
