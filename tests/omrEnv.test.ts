import { describe, expect, it } from 'vitest'
import { detectOmrEngines, omrEngineEnv } from '../src/main/omr'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

/**
 * The OMR engines are external processes, so the environment handed to them is the whole
 * contract. This one has bitten real users: an unquoted JVM temp dir silently kills the
 * JVM whenever the path contains a space.
 */
describe('OMR engine environment', () => {
  it('quotes the JVM temp dir so macOS paths survive', () => {
    const dir = '/Users/mac/Library/Application Support/fallkeys/omr-tmp/job-ABC123'
    const env = omrEngineEnv(dir)

    expect(env.JAVA_TOOL_OPTIONS).toBe(`-Djava.io.tmpdir="${dir}"`)
    // The JVM splits JAVA_TOOL_OPTIONS on whitespace: without the quotes this becomes
    // "-Djava.io.tmpdir=/Users/mac/Library/Application" plus a stray "Support/..." option,
    // and the JVM dies before Audiveris starts.
    expect(env.JAVA_TOOL_OPTIONS).not.toBe(`-Djava.io.tmpdir=${dir}`)
  })

  it('points the plain temp variables at the same work dir', () => {
    const dir = '/tmp/fallkeys-job-1'
    expect(omrEngineEnv(dir)).toMatchObject({ TEMP: dir, TMP: dir, TMPDIR: dir })
  })

  it('covers Windows profiles with a space as well', () => {
    const dir = 'C:\\Users\\John Doe\\AppData\\Roaming\\FallKeys\\omr-tmp\\job-1'
    expect(omrEngineEnv(dir).JAVA_TOOL_OPTIONS).toContain(`"${dir}"`)
  })
})

describe('engine detection', () => {
  it('does not report an engine whose command does not exist as available', async () => {
    // A missing executable spawns nothing and resolves with code === null; that used to be
    // read as "it printed something, so it works".
    const engines = await detectOmrEngines({
      ...DEFAULT_SETTINGS.omr,
      audiverisPath: '/definitely/not/here/audiveris',
      pythonPath: '/definitely/not/here/python'
    })
    expect(engines.find((item) => item.id === 'oemer')?.available).toBe(false)
    expect(engines.find((item) => item.id === 'audiveris')?.available).toBe(false)
  }, 60000)
})
