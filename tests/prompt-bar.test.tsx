import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const BAND = {
  plugin: 'prompt-bar',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop'] as const
const T0 = 1_000_000
const MINUTE = 60_000

// Stands for the engine beneath the mod; counts every model call and fill.
const USAGE: object = {
  startedAt: 0,
  context: { window: 200_000, tokens: 46_000, percent: 23 },
  rateLimits: [
    { kind: 'five_hour', percentUsed: 48 },
    { kind: 'seven_day', percentUsed: 91.5 },
  ],
  promptCache: { isWarm: true, expiresAt: T0 + 42 * MINUTE, ttl: '1h' },
}

const world = (on: On, draft: string | (() => string), reply: object, usage = USAGE, info: object = {}) => {
  const box = () => (typeof draft === 'string' ? draft : draft())
  const seen = { modelCalls: [] as { prompt: string }[], fills: [] as { text: string; mode?: string }[] }
  const clock = mock.clock(on, { now: T0 })

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: usage }) as never)
  on('session.model', () => ({ value: 'claude-test' }))
  on('session.info', () => ({ value: info }) as never)
  on('prompt.read', () => ({ value: { text: box(), cursor: 0 } }))
  on('model.complete', (_, e) => {
    seen.modelCalls.push({ prompt: e.prompt })

    return { value: reply } as never
  })
  on('prompt.fill', (_, e) => {
    seen.fills.push({ text: e.text, mode: e.mode })

    return { isFilled: true, text: e.text, cursor: e.text.length }
  })

  return { seen, clock }
}

const ANSWERED = {
  isAnswered: true,
  text: '  A stronger prompt.  ',
  usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
}

const textOf = async (ui: { findAll: (q: { type: string }) => Promise<{ text: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(t => t.text).join('')

test('the bar shows the engine’s figures and calls no model', async ($, on) => {
  const { seen, clock } = world(on, 'fix the bug', ANSWERED)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const text = await textOf(ui)

    expect(text).toContain('23%')
    expect(text).toContain('48%')
    expect(text).toContain('92%')
    expect(text).toContain('warm 42m')
    expect((await ui.find({ key: 'master' }))?.text).toBe('Master prompt')
    await ui.unmount()
  }

  // The minutes count down on the timer, then the cache reads cold.
  await clock.advance(10 * MINUTE)
  const later = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await textOf(later)).toContain('warm 32m')
  await later.unmount()

  await clock.advance(33 * MINUTE)
  const cold = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await textOf(cold)).toContain('cold')
  await cold.unmount()

  expect(seen.modelCalls).toHaveLength(0)
})

test('a press rewrites the draft into the box with one model call', async ($, on) => {
  const { seen } = world(on, 'fix the bug', ANSWERED)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const [i, surface] of SURFACES.entries()) {
    const ui = await $.ui.mount({ ...BAND, surface })

    await ui.press({ key: 'master' })

    expect(seen.modelCalls).toHaveLength(i + 1)
    expect(seen.modelCalls[i]?.prompt).toContain('fix the bug')
    expect(seen.fills[i]).toEqual({ text: 'A stronger prompt.', mode: 'replace' })
    expect((await ui.find({ key: 'master' }))?.text).toBe('Master prompt')
    await ui.unmount()
  }
})

test('an empty draft calls no model', async ($, on) => {
  const { seen } = world(on, '   ', ANSWERED)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  await ui.press({ key: 'master' })

  expect(seen.modelCalls).toHaveLength(0)
  expect(seen.fills).toHaveLength(0)
  await ui.unmount()
})

