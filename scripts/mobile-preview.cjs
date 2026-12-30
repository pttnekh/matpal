// Mac-only, short-lived test server. Serve an in-memory list of public files, never the project directory.
const http = require('node:http')
const net = require('node:net')
const os = require('node:os')
const fs = require('node:fs')
const path = require('node:path')
const {createHash, randomBytes} = require('node:crypto')
const root = path.resolve(__dirname, '..')
const testVersion = '모바일 테스트 v2'

// Keep this allowlist in sync with web/index.html.
const scriptNames = ['js/compare.js','js/lists.js','js/files.js','js/analytics.js','js/report.js','js/app.js']

function prepareFiles() {
  const files = new Map()
  for (const [name, type] of Object.entries({
    'index.html':'text/html; charset=utf-8',
    'css/styles.css':'text/css; charset=utf-8',
    ...Object.fromEntries(scriptNames.map(name=>[name,'text/javascript; charset=utf-8'])),
    'assets/friends.webp':'image/webp',
    'assets/logo.svg':'image/svg+xml'
  })) {
    const filename = path.join(root,'web',name)
    if (!fs.lstatSync(filename).isFile()) throw new Error(name)
    files.set(name,{type,body:fs.readFileSync(filename)})
  }
  const index = files.get('index.html')
  const sample = '<p class="tip"><a class="text-button" download="sample-json.zip" href="sample-json.zip">테스트용 ZIP 받기</a> · 가상 계정 6개</p>'
  index.body = Buffer.from(index.body.toString().replace('<noscript>',sample + '<noscript>'))
  // Only the exact synthetic fixture is eligible, even if someone has replaced the ZIP.
  const zip = fs.readFileSync(path.join(root,'tests','fixtures','sample-json.zip'))
  if (createHash('sha256').update(zip).digest('hex') !== '72b6f010e039842036d949012f30203c85dca54ee4eee4e6c1dac9d44f603f59') {
    throw new Error('예시 ZIP이 변경되어 테스트를 중단합니다.')
  }
  files.set('sample-json.zip',{type:'application/zip',body:zip})
  return files
}

// Use revisioned asset URLs so phones pick up changes on refresh.
function qrBundle() {
  const files = prepareFiles()
  const index = files.get('index.html')
  let markup = index.body.toString()
    .replace('<body>', '<body>\n<div class="test-version">'+testVersion+'</div>')
  for (const name of ['css/styles.css',...scriptNames]) {
    const rev = createHash('sha256').update(files.get(name).body).digest('hex').slice(0,10)
    markup = markup.replaceAll('="'+name+'"','="'+name+'?rev='+rev+'"')
  }
  index.body = Buffer.from(markup)
  return files
}

function serve(files,prefix) {
  return (req,res) => {
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'")
    if (req.method !== 'HEAD' && req.method !== 'GET') {
      res.writeHead(405); res.end(); return
    }
    const route = req.url.split('?')[0]
    const name = route.startsWith(prefix) ? route.slice(prefix.length) || 'index.html' : null
    const file = files.get(name)
    if (!file) { res.writeHead(404); res.end(); return }
    if (name === 'sample-json.zip') res.setHeader('Content-Disposition','attachment; filename="sample-json.zip"')
    res.writeHead(200,{'Content-Type':file.type, 'Content-Length':file.body.length})
    res.end(req.method === 'HEAD' ? undefined : file.body)
  }
}

