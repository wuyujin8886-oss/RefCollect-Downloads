'use strict'
;(() => {
  // No network traffic for Windows until someone chooses the Windows installer.
  const main = document.getElementById('download-link')
  const box = document.getElementById('windows-transfer')
  const alternate = document.getElementById('github-download')
  if (!main || !box || !alternate || !window.crypto?.subtle || !window.fetch ||
      !window.AbortController || !window.URL?.createObjectURL || main.href !== alternate.href) return
  const {version, size, sha256, parts, blockSize} = JSON.parse(document.getElementById('windows-file').textContent)
  if (!/^\d+\.\d+\.\d+$/.test(version) || !Number.isSafeInteger(size) || size < 1 || size > 512 * 1024 ** 2 ||
      !Number.isSafeInteger(blockSize) || blockSize <= 0 || !Array.isArray(parts) ||
      parts.length !== Math.ceil(size / blockSize) || ![sha256, ...parts].every(hash => /^[0-9a-f]{64}$/.test(hash))) return
  const message = box.querySelector('[role=status]')
  const meter = box.querySelector('progress')
  const action = box.querySelector('button')
  const link = box.querySelector('a')
  const links = [...document.querySelectorAll('a')].filter(el => el !== alternate && el.href === main.href)
  const filename = '参考收藏-' + version + '-安装向导.exe'
  const folder = new URL('./windows/' + version + '/', document.baseURI)
  if (folder.origin !== window.location.origin) return
  const cacheName = 'refcollect-download-' + sha256
  const chunkUrl = n => new URL(parts[n] + '.bin', folder).href
  const digest = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(b => b.toString(16).padStart(2, '0')).join('')
  const verified = new Map()
  const inFlight = new Map()
  const sizeOf = n => Math.min(blockSize, size - n * blockSize)
  const mb = value => (value / (1024 ** 2)).toFixed(1)
  let active = false, paused = false, ready = false, cache, cachedOnce = false
  let resumeOnReconnect = false
  const controllers = new Set()
  function progress() {
    if (!active || paused) return
    const bytes = [...verified.values()].reduce((total, part) => total + part.byteLength, 0) +
      [...inFlight.values()].reduce((a, b) => a + b, 0)
    meter.value = Math.min(bytes, size)
    message.textContent = '正在下载 ' + Math.min(99, Math.floor(100 * bytes / size)) + '% · ' + mb(bytes) + ' / ' + mb(size) + ' MB'
  }
  async function valid(bytes, n) {
    return bytes.byteLength === sizeOf(n) && await digest(bytes) === parts[n]
  }
  async function loadPart(n, retry) {
    const controller = new AbortController()
    controllers.add(controller)
    let timer
    const tick = () => {
      clearTimeout(timer)
      timer = setTimeout(() => controller.abort(), 45000)
    }
    try {
      tick()
      const response = await fetch(chunkUrl(n), {
        signal: controller.signal, credentials: 'omit', redirect: 'error', cache: retry ? 'reload' : 'default'
      })
      if (!response.ok || !response.body) throw Error('下载请求失败')
      const reader = response.body.getReader()
      const bytes = new Uint8Array(sizeOf(n))
      let offset = 0
      for (;;) {
        const {done, value} = await reader.read()
        if (done) break
        if (paused || offset + value.length > bytes.length) {
          await reader.cancel()
          throw Error('文件长度不符')
        }
        tick()
        bytes.set(value, offset)
        offset += value.length
        inFlight.set(n, offset)
        progress()
      }
      if (offset !== bytes.length || !await valid(bytes, n)) throw Error('文件校验失败')
      return bytes
    } finally {
      clearTimeout(timer)
      controllers.delete(controller)
      inFlight.delete(n)
    }
  }
  async function part(n) {
    if (verified.has(n)) return
    if (cache) {
      try {
        const saved = await cache.match(chunkUrl(n))
        if (saved) {
          const bytes = new Uint8Array(await saved.arrayBuffer())
          if (await valid(bytes, n)) { verified.set(n, bytes); progress(); return }
        }
      } catch { /* An unavailable cache must not block an ordinary download. */ }
    }
    for (let attempt = 0; attempt < 3 && !paused; attempt++) {
      try {
        const bytes = await loadPart(n, attempt > 0)
        verified.set(n, bytes)
        progress()
        if (cache) await cache.put(chunkUrl(n), new Response(bytes)).catch(() => {})
        return
      } catch (error) {
        if (paused) return
        if (attempt === 2) throw error
        await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 800))
      }
    }
  }
  function stop() {
    paused = true
    for (const ctrl of controllers) ctrl.abort()
    action.disabled = true
  }
  function save() { link.click() }
  async function start() {
    if (active) return
    if (ready) { save(); return }
    active = true
    paused = false
    resumeOnReconnect = false
    box.hidden = false
    meter.hidden = false
    meter.max = size
    action.hidden = false
    action.disabled = false
    action.textContent = '暂停'
    progress()
    let failure = ''
    let reset = false
    try {
      if (!cachedOnce) {
        cachedOnce = true
        try { cache = await window.caches.open(cacheName) } catch { /* memory only */ }
      }
      let next = 0
      const worker = async () => {
        while (!paused && next < parts.length) {
          try { await part(next++) }
          catch (error) { failure = error.message; stop() }
        }
      }
      await Promise.all(Array.from({length: Math.min(parts.length, 4)}, worker))
      if (paused) return
      action.disabled = true
      message.textContent = '正在核对完整安装包…'
      const bytes = new Uint8Array(size)
      for (let i = 0; i < parts.length; i++) bytes.set(verified.get(i), i * blockSize)
      if (await digest(bytes) !== sha256) throw Error('整包校验失败')
      link.href = URL.createObjectURL(new Blob([bytes], {type:'application/octet-stream'}))
      link.download = filename
      ready = true
      verified.clear()
      meter.hidden = true
      action.hidden = true
      link.hidden = false
      message.textContent = '校验通过。若未弹出下载，请点「保存安装包」。'
      save()
      if (cache) window.caches.delete(cacheName).catch(() => {})
    } catch (error) {
      failure = error.message || '校验失败'
      reset = true
      verified.clear()
    } finally {
      active = false
      if (!ready) {
        resumeOnReconnect = !!failure && !reset && !navigator.onLine
        action.textContent = reset ? '重新下载' : '继续下载'
        action.disabled = false
        meter.value = [...verified.values()].reduce((total, part) => total + part.byteLength, 0)
        const saved = '已保留 ' + mb(meter.value) + ' MB'
        if (reset) message.textContent = '安装包未通过检查，未保存。请重试或换用 GitHub。'
        else if (!failure) message.textContent = '已暂停 · ' + saved
        else message.textContent = (failure === '文件校验失败' ? '校验失败，已拦截损坏的内容' : '下载中断') + ' · ' + saved
      }
    }
  }
  action.addEventListener('click', () => active ? stop() : start())
  window.addEventListener('online', () => {
    if (resumeOnReconnect) void start()
  })
  alternate.hidden = false
  for (const button of links) {
    button.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button) return
      event.preventDefault()
      void start()
      if (!ready) box.scrollIntoView({block: 'nearest'})
    })
  }
})()
