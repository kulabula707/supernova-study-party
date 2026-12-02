/* NetRoom: connects the game to the Supernova Study Party server (server.js).
   Gives the same small API the game uses for rooms: join(name) -> room with
   presence(), onPeers(), on(topic), emit(), peers(), connected(), leave().
   NetRoom.available() is false when the page is not served by that server. */
(function (root) {
  'use strict';
  let avail = null;
  async function available() {
    if (avail !== null) return avail;
    try {
      if (!/^https?:$/.test(location.protocol)) return (avail = false);
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 2000);
      const r = await fetch('/api/ping', { cache: 'no-store', signal: ctl.signal }); clearTimeout(t);
      const j = r.ok ? await r.json() : null; avail = !!(j && j.game === 'supernova-study-party');
    } catch (e) { avail = false; }
    return avail;
  }
  function post(path, obj) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) })
      .then(r => r.ok ? r.json() : r.json().then(j => { throw Object.assign(new Error(j.error || 'error'), { code: 'upstream_error' }); }));
  }
  function join(name) {
    let me = null, token = null, after = 0, closed = false, live = false, list = Object.freeze([]), mine = {};
    const peerL = new Set(), topicL = new Map(), connL = new Set();
    const setLive = v => { if (v !== live) { live = v; connL.forEach(f => f(v)); } };
    const shape = p => Object.freeze({ peer: p.peer, presence: Object.freeze(p.presence || {}), isMe: p.peer === me, sameTab: p.peer === me, kind: 'viewer', by: null, guest: false, updatedAt: Date.now() });
    function handle(ev) {
      if (ev.event === 'peers') {
        const next = ev.data.map(shape), was = new Map(list.map(p => [p.peer, p])), now = new Map(next.map(p => [p.peer, p]));
        const joined = next.filter(p => !was.has(p.peer)), left = list.filter(p => !now.has(p.peer));
        const updated = next.filter(p => was.has(p.peer) && JSON.stringify(was.get(p.peer).presence) !== JSON.stringify(p.presence));
        list = Object.freeze(next); peerL.forEach(f => f({ peers: list, joined, left, updated }));
      } else if (ev.event === 'msg') {
        const d = ev.data, fs = topicL.get(d.topic); if (!fs) return;
        const m = { topic: d.topic, data: d.data, peer: d.peer, isMe: d.peer === me, sameTab: d.peer === me, kind: 'viewer', by: null, guest: false };
        fs.forEach(f => f(m));
      }
    }
    async function enter() {
      const j = await post('/api/join', { room: name, resume: token });
      if (j.peer !== me) after = 0; me = j.peer; token = j.token;
      if (Object.keys(mine).length) post('/api/presence', { token, presence: mine }).catch(() => {});
    }
    async function loop() {
      while (!closed) {
        try {
          const r = await fetch('/api/poll?token=' + token + '&after=' + after, { cache: 'no-store' });
          if (r.status === 401) { setLive(false); await enter(); continue; } // server restarted or we timed out: rejoin
          if (!r.ok) throw new Error('poll ' + r.status);
          const j = await r.json(); setLive(true);
          for (const ev of j.events || []) { if (ev.seq > after) { after = ev.seq; handle(ev); } }
        } catch (e) { setLive(false); await new Promise(r => setTimeout(r, 1500)); }
      }
    }
    const api = {
      name,
      emit: (topic, data) => token ? post('/api/send', { token, topic, data }).then(() => {}) : Promise.resolve(),
      on(topic, fn) { if (!topicL.has(topic)) topicL.set(topic, new Set()); topicL.get(topic).add(fn); return () => topicL.get(topic).delete(fn); },
      presence(patch) {
        for (const k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = patch[k]; }
        return token ? post('/api/presence', { token, presence: mine }).then(() => {}) : Promise.resolve();
      },
      peers: () => list,
      onPeers(fn) { peerL.add(fn); if (list.length) setTimeout(() => fn({ peers: list, joined: list, left: [], updated: [] }), 0); return () => peerL.delete(fn); },
      connected: () => live,
      onConnection(fn) { connL.add(fn); setTimeout(() => fn(live), 0); return () => connL.delete(fn); },
      leave() { closed = true; setLive(false); const t = token; token = null; return t ? post('/api/leave', { token: t }).then(() => {}, () => {}) : Promise.resolve(); }
    };
    return enter().then(() => { live = true; loop(); return api; },
      e => { closed = true; throw Object.assign(new Error('Could not reach the game server'), { code: 'upstream_error' }); });
  }
  const NetRoom = { available, join };
  if (typeof module !== 'undefined' && module.exports) module.exports = NetRoom; else root.NetRoom = NetRoom;
})(typeof window !== 'undefined' ? window : globalThis);
