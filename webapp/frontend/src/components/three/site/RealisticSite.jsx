// The whole site: apartment block with a roof tank, underground tank, pump set, pipework and the control gear. Live levels drive it.
import { useMemo, useRef } from "react";
import * as THREE from "three";
import Building from "./Building.jsx";
import Ground from "./Ground.jsx";
import PumpSet from "./PumpSet.jsx";
import { PipeRun, Valve, WaterJet } from "./Pipes.jsx";
import { Clouds, HORIZON, Lights, Reflections, Skyline, Sky } from "./Surroundings.jsx";
import { OverheadTank, UndergroundTank } from "./Tanks.jsx";
import { DELIVERY, SITE, SUCTION } from "./layout.js";

// Black power cable from the control panel along the floor to the motor's terminal box
function Cable() {
  const geo = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      [4.55, 0.25, 1.62], [4.55, 0.05, 1.75], [2.4, 0.03, 1.72], [0.2, 0.03, 1.3], [-0.55, 0.06, 0.95], [-0.95, 0.5, 0.76], [-1.0, 0.98, 0.72],
    ].map((p) => new THREE.Vector3(...p)));
    return new THREE.TubeGeometry(curve, 60, 0.022, 8, false);
  }, []);
  return <mesh geometry={geo} castShadow><meshStandardMaterial color="#101418" roughness={0.6} /></mesh>;
}

export default function RealisticSite({ overhead, ground, motorOn, low, high, gmin, shadows }) {
  const ohSurface = useRef(SITE.oh.base), ugSurface = useRef(SITE.ug.inner.y0);
  const ohError = overhead != null && overhead < 0;
  const gError = ground != null && ground < 0;
  const ug = SITE.ug.inner;
  return (
    <>
      <fog attach="fog" args={[HORIZON, 26, 105]} />
      <Sky /><Clouds /><Skyline />
      <Reflections />
      <Lights shadows={shadows} />
      <Ground />
      <Building motorOn={motorOn} overhead={overhead} ground={ground} />
      <OverheadTank level={overhead} low={low} high={high} error={ohError} surfaceRef={ohSurface} />
      <UndergroundTank level={ground} gmin={gmin} error={gError} surfaceRef={ugSurface} />
      <PumpSet on={motorOn} />

      {/* suction: ground tank -> pump. delivery: pump -> up the building -> into the roof tank */}
      <PipeRun points={SUCTION} flowing={motorOn} flanges={[{ at: [-2.9, 0.55, 0.7], axis: "x" }]} />
      <mesh position={[-4.4, ug.y0 + 0.2, 0.7]} castShadow>
        <cylinderGeometry args={[0.07, 0.15, 0.26, 20]} /><meshStandardMaterial color="#b58b2a" metalness={0.6} roughness={0.4} />
      </mesh>
      <PipeRun points={DELIVERY} flowing={motorOn} clampEvery={1.35} flanges={[{ at: [-2.4, 0.97, 0.7], axis: "y" }, { at: [0.35, 7.1, 0.7], axis: "y" }]} />
      <Valve position={[0.35, 2.5, 0.7]} />
      {/* clamps from the riser to the wall */}
      {[1.2, 2.9, 4.2, 5.5, 6.8].map((y) => (
        <mesh key={y} position={[0.5, y, 0.7]} castShadow><boxGeometry args={[0.2, 0.05, 0.1]} /><meshStandardMaterial color="#59626b" metalness={0.6} roughness={0.45} /></mesh>
      ))}
      <WaterJet x={2.7} z={-0.8} topY={8.4} surfaceRef={ohSurface} on={motorOn} />
      <Cable />
    </>
  );
}
