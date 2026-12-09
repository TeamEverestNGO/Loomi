import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import RAPIER from '@dimforge/rapier3d-compat';

const FONT_URL =
  'https://cdn.jsdelivr.net/npm/three@0.169.0/examples/fonts/helvetiker_bold.typeface.json';

/**
 * Interactive 3D hanging keychain powered by Three.js + Rapier3D physics.
 * Charms swing in on mount and react to cursor movement.
 */
export default function HangingKeychain3D({
  letter = 'L',
  accentColor = 0xd96b27,
  className = 'h-48 w-full',
  cameraZ = 5.4,
}) {
  const hostRef = useRef(null);
  const canvasRef = useRef(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let disposed = false;
    let rafId = 0;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.05;
    pmrem.dispose();

    const rimLight = new THREE.DirectionalLight(0xffffff, 1.5);
    rimLight.position.set(-14, -8, -18);
    scene.add(rimLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    keyLight.position.set(6, 10, 12);
    scene.add(keyLight);

    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
    camera.position.set(0, 1.55, cameraZ);
    camera.lookAt(0, 1.35, 0);

    const updateSize = () => {
      const w = host.clientWidth || 260;
      const h = host.clientHeight || 180;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(host);

    const geometries = [];
    const materials = [];
    const textures = [];
    let world = null;
    let onPointerMove = null;
    let visObs = null;

    (async () => {
      const fontLoader = new FontLoader();
      const [, font] = await Promise.all([
        RAPIER.init(),
        new Promise((resolve) => {
          fontLoader.load(FONT_URL, resolve, undefined, () => resolve(null));
        }),
      ]);
      if (disposed) return;

      world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
      const G_NONE = 1 << 0;
      const G_TAGS = 1 << 1;
      const G_CHAIN = 1 << 2;
      const makeGroups = (mem, filt) => ((mem << 16) | filt) >>> 0;

      const steelRingMat = new THREE.MeshStandardMaterial({ color: 0xcfd3da, metalness: 1, roughness: 0.18 });
      const steelLinkMat = new THREE.MeshStandardMaterial({ color: 0xa9afba, metalness: 1, roughness: 0.2 });
      const cobaltBeadMat = new THREE.MeshPhysicalMaterial({ color: 0x1430e0, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04 });
      materials.push(steelRingMat, steelLinkMat, cobaltBeadMat);

      const startRingGeo = new THREE.TorusGeometry(0.12, 0.0144, 14, 28);
      startRingGeo.rotateY(Math.PI / 2);
      const endRingGeo = new THREE.TorusGeometry(0.08, 0.0096, 14, 28);
      endRingGeo.rotateY(Math.PI / 2);
      const steelLinkGeo = new THREE.TorusGeometry(0.062, 0.02, 10, 20);
      steelLinkGeo.scale(1, 1.5, 1);
      const beadLinkGeo = new THREE.SphereGeometry(0.068, 20, 20);
      const hangingLoopGeo = new THREE.TorusGeometry(0.075, 0.0225, 14, 28);
      hangingLoopGeo.rotateY(Math.PI / 2);
      const mainRingGeo = new THREE.TorusGeometry(0.5, 0.04, 20, 56);
      geometries.push(startRingGeo, endRingGeo, steelLinkGeo, beadLinkGeo, hangingLoopGeo, mainRingGeo);

      const mainRingMesh = new THREE.Mesh(mainRingGeo, steelRingMat);
      mainRingMesh.position.set(0, 3.2, 0);
      scene.add(mainRingMesh);

      const createHoloTexture = () => {
        const c = document.createElement('canvas');
        c.width = 128;
        c.height = 160;
        const ctx = c.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, 128, 160);
        ['#b8f1ff', '#c9b8ff', '#ffc2ec', '#fff1b8', '#b8ffd9', '#9fc4ff', '#e2b8ff'].forEach((col, idx, arr) =>
          grad.addColorStop(idx / (arr.length - 1), col),
        );
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 128, 160);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        textures.push(tex);
        return tex;
      };

      const createCassetteGroup = () => {
        const group = new THREE.Group();
        const shellGeo = new RoundedBoxGeometry(0.8, 1.02, 0.15, 4, 0.06);
        const shellMat = new THREE.MeshPhysicalMaterial({
          color: 0xe9eeff, roughness: 0.08, transmission: 1, thickness: 0.35, ior: 1.42,
          iridescence: 1, iridescenceIOR: 1.7, iridescenceThicknessRange: [180, 820], clearcoat: 1,
        });
        const labelGeo = new RoundedBoxGeometry(0.58, 0.8, 0.05, 3, 0.03);
        const labelMat = new THREE.MeshPhysicalMaterial({
          map: createHoloTexture(), metalness: 0.45, roughness: 0.18, iridescence: 1, clearcoat: 1,
        });
        const winGeo = new RoundedBoxGeometry(0.2, 0.5, 0.07, 3, 0.02);
        const winMat = new THREE.MeshPhysicalMaterial({ color: 0x2a3a8c, metalness: 0.3, roughness: 0.25, clearcoat: 1 });
        const reelGeo = new THREE.TorusGeometry(0.07, 0.026, 12, 24);
        const rTop = new THREE.Mesh(reelGeo, steelRingMat);
        rTop.position.set(0, 0.17, 0.03);
        const rBot = new THREE.Mesh(reelGeo, steelRingMat);
        rBot.position.set(0, -0.17, 0.03);
        const loop = new THREE.Mesh(hangingLoopGeo, steelRingMat);
        loop.position.set(0, 0.59, 0);
        group.add(new THREE.Mesh(shellGeo, shellMat), new THREE.Mesh(labelGeo, labelMat), new THREE.Mesh(winGeo, winMat), rTop, rBot, loop);
        geometries.push(shellGeo, labelGeo, winGeo, reelGeo);
        materials.push(shellMat, labelMat, winMat);
        return group;
      };

      const createBeadCharmGroup = () => {
        const group = new THREE.Group();
        const geo = new THREE.SphereGeometry(0.085, 24, 24);
        geometries.push(geo);
        group.add(new THREE.Mesh(geo, cobaltBeadMat));
        return group;
      };

      const createPearlRingGroup = () => {
        const group = new THREE.Group();
        const torusGeo = new THREE.TorusGeometry(0.33, 0.15, 28, 56);
        const pearlMat = new THREE.MeshPhysicalMaterial({
          color: 0xf7f4f2, metalness: 0.05, roughness: 0.26, iridescence: 0.9,
          sheen: 1, sheenColor: new THREE.Color(0xffe6f6), clearcoat: 1,
        });
        const loop = new THREE.Mesh(hangingLoopGeo, steelRingMat);
        loop.position.set(0, 0.56, 0);
        group.add(new THREE.Mesh(torusGeo, pearlMat), loop);
        geometries.push(torusGeo);
        materials.push(pearlMat);
        return group;
      };

      const createLetterGroup = () => {
        const group = new THREE.Group();
        const charMat = new THREE.MeshPhysicalMaterial({
          color: accentColor, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06,
        });
        materials.push(charMat);
        if (font) {
          const textGeo = new TextGeometry(letter, {
            font, size: letter.length > 1 ? 0.42 : 0.72, depth: 0.1, curveSegments: 8,
            bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.04, bevelSegments: 6,
          });
          textGeo.center();
          geometries.push(textGeo);
          group.add(new THREE.Mesh(textGeo, charMat));
        } else {
          const boxGeo = new RoundedBoxGeometry(0.55, 0.65, 0.16, 4, 0.08);
          geometries.push(boxGeo);
          group.add(new THREE.Mesh(boxGeo, charMat));
        }
        const loop = new THREE.Mesh(hangingLoopGeo, steelRingMat);
        loop.position.set(0, 0.54, 0);
        group.add(loop);
        return group;
      };

      const createHouseKeyGroup = () => {
        const group = new THREE.Group();
        const shape = new THREE.Shape();
        shape.absarc(0, 0.36, 0.21, -0.32 * Math.PI, 1.32 * Math.PI, false);
        shape.lineTo(-0.06, 0.12);
        shape.lineTo(-0.06, -0.62);
        shape.lineTo(0.01, -0.7);
        shape.lineTo(0.06, -0.66);
        shape.lineTo(0.11, -0.6);
        shape.lineTo(0.065, -0.52);
        shape.lineTo(0.11, -0.45);
        shape.lineTo(0.065, -0.37);
        shape.lineTo(0.11, -0.3);
        shape.lineTo(0.065, -0.22);
        shape.lineTo(0.11, -0.14);
        shape.lineTo(0.06, -0.08);
        shape.lineTo(0.06, 0.12);
        shape.closePath();
        const hole = new THREE.Path();
        hole.absarc(0, 0.44, 0.055, 0, Math.PI * 2, true);
        shape.holes.push(hole);

        const keyGeo = new THREE.ExtrudeGeometry(shape, {
          depth: 0.045, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 20,
        });
        keyGeo.translate(0, 0.065, -0.045 / 2);
        const keyMat = new THREE.MeshPhysicalMaterial({ color: 0xe4e6ea, metalness: 1, roughness: 0.16, clearcoat: 0.4 });
        const keyLoopGeo = new THREE.TorusGeometry(0.07, 0.021, 12, 24);
        keyLoopGeo.rotateY(Math.PI / 2);
        const loop = new THREE.Mesh(keyLoopGeo, steelRingMat);
        loop.position.set(0, 0.6, 0);
        group.add(new THREE.Mesh(keyGeo, keyMat), loop);
        geometries.push(keyGeo, keyLoopGeo);
        materials.push(keyMat);
        return group;
      };

      const charmSpecs = [
        { theta: -50, phi: -64, z: -0.2, collider: { type: 'cuboid', hx: 0.42, hy: 0.52, hz: 0.15 }, density: 1.4, offset: 0.64, links: 8, linkLen: 0.06, isBead: false, mesh: createCassetteGroup() },
        { theta: -18, phi: -16, z: 0.4, collider: { type: 'ball', r: 0.12 }, density: 30, offset: 0.22, links: 9, linkLen: 0.135, isBead: true, mesh: createBeadCharmGroup() },
        { theta: 14, phi: 10, z: 0.8, collider: { type: 'cuboid', hx: 0.5, hy: 0.5, hz: 0.12 }, density: 1.4, offset: 0.62, links: 9, linkLen: 0.06, isBead: false, mesh: createPearlRingGroup() },
        { theta: 40, phi: 46, z: 0.15, collider: { type: 'cuboid', hx: 0.42, hy: 0.48, hz: 0.12 }, density: 1.4, offset: 0.6, links: 10, linkLen: 0.06, isBead: false, mesh: createLetterGroup() },
        { theta: 84, phi: 88, z: -0.25, collider: { type: 'cuboid', hx: 0.22, hy: 0.64, hz: 0.05 }, density: 4, offset: 0.7, links: 9, linkLen: 0.06, isBead: false, mesh: createHouseKeyGroup() },
      ];

      const chains = [];
      const createDynamicBody = (x, y, z) => {
        const desc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(x, y, z)
          .setLinearDamping(2.3)
          .setAngularDamping(2.9)
          .setCanSleep(true);
        return world.createRigidBody(desc);
      };

      for (const spec of charmSpecs) {
        const thetaRad = ((spec.theta - 90) * Math.PI) / 180;
        const bx = 0.5 * Math.cos(thetaRad);
        const by = 3.2 + 0.5 * Math.sin(thetaRad);
        const anchorBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(bx, by, 0));

        const startRingBody = createDynamicBody(bx, by, 0);
        world.createCollider(
          RAPIER.ColliderDesc.cuboid(0.0144, 0.12, 0.12).setDensity(5).setCollisionGroups(makeGroups(G_CHAIN, G_TAGS | G_CHAIN)),
          startRingBody,
        );
        const startRingMesh = new THREE.Mesh(startRingGeo, steelRingMat);
        scene.add(startRingMesh);
        world.createImpulseJoint(RAPIER.JointData.spherical({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), anchorBody, startRingBody, true);

        const linkBodies = [];
        const smoothedDirs = [];
        for (let i = 0; i < spec.links; i++) {
          const lb = createDynamicBody(bx, by - 0.12 - i * spec.linkLen, 0);
          world.createCollider(RAPIER.ColliderDesc.ball(0.1).setDensity(1).setCollisionGroups(makeGroups(G_CHAIN, G_NONE)), lb);
          linkBodies.push(lb);
          smoothedDirs.push(new THREE.Vector3(0, -1, 0));
          world.createImpulseJoint(
            RAPIER.JointData.spherical({ x: 0, y: i === 0 ? -0.12 : -spec.linkLen, z: 0 }, { x: 0, y: 0, z: 0 }),
            i === 0 ? startRingBody : linkBodies[i - 1],
            lb,
            true,
          );
        }

        const instMesh = new THREE.InstancedMesh(spec.isBead ? beadLinkGeo : steelLinkGeo, spec.isBead ? cobaltBeadMat : steelLinkMat, spec.links);
        instMesh.frustumCulled = false;
        scene.add(instMesh);

        const endRingY = by - 0.12 - spec.links * spec.linkLen - 0.08;
        const endRingBody = createDynamicBody(bx, endRingY, 0);
        world.createCollider(
          RAPIER.ColliderDesc.cuboid(0.0096, 0.08, 0.08).setDensity(5).setCollisionGroups(makeGroups(G_CHAIN, G_TAGS | G_CHAIN)),
          endRingBody,
        );
        const endRingMesh = new THREE.Mesh(endRingGeo, steelRingMat);
        scene.add(endRingMesh);
        world.createImpulseJoint(RAPIER.JointData.spherical({ x: 0, y: -0.08, z: 0 }, { x: 0, y: 0, z: 0 }), linkBodies[linkBodies.length - 1], endRingBody, true);

        const charmBody = createDynamicBody(bx, endRingY - spec.offset, spec.z);
        const colDesc = spec.collider.type === 'ball'
          ? RAPIER.ColliderDesc.ball(spec.collider.r)
          : RAPIER.ColliderDesc.cuboid(spec.collider.hx, spec.collider.hy, spec.collider.hz);
        colDesc.setDensity(spec.density).setCollisionGroups(makeGroups(G_TAGS, G_TAGS));
        world.createCollider(colDesc, charmBody);
        scene.add(spec.mesh);
        world.createImpulseJoint(
          RAPIER.JointData.fixed({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: spec.offset, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }),
          endRingBody,
          charmBody,
          true,
        );

        const phiRad = ((spec.phi - 90) * Math.PI) / 180;
        charmBody.addForce({ x: 0.7 * Math.cos(phiRad), y: 0.7 * Math.sin(phiRad), z: spec.z }, true);

        chains.push({ isBead: spec.isBead, startRingBody, startRingMesh, linkBodies, smoothedDirs, instMesh, endRingBody, endRingMesh, charmBody, charmMesh: spec.mesh });
      }

      const _pA = new THREE.Vector3();
      const _pB = new THREE.Vector3();
      const _dir = new THREE.Vector3();
      const _up = new THREE.Vector3(0, 1, 0);
      const _linkQuat = new THREE.Quaternion();
      const _twistQuat = new THREE.Quaternion();
      const _scaleOne = new THREE.Vector3(1, 1, 1);
      const _mat4 = new THREE.Matrix4();
      const _raycaster = new THREE.Raycaster();
      const _ndc = new THREE.Vector2();
      const _planeZ0 = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
      const _hitP = new THREE.Vector3();

      const syncVisuals = (dt) => {
        for (const ch of chains) {
          const srP = ch.startRingBody.translation();
          const srR = ch.startRingBody.rotation();
          ch.startRingMesh.position.set(srP.x, srP.y, srP.z);
          ch.startRingMesh.quaternion.set(srR.x, srR.y, srR.z, srR.w);

          const erP = ch.endRingBody.translation();
          const erR = ch.endRingBody.rotation();
          ch.endRingMesh.position.set(erP.x, erP.y, erP.z);
          ch.endRingMesh.quaternion.set(erR.x, erR.y, erR.z, erR.w);

          const cmP = ch.charmBody.translation();
          const cmR = ch.charmBody.rotation();
          ch.charmMesh.position.set(cmP.x, cmP.y, cmP.z);
          ch.charmMesh.quaternion.set(cmR.x, cmR.y, cmR.z, cmR.w);

          const N = ch.linkBodies.length;
          const alpha = Math.min(1, 10 * dt);
          for (let i = 0; i < N; i++) {
            const tA = ch.linkBodies[i].translation();
            _pA.set(tA.x, tA.y, tA.z);
            if (i < N - 1) {
              const tB = ch.linkBodies[i + 1].translation();
              _pB.set(tB.x, tB.y, tB.z);
              _dir.subVectors(_pB, _pA);
            } else {
              const tPrev = ch.linkBodies[i - 1].translation();
              _pB.set(tPrev.x, tPrev.y, tPrev.z);
              _dir.subVectors(_pA, _pB);
            }
            if (_dir.lengthSq() > 1e-8) {
              _dir.normalize();
              ch.smoothedDirs[i].lerp(_dir, alpha).normalize();
            }
            if (ch.isBead) {
              _linkQuat.identity();
            } else {
              _linkQuat.setFromUnitVectors(_up, ch.smoothedDirs[i]);
              _twistQuat.setFromAxisAngle(_up, THREE.MathUtils.degToRad(i * 16 + (i % 2) * 90));
              _linkQuat.multiply(_twistQuat);
            }
            _mat4.compose(_pA, _linkQuat, _scaleOne);
            ch.instMesh.setMatrixAt(i, _mat4);
          }
          ch.instMesh.instanceMatrix.needsUpdate = true;
        }
      };

      if (reducedMotion) {
        for (let s = 0; s < 180; s++) {
          world.step();
          syncVisuals(1 / 60);
        }
        renderer.render(scene, camera);
        return;
      }

      let pointerInside = false;
      onPointerMove = (e) => {
        const rect = canvas.getBoundingClientRect();
        if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom && rect.height > 0 && rect.width > 0) {
          pointerInside = true;
          _ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          _ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        } else {
          pointerInside = false;
        }
      };
      window.addEventListener('pointermove', onPointerMove, { passive: true });

      let visible = true;
      visObs = new IntersectionObserver((entries) => { visible = entries[0]?.isIntersecting ?? true; }, { threshold: 0 });
      visObs.observe(host);

      let lastTime = performance.now();
      let acc = 0;
      const FIXED_DT = 1 / 60;

      const animate = (now) => {
        if (disposed) return;
        rafId = requestAnimationFrame(animate);
        if (!visible) { lastTime = now; return; }
        const dt = Math.min((now - lastTime) / 1000, 0.1);
        lastTime = now;
        acc += dt;
        while (acc >= FIXED_DT) {
          if (pointerInside) {
            camera.updateMatrixWorld();
            _raycaster.setFromCamera(_ndc, camera);
            if (_raycaster.ray.intersectPlane(_planeZ0, _hitP)) {
              for (const ch of chains) {
                const p = ch.charmBody.translation();
                const dx = p.x - _hitP.x;
                const dy = p.y - _hitP.y;
                const dz = p.z - _hitP.z;
                const d = Math.hypot(dx, dy, dz);
                if (d > 0 && d < 2) {
                  const factor = (4.0 * Math.pow(1 - d / 2, 2) * FIXED_DT) / d;
                  ch.charmBody.applyImpulse({ x: dx * factor, y: dy * factor, z: dz * factor }, true);
                }
              }
            }
          }
          world.step();
          acc -= FIXED_DT;
        }
        syncVisuals(dt || FIXED_DT);
        renderer.render(scene, camera);
      };
      rafId = requestAnimationFrame(animate);
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      visObs?.disconnect();
      if (onPointerMove) window.removeEventListener('pointermove', onPointerMove);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      envRT.dispose();
      renderer.dispose();
      world?.free();
    };
  }, [letter, accentColor, cameraZ]);

  return (
    <div ref={hostRef} className={`relative select-none overflow-hidden ${className}`}>
      <canvas ref={canvasRef} className="block h-full w-full" aria-hidden="true" />
    </div>
  );
}
