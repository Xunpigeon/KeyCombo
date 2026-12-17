import { describe, expect, it } from 'vitest'
import { mergeMusicXmlPages } from '../src/shared/musicxml/merge'

function page(notes: Array<[string, number]>, tempo = 120): string {
  const body = notes
    .map(
      ([step, octave]) =>
        `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>2</duration></note>`
    )
    .join('')
  return `<score-partwise version="3.1">
    <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
    <part id="P1"><measure number="1">
      <attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <sound tempo="${tempo}"/>
      ${body}
    </measure></part>
  </score-partwise>`
}

describe('merging score pages', () => {
  it('returns the single page unchanged', () => {
    const merged = mergeMusicXmlPages([{ name: 'p1', musicXml: page([['C', 4], ['D', 4]]) }], 'solo')
    expect(merged.song.notes).toHaveLength(2)
    expect(merged.song.notes[0].time).toBeCloseTo(0, 5)
  })

  it('lays later pages after the earlier ones with a gap', () => {
    const first = page([['C', 4], ['D', 4]]) // 2 quarters at 120bpm = 1s
    const second = page([['E', 4], ['F', 4]])
    const merged = mergeMusicXmlPages(
      [
        { name: 'p1', musicXml: first },
        { name: 'p2', musicXml: second }
      ],
      'two pages',
      1
    )
    expect(merged.song.notes).toHaveLength(4)
    const times = merged.song.notes.map((note) => note.time)
    expect(times[0]).toBeCloseTo(0, 5)
    expect(times[1]).toBeCloseTo(0.5, 5)
    // page 1 lasts 1.0s (duration includes the 0.6s tail) + 1s gap
    expect(times[2]).toBeGreaterThan(times[1])
    expect(times[2]).toBeCloseTo(merged.song.notes[1].time + 0.6 + 1 + 0.5, 5)
    expect(merged.song.duration).toBeGreaterThan(times[3])
  })

  it('keeps the notes sorted, indexed and warns about the merge', () => {
    const merged = mergeMusicXmlPages(
      [
        { name: 'p1', musicXml: page([['C', 4]]) },
        { name: 'p2', musicXml: page([['G', 3]]) }
      ],
      'sorted'
    )
    merged.song.notes.forEach((note, index) => {
      expect(note.index).toBe(index)
      if (index > 0) expect(note.time).toBeGreaterThanOrEqual(merged.song.notes[index - 1].time)
    })
    expect(merged.warnings.some((warning) => warning.includes('2 页'))).toBe(true)
    expect(merged.song.minMidi).toBe(55) // G3
    expect(merged.song.maxMidi).toBe(60) // C4
  })

  it('rejects an empty page list', () => {
    expect(() => mergeMusicXmlPages([], 'nothing')).toThrow()
  })
})