/// <reference path="./plugin.d.ts" />
/// <reference path="./app.d.ts" />
/// <reference path="./core.d.ts" />

function init() {
    $ui.register((ctx) => {
        const NS = "pw"
        const ICON = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M16 2v4M8 2v4M3 10h18\"/><path d=\"M9 16l2 2 4-4\"/></svg>"

        // ---------------------------------------------------------------- storage
        function load(key, fallback) {
            try {
                const v = $storage.get(key)
                return v === undefined || v === null ? fallback : v
            }
            catch (e) {
                return fallback
            }
        }
        const prefs = Object.assign({ staleDays: 30, orders: {}, startSet: true, startOpen: true }, load("prefs", {}))
        if (!prefs.orders) prefs.orders = {}
        let ignored = load("ignored", {})
        let seen = load("seen", {}) // media id -> last known AniList airing status (to notice changes)
        const keptSeen = {} // ids whose notice you already looked at in this session: they stay in their list and place until reload
        let notes = load("notes", {}) // media id -> { type: "start" | "finish", at }
        let baselined = !!load("baselined", false)
        let seqSeen = load("seqSeen", {}) // sequel id -> { dated } (what we already told you about)
        let seqNotes = load("seqNotes", {}) // sequel id -> { type: "new" | "date", at }
        let seqBaselined = !!load("seqBaselined", false)
        let toasted = load("seqToasted", {}) // "a:" / "f:" / "s:" + id -> already announced
        function saveNotes() {
            $storage.set("seen", seen)
            $storage.set("notes", notes)
            $storage.set("baselined", true)
        }
        function saveSeq() {
            $storage.set("seqSeen", seqSeen)
            $storage.set("seqNotes", seqNotes)
            $storage.set("seqBaselined", true)
            $storage.set("seqToasted", toasted)
        }
        function savePrefs() { $storage.set("prefs", prefs) }
        function saveIgnored() { $storage.set("ignored", ignored) }

        function getToken() {
            try { return String($database.anilist.getToken() || "") }
            catch (e) { return "" }
        }
        function gql(query, variables) {
            const res = $anilist.customQuery({ query: query, variables: variables }, getToken())
            if (res && res.errors && res.errors.length) throw new Error(String(res.errors[0].message))
            return res && res.data ? res.data : res
        }

        // ---------------------------------------------------------------- data
        function collectionEntries() {
            const out = []
            const col = $anilist.getAnimeCollection(false)
            const lists = col && col.MediaListCollection && col.MediaListCollection.lists ? col.MediaListCollection.lists : []
            for (let i = 0; i < lists.length; i++) {
                const entries = lists[i] && lists[i].entries ? lists[i].entries : []
                for (let j = 0; j < entries.length; j++) if (entries[j] && entries[j].media) out.push(entries[j])
            }
            return out
        }

        function dateNum(d) {
            return d && d.year ? Number(d.year) * 10000 + (Number(d.month) || 0) * 100 + (Number(d.day) || 0) : 0
        }

        function card(entry) {
            const m = entry.media
            const t = m.title || {}
            let aired = 0
            const ms = String(m.status || "") // the status is a special string object: compare it as plain text
            if (ms === "RELEASING") aired = m.nextAiringEpisode && m.nextAiringEpisode.episode ? m.nextAiringEpisode.episode - 1 : 0
            else if (ms === "FINISHED") aired = Number(m.episodes) || 0
            const startYear = m.startDate && m.startDate.year ? m.startDate.year : (m.seasonYear || 0)
            return {
                id: Number(m.id),
                title: String(t.userPreferred || t.romaji || t.english || "Anime " + m.id),
                cover: String((m.coverImage && (m.coverImage.large || m.coverImage.medium)) || ""),
                listStatus: String(entry.status || ""),
                progress: Number(entry.progress) || 0,
                total: Number(m.episodes) || 0,
                score: Number(entry.score) || 0,
                mediaStatus: String(m.status || ""),
                format: String(m.format || ""),
                aired: aired,
                year: startYear,
                start: dateNum(m.startDate),
                end: dateNum(m.endDate),
                mean: Number(m.meanScore) || 0,
            }
        }

        function staleMap(days) {
            // updatedAt is when you last touched the entry on AniList; the Seanime collection does not carry it
            const viewer = gql("query{Viewer{id}}", {})
            const uid = viewer && viewer.Viewer ? viewer.Viewer.id : 0
            if (!uid) throw new Error("could not read your AniList user")
            const data = gql("query($u:Int){MediaListCollection(userId:$u,type:ANIME,status_in:[CURRENT,PAUSED,REPEATING]){lists{entries{mediaId status updatedAt}}}}", { u: uid })
            const lists = data && data.MediaListCollection && data.MediaListCollection.lists ? data.MediaListCollection.lists : []
            const now = Math.floor(Date.now() / 1000)
            const map = {}
            for (let i = 0; i < lists.length; i++) {
                const entries = lists[i].entries || []
                for (let j = 0; j < entries.length; j++) {
                    const e = entries[j]
                    if (!e || !e.updatedAt) continue
                    map[Number(e.mediaId)] = Math.floor((now - Number(e.updatedAt)) / 86400)
                }
            }
            return map
        }

        // ---------------------------------------------------------------- new sequels
        // Sequels of anything on your list (Dropped excluded) that are not on your list yet
        const NOT_ANIME = { MANGA: 1, NOVEL: 1, ONE_SHOT: 1, MUSIC: 1 }
        let seqCache = null
        let seqCacheAt = 0
        function sequels(force) {
            if (!force && seqCache && Date.now() - seqCacheAt < 60 * 1000) return seqCache
            const col = $anilist.getAnimeCollectionWithRelations()
            const lists = (col && col.MediaListCollection && col.MediaListCollection.lists) || []
            const entries = []
            const onList = {}
            lists.forEach((l) => ((l && l.entries) || []).forEach((e) => {
                if (e && e.media) {
                    entries.push(e)
                    onList[Number(e.media.id)] = true
                }
            }))
            const out = {}
            entries.forEach((e) => {
                if (String(e.status || "") === "DROPPED") return
                const from = String((e.media.title && (e.media.title.userPreferred || e.media.title.romaji || e.media.title.english)) || "Anime " + e.media.id)
                const edges = (e.media.relations && e.media.relations.edges) || []
                edges.forEach((edge) => {
                    const n = edge && edge.node
                    if (!n || String(edge.relationType || "") !== "SEQUEL" || !n.id) return
                    const id = Number(n.id)
                    if (onList[id] || justAdded[id] || NOT_ANIME[String(n.format || "")]) return
                    if (out[id]) {
                        if (out[id].from.indexOf(from) < 0) out[id].from.push(from)
                        return
                    }
                    const t = n.title || {}
                    const sd = n.startDate || {}
                    out[id] = {
                        id: id,
                        title: String(t.userPreferred || t.romaji || t.english || "Anime " + id),
                        cover: String((n.coverImage && (n.coverImage.large || n.coverImage.medium)) || ""),
                        format: String(n.format || ""),
                        mediaStatus: String(n.status || ""),
                        year: Number(n.seasonYear || sd.year || 0),
                        season: String(n.season || ""),
                        start: dateNum(sd),
                        dated: !!sd.year,
                        mean: Number(n.meanScore) || 0,
                        from: [from],
                    }
                })
            })
            seqCache = Object.keys(out).map((k) => out[k])
            seqCacheAt = Date.now()
            return seqCache
        }

        // Notice sequels that appeared, or got a date, since the last look. Returns how many are new
        function detectSequels() {
            let list
            try { list = sequels(true) }
            catch (e) {
                console.warn("planning-watch: could not read the sequels", e)
                return 0
            }
            const first = !seqBaselined
            let added = 0
            let changed = false
            const present = {}
            list.forEach((c) => {
                present[c.id] = true
                const prev = seqSeen[c.id]
                if (!first) {
                    if (!prev) {
                        seqNotes[c.id] = { type: "new", at: Date.now() }
                        added++
                        changed = true
                    }
                    else if (!prev.dated && c.dated) {
                        seqNotes[c.id] = { type: "date", at: Date.now() }
                        added++
                        changed = true
                    }
                }
                if (!prev || prev.dated !== c.dated) {
                    seqSeen[c.id] = { dated: c.dated }
                    changed = true
                }
            })
            // forget notices for sequels that are gone (you added them, or the anime left your list)
            Object.keys(seqNotes).forEach((k) => {
                if (!present[k]) {
                    delete seqNotes[k]
                    changed = true
                }
            })
            if (first || changed) {
                seqBaselined = true
                saveSeq()
            }
            return added
        }

        // ---------------------------------------------------------------- messages
        // Notices are announced with one Seanime message. While you are watching anime nothing pops up:
        // they stay saved and are announced a few seconds after you stop.
        let watching = false
        let lastVideoAt = 0
        function isWatching() {
            // a player that vanished without telling us must not block the messages for ever
            if (watching && Date.now() - lastVideoAt > 3 * 60 * 1000) watching = false
            return watching
        }
        function announce() {
            if (isWatching()) return
            const fresh = { a: 0, f: 0, s: 0 }
            const keys = []
            Object.keys(notes).forEach((k) => {
                if (ignored[k]) return
                const key = (notes[k].type === "start" ? "a:" : "f:") + k
                if (toasted[key]) return
                fresh[notes[k].type === "start" ? "a" : "f"]++
                keys.push(key)
            })
            Object.keys(seqNotes).forEach((k) => {
                if (ignored[k] || toasted["s:" + k]) return
                fresh.s++
                keys.push("s:" + k)
            })
            if (!keys.length) return
            const parts = []
            if (fresh.a) parts.push(fresh.a + " started airing")
            if (fresh.f) parts.push(fresh.f + " finished airing")
            if (fresh.s) parts.push(fresh.s + " new sequel" + (fresh.s === 1 ? "" : "s"))
            keys.forEach((k) => { toasted[k] = true })
            saveSeq()
            try { ctx.toast.info("Planning Watch: " + parts.join(", ")) }
            catch (e) {}
        }
        function videoEvent(on) {
            lastVideoAt = Date.now()
            if (on === true) watching = true
            else if (on === false && watching) {
                watching = false
                // the player has just closed: wait a little, then tell what was found meanwhile
                ctx.setTimeout(() => announce(), 5000)
            }
        }
        try {
            ["video-loaded", "video-can-play", "video-resumed", "video-playback-state", "video-status"].forEach((t) => {
                ctx.videoCore.addEventListener(t, () => videoEvent(true))
            })
            ;["video-terminated", "video-ended", "video-completed"].forEach((t) => {
                ctx.videoCore.addEventListener(t, () => videoEvent(false))
            })
        }
        catch (e) { console.warn("planning-watch: could not follow the built-in player", e) }
        try {
            ctx.playback.registerEventListener((e) => {
                if (e && (e.isVideoStarted || e.isStreamStarted)) videoEvent(true)
                else if (e && (e.isVideoStopped || e.isStreamStopped || e.isVideoCompleted || e.isStreamCompleted)) videoEvent(false)
                else videoEvent()
            })
        }
        catch (e) { console.warn("planning-watch: could not follow the external player", e) }

        // Notice shows that started or finished airing since the last look
        function detect() {
            const entries = collectionEntries()
            let changed = false
            const first = !baselined
            entries.forEach((e) => {
                const c = card(e)
                const prev = seen[c.id]
                if (!first && prev && prev !== c.mediaStatus && c.listStatus !== "DROPPED") {
                    if (c.listStatus === "PLANNING" && prev === "NOT_YET_RELEASED" && (c.mediaStatus === "RELEASING" || c.mediaStatus === "FINISHED")) {
                        notes[c.id] = { type: "start", at: Date.now() }
                        changed = true
                    }
                    else if (prev === "RELEASING" && c.mediaStatus === "FINISHED") {
                        notes[c.id] = { type: "finish", at: Date.now() }
                        changed = true
                    }
                }
                if (prev !== c.mediaStatus) {
                    seen[c.id] = c.mediaStatus
                    changed = true
                }
            })
            // forget notifications of anime that left your list
            const ids = {}
            entries.forEach((e) => { ids[Number(e.media.id)] = true })
            Object.keys(notes).forEach((k) => {
                if (!ids[Number(k)]) {
                    delete notes[k]
                    changed = true
                }
            })
            if (first || changed) {
                baselined = true
                saveNotes()
            }
            return changed
        }

        function counts() {
            let start = 0
            let finish = 0
            Object.keys(notes).forEach((k) => {
                if (ignored[k]) return
                if (notes[k].type === "start") start++
                else if (notes[k].type === "finish") finish++
            })
            let seq = 0
            Object.keys(seqNotes).forEach((k) => { if (!ignored[k]) seq++ })
            return { start: start, finish: finish, seq: seq }
        }

        function build() {
            const entries = collectionEntries()
            const airing = []
            const finished = []
            const candidates = []
            for (let i = 0; i < entries.length; i++) {
                const c = card(entries[i])
                if (ignored[c.id]) continue
                const note = notes[c.id]
                c.note = note ? note.type : ""
                if (c.listStatus === "PLANNING" && c.mediaStatus === "RELEASING") airing.push(c)
                else if (c.listStatus === "PLANNING" && c.mediaStatus === "FINISHED") finished.push(c)
                else if (c.note === "finish" || keptSeen[c.id] === "finish") finished.push(c)
                if (c.listStatus === "CURRENT" || c.listStatus === "PAUSED") candidates.push(c)
            }
            const byNote = (a, b) => (a.note ? 0 : 1) - (b.note ? 0 : 1) || b.year - a.year
            airing.sort(byNote)
            finished.sort(byNote)
            let stale = []
            let staleError = ""
            try {
                const ages = staleMap(prefs.staleDays)
                candidates.forEach((c) => {
                    const d = ages[c.id]
                    if (d !== undefined && d >= prefs.staleDays) {
                        const copy = Object.assign({}, c)
                        copy.days = d
                        copy.note = ""
                        stale.push(copy)
                    }
                })
                stale.sort((a, b) => b.days - a.days)
            }
            catch (e) {
                staleError = getToken() ? String(e && e.message ? e.message : e) : "Seanime has no AniList token, log in to AniList first."
            }
            let sequelCards = []
            let seqError = ""
            try {
                sequels(false).forEach((c) => {
                    if (ignored[c.id]) return
                    const copy = Object.assign({}, c)
                    copy.note = seqNotes[c.id] ? seqNotes[c.id].type : ""
                    sequelCards.push(copy)
                })
                sequelCards.sort((a, b) => (a.note ? 0 : 1) - (b.note ? 0 : 1) || (b.start || b.year * 10000) - (a.start || a.year * 10000))
            }
            catch (e) {
                seqError = String(e && e.message ? e.message : e)
            }
            const n = counts()
            return { sequels: sequelCards, seqError: seqError, newSeq: n.seq, airing: airing, finished: finished, stale: stale, staleError: staleError, staleDays: prefs.staleDays, orders: prefs.orders, startSet: !!prefs.startSet, startOpen: !!prefs.startOpen, ignoredCount: Object.keys(ignored).length, newStart: n.start, newFinish: n.finish }
        }

        const justAdded = {}
        function addPlanning(id) {
            if (getToken()) gql("mutation($id:Int){SaveMediaListEntry(mediaId:$id,status:PLANNING){id}}", { id: id })
            else $anilist.updateEntry(id, "PLANNING", 0, 0, undefined, undefined)
            justAdded[id] = true
            try { $anilist.refreshAnimeCollection() } catch (e) {}
        }

        function setStatus(id, status) {
            if (getToken()) {
                gql("mutation($id:Int,$s:MediaListStatus){SaveMediaListEntry(mediaId:$id,status:$s){id}}", { id: id, s: status })
            }
            else {
                const entries = collectionEntries()
                let found = null
                entries.forEach((e) => { if (Number(e.media.id) === id) found = e })
                if (!found) throw new Error("entry not found")
                $anilist.updateEntry(id, status, Number(found.score) || 0, Number(found.progress) || 0, undefined, undefined)
            }
            try { $anilist.refreshAnimeCollection() } catch (e) {}
        }

        // ---------------------------------------------------------------- page
        const wv = ctx.newWebview({
            slot: "screen",
            fullWidth: true,
            autoHeight: true,
            sidebar: { label: "Planning Watch", icon: ICON },
        })

        function html() {
            return "<!doctype html><html><head><meta charset=\"utf-8\"><style>"
                + ":root{color-scheme:dark}html{overflow:hidden}*{box-sizing:border-box}body{margin:0;padding:1.25rem 1.5rem 3rem;background:transparent;color:#e4e4e7;font:14px/1.4 Inter,system-ui,sans-serif}"
                + "h1{font-size:1.6rem;margin:0 0 .25rem}.sub{color:#a1a1aa;margin-bottom:1rem}"
                + ".tabs{display:flex;gap:.5rem;margin:1rem 0;flex-wrap:wrap;align-items:center}"
                + ".tab{position:relative;padding:.45rem .9rem;border-radius:.6rem;background:rgba(255,255,255,.06);cursor:pointer;border:1px solid rgba(255,255,255,.08);display:flex;align-items:center;gap:.5rem}.tab.on{background:#6152df;border-color:#6152df;color:#fff}"
                + ".bub{min-width:1.25rem;height:1.25rem;padding:0 .35rem;border-radius:9999px;font-size:.72rem;font-weight:800;display:inline-flex;align-items:center;justify-content:center;color:#fff;box-shadow:0 0 0 2px rgba(0,0,0,.35)}.bub.g{background:#22c55e}.bub.b{background:#3b82f6}.bub.p{background:#8b5cf6}"
                + ".sp{flex:1}select,button,label{font:inherit;color:#fff}select,button{background:#18181b;border:1px solid rgba(255,255,255,.18);border-radius:.5rem;padding:.35rem .6rem;cursor:pointer}select option{background:#000;color:#fff}"
                + ".grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(25rem,1fr));gap:1rem}"
                + ".it{display:flex;gap:.9rem;padding:.7rem;border-radius:.8rem;background:rgba(255,255,255,.04);border:2px solid rgba(255,255,255,.07)}"
                + "@keyframes fg{0%,100%{border-color:rgba(34,197,94,.25);box-shadow:0 0 0 0 rgba(34,197,94,0)}50%{border-color:#22c55e;box-shadow:0 0 14px 1px rgba(34,197,94,.55)}}"
                + "@keyframes fb{0%,100%{border-color:rgba(59,130,246,.25);box-shadow:0 0 0 0 rgba(59,130,246,0)}50%{border-color:#3b82f6;box-shadow:0 0 14px 1px rgba(59,130,246,.55)}}"
                + "@keyframes fp{0%,100%{border-color:rgba(139,92,246,.25);box-shadow:0 0 0 0 rgba(139,92,246,0)}50%{border-color:#8b5cf6;box-shadow:0 0 14px 1px rgba(139,92,246,.55)}}"
                + ".it.n-start{animation:fg 1.3s ease-in-out infinite}.it.n-finish{animation:fb 1.3s ease-in-out infinite}.it.n-new,.it.n-date{animation:fp 1.3s ease-in-out infinite}"
                + ".it img{width:5.2rem;height:7.4rem;object-fit:cover;border-radius:.5rem;flex:none;background:#161616;cursor:pointer}"
                + ".bd{display:flex;flex-direction:column;gap:.25rem;min-width:0;flex:1}.ti{font-weight:600;color:#fff;cursor:pointer;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.ti:hover{text-decoration:underline}"
                + ".meta{color:#a1a1aa;font-size:.8rem}.pill{display:inline-block;padding:.1rem .5rem;border-radius:9999px;font-size:.72rem;font-weight:700;background:rgba(97,82,223,.3);color:#c4b9ff;margin-right:.3rem}.pill.g{background:rgba(34,197,94,.25);color:#86efac}.pill.o{background:rgba(245,158,11,.25);color:#fcd34d}.pill.b{background:rgba(59,130,246,.25);color:#93c5fd}.pill.p{background:rgba(139,92,246,.28);color:#c4b5fd}"
                + ".ac{display:flex;gap:.4rem;margin-top:auto;flex-wrap:wrap}.ac button{font-size:.78rem;padding:.25rem .55rem}.ac button:hover,button:hover{background:#27272a}"
                + ".note{padding:2rem 0;color:#a1a1aa}.err{color:#fca5a5}"
                + "</style></head><body>"
                + "<h1>Planning Watch</h1><div class=\"sub\">Planning anime that started or finished airing, entries you stopped touching, and new sequels of anime on your list.</div>"
                + "<div class=\"tabs\"><div class=\"tab on\" id=\"t1\" data-tab=\"airing\"></div><div class=\"tab\" id=\"t2\" data-tab=\"finished\"></div><div class=\"tab\" id=\"t3\" data-tab=\"stale\"></div><div class=\"tab\" id=\"t4\" data-tab=\"seq\"></div><span class=\"sp\"></span>"
                + "<span>Order <select id=\"ord\"></select></span>"
                + "<span class=\"stp\" title=\"What the Start watching button does\">Start watching: <label><input type=\"checkbox\" id=\"ssSet\"> move to Watching</label> <label><input type=\"checkbox\" id=\"ssOpen\"> open the page</label></span>"
                + "<span id=\"daysBox\" style=\"display:none\">Untouched for <select id=\"days\"><option>7</option><option>14</option><option>30</option><option>60</option><option>90</option><option>180</option></select> days</span>"
                + "<button id=\"reload\">Refresh</button><button id=\"unign\" style=\"display:none\"></button></div>"
                + "<div id=\"out\"><div class=\"note\">Loading...</div></div>"
                + "<script>"
                + "var D=null,tab='airing',SEEN={};"
                + "function esc(s){return String(s).replace(/[&<>\"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]})}"
                + "function fmt(f){return ({TV:'TV',TV_SHORT:'TV short',MOVIE:'Movie',SPECIAL:'Special',OVA:'OVA',ONA:'ONA'})[f]||f}"
                + "var LS={PLANNING:'Planning',CURRENT:'Watching',PAUSED:'Paused',COMPLETED:'Completed',REPEATING:'Rewatching',DROPPED:'Dropped'};"
                + "function item(c,kind){var p=[];"
                + "if(kind==='airing'){p.push('<span class=\"pill g\">Airing</span>');}"
                + "else if(kind==='finished'){p.push('<span class=\"pill b\">Finished airing</span>');if(c.listStatus!=='PLANNING')p.push('<span class=\"pill\">'+(LS[c.listStatus]||c.listStatus)+'</span>');}"
                + "else if(kind==='seq'){p.push('<span class=\"pill p\">Sequel</span>');if(c.mediaStatus==='RELEASING')p.push('<span class=\"pill g\">Airing</span>');else if(c.mediaStatus==='FINISHED')p.push('<span class=\"pill b\">Finished airing</span>');}"
                + "else{p.push('<span class=\"pill o\">'+c.days+' days</span><span class=\"pill\">'+(c.listStatus==='PAUSED'?'Paused':'Watching')+'</span>');}"
                + "if(c.note==='new')p.push('<span class=\"pill p\">Just announced</span>');if(c.note==='date')p.push('<span class=\"pill p\">Release date just announced</span>');if(c.note==='start')p.push('<span class=\"pill g\">Just started airing</span>');if(c.note==='finish')p.push('<span class=\"pill b\">Just finished airing</span>');"
                + "var line=[];if(c.year)line.push(c.year);if(c.format)line.push(fmt(c.format));"
                + "if(kind==='seq'){line.push(c.dated?'Starts '+dstr(c.start):'No date announced');line.push('Sequel of '+c.from.join(', '));}else if(kind!=='stale'){line.push(c.aired?c.aired+' episode'+(c.aired===1?'':'s')+' out':'');}else{line.push(c.progress+(c.total?'/'+c.total:'')+' watched');}"
                + "var B=function(a,t){return '<button data-a=\"'+a+'\" data-id=\"'+c.id+'\">'+t+'</button>'};"
                + "var act;if(kind==='seq')act=B('plan','Add to Planning')+B('ign','Ignore');else if(kind==='stale')act=(c.listStatus==='PAUSED'?B('resume','Resume'):B('pause','Pause'))+B('drop','Drop')+B('ign','Ignore');"
                + "else act=(c.listStatus==='PLANNING'?B('start','Start watching')+B('drop','Drop'):'')+B('ign','Ignore');"
                + "return '<div class=\"it'+(c.note?' n-'+c.note:'')+'\" data-id=\"'+c.id+'\" data-note=\"'+(c.note||'')+'\"><img data-a=\"open\" data-id=\"'+c.id+'\" src=\"'+esc(c.cover)+'\" alt=\"\"><div class=\"bd\"><div class=\"ti\" data-a=\"open\" data-id=\"'+c.id+'\">'+esc(c.title)+'</div><div>'+p.join('')+'</div><div class=\"meta\">'+esc(line.filter(Boolean).join(' | '))+'</div><div class=\"ac\">'+act+'</div></div></div>';}"
                + "function dstr(n){var y=Math.floor(n/10000),m=Math.floor(n/100)%100,d=n%100;var M=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];return (d?d+' ':'')+(m?M[m-1]+' ':'')+y;}"
                + "function bub(n,c){return n?'<span class=\"bub '+c+'\">'+n+'</span>':'';}"
                + "function draw(){if(!D)return;"
                + "document.getElementById('t1').innerHTML='Started releasing ('+D.airing.length+')'+bub(D.newStart,'g');"
                + "document.getElementById('t2').innerHTML='Finished airing ('+D.finished.length+')'+bub(D.newFinish,'b');"
                + "document.getElementById('t3').textContent='Stale ('+D.stale.length+')';"
                + "document.getElementById('t4').innerHTML='New sequels ('+D.sequels.length+')'+bub(D.newSeq,'p');"
                + "['t1','t2','t3','t4'].forEach(function(id){var e=document.getElementById(id);e.className='tab'+(e.dataset.tab===tab?' on':'')});"
                + "document.getElementById('daysBox').style.display=tab==='stale'?'inline':'none';document.getElementById('days').value=String(D.staleDays);"
                + "var u=document.getElementById('unign');u.style.display=D.ignoredCount?'inline-block':'none';u.textContent='Show ignored ('+D.ignoredCount+')';"
                + "var OPT={airing:[['new','Newest start date'],['old','Oldest start date'],['title','Title A-Z'],['eps','Most episodes out'],['score','Highest score']],finished:[['fin','Most recently finished'],['finold','Oldest finished'],['new','Newest start date'],['old','Oldest start date'],['title','Title A-Z'],['score','Highest score']],stale:[['most','Most days untouched'],['least','Fewest days untouched']],seq:[['ann','Newest announcement'],['new','Newest start date'],['old','Oldest start date'],['title','Title A-Z'],['score','Highest score']]};"
                + "var DEF={airing:'new',finished:'fin',stale:'most',seq:'new'};"
                + "var cur=(D.orders&&D.orders[tab])||DEF[tab],os=document.getElementById('ord');"
                + "os.innerHTML=OPT[tab].map(function(x){return '<option value=\"'+x[0]+'\"'+(x[0]===cur?' selected':'')+'>'+x[1]+'</option>'}).join('');"
                + "var list=(tab==='seq'?D.sequels:D[tab]).slice();"
                + "var key={new:function(c){return -(c.start||c.year*10000)},old:function(c){return c.start||c.year*10000||99999999},title:function(c){return c.title.toLowerCase()},eps:function(c){return -c.aired},score:function(c){return -c.mean},fin:function(c){return -(c.end||c.start||0)},finold:function(c){return c.end||c.start||99999999},ann:function(c){return -c.id},most:function(c){return -c.days},least:function(c){return c.days}}[cur];"
                + "list.sort(function(a,b){var na=(a.note||SEEN[a.id])?0:1,nb=(b.note||SEEN[b.id])?0:1;if(na!==nb)return na-nb;var x=key(a),y=key(b);return x<y?-1:x>y?1:0;});"
                + "document.getElementById('ssSet').checked=!!D.startSet;document.getElementById('ssOpen').checked=!!D.startOpen;"
                + "var o=document.getElementById('out');"
                + "if(tab==='seq'&&D.seqError){o.innerHTML='<div class=\"note err\">Could not read your sequels: '+esc(D.seqError)+'</div>';return;}"
                + "if(tab==='stale'&&D.staleError){o.innerHTML='<div class=\"note err\">Could not check stale entries: '+esc(D.staleError)+'</div>';return;}"
                + "if(!list.length){o.innerHTML='<div class=\"note\">'+(tab==='airing'?'No Planning anime are airing right now.':tab==='finished'?'Nothing on your Planning list has finished airing.':tab==='seq'?'No sequels of anime on your list are waiting.':'Nothing has been untouched for '+D.staleDays+' days.')+'</div>';return;}"
                + "o.innerHTML='<div class=\"grid\">'+list.map(function(c){return item(c,tab)}).join('')+'</div>';}"
                + "window.webview.on('pw:data',function(d){D=d;draw();});"
                + "window.webview.on('pw:busy',function(b){document.getElementById('out').style.opacity=b?'.5':'1';});"
                + "document.addEventListener('click',function(e){var t=e.target.closest('[data-tab],[data-a],#reload,#unign');if(!t)return;"
                + "if(t.dataset.tab){tab=t.dataset.tab;draw();return;}"
                + "if(t.id==='reload'){window.webview.send('pw:reload',{});return;}"
                + "if(t.id==='unign'){window.webview.send('pw:unignore',{});return;}"
                + "window.webview.send('pw:act',{a:t.dataset.a,id:Number(t.dataset.id)});});"
                + "document.addEventListener('mouseover',function(e){var c=e.target.closest('.it[data-note]');if(!c||!c.dataset.note)return;"
                + "var id=Number(c.dataset.id);SEEN[id]=1;c.dataset.note='';c.className='it';window.webview.send('pw:seen',{id:id});});"
                + "function sp(){window.webview.send('pw:startprefs',{set:document.getElementById('ssSet').checked,open:document.getElementById('ssOpen').checked});}"
                + "document.getElementById('ssSet').addEventListener('change',sp);document.getElementById('ssOpen').addEventListener('change',sp);"
                + "document.getElementById('ord').addEventListener('change',function(e){D.orders=D.orders||{};D.orders[tab]=e.target.value;draw();window.webview.send('pw:order',{tab:tab,v:e.target.value});});"
                + "document.getElementById('days').addEventListener('change',function(e){window.webview.send('pw:days',{days:Number(e.target.value)});});"
                + "window.webview.send('pw:ready',{});"
                + "</script></body></html>"
        }
        wv.setContent(() => html())

        // Seanime only pushes data to a webview through synced states (the page can still send events back)
        const dataState = ctx.state(null)
        const busyState = ctx.state(false)
        wv.channel.sync("pw:data", dataState)
        wv.channel.sync("pw:busy", busyState)

        let busy = false
        let seq = 0
        function publish() {
            try {
                const d = build()
                d.seq = ++seq
                dataState.set(d)
            }
            catch (e) {
                console.warn("planning-watch: could not build the page", e)
                dataState.set({ sequels: [], seqError: "", newSeq: 0, airing: [], finished: [], stale: [], staleError: String(e && e.message ? e.message : e), staleDays: prefs.staleDays, ignoredCount: 0, newStart: 0, newFinish: 0, seq: ++seq })
            }
            drawBadge()
        }
        function push() {
            busyState.set(true)
            ctx.setTimeout(() => {
                detect()
                detectSequels()
                publish()
                busyState.set(false)
            }, 20)
        }

        // ---------------------------------------------------------------- bubbles on the sidebar icon
        const BADGE_CSS = "<style>"
            + "[data-pw-badge]{position:absolute;top:1px;left:calc(50% + 3px);display:flex;gap:2px;pointer-events:none;z-index:5}"
            + "[data-pw-badge] i{min-width:16px;height:16px;padding:0 4px;border-radius:9999px;font:800 10px/16px system-ui,sans-serif;font-style:normal;text-align:center;color:#fff;box-shadow:0 0 0 2px #0b0b0f}"
            + "[data-pw-badge] i.g{background:#22c55e}[data-pw-badge] i.b{background:#3b82f6}[data-pw-badge] i.p{background:#8b5cf6}"
            + "</style>"
        let badgeSig = ""
        let drawingBadge = false
        let badgeStarted = 0
        async function drawBadge() {
            // a page request that never gets an answer (no page open yet) must not block the next ones
            if (drawingBadge && Date.now() - badgeStarted < 6000) return
            drawingBadge = true
            badgeStarted = Date.now()
            try {
                const n = counts()
                const link = await ctx.dom.queryOne("a[href*=\"planning-watch\"]")
                if (!link) return
                let badge = await ctx.dom.queryOne("[data-pw-badge]")
                const sig = n.start + "/" + n.finish + "/" + n.seq
                if (badge && sig === badgeSig) return
                if (!n.start && !n.finish && !n.seq) {
                    if (badge) badge.remove()
                    badgeSig = sig
                    return
                }
                if (!badge) {
                    badge = await ctx.dom.createElement("div")
                    badge.setAttribute("data-pw-badge", "")
                    link.append(badge)
                }
                badge.setInnerHTML(BADGE_CSS + (n.start ? "<i class=\"g\">" + n.start + "</i>" : "") + (n.finish ? "<i class=\"b\">" + n.finish + "</i>" : "") + (n.seq ? "<i class=\"p\">" + n.seq + "</i>" : ""))
                badgeSig = sig
            }
            catch (e) {
                console.warn("planning-watch: could not draw the bubbles", e)
            }
            finally {
                drawingBadge = false
            }
        }

        // Look for changes now and then, also when the page is not open
        ctx.setTimeout(() => { detect(); detectSequels(); publish(); announce() }, 3000)
        ctx.setInterval(() => {
            try { $anilist.refreshAnimeCollection() } catch (e) {}
            detect()
            detectSequels()
            publish()
            announce()
        }, 15 * 60 * 1000)
        ctx.setInterval(() => drawBadge(), 3000)
        ctx.dom.onReady(() => drawBadge())
        ctx.dom.onMainTabReady(() => { badgeSig = ""; drawBadge() })

        wv.channel.on("pw:ready", () => push())
        wv.channel.on("pw:reload", () => {
            try { $anilist.refreshAnimeCollection() } catch (e) {}
            push()
        })
        wv.channel.on("pw:startprefs", (p) => {
            prefs.startSet = !!(p && p.set)
            prefs.startOpen = !!(p && p.open)
            savePrefs()
        })
        wv.channel.on("pw:order", (p) => {
            if (p && /^(airing|finished|stale|seq)$/.test(String(p.tab)) && /^[a-z]+$/.test(String(p.v))) {
                prefs.orders[p.tab] = String(p.v)
                savePrefs()
            }
        })
        wv.channel.on("pw:days", (p) => {
            const d = Number(p && p.days)
            if (d > 0) { prefs.staleDays = d; savePrefs() }
            push()
        })
        wv.channel.on("pw:unignore", () => {
            ignored = {}
            saveIgnored()
            push()
        })
        wv.channel.on("pw:seen", (p) => {
            const id = Number(p && p.id)
            if (id && notes[id]) {
                keptSeen[id] = notes[id].type
                delete notes[id]
                saveNotes()
                publish()
            }
            else if (id && seqNotes[id]) {
                delete seqNotes[id]
                saveSeq()
                publish()
            }
        })
        wv.channel.on("pw:act", (p) => {
            if (busy || !p || !p.id) return
            const id = Number(p.id)
            if (p.a === "open") {
                ctx.screen.navigateTo("/entry", { id: String(id) })
                return
            }
            if (p.a === "ign") {
                ignored[id] = true
                saveIgnored()
                push()
                return
            }
            if (p.a === "start") {
                if (!prefs.startSet && !prefs.startOpen) {
                    ctx.toast.info("Start watching is set to do nothing: tick \"move to Watching\" and/or \"open the page\"")
                    return
                }
                if (prefs.startSet) {
                    busy = true
                    try {
                        setStatus(id, "CURRENT")
                        ctx.toast.success("Moved to Watching")
                    }
                    catch (e) {
                        ctx.toast.error("Could not update AniList: " + String(e && e.message ? e.message : e))
                    }
                    busy = false
                    push()
                }
                if (prefs.startOpen) ctx.screen.navigateTo("/entry", { id: String(id) })
                return
            }
            if (p.a === "plan") {
                busy = true
                try {
                    addPlanning(id)
                    ctx.toast.success("Added to Planning")
                }
                catch (e) {
                    ctx.toast.error("Could not update AniList: " + String(e && e.message ? e.message : e))
                }
                busy = false
                push()
                return
            }
            const map = { start: "CURRENT", drop: "DROPPED", resume: "CURRENT", pause: "PAUSED" }
            const status = map[p.a]
            if (!status) return
            busy = true
            try {
                setStatus(id, status)
                ctx.toast.success(status === "DROPPED" ? "Dropped" : status === "PAUSED" ? "Paused" : "Moved to Watching")
            }
            catch (e) {
                ctx.toast.error("Could not update AniList: " + String(e && e.message ? e.message : e))
            }
            busy = false
            push()
        })
    })
}
