# harness-favorites

A Claude Code mod that adds `/fav`, a quick-pick for the skills, commands and agents you starred in the Harness Toolkit dashboard. It reads the same state file as the dashboard and the Mac app (`~/.config/harness-toolkit/state.json`, or `$HARNESS_TOOLKIT_STATE` / `$XDG_CONFIG_HOME` if you set them), so your stars and sections carry over. It only reads that file; it never changes it.

## Use

| You type | What happens |
| --- | --- |
| Type `/fav` | Your favorites appear as rows in the slash menu. Arrow to one and press Tab or Enter to put it in the prompt box. |
| `/fav` + Enter | Prints your favorites as a numbered list, grouped by dashboard section. |
| `/fav 3` or `/fav grill-me` | Puts `/grill-me ` in the prompt box, ready for arguments or Enter. |
| `/fav 3 the login flow` | Runs the skill or command right away with those arguments. |
| `/fav reviewer check my diff` | Agents go in the prompt box as `@agent-reviewer check my diff`; press Enter to send. |

A favorite can be named by its number in the list, its trigger (`/name`, `@agent-name`), its name, the part after `plugin:` for a plugin item, or any prefix only one favorite starts with. While you type the name after `/fav `, the typeahead suggests matching favorites. `/favorites` works as an alias.

Favorited workflows are left out of the list: they are recipes, not commands, so there is nothing to run.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install harness-favorites --marketplace gabrielzzarate/harness-toolkit
```

Answer `y` to add the marketplace, then pick a scope (user scope makes `/fav` available everywhere). The repository is private, so git on your machine needs to be signed in to GitHub with read access to it.

To try it from a clone without installing: `claude --plugin-dir plugin/harness-favorites`.

## Develop

`hooks/register.ts` is the mod (a Claude Code hooks module); `hooks/favorites.ts` holds the parsing and matching, as plain functions. Check and test it with:

```sh
claude plugin validate plugin/harness-favorites
claude plugin test plugin/harness-favorites
```
