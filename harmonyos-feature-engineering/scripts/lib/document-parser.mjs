const BLOCK_TAGS = "address|article|aside|blockquote|div|dl|dt|dd|figcaption|figure|footer|header|hr|main|nav|ol|p|section|table|tbody|td|tfoot|th|thead|tr|ul"

export function decodeEntities(value) {
  return String(value)
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => safeCodePoint(match, Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (match, dec) => safeCodePoint(match, Number.parseInt(dec, 10)))
    .replace(/&nbsp;|&ensp;|&emsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&amp;/gi, "&")
}

function safeCodePoint(fallback, value) {
  try {
    return String.fromCodePoint(value)
  } catch {
    return fallback
  }
}

function stripFragment(value) {
  return decodeEntities(String(value).replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""))
    .replace(/[ \t\f\v]+/g, " ")
    .trim()
}

function normalizeUrl(href, baseUrl) {
  try {
    const parsed = baseUrl ? new URL(href, baseUrl) : new URL(href)
    if (!["http:", "https:"].includes(parsed.protocol)) return null
    return parsed.toString()
  } catch {
    return null
  }
}

function isOfficialUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase()
    return host === "developer.huawei.com" || host.endsWith(".developer.huawei.com")
  } catch {
    return false
  }
}

function fenceFor(content) {
  const runs = String(content).match(/`+/g) ?? []
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0)
  return "`".repeat(Math.max(3, longest + 1))
}

function collectMarkdownLinks(markdown) {
  const links = []
  const seen = new Set()
  for (const match of String(markdown).matchAll(/(?<!!)\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) {
    const url = match[2]
    if (seen.has(url)) continue
    seen.add(url)
    links.push({ url, text: match[1].trim(), official: isOfficialUrl(url) })
  }
  return links
}

function scanFences(lines) {
  const codeBlocks = []
  const fenceLines = new Set()
  let current = null
  for (const [index, line] of lines.entries()) {
    const number = index + 1
    if (!current) {
      const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (!match || (match[1][0] === '`' && match[2].includes('`'))) continue
      current = { marker: match[1], language: match[2].trim().split(/\s+/, 1)[0] || null, startLine: number }
      fenceLines.add(number)
      continue
    }
    const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
    if (close && close[1][0] === current.marker[0] && close[1].length >= current.marker.length) {
      codeBlocks.push({ index: codeBlocks.length, language: current.language, startLine: current.startLine, endLine: number, content: lines.slice(current.startLine, index).join("\n") })
      fenceLines.add(number)
      current = null
    }
  }
  if (current) {
    codeBlocks.push({ index: codeBlocks.length, language: current.language, startLine: current.startLine, endLine: lines.length, content: lines.slice(current.startLine).join("\n") })
  }
  return { codeBlocks, fenceLines }
}

function collectSections(lines, codeLine) {
  const sections = []
  let current = { level: 0, heading: "文档开头", lineStart: 1, lines: [] }
  for (let index = 0; index < lines.length; index += 1) {
    const heading = !codeLine(index + 1) && /^ {0,3}(#{1,6})\s+(.+)$/.exec(lines[index])
    if (heading) {
      if (current.level > 0 || current.lines.some((line) => line.trim())) {
        current.lineEnd = index
        current.text = current.lines.join("\n").trim()
        delete current.lines
        sections.push(current)
      }
      current = { level: heading[1].length, heading: heading[2].trim(), lineStart: index + 1, lines: [] }
    } else {
      current.lines.push(lines[index])
    }
  }
  current.lineEnd = lines.length
  current.text = current.lines.join("\n").trim()
  delete current.lines
  if (current.text || current.heading !== "文档开头" || sections.length === 0) sections.push(current)
  return sections.map((section, index) => ({ id: `section-${index + 1}`, ...section }))
}

function toPlainText(lines, fenceLines, codeLine) {
  return lines.flatMap((line, index) => {
    if (fenceLines.has(index + 1) || !line.trim()) return []
    if (codeLine(index + 1)) return [line.trim()]
    return [line.replace(/^\s{0,3}#{1,6}\s+/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/!?\[([^\]]*)\]\([^)]+\)/g, "$1")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/[*~]/g, "").trim()]
  }).filter(Boolean).join("\n")
}

export function parseMarkdown(markdown, options = {}) {
  const contentMarkdown = String(markdown).replace(/\r\n?/g, "\n")
  const lines = contentMarkdown.split("\n")
  const { codeBlocks, fenceLines } = scanFences(lines)
  const codeLines = new Set()
  for (const block of codeBlocks) {
    for (let line = block.startLine; line <= block.endLine; line += 1) codeLines.add(line)
  }
  const codeLine = (line) => codeLines.has(line)
  const sections = collectSections(lines, codeLine)
  const prose = lines.map((line, index) => codeLine(index + 1) ? "" : line)
  const images = prose.flatMap((line, index) => Array.from(
    line.matchAll(/!\[((?:\\.|[^\]\\])*)\]\((<[^>]+>|[^)\s]+)\)/g),
    (match) => ({ alt: match[1].replace(/\\([\[\]\\])/g, "$1"), target: match[2].replace(/^<|>$/g, ""), line: index + 1 }),
  ))
  return {
    title: options.title ?? sections.find((section) => section.level === 1)?.heading ?? null,
    contentMarkdown,
    contentText: toPlainText(lines, fenceLines, codeLine),
    sections,
    codeBlocks,
    links: collectMarkdownLinks(prose.join("\n")),
    images,
  }
}

function imageAttribute(attributes, name) {
  const match = new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27|([^\\s"\\x27<>=`]+))', "i").exec(attributes)
  return decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? "")
}

function htmlImageMarkdown(attributes, baseUrl) {
  const src = imageAttribute(attributes, "src").trim()
  if (!src || (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^https?:/i.test(src))) return ""
  const target = normalizeUrl(src, baseUrl) ?? (!baseUrl ? src : null)
  if (!target) return ""
  const encoded = target.replace(/[\s()<>"\\]/g, (character) => encodeURIComponent(character).replace(/[()]/g, (paren) => paren === "(" ? "%28" : "%29"))
  const alt = imageAttribute(attributes, "alt").replace(/[\r\n]+/g, " ").replace(/[\[\]\\]/g, "\\$&")
  return "![" + alt + "](" + encoded + ")"
}

export function parseHtml(html, options = {}) {
  const links = []
  const seenLinks = new Set()
  const codeBlocks = []
  const images = []
  const rawTitle = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html))
  let value = String(html)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|template|iframe|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(?:script|style|noscript|svg|template|iframe)\b[^>]*\/>/gi, "")

  value = value.replace(/<pre\b([^>]*)>([\s\S]*?)<\/pre>/gi, (_, attrs, body) => {
    const language = /(?:language-|lang-)([A-Za-z0-9_+-]+)/i.exec(`${attrs} ${body}`)?.[1] ?? null
    const content = decodeEntities(String(body).replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/^\n+|\n+$/g, "")
    const fence = fenceFor(content)
    const placeholder = `DOCREVIEWCODEBLOCK${codeBlocks.length}TOKEN`
    codeBlocks.push({ index: codeBlocks.length, language, content, placeholder, fence })
    return `\n${placeholder}\n`
  })

  value = value.replace(/<img\b((?:"[^"]*"|'[^']*'|[^'"<>])*)>/gi, (_, attrs) => {
    const image = htmlImageMarkdown(attrs, options.baseUrl)
    if (!image) return ""
    const placeholder = "DOCREVIEWIMAGE" + images.length + "TOKEN"
    images.push({ placeholder, image })
    return placeholder
  })

  value = value.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_, attrs, body) => {
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]
    const label = stripFragment(body)
    if (!href) return label
    const url = normalizeUrl(decodeEntities(href), options.baseUrl)
    if (!url) return label
    if (!seenLinks.has(url)) {
      seenLinks.add(url)
      links.push({ url, text: label, official: isOfficialUrl(url) })
    }
    return label ? `[${label}](${url})` : url
  })

  value = value.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, body) => `\n${"#".repeat(Number(level))} ${stripFragment(body)}\n`)
  value = value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/?(?:th|td)\b[^>]*>/gi, " | ")
    .replace(new RegExp(`<\/?(?:${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n")
    .replace(/<[^>]+>/g, "")
  value = decodeEntities(value)

  for (const block of codeBlocks) {
    value = value.replace(block.placeholder, () => `${block.fence}${block.language ?? ""}\n${block.content}\n${block.fence}`)
  }
  for (const { placeholder, image } of images) value = value.replace(placeholder, () => image)
  const parsed = parseMarkdown(value.trim(), { title: options.title ?? (rawTitle ? stripFragment(rawTitle[1]) : null) })
  const combinedLinks = [...links]
  const known = new Set(links.map((item) => item.url))
  for (const item of parsed.links) {
    if (!known.has(item.url)) combinedLinks.push(item)
  }
  return { ...parsed, links: combinedLinks }
}
