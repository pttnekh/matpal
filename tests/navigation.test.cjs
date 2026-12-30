const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const {mobilePage} = require('../scripts/mobile-preview.cjs')
const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8')

// Exercise the website and QR preview against a deterministic DOM and history stand-in.
// This isolates browser events from the ZIP parser without persisting account data.
function session({mobile = false, restricted = false} = {}) {
  const handler = mobile && mobilePage('/qr/')
  function receive(path) {
    const res = {setHeader(){},writeHead(status){this.status=status},end(body){this.body=body}}
    handler({url:'/qr/'+path,method:'GET'},res)
    assert.equal(res.status,200)
    return res.body.toString()
  }
  const markup = mobile ? receive('') : read('web/index.html')
  const elements = new Map()
  class Element {
    constructor(tag) {
      Object.assign(this, {tag, dataset:{}, children:[], inner:{}, hidden:false, textContent:'', value:'', style:{}, offsetHeight:320,
        classList:{remove(){},toggle(){},add(){}}})
    }
    focus() {}
    click() { this.clicked = true; this.onclick?.() }
    setAttribute(k,v) { this[k] = v }
    removeAttribute(k) { delete this[k] }
    querySelector(key) { return this.inner[key] ??= new Element(key) }
    addEventListener(k,fn) { this['on'+k] = fn }
    append(...items) {
      for (const child of items) {
        if (child.tag === 'fragment') { this.append(...child.children); continue }
        if (child.parent) child.parent.children = child.parent.children.filter(x=>x!==child)
        this.children.push(child)
        child.parent = this
      }
    }
    replaceChildren() { this.children = [] }
    // 리포트 창은 열 때 공유 이미지를 미리 그린다. 그리기 명령은 받아들이기만 하고 아무것도 하지 않는다.
    getContext() { return new Proxy({}, {get: (target, key) => key in target ? target[key] : () => {}}) }
    toBlob() {}
    showModal() { this.open = true }
    close() { this.open = false }
    requestClose() {
      let prevented = false
      this.oncancel?.({preventDefault(){prevented=true}})
      if (!prevented) this.close()
    }
  }
  for (const [node,tag,id] of markup.matchAll(/<(\w+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
    assert(!elements.has(id),'duplicate '+id)
    const el=new Element(tag)
    el.hidden = /\shidden\b/.test(node)
    elements.set(id,el)
  }
  function get(id) { assert(elements.has(id),'missing '+id); return elements.get(id) }
  const stats = Array.from(markup.matchAll(/data-group="([^"]+)"/g),([_,name])=>{
    const item=new Element('button')
    item.dataset.group=name
    return item
  })
  const brand = new Element('a')
  const document = {getElementById:get, querySelectorAll:()=>stats, querySelector:()=>brand,
    addEventListener(){},createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element('fragment')}
  let ptr=0
  const stack = [null]
  const move = delta=>{
    if (ptr+delta<0 || ptr+delta>=stack.length) return
    ptr+=delta
    window.popstate({state:stack[ptr]})
  }
  const history = {
    pushState(state) {
      if (restricted) throw Error('History not available')
      stack.splice(++ptr,stack.length,state)
    },
    replaceState(state) { stack[ptr]=state },
    back:()=>move(-1), forward:()=>move(1)
  }
  const window = {history,scrollY:0,addEventListener(k,fn){this[k]=fn},scrollTo(x,y){this.scrollY=y}}
  const context=vm.createContext({document,window,TextDecoder,DecompressionStream,URL})
  for (const [,src] of markup.matchAll(/<script defer src="([^"]+)"/g)) {
    vm.runInContext(mobile ? receive(src) : read('web/'+src),context)
  }
  const upload=(...files)=>{get('picker').files=files;return get('picker').onchange()}
  const search=value=>{get('query').value=value; get('query').oninput()}
  return {markup,get,click:id=>get(id).click(),upload,search,stats,history,stack,window,brand,api:context.matpal}
}
const json = (name,data) => new File([JSON.stringify(data)],name+'.json')
const fixture = (a='one',b='two')=>[json('followers_1',[a]),json('following',[a,b])]
for (const title of ['web','mobile QR']) {
  const build = {mobile:title==='mobile QR'}
  test(title+' tracks only event names and counts each confirmed analysis once',async()=>{
    const {api,click,upload,history}=session(build)
    const events=[]
    api.track=(...args)=>events.push(args)
    const takeEvents=()=>events.splice(0)
    click('how')
    assert.deepEqual(takeEvents(),[['guide_open']])
    click('done')
    await upload(json('followers_1',['one']))
    await upload(json('following',['two']))
    click('check-help')
    click('done')
    click('check-close')
    await upload(...fixture())
    assert.deepEqual(takeEvents(),[['guide_open']])
    click('check-proceed')
    assert.deepEqual(takeEvents(),[['analysis_complete']])
    history.back()
    history.forward()
    click('go-home')
    click('demo')
    click('go-home')
    click('resume')
    await upload()
    assert.deepEqual(events,[])
    await upload(new File(['bad'],'private.zip'))
    assert.deepEqual(events,[['analysis_error']])
  })
  test(title+' keeps manual exclusions separate from deletion markers and scoped to one result',async()=>{
    const {get,click,upload,search,stats}=session(build)
    const counts=()=>stats.map(b=>b.querySelector('b').textContent)
    const boxes=()=>get('organize-rows').children.map(row=>row.children[0].children[0])
    const filter=value=>{ get('organize-search').value=value; get('organize-search').oninput() }
    await upload(json('followers_1',['one','two','three','four','five']),
      json('following',['one','two','alpha','beta','__deleted__abc']))
    click('check-proceed')
    assert(!get('organize').hidden && get('manual-count').hidden)
    click('organize')
    assert(get('organizer').open)
    assert.equal(boxes().length,2)
    filter('beta')
    assert.equal(boxes().length,1)
    const [box]=boxes()
    box.checked=true
    box.onchange()
    filter('alpha')
    assert.match(get('organize-preview').textContent,/나만 팔로우 1명\s+팔로잉 3명/)
    assert.match(get('totals').textContent,/팔로잉 4명/)
    click('organize-apply')
    assert(!get('organizer').open && !get('manual-count').hidden)
    assert.match(get('manual-count').textContent,/1명/)
    assert(!get('marker-note').hidden)
    assert.match(get('totals').textContent,/팔로워 5명.*팔로잉 3명/)
    assert.deepEqual(counts(),['1명','3명','2명','–'])
    assert.equal(get('rows').children[0].children[0].textContent,'@alpha')
    search('two')
    assert.equal(get('rows').children.length,1)
    search('beta')
    assert.equal(get('rows').children.length,0)
    click('go-home')
    assert.equal(boxes().length,0)
    assert.equal(get('organize-search').value,'')
    click('demo')
    assert(get('organize').hidden && get('manual-count').hidden)
    click('go-home')
    click('resume')
    assert.deepEqual(counts(),['1명','3명','2명','–'])
    assert.match(get('manual-count').textContent,/1명/)
    search('beta')
    assert.equal(get('rows').children.length,0)
    await upload(...fixture('one','beta'))
    click('check-proceed')
    assert(get('manual-count').hidden)
    assert.equal(get('rows').children[0].children[0].textContent,'@beta')
  })
  test(title+' can cancel edits and restore the last hidden account',async()=>{
    const {get,click,upload,stats}=session(build)
    const box=()=>get('organize-rows').children[0].children[0].children[0]
    await upload(...fixture())
    click('check-proceed')
    click('organize')
    box().checked=true
    box().onchange()
    click('organize-apply')
    assert.equal(stats[0].querySelector('b').textContent,'0명')
    assert.equal(get('rows').children.length,0)
    assert(!get('organize').hidden)
    click('organize')
    assert(box().checked)
    box().checked=false
    box().onchange()
    click('organize-cancel')
    assert(!get('organizer').open && !get('manual-count').hidden)
    click('organize')
    assert(box().checked)
    click('organize-clear')
    assert(!box().checked)
    click('organize-apply')
    assert(get('manual-count').hidden)
    assert.equal(get('rows').children[0].children[0].textContent,'@two')
    assert.match(get('totals').textContent,/팔로워 1명.*팔로잉 2명/)
  })
  test(title+' excludes deletion markers from totals, lists and search and explains inactive accounts',async()=>{
    const {markup,get,click,upload,search,stats}=session(build)
    await upload(json('followers_1',['__deleted__abc','__deleted__def','mutual']),
      json('following',['__deleted__abc','__deleted__ghi','mutual','regular']))
    assert.equal(get('check-followers').textContent,'1명')
    assert.equal(get('check-following').textContent,'2명')
    assert.equal(get('check-excluded').textContent,'삭제 추정 3명 제외')
    click('check-proceed')
    assert(get('check-excluded').hidden && !get('check-excluded').textContent)
    assert.match(markup,/<details id="account-info"[^>]*>\s*<summary>인스타그램과 숫자가 다른가요\?<\/summary>/)
    assert(!get('inactive-note').hidden && !get('account-info').hidden && !get('marker-note').hidden)
    assert.deepEqual(stats.map(b=>b.querySelector('b').textContent),['1명','0명','1명','–'])
    assert.equal(get('rows').children.length,1)
    assert.equal(get('rows').children[0].children.at(-1).href,'https://www.instagram.com/regular/')
    search('__deleted__')
    assert.equal(get('rows').children.length,0)
    assert(!get('empty').hidden)
    click('go-home')
    assert(get('inactive-note').hidden && get('account-info').hidden && get('marker-note').hidden)
    click('resume')
    assert(!get('marker-note').hidden)
    assert.equal(get('rows').children.length,0)
    click('go-home')
    click('demo')
    assert(get('account-info').hidden && get('inactive-note').hidden)
    await upload(...fixture())
    assert(get('check-excluded').hidden)
    click('check-proceed')
    assert(!get('account-info').hidden && !get('inactive-note').hidden)
    assert(get('marker-note').hidden)
  })
  test(title+' checks unique counts before showing personal results, including after reading the guide',async()=>{
    const {get,click,upload,stack}=session(build)
    await upload(json('followers_1',['one','ONE']),json('following',['ONE','two','two']))
    assert(get('count-check').open)
    assert.equal(get('check-followers').textContent,'1명')
    assert.equal(get('check-following').textContent,'2명')
    assert(get('results').hidden && get('recent').hidden && get('message').hidden)
    assert.equal(get('rows').children.length,0)
    assert.equal(stack.length,1)
    click('check-help')
    assert(get('guide').open && get('count-check').open)
    click('done')
    assert(!get('guide').open && get('count-check').open)
    click('check-proceed')
    assert(!get('count-check').open && !get('results').hidden)
    assert.equal(get('rows').children[0].children[0].textContent,'@two')
    assert.equal(stack.length,2)
  })
  test(title+' discards unconfirmed counts on close, system cancel and history navigation',async()=>{
    const {get,click,upload,search,history,stack}=session(build)
    await upload(...fixture())
    click('check-close')
    assert(!get('count-check').open && get('results').hidden && get('recent').hidden)
    assert.equal(stack.length,1)
    await upload(...fixture())
    click('check-proceed')
    search('two')
    const saved=stack[1]
    await upload(...fixture('three','four'))
    assert(get('count-check').open)
    get('count-check').requestClose()
    assert(!get('count-check').open)
    assert.equal(get('check-followers').textContent,'')
    assert.equal(get('check-following').textContent,'')
    assert.equal(get('query').value,'two')
    assert.equal(stack[1],saved)
    await upload(...fixture('five','six'))
    assert(get('count-check').open)
    click('check-help')
    history.back()
    assert(!get('guide').open && !get('count-check').open && !get('start').hidden)
    history.forward()
    assert(!get('count-check').open && !get('results').hidden)
    assert.equal(get('query').value,'two')
    assert.equal(get('rows').children[0].children[0].textContent,'@two')
  })
  test(title+' returns from a demo or sample ZIP without keeping preview state',async()=>{
    const {get,click,upload,search,stats,history}=session(build)
    click('demo')
    assert(!get('count-check').open)
    assert(!get('go-home').hidden && !get('results').hidden)
    stats[2].click()
    search('peach')
    click('go-home')
    assert(!get('start').hidden && !get('demo').hidden)
    assert(get('recent').hidden && get('results').hidden)
    assert.equal(get('query').value,'')
    history.forward()
    assert.equal(stats[0]['aria-pressed'],'true')
    assert.equal(get('query').value,'')
    history.back()
    const zip = new File([fs.readFileSync(path.join(__dirname,'fixtures','sample-json.zip'))],'sample-json.zip')
    await upload(zip)
    assert(!get('sample').hidden && !get('count-check').open)
    click('go-home')
    assert(get('recent').hidden && !get('demo').hidden)
    await upload(...fixture())
    click('check-proceed')
    search('two')
    click('go-home')
    await upload(zip)
    click('go-home')
    click('resume')
    assert(!get('count-check').open)
    assert.equal(get('query').value,'two')
    assert(!get('results').hidden && get('sample').hidden)
  })
  test(title+' keeps search, selected group, pagination and scroll across home, back and forward',async()=>{
    const {get,click,upload,search,stats,history,window,stack,brand}=session(build)
    assert(get('recent').hidden)
    const names=Array.from({length:115},(_,i)=>'private_id_'+i)
    await upload(json('followers_1',names),json('following',[...names,'mine']))
    click('check-proceed')
    stats[2].click()
    click('more')
    assert.equal(get('rows').children.length,80)
    window.scrollY=417
    click('go-home')
    assert(!get('start').hidden && !get('recent').hidden && get('results').hidden)
    assert.equal(get('rows').children.length,0)
    click('resume')
    assert.equal(window.scrollY,417)
    assert.equal(get('rows').children.length,80)
    assert.equal(stats[2]['aria-pressed'],'true')
    search('@PRIVATE_ID_')
    click('more')
    window.scrollY=721
    history.back()
    assert.equal(get('query').value,'')
    assert.equal(window.scrollY,0)
    history.forward()
    assert.equal(get('query').value,'@PRIVATE_ID_')
    assert.equal(get('rows').children.length,80)
    assert.equal(window.scrollY,721)
    brand.onclick({preventDefault(){}})
    click('resume')
    assert.equal(stack.length,2)
    assert(!JSON.stringify(stack).toLowerCase().includes('private_id'))
    search('')
    assert.equal(stats[2]['aria-pressed'],'true')
  })
  test(title+' leaves the old result available on cancel, bad ZIP, or incomplete replacement',async()=>{
    const {get,click,upload,search,stack,history}=session(build)
    await upload(...fixture())
    click('check-proceed')
    search('two')
    click('replace')
    assert(get('picker').clicked)
    await upload()
    assert.equal(get('query').value,'two')
    await upload(new File(['bad'],'broken.zip'))
    assert(!get('count-check').open)
    assert.match(get('message').textContent,/ZIP/)
    assert.equal(get('rows').children[0].children[0].textContent,'@two')
    assert(!get('results').hidden)
    await upload(json('followers_1',['three']))
    assert(!get('count-check').open)
    assert.match(get('message').textContent,/following/)
    assert.equal(get('rows').children[0].children[0].textContent,'@two')
    await upload(json('following',['four']))
    assert(get('count-check').open)
    assert.equal(get('query').value,'two')
    click('check-proceed')
    assert.equal(get('query').value,'')
    assert.equal(get('rows').children[0].children[0].textContent,'@four')
    assert.equal(stack.length,2)
    history.back()
    click('resume')
    assert.equal(get('rows').children[0].children[0].textContent,'@four')
  })
  test(title+' preserves a personal view while exploring the example and can forget it',async()=>{
    const {get,click,upload,search,history}=session(build)
    await upload(...fixture())
    click('check-proceed')
    search('two')
    history.back()
    click('demo')
    assert(!get('sample').hidden)
    click('go-home')
    click('resume')
    assert(get('sample').hidden)
    assert.equal(get('query').value,'two')
    history.back()
    click('forget')
    click('cancel-erase')
    assert(!get('recent').hidden)
    click('forget')
    click('confirm-erase')
    history.forward()
    assert(get('recent').hidden && get('results').hidden)
    assert.equal(get('query').value,'')
    assert.equal(get('rows').children.length,0)
  })
}
test('organizer keeps choices across pages, discards drafts on back, and hides without one-way follows',async()=>{
  const {get,click,upload,history,stats}=session()
  const names=Array.from({length:45},(_,i)=>'example_'+i)
  await upload(json('followers_1',[]),json('following',names))
  click('check-proceed')
  click('organize')
  const rows=get('organize-rows')
  assert.equal(rows.children.length,40)
  click('organize-more')
  assert.equal(rows.children.length,45)
  assert(get('organize-more').hidden)
  for (const row of [rows.children[0],rows.children[44]]) {
    const box=row.children[0].children[0]
    box.checked=true
    box.onchange()
  }
  get('organize-search').value='@EXAMPLE_9'
  get('organize-search').oninput()
  assert.equal(rows.children.length,1)
  assert(rows.children[0].children[0].children[0].checked)
  click('organize-apply')
  assert.equal(stats[0].querySelector('b').textContent,'43명')
  click('organize')
  click('organize-clear')
  get('organizer').requestClose()
  assert.equal(stats[0].querySelector('b').textContent,'43명')
  click('organize')
  get('organize-search').value='example'
  history.back()
  assert(!get('organizer').open && !rows.children.length)
  assert.equal(get('organize-search').value,'')
  assert.equal(get('organize-preview').textContent,'')
  history.forward()
  assert.match(get('manual-count').textContent,/2명/)
  await upload(json('followers_1',['friend']),json('following',['friend']))
  click('check-proceed')
  assert(get('organize').hidden && get('manual-count').hidden)
})
test('in-page navigation works if an embedded viewer denies history writes',async()=>{
  const {get,click,upload,stack}=session({restricted:true})
  await upload(...fixture())
  click('check-proceed')
  click('go-home')
  click('resume')
  assert(!get('results').hidden)
  assert.equal(stack.length,1)
})
test('a slow replacement cannot overwrite a result after navigating away',async()=>{
  const {api,click,get,upload}=session()
  await upload(...fixture())
  click('check-proceed')
  const pending=await api.readFiles(fixture('late','update'))
  let release
  api.readFiles=()=>new Promise(resolve=>{release=resolve})
  const load=upload(...fixture('late','update'))
  click('go-home')
  release(pending)
  await load
  assert(!get('start').hidden && !get('count-check').open)
  click('resume')
  assert.equal(get('rows').children[0].children[0].textContent,'@two')
})

