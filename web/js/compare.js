// 파일, 화면, 브라우저에 의존하지 않는 비교 규칙. 다른 스크립트가 이 객체를 이어서 쓴다.
globalThis.matpal = (() => {
  'use strict'

  function normalizeUsername(value) {
    if (typeof value !== 'string') return null
    const id = value.trim().replace(/^@/, '').toLowerCase()
    return /^(?!\.{1,2}$)[a-z0-9._]{1,30}$/.test(id) ? id : null
  }

  // 내보내기에서 관찰한 표기다. 삭제 상태 자체를 확인하는 값은 아니다.
  function looksDeleted(username) {
    return /^__deleted__[a-j]+$/.test(username)
  }

  function uniqueNames(list, excluded) {
    const names = new Set()
    for (const value of list) {
      const name = normalizeUsername(value)
      if (!name) continue
      if (looksDeleted(name)) excluded.add(name)
      else names.add(name)
    }
    return names
  }

  function compare({followers, following}) {
    // 두 파일에 같은 삭제 추정 아이디가 들어 있어도 안내에는 한 번만 센다.
    const excluded = new Set()
    const fans = uniqueNames(followers, excluded)
    const follows = uniqueNames(following, excluded)
    const mine = [], theirs = [], mutual = []

    // 두 집합을 한 번씩 순회한다. 맞팔은 첫 번째 순회에서만 추가한다.
    for (const name of follows) {
      if (fans.has(name)) mutual.push(name)
      else mine.push(name)
    }
    for (const name of fans) {
      if (!follows.has(name)) theirs.push(name)
    }
    return {
      followers: fans.size,
      following: follows.size,
      excluded: excluded.size,
      mine: mine.sort(),
      theirs: theirs.sort(),
      mutual: mutual.sort()
    }
  }

  const DAY = 24 * 60 * 60 * 1000

  // 기준일(파일을 만든 시각)부터 days일 안에 나를 팔로우한 계정이다. days가 0이면 전체 기간이다.
  // 나를 팔로우한 사람만 다루므로 맞팔과 상대만 두 그룹뿐이다.
  function recent({mutual, theirs}, followedAt, exportedAt, {days = 30, order = 'date'} = {}) {
    const since = days ? exportedAt - days * DAY : -Infinity
    const rows = []
    for (const [key, names] of [['mutual', mutual], ['theirs', theirs]]) {
      for (const name of names) {
        const time = followedAt.get(name)
        if (time != null && time >= since) rows.push({name, key, time})
      }
    }
    const byRelation = (a, b) => order === 'relation' && a.key !== b.key ? (a.key === 'mutual' ? -1 : 1) : 0
    return rows.sort((a, b) => byRelation(a, b) || b.time - a.time || (a.name < b.name ? -1 : 1))
  }

  // 리포트에 쓰는 숫자. 결과 화면과 같아야 하므로 정리하기로 제외한 계정(omitted)을 똑같이 뺀다.
  // 날짜가 없는 파일(HTML)이면 날짜로 계산하는 값은 null이다.
  function summary(result, followedAt, exportedAt, omitted = new Set()) {
    const {mutual, mine, theirs} = result
    const following = mutual.length + mine.length - omitted.size
    const dated = followedAt.size > 0 && exportedAt != null
    let months = null
    if (dated) {
      // 기준일이 속한 달까지 최근 6개월. 해가 바뀌어도 같은 방식으로 센다.
      const end = new Date(exportedAt)
      months = Array.from({length: 6}, (_, i) => {
        const start = new Date(end.getFullYear(), end.getMonth() - 5 + i, 1)
        const next = new Date(start.getFullYear(), start.getMonth() + 1, 1)
        let count = 0
        for (const name of [...mutual, ...theirs]) {
          const time = followedAt.get(name)
          if (time >= start.getTime() && time < next.getTime()) count++
        }
        return {month: start.getMonth() + 1, count}
      })
    }
    return {
      followers: mutual.length + theirs.length, following, mutual: mutual.length,
      mine: mine.length - omitted.size, theirs: theirs.length,
      ratio: following ? Math.round(mutual.length / following * 100) : null,
      recent30: dated ? recent(result, followedAt, exportedAt, {days: 30}).length : null,
      exportedAt, months
    }
  }

  return {normalizeUsername, compare, recent, summary, DAY}
})()
