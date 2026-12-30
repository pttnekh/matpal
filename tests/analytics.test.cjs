const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const {configure} = require('../scripts/configure-analytics.cjs')
const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8')
const page = read('web/index.html')
const script = read('web/js/analytics.js')
const id = 'G-TEST123456'

// No real network requests or identifiers. Capture commands before gtag.js would consume them.
function visit({measurement = id, url = 'https://demo.example/matpal/?q=private#private', choice, referrer = ''} = {}) {
  const scripts = [], elements = {}, listeners = {}
  const html = configure(page,measurement)
  const get = name => elements[name] ??= {hidden:html.includes('id="' + name + '" hidden'), focus(){}}
  const document = {
    referrer,
    querySelector(selector) {
      assert.equal(selector,'meta[name="ga4-measurement-id"]')
      return {content:html.match(/name="ga4-measurement-id" content="([^"]*)"/)[1]}
    },
    getElementById:get, createElement:tag => ({tag}),
    head:{append:element => scripts.push(element)}
  }
  const window = {addEventListener:(name,fn) => {listeners[name]=fn}}
  const localStorage = {getItem:()=>choice, setItem:(key,value)=>{choice=value}}
  const api = {}
  vm.runInNewContext(script,{matpal:api,window,localStorage,document,location:new URL(url),URL})
  const events = () => (window.dataLayer || []).filter(cmd=>cmd[0]==='event').map(cmd=>cmd[1])
  return {scripts,window,api,listeners,get,events:()=>Array.from(events()),choice:()=>choice}
}

test('Pages workflow uses an optional validated web measurement ID',()=>{
  assert.equal(configure(page,''),page)
  assert.match(configure(page,' '+id+' '),/content="G-TEST123456"/)
  for (const bad of ['1234567','UA-123','G-" onload="test','G-']) {
    assert.throws(()=>configure(page,bad),/GA4_MEASUREMENT_ID/)
  }
  assert.doesNotMatch(page,/visits-today|visits-total|visitor-counts/)
  assert.match(read('.github/workflows/pages.yml'),/vars\.GA4_MEASUREMENT_ID/)
})

test('unconfigured, file and QR pages never load a Google tag, even with a stored yes',()=>{
  for (const opts of [{measurement:''},{url:'file:///app/index.html'},{url:'http://192.168.1.5/qr/'},{url:'https://localhost/site/'}]) {
    const {scripts,api,window}=visit({...opts,choice:'yes'})
    assert.equal(scripts.length,0)
    assert.equal(api.track,undefined)
    assert.equal(window.dataLayer,undefined)
  }
})

test('only opt-in loads the tag, with a clean page URL, fixed events and no advertising',()=>{
  const {scripts,window,api,get,events,choice}=visit()
  assert(!get('analytics-choice').hidden)
  api.track('analysis_complete')
  assert.equal(scripts.length,0)
  assert.equal(window.dataLayer,undefined)
  get('analytics-allow').onclick()
  assert.equal(choice(),'yes')
  assert.equal(scripts[0].src,'https://www.googletagmanager.com/gtag/js?id='+id)
  assert.equal(scripts[0].referrerPolicy,'no-referrer')
  const config=window.dataLayer.find(cmd=>cmd[0]==='config')[2]
  assert.equal(config.page_location,'https://demo.example/matpal/')
  assert.equal(config.page_referrer,'')
  assert.equal(config.allow_google_signals,false)
  assert.equal(config.allow_ad_personalization_signals,false)
  assert.equal(config.send_page_view,false)
  api.track('guide_open')
  api.track('analysis_complete',{filename:'private.zip'})
  api.track('private')
  api.track('analysis_error','private')
  assert.doesNotMatch(JSON.stringify(window.dataLayer),/private/)
  assert.deepEqual(events(),['page_view','guide_open','analysis_complete','analysis_error'])
  get('analytics-settings').onclick()
  get('analytics-deny').onclick()
  assert.equal(choice(),'no')
  assert.equal(window['ga-disable-'+id],true)
  api.track('guide_open')
  assert.equal(events().length,4)
  get('analytics-allow').onclick()
  assert.equal(scripts.length,1)
  assert.equal(events().length,4)
})

test('sends only the domain of the referring site and nothing for this site or app links',()=>{
  const sent=referrer=>visit({choice:'yes',referrer}).window.dataLayer.find(cmd=>cmd[0]==='config')[2].page_referrer
  assert.equal(sent('https://l.instagram.com/some_user/?u=private#x'),'https://l.instagram.com/')
  for (const referrer of ['','https://demo.example/matpal/other','android-app://com.example.app/','not a url']) {
    assert.equal(sent(referrer),'')
  }
})

test('the consent notice names what is collected and why',()=>{
  const notice=page.slice(page.indexOf('id="analytics-choice"'),page.indexOf('id="analytics-deny"'))
  for (const word of [/Google 애널리틱스/,/쿠키/,/들어온 사이트/,/버튼 이용/,/개선/,/아이디는 보내지 않아요/]) assert.match(notice,word)
})

test('declining and withdrawing across tabs prevents additional events',()=>{
  const declined=visit({choice:'no'})
  assert.equal(declined.scripts.length,0)
  const site=visit({choice:'yes'})
  assert.deepEqual(site.events(),['page_view'])
  site.listeners.storage({key:'matpal.analytics.'+id,newValue:'no'})
  site.api.track('analysis_complete')
  assert.deepEqual(site.events(),['page_view'])
  assert.equal(site.window['ga-disable-'+id],true)
})
