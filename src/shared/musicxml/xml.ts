/**
 * Minimal XML reader. MusicXML is well-formed XML and we only need elements,
 * attributes and text, so this avoids pulling a DOM implementation into Node.
 */
export interface XmlElement {
  name: string
  attrs: Record<string, string>
  children: XmlElement[]
  text: string
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'"
}

function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    const named = ENTITIES[body]
    return named ?? match
  })
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const pattern = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source))) {
    attrs[match[1]] = decodeEntities(match[3] ?? match[4] ?? '')
  }
  return attrs
}

export function parseXml(source: string): XmlElement {
  const root: XmlElement = { name: '#document', attrs: {}, children: [], text: '' }
  const stack: XmlElement[] = [root]
  let index = 0
  const length = source.length

  const appendText = (text: string): void => {
    const trimmed = text.trim()
    if (trimmed) stack[stack.length - 1].text += decodeEntities(trimmed)
  }

  while (index < length) {
    const lt = source.indexOf('<', index)
    if (lt === -1) {
      appendText(source.slice(index))
      break
    }
    if (lt > index) appendText(source.slice(index, lt))

    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4)
      index = end === -1 ? length : end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9)
      const content = source.slice(lt + 9, end === -1 ? length : end)
      stack[stack.length - 1].text += content
      index = end === -1 ? length : end + 3
      continue
    }
    if (source.startsWith('<?', lt) || source.startsWith('<!', lt)) {
      const end = source.indexOf('>', lt)
      index = end === -1 ? length : end + 1
      continue
    }

    const gt = source.indexOf('>', lt)
    if (gt === -1) break
    const raw = source.slice(lt + 1, gt)
    index = gt + 1

    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim()
      // pop to the matching element (tolerates sloppy input)
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === name) {
          stack.length = i
          break
        }
      }
      continue
    }

    const selfClosing = raw.endsWith('/')
    const body = selfClosing ? raw.slice(0, -1) : raw
    const space = body.search(/\s/)
    const name = space === -1 ? body : body.slice(0, space)
    const element: XmlElement = {
      name,
      attrs: space === -1 ? {} : parseAttributes(body.slice(space)),
      children: [],
      text: ''
    }
    stack[stack.length - 1].children.push(element)
    if (!selfClosing) stack.push(element)
  }

  return root
}

export function child(element: XmlElement | undefined, name: string): XmlElement | undefined {
  return element?.children.find((item) => item.name === name)
}

export function children(element: XmlElement | undefined, name: string): XmlElement[] {
  return element?.children.filter((item) => item.name === name) ?? []
}

/** Depth-first search for the first descendant with this name. */
export function find(element: XmlElement | undefined, name: string): XmlElement | undefined {
  if (!element) return undefined
  for (const item of element.children) {
    if (item.name === name) return item
    const nested = find(item, name)
    if (nested) return nested
  }
  return undefined
}

export function textOf(element: XmlElement | undefined, name: string, fallback = ''): string {
  const target = child(element, name)
  return target?.text ?? fallback
}

export function numberOf(element: XmlElement | undefined, name: string, fallback = 0): number {
  const raw = textOf(element, name, '')
  if (!raw) return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}