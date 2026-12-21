const BASEURL = "https://tags.feederbox.cc"

let rows = []
let fuse
let dayLimit = 30

const searchbox = document.getElementById("search")

const altBaseRe = / \(\d\)(?=\.[^.]+$)/

const fuseConfig = {
  keys: ["path", "tagName", "kind"],
  threshold: 0.4,
  shouldSort: true,
  findAllMatches: true,
  minMatchCharLength: 2,
}

function debounce(f, interval) {
  let timer = null
  return (...args) => {
    clearTimeout(timer)
    return new Promise((resolve) => {
      timer = setTimeout(() => resolve(f(...args)), interval)
    })
  }
}

function fileKind(path) {
  if (path.startsWith("alt/")) return "alt"
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase()
  if (ext === "webm") return "vid"
  if (ext === "webp" || ext === "svg") return "img"
  return "other"
}

function basename(path) {
  const i = path.lastIndexOf("/")
  return i === -1 ? path : path.slice(i + 1)
}

function buildFileToTag(tags) {
  const map = new Map()
  for (const [name, t] of Object.entries(tags)) {
    const row = { tagName: name, stashID: t.stashID }
    if (t.img) map.set(t.img, row)
    if (t.vid) map.set(t.vid, row)
  }
  return map
}

function resolveTag(path, fileToTag) {
  const base = basename(path)
  if (fileToTag.has(base)) return fileToTag.get(base)
  if (path.startsWith("alt/")) {
    const stripped = base.replace(altBaseRe, "")
    if (fileToTag.has(stripped)) return fileToTag.get(stripped)
    const noExt = stripped.replace(/\.[^.]+$/, "")
    for (const [file, tag] of fileToTag) {
      if (file.replace(/\.[^.]+$/, "") === noExt) return tag
    }
  }
  return { tagName: "", stashID: "" }
}

function enrichMtimes(mtimes, fileToTag) {
  return mtimes.map(({ path, mtime }) => {
    const time = new Date(mtime)
    const tag = resolveTag(path, fileToTag)
    return {
      path,
      mtime,
      time,
      kind: fileKind(path),
      tagName: tag.tagName,
      stashID: tag.stashID,
    }
  })
}

function withinDays(time, days) {
  if (!days || !time) return true
  return time.getTime() >= Date.now() - days * 864e5
}

function mediaUrl(path) {
  const encoded = path.split("/").map(encodeURIComponent).join("/")
  return `${BASEURL}/media/original/${encoded}`
}

function dayKey(time) {
  const p = (n) => String(n).padStart(2, "0")
  return `${time.getFullYear()}-${p(time.getMonth() + 1)}-${p(time.getDate())}`
}

function formatDay(time) {
  return time.toLocaleDateString()
}

function formatTime(time) {
  return time.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  })
}

const showTable = (list) => {
  const body = document.getElementById("history-body")
  body.replaceChildren()
  let lastDay = ""
  let dayBand = -1
  for (const row of list) {
    const tr = document.createElement("tr")
    const day = dayKey(row.time)
    if (day !== lastDay) {
      lastDay = day
      dayBand = (dayBand + 1) % 4
    }
    tr.className = `day-${dayBand}`

    const timeTd = document.createElement("td")
    timeTd.className = "time"
    timeTd.textContent = formatTime(row.time)

    const tagTd = document.createElement("td")
    tagTd.className = "tag"
    if (row.tagName && row.stashID) {
      const a = document.createElement("a")
      a.href = `https://stashdb.org/tags/${row.stashID}`
      a.textContent = row.tagName
      tagTd.appendChild(a)
    } else {
      tagTd.textContent = row.tagName || "-"
    }

    const kindTd = document.createElement("td")
    kindTd.textContent = row.kind
    kindTd.className = `kind-${row.kind}`

    const pathTd = document.createElement("td")
    pathTd.className = "path"
    const pathLink = document.createElement("a")
    pathLink.href = mediaUrl(row.path)
    pathLink.textContent = row.path
    pathTd.appendChild(pathLink)

    tr.append(timeTd, tagTd, kindTd, pathTd)
    body.appendChild(tr)
  }
  document.getElementById("shown").textContent = String(list.length)
}

function rowsInWindow() {
  return rows.filter((r) => withinDays(r.time, dayLimit))
}

function tableRows(windowed) {
  const q = searchbox.value.trim()
  if (q.length >= 2 && fuse) {
    return fuse
      .search(q)
      .map((r) => r.item)
      .filter((r) => withinDays(r.time, dayLimit))
  }
  return windowed
}

function dailySeries(windowed) {
  const map = new Map()
  for (const row of windowed) {
    const key = dayKey(row.time)
    map.set(key, (map.get(key) || 0) + 1)
  }
  const buckets = [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  const max = Math.max(...buckets.map(([, c]) => c), 1)
  return buckets.map(([key, count]) => ({
    day: formatDay(new Date(`${key}T12:00:00`)),
    count,
    pct: Math.max(8, (count / max) * 100),
  }))
}

function paintSparkline(series) {
  const host = document.getElementById("sparkline")
  host.classList.toggle("all-window", !dayLimit)
  host.replaceChildren()
  for (const { day, count, pct } of series) {
    const bar = document.createElement("span")
    bar.title = `${day}: ${count}`
    bar.style.height = `${pct}%`
    host.appendChild(bar)
  }
}

function refreshView() {
  const windowed = rowsInWindow()
  showTable(tableRows(windowed))
  paintSparkline(dailySeries(windowed))
}

const load = async () => {
  const loading = document.getElementById("loading")
  const error = document.getElementById("error")
  loading.classList.remove("hidden")
  error.classList.add("hidden")
  error.textContent = ""
  document.body.style.cursor = "wait"

  try {
    const [mtimeRes, tagsRes] = await Promise.all([
      fetch(`${BASEURL}/mtime-export.json`, { cache: "no-store" }),
      fetch(`${BASEURL}/tags-export.json`, { cache: "no-store" }),
    ])
    if (!tagsRes.ok) throw new Error(`tags-export.json returned ${tagsRes.status}`)

    rows = enrichMtimes(await mtimeRes.json(), buildFileToTag(await tagsRes.json()))
    rows.sort((a, b) => b.time - a.time)
    fuse = new Fuse(rows, fuseConfig)
    refreshView()
  } catch (err) {
    error.textContent = err.message
    error.classList.remove("hidden")
    document.getElementById("history-body").replaceChildren()
    document.getElementById("sparkline").replaceChildren()
    document.getElementById("shown").textContent = "0"
  } finally {
    document.body.style.cursor = "auto"
    loading.classList.add("hidden")
  }
}

document.getElementById("days").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-days]")
  if (!btn) return
  document.querySelectorAll("#days button").forEach((b) => b.classList.remove("active"))
  btn.classList.add("active")
  dayLimit = Number(btn.dataset.days)
  refreshView()
})

document.addEventListener("keydown", (e) => {
  if (e.key === "f" && e.ctrlKey) {
    e.preventDefault()
    searchbox.focus()
  }
})

searchbox.addEventListener(
  "input",
  debounce(() => showTable(tableRows(rowsInWindow())), 300)
)

load()