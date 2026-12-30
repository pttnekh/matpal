const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { File } = require('node:buffer')

require('../web/js/compare.js')
require('../web/js/lists.js')
require('../web/js/files.js')
const { readFiles, combine, compare, recent } = globalThis.matpal
const DAY = 24 * 60 * 60 * 1000
const json = (name, data, lastModified) => new File([JSON.stringify(data)], name, {lastModified})
const follower = (value, seconds) => ({string_list_data: [{value, timestamp: seconds}]})
const at = text => Date.parse(text + 'T12:00:00Z')
// 내보내기 파일에 적힌 시각(미국 서부)을 기기는 현지 시각으로 읽는다.
const stamped = (...clock) => new Date(...clock).getTime()
function inZone(zone, run) {
  const before = process.env.TZ
  process.env.TZ = zone
  return run().finally(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before })
}

test('keeps follow dates from JSON beside the names without changing the lists', async () => {
  const exported = stamped(2026, 11, 21, 4)
  const parts = await readFiles([
    json('followers_1.json', [follower('Moon', at('2026-12-19') / 1000), follower('pine', at('2026-11-01') / 1000),
      {string_list_data: [{value: 'nodate'}]}], exported - DAY),
    json('following.json', [{title: 'moon', string_list_data: [{timestamp: 1}]}], exported)
  ])
  const {lists, followedAt, exportedAt} = combine(parts)
  assert.deepEqual(lists, {followers: ['moon', 'pine', 'nodate'], following: ['moon']})
  assert.deepEqual([...followedAt], [['moon', at('2026-12-19')], ['pine', at('2026-11-01')]])
  assert.equal(exportedAt, at('2026-12-21'))
})

test('reads the export date from the ZIP directory, not the file name', async () => {
  const zip = readFileSync(join(__dirname, 'fixtures', 'sample-json.zip'))
  const {exportedAt, followedAt} = combine(await readFiles([new File([zip], 'renamed-2030-01-01.zip')]))
  assert.equal(new Date(exportedAt).toISOString().slice(0, 16), '2026-12-21T10:16')
  assert.equal(followedAt.size, 0)
})

test('reads export times as US Pacific time whatever the time zone of the device', async () => {
  const zip = readFileSync(join(__dirname, 'fixtures', 'sample-json.zip'))
  for (const zone of ['Asia/Seoul', 'UTC', 'America/New_York', 'America/Los_Angeles']) {
    await inZone(zone, async () => {
      const read = async files => new Date(combine(await readFiles(files)).exportedAt).toISOString().slice(0, 16)
      const loose = time => [json('followers_1.json', [], time), json('following.json', [], time)]
      assert.equal(await read([new File([zip], 'export.zip')]), '2026-12-21T10:16', zone)
      assert.equal(await read(loose(stamped(2025, 11, 30, 16, 20))), '2025-12-31T00:20', zone + ' winter')
      assert.equal(await read(loose(stamped(2025, 6, 10, 9, 0))), '2025-07-10T16:00', zone + ' summer')
    })
  }
})

test('keeps the device time when reading it as Pacific time would be in the future', async () => {
  await inZone('Asia/Seoul', async () => {
    const recentTime = Date.now() - 60 * 60 * 1000
    const parts = await readFiles([json('followers_1.json', [], recentTime), json('following.json', [], recentTime)])
    assert.equal(combine(parts).exportedAt, recentTime)
  })
})

test('a re-zipped file with a wrong old date falls back to the latest follow date', async () => {
  // 다시 압축한 파일은 날짜가 1980년처럼 틀어질 수 있다. 그래도 모든 팔로워가 "최근"으로 보이면 안 된다.
  const wrong = new Date(1980, 0, 1).getTime()
  const parts = await readFiles([
    json('followers_1.json', [follower('moon', at('2026-12-19') / 1000), follower('pine', at('2020-03-01') / 1000)], wrong),
    json('following.json', [], wrong)
  ])
  const {exportedAt} = combine(parts)
  assert.equal(exportedAt, at('2026-12-19'))
})

test('HTML lists carry no follow dates', async () => {
  const parts = await readFiles([
    new File(['<a href="/one/">one</a>'], 'followers.html'),
    new File(['<a href="/one/">one</a>'], 'following.html')
  ])
  assert.equal(combine(parts).followedAt.size, 0)
})

test('lists followers within the period before the export date, newest first or grouped by relation', () => {
  const exportedAt = at('2026-12-21')
  const result = compare({followers: ['a', 'b', 'c', 'd', 'e'], following: ['b', 'd', 'x']})
  const followedAt = new Map([
    ['a', at('2026-12-20')], ['b', at('2026-12-18')], ['c', at('2026-12-01')],
    ['d', at('2026-12-15')], ['x', at('2026-12-20')]
  ])
  const pick = rows => rows.map(r => r.name + ':' + r.key)
  assert.deepEqual(pick(recent(result, followedAt, exportedAt, {days: 7})),
    ['a:theirs', 'b:mutual', 'd:mutual'])
  assert.deepEqual(pick(recent(result, followedAt, exportedAt, {days: 7, order: 'relation'})),
    ['b:mutual', 'd:mutual', 'a:theirs'])
  assert.deepEqual(pick(recent(result, followedAt, exportedAt, {days: 0})),
    ['a:theirs', 'b:mutual', 'd:mutual', 'c:theirs'], 'all time keeps dated followers only')
  assert.equal(recent(result, followedAt, exportedAt, {days: 30})[0].time, at('2026-12-20'))
})

test('breaks ties by name so the order never depends on the input order', () => {
  const result = compare({followers: ['zed', 'amy'], following: []})
  const same = at('2026-12-20')
  const rows = recent(result, new Map([['zed', same], ['amy', same]]), at('2026-12-21'), {days: 7})
  assert.deepEqual(rows.map(r => r.name), ['amy', 'zed'])
})

test('summarizes the report from the same numbers the result screen shows', () => {
  const {summary} = globalThis.matpal
  const result = compare({followers: ['a', 'b', 'c'], following: ['a', 'b', 'x', 'y']})
  const exportedAt = at('2026-12-21')
  const followedAt = new Map([['a', at('2026-12-10')], ['b', at('2026-07-15')], ['c', at('2026-06-30')]])
  assert.deepEqual(summary(result, followedAt, exportedAt, new Set(['y'])), {
    followers: 3, following: 3, mutual: 2, mine: 1, theirs: 1, ratio: 67, recent30: 1, exportedAt,
    months: [7, 8, 9, 10, 11, 12].map((month, i) => ({month, count: [1, 0, 0, 0, 0, 1][i]}))
  })
})

test('a report without dates or follows has no chart and no ratio', () => {
  const {summary} = globalThis.matpal
  const none = summary(compare({followers: ['a'], following: []}), new Map(), null)
  assert.equal(none.ratio, null)
  assert.equal(none.months, null)
  assert.equal(none.recent30, null)
})
