# Planning Watch

> Your Planning list, kept honest.

Planning Watch adds its own page with the anime you should start or get back to. It tells you the moment a planned show starts airing and when an airing show finishes, with notification bubbles on the sidebar icon.

| | |
| --- | --- |
| **ID** | `planning-watch` |
| **Author** | Naluks |
| **Language** | Multi-language, written in JavaScript |
| **Manifest URL** | `https://raw.githubusercontent.com/Naluks/seanime-planning-watch/main/planning-watch.json` |
| **Website** | https://github.com/Naluks/seanime-planning-watch |

## Features

### Four tabs
- **Started releasing** - anime on your Planning list that are **airing right now**.
- **Finished airing** - planned anime that have finished airing, and watching anime that just finished, ready to binge.
- **New sequels** - sequels of anime on your list (every status except Dropped) that are not on your list yet. Each card shows the sequel's start date (or *No date announced*) and which anime it follows. Cards flash purple when a sequel was **just announced** or **just got a release date**. Manga, novels and one-shots are left out. Buttons: **Add to Planning** (adds it to your AniList Planning list) and **Ignore**.
- **Stale** - Watching or Paused anime you have not touched on AniList for N days (you choose 7 to 180).

### Notifications
- A **green bubble** with a number appears on the sidebar icon when a Planning show **starts releasing**.
- A **purple bubble** appears when a new sequel is announced or gets a release date.
- A **blue bubble** appears when a releasing show on your list **finishes**. If both exist you see both, side by side.
- A Seanime message tells you what was found (started airing, finished airing, new sequels), at startup and after each check (every 15 minutes). **While you are watching anime nothing pops up**: it is saved and shown a few seconds after you stop. Each tab shows only its own number and colour. The matching card's **border flashes** in that colour. **Hovering a card clears its flash and its number.**

### Actions on every card
- **Start watching**, **Resume / Pause**, **Drop** and **Ignore**.
- **Start watching** can **move the anime to Watching**, **open the anime page**, or **both**. Two tick boxes in the toolbar choose, and the choice is remembered.
- An **Order** menu on each tab: start date, newest announcement (New sequels), finish date, title, episodes out or score; the Stale tab sorts by days untouched, up or down.
- Click a cover or title to open the anime page.

## Requirements

- **Seanime 3.x** with plugin support (developed and tested on 3.10).
- An **AniList account** logged in to Seanime. Seanime only passes data to plugin pages while an account is logged in.

## Recommended companions

- [Entry Page Tools](https://github.com/Naluks/seanime-entry-page-tools) to start the episode straight from the anime page.

## Installation

1. In Seanime, open **Extensions**.
2. Click **Add extension** and paste this manifest URL:

   ```
   https://raw.githubusercontent.com/Naluks/seanime-planning-watch/main/planning-watch.json
   ```

3. Click **Find**, then **Install**.
4. Open the plugin's permission prompt and **grant every permission** it lists (see [Permissions](#permissions) for why each one is needed).
5. Reload the page (**Ctrl+R**) so the plugin starts.

**Updating:** Seanime may not update plugins that use the script permission by itself. If a new version is not picked up, remove the plugin and add it again with the same URL, then reload and grant the permissions again.

## Permissions

| Permission | Why it is needed |
| --- | --- |
| `anilist` | Reads your list and the airing status of each anime. |
| `anilist-token`, `database` | Changes the status of an entry when you press a button. |
| `playback` | Knows when you are watching, so messages wait until you stop. |
| `storage` | Remembers ignored anime, the notifications, the order and your settings. |

## How to use it

1. Click the calendar icon in Seanime's side bar.
2. Pick a tab, choose an order, and use the buttons on the cards.
3. Watch the sidebar icon: the bubbles tell you when something changed.

## Good to know

- **Nothing on AniList changes** unless you press **Start watching** (with "move to Watching" ticked), **Resume**, **Pause** or **Drop**.
- The first run only records the current state; notifications start from the next change.
- Your list is re-read every 15 minutes.

## Changelog

- **1.5.1** - Fixed: hovering a highlighted notice (e.g. a just-finished anime) made it disappear from the list or jump down it. A notice you have looked at now keeps its place and stays in its tab until you reload the page.
- **1.5.0** - New **Newest announcement** order on the New sequels tab: the sequels added to AniList most recently come first (AniList numbers its entries in the order they were created, so the highest id is the newest announcement).
- **1.4.0** - New **New sequels** tab: sequels of anime on your list, with an Add to Planning button, a purple sidebar bubble, flashing cards and a Seanime message when one is announced or gets a release date. Messages for started / finished airing and new sequels now wait until you stop watching. New permission: `playback` (grant it again).
- **1.3.2** - Fixed the page flickering / cards shaking on long lists (the page no longer shows its own scrollbar, which could make the layout flip back and forth).
- **1.3.1** - Fixed the status being read wrongly: cards now show how many episodes are out, and "Most episodes out" sorts properly.
- **1.3.0** - Start watching can move to Watching, open the page, or both.
- **1.2.0** - Order menu on every tab.
- **1.1.0** - Airing and Finished tabs, notification bubbles, flashing borders.
- **1.0.0** - First release.

## More plugins by Naluks

| Plugin | What it does |
| --- | --- |
| [Entry Page Tools](https://github.com/Naluks/seanime-entry-page-tools) | Watch/Continue button, AniList editor, episode tools and skip buttons on every anime page |
| [Sequel Alert](https://github.com/Naluks/seanime-sequel-alert) | Never miss the sequel of an anime you finished |
| [Studio Follow](https://github.com/Naluks/seanime-studio-follow) | Follow studios and staff, browse everything they made |
| [For You](https://github.com/Naluks/seanime-for-you) | Personal recommendations from your highest rated anime |
| [Check Watched Episodes](https://github.com/Naluks/check-watched-episodes) | Green "Watched" marks on the episodes you finished |
| [Exclude Anime on List](https://github.com/Naluks/Remove-anime-already-on-list) | Hide anime you already have from Home carousels |
| [Recently Watched](https://github.com/Naluks/Recently-watched-seanime) | A "Recently watched" row on your Home screen |
| [Hover Redesign](https://github.com/Naluks/seanime-hover-redesign) | A cleaner hover card on every poster |

---
Made by [Naluks](https://github.com/Naluks). Found a bug or have an idea? [Open an issue](https://github.com/Naluks/seanime-planning-watch/issues).
