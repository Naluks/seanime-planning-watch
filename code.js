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
        const prefs = Object.assign({ staleDays: 30 }, load("prefs", {}))
        let ignored = load("ignored", {})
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

        function card(entry) {
            const m = entry.media
            const t = m.title || {}
            let aired = 0
            if (m.status === "RELEASING") aired = m.nextAiringEpisode && m.nextAiringEpisode.episode ? m.nextAiringEpisode.episode - 1 : 0
            else if (m.status === "FINISHED") aired = Number(m.episodes) || 0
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

        function build() {
            const entries = collectionEntries()
            const started = []
            const candidates = []
            for (let i = 0; i < entries.length; i++) {
                const e = entries[i]
                const c = card(e)
                if (c.listStatus === "PLANNING" && (c.mediaStatus === "RELEASING" || c.mediaStatus === "FINISHED") && !ignored[c.id]) started.push(c)
                else if ((c.listStatus === "CURRENT" || c.listStatus === "PAUSED") && !ignored[c.id]) candidates.push(c)
            }
            started.sort((a, b) => (a.mediaStatus === b.mediaStatus ? b.year - a.year : a.mediaStatus === "RELEASING" ? -1 : 1))
            let stale = []
            let staleError = ""
            try {
                const ages = staleMap(prefs.staleDays)
                candidates.forEach((c) => {
                    const d = ages[c.id]
                    if (d !== undefined && d >= prefs.staleDays) {
                        c.days = d
                        stale.push(c)
                    }
                })
                stale.sort((a, b) => b.days - a.days)
            }
            catch (e) {
                staleError = getToken() ? String(e && e.message ? e.message : e) : "Seanime has no AniList token, log in to AniList first."
            }
            return { started: started, stale: stale, staleError: staleError, staleDays: prefs.staleDays, ignoredCount: Object.keys(ignored).length }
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
                + ":root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;padding:1.25rem 1.5rem 3rem;background:transparent;color:#e4e4e7;font:14px/1.4 Inter,system-ui,sans-serif}"
                + "h1{font-size:1.6rem;margin:0 0 .25rem}.sub{color:#a1a1aa;margin-bottom:1rem}"
                + ".tabs{display:flex;gap:.5rem;margin:1rem 0;flex-wrap:wrap;align-items:center}"
                + ".tab{padding:.45rem .9rem;border-radius:.6rem;background:rgba(255,255,255,.06);cursor:pointer;border:1px solid rgba(255,255,255,.08)}.tab.on{background:#6152df;border-color:#6152df;color:#fff}"
                + ".sp{flex:1}select,button{font:inherit;color:#e4e4e7;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:.5rem;padding:.35rem .6rem;cursor:pointer}"
                + ".grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(25rem,1fr));gap:1rem}"
                + ".it{display:flex;gap:.9rem;padding:.7rem;border-radius:.8rem;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07)}"
                + ".it img{width:5.2rem;height:7.4rem;object-fit:cover;border-radius:.5rem;flex:none;background:#161616;cursor:pointer}"
                + ".bd{display:flex;flex-direction:column;gap:.25rem;min-width:0;flex:1}.ti{font-weight:600;color:#fff;cursor:pointer;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.ti:hover{text-decoration:underline}"
                + ".meta{color:#a1a1aa;font-size:.8rem}.pill{display:inline-block;padding:.1rem .5rem;border-radius:9999px;font-size:.72rem;font-weight:700;background:rgba(97,82,223,.3);color:#c4b9ff;margin-right:.3rem}.pill.g{background:rgba(34,197,94,.25);color:#86efac}.pill.o{background:rgba(245,158,11,.25);color:#fcd34d}"
                + ".ac{display:flex;gap:.4rem;margin-top:auto;flex-wrap:wrap}.ac button{font-size:.78rem;padding:.25rem .55rem}.ac button:hover{background:rgba(255,255,255,.16)}"
                + ".note{padding:2rem 0;color:#a1a1aa}.err{color:#fca5a5}"
                + "</style></head><body>"
                + "<h1>Planning Watch</h1><div class=\"sub\">Planning anime that have started airing, and entries you stopped touching.</div>"
                + "<div class=\"tabs\"><div class=\"tab on\" id=\"t1\" data-tab=\"started\"></div><div class=\"tab\" id=\"t2\" data-tab=\"stale\"></div><span class=\"sp\"></span>"
                + "<span id=\"daysBox\" style=\"display:none\">Untouched for <select id=\"days\"><option>7</option><option>14</option><option>30</option><option>60</option><option>90</option><option>180</option></select> days</span>"
                + "<button id=\"reload\">Refresh</button><button id=\"unign\" style=\"display:none\"></button></div>"
                + "<div id=\"out\"><div class=\"note\">Loading...</div></div>"
                + "<script>"
                + "var D=null,tab='started';"
                + "function esc(s){return String(s).replace(/[&<>\"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]})}"
                + "function fmt(f){return ({TV:'TV',TV_SHORT:'TV short',MOVIE:'Movie',SPECIAL:'Special',OVA:'OVA',ONA:'ONA'})[f]||f}"
                + "function item(c,kind){var p=[];"
                + "if(kind==='started'){p.push(c.mediaStatus==='RELEASING'?'<span class=\"pill g\">Airing</span>':'<span class=\"pill\">Finished</span>');}"
                + "else{p.push('<span class=\"pill o\">'+c.days+' days</span><span class=\"pill\">'+(c.listStatus==='PAUSED'?'Paused':'Watching')+'</span>');}"
                + "var line=[];if(c.year)line.push(c.year);if(c.format)line.push(fmt(c.format));"
                + "if(kind==='started'){line.push(c.aired?c.aired+' episode'+(c.aired===1?'':'s')+' out':'');}else{line.push(c.progress+(c.total?'/'+c.total:'')+' watched');}"
                + "var act=kind==='started'?'<button data-a=\"start\" data-id=\"'+c.id+'\">Start watching</button><button data-a=\"drop\" data-id=\"'+c.id+'\">Drop</button><button data-a=\"ign\" data-id=\"'+c.id+'\">Ignore</button>'"
                + ":(c.listStatus==='PAUSED'?'<button data-a=\"resume\" data-id=\"'+c.id+'\">Resume</button>':'<button data-a=\"pause\" data-id=\"'+c.id+'\">Pause</button>')+'<button data-a=\"drop\" data-id=\"'+c.id+'\">Drop</button><button data-a=\"ign\" data-id=\"'+c.id+'\">Ignore</button>';"
                + "return '<div class=\"it\"><img data-a=\"open\" data-id=\"'+c.id+'\" src=\"'+esc(c.cover)+'\" alt=\"\"><div class=\"bd\"><div class=\"ti\" data-a=\"open\" data-id=\"'+c.id+'\">'+esc(c.title)+'</div><div>'+p.join('')+'</div><div class=\"meta\">'+esc(line.filter(Boolean).join(' | '))+'</div><div class=\"ac\">'+act+'</div></div></div>';}"
                + "function draw(){if(!D)return;"
                + "document.getElementById('t1').textContent='Started releasing ('+D.started.length+')';"
                + "document.getElementById('t2').textContent='Stale ('+D.stale.length+')';"
                + "document.getElementById('t1').className='tab'+(tab==='started'?' on':'');document.getElementById('t2').className='tab'+(tab==='stale'?' on':'');"
                + "document.getElementById('daysBox').style.display=tab==='stale'?'inline':'none';document.getElementById('days').value=String(D.staleDays);"
                + "var u=document.getElementById('unign');u.style.display=D.ignoredCount?'inline-block':'none';u.textContent='Show ignored ('+D.ignoredCount+')';"
                + "var list=D[tab],o=document.getElementById('out');"
                + "if(tab==='stale'&&D.staleError){o.innerHTML='<div class=\"note err\">Could not check stale entries: '+esc(D.staleError)+'</div>';return;}"
                + "if(!list.length){o.innerHTML='<div class=\"note\">'+(tab==='started'?'No Planning anime have started releasing.':'Nothing has been untouched for '+D.staleDays+' days.')+'</div>';return;}"
                + "o.innerHTML='<div class=\"grid\">'+list.map(function(c){return item(c,tab)}).join('')+'</div>';}"
                + "window.webview.on('pw:data',function(d){D=d;draw();});"
                + "window.webview.on('pw:busy',function(b){if(b)document.getElementById('out').style.opacity='.5';else document.getElementById('out').style.opacity='1';});"
                + "document.addEventListener('click',function(e){var t=e.target.closest('[data-tab],[data-a],#reload,#unign');if(!t)return;"
                + "if(t.dataset.tab){tab=t.dataset.tab;draw();return;}"
                + "if(t.id==='reload'){window.webview.send('pw:reload',{});return;}"
                + "if(t.id==='unign'){window.webview.send('pw:unignore',{});return;}"
                + "window.webview.send('pw:act',{a:t.dataset.a,id:Number(t.dataset.id)});});"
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
        function push() {
            busyState.set(true)
            ctx.setTimeout(() => {
                try {
                    const d = build()
                    d.seq = ++seq
                    dataState.set(d)
                }
                catch (e) {
                    console.warn("planning-watch: could not build the page", e)
                    dataState.set({ started: [], stale: [], staleError: String(e && e.message ? e.message : e), staleDays: prefs.staleDays, ignoredCount: 0, seq: ++seq })
                }
                busyState.set(false)
            }, 20)
        }

        wv.channel.on("pw:ready", () => push())
        wv.channel.on("pw:reload", () => {
            try { $anilist.refreshAnimeCollection() } catch (e) {}
            push()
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
