// 배포 작업의 임시 파일에만 공개 측정 ID를 넣는다. 원본은 항상 빈 값으로 유지한다.
const fs = require('node:fs')
const path = require('node:path')

function configure(html, value) {
  const id = (value || '').trim()
  if (!id) return html
  if (!/^G-[A-Z0-9]+$/.test(id)) throw Error('GA4_MEASUREMENT_ID에 G-로 시작하는 웹 측정 ID를 입력하세요.')
  const slot = '<meta name="ga4-measurement-id" content="">'
  if (!html.includes(slot)) throw Error('측정 ID를 설정할 meta 태그가 없습니다.')
  return html.replace(slot, '<meta name="ga4-measurement-id" content="' + id + '">')
}

if (require.main === module) {
  const file = path.resolve(__dirname,'../web/index.html')
  const page = fs.readFileSync(file,'utf8')
  fs.writeFileSync(file, configure(page,process.env.GA4_MEASUREMENT_ID))
}
module.exports = {configure}
