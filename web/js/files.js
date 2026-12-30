// 일반 파일과 ZIP 항목을 같은 형태로 읽는다. 목록을 선택한 뒤에만 본문을 연다.
(() => {
  'use strict'
  const {describeList, checkSize, parseList} = matpal
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const invalidZip = 'ZIP 파일을 읽지 못했어요. 압축을 풀고 followers와 following 파일을 선택해 주세요.'
  const unknown = '목록을 찾지 못했어요. 인스타그램에서 받은 ZIP 또는 followers와 following 파일을 선택해 주세요.'
  const fail = message => { throw new Error(message) }

  // 큰 ZIP 전체를 메모리에 올리지 않고 필요한 구간만 읽는다.
  const view = async (file, offset, size) => {
    if (offset < 0 || offset + size > file.size) fail(invalidZip)
    return new DataView(await file.slice(offset, offset + size).arrayBuffer())
  }

  // 압축을 푼 바이트의 CRC32를 ZIP에 기록된 값과 대조해 손상된 파일을 거른다.
  const crcTable = Uint32Array.from({length: 256}, (_, i) => {
    let n = i
    for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1
    return n
  })

  async function inflate(archive, entry) {
    const {offset, size, packed, method, crc} = entry
    const head = await view(archive, offset, 30)
    if (head.getUint32(0, true) !== 0x04034b50) fail(invalidZip)
    const start = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true)
    if (start + packed > archive.size) fail(invalidZip)
    const source = archive.slice(start, start + packed)
    let stream = source.stream()
    if (method === 8) {
      try { stream = stream.pipeThrough(new DecompressionStream('deflate-raw')) }
      catch { fail(invalidZip) }
    } else if (method !== 0) fail(invalidZip)
    const result = new Uint8Array(size)
    const reader = stream.getReader()
    let used = 0, check = 0xffffffff
    try {
      while (true) {
        const {done, value} = await reader.read()
        if (done) break
        if (used + value.length > size) { await reader.cancel(); fail(invalidZip) }
        result.set(value, used)
        used += value.length
        for (const byte of value) check = crcTable[(check ^ byte) & 255] ^ (check >>> 8)
      }
      if (used !== size || ((check ^ 0xffffffff) >>> 0) !== crc) fail(invalidZip)
      return decoder.decode(result)
    } catch { fail(invalidZip) }
  }

  // ZIP은 항목마다 수정 시각을 MS-DOS 형식(날짜 16비트 + 시각 16비트)으로 기록한다.
  // 파일 이름의 날짜는 내려받은 날이라 실제로 만들어진 날과 다를 수 있다.
  function dosTime(date, time) {
    const year = (date >> 9) + 1980, month = (date >> 5) & 15, day = date & 31
    if (!month || !day) return null
    return new Date(year, month - 1, day, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime()
  }

  // 내보내기 ZIP의 시각에는 시간대가 없고, 실제 파일을 확인하니 미국 서부 시각이었다. 압축을 풀거나 다시 묶어도 숫자는 그대로 남는다.
  // 기기의 현지 시각으로 읽은 값을 서부 시각으로 바꿔 읽는다. 미래가 되면 서부 시각이 아니라는 뜻이므로 원래 값을 쓴다.
  const pacificClock = new Intl.DateTimeFormat('en-US', {timeZone:'America/Los_Angeles', hourCycle:'h23',
    year:'numeric', month:'numeric', day:'numeric', hour:'numeric', minute:'numeric', second:'numeric'})
  function pacificOffset(time) {
    const part = Object.fromEntries(pacificClock.formatToParts(time).map(({type, value}) => [type, Number(value)]))
    return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second) - time
  }
  function exportTime(local) {
    if (local == null) return null
    const seen = new Date(local)
    const wall = Date.UTC(seen.getFullYear(), seen.getMonth(), seen.getDate(), seen.getHours(), seen.getMinutes(), seen.getSeconds())
    // 서머타임이 바뀌는 날에도 맞도록, 어림한 시각에서 시차를 한 번 더 구한다.
    const pacific = wall - pacificOffset(wall - pacificOffset(wall))
    return pacific <= Date.now() ? pacific : local
  }

  async function directory(archive) {
    // ZIP 끝 레코드(22바이트) 앞뒤를 찾기 위해 최대 주석 길이(65,535바이트)까지 읽는다.
    const tailSize = Math.min(22 + 65535, archive.size)
    const tail = await view(archive, archive.size - tailSize, tailSize)
    let end = tailSize - 22
    while (end >= 0 && (tail.getUint32(end, true) !== 0x06054b50 ||
      end + 22 + tail.getUint16(end + 20, true) !== tailSize)) end--
    if (end < 0 || tail.getUint32(end + 4, true) !== 0) fail(invalidZip)
    const count = tail.getUint16(end + 10, true)
    const length = tail.getUint32(end + 12, true)
    const offset = tail.getUint32(end + 16, true)
    // 작은 브라우저 메모리에서도 동작하도록 디렉터리 크기를 제한한다. ZIP64는 지원하지 않는다.
    if (count === 65535 || length > 24 * 1024 * 1024 || offset === 0xffffffff) fail(invalidZip)
    const dir = await view(archive, offset, length)
    const paths = new TextDecoder()
    const files = []
    for (let pos = 0, i = 0; i < count; i++) {
      // 중앙 디렉터리의 고정 헤더 46바이트 뒤에 이름, 추가 필드, 주석이 이어진다.
      if (pos + 46 > length || dir.getUint32(pos, true) !== 0x02014b50) fail(invalidZip)
      const len = dir.getUint16(pos + 28, true)
      const next = pos + 46 + len + dir.getUint16(pos + 30, true) + dir.getUint16(pos + 32, true)
      if (next > length) fail(invalidZip)
      const info = describeList(paths.decode(new Uint8Array(dir.buffer, pos + 46, len)))
      if (info) {
        if (dir.getUint16(pos + 8, true) & 1) fail(invalidZip)
        const entry = {method:dir.getUint16(pos + 10,true), crc:dir.getUint32(pos + 16,true),
          packed:dir.getUint32(pos + 20,true), size:dir.getUint32(pos + 24,true),
          offset:dir.getUint32(pos + 42,true)}
        const created = exportTime(dosTime(dir.getUint16(pos + 14, true), dir.getUint16(pos + 12, true)))
        files.push({...info, size:entry.size, created, read:() => inflate(archive,entry)})
      }
      pos = next
    }
    return files
  }

  function looseFiles(files) {
    const sources = []
    for (const file of files) {
      const info = describeList(file.name)
      // 압축을 푼 파일에도 ZIP에 기록된 시각이 남는다.
      if (info) sources.push({...info, size:file.size, created:exportTime(file.lastModified), read:() => file.text()})
    }
    return sources
  }

  async function readFiles(selected, waiting = []) {
    const files = Array.from(selected)
    const zip = files.find(file => /\.zip$/i.test(file.name))
    if (zip && files.length > 1) fail('한 번에 한 계정의 ZIP 파일 하나만 선택해 주세요.')
    const sources = zip ? await directory(zip) : looseFiles(files)
    if (!sources.length) fail(unknown)

    // 새 ZIP이나 두 종류가 함께 들어온 선택은 이전에 고르다 만 목록과 섞지 않는다.
    const fresh = zip || new Set(sources.map(file => file.kind)).size === 2
    const parts = fresh ? [] : [...waiting]
    checkSize([...parts, ...sources])
    for (const {read, ...info} of sources) {
      const {names, times} = parseList(await read(), info)
      parts.push({...info, names, times})
    }
    return parts
  }

  matpal.readFiles = readFiles
})()