test('recent followers tile filters by period from the export date and groups by relation', async () => {
  const {get,click,upload,search,stats}=session()
  const DAY=24*60*60*1000, exported=Date.now()
  const fan=(value,daysAgo)=>({string_list_data:[{value,timestamp:Math.floor((exported-daysAgo*DAY)/1000)}]})
  const tile=stats.find(b=>b.dataset.group==='recent')
  const names=()=>get('rows').children.map(row=>row.children[0]?.textContent ?? row.textContent)
  await upload(new File([JSON.stringify([fan('new_fan',2),fan('friend',5),fan('older',40)])],'followers_1.json',{lastModified:exported}),
    json('following',['friend','mine']))
  click('check-proceed')
  assert.equal(tile.querySelector('b').textContent,'2명')
  tile.click()
  assert(!get('recent-tools').hidden && get('days-30')['aria-pressed']==='true')
  assert.deepEqual(names(),['@new_fan','@friend'])
  assert.equal(get('rows').children[0].children[0].children[0].textContent.split(' · ')[0],'2일 전')
  click('order-relation')
  assert.deepEqual(names(),['맞팔 1명','@friend','상대만 팔로우 1명','@new_fan'])
  assert.equal(get('announce').textContent,'최근 팔로워 2명')
  click('days-0')
  assert.deepEqual(names(),['맞팔 1명','@friend','상대만 팔로우 2명','@new_fan','@older'])
  click('order-date')
  assert.equal(tile.querySelector('b').textContent,'3명')
  search('mine')
  assert(get('recent-tools').hidden)
  assert.deepEqual(names(),['@mine'])
})

