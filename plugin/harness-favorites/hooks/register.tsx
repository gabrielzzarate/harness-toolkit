import type { EngineInterface, Register } from 'claude-code'

import {
  findPick,
  formatList,
  parseFavorites,
  splitArgs,
  statePath,
  suggest,
  type Favorites,
  type Pick,
} from './favorites'

const COMMAND = 'fav'
const PANE = 'fav'

/** The favorites from harness-toolkit's state file, or a sentence saying why not. */
async function load($: EngineInterface): Promise<Favorites | string> {
  const path = statePath({
    HARNESS_TOOLKIT_STATE: await $.env.get('HARNESS_TOOLKIT_STATE'),
    XDG_CONFIG_HOME: await $.env.get('XDG_CONFIG_HOME'),
    HOME: await $.env.get('HOME'),
  })
  if (!path) return 'Could not find your home folder, so the Harness Toolkit state file is unknown.'
  let text: string
  try {
    text = await $.fs.read(path)
  } catch {
    return `No favorites yet: ${path} doesn't exist. Open Harness Toolkit and star some skills first.`
  }
  try {
    return parseFavorites(text)
  } catch {
    return `${path} isn't valid JSON, so your favorites couldn't be read.`
  }
}

/** Puts a favorite's trigger in the prompt box; says what happened. */
async function fill($: EngineInterface, pick: Pick, rest = ''): Promise<string> {
  const draft = rest ? `${pick.trigger} ${rest}` : `${pick.trigger} `
  const filled = await $.prompt.fill({ text: draft })
  if (!filled.isFilled) return `Type this to use it: ${draft.trim()}`
  return rest ? `${pick.trigger} is in the prompt box: press Enter to send it.` : `${pick.trigger} is in the prompt box.`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      aliases: ['favorites'],
      description: 'Pick one of your Harness Toolkit favorites and run it',
      argumentHint: '[number or name] [arguments]',
    })

    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const favs = await load($)
    if (typeof favs === 'string') return { text: favs, isTextDisplayOnly: true }

    const { query, rest } = splitArgs(e.args ?? '')

    // Bare `/fav`: the picker, a pane that takes the keyboard. Arrows and
    // Enter, or a number key, pick; Escape closes it.
    if (!query) {
      if (favs.picks.length === 0) return { text: formatList(favs, COMMAND), isTextDisplayOnly: true }
      const rows = Math.min(favs.picks.length + favs.sections.length * 2 + 1, 24)
      const opened = await $.ui.open({
        id: PANE,
        title: 'Favorites',
        focus: true,
        closeOnEscape: true,
        holdToasts: true,
        rows,
      })
      // No surface to draw it (a headless run): print the list instead.
      if (!opened.isPlaced) return { text: formatList(favs, COMMAND), isTextDisplayOnly: true }
      return {}
    }

    const pick = findPick(favs.picks, query)
    if (!pick) {
      return {
        text: `No favorite matches "${query}". Run /${COMMAND} to pick from the list.`,
        isTextDisplayOnly: true,
      }
    }

    // Arguments given: run a skill or command now, the way typing it would.
    // A command can't run another while it holds the turn, so it starts just
    // after this one answers.
    if (rest && pick.type !== 'agent') {
      $.clock.after(0, () => {
        void $.command.run({ command: pick.invocationName, args: rest })
      })
      return { text: `Running ${pick.trigger} ${rest}`, isTextDisplayOnly: true }
    }

    // Otherwise put the trigger in the prompt box, ready for arguments or Enter.
    // (Agents always go here: an @-mention only works when you send it yourself.)
    return { text: await fill($, pick, rest), isTextDisplayOnly: true }
  }).catch(() => ({ text: `/${COMMAND} failed while reading your favorites.`, isTextDisplayOnly: true }))

  // The picker: one row per favorite under its dashboard section.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const favs = await load($)
    if (typeof favs === 'string') return <Text dimColor>{favs}</Text>

    const choose = async (pick: Pick) => {
      // Close first: the prompt box only takes text once the picker lets go.
      await $.ui.close({ id: PANE })
      const said = await fill($, pick)
      if (said.startsWith('Type this')) $.ui.toast(said)
    }

    // Each row stays one line: the description is cut to what the pane spares.
    const cols = e.props.bodyColumns ?? 60
    const descFor = (pick: Pick) => {
      const room = cols - pick.trigger.length - (pick.n <= 9 ? 5 : 2)
      return pick.description && room >= 12 ? oneLine(pick.description, room) : ''
    }

    return (
      <Box flexDirection="column">
        {favs.sections.map((section, i) => (
          <Box flexDirection="column" key={`section-${section.name}`} marginTop={i > 0 ? 1 : 0}>
            <Text bold>{section.name}</Text>
            {section.picks.map(pick => (
              <Button
                key={`fav-${pick.n}`}
                label={pick.trigger}
                hotkey={pick.n <= 9 ? String(pick.n) : undefined}
                plain
                autoFocus={pick.n === 1 ? true : undefined}
                onPress={() => choose(pick)}
              >
                {pick.trigger}
                {descFor(pick) ? <Text dimColor> {descFor(pick)}</Text> : null}
              </Button>
            ))}
          </Box>
        ))}
        <Box marginTop={1}>
          <Text dimColor>↑↓ Enter or 1-9 to pick · Esc to close</Text>
        </Box>
      </Box>
    )
  })

  // Typeahead for `/fav <name>`: your favorites, as you type the name.
  on('prompt.autocomplete', async ($, e, next) => {
    const before = e.text.slice(0, e.cursor)
    // `/fav` alone: every favorite, each row writing its own trigger.
    if (/^\/(fav|favorites)$/.test(before)) {
      const favs = await load($)
      if (typeof favs === 'string') return next(e)
      const mine = favs.picks.map(p => ({ text: `${p.trigger} `, label: p.trigger, description: p.description }))
      const { suggestions } = await next(e)
      return { suggestions: [...mine, ...suggestions] }
    }
    if (!/^\/(fav|favorites)\s+\S+$/.test(before)) return next(e)
    const favs = await load($)
    if (typeof favs === 'string') return next(e)
    const mine = suggest(favs.picks, e.token)
      .slice(0, 8)
      .map(p => ({ text: p.invocationName, label: p.trigger, description: p.description }))
    const { suggestions } = await next(e)

    return { suggestions: [...mine, ...suggestions] }
  })
}

function oneLine(s: string, max = 60): string {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}
