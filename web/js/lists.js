// 내보내기 형식과 분할 파일을 검증한다. 파일을 여는 작업은 files.js에서 담당한다.
(() => {
  'use strict'
  const {normalizeUsername} = matpal
  const labels = {followers: '팔로워', following: '팔로잉'}
  const MAX_BYTES = 96 * 1024 * 1024

  // 압축을 풀기 전에, 여러 번에 걸쳐 고른 파일까지 합쳐서 검사한다(files.js의 readFiles).
  function checkSize(parts) {
    const bytes = parts.reduce((sum, part) => sum + part.size, 0)
    if (bytes > MAX_BYTES) {
      throw new Error('목록 파일이 너무 커요. 팔로워 및 팔로잉만 JSON으로 내보낸 뒤 다시 시도해 주세요.')
    }
  }

  function describeList(path) {
    if (/(^|\/)__MACOSX\//i.test(path)) return null
    const name = path.split(/[\\/]/).pop().toLowerCase()
    const match = /^(followers|following)(?:_(\d{1,6}))?\.(json|html?)$/.exec(name)
    if (!match) return null
    return { name, kind: match[1], index: match[2] ? Number(match[2]) : 0, format: match[3] }
  }

  function profile(value) {
    if (typeof value !== 'string') return null
    const url = value.trim().replace(/&#(?:47|x2f);/gi, '/').replace(/&#(?:46|x2e);/gi, '.')
    const path = /^(?:(?:https?:)?\/\/(?:(?:www|m)\.)?instagram\.com)?\/(?:_u\/)?([a-z0-9._]{1,30})\/?(?:[?#].*)?$/i.exec(url)
    return normalizeUsername(path?.[1])
  }

  function readJSON(raw, file) {
    const error = file.name + '의 형식이 올바르지 않아요. 원본 파일을 다시 선택해 주세요.'
    let payload
    try { payload = JSON.parse(raw) } catch { throw new Error(error) }
    // 팔로워는 배열, 팔로잉은 relationships_following으로 묶인 형태가 흔하다.
    const rows = Array.isArray(payload) ? payload :
      payload?.['relationships_' + file.kind] ?? payload?.[file.kind]
    if (!Array.isArray(rows)) throw new Error(error)
    const names = [], times = []
    for (const row of rows) {
      const item = row?.string_list_data?.[0]
      const id = normalizeUsername(item?.value) || normalizeUsername(row?.title) || profile(item?.href)
        || normalizeUsername(row?.username) || normalizeUsername(row)
      if (!id) throw new Error(file.name + '에서 아이디를 읽지 못했어요. 전체 기간으로 다시 내보내 주세요.')
      names.push(id)
      // timestamp는 초 단위다. 없거나 이상한 값은 날짜를 모르는 것으로 둔다.
      const seconds = item?.timestamp
      times.push(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null)
    }
    return {names, times}
  }

  // HTML을 화면에 삽입하면 외부 리소스를 불러올 수 있어 링크 문자열만 읽는다.
  function readHTML(raw, file) {
    const names = []
    const links = /<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^>\s]+))/gi
    const content = raw.replace(/<!--[^]*?-->|<(script|style)\b[^>]*>[^]*?<\/\1\s*>/gi, '')
    for (const item of content.matchAll(links)) {
      const id = profile(item[1] ?? item[2] ?? item[3])
      if (id) names.push(id)
    }
    if (!names.length) throw new Error(file.name + '에서 프로필 링크를 찾지 못했어요. 빈 목록은 JSON으로 내보내 주세요.')
    // HTML의 날짜는 언어 설정마다 표기가 달라 읽지 않는다. 최근 팔로워는 JSON에서만 제공한다.
    return {names, times: names.map(() => null)}
  }

  function parseList(text, file) {
    const raw = text.replace(/^\uFEFF/, '')
    return file.format === 'json' ? readJSON(raw, file) : readHTML(raw, file)
  }

  // 누락은 추가 선택으로 복구할 수 있다. 중복은 사용할 원본을 알 수 없어 중단한다.
  function combine(parts) {
    const lists = {}
    for (const [kind, label] of Object.entries(labels)) {
      const files = parts.filter(f => f.kind === kind).sort((a,b) => a.index - b.index)
      if (!files.length) return {missing:label + ' 파일(' + kind + ')도 선택해 주세요.'}
      if (files.length > 1 && (!files[0].index || new Set(files.map(f => f.index)).size !== files.length))
        throw new Error('같은 ' + label + ' 목록이 여러 개예요. 같은 시점에 받은 파일 한 묶음만 넣어 주세요.')
      for (let i = 0; i < files.length; i++) {
        if (files[i].index && files[i].index !== i + 1)
          return {missing:kind + '_' + (i+1) + ' 파일이 빠졌어요. 누락된 파일을 추가해 주세요.'}
      }
      lists[kind] = files.flatMap(file => file.names)
    }
    // 날짜는 이름 목록과 따로 넘긴다. 이름 목록의 형태를 바꾸면 compare와 기존 화면이 모두 영향을 받는다.
    const followedAt = new Map()
    for (const {kind, names, times = []} of parts) {
      if (kind !== 'followers') continue
      names.forEach((name, i) => {
        if (times[i] != null && !followedAt.has(name)) followedAt.set(name, times[i])
      })
    }
    // 기준일은 파일이 만들어진 시각이다. 오늘을 쓰면 오래된 파일에서 최근 팔로워가 늘 비어 보인다.
    // 다시 압축하면 날짜가 1980년처럼 틀어질 수 있다. 기준일은 가장 최근 팔로우보다 앞설 수 없으므로 둘 중 늦은 쪽을 쓴다.
    const times = [...parts.map(part => part.created), ...followedAt.values()].filter(Number.isFinite)
    const exportedAt = times.length ? Math.max(...times) : null
    return {lists, followedAt, exportedAt}
  }

  Object.assign(matpal, {describeList, checkSize, parseList, combine})
})()
