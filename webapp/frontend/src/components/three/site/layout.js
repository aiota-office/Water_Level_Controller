// Where everything stands. x runs left to right, y is up, z comes toward the viewer. One unit is roughly a metre.
export const SITE = {
  slab: { x0: -80, x1: 80, z0: -4, z1: 1.9, bottom: -8 },
  // underground (ground) tank: outer box in the cut-away, and its inside
  ug: { x0: -8, x1: -4, z0: -2, y0: -2.6, inner: { x0: -7.85, x1: -4.15, y0: -2.4, y1: -0.3, z0: -1.85, z1: 1.78 } },
  building: { x0: 0.6, x1: 6.8, z0: -3, z1: 1.4, floors: 5, fh: 1.3 },
  // overhead tank on the roof (cylinder). shellH is the whole tank; waterH is the water at 100 %
  oh: { x: 3.2, z: -0.8, r: 0.95, base: 6.88, shellH: 1.7, waterH: 1.5 },
  pump: { x: -1.55, z: 0.7 },
};
SITE.roofY = SITE.building.floors * SITE.building.fh;     // 6.5

// Pipe routes (the water flows along each list, in order)
export const SUCTION = [[-4.4, -2.15, 0.7], [-4.4, 0.55, 0.7], [-2.88, 0.55, 0.7]];
export const DELIVERY = [[-2.4, 0.95, 0.7], [-2.4, 1.6, 0.7], [0.35, 1.6, 0.7], [0.35, 8.5, 0.7], [0.35, 8.5, -0.8], [2.7, 8.5, -0.8], [2.7, 8.42, -0.8]];
