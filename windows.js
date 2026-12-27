'use strict'
;(() => {
  const main = document.getElementById('download-link')
  const box = document.getElementById('windows-transfer')
  const alternate = document.getElementById('github-download')
  if (!main || !box || !alternate || !window.crypto?.subtle || !window.fetch ||
      !window.AbortController || !window.URL?.createObjectURL || main.href !== alternate.href) return
  const {version, size, sha256, parts, blockSize, mirror} = JSON.parse(document.getElementById('windows-file').textContent)
  if (!/^\d+\.\d+\.\d+$/.test(version) || !Number.isSafeInteger(size) || size < 1 || size > 512 * 1024 ** 2 ||
      !Number.isSafeInteger(blockSize) || blockSize <= 0 || !Array.isArray(parts) ||
      parts.length !== Math.ceil(size / blockSize) || ![sha256, ...parts].every(hash => /^[0-9a-f]{64}$/.test(hash))) return
  const detail = box.querySelector('[data-transfer-detail]')
  const message = box.querySelector('[role=status]')
  const meter = box.querySelector('progress')
  const action = box.querySelector('button')
  const link = box.querySelector('a')
  const links = [...document.querySelectorAll('a')].filter(el => el !== alternate && el.href === main.href)
  const filename = '参考收藏-' + version + '-安装向导.exe'
  const folder = new URL('./windows/' + version + '/', document.baseURI)
  if (folder.origin !== window.location.origin) return

  // Only the two public sites can be peers. No arbitrary URLs from the manifest.
  const pages = 'https://refcollect-downloads-6b54fe9d.pages.dev/'
  const github = 'https://wuyujin8886-oss.github.io/RefCollect-Downloads/'
  const routes = [folder]
  if (mirror === pages) {
    const peer = folder.origin === new URL(pages).origin ? github : pages
    routes.push(new URL('windows/' + version + '/', peer))
  }
  const chunkUrl = (n, route = 0) => new URL(parts[n] + '.bin', routes[route]).href
  const cacheName = 'refcollect-download-' + sha256
  const sizeOf = n => Math.min(blockSize, size - n * blockSize)
  const mb = value => (value / (1024 ** 2)).toFixed(1)
  const digest = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(b => b.toString(16).padStart(2, '0')).join('')
  const valid = async (bytes, n) => bytes.byteLength === sizeOf(n) && await digest(bytes) === parts[n]

  const verified = new Map()
  const partials = new Map()
  const pending = new Map()
  const timers = new Set()
  const lanes = routes.map(() => ({speed:0, until:0, active:0}))
  let active = false, paused = false, ready = false, cache, lastText = 0, wakeOnline = false
  let cacheChecked = false, cacheWritable = false
  let rateAt = 0, received = 0, rate = ''
  const counts = map => [...map.values()].reduce((sum, bytes) => sum + bytes.byteLength, 0)
  const kept = () => counts(verified) + counts(partials)
  const tick = () => Date.now()

  function progress(force = false) {
    if (!active || paused) return
    const bytes = kept() + [...pending.values()].reduce((sum, job) => sum + job.offset - job.base, 0)
    meter.value = Math.max(0, Math.min(bytes, size))
    if (!force && tick() - lastText < 200) return
    lastText = tick()
    if (tick() - rateAt >= 1500) {
      const speed = received * 1000 / (tick() - rateAt)
      rate = speed >= 1024 ** 2 ? mb(speed) + ' MB/s' : Math.round(speed/1024) + ' KB/s'
      rateAt = tick()
      received = 0
    }
    if (detail) {
      const running = lanes.filter(lane => lane.active).length
      const mode = routes.length === 1 ? '站内下载' : running > 1 ? '双线路下载' : '自动选线'
      detail.textContent = [mode, rate, '已校验 ' + verified.size + ' / ' + parts.length + ' 段'].filter(Boolean).join(' · ')
    }
    const retrying = [...pending.values()].some(job => job.retry)
    message.textContent = (navigator.onLine === false ? '网络已断开，联网后自动继续' : retrying ? '正在补下载' : '正在下载') +
      ' ' + Math.min(99, Math.floor(100 * meter.value / size)) + '% · ' + mb(meter.value) + ' / ' + mb(size) + ' MB'
  }

  // Use actual installer data to compare routes, without a separate speed-test download.
  function choose(last) {
    if (lanes.length === 1) return 0
    if (last !== undefined) return 1 - last
    const rank = lane => lane.until > tick() ? -1 : lane.speed || (lane.active ? 0 : Infinity)
    const a = rank(lanes[0]), b = rank(lanes[1])
    if (a === b) return lanes[0].active <= lanes[1].active ? 0 : 1
    return a > b ? 0 : 1
  }

  function sample(job, complete = false) {
    const elapsed = tick() - job.start
    const received = job.offset - job.startOffset
    if (!received || (!complete && (received < 65536 || elapsed < 500))) return
    const current = lanes[job.route]
    const speed = received / Math.max(1, elapsed)
    current.speed = complete && current.speed ? (current.speed + speed) / 2 : speed
    if (complete) current.until = 0
    if (lanes.length < 2) return
    // Switch a straggler only once per part and only after the peer has proved useful.
    for (const slow of pending.values()) {
      if (slow.route === job.route || slow.retry || slow.ctrl.signal.aborted) continue
      const age = tick() - slow.start
      const remaining = sizeOf(slow.n) - slow.offset
      if (age < 4500 || remaining < 256 * 1024 || slow.offset - slow.startOffset > speed * age / 4) continue
      if (remaining / Math.max(1, (slow.offset - slow.startOffset) / age) < 6000) continue
      lanes[slow.route].until = tick() + 30000
      slow.ctrl.abort()
    }
  }

  // Completed chunks keep the old cache keys. Partial bytes are never trusted or
  // counted as complete until the entire reconstructed chunk passes its SHA-256.
  const prefixKey = n => chunkUrl(n) + '?partial=1'
  async function restore(n) {
    if (!cache || verified.has(n) || partials.has(n)) return
    try {
      const full = await cache.match(chunkUrl(n))
      if (full) {
        const bytes = new Uint8Array(await full.arrayBuffer())
        if (await valid(bytes, n)) { verified.set(n, bytes); return }
        await cache.delete(chunkUrl(n))
      }
      const part = await cache.match(prefixKey(n))
      if (part) {
        const bytes = new Uint8Array(await part.arrayBuffer())
        if (bytes.length && bytes.length < sizeOf(n)) partials.set(n, bytes)
      }
    } catch { /* Browser storage is optional. */ }
  }
  async function store(key, bytes) {
    if (!cacheWritable) return
    try { await cache.put(key, new Response(bytes)) }
    catch { cacheWritable = false }
  }

  async function transfer(n, route, retry) {
    const prefix = partials.get(n)
    const base = prefix?.length || 0
    const ctrl = new AbortController()
    const job = {n, route, ctrl, retry, base, offset:base, startOffset:base, start:tick()}
    const bytes = new Uint8Array(sizeOf(n))
    if (prefix) bytes.set(prefix)
    lanes[route].active++
    pending.set(n, job)
    let timer, reader, discard = false, checkpoint = base, checkpointTime = tick()
    const arm = ms => { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), ms) }
    try {
      const fragment = 256 * 1024
      const lane = lanes[route]
      const separateFiles = mirror === pages && routes[route].origin === new URL(pages).origin
      while (job.offset < bytes.length) {
        if (ctrl.signal.aborted || paused) throw Error('已暂停')
        // Short reads on slow links. Pages may return 200 for Range, so it also
        // has byte-identical 256 KiB files. A fast connection keeps full requests.
        const offset = job.offset
        const slow = !lane.speed || lane.speed < 256 // bytes per millisecond
        const file = separateFiles && blockSize > fragment && (slow || offset > 0)
        const from = file ? Math.floor(offset / fragment) * fragment : offset
        let end = file || (slow && !lane.noRange) ? Math.min(bytes.length, from + fragment) : bytes.length
        const url = file ? new URL(parts[n] + '-' + from / fragment + '.bin', routes[route]).href : chunkUrl(n, route)
        const range = !file && !lane.noRange && (from || end < bytes.length)
        const headers = range ? {Range:'bytes=' + from + '-' + (end < bytes.length ? end - 1 : '')} : {}
        arm(routes.length === 2 && !retry ? 12000 : 30000)
        const response = await fetch(url, {
          signal:ctrl.signal, credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
          cache:retry || range ? 'reload' : 'default', headers
        })
        if (!response.ok || !response.body) {
          if (response.status === 416) { discard = true; lane.noRange = true }
          await response.body?.cancel().catch(() => {})
          throw Error('下载请求失败')
        }
        reader = response.body.getReader()
        if (response.status === 206) {
          // GitHub Pages does not expose Content-Range to other origins. Validate
          // the returned length in all cases, then the full part hash before use.
          const bounds = response.headers.get('Content-Range')
          if (!range || (bounds && bounds !== 'bytes ' + from + '-' + (end - 1) + '/' + bytes.length)) {
            discard = true
            throw Error('文件范围不符')
          }
        } else if (response.status === 200) {
          if (file) job.offset = from
          else {
            if (range) lane.noRange = true
            job.startOffset = job.offset = 0
            end = bytes.length
          }
        } else throw Error('下载请求失败')
        arm(30000)
        for (;;) {
          const {done, value} = await reader.read()
          if (done) break
          if (paused || ctrl.signal.aborted) throw Error('已暂停')
          if (job.offset + value.length > end) { discard = true; throw Error('文件长度不符') }
          arm(30000)
          bytes.set(value, job.offset)
          job.offset += value.length
          received += value.length
          sample(job)
          progress()
          if (job.offset - checkpoint >= fragment && tick() - checkpointTime >= 3000 && job.offset < bytes.length) {
            checkpoint = job.offset
            checkpointTime = tick()
            await store(prefixKey(n),bytes.slice(0,checkpoint))
          }
        }
        clearTimeout(timer)
        reader.releaseLock()
        reader = undefined
        if (job.offset !== end) throw Error('分段未传完')
      }
      if (!await valid(bytes,n)) { discard = true; throw Error('文件校验失败') }
      sample(job,true)
      partials.delete(n)
      pending.delete(n)
      verified.set(n, bytes)
      progress(true)
      await store(chunkUrl(n), bytes)
      if (cache && checkpoint) await cache.delete(prefixKey(n)).catch(() => {})
    } catch (error) {
      if (discard) {
        partials.delete(n)
        if (cache) await cache.delete(prefixKey(n)).catch(() => {})
      } else if (job.offset > base && job.offset < bytes.length) {
        const prefix = bytes.slice(0,job.offset)
        partials.set(n,prefix)
        await store(prefixKey(n),prefix)
      }
      throw error
    } finally {
      clearTimeout(timer)
      if (reader) { void reader.cancel().catch(() => {}); reader.releaseLock() }
      pending.delete(n)
      lanes[route].active--
    }
  }

  function wake() {
    for (const resume of timers) resume()
  }
  function wait(ms) {
    return new Promise(resolve => {
      const resume = () => { clearTimeout(timer); timers.delete(resume); resolve() }
      const timer = setTimeout(resume, ms)
      timers.add(resume)
    })
  }
  function cancelRequests() {
    for (const job of pending.values()) job.ctrl.abort()
    wake()
  }
  async function collect() {
    const queue = parts.map((_,n) => n).filter(n => !verified.has(n))
    const last = new Map()
    let failure = ''
    let strikes = 0
    // A failure is local to one part. Other workers continue and finish good parts;
    // failed indices return at the back of the queue, with bounded backoff.
    async function worker() {
      while (!paused && navigator.onLine !== false && queue.length) {
        const n = queue.shift()
        const previous = last.get(n)
        if (!previous) {
          await restore(n)
          if (paused || navigator.onLine === false) return
          if (verified.has(n)) { progress(); continue }
        }
        if (previous && previous.next > tick()) {
          const fresh = queue.findIndex(i => !last.has(i) || last.get(i).next <= tick())
          if (fresh >= 0) {
            queue.push(n)
            queue.unshift(queue.splice(fresh, 1)[0])
            continue
          }
          await wait(previous.next - tick())
          if (paused || navigator.onLine === false) return
        }
        const route = choose(previous?.route)
        try {
          await transfer(n, route, !!previous)
          strikes = 0
        } catch (error) {
          if (paused || navigator.onLine === false) return
          const attempts = (previous?.attempts || 0) + 1
          failure = error.message
          lanes[route].until = tick() + 30000
          const backoff = attempts === 1 && lanes.length > 1 ? 0 : Math.min(30000, 600 * 2 ** (attempts - 1))
          last.set(n, {route, attempts, next:tick() + backoff})
          if (attempts < 8) queue.push(n)
          progress(true)
          // Avoid a tight request loop on an unavailable network reporting "online".
          if (++strikes >= 4) await wait(Math.min(15000, strikes * 500))
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(5,queue.length)},worker))
    return failure
  }

  async function start() {
    if (active) return
    if (ready) { link.click(); return }
    rateAt = tick()
    received = 0
    rate = ''
    active = true
    paused = false
    box.hidden = false
    meter.hidden = false
    meter.max = size
    action.hidden = action.disabled = false
    action.textContent = '暂停'
    let failed = '', reset = false
    try {
      if (!cacheChecked) {
        cacheChecked = true
        try { cache = await window.caches.open(cacheName); cacheWritable = true } catch { /* memory only */ }
      }
      for (;;) {
        wakeOnline = false
        progress(true)
        failed = await collect()
        if (paused) return
        if (verified.size === parts.length) break
        if (navigator.onLine !== false && !wakeOnline) return
        while (navigator.onLine === false && !paused) await wait(60000)
        if (paused) return
      }
      action.disabled = true
      message.textContent = '正在核对完整安装包…'
      const bytes = new Uint8Array(size)
      for (let i = 0; i < parts.length; i++) bytes.set(verified.get(i), i * blockSize)
      if (await digest(bytes) !== sha256) throw Error('整包校验失败')
      link.href = URL.createObjectURL(new Blob([bytes], {type:'application/octet-stream'}))
      link.download = filename
      ready = true
      verified.clear()
      meter.hidden = action.hidden = true
      link.hidden = false
      message.textContent = '校验通过。若未弹出下载，请点「保存安装包」。'
      link.click()
      if (cache) window.caches.delete(cacheName).catch(() => {})
    } catch {
      reset = true
      verified.clear()
      partials.clear()
      if (cache) { await window.caches.delete(cacheName).catch(() => {}); cache = undefined; cacheChecked = false }
    } finally {
      active = false
      if (detail) detail.textContent = ready ? '' : cacheWritable ? '可在此浏览器继续下载' : '请保留页面，避免丢失进度'
      if (!ready) {
        action.textContent = reset ? '重新下载' : '继续下载'
        action.disabled = false
        meter.value = kept()
        const saved = '已保留 ' + mb(meter.value) + ' MB'
        message.textContent = reset ? '安装包未通过检查，未保存。请重试或换用 GitHub。'
          : paused ? '已暂停 · ' + saved
          : (failed === '文件校验失败' ? '内容校验未通过' : '网络不稳定，请点继续下载') + ' · ' + saved
      }
    }
  }
  action.addEventListener('click', () => {
    if (!active) return void start()
    paused = true
    action.disabled = true
    cancelRequests()
  })
  window.addEventListener('offline', () => {
    if (active && !paused && !ready) { progress(true); cancelRequests() }
  })
  window.addEventListener('online', () => {
    if (active && !paused && !ready) { wakeOnline = true; wake() }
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
