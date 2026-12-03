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

    // Bare `/fav` sent as is: the list. (Typing `/fav` shows the same
    // favorites as rows in the slash menu, which is the quick way to pick.)
    if (!query) return { text: formatList(favs, COMMAND), isTextDisplayOnly: true }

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
