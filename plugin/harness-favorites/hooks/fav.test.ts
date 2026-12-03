import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { findPick, parseFavorites, statePath } from './favorites'

const STATE = JSON.stringify({
  version: 1,
  sections: [
    { id: 'default', name: 'Daily', itemIds: ['skill:user/grill-me', 'workflow:personal/ship', 'agent:user/reviewer'] },
    { id: 's2', name: 'Plugins', itemIds: ['skill:plugin/mattpocock-skills:to-prd', 'command:user/deploy'] },
  ],
  favorites: {
    'skill:user/grill-me': { addedAt: 'x', snapshot: { type: 'skill', scope: 'user', displayName: 'Grill me', invocationName: 'grill-me', description: 'Interview me about a plan' } },
    'workflow:personal/ship': { addedAt: 'x', snapshot: { type: 'workflow', scope: 'personal', displayName: 'Ship it', invocationName: 'ship', description: '' } },
    'agent:user/reviewer': { addedAt: 'x', snapshot: { type: 'agent', scope: 'user', displayName: 'reviewer', invocationName: 'reviewer', description: 'Reviews code' } },
    'skill:plugin/mattpocock-skills:to-prd': { addedAt: 'x', snapshot: { type: 'skill', scope: 'plugin', displayName: 'to-prd', invocationName: 'mattpocock-skills:to-prd', description: 'Turn a chat into a PRD' } },
    'command:user/deploy': { addedAt: 'x', snapshot: { type: 'command', scope: 'user', displayName: 'deploy', invocationName: 'deploy', description: '' } },
  },
})

const PATH = '/home/me/.config/harness-toolkit/state.json'

// The test's `$` takes events with the fields the engine stamps left out;
// this is the slice of it these tests call.
type Raise = {
  command: { run: (a: { command: string; args?: string }) => Promise<{ text?: string }> }
  prompt: {
    autocomplete: (a: { text: string; cursor: number; token: string; start: number }) => Promise<{ suggestions: readonly { text: string }[] }>
  }
}
const raise = ($: unknown) => $ as Raise

function world(on: On, files: Record<string, string>) {
  mock.env(on, { HOME: '/home/me' })
  on('fs.read', (_, e) => {
    const text = files[e.path]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('prompt.autocomplete', () => ({ suggestions: [] }))
}

test('parses sections in order, numbers picks, sets workflows aside', () => {
  const favs = parseFavorites(STATE)
  expect(favs.picks.map(p => `${p.n} ${p.trigger}`)).toEqual([
    '1 /grill-me',
    '2 @agent-reviewer',
    '3 /mattpocock-skills:to-prd',
    '4 /deploy',
  ])
  expect(favs.sections.map(s => s.name)).toEqual(['Daily', 'Plugins'])
  expect(favs.workflows).toEqual(['Ship it'])
})

test('finds a pick by number, trigger, name, plugin tail and unique prefix', () => {
  const { picks } = parseFavorites(STATE)
  expect(findPick(picks, '2')?.invocationName).toBe('reviewer')
  expect(findPick(picks, '/deploy')?.invocationName).toBe('deploy')
  expect(findPick(picks, '@agent-reviewer')?.invocationName).toBe('reviewer')
  expect(findPick(picks, 'Grill me')?.invocationName).toBe('grill-me')
  expect(findPick(picks, 'to-prd')?.invocationName).toBe('mattpocock-skills:to-prd')
  expect(findPick(picks, 'gri')?.invocationName).toBe('grill-me')
  expect(findPick(picks, '9')).toBeUndefined()
  expect(findPick(picks, 'nope')).toBeUndefined()
})

test('state path follows harness-toolkit', () => {
  expect(statePath({ HOME: '/h' })).toBe('/h/.config/harness-toolkit/state.json')
  expect(statePath({ HOME: '/h', XDG_CONFIG_HOME: '/x' })).toBe('/x/harness-toolkit/state.json')
  expect(statePath({ HOME: '/h', HARNESS_TOOLKIT_STATE: '/s.json' })).toBe('/s.json')
})

const PANE = {
  plugin: 'harness-favorites',
  component: 'Pane',
  requestId: 'fav',
  props: {
    title: 'Favorites',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

test('/fav opens the picker pane', async ($, on) => {
  world(on, { [PATH]: STATE })
  const opened: unknown[] = []
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true } }
  })
  const out = await raise($).command.run({ command: 'fav' })
  expect(out.text).toBeUndefined()
  expect(opened).toEqual([expect.objectContaining({ id: 'fav', focus: true, closeOnEscape: true })])
})

test('/fav prints the list where no pane can be drawn', async ($, on) => {
  world(on, { [PATH]: STATE })
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'headless' } }))
  const out = await raise($).command.run({ command: 'fav' })
  expect(out.text).toContain('Daily\n  1. /grill-me  Interview me about a plan')
  expect(out.text).toContain('  2. @agent-reviewer  Reviews code')
  expect(out.text).toContain('Plugins\n  3. /mattpocock-skills:to-prd')
  expect(out.text).toContain('1 favorited workflow not listed')
})

test('the picker lists favorites by section and a pick fills the prompt box', async ($, on) => {
  let closed: string[] = []
  let filled: string[] = []
  world(on, { [PATH]: STATE })
  on('ui.close', (_, e) => {
    closed.push(e.id)
    return { value: undefined }
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    closed = []
    filled = []
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'Daily' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Plugins' })).toBeDefined()
    await ui.press({ key: 'fav-3' })
    expect(closed).toEqual(['fav'])
    expect(filled).toEqual(['/mattpocock-skills:to-prd '])
    await ui.unmount()
  }
})

test('/fav with no state file says so', async ($, on) => {
  world(on, {})
  const out = await raise($).command.run({ command: 'fav' })
  expect(out.text).toContain("doesn't exist")
})

test('/fav <n> puts the trigger in the prompt box', async ($, on) => {
  world(on, { [PATH]: STATE })
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  const out = await raise($).command.run({ command: 'fav', args: '1' })
  expect(filled).toEqual(['/grill-me '])
  expect(out.text).toBe('/grill-me is in the prompt box.')
})

test('/fav <name> <args> runs a skill right away', async ($, on) => {
  world(on, { [PATH]: STATE })
  const ran: string[] = []
  on('command.run', { command: 'mattpocock-skills:to-prd' }, (_, e) => {
    ran.push(`${e.command} ${e.args}`)
    return { text: 'ran' }
  })
  const clock = mock.clock(on)
  const out = await raise($).command.run({ command: 'fav', args: 'to-prd the login flow' })
  expect(out.text).toBe('Running /mattpocock-skills:to-prd the login flow')
  await clock.advance(1)
  expect(ran).toEqual(['mattpocock-skills:to-prd the login flow'])
})

test('/fav <agent> <args> fills the box instead of sending', async ($, on) => {
  world(on, { [PATH]: STATE })
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  await raise($).command.run({ command: 'fav', args: '2 check my diff' })
  expect(filled).toEqual(['@agent-reviewer check my diff'])
})

test('typeahead suggests favorites after /fav', async ($, on) => {
  world(on, { [PATH]: STATE })
  const text = '/fav de'
  const r = await raise($).prompt.autocomplete({ text, cursor: text.length, token: 'de', start: 5 })
  expect(r.suggestions.map(s => s.text)).toEqual(['deploy'])
})
