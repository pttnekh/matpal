// 배포 설정이 있고 사용자가 동의한 경우에만 Google 태그를 불러온다.
(() => {
  'use strict'
  const id = document.querySelector('meta[name="ga4-measurement-id"]')?.content
  if (!id || !/^G-[A-Z0-9]+$/.test(id) || location.protocol !== 'https:') return
  if (['localhost','127.0.0.1','[::1]'].includes(location.hostname)) return

  const byId = name => document.getElementById(name)
  const panel = byId('analytics-choice')
  const settings = byId('analytics-settings')
  const key = 'matpal.analytics.' + id
  const allowed = new Set(['guide_open','demo_open','analysis_complete','analysis_error','report_open','report_save'])
  let enabled = false
  let loaded = false

  // 어느 사이트에서 왔는지만 남긴다. 이전 페이지의 경로와 검색어는 버리고, 웹 주소가 아니거나 이 사이트면 보내지 않는다.
  function cameFrom() {
    try {
      const {protocol, origin} = new URL(document.referrer)
      return /^https?:$/.test(protocol) && origin !== location.origin ? origin + '/' : ''
    } catch { return '' }
  }

  function gtag() { window.dataLayer.push(arguments) }
  function start() {
    window.dataLayer = window.dataLayer || []
    gtag('consent','default',{
      analytics_storage:'granted', ad_storage:'denied',
      ad_user_data:'denied', ad_personalization:'denied'
    })
    gtag('js',new Date())
    // 검색어와 주소의 쿼리·해시는 측정에 넣지 않는다. 이전 페이지는 도메인만 보낸다.
    gtag('config',id,{
      send_page_view:false, page_location:new URL('.',location.href).href,
      page_title:'맞팔 리포트', page_referrer:cameFrom(),
      allow_google_signals:false, allow_ad_personalization_signals:false
    })
    gtag('event','page_view')
    const tag = document.createElement('script')
    tag.async = true
    tag.referrerPolicy = 'no-referrer'
    tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + id
    tag.onerror = () => { enabled = false }
    document.head.append(tag)
    loaded = true
  }

  // 이벤트 이름만 허용한다. 업로드한 파일, 계정 정보, 오류 메시지를 받지 않는다.
  matpal.track = name => {
    if (!enabled || !allowed.has(name)) return
    try { gtag('event',name) } catch { /* 통계 장애가 분석을 막지 않도록 한다. */ }
  }

  function apply(choice) {
    const decided = choice === 'yes' || choice === 'no'
    panel.hidden = decided
    settings.hidden = !decided
    enabled = choice === 'yes'
    settings.textContent = '이용 통계 설정 · ' + (enabled ? '동의함' : '거절함')
    window['ga-disable-' + id] = !enabled
    if (enabled && !loaded) {
      try { start() } catch { enabled = false }
    }
  }
  function choose(choice) {
    try { localStorage.setItem(key,choice) } catch { /* 이 탭에서만 반영한다. */ }
    apply(choice)
    settings.focus({preventScroll:true})
  }
  byId('analytics-allow').onclick = () => choose('yes')
  byId('analytics-deny').onclick = () => choose('no')
  settings.onclick = () => {
    panel.hidden = false
    settings.hidden = true
    byId('analytics-deny').focus()
  }
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(event.newValue)
  })
  let choice = null
  try { choice = localStorage.getItem(key) } catch { /* 선택하기 전에는 수집하지 않는다. */ }
  apply(choice)
})()
