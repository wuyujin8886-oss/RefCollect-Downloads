'use strict'
;(() => {
  const $ = selector => document.querySelector(selector)
  const all = selector => Array.from(document.querySelectorAll(selector))
  const element = (tag, text, cls) => {
    const el = document.createElement(tag)
    if (text) el.textContent = text
    if (cls) el.className = cls
    return el
  }
  const mobileAndroid = /Android/i.test(navigator.userAgent)
  const appleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const pc = $('#download-link')
  if (mobileAndroid || appleMobile) {
    $('.pc-detail').hidden = true
    const onPhone = $('.phone-detail')
    if (mobileAndroid) {
      onPhone.hidden = false
      const apk = $('.android-package')
      if (apk) {
        const btn = apk.cloneNode(true)
        btn.id = 'phone-install'
        pc.replaceWith(btn)
      } else {
        pc.href = '#mobile'
        pc.removeAttribute('download')
        pc.textContent = '安卓快收'
      }
      onPhone.append('安卓试用版 0.1.10 · ',element('a','配对与发送'))
      onPhone.querySelector('a').href = '#android-how'
    } else {
      document.documentElement.classList.add('ios')
      const trial = $('.trial')
      trial.classList.add('primary')
      const link = element('a','微信转发教程','button')
      link.href = '#wechat'
      pc.remove()
      trial.after(link)
    }
  }

  // Anchors work without JavaScript. With JS the same sections become an accessible tab set.
  const panels = all('.feature')
  const tabs = all('#topics a')
  $('#topics').setAttribute('role','tablist')
  const choose = i => {
    panels.forEach((panel,j)=>{
      panel.hidden = j !== i
      tabs[j].setAttribute('aria-selected',String(j===i))
      tabs[j].tabIndex = j===i ? 0 : -1
    })
  }
  const followHash = () => {
    const id = location.hash.slice(1)
    const index = panels.findIndex(p=>p.id === id)
    if (index >= 0) {
      choose(index)
      $('#features').scrollIntoView({block:'start'})
    }
    const target = document.getElementById(id)
    if (target?.tagName==='DETAILS') target.open = true
    if (id==='mobile' && appleMobile) $('#mobile').scrollIntoView({block:'start'})
  }
  tabs.forEach((tab,i)=>{
    tab.setAttribute('role','tab')
    tab.setAttribute('aria-controls',panels[i].id)
    panels[i].setAttribute('role','tabpanel')
    panels[i].setAttribute('aria-labelledby',tab.id)
    panels[i].tabIndex = 0
    tab.addEventListener('click',e=>{
      if (e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return
      e.preventDefault()
      choose(i)
      history.replaceState(null,'','#'+panels[i].id)
    })
    tab.addEventListener('keydown',e=>{
      const next = {ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:tabs.length-1,' ':i}[e.key]
      if (next === undefined) return
      e.preventDefault()
      const which = (next + tabs.length) % tabs.length
      tabs[which].focus()
      tabs[which].click()
    })
  })
  choose(0)
  window.addEventListener('hashchange',followHash)
  followHash()

  // Always return to the screenshot that opened the viewer.
  const shots=all('a[data-photo]')
  const dialog=$('#lightbox'),stage=$('#stage'),actual=$('#actual')
  const photo=new Image()
  let current=0
  const reset = () => {
    stage.classList.remove('actual')
    actual.textContent='原始尺寸'
    actual.setAttribute('aria-pressed','false')
    stage.scrollTop=stage.scrollLeft=0
  }
  const show = index=>{
    current=(index+shots.length)%shots.length
    const shot=shots[current]
    reset()
    if (!photo.isConnected) stage.append(photo)
    photo.src=shot.href
    photo.alt=shot.querySelector('img')?.alt || shot.dataset.photo
    $('#photo-title').textContent=shot.dataset.photo
    $('#image-count').textContent=(current+1)+' / '+shots.length
  }
  shots.forEach((shot,i)=>shot.addEventListener('click',e=>{
    if (!dialog.showModal || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    show(i)
    dialog.showModal()
  }))
  const toggle=()=>{
    if (stage.classList.contains('actual')) return reset()
    stage.classList.add('actual')
    actual.setAttribute('aria-pressed','true')
    actual.textContent='适应屏幕'
  }
  photo.addEventListener('click',toggle)
  actual.addEventListener('click',toggle)
  $('#dismiss').addEventListener('click',()=>dialog.close())
  all('[data-turn]').forEach(btn=>btn.addEventListener('click',()=>show(current+Number(btn.dataset.turn))))
  dialog.addEventListener('keydown',e=>{
    if (stage.classList.contains('actual') || !['ArrowRight','ArrowLeft'].includes(e.key)) return
    e.preventDefault()
    show(current+(e.key==='ArrowRight'?1:-1))
  })

  let timer
  async function copy(text,what) {
    try {
      await navigator.clipboard.writeText(text)
      const notice=$('#notice')
      clearTimeout(timer)
      notice.hidden=false
      notice.textContent='已复制'+what
      timer=setTimeout(()=>{notice.hidden=true},2500)
    } catch { window.prompt('请手动复制'+what,text) }
  }
  $('#copy-link').hidden=false
  $('#copy-link').addEventListener('click',()=>copy(new URL('./',location.href).href,'下载页链接'))

  const mb = bytes => (bytes / 1048576).toFixed(1)+' MB'
  const valid=item=>item && /^\d+\.\d+\.\d+$/.test(item.version) && item.url==='/downloads/RefCollect-'+item.version+'-setup.exe' &&
    Number.isSafeInteger(item.size) && item.size>0 && /^[a-f0-9]{64}$/.test(item.sha256) && /^\d{4}-\d{2}-\d{2}$/.test(item.publishedAt) &&
    Array.isArray(item.notes) && item.notes.length && item.notes.every(line=>typeof line==='string')
  function groupNotes(notes) {
    const groups = new Map()
    for(const line of notes){
      const prefix = line.match(/^(?:【([^】]{1,16})】|\[([^\]]{1,16})\])\s*(.+)$/)
      const name = prefix ? (prefix[1] || prefix[2]) :
        /^(优化|修复|改进|解决)/.test(line) ? '优化与修复' :
        /画布|吸色|PDF|标注|分区/.test(line) ? '画布' :
        /分类|合集|素材墙|标签|筛选|搜索/.test(line) ? '分类与合集' :
        /插件|链接|采集|安卓|微信|收件/.test(line) ? '采集与收件' : '其他功能'
      if (!groups.has(name)) groups.set(name,[])
      groups.get(name).push(prefix ? prefix[3] : line)
    }
    const section = element('div','','release-notes')
    for (const [name,lines] of groups){
      const box=element('div'), rows=element('ol')
      lines.forEach(line=>rows.append(element('li',line)))
      box.append(element('h4',name),rows)
      section.append(box)
    }
    return section
  }

  const known=all('#releases [data-version-id]')
  const sampleIcon=$('#guide .icon')
  function renderRelease(entry,latest) {
    const card=element('details','','release')
    const bar=element('summary'),heading=element('span','Windows '+entry.version)
    if (entry.version === latest) {card.open=true;heading.append(' ',element('b','最新版'))}
    const date=element('time',entry.publishedAt)
    date.dateTime=entry.publishedAt
    bar.append(heading,date)
    // Curated groups only apply to their matching released file.
    const curated=known.find(row=>row.dataset.versionId===entry.version && row.dataset.integrity===entry.sha256)
    const versionOnly=entry.notes.length===1 && entry.notes[0]==='v'+entry.version
    const groups=versionOnly ? null : curated?.querySelector('.release-notes')?.cloneNode(true) || groupNotes(entry.notes)
    const link=element('a','下载 v'+entry.version+' · '+mb(entry.size),'text-link')
    link.href=entry.url
    link.download=''
    link.append(sampleIcon.cloneNode(true))
    const checksum=element('details','','checksum'),copyButton=element('button','复制校验值')
    copyButton.type='button'
    copyButton.addEventListener('click',()=>copy(entry.sha256,'校验值'))
    checksum.append(element('summary','SHA-256 校验值'),element('code',entry.sha256),copyButton)
    const actions=element('div','','release-actions')
    actions.append(link,checksum)
    card.append(bar)
    if (groups) card.append(groups)
    card.append(actions)
    return card
  }
  async function refresh() {
    const error=$('#release-status')
    error.hidden=true
    const abort = new AbortController()
    const timeout=setTimeout(()=>abort.abort(),12000)
    try {
      const res=await fetch('/downloads/releases.json',{signal:abort.signal,cache:'no-store',credentials:'omit',redirect:'error'})
      if(!res.ok)throw Error()
      const data=await res.json()
      if(!Array.isArray(data.releases)||!data.releases.every(valid))throw Error()
      const latest=data.releases.find(r=>r.version===data.latest)
      if(!latest)throw Error()
      const others=data.releases.filter(r=>r!==latest).sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)||b.version.localeCompare(a.version,'en',{numeric:true}))
      $('#releases').replaceChildren(...[latest,...others].map(r=>renderRelease(r,data.latest)))
      $('[data-version]').textContent='v'+data.latest
      $('#package-size').textContent=' · '+mb(latest.size)
    } catch {
      const retry=element('button','重试')
      retry.type='button'
      retry.addEventListener('click',refresh)
      error.replaceChildren('暂时无法更新版本记录，以下为随网页保存的版本。',retry)
      error.hidden=false
    } finally {clearTimeout(timeout)}
  }
  if (!document.documentElement.hasAttribute('data-static-downloads')) refresh()
})()
