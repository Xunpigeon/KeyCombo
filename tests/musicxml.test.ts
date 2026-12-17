import { describe, expect, it } from 'vitest'
import { musicXmlToSong } from '../src/shared/musicxml/parse'
import { parseXml, child, find } from '../src/shared/musicxml/xml'

function score(parts: string, options: { name?: string } = {}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <part-list>
    <score-part id="P1"><part-name>${options.name ?? 'Piano'}</part-name></score-part>
  </part-list>
  ${parts}
</score-partwise>`
}

function part(
  body: string,
  options: { staves?: number; beats?: number; beatType?: number; tempo?: number | null } = {}
): string {
  const tempo = options.tempo === undefined ? 120 : options.tempo
  return `<part id="P1">
  <measure number="1">
    <attributes>
      <divisions>2</divisions>
      ${options.staves ? `<staves>${options.staves}</staves>` : ''}
      <time><beats>${options.beats ?? 4}</beats><beat-type>${options.beatType ?? 4}</beat-type></time>
    </attributes>
    ${tempo === null ? '' : `<sound tempo="${tempo}"/>`}
    ${body}
  </measure>
</part>`
}

const note = (step: string, octave: number, duration = 2, extra = ''): string => `<note>
  <pitch><step>${step}</step><octave>${octave}</octave></pitch>
  <duration>${duration}</duration>${extra}
</note>`

const rest = (duration = 2): string => `<note><rest/><duration>${duration}</duration></note>`

describe('xml reader', () => {
  it('reads nested elements, attributes, entities and CDATA', () => {
    const root = parseXml(
      `<?xml version="1.0"?><!-- c --><a x="1" y='two'><b>Piano &amp; Strings</b><c/><d><![CDATA[raw <text>]]></d></a>`
    )
    const a = child(root, 'a')
    expect(a?.attrs.x).toBe('1')
    expect(a?.attrs.y).toBe('two')
    expect(child(a, 'b')?.text).toBe('Piano & Strings')
    expect(child(a, 'd')?.text).toBe('raw <text>')
    expect(find(root, 'c')).toBeDefined()
  })
})

describe('musicxml to song', () => {
  it('converts a simple melody with correct timings', () => {
    const { song, tracks } = musicXmlToSong(score(part(note('C', 4) + note('D', 4) + note('E', 4))), 'test')
    expect(song.notes).toHaveLength(3)
    expect(song.notes[0].midi).toBe(60)
    expect(song.notes[1].midi).toBe(62)
    expect(song.notes[2].midi).toBe(64)
    // 120 BPM -> a quarter note is 0.5s
    expect(song.notes[0].time).toBeCloseTo(0, 5)
    expect(song.notes[1].time).toBeCloseTo(0.5, 5)
    expect(song.notes[2].time).toBeCloseTo(1, 5)
    expect(song.notes[0].duration).toBeCloseTo(0.5, 5)
    expect(song.bpm).toBe(120)
    expect(tracks[0].noteCount).toBe(3)
    expect(song.duration).toBeGreaterThan(1.5)
  })

  it('keeps chord notes on the same onset', () => {
    const chord = note('C', 4) + note('E', 4, 2, '\n  <chord/>') + note('G', 4, 2, '\n  <chord/>')
    const { song } = musicXmlToSong(score(part(chord)), 'chord')
    expect(song.notes).toHaveLength(3)
    for (const note of song.notes) expect(note.time).toBeCloseTo(0, 5)
  })

  it('merges tied notes into one longer note', () => {
    const tied =
      note('C', 4, 2, '\n  <tie type="start"/>') + note('C', 4, 2, '\n  <tie type="stop"/>')
    const { song } = musicXmlToSong(score(part(tied)), 'tie')
    expect(song.notes).toHaveLength(1)
    expect(song.notes[0].duration).toBeCloseTo(1, 5)
  })

  it('advances the cursor over rests', () => {
    const { song } = musicXmlToSong(score(part(rest(2) + note('C', 4))), 'rest')
    expect(song.notes).toHaveLength(1)
    expect(song.notes[0].time).toBeCloseTo(0.5, 5)
  })

  it('handles two voices through backup', () => {
    const body = note('C', 4) + note('D', 4) + '<backup><duration>4</duration></backup>' + note('C', 3) + note('D', 3)
    const { song } = musicXmlToSong(score(part(body)), 'voices')
    expect(song.notes).toHaveLength(4)
    const low = song.notes.filter((note) => note.midi < 60)
    expect(low[0].time).toBeCloseTo(0, 5)
    expect(low[1].time).toBeCloseTo(0.5, 5)
  })

  it('splits a two-staff piano part into right and left hand tracks', () => {
    const body =
      note('C', 5, 2, '\n  <staff>1</staff>') +
      note('C', 3, 2, '\n  <staff>2</staff>')
    const { song, tracks } = musicXmlToSong(score(part(body, { staves: 2 }), { name: 'Piano' }), 'two staves')
    expect(tracks).toHaveLength(2)
    expect(tracks[0].name).toContain('右手')
    expect(tracks[1].name).toContain('左手')
    expect(song.notes.find((note) => note.midi === 72)?.hand).toBe('R')
    expect(song.notes.find((note) => note.midi === 48)?.hand).toBe('L')
  })

  it('applies a tempo change part way through', () => {
    const xml = `<score-partwise>
      <part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list>
      <part id="P1">
        <measure number="1">
          <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
          <sound tempo="60"/>
          <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>
          <note><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration></note>
          <sound tempo="120"/>
          <note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration></note>
        </measure>
      </part>
    </score-partwise>`
    const { song } = musicXmlToSong(xml, 'tempo')
    expect(song.notes[0].time).toBeCloseTo(0, 5)
    expect(song.notes[1].time).toBeCloseTo(1, 5) // 60 BPM -> 1s per quarter
    expect(song.notes[2].time).toBeCloseTo(2, 5) // tempo doubles from here
    expect(song.notes[2].duration).toBeCloseTo(0.5, 5)
  })

  it('reads accidentals and octaves', () => {
    const body = `<note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>2</duration></note>
      <note><pitch><step>B</step><alter>-1</alter><octave>3</octave></pitch><duration>2</duration></note>`
    const { song } = musicXmlToSong(score(part(body)), 'accidentals')
    expect(song.notes[0].midi).toBe(66) // F#4
    expect(song.notes[1].midi).toBe(58) // Bb3
  })

  it('builds bar lines from the time signature', () => {
    const body = note('C', 4) + note('D', 4) + note('E', 4) + note('F', 4)
    const { song } = musicXmlToSong(score(part(body, { beats: 3 })), 'bars')
    expect(song.barTimes[0]).toBeCloseTo(0, 5)
    expect(song.barTimes[1]).toBeCloseTo(1.5, 5) // 3 quarter notes at 120 BPM
  })

  it('warns about skipped ornaments and missing tempo', () => {
    const withGrace = score(
      part(
        `<note><grace/><pitch><step>D</step><octave>4</octave></pitch></note>` + note('C', 4),
        { tempo: null }
      )
    )
    const { warnings } = musicXmlToSong(withGrace, 'plain')
    expect(warnings.some((warning) => warning.includes('倚音'))).toBe(true)
    expect(warnings.some((warning) => warning.includes('BPM'))).toBe(true)
  })

  it('rejects files that are not MusicXML', () => {
    expect(() => musicXmlToSong('<html><body>nope</body></html>', 'bad')).toThrow(/MusicXML/)
    expect(() =>
      musicXmlToSong('<score-partwise><part-list/><part id="P1"><measure number="1"/></part></score-partwise>', 'empty')
    ).toThrow(/没有找到音符/)
  })

  it('survives a divisions change between measures', () => {
    const xml = `<score-partwise>
      <part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list>
      <part id="P1">
        <measure number="1">
          <attributes><divisions>1</divisions></attributes>
          <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>
        </measure>
        <measure number="2">
          <attributes><divisions>2</divisions></attributes>
          <note><pitch><step>D</step><octave>4</octave></pitch><duration>2</duration></note>
        </measure>
      </part>
    </score-partwise>`
    const { song } = musicXmlToSong(xml, 'divisions')
    expect(song.notes).toHaveLength(2)
    // both are quarter notes, so the second starts one quarter after the first
    expect(song.notes[1].time).toBeCloseTo(0.5, 5)
    expect(song.notes[1].duration).toBeCloseTo(0.5, 5)
  })
})