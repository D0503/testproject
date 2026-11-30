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

function collectMarkdownLinks(markdown, baseUrl) {
  const links = []
  const seen = new Set()
  for (const match of String(markdown).matchAll(/(?<!!)\[((?:\\.|[^\]\\])*)\]\((<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[2].replace(/^<|>$/g, "")
    if (target.startsWith("#")) continue
    const url = normalizeUrl(target, baseUrl)
    if (!url) continue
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
  const lines = contentMarkdown.replace(/^\uFEFF/, "").split("\n")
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
    (match) => {
      const target = match[2].replace(/^<|>$/g, "")
      const url = normalizeUrl(target, options.baseUrl)
      return { alt: match[1].replace(/\\([\[\]\\])/g, "$1"), target, line: index + 1, ...(options.baseUrl && url ? { url } : {}) }
    },
  ))
  return {
    title: options.title ?? sections.find((section) => section.level === 1)?.heading ?? null,
    contentMarkdown,
    contentText: toPlainText(lines, fenceLines, codeLine),
    sections,
    codeBlocks,
    links: collectMarkdownLinks(prose.join("\n"), options.baseUrl),
    images,
  }
}