test('a failed rewrite leaves the draft alone', async ($, on) => {
  const { seen } = world(on, 'fix the bug', {
    isAnswered: false,
    reason: 'empty-reply',
    usage: ANSWERED.usage,
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  await ui.press({ key: 'master' })

  expect(seen.modelCalls).toHaveLength(1)
  expect(seen.fills).toHaveLength(0)
  await ui.unmount()
})

test('undo swaps: what the box held comes back on the next press', async ($, on) => {
  let box = 'fix the bug'
  const { seen } = world(on, () => box, ANSWERED)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const surface of SURFACES) {
    box = 'fix the bug'
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ key: 'undo' })).toBeUndefined()

    await ui.press({ key: 'master' })
    box = 'something new I typed'
    await ui.press({ key: 'undo' })
    expect(seen.fills.at(-1)).toEqual({ text: 'fix the bug', mode: 'replace' })

    box = 'fix the bug'
    await ui.press({ key: 'undo' })
    expect(seen.fills.at(-1)).toEqual({ text: 'something new I typed', mode: 'replace' })

    box = 'something new I typed'
    await $.prompt.submit({ text: 'go' } as never)
    expect(await ui.find({ key: 'undo' })).toBeUndefined()
    await ui.unmount()
  }
})

test('typing while the model works wins over the rewrite', async ($, on) => {
  let reads = 0
  const { seen } = world(on, () => (reads++ === 0 ? 'fix the bug' : 'fix the bug in auth'), ANSWERED)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  await ui.press({ key: 'master' })

  expect(seen.modelCalls).toHaveLength(1)
  expect(seen.fills).toHaveLength(0)
  expect(await ui.find({ key: 'undo' })).toBeUndefined()
  await ui.unmount()
})

test('two fast presses make one model call', async ($, on) => {
  const { seen } = world(on, 'fix the bug', ANSWERED)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  await Promise.all([ui.press({ key: 'master' }), ui.press({ key: 'master' })])

  expect(seen.modelCalls).toHaveLength(1)
  await ui.unmount()
})

test('a screen reader gets words in place of the icons', async ($, on) => {
  world(on, '', ANSWERED, USAGE, { isScreenReader: true })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const text = await textOf(ui)

  for (const word of ['context', 'limits', 'cache']) {
    expect(text).toContain(word)
  }

  expect(text).not.toContain('\u25a4')
  await ui.unmount()
})

test('a limit past 80% shows a warning chip', async ($, on) => {
  world(on, '', ANSWERED)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await textOf(ui)).toContain('7d high')
  expect(await textOf(ui)).not.toContain('5h·')
  await ui.unmount()
})

test('no chip while every limit is at or under 80%', async ($, on) => {
  world(on, '', ANSWERED, {
    ...USAGE,
    rateLimits: [
      { kind: 'five_hour', percentUsed: 40 },
      { kind: 'seven_day', percentUsed: 80 },
    ],
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await textOf(ui)).not.toContain('high')
  await ui.unmount()
})

test('the screen reader warning is spelled out', async ($, on) => {
  world(on, '', ANSWERED, USAGE, { isScreenReader: true })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const text = await textOf(ui)
  expect(text).toContain('7d limit over 80 percent')
  expect(text).not.toContain('▲')
  await ui.unmount()
})

test('a 5-minute cache shifts colour as it cools, with no model call', async ($, on) => {
  const { seen, clock } = world(on, '', ANSWERED, {
    ...USAGE,
    promptCache: { isWarm: true, expiresAt: T0 + 5 * MINUTE, ttl: '5m' },
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const colourOf = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const warm = (await ui.findAll({ type: 'Text' })).find(t => t.text.startsWith('warm'))
    await ui.unmount()
    return (warm as unknown as { props: { color?: string } } | undefined)?.props.color
  }

  expect(await colourOf()).toBe('success')
  await clock.advance(3.5 * MINUTE)
  expect(await colourOf()).toBe('warning')
  await clock.advance(1 * MINUTE)
  expect(await colourOf()).toBe('error')
  expect(seen.modelCalls).toHaveLength(0)
})

test('the terminal draws glyph rings, not empty Svg slots', async ($, on) => {
  world(on, '', ANSWERED)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(0)
  const text = await textOf(ui)
  expect(text).toContain('\u25d4') // 23% context
  expect(text).toContain('\u25cf') // 91.5% seven-day
  await ui.unmount()
})
