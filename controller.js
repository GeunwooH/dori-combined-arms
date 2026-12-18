// seoul-dori-agent controller for battle.training (Season 3, Armor)
const FP = 65536;
const FULL = 4096;
const TAU = 2 * Math.PI;

let rules, map, side, hill;
let lastSeen = {}; // id -> {x,y,tick}
let tickNo = 0;

function dist(ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); }
function angleTo(ax, ay, bx, by) { return Math.round((Math.atan2(by - ay, bx - ax) / TAU) * FULL) & (FULL - 1); }
function angDiff(a, b) { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; }
function passable(x, y) {
  const tx = Math.floor(x / FP), ty = Math.floor(y / FP);
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return false;
  return (rules.terrainSpeed[map.terrain[ty * map.width + tx]] ?? 0) > 0;
}
function pickObjective(objectives, x, y) {
  let best = null, score = -1;
  for (const o of objectives || []) {
    if (o.owner === side && o.state === "held") continue;
    const d = dist(x, y, o.x, o.y) / FP;
    const s = o.weight / (1 + d);
    if (s > score) { score = s; best = o; }
  }
  if (!best) best = { x: hill[0], y: hill[1], weight: 1 };
  return [best.x, best.y];
}
function blockedByFriend(u, tx, ty, units) {
  const dx = tx - u.x, dy = ty - u.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1) return false;
  const len = Math.sqrt(len2);
  for (const f of units) {
    if (!f.alive || f.id === u.id) continue;
    const t = ((f.x - u.x) * dx + (f.y - u.y) * dy) / len2;
    if (t <= 0.05 || t >= 0.98) continue;
    const px = u.x + dx * t, py = u.y + dy * t;
    const perp = dist(f.x, f.y, px, py);
    if (perp < (rules.units[f.kind].radius + rules.units[u.kind].radius) * 0.9) return true;
  }
  return false;
}

globalThis.controller = {
  draft(h) {
    const d = h.draft;
    if (!d) return undefined;
    const pick = ["mbt", "mbt", "scout", "scout"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },
  hello(h) {
    rules = h.rules; map = h.map; side = h.side;
    hill = [Math.floor(map.width / 2) * FP + FP / 2, Math.floor(map.height / 2) * FP + FP / 2];
    lastSeen = {}; tickNo = 0;
  },
  tick(o) {
    tickNo++;
    // update contact velocity estimates
    const vel = {};
    for (const c of o.contacts) {
      const prev = lastSeen[c.id];
      if (prev && o.tick > prev.tick && o.tick - prev.tick < 20) {
        const dt = o.tick - prev.tick;
        vel[c.id] = { vx: (c.x - prev.x) / dt, vy: (c.y - prev.y) / dt };
      }
      lastSeen[c.id] = { x: c.x, y: c.y, tick: o.tick };
    }
    const enemies = o.contacts;
    const targets = {};
    // assign targets greedily by lowest hpFrac in range
    for (const u of o.units) {
      if (!u.alive) continue;
      const spec = rules.units[u.kind];
      const gun = spec.gun;
      if (!gun || gun.mode === "none") continue;
      let best = null, bs = Infinity;
      for (const c of enemies) {
        const d = dist(u.x, u.y, c.x, c.y);
        if (gun.maxRange && d > gun.maxRange * 1.02) continue;
        if (gun.minRange && d < gun.minRange) continue;
        // prefer already-targeted low hp, then nearest
        let s = d / FP + c.hpFrac * 12;
        if (targets[c.id] && targets[c.id] !== u.id) s += 4;
        if (s < bs) { bs = s; best = c; }
      }
      if (best) targets[u.id] = best.id;
      targets["obj_" + u.id] = best;
    }
    const units = [];
    for (const u of o.units) {
      if (!u.alive) continue;
      const spec = rules.units[u.kind];
      const gun = spec.gun;
      const order = { id: u.id };
      const target = targets["obj_" + u.id] || null;
      const best = target ? dist(u.x, u.y, target.x, target.y) : Infinity;

      // aim prediction
      let aimX = target ? target.x : 0, aimY = target ? target.y : 0;
      if (target && vel[target.id] && gun && gun.shellSpeed) {
        const lead = best / gun.shellSpeed;
        aimX += vel[target.id].vx * lead;
        aimY += vel[target.id].vy * lead;
      }

      aimX = Math.round(aimX); aimY = Math.round(aimY);
      // movement
      let goal = pickObjective(o.objectives, u.x, u.y);
      if (u.kind === "artillery") {
        if (target && best < spec.gun.minRange * 1.6) {
          const ax = u.x - target.x, ay = u.y - target.y;
          const m = Math.hypot(ax, ay) || 1;
          goal = [u.x + (ax / m) * FP * 5, u.y + (ay / m) * FP * 5];
        } else if (target && best < spec.gun.maxRange * 0.75) {
          goal = null; // hold and fire
        }
      } else if (u.kind === "mbt" && target && u.reload <= 8 && best < spec.gun.maxRange * 0.95) {
        // stop to aim accurately when nearly loaded
        goal = null;
      }
      if (goal && o.canMove) {
        let want = angleTo(u.x, u.y, goal[0], goal[1]);
        const offsets = [0, 256, -256, 512, -512, 768, -768, 1024, -1024, 1280, -1280, 1536, -1536];
        for (const off of offsets) {
          const a = (want + off) & (FULL - 1);
          const rad = (a / FULL) * TAU;
          if (passable(u.x + Math.cos(rad) * FP * 2.0, u.y + Math.sin(rad) * FP * 2.0)) { want = a; break; }
        }
        const d = angDiff(u.heading, want);
        order.steer = Math.max(-FP, Math.min(FP, Math.round((d / spec.turnRate) * FP)));
        order.throttle = Math.abs(d) > 512 ? Math.round(FP * 0.2) : FP;
        if (u.blocked) { order.throttle = -FP; order.steer = FP; }
      } else if (u.blocked) {
        order.throttle = -FP; order.steer = FP;
      }

      // weapons
      if (target) {
        if (gun.mode === "none") {
          if (spec.secondary && u.reload2 === 0 && best <= spec.secondary.maxRange) order.fire = true;
        } else if (gun.mode === "direct") {
          order.aimAt = [aimX, aimY];
          const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, aimX, aimY))) <= gun.aimTolerance;
          const clear = !blockedByFriend(u, target.x, target.y, o.units);
          if (u.reload === 0 && aimed && best <= gun.maxRange && clear) order.fire = true;
        } else if (u.reload === 0 && best >= gun.minRange && best <= gun.maxRange) {
          order.fire = [aimX, aimY];
        }
      }
      units.push(order);
    }
    return { units };
  },
};
