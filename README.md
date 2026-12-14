# Planning Watch

A Seanime plugin that adds its own page (calendar icon in the sidebar) with two lists:

- **Started releasing**: anime on your Planning list that have started airing (or already finished airing), so you remember to start them. Buttons: **Start watching** (moves it to Watching), **Drop**, **Ignore**.
- **Stale**: Watching or Paused entries you have not touched on AniList for N days (7 to 180, you choose). Buttons: **Resume** / **Pause**, **Drop**, **Ignore**.

Click a cover or title to open the anime page. **Ignore** hides an entry from both lists; **Show ignored** brings them all back.
Nothing on AniList changes unless you press Start watching, Pause, Resume or Drop.

## Install
Add the manifest URL in Seanime > Extensions:
`https://raw.githubusercontent.com/Naluks/seanime-planning-watch/main/planning-watch.json`
Then reload the page (Ctrl+R) and grant the permissions.

## Permissions
- anilist, anilist-token, database: reads your list and last-updated dates, and changes the status of an entry when you press a button
- storage: remembers the days setting and the ignored entries

Note: Seanime only passes data to plugin pages while an AniList account is logged in.

## Changelog

- 1.1.0: Started releasing now holds only airing shows, with a new Finished airing tab. Green/blue number bubbles on the sidebar icon and tabs, flashing card borders, cleared by hovering.
- 1.2.0: Order menu on every tab (start date, finish date, title, episodes, score; stale by days up or down). Your choice is remembered.
- 1.3.0: Start watching can move the anime to Watching, open its page, or both (two tick boxes, remembered).
