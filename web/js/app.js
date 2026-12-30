(() => {
  'use strict'
  const byId = id => document.getElementById(id)
  const groups = {
    mine: ['나만 팔로우', '내보낸 파일에서 팔로잉 목록에만 있는 계정'],
    theirs: ['상대만 팔로우', '내보낸 파일에서 팔로워 목록에만 있는 계정'],
    mutual: ['맞팔', '내보낸 파일에서 두 목록에 모두 있는 계정']
  }
  // 최근 팔로워는 팔로워만 다루므로 세 그룹과 따로 둔다. groups를 순회하는 코드가 이 항목을 만나지 않게 한다.
  const recentGroup = ['최근 팔로워', '기준 나를 팔로우한 계정']
  const {DAY} = matpal
  // 목록은 한 번에 PAGE개씩 그린다. 기간과 정렬 버튼은 index.html의 days-*, order-* 버튼과 짝을 이룬다.
  const PAGE = 40, DAY_OPTIONS = [7, 30, 90, 0], ORDERS = ['date', 'relation']
  const day = (month, date) => new Date(2026, month - 1, date, 12).getTime()
  const example = {
    ...matpal.compare({
      followers: ['fl_moon.test01', 'fl_peach.test02', 'fl_pine.test03', 'fl_comet.test04'],
      following: ['fl_peach.test02', 'fl_kit.test05', 'fl_bloom.test06', 'fl_comet.test04']
    }),
    followedAt: new Map([['fl_moon.test01', day(12, 19)], ['fl_peach.test02', day(12, 17)],
      ['fl_pine.test03', day(12, 2)], ['fl_comet.test04', day(10, 30)]]),
    exportedAt: day(12, 21)
  }
  const stats = Array.from(document.querySelectorAll('[data-group]'))
  const format = n => n.toLocaleString('ko-KR') + '명'
  const searchTerm = input => input.value.trim().toLowerCase().replace(/^@/,'')
  const query = byId('query'), rows = byId('rows'), more = byId('more')
  const organize = byId('organize'), organizer = byId('organizer')
  const organizeSearch = byId('organize-search'), organizeRows = byId('organize-rows')
  const organizeList = byId('organize-list')
  const choose = byId('choose'), picker = byId('picker'), drop = byId('drop')
  const message = byId('message'), clear = byId('clear'), demo = byId('demo')
  const guide = byId('guide'), check = byId('count-check')
  const replace = byId('replace'), recent = byId('recent'), resume = byId('resume')
  const erase = byId('erase'), forget = byId('forget'), feedback = byId('feedback')
  // waiting은 추가 파일을 기다리는 중이다. pending은 인원수 확인 전까지 화면에 공개하지 않는다.
  let waiting = [], busy = false, readVersion = 0
  let active = null, last = null, pending = null
  let editing = null
  let matching = [], shown = 0, tracked = false, sequence = 0
  const pageId = Date.now().toString(36) + '-'
  try { window.history.scrollRestoration = 'manual' } catch { /* Embedded viewers may restrict history. */ }

  for (const button of ['how', 'learn', 'check-help']) byId(button).onclick = () => {
    guide.showModal()
    matpal.track?.('guide_open')
  }
  for (const button of ['dismiss', 'done']) byId(button).onclick = () => guide.close()
  guide.addEventListener('click', event => {
    if (event.target !== guide) return
    const box = guide.getBoundingClientRect()
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) guide.close()
  })

  function setMessage(value = '', error = false) {
    message.textContent = value
    message.hidden = !value
    message.classList.toggle('error', error)
    clear.hidden = !waiting.length && !value
    choose.querySelector('span').textContent = waiting.length ? '파일 추가하기' : '파일 선택하기'
    replace.querySelector('span').textContent = waiting.length ? '파일 추가하기'
      : active?.sample ? '내 파일 선택' : '다른 파일 선택'
  }
  function clearSelection() {
    waiting = []
    picker.value = ''
    setMessage()
  }
  clear.onclick = () => { clearSelection(); (active ? replace : choose).focus() }
  choose.onclick = replace.onclick = () => picker.click()
  drop.onclick = event => {
    if (!busy && !event.target.closest('button, input, #feedback')) picker.click()
  }
  picker.onchange = () => loadFiles(Array.from(picker.files))
  document.addEventListener('dragover', event => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
  })
  document.addEventListener('drop', event => {
    if (event.dataTransfer?.files.length) event.preventDefault()
    drop.classList.remove('hover')
  })
  drop.ondragover = event => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    drop.classList.add('hover')
  }
  drop.ondragleave = event => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove('hover')
  }
  drop.ondrop = event => {
    event.preventDefault()
    drop.classList.remove('hover')
    loadFiles(Array.from(event.dataTransfer.files))
  }

  function setBusy(value) {
    busy = value
    for (const control of [choose, clear, demo, replace, resume, forget, organize]) control.disabled = value
    if (busy) drop.setAttribute('aria-busy','true')
    else drop.removeAttribute('aria-busy')
  }
  async function loadFiles(files) {
    if (!files.length || busy || check.open || organizer.open) return
    const version = ++readVersion
    picker.value = ''
    setBusy(true)
    setMessage('내 기기에서 파일을 읽고 있어요…')
    try {
      const parts = await matpal.readFiles(files, waiting)
      if (version !== readVersion) return
      const {missing, lists, followedAt, exportedAt} = matpal.combine(parts)
      if (missing) {
        waiting = parts
        setMessage('파일 ' + parts.length + '개를 읽었어요. ' + missing)
        return
      }
      reviewCounts({...matpal.compare(lists), followedAt, exportedAt})
    } catch (error) {
      if (version !== readVersion) return
      const fallback = '파일을 읽지 못했어요. 인스타그램에서 내려받은 원본 파일을 다시 선택해 주세요.'
      setMessage(/[가-힣]/.test(error.message) ? error.message : fallback, true)
      matpal.track?.('analysis_error')
    } finally {
      if (version === readVersion) {
        setBusy(false)
        if (!message.hidden) message.scrollIntoView?.({block:'nearest'})
      }
    }
  }

  function resultView(data, sample = false) {
    const key = pageId + (sample ? 'demo' : ++sequence)
    return {key, data, sample, omitted:new Set(), group:'mine', term:'', count:PAGE, y:0, days:30, order:'date'}
  }
  function reviewCounts(data) {
    // 파일 이름은 바뀔 수 있으므로 정렬한 세 목록 모두가 예시와 같은지 확인한다.
    const sample = !data.excluded && Object.keys(groups).every(k =>
      data[k].length === example[k].length && data[k].every((name,i) => name === example[k][i]))
    if (sample) return openResult(resultView(example, true))
    // 확인을 취소해도 이전 결과의 검색어와 스크롤 위치가 남아야 한다.
    clearSelection()
    byId('check-followers').textContent = format(data.followers)
    byId('check-following').textContent = format(data.following)
    showExclusion(byId('check-excluded'), data.excluded)
    check.showModal()
    pending = data
  }

  function closeCheck() {
    pending = null
    byId('check-followers').textContent = ''
    byId('check-following').textContent = ''
    showExclusion(byId('check-excluded'), 0)
    check.close()
  }
  function cancelCheck() {
    closeCheck()
    const trigger = active ? replace : choose
    trigger.focus({preventScroll:true})
  }
  byId('check-close').onclick = cancelCheck
  check.oncancel = event => {
    event.preventDefault()
    cancelCheck()
  }
  byId('check-proceed').onclick = () => {
    if (!pending || !check.open) return
    last = resultView(pending)
    openResult(last)
    matpal.track?.('analysis_complete')
  }

  function changePage(view) {
    // 화면을 떠난 뒤에 끝난 파일 읽기는 무시한다.
    readVersion++
    setBusy(false)
    if (guide.open) guide.close()
    if (erase.open) erase.close()
    if (check.open) closeCheck()
    if (organizer.open) closeOrganizer()
    if (byId('report').open) byId('report').close()
    active = view
    byId('start').hidden = !!view
    byId('results').hidden = !view
    demo.hidden = !!view
    const destination = view ? byId('report-status') : drop
    destination.append(feedback)
    clearSelection()
  }

  function showExclusion(label, count) {
    label.hidden = !count
    label.textContent = count ? '삭제 추정 ' + format(count) + ' 제외' : ''
  }

  function showAccountInfo(results) {
    const info = byId('account-info')
    byId('inactive-note').hidden = !results
    info.hidden = !results
    info.open = false
    byId('marker-note').hidden = !results?.excluded
    organize.hidden = byId('organize-tip').hidden = !results?.mine.length
    byId('manual-count').hidden = true
    byId('manual-count').textContent = ''
  }

  // 직접 제외할 수 있는 계정은 팔로잉에만 있다. 미리보기와 적용 후 같은 계산을 쓴다.
  function countsAfter(omitted) {
    const {mine, following} = active.data
    return {mine:mine.length - omitted.size, following:following - omitted.size}
  }

  function renderCounts() {
    const {data, omitted, sample} = active
    const counts = countsAfter(omitted)
    byId('totals').textContent = '팔로워 ' + format(data.followers) + '   ·   팔로잉 ' + format(counts.following)
    for (const button of stats) {
      const key = button.dataset.group
      button.querySelector('b').textContent = key === 'recent' ? (data.followedAt.size ? format(recentRows().length) : '–')
        : format(key === 'mine' ? counts.mine : data[key].length)
    }
    const manual = byId('manual-count')
    manual.hidden = !omitted.size
    manual.textContent = omitted.size ? '직접 제외 ' + format(omitted.size) : ''
    byId('report-note').textContent = sample
      ? '가상 아이디로 만든 예시예요. 내 파일을 넣으면 실제 계정의 프로필을 열 수 있어요.'
      : omitted.size ? '직접 제외한 계정은 정리하기에서 다시 포함할 수 있어요.'
      : '내보낸 파일에 포함된 계정을 기준으로 비교했어요.'
  }

  function openResult(view, fromHistory = false) {
    if (!view) return
    if (!fromHistory) {
      try {
        // 방문 기록에는 화면 키만 남긴다. 아이디와 검색어는 이 탭의 메모리에만 둔다.
        const method = tracked && active ? 'replaceState' : 'pushState'
        window.history[method]({matpal:view.key}, '')
        tracked = true
      } catch {
        tracked = false
      }
    } else tracked = true
    changePage(view)
    query.value = view.term
    byId('sample').hidden = !view.sample
    showAccountInfo(view.sample ? null : view.data)
    renderCounts()
    updateList(view.count)
    byId('result-title').focus({preventScroll:true})
    window.scrollTo(0,view.y)
  }

  function showResumeBox() {
    recent.hidden = !last
  }

  function showHome() {
    if (!active) return
    if (active === last) {
      last.y = Math.max(0,window.scrollY || 0)
      last.term = query.value
      last.count = Math.max(shown,PAGE)
    }
    changePage(null)
    tracked = false
    matching = []
    shown = 0
    query.value = ''
    rows.replaceChildren()
    showAccountInfo(null)
    for (const id of ['totals','announce','list-title','list-info','more']) byId(id).textContent = ''
    for (const button of stats) button.querySelector('b').textContent = ''
    showResumeBox()
    byId('headline').focus({preventScroll:true})
    window.scrollTo(0,0)
  }

  function goHome() {
    if (!active) return
    const goBack = tracked
    showHome()
    if (goBack) {
      try { window.history.back() } catch { /* Home is already visible. */ }
    }
  }
  window.addEventListener('popstate',event=>{
    const key = event.state?.matpal
    const view = key === pageId+'demo' ? resultView(example,true) : last && last.key === key ? last : null
    if (view) openResult(view,true)
    else showHome()
  })

  demo.onclick = () => {
    openResult(resultView(example,true))
    matpal.track?.('demo_open')
  }
  // 리포트는 결과 화면과 같은 숫자를 쓴다. 정리하기로 제외한 계정도 똑같이 빠진다.
  byId('open-report').onclick = () => {
    if (!active || busy) return
    const {data, omitted, sample} = active
    matpal.openReport(matpal.summary(data, data.followedAt, data.exportedAt, omitted), sample)
    // 예시 리포트는 실제 이용과 섞이지 않게 집계하지 않는다.
    if (!sample) matpal.track?.('report_open')
  }
  byId('go-home').onclick = goHome
  document.querySelector('.brand').onclick = event => {
    event.preventDefault()
    if (active) goHome()
    else window.scrollTo(0,0)
  }
  resume.onclick = () => openResult(last)
  forget.onclick = () => erase.showModal()
  byId('cancel-erase').onclick = () => erase.close()
  byId('confirm-erase').onclick = () => {
    last = null
    erase.close()
    showResumeBox()
    choose.focus()
  }

  for (const button of stats) button.onclick = () => {
    query.value = ''
    active.group = button.dataset.group
    updateList()
  }
  query.oninput = () => updateList()

  // 기간과 정렬은 화면마다 따로 기억한다. 예시 화면을 봐도 내 결과의 선택이 바뀌지 않는다.
  function recentRows() {
    const {data, days, order} = active
    return data.followedAt.size ? matpal.recent(data, data.followedAt, data.exportedAt, {days, order}) : []
  }
  const longDate = time => new Date(time).toLocaleDateString('ko-KR', {month:'long', day:'numeric'})
  function followedWhen(time) {
    const ago = Math.floor((active.data.exportedAt - time) / DAY)
    const year = new Date(time).getFullYear()
    const date = year === new Date(active.data.exportedAt).getFullYear() ? longDate(time) : year + '년 ' + longDate(time)
    return ago < 7 ? Math.max(ago, 0) + '일 전 · ' + date : date
  }
  for (const days of DAY_OPTIONS) byId('days-' + days).onclick = () => {
    active.days = days
    renderCounts()
    updateList()
  }
  for (const order of ORDERS) byId('order-' + order).onclick = () => {
    active.order = order
    updateList()
  }

  function updateList(limit = PAGE) {
    if (!active) return
    const {data:results,group} = active
    const term = searchTerm(query)
    const showRecent = group === 'recent' && !term
    const dated = results.followedAt.size > 0
    const [label, description] = group === 'recent' ? recentGroup : groups[group]
    for (const button of stats) {
      button.setAttribute('aria-pressed', String(!term && group === button.dataset.group))
    }
    byId('recent-tools').hidden = !showRecent || !dated
    for (const days of DAY_OPTIONS) byId('days-' + days).setAttribute('aria-pressed', String(active.days === days))
    for (const order of ORDERS) byId('order-' + order).setAttribute('aria-pressed', String(active.order === order))
    matching = []
    if (showRecent) {
      matching = recentRows()
      // 관계순이면 그룹이 시작하는 자리에 제목 줄을 끼워 넣는다. 제목은 인원수에 세지 않는다.
      if (active.order === 'relation') {
        const total = key => matching.filter(row => row.key === key).length
        matching = matching.flatMap((row, i) => i && matching[i - 1].key === row.key ? [row]
          : [{heading:groups[row.key][0] + ' ' + format(total(row.key))}, row])
      }
    } else {
      // 검색은 세 그룹에서만 한다. 최근 팔로워는 맞팔과 상대만에 이미 들어 있다.
      for (const key of term ? Object.keys(groups) : [group]) {
        for (const name of results[key]) {
          if (key === 'mine' && active.omitted.has(name)) continue
          if (!term || name.includes(term)) matching.push({name, key})
        }
      }
    }
    const period = active.days ? '최근 ' + active.days + '일 동안 ' : '전체 기간에 '
    byId('list-title').textContent = term ? '검색 결과 ' + format(matching.length) : label
    byId('list-info').textContent = term ? '세 가지 목록을 모두 검색했어요.'
      : showRecent ? (dated ? longDate(results.exportedAt) + ' ' + description.replace('기준 ', '기준 ' + period) : '팔로우한 날짜가 없는 파일이에요.')
      : description
    byId('announce').textContent = (term ? '검색 결과' : label) + ' ' + format(accountCount(matching))
    byId('empty').hidden = matching.length !== 0
    byId('empty').textContent = term ? '일치하는 아이디가 없어요.'
      : showRecent && !dated ? '팔로우한 날짜는 JSON 형식 파일에만 들어 있어요. 인스타그램에서 JSON 형식으로 내보내면 볼 수 있어요.'
      : showRecent ? '이 기간에 나를 팔로우한 사람이 없어요.'
      : group === 'mine' && active.omitted.size ? '모두 제외했어요. 정리하기에서 다시 포함할 수 있어요.'
      : '이 목록에 해당하는 계정이 없어요.'
    rows.replaceChildren()
    shown = 0
    showNext(limit)
  }

  function element(tag, cls, value) {
    const item = document.createElement(tag)
    item.className = cls
    item.textContent = value
    return item
  }
  function profileLink(name) {
    const link = element('a', 'profile', '')
    link.href = 'https://www.instagram.com/' + name + '/'
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.setAttribute('aria-label', '@' + name + ' 인스타그램 프로필 새 창에서 열기')
    link.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#instagram"/></svg><span>프로필</span>'
    return link
  }
  const accountCount = items => items.filter(item => !item.heading).length
  function showNext(limit = PAGE) {
    const batch = document.createDocumentFragment()
    const end = Math.min(matching.length, shown + limit)
    for (; shown < end; shown++) {
      const {name, key, time, heading} = matching[shown]
      if (heading) {
        batch.append(element('li', 'group-heading', heading))
        continue
      }
      const row = element('li', 'account ' + key, '')
      const id = element('b', 'name', '@' + name)
      if (time != null) id.append(element('small', 'when', followedWhen(time)))
      const status = element('span', 'relation', groups[key][0])
      row.append(id, status)
      if (!active.sample) row.append(profileLink(name))
      batch.append(row)
    }
    rows.append(batch)
    more.hidden = shown >= matching.length
    more.textContent = '더 보기 (' + accountCount(matching.slice(0, shown)).toLocaleString() + ' / ' + accountCount(matching).toLocaleString() + ')'
  }
  more.onclick = () => showNext()

  // 정리 창 안에서만 복사본을 편집한다. 검색을 바꿔도 선택은 유지된다.
  organize.onclick = () => {
    if (!active || active.sample || !active.data.mine.length || busy || editing) return
    // 이전에 제외한 계정을 위에 모아 둔다. 체크할 때는 순서를 바꾸지 않는다.
    const {data, omitted} = active
    const all = omitted.size ? [...omitted, ...data.mine.filter(name => !omitted.has(name))] : data.mine
    editing = {draft:new Set(omitted), all}
    filterOrganizer()
    previewOrganizer()
    organizer.showModal()
    // 검색할 때 계정 수가 줄어도 검색창과 적용 버튼이 움직이지 않게 한다.
    organizeList.style.height = organizeList.offsetHeight + 'px'
  }
  function previewOrganizer() {
    const {draft} = editing
    const counts = countsAfter(draft)
    byId('organize-selected').textContent = '제외할 계정 ' + format(draft.size)
    byId('organize-clear').disabled = !draft.size
    byId('organize-preview').textContent = '나만 팔로우 ' + format(counts.mine) + '\n팔로잉 ' + format(counts.following)
  }
  function filterOrganizer() {
    const term = searchTerm(organizeSearch)
    editing.names = term ? editing.all.filter(name => name.includes(term)) : editing.all
    editing.shown = 0
    organizeRows.replaceChildren()
    organizeList.scrollTop = 0
    byId('organize-empty').hidden = editing.names.length > 0
    showOrganizerRows()
  }
  function showOrganizerRows() {
    const {names, draft, shown} = editing
    const end = Math.min(shown + PAGE, names.length)
    const batch = document.createDocumentFragment()
    for (const name of names.slice(shown, end)) {
      const row = document.createElement('li')
      const label = document.createElement('label')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.checked = draft.has(name)
      box.onchange = () => {
        if (box.checked) draft.add(name)
        else draft.delete(name)
        previewOrganizer()
      }
      label.append(box, element('span','name','@' + name))
      row.append(label, profileLink(name))
      batch.append(row)
    }
    organizeRows.append(batch)
    editing.shown = end
    byId('organize-more').hidden = end === names.length
  }
  organizeSearch.oninput = filterOrganizer
  byId('organize-more').onclick = showOrganizerRows
  byId('organize-clear').onclick = () => {
    editing.draft.clear()
    filterOrganizer()
    previewOrganizer()
  }
  function closeOrganizer() {
    organizer.close()
    editing = null
    organizeSearch.value = ''
    organizeRows.replaceChildren()
    organizeList.style.height = ''
    byId('organize-selected').textContent = ''
    byId('organize-preview').textContent = ''
  }
  byId('organize-cancel').onclick = closeOrganizer
  organizer.oncancel = event => {
    event.preventDefault()
    closeOrganizer()
  }
  byId('organize-apply').onclick = () => {
    active.omitted = editing.draft
    closeOrganizer()
    renderCounts()
    updateList(Math.max(shown,PAGE))
  }
})()
