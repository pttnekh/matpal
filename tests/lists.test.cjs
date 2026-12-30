const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { File } = require('node:buffer')

require('../web/js/compare.js')
require('../web/js/lists.js')
require('../web/js/files.js')
const { readFiles, combine, compare } = globalThis.matpal
const file = (name, data) => new File([data], name)
const json = (name, data) => file(name, JSON.stringify(data))
const archive = name => file(name, readFileSync(join(__dirname, 'fixtures', name)))

async function analyze(...files) {
  const result = combine(await readFiles(files))
  assert.ok(result.lists, result.missing)
  return compare(result.lists)
}

for (const format of ['json', 'html']) {
  test(`reads split ${format} ZIP, deduplicates mixed case and ignores pending requests`, async () => {
    const result = await analyze(archive(`sample-${format}.zip`))
    assert.deepEqual(result, {
      followers: 4, following: 4, excluded: 0,
      mine: ['fl_bloom.test06', 'fl_kit.test05'],
      theirs: ['fl_moon.test01', 'fl_pine.test03'],
      mutual: ['fl_comet.test04', 'fl_peach.test02']
    })
  })
}

test('normalizes and sorts the two directions independently of the importer', () => {
  assert.deepEqual(compare({
    followers: [' @Twin ', 'twin', 'ZZZ', 'aaa'],
    following: ['Twin', 'b_b', 'a.a', '@B_B']
  }), {
    followers: 3, following: 3, excluded: 0, mutual: ['twin'],
    mine: ['a.a', 'b_b'], theirs: ['aaa', 'zzz']
  })
})

test('only excludes full a-j placeholder names, once per account across both lists', () => {
  const result = compare({
    followers:['@__Deleted__AbC','__deleted__ij','regular','name__deleted__a'],
    following:['__deleted__abc','__deleted__ABC','__deleted__abcdefghijabcdefg',
      '__deleted__other','__deleted__','__deleted__a2','__deleted__a_b','regular']
  })
  assert.deepEqual(result, {
    followers:2, following:5, excluded:3, mutual:['regular'],
    mine:['__deleted__','__deleted__a2','__deleted__a_b','__deleted__other'],
    theirs:['name__deleted__a']
  })
})

test('HTML and JSON remove the same markers even if all users are filtered', async () => {
  const result = await analyze(
    file('followers.html','<a href="/__deleted__abc/">profile</a>'),
    json('following.json', {relationships_following:[{title:'__deleted__ABC'}]})
  )
  assert.deepEqual(result, {followers:0, following:0, excluded:1, mine:[], theirs:[], mutual:[]})
})

test('a new ZIP or complete pair starts fresh while a missing part extends the selection',async()=>{
  const pending = await readFiles([json('followers_1.json',['old'])])
  const extended = await readFiles([json('following.json',['old'])],pending)
  assert.deepEqual(compare(combine(extended).lists).mutual,['old'])
  const fresh = await readFiles([json('followers_1.json',['new']),json('following.json',[])],pending)
  assert.deepEqual(compare(combine(fresh).lists).theirs,['new'])
  const sample = await readFiles([archive('sample-json.zip')],pending)
  assert.equal(compare(combine(sample).lists).followers,4)
  assert.equal(pending.length,1)
})

test('rejects the combined size before reading the next file body',async()=>{
  const pending = [{kind:'followers',size:96*1024*1024}]
  const next = {name:'following.json',size:2,text(){assert.fail('should not read')}}
  await assert.rejects(readFiles([next],pending),/너무 커요/)
})

test('handles wrapped JSON, title-only and href-only rows, and numbered files in any order', async () => {
  const result = await analyze(
    json('following_2.json', {relationships_following: [
      {string_list_data: [{href: 'https://www.instagram.com/_u/Orchid.2/?source=export'}]}
    ]}),
    json('FOLLOWERS_1.JSON', {relationships_followers: [
      {string_list_data: [{value: 'ORCHID.2'}]},
      {string_list_data: [{value: 'Lemon_1'}]}
    ]}),
    json('following_1.json', {relationships_following: [
      {title: 'lemon_1', string_list_data: [{}]},
      {title: 'Fern_3'}
    ]}),
    file('recently_unfollowed_accounts.json', 'not a list')
  )
  assert.deepEqual(result, {
    followers: 2, following: 3, excluded: 0, mutual: ['lemon_1', 'orchid.2'],
    mine: ['fern_3'], theirs: []
  })
})

test('extracts profile paths from HTML without counting commented, script or unrelated links', async () => {
  const result = await analyze(
    file('followers.htm', `
      <!-- <a href="/commented">ignore</a> -->
      <script>const text = '<a href="/scripted">ignore</a>'</script>
      <a href="https://example.org/foreign">ignore</a>
      <a href='https://www.instagram.com/_u/Sprout&#46;3/'>profile</a>
      <a href="/Cloud_12/">profile</a>
    `),
    file('following.html', '<a href="https://instagram.com/sprout.3">irrelevant text</a>')
  )
  assert.deepEqual(result, {
    followers: 2, following: 1, excluded: 0, mutual: ['sprout.3'],
    mine: [], theirs: ['cloud_12']
  })
})

test('distinguishes an explicitly empty list from a missing file', async () => {
  const fans = await readFiles([json('followers.json', [])])
  assert.match(combine(fans).missing, /following/)
  const follows = await readFiles([json('following.json', {relationships_following: []})])
  assert.match(combine(follows).missing, /followers/)
  assert.deepEqual(compare(combine([...fans, ...follows]).lists), {
    followers: 0, following: 0, excluded: 0, mine: [], theirs: [], mutual: []
  })
  const result = await analyze(json('followers.json', []), json('following.json', ['one']))
  assert.deepEqual(result.mine, ['one'])
})

test('identifies the first missing part and accepts an additional selection', async () => {
  const parts = await readFiles([
    json('followers_3.json', ['three']),
    json('following.json', ['two'])
  ])
  assert.match(combine(parts).missing, /followers_1/)
  parts.push(...await readFiles([json('followers_1.json', ['one'])]))
  assert.match(combine(parts).missing, /followers_2/)
  parts.push(...await readFiles([json('followers_2.json', ['two'])]))
  assert.deepEqual(compare(combine(parts).lists), {
    followers: 3, following: 1, excluded: 0, mine: [], theirs: ['one', 'three'], mutual: ['two']
  })
})

test('rejects duplicate parts and mixed numbered and unnumbered copies', async () => {
  for (const name of ['followers_1.json', 'followers.json']) {
    const parts = await readFiles([
      json('followers_1.json', ['one']), json(name, ['two']), json('following.json', [])
    ])
    assert.throws(() => combine(parts), /팔로워/)
  }
})

test('refuses malformed input instead of treating it as an empty list', async () => {
  await assert.rejects(readFiles([file('followers_1.json', '{')]), /followers_1\.json/)
  await assert.rejects(readFiles([json('followers.json', {relationships_following: []})]), /followers\.json/)
  await assert.rejects(readFiles([json('following.json', [{title: 'bad name'}])]), /following\.json/)
  await assert.rejects(readFiles([file('following.html', '<p>empty</p>')]), /following\.html/)
  await assert.rejects(readFiles([json('pending_follow_requests.json', [])]))
})

test('refuses incomplete ZIPs and mixing an archive with a second selection', async () => {
  const zip = archive('sample-json.zip')
  await assert.rejects(readFiles([file('broken.zip', zip.slice(0, -12))]), /ZIP/)
  await assert.rejects(readFiles([zip, json('followers.json', [])]), /ZIP/)
})
