// 리포트 창과 공유 이미지. 숫자는 compare.js의 summary가 계산하고, 여기서는 보여 주고 그리기만 한다.
(() => {
  'use strict'
  const byId = id => document.getElementById(id)
  const dialog = byId('report')
  const format = n => n.toLocaleString('ko-KR') + '명'
  const fullDate = time => new Date(time).toLocaleDateString('ko-KR', {year:'numeric', month:'long', day:'numeric'})
  let current = null

  function open(data, sample = false) {
    current = {data, sample}
    const {ratio, mutual, mine, followers, following, recent30, months, exportedAt} = data
    byId('report-basis').textContent = (sample ? '예시 데이터 · ' : '') +
      (exportedAt != null ? fullDate(exportedAt) + ' 파일 기준' : '내보낸 파일 기준')
    byId('report-ratio').textContent = ratio == null ? '–' : ratio + '%'
    byId('report-ratio-text').textContent = ratio == null ? ' 팔로우한 사람이 없어요' : '가 나를 맞팔해요'
    byId('report-bar').hidden = ratio == null
    byId('report-bar-mutual').style.flex = String(mutual)
    byId('report-bar-mine').style.flex = String(mine)
    byId('report-mutual').textContent = '맞팔 ' + format(mutual)
    byId('report-mine').textContent = '나만 팔로우 ' + format(mine)
    byId('report-followers').textContent = format(followers)
    byId('report-following').textContent = format(following)
    byId('report-recent').textContent = recent30 == null ? '–' : format(recent30)
    // 결과 화면의 최근 팔로워 타일은 기간을 바꿀 수 있지만 리포트는 늘 30일이다. 같은 이름에 다른 숫자가 보이지 않게 기준을 붙인다.
    byId('report-recent-days').hidden = recent30 == null
    byId('report-months-box').hidden = !months
    byId('report-nodate').hidden = !!months
    const list = byId('report-months')
    list.replaceChildren()
    if (months) {
      const top = Math.max(1, ...months.map(m => m.count))
      for (const {month, count} of months) {
        const item = document.createElement('li')
        const value = document.createElement('span')
        value.textContent = count
        const bar = document.createElement('i')
        bar.style.height = Math.round(count / top * 100) + '%'
        const label = document.createElement('span')
        label.textContent = month + '월'
        item.setAttribute('aria-label', month + '월 ' + format(count))
        item.append(value, bar, label)
        list.append(item)
      }
    }
    dialog.showModal()
    // 사파리는 버튼을 누른 그 순간에만 공유 창을 열어 준다. 이미지를 미리 만들어 두고, 누르면 기다리지 않고 바로 보낸다.
    const state = current
    draw(state).toBlob(blob => { state.blob = blob }, 'image/png')
  }

  // 공유 이미지는 인스타그램 스토리 비율(1080×1920)로 그린다. 다른 사람의 아이디는 넣지 않는다.
  const FONT = '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif'
  function box(ctx, x, y, w, h, r, color) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.fill()
  }
  function text(ctx, value, x, y, size, color, weight = 400, align = 'left') {
    ctx.font = weight + ' ' + size + 'px ' + FONT
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.fillText(value, x, y)
  }
  function draw({data, sample}) {
    const canvas = document.createElement('canvas')
    canvas.width = 1080
    canvas.height = 1920
    const ctx = canvas.getContext('2d')
    const light = '#e9e2ff'
    ctx.fillStyle = '#6840e9'
    ctx.fillRect(0, 0, 1080, 1920)
    text(ctx, '맞팔 리포트', 90, 190, 64, '#fff', 800)
    if (sample) text(ctx, '예시 데이터', 990, 190, 40, light, 600, 'right')
    text(ctx, '나의 맞팔 비율', 90, 400, 48, light, 500)
    text(ctx, data.ratio == null ? '–' : data.ratio + '%', 80, 650, 250, '#fff', 800)
    text(ctx, '내가 팔로우한 ' + format(data.following) + ' 중', 90, 780, 52, '#fff', 600)
    text(ctx, format(data.mutual) + '이 나를 팔로우해요', 90, 856, 52, '#fff', 600)
    box(ctx, 90, 960, 900, 300, 56, '#fff')
    const columns = [['맞팔', data.mutual, '#08726d'], ['나만 팔로우', data.mine, '#6740d8'], ['상대만 팔로우', data.theirs, '#b82760']]
    columns.forEach(([label, value, color], i) => {
      const x = 240 + i * 300
      text(ctx, label, x, 1075, 38, '#565970', 500, 'center')
      text(ctx, value.toLocaleString('ko-KR'), x, 1180, 84, color, 800, 'center')
    })
    if (data.recent30 != null) {
      box(ctx, 90, 1320, 900, 150, 44, '#5a33d8')
      text(ctx, '최근 30일 새 팔로워', 140, 1412, 44, light, 500)
      text(ctx, format(data.recent30), 940, 1416, 60, '#fff', 800, 'right')
    }
    if (data.exportedAt != null) text(ctx, fullDate(data.exportedAt) + ' 기준', 90, 1800, 40, light, 500)
    text(ctx, 'matpal.app', 990, 1800, 46, '#fff', 800, 'right')
    return canvas
  }

  function download(blob, name) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }

  function send(blob) {
    const name = 'matpal-report.png'
    const file = new File([blob], name, {type: 'image/png'})
    // 휴대폰에서는 공유 창으로 사진 앱이나 인스타그램에 바로 보낼 수 있다. 그 밖에는 내려받는다.
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({files: [file]})) {
      // 사용자가 공유 창을 닫은 경우(AbortError)만 그대로 끝낸다. 브라우저가 거절하면 내려받기로 대신한다.
      navigator.share({files: [file]}).catch(error => { if (error.name !== 'AbortError') download(blob, name) })
      return
    }
    download(blob, name)
  }

  function save() {
    if (!current) return
    if (!current.sample) matpal.track?.('report_save')
    if (current.blob) return send(current.blob)
    draw(current).toBlob(blob => { if (blob) send(blob) }, 'image/png')
  }

  byId('report-close').onclick = () => dialog.close()
  byId('report-save').onclick = save
  dialog.addEventListener('close', () => { current = null })
  matpal.openReport = open
})()
