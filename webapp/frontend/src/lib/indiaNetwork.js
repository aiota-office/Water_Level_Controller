// The installation network on the home-page map: every city connects to the nearest city that went live before it,
// so the lines grow outward from the first city. Used by the 3D map and by the flat fallback map.
export function parentsOf(cities) {
  return cities.map((c, i) => {
    if (i === 0) return null;
    let best = 0, dist = Infinity;
    for (let j = 0; j < i; j++) {
      const d = Math.hypot(c.x - cities[j].x, c.y - cities[j].y);
      if (d < dist) { best = j; dist = d; }
    }
    return { from: best, dist };
  });
}

// How far the story has got when city i lights up (p runs from 0 to 1)
export const litAt = (i, n) => ((i + 0.6) / n) * 0.94;