test('recent followers explains that HTML exports carry no follow dates', async () => {
  const {get,click,upload,stats}=session()
  await upload(new File(['<a href="/one/">one</a>'],'followers.html'),new File(['<a href="/one/">one</a>'],'following.html'))
  click('check-proceed')
  const tile=stats.find(b=>b.dataset.group==='recent')
  assert.equal(tile.querySelector('b').textContent,'–')
  tile.click()
  assert(get('recent-tools').hidden && !get('empty').hidden)
  assert.match(get('empty').textContent,/JSON/)
  click('go-home')
  click('demo')
  tile.click()
  assert.equal(get('rows').children.length,3)
})

test('report shows the same numbers as the result screen and needs dates only for the chart', async () => {
  const {get,click,upload}=session()
  const DAY=24*60*60*1000, exported=Date.now()
  const fan=(value,daysAgo)=>({string_list_data:[{value,timestamp:Math.floor((exported-daysAgo*DAY)/1000)}]})
  await upload(new File([JSON.stringify([fan('a',3),fan('b',100),fan('c',5)])],'followers_1.json',{lastModified:exported}),
    json('following',['a','b','x']))
  click('check-proceed')
  click('open-report')
  assert(get('report').open)
  assert.equal(get('report-ratio').textContent,'67%')
  assert.equal(get('report-following').textContent,'3명')
  assert.equal(get('report-recent').textContent,'2명')
  assert(!get('report-months-box').hidden && get('report-nodate').hidden)
  assert.equal(get('report-months').children.length,6)
  click('go-home')
  assert(!get('report').open)
  await upload(new File(['<a href="/one/">one</a>'],'followers.html'),new File(['<a href="/one/">one</a>'],'following.html'))
  click('check-proceed')
  click('open-report')
  assert.equal(get('report-ratio').textContent,'100%')
  assert.equal(get('report-recent').textContent,'–')
  assert(get('report-months-box').hidden && !get('report-nodate').hidden)
})