// Refresh the allowlisted bundle on page load, then serve assets from the same snapshot.
function mobilePage(prefix,load = qrBundle) {
  let snapshot = serve(load(),prefix)
  return (req,res)=>{
    const route = req.url.split('?')[0]
    if (req.method === 'GET' && (route === prefix || route === prefix+'index.html')) {
      try {
        snapshot = serve(load(),prefix)
      } catch {
        res.writeHead(503,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'})
        res.end('페이지를 읽을 수 없어요. 잠시 후 새로고침해 주세요.')
        return
      }
    }
    snapshot(req,res)
  }
}

// Some phone hotspots assign a translation-only 192.0.0.2/32 and native IPv6.
// Keep the server on one physical interface, never a wildcard or VPN address.
function selectNetwork(interfaces) {
  const candidates = Object.entries(interfaces)
    .filter(([name])=>/^en[0-9]+$/.test(name))
    .flatMap(([, addresses])=>addresses || [])
    .filter(item=>!item.internal)
  const ipv4 = candidates.find(item=>net.isIPv4(item.address) &&
    /^(?:192\.168\.|10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(item.address))
  const ipv6 = candidates.filter(item=>net.isIPv6(item.address) && !item.scopeid &&
    item.cidr?.endsWith('/64') && /^(?:f[cd][0-9a-f]{2}|[23][0-9a-f]{3}):/i.test(item.address))
  const item = ipv4 || ipv6.find(i=>/^f[cd]/i.test(i.address)) || ipv6[0]
  if (!item) return
  const host = item.address
  const family = ipv4 ? 'ipv4' : 'ipv6'
  const prefix = ipv4 ? Math.max(8,Number(item.cidr?.split('/')[1] || 24)) : 64
  const lan = new net.BlockList()
  lan.addSubnet(host,prefix,family)
  return {
    host, family,
    allows: peer=>net.isIP(peer) === (ipv4 ? 4 : 6) && lan.check(peer,family),
    url: (port,route)=>'http://' + (ipv4 ? host : '[' + host + ']') + ':' + port + route
  }
}
function localHandler(network,handler) {
  return (req,res)=>{
    if (!network.allows(req.socket.remoteAddress)) {
      res.writeHead(403); res.end(); return
    }
    return handler(req,res)
  }
}
function terminalCode(url) {
  try {
    const dir = path.resolve(path.dirname(process.execPath),'../lib/node_modules/npm/node_modules')
    const mod = [dir, '/opt/homebrew/lib/node_modules/npm/node_modules','/usr/local/lib/node_modules/npm/node_modules']
      .map(p=>path.join(p,'qrcode-terminal')).find(p=>fs.existsSync(p))
    if (!mod) return ''
    let art
    require(mod).generate(url,{small:true},value=>{art=value.trimEnd()})
    const lines = art.split('\n')
    const pad = '█'.repeat(lines[0].length + 6)
    // The compact QR renderer uses a solid block for white. Force contrast on light and dark terminals.
    return [pad,pad,...lines.map(line=>'███'+line+'███'),pad,pad]
      .map(line=>'\x1b[97;40m'+line+'\x1b[0m').join('\n')
  } catch { return '' }
}
function main() {
  const network = selectNetwork(os.networkInterfaces())
  if (!network) throw new Error('맥에서 테스트용 IPv4 또는 IPv6 주소를 찾지 못했어요. Wi-Fi 연결을 확인한 뒤 다시 실행해 주세요.')
  const prefix = '/' + randomBytes(12).toString('hex') + '/'
  const server = http.createServer(localHandler(network,mobilePage(prefix)))
  server.on('error', e=>{
    console.error('모바일 테스트를 시작하지 못했습니다. 네트워크 연결을 확인해 주세요. (' + e.code + ')')
    process.exitCode = 1
  })
  server.listen({port:0,host:network.host,ipv6Only:network.family==='ipv6'},()=>{
    const url = network.url(server.address().port,prefix)
    const code = terminalCode(url)
    console.log('맞팔 리포트  ·  ' + testVersion + '  ·  ' + network.family.toUpperCase() + '  ·  같은 Wi-Fi나 핫스팟에서 열어 주세요.')
    if (code) console.log(code)
    console.log(url)
    console.log('페이지 변경 시 휴대폰에서 새로고침하세요. 이 창은 30분 후 자동 종료됩니다. 종료는 Control + C.')
    setTimeout(()=>server.close(),30*60*1000).unref()
  })
}
if (require.main === module) {
  try { main() } catch (e) {console.error(e.message); process.exitCode=1}
}
module.exports = { prepareFiles, serve, mobilePage, selectNetwork, localHandler, terminalCode }
