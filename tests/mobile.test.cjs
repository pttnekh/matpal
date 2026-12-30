const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {prepareFiles,serve,mobilePage,selectNetwork,localHandler} = require('../scripts/mobile-preview.cjs')
const expectedScripts = ['js/compare.js','js/lists.js','js/files.js','js/analytics.js','js/report.js','js/app.js']
const files = prepareFiles()
const respond = serve(files, '/test/')
test('Pages contains only public application files',()=>{
  const root = path.join(__dirname,'..','web')
  const entries = fs.readdirSync(root,{recursive:true,withFileTypes:true})
    .filter(item=>item.name!=='.DS_Store')
  assert(entries.every(item=>item.isDirectory() || item.isFile()))
  const assets = entries.filter(item=>item.isFile()).map(item=>
    path.relative(root,path.join(item.parentPath,item.name)).split(path.sep).join('/'))
  assert.deepEqual(new Set(assets),
    new Set(['index.html','css/styles.css','assets/friends.webp','assets/logo.svg',...expectedScripts]))
})
function request(url,method='GET',send=respond) {
  const response = {
    headers:{},
    setHeader(k,v){ this.headers[k]=v },
    writeHead(status, headers){ this.status=status;Object.assign(this.headers,headers) },
    end(body){this.body=body}
  }
  send({url,method},response)
  return response
}
test('phone landing page loads all assets and sample ZIP',()=>{
  const res=request('/test/')
  assert.equal(res.status,200)
  const source=res.body.toString()
  assert.ok(source.includes('테스트용 ZIP 받기'))
  assert.deepEqual(Array.from(source.matchAll(/<script defer src="([^"]+)"><\/script>/g),m=>m[1]),expectedScripts)
  for(const [,url] of source.matchAll(/(?:src|href)="([^"#]+)"/g)){
    if(url.startsWith('https:'))continue
    assert.equal(request(new URL(url,'http://example.test/test/').pathname).status,200,url)
  }
  const zip=request('/test/sample-json.zip')
  assert.equal(zip.headers['Content-Type'],'application/zip')
  assert.equal(zip.body.slice(0,2).toString(),'PK')
  assert.equal(request('/test/','HEAD').body,undefined)
})
test('only the test files are available and uploads are not accepted',()=>{
  assert.deepEqual(new Set(files.keys()),new Set(['index.html','css/styles.css','assets/friends.webp','assets/logo.svg','sample-json.zip',...expectedScripts]))
  for(const url of ['/','/test/../README.md','/test/.git/config','/test/tests/', '/test/following.json','/test/%2e%2e/','/index.html']) assert.equal(request(url).status,404)
  assert.equal(request('/test/','POST').status,405)
})
function ip(address,bits) {
  return {family:address.includes(':')?'IPv6':'IPv4',address,cidr:address+'/'+bits,internal:false}
}
const hotspot = {en0:[ip('fe80::1',64),ip('2001:db8:42:1::5',64),ip('2001:db8:42:1::7',64),ip('192.0.0.2',32)]}
test('normal Wi-Fi prefers local IPv4 and ignores tunnel interfaces',()=>{
  const network=selectNetwork({utun0:[ip('10.2.3.4',24)],en1:[ip('2001:db8::2',64),ip('192.168.0.42',24)]})
  assert.equal(network.url(1234,'/test/'),'http://192.168.0.42:1234/test/')
  assert.ok(network.allows('192.168.0.1'))
  assert.ok(!network.allows('192.168.1.1'))
  assert.ok(selectNetwork({en0:[ip('172.20.10.2',28)]}).allows('172.20.10.3'))
})
test('hotspot uses IPv6 instead of a translation-only address and supports bracketed QR URLs',()=>{
  const network=selectNetwork(hotspot)
  const url=network.url(1234,'/test/')
  assert.equal(url,'http://[2001:db8:42:1::5]:1234/test/')
  assert.equal(new URL('js/app.js',url).pathname,'/test/js/app.js')
  assert.ok(network.allows('2001:0db8:0042:0001:0000:0000:0030:0007'))
  assert.ok(!network.allows('2001:db8:42:2::1'))
  assert.ok(!network.allows('2001:db8:42:10::1'))
  assert.ok(!network.allows('192.0.0.2'))
  assert.ok(!network.allows(undefined))
})
test('no link-local, loopback, multicast, CLAT-only, tunnel or public IPv4 binding',()=>{
  assert.equal(selectNetwork({en0:[ip('fe80::1',64),ip('::1',64),ip('ff02::1',64),ip('::',64),ip('192.0.0.2',32),ip('203.0.113.2',24)],utun0:[ip('2001:db8::1',64)]}),undefined)
  const ula=selectNetwork({en0:[ip('fd00:2::55',64)]})
  assert.ok(ula.allows('fd00:2::33'))
  assert.ok(!ula.allows('fd00:3::33'))
})
test('deny peers from other IPv6 subnets even if they have the QR link',()=>{
  const local=localHandler(selectNetwork(hotspot),respond)
  function read(remoteAddress) {
    const res={setHeader(){}, writeHead(status){this.status=status}, end(body){this.body=body}}
    local({method:'GET',url:'/test/',socket:{remoteAddress}},res)
    return res
  }
  assert.equal(read('2001:db8:42:1::abc').status,200)
  assert.equal(read('2001:db8:43:1::abc').status,403)
  assert.equal(read('2001:db8:43:1::abc').body,undefined)
})
test('refreshing the same QR page picks up new app files without a server restart',()=>{
  let version=1
  const send=mobilePage('/test/',()=>{
    const files=prepareFiles()
    if(!version) throw Error('missing build')
    files.set('js/app.js',{type:'text/javascript',body:Buffer.from('version='+version)})
    return files
  })
  const get=url=>request(url,'GET',send)
  assert.match(get('/test/').body.toString(),/id="go-home"/)
  assert.equal(get('/test/js/app.js').body.toString(),'version=1')
  version=2
  assert.equal(get('/test/').headers['Cache-Control'],'no-store')
  assert.equal(get('/test/js/app.js').body.toString(),'version=2')
  version=3
  assert.equal(get('/test/index.html?foo').status,200)
  assert.equal(get('/test/js/app.js').body.toString(),'version=3')
  version=0
  assert.equal(get('/test/').status,503)
  assert.equal(get('/test/../index.html').status,404)
  assert.equal(request('/test/','POST',send).status,405)
})
test('the QR page identifies its build and puts the back control in the result action bar',()=>{
  const send=mobilePage('/test/')
  const html=request('/test/','GET',send).body.toString()
  assert.match(html,/모바일 테스트 v2/)
  assert.match(html,/<nav class="result-actions"[^>]*>\s*<button id="go-home"[^>]*>[\s\S]*?뒤로가기<\/button>\s*<button[^>]*id="replace"/)
  const assets=Array.from(html.matchAll(/(?:src|href)="([^"]+\?rev=[a-f0-9]{10})"/g),m=>m[1])
  assert.deepEqual(assets.map(url=>url.split('?')[0]),['css/styles.css',...expectedScripts])
  for(const asset of assets) {
    const response=request('/test/'+asset,'GET',send)
    assert.equal(response.status,200)
    assert.equal(response.headers['Cache-Control'],'no-store')
    const [name,revision]=asset.split('?rev=')
    assert.deepEqual(response.body,files.get(name).body)
    assert.equal(revision,require('node:crypto').createHash('sha256').update(response.body).digest('hex').slice(0,10))
    if (asset.startsWith('css/styles.css')) assert.match(response.body.toString(),/\.result-actions\s*\{\s*position:sticky/)
  }
})
