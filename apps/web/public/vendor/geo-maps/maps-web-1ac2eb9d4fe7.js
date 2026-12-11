const Tt = 0.0033528106647474805, Be = 6378137 * (1 - Tt), Xe = Tt * (2 - Tt), De = 52 * Math.PI / 180, zt = 16 * Math.PI / 180, ke = 45, tt = 18e6, Ft = 4 * Math.PI / 180, nt = 88 * Math.PI / 180, on = 12, Gt = 2500;
function oe(l, e, n = 0) {
  const t = l * Math.PI / 180, i = e * Math.PI / 180, a = Math.sin(i), s = Math.cos(i), r = Math.sin(t), o = Math.cos(t), d = 6378137 / Math.sqrt(1 - Xe * a * a), c = (d + n) * s;
  return [c * o, c * r, (d * (1 - Xe) + n) * a];
}
const ln = (6378137 * 6378137 - Be * Be) / (Be * Be);
function kt(l) {
  const [e, n, t] = l, i = Math.hypot(e, n);
  if (i < 1e-6)
    return { lonDeg: 0, latDeg: t >= 0 ? 90 : -90, altM: Math.abs(t) - Be };
  const a = Math.atan2(t * 6378137, i * Be), s = Math.sin(a), r = Math.cos(a), o = Math.atan2(
    t + ln * Be * s * s * s,
    i - Xe * 6378137 * r * r * r
  ), d = Math.atan2(n, e), c = Math.sin(o), h = Math.cos(o), g = 6378137 / Math.sqrt(1 - Xe * c * c), v = Math.abs(h) > 1e-5 ? i / h - g : t / c - g * (1 - Xe);
  return {
    lonDeg: d * 180 / Math.PI,
    latDeg: o * 180 / Math.PI,
    altM: v
  };
}
function Ee(l, e) {
  const n = l * Math.PI / 180, t = e * Math.PI / 180, i = Math.sin(n), a = Math.cos(n), s = Math.sin(t), r = Math.cos(t);
  return {
    east: [-i, a, 0],
    north: [-s * a, -s * i, r],
    up: [r * a, r * i, s]
  };
}
function it(l) {
  let e = (l + Math.PI) % (2 * Math.PI);
  return e < 0 && (e += 2 * Math.PI), e - Math.PI;
}
class cn {
  // Pivot target in geodetic WGS84 (`f64`) — defaults to San Francisco Financial District / Ferry Bldg
  targetLonDeg = -122.4005;
  targetLatDeg = 37.7935;
  targetAltM = 18;
  elevationOffsetM = 0;
  // Canonical ground-scale range (`52°` reference FOV) & spherical orientation
  viewMode = "3d";
  map2dBlend = 0;
  // `0.0` = 3D photorealistic oblique, `1.0` = 2D direction-style top-down
  fovDistScale = 1;
  rangeM = 2350;
  headingRad = -0.52;
  // Looking NW across Embarcadero -> FiDi -> Nob Hill -> Golden Gate
  tiltRad = 58 * Math.PI / 180;
  fovYRad = De;
  // Smooth damped targets for 60/120Hz transitions
  desiredLon = this.targetLonDeg;
  desiredLat = this.targetLatDeg;
  desiredRange = this.rangeM;
  desiredHeading = this.headingRad;
  desiredTilt = this.tiltRad;
  desiredElevationOffsetM = 0;
  savedTilt3dRad = this.tiltRad;
  isFocusedOnTarget = !1;
  // Computed per-frame `f64` ECEF eye position & `f32` RTE Reverse-Z matrices
  eyeEcef = [0, 0, 0];
  forwardEcef = [0, 0, 1];
  rightEcef = [1, 0, 0];
  upEcef = [0, 1, 0];
  nearM = 2;
  viewMatrixRte = new Float32Array(16);
  projMatrixRevZ = new Float32Array(16);
  viewProjRte = new Float32Array(16);
  invViewProjRte = new Float32Array(16);
  frustumPlanesRte = [];
  isMovingFast = !1;
  isAnimating = !0;
  get headingDegNormalized() {
    let e = this.headingRad * 180 / Math.PI % 360;
    return e < 0 && (e += 360), e;
  }
  setViewMode(e) {
    this.viewMode !== e && (this.viewMode = e, e === "2d" ? (this.desiredTilt > 0.18 && (this.savedTilt3dRad = this.desiredTilt), this.desiredTilt = 0, this.desiredElevationOffsetM = 0) : this.desiredTilt = Math.max(25 * Math.PI / 180, this.savedTilt3dRad));
  }
  toggleViewMode() {
    const e = this.viewMode === "3d" ? "2d" : "3d";
    return this.setViewMode(e), e;
  }
  rotateByDeg(e) {
    this.desiredHeading = this.desiredHeading + e * Math.PI / 180;
  }
  /**
   * Tight-circle rotation (`Ctrl+Scroll` / `Ctrl+Drag`):
   * - When zoomed onto a clicked building (`isFocusedOnTarget` & close range), orbits cleanly
   *   around the building so it stays dead-center in frame.
   * - When free-roaming at city/street scale, rotates around a much tighter pivot in front of the
   *   eye (`<= 65 m` radius instead of sweeping kilometers across the city).
   */
  rotateTightByRad(e, n = 0) {
    const t = this.desiredHeading, i = t + e;
    if (this.desiredHeading = i, this.viewMode === "2d") {
      this.desiredTilt = 0;
      return;
    }
    const a = this.desiredRange * Math.sin(this.desiredTilt);
    if (!(this.isFocusedOnTarget && a <= 140) && a > 1 && Math.abs(e) > 1e-6) {
      const r = Math.min(a * 0.2, 65), o = a - r, d = o * (Math.sin(i) - Math.sin(t)), c = o * (Math.cos(i) - Math.cos(t)), h = 111132.92, g = Math.max(1e3, 111412.84 * Math.cos(this.desiredLat * Math.PI / 180));
      this.desiredLon += d / g, this.desiredLat = Math.max(-85, Math.min(85, this.desiredLat + c / h));
    }
    Math.abs(n) > 1e-6 && (this.desiredTilt = Math.max(
      Ft,
      Math.min(nt, this.desiredTilt + n)
    ), this.savedTilt3dRad = this.desiredTilt);
  }
  rotateTightByDeg(e) {
    this.rotateTightByRad(e * Math.PI / 180, 0);
  }
  /** Move camera and look target straight up/down in the local Z (vertical) direction. */
  adjustElevationM(e) {
    this.viewMode === "2d" || !Number.isFinite(e) || Math.abs(e) < 1e-4 || (this.desiredElevationOffsetM = Math.max(
      0,
      Math.min(Gt, this.desiredElevationOffsetM + e)
    ));
  }
  /** Altitude-proportional Z step (`+1` up, `-1` down) for smooth elevator keys/buttons/scroll. */
  adjustElevationStep(e, n = 1) {
    const t = Math.max(8, Math.min(220, (this.desiredRange + this.desiredElevationOffsetM) * 0.09));
    this.adjustElevationM(e * t * n);
  }
  setElevationOffsetM(e) {
    Number.isFinite(e) && (this.desiredElevationOffsetM = Math.max(0, Math.min(Gt, e)));
  }
  get targetElevationOffsetM() {
    return this.desiredElevationOffsetM;
  }
  setHeadingDeg(e) {
    const n = e * Math.PI / 180;
    this.desiredHeading = this.headingRad + it(n - this.headingRad);
  }
  resetNorth() {
    this.setHeadingDeg(0);
  }
  jumpTo(e, n, t, i, a) {
    const s = Math.max(-180, Math.min(180, e)), r = Math.max(-85, Math.min(85, n)), o = Math.max(ke, Math.min(tt, t));
    if (this.targetLonDeg = s, this.targetLatDeg = r, this.rangeM = o, this.desiredLon = s, this.desiredLat = r, this.desiredRange = o, this.elevationOffsetM = 0, this.desiredElevationOffsetM = 0, this.isFocusedOnTarget = !1, i !== void 0 && (this.headingRad = i * Math.PI / 180, this.desiredHeading = this.headingRad), a !== void 0) {
      const d = Math.max(0, Math.min(nt, a * Math.PI / 180));
      d > 0.18 && (this.savedTilt3dRad = d), this.desiredTilt = this.viewMode === "2d" ? 0 : d, this.tiltRad = this.desiredTilt;
    }
  }
  flyTo(e, n, t, i, a, s = !1) {
    const r = Math.max(-180, Math.min(180, e)), o = Math.max(-85, Math.min(85, n)), d = Math.max(ke, Math.min(tt, t)), h = Math.hypot(r - this.targetLonDeg, o - this.targetLatDeg) > 0.6 && this.rangeM < 45e4 && d < 25e4;
    if (this.desiredLon = r, this.desiredLat = o, this.desiredRange = d, this.desiredElevationOffsetM = 0, this.isFocusedOnTarget = s, h ? (this.targetLonDeg = r, this.targetLatDeg = o, this.rangeM = d * 1.18, i !== void 0 && (this.headingRad = i * Math.PI / 180, this.desiredHeading = this.headingRad)) : i !== void 0 && this.setHeadingDeg(i), a !== void 0) {
      const g = Math.max(0, Math.min(nt, a * Math.PI / 180));
      g > 0.18 && (this.savedTilt3dRad = g), this.desiredTilt = this.viewMode === "2d" ? 0 : g, h && (this.tiltRad = this.desiredTilt);
    }
  }
  /**
   * Smoothly flies so `(lonDeg, latDeg)` lands centered in the visible canvas region to the left
   * of an overlaying right-side detail drawer (`rightInsetPx` pixels wide).
   */
  flyToOffset(e, n, t, i, a, s, r, o = !1) {
    const d = Math.max(ke, Math.min(tt, t)), c = s !== void 0 ? s * Math.PI / 180 : this.desiredHeading;
    let h = e, g = n;
    if (a > 1 && i > 1) {
      const v = 2 * d * Math.tan(De * 0.5) / Math.max(1, i), M = a * 0.5 * v, R = M * Math.cos(c), k = -M * Math.sin(c), u = 111132.92, x = Math.max(1e3, 111412.84 * Math.cos(n * Math.PI / 180));
      h = Math.max(-180, Math.min(180, e + R / x)), g = Math.max(-85, Math.min(85, n + k / u));
    }
    this.flyTo(h, g, d, s, r, o);
  }
  panScreenDelta(e, n, t) {
    this.isFocusedOnTarget = !1;
    const i = 2 * this.desiredRange * Math.tan(De * 0.5) / Math.max(1, t), a = Math.cos(this.desiredHeading), s = Math.sin(this.desiredHeading), r = 1 / Math.max(0.28, Math.cos(this.desiredTilt)), o = -e * i, d = n * i * r, c = o * a + d * s, h = -o * s + d * a, g = 111132.92, v = Math.max(1e3, 111412.84 * Math.cos(this.desiredLat * Math.PI / 180));
    this.desiredLon += c / v, this.desiredLat = Math.max(-85, Math.min(85, this.desiredLat + h / g));
  }
  orbitDelta(e, n) {
    this.desiredHeading += e, this.viewMode === "2d" ? this.desiredTilt = 0 : (this.desiredTilt = Math.max(
      Ft,
      Math.min(nt, this.desiredTilt + n)
    ), this.savedTilt3dRad = this.desiredTilt);
  }
  moveForwardMeters(e) {
    if (!Number.isFinite(e) || Math.abs(e) < 1e-4) return;
    const n = Math.sin(this.desiredHeading), t = Math.cos(this.desiredHeading), i = e * n, a = e * t, s = 111132.92, r = Math.max(1e3, 111412.84 * Math.cos(this.desiredLat * Math.PI / 180));
    this.desiredLon += i / r, this.desiredLat = Math.max(-85, Math.min(85, this.desiredLat + a / s));
  }
  zoomFactor(e) {
    if (e < 1 && this.viewMode === "3d") {
      const n = Math.min(0.45, 1 - e), t = this.desiredRange * e, i = Math.sin(this.desiredTilt);
      if (t < ke) {
        const a = (ke - t) * 2.4 * Math.max(0.35, i);
        this.desiredRange = ke, this.moveForwardMeters(a);
        return;
      }
      if (this.desiredTilt > 55 * Math.PI / 180 && this.desiredRange < 600) {
        const a = 0.42 * Math.pow(i, 3), s = this.desiredRange * n;
        this.moveForwardMeters(s * a), this.desiredRange = Math.max(ke, this.desiredRange - s * (1 - a));
        return;
      }
    } else if (e > 1 && this.viewMode === "3d" && this.desiredRange > 3e3) {
      const n = 68 * Math.PI / 180;
      this.desiredTilt > n && (this.desiredTilt = Math.max(n, this.desiredTilt - (e - 1) * 0.35), this.savedTilt3dRad = this.desiredTilt);
    }
    this.desiredRange = Math.max(ke, Math.min(tt, this.desiredRange * e));
  }
  update(e, n, t) {
    const i = Math.min(0.1, Math.max(1e-3, e)), a = 1 - Math.exp(-i * 15), s = 1 - Math.exp(-i * 11), r = this.rangeM, o = this.targetLonDeg, d = this.targetLatDeg;
    this.targetLonDeg += (this.desiredLon - this.targetLonDeg) * a, this.targetLatDeg += (this.desiredLat - this.targetLatDeg) * a, this.rangeM += (this.desiredRange - this.rangeM) * a, this.headingRad += it(this.desiredHeading - this.headingRad) * a, this.tiltRad += (this.desiredTilt - this.tiltRad) * a, this.elevationOffsetM += (this.desiredElevationOffsetM - this.elevationOffsetM) * a;
    const c = this.viewMode === "2d" ? 1 : 0;
    this.map2dBlend += (c - this.map2dBlend) * s, Math.abs(this.desiredLon - this.targetLonDeg) < 1e-9 && (this.targetLonDeg = this.desiredLon), Math.abs(this.desiredLat - this.targetLatDeg) < 1e-9 && (this.targetLatDeg = this.desiredLat), Math.abs(this.desiredRange - this.rangeM) < 1e-3 && (this.rangeM = this.desiredRange), Math.abs(it(this.desiredHeading - this.headingRad)) < 1e-5 ? this.headingRad = this.desiredHeading : this.desiredHeading = this.headingRad + it(this.desiredHeading - this.headingRad), Math.abs(this.desiredTilt - this.tiltRad) < 1e-5 && (this.tiltRad = this.desiredTilt), Math.abs(this.desiredElevationOffsetM - this.elevationOffsetM) < 0.02 && (this.elevationOffsetM = this.desiredElevationOffsetM), Math.abs(c - this.map2dBlend) < 1e-4 && (this.map2dBlend = c), this.isAnimating = this.targetLonDeg !== this.desiredLon || this.targetLatDeg !== this.desiredLat || this.rangeM !== this.desiredRange || this.headingRad !== this.desiredHeading || this.tiltRad !== this.desiredTilt || this.elevationOffsetM !== this.desiredElevationOffsetM || this.map2dBlend !== c;
    const h = Math.max(0, Math.min(1, (Math.log10(Math.max(1, this.rangeM)) - 5) / 1.4)), g = zt + (48 * Math.PI / 180 - zt) * h;
    this.fovYRad = De + (g - De) * this.map2dBlend, this.fovDistScale = Math.tan(De * 0.5) / Math.tan(this.fovYRad * 0.5);
    const v = this.rangeM * this.fovDistScale, M = Math.abs(this.rangeM - r) / Math.max(1, this.rangeM), R = Math.hypot(this.targetLonDeg - o, this.targetLatDeg - d) * 111e3;
    this.isMovingFast = M > 0.015 || R > this.rangeM * 0.025;
    const k = t ? Math.max(0, t(this.targetLonDeg, this.targetLatDeg)) : 0, u = k + 2.5 + this.elevationOffsetM * (1 - this.map2dBlend);
    this.targetAltM += (u - this.targetAltM) * Math.min(1, a * 1.5), Math.abs(u - this.targetAltM) < 0.02 ? this.targetAltM = u : this.isAnimating = !0;
    const x = k + (this.targetAltM - k) * (1 - this.map2dBlend * 0.85), p = oe(this.targetLonDeg, this.targetLatDeg, x), m = Ee(this.targetLonDeg, this.targetLatDeg), w = Math.max(0, Math.min(1, (Math.log10(Math.max(1, this.rangeM)) - 4.78) / 1.05)), B = this.tiltRad * (1 - w), T = Math.sin(this.headingRad), L = Math.cos(this.headingRad), A = Math.sin(B), E = Math.cos(B), D = -T * A * v, O = -L * A * v, b = E * v;
    this.eyeEcef = [
      p[0] + m.east[0] * D + m.north[0] * O + m.up[0] * b,
      p[1] + m.east[1] * D + m.north[1] * O + m.up[1] * b,
      p[2] + m.east[2] * D + m.north[2] * O + m.up[2] * b
    ];
    const y = kt(this.eyeEcef), j = t ? Math.max(0, t(y.lonDeg, y.latDeg)) : k, Y = Math.max(j, k * 0.25 + j * 0.75) + on;
    if (y.altM < Y) {
      const pe = Y - y.altM, ve = Ee(y.lonDeg, y.latDeg).up;
      this.eyeEcef = [
        this.eyeEcef[0] + ve[0] * pe,
        this.eyeEcef[1] + ve[1] * pe,
        this.eyeEcef[2] + ve[2] * pe
      ];
    }
    const te = T * A * m.east[0] + L * A * m.north[0] - E * m.up[0], Z = T * A * m.east[1] + L * A * m.north[1] - E * m.up[1], _ = T * A * m.east[2] + L * A * m.north[2] - E * m.up[2], V = Math.hypot(te, Z, _) || 1, I = [te / V, Z / V, _ / V], $ = m.east[0] * L - m.north[0] * T, K = m.east[1] * L - m.north[1] * T, q = m.east[2] * L - m.north[2] * T, H = Math.hypot($, K, q) || 1, z = [$ / H, K / H, q / H], Q = [
      z[1] * I[2] - z[2] * I[1],
      z[2] * I[0] - z[0] * I[2],
      z[0] * I[1] - z[1] * I[0]
    ];
    this.forwardEcef = I, this.rightEcef = z, this.upEcef = Q;
    const X = this.viewMatrixRte;
    X[0] = z[0], X[1] = Q[0], X[2] = -I[0], X[3] = 0, X[4] = z[1], X[5] = Q[1], X[6] = -I[1], X[7] = 0, X[8] = z[2], X[9] = Q[2], X[10] = -I[2], X[11] = 0, X[12] = 0, X[13] = 0, X[14] = 0, X[15] = 1, this.nearM = Math.max(1.5, Math.min(8e3, v * 4e-3));
    const ce = 1 / Math.tan(this.fovYRad * 0.5), le = this.projMatrixRevZ;
    le.fill(0), le[0] = ce / Math.max(0.05, n), le[5] = ce, le[10] = 0, le[11] = -1, le[14] = this.nearM, dn(this.viewProjRte, le, X), fn(this.invViewProjRte, this.viewProjRte), this.frustumPlanesRte = hn(this.viewProjRte);
  }
  /** Projects a world `ECEF` coordinate to `[screenX, screenY, ndcDepth, behindCamera]`. */
  projectEcefToScreen(e, n, t) {
    const i = e[0] - this.eyeEcef[0], a = e[1] - this.eyeEcef[1], s = e[2] - this.eyeEcef[2];
    if (e[0] * -i + e[1] * -a + e[2] * -s <= -8e11)
      return { x: -9999, y: -9999, ndcZ: 0, visible: !1 };
    const r = this.viewProjRte, o = r[0] * i + r[4] * a + r[8] * s + r[12], d = r[1] * i + r[5] * a + r[9] * s + r[13], c = r[2] * i + r[6] * a + r[10] * s + r[14], h = r[3] * i + r[7] * a + r[11] * s + r[15];
    if (h <= 0.01) return { x: -9999, y: -9999, ndcZ: 0, visible: !1 };
    const g = o / h, v = d / h, M = c / h;
    return {
      x: (g * 0.5 + 0.5) * n,
      y: (0.5 - v * 0.5) * t,
      ndcZ: M,
      visible: g >= -1.1 && g <= 1.1 && v >= -1.1 && v <= 1.1 && M > 0
    };
  }
}
function dn(l, e, n) {
  for (let t = 0; t < 4; t++) {
    const i = n[t * 4 + 0], a = n[t * 4 + 1], s = n[t * 4 + 2], r = n[t * 4 + 3];
    for (let o = 0; o < 4; o++)
      l[t * 4 + o] = e[0 + o] * i + e[4 + o] * a + e[8 + o] * s + e[12 + o] * r;
  }
}
function hn(l) {
  const e = (n, t, i, a) => {
    const s = Math.hypot(n, t, i) || 1;
    return { nx: n / s, ny: t / s, nz: i / s, d: a / s };
  };
  return [
    e(l[3] + l[0], l[7] + l[4], l[11] + l[8], l[15] + l[12]),
    // Left
    e(l[3] - l[0], l[7] - l[4], l[11] - l[8], l[15] - l[12]),
    // Right
    e(l[3] + l[1], l[7] + l[5], l[11] + l[9], l[15] + l[13]),
    // Bottom
    e(l[3] - l[1], l[7] - l[5], l[11] - l[9], l[15] - l[13]),
    // Top
    e(l[3] - l[2], l[7] - l[6], l[11] - l[10], l[15] - l[14])
    // Near (`z <= w`)
  ];
}
function fn(l, e) {
  const n = e[0], t = e[1], i = e[2], a = e[3], s = e[4], r = e[5], o = e[6], d = e[7], c = e[8], h = e[9], g = e[10], v = e[11], M = e[12], R = e[13], k = e[14], u = e[15], x = n * r - t * s, p = n * o - i * s, m = n * d - a * s, w = t * o - i * r, B = t * d - a * r, T = i * d - a * o, L = c * R - h * M, A = c * k - g * M, E = c * u - v * M, D = h * k - g * R, O = h * u - v * R, b = g * u - v * k;
  let y = x * b - p * O + m * D + w * E - B * A + T * L;
  if (Math.abs(y) < 1e-18) {
    l.fill(0);
    return;
  }
  y = 1 / y, l[0] = (r * b - o * O + d * D) * y, l[1] = (i * O - t * b - a * D) * y, l[2] = (R * T - k * B + u * w) * y, l[3] = (g * B - h * T - v * w) * y, l[4] = (o * E - s * b - d * A) * y, l[5] = (n * b - i * E + a * A) * y, l[6] = (k * m - M * T - u * p) * y, l[7] = (c * T - g * m + v * p) * y, l[8] = (s * O - r * E + d * L) * y, l[9] = (t * E - n * O - a * L) * y, l[10] = (M * B - R * m + u * x) * y, l[11] = (h * m - c * B - v * x) * y, l[12] = (r * A - s * D - o * L) * y, l[13] = (n * D - t * A + i * L) * y, l[14] = (R * p - M * w - k * x) * y, l[15] = (c * w - h * p + g * x) * y;
}
var Ae = /* @__PURE__ */ ((l) => (l[l.ETC2_RGBA = 1] = "ETC2_RGBA", l[l.BC7_RGBA = 6] = "BC7_RGBA", l[l.ASTC_4X4_RGBA = 10] = "ASTC_4X4_RGBA", l[l.RGBA32 = 13] = "RGBA32", l))(Ae || {});
class Lt {
  adapter;
  device;
  context;
  presentationFormat;
  orthoGpuFormat;
  wasmTargetFormat;
  compressionLabel;
  anisoSampler;
  linearSampler;
  targets;
  constructor(e, n, t, i, a, s, r) {
    this.adapter = e, this.device = n, this.context = t, this.presentationFormat = i, this.orthoGpuFormat = a, this.wasmTargetFormat = s, this.compressionLabel = r, this.anisoSampler = n.createSampler({
      label: "16x-anisotropic-ortho-sampler",
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
      maxAnisotropy: 16
    }), this.linearSampler = n.createSampler({
      label: "linear-clamp-sampler",
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge"
    });
  }
  static async create(e) {
    if (!navigator.gpu)
      throw new Error("WebGPU is not enabled in this browser.");
    const n = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!n)
      throw new Error("No suitable WebGPU adapter found.");
    const t = [];
    let i = "rgba8unorm-srgb", a = Ae.RGBA32, s = "RGBA8 (Fallback)";
    n.features.has("texture-compression-bc") ? (t.push("texture-compression-bc"), i = "bc7-rgba-unorm-srgb", a = Ae.BC7_RGBA, s = "BC7 Hardware (4:1 VRAM)") : n.features.has("texture-compression-astc") ? (t.push("texture-compression-astc"), i = "astc-4x4-unorm-srgb", a = Ae.ASTC_4X4_RGBA, s = "ASTC 4x4 Hardware (4:1 VRAM)") : n.features.has("texture-compression-etc2") && (t.push("texture-compression-etc2"), i = "etc2-rgba8unorm-srgb", a = Ae.ETC2_RGBA, s = "ETC2 Hardware (4:1 VRAM)");
    const r = await n.requestDevice({ requiredFeatures: t }), o = e.getContext("webgpu");
    if (!o) throw new Error("Failed to acquire WebGPU canvas context.");
    const d = navigator.gpu.getPreferredCanvasFormat();
    o.configure({
      device: r,
      format: d,
      alphaMode: "opaque"
    });
    const c = new Lt(
      n,
      r,
      o,
      d,
      i,
      a,
      s
    );
    return c.resizeTargets(Math.max(1, e.width), Math.max(1, e.height)), c;
  }
  resizeTargets(e, n) {
    const t = Math.max(2, Math.floor(e)), i = Math.max(2, Math.floor(n));
    if (this.targets && this.targets.width === t && this.targets.height === i) return;
    this.targets && (this.targets.hdrColorTex.destroy(), this.targets.normalRoughTex.destroy(), this.targets.featureIdTex.destroy(), this.targets.depthTex.destroy(), this.targets.aoHalfTex.destroy());
    const a = this.device.createTexture({
      label: "gbuf-hdr-color",
      size: [t, i],
      format: "rgba16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    }), s = this.device.createTexture({
      label: "gbuf-normal-rough",
      size: [t, i],
      format: "rgba16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    }), r = this.device.createTexture({
      label: "gbuf-feature-id",
      size: [t, i],
      format: "r32uint",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC
    }), o = this.device.createTexture({
      label: "gbuf-reverse-z-depth",
      size: [t, i],
      format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    }), d = Math.max(1, t >> 1), c = Math.max(1, i >> 1), h = this.device.createTexture({
      label: "gtao-half-res",
      size: [d, c],
      format: "rgba8unorm",
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING
    });
    this.targets = {
      width: t,
      height: i,
      hdrColorTex: a,
      hdrColorView: a.createView(),
      normalRoughTex: s,
      normalRoughView: s.createView(),
      featureIdTex: r,
      featureIdView: r.createView(),
      depthTex: o,
      depthView: o.createView(),
      aoHalfTex: h,
      aoHalfView: h.createView()
    };
  }
  /** Uploads transcoded `KTX2` (`BC7` / `ASTC` / `ETC2` / `RGBA8`) mip levels directly into VRAM. */
  createOrthoTexture(e, n, t, i) {
    const a = this.wasmTargetFormat !== Ae.RGBA32, s = a ? Math.max(4, n & -4) : n, r = a ? Math.max(4, t & -4) : t, o = this.device.createTexture({
      label: e,
      size: [s, r, 1],
      mipLevelCount: i.length,
      format: this.orthoGpuFormat,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
    });
    let d = 0;
    for (let c = 0; c < i.length; c++) {
      const h = i[c], g = Math.max(a ? 4 : 1, s >> c), v = Math.max(a ? 4 : 1, r >> c), M = a ? Math.ceil(g / 4) * 16 : g * 4, R = a ? Math.ceil(v / 4) : v;
      this.device.queue.writeTexture(
        { texture: o, mipLevel: c },
        h.bytes,
        { bytesPerRow: M, rowsPerImage: R },
        { width: g, height: v, depthOrArrayLayers: 1 }
      ), d += h.bytes.byteLength;
    }
    return { texture: o, view: o.createView(), byteLength: d };
  }
}
class un {
  maxBytes;
  usedBytes = 0;
  evictedCount = 0;
  latestFrame = 1;
  entries = /* @__PURE__ */ new Map();
  constructor(e) {
    const n = /iPhone|iPad|Android/i.test(navigator.userAgent);
    this.maxBytes = e ?? (n ? 256 * 1024 * 1024 : 1024 * 1024 * 1024);
  }
  get residentCount() {
    return this.entries.size;
  }
  touch(e, n) {
    n > this.latestFrame && (this.latestFrame = n);
    const t = this.entries.get(e);
    return t ? (t.lastUsedFrame = n, !0) : !1;
  }
  admit(e, n) {
    n > this.latestFrame && (this.latestFrame = n);
    const t = this.latestFrame, i = this.entries.get(e.key);
    if (i)
      return i.lastUsedFrame = t, !0;
    if (e.byteLength > this.maxBytes) return !1;
    for (; this.usedBytes + e.byteLength > this.maxBytes; ) {
      let a = null, s = Number.POSITIVE_INFINITY;
      for (const [o, d] of this.entries)
        d.pinnedRoot || d.lastUsedFrame >= t - 4 || d.lastUsedFrame < s && (s = d.lastUsedFrame, a = o);
      if (!a) return !1;
      const r = this.entries.get(a);
      this.entries.delete(a), this.usedBytes -= r.byteLength, this.evictedCount += 1, r.destroy();
    }
    return e.lastUsedFrame = t, this.entries.set(e.key, e), this.usedBytes += e.byteLength, !0;
  }
  destroyAll() {
    for (const [, e] of this.entries)
      e.destroy();
    this.entries.clear(), this.usedBytes = 0;
  }
}
class pn {
  constructor(e) {
    this.device = e, this.readBuffers = [
      e.createBuffer({
        label: "pick-readback-0",
        size: 256,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
      }),
      e.createBuffer({
        label: "pick-readback-1",
        size: 256,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
      })
    ];
  }
  readBuffers;
  busy = [!1, !1];
  activeSlot = 0;
  hoveredPackedId = 0;
  selectedPackedId = 0;
  /** Records a `1x1` copy from `featureIdTex` at `(pxX, pxY)` if a staging slot is free. */
  recordPickCopy(e, n, t, i) {
    const a = Math.floor(t), s = Math.floor(i);
    if (a < 0 || s < 0 || a >= n.width || s >= n.height)
      return -1;
    let r = this.activeSlot;
    return this.busy[r] && (r = r ^ 1, this.busy[r]) ? -1 : (this.activeSlot = r ^ 1, this.busy[r] = !0, e.copyTextureToBuffer(
      { texture: n, origin: { x: a, y: s, z: 0 } },
      { buffer: this.readBuffers[r], bytesPerRow: 256, rowsPerImage: 1 },
      { width: 1, height: 1, depthOrArrayLayers: 1 }
    ), r);
  }
  /** Initiates async `mapAsync` after `queue.submit()`, updating `hoveredPackedId`. */
  resolveCopySlot(e, n) {
    if (e !== 0 && e !== 1) return;
    const t = this.readBuffers[e];
    t.mapAsync(GPUMapMode.READ, 0, 4).then(() => {
      const i = new Uint32Array(t.getMappedRange(0, 4))[0] ?? 0;
      t.unmap(), this.hoveredPackedId = i, n?.(i);
    }).catch(() => {
    }).finally(() => {
      this.busy[e] = !1;
    });
  }
}
const mn = `// \`shaders/buildings_pbr.wgsl\`
// Photorealistic Open-Data 3D Building Shader:
// - Roofs sample real \`16x\` anisotropic \`KTX2\` (\`BC7\`/\`ASTC\`) SF aerial orthoimagery!
// - Skyscrapers (\`mat == 0\`) run analytical 1-ray 3D interior room mapping + Fresnel sky reflection!
// - Masonry, Brick, and SF Painted Victorians (\`mat == 1..4\`) render recessed window bays, floor
//   cornices, deterministic parcel color palettes, and offline ray-marched street-canyon \`_AO\`!
// - Outputs packed \`(tile_slot_id << 16) | feature_idx\` to \`r32uint\` for 1-pixel GPU entity picking!

struct FrameUniforms {
  view_proj_rte: mat4x4<f32>,
  inv_view_proj_rte: mat4x4<f32>,
  sun_dir_ecef: vec4<f32>,
  camera_up_ecef: vec4<f32>,
  camera_ecef_low: vec4<f32>,
  viewport_and_flags: vec4<f32>,
  selected_ids: vec4<u32>,
  style_params: vec4<f32>,
  light_view_proj_rte: mat4x4<f32>,
};

struct BuildingTileUniforms {
  rte_offset: vec4<f32>,      // xyz = (tile.origin_ecef - camera.eye_ecef), w = fade
  ortho_uv_xform: vec4<f32>,  // xy = scale, zw = offset into bound KTX2 rooftop ortho texture
  meta_ids: vec4<u32>,        // x = tile_slot_id (1..255), y = active_space_mode, z = roof_ortho_z
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var aniso_sampler: sampler;
@group(0) @binding(2) var shadow_map: texture_depth_2d;
@group(0) @binding(3) var shadow_sampler: sampler_comparison;

@group(1) @binding(0) var<uniform> btile: BuildingTileUniforms;
@group(1) @binding(1) var roof_ortho_tex: texture_2d<f32>;

struct VertexInput {
  @location(0) pos_local_ecef: vec3<f32>,
  @location(1) normal_ecef: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) ao: f32,
  @location(4) mat_flags: u32,
  @location(5) feature_idx: u32,
};

struct VertexOutput {
  @builtin(position) clip_pos: vec4<f32>,
  @location(0) pos_rte: vec3<f32>,
  @location(1) normal_ecef: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) ao: f32,
  @location(4) @interpolate(flat) mat_flags: u32,
  @location(5) @interpolate(flat) feature_idx: u32,
};

@vertex
fn vs_main(in: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  let pos_rte = in.pos_local_ecef + btile.rte_offset.xyz;
  out.clip_pos = frame.view_proj_rte * vec4<f32>(pos_rte, 1.0);
  // Deterministic relative Reverse-Z per-feature tie-breaker + roof-over-wall rim bias in 2D mode
  // so coplanar overlapping roofs and grazing wall/roof rims never z-fight or sparkle at any altitude.
  let m2d_v = clamp(frame.style_params.x, 0.0, 1.0);
  if (m2d_v > 0.05) {
    let h = ((in.feature_idx * 2654435761u) ^ (in.mat_flags * 2246822519u)) & 0x3FFu;
    let tie = (f32(h) * (1.0 / 1024.0)) * 0.00016;
    let roof_bias = select(0.0, 0.00028, (in.mat_flags & 0x100u) != 0u);
    out.clip_pos.z *= (1.0 + (tie + roof_bias) * m2d_v);
  }
  out.pos_rte = pos_rte;
  out.normal_ecef = normalize(in.normal_ecef);
  out.uv = in.uv;
  out.ao = in.ao;
  out.mat_flags = in.mat_flags;
  out.feature_idx = in.feature_idx;
  return out;
}

fn hash21(p: vec2<f32>) -> f32 {
  let q = fract(p * vec2<f32>(123.34, 456.21));
  let d = dot(q, q + 45.32);
  return fract((q.x + d) * (q.y + d));
}

fn skyReflectionColor(refl_dir: vec3<f32>, up_dir: vec3<f32>, sun_dir: vec3<f32>) -> vec3<f32> {
  let cos_z = clamp(dot(refl_dir, up_dir), -0.2, 1.0);
  let sun_elev = clamp(dot(sun_dir, up_dir), -0.15, 1.0);
  let day = smoothstep(-0.08, 0.28, sun_elev);
  let sky_top = mix(vec3<f32>(0.03, 0.05, 0.14), vec3<f32>(0.10, 0.28, 0.65), day);
  let sky_hor = mix(vec3<f32>(0.55, 0.28, 0.16), vec3<f32>(0.48, 0.66, 0.88), day);
  var col = mix(sky_hor, sky_top, pow(max(0.0, cos_z), 0.65));
  let spec = pow(max(0.0, dot(refl_dir, sun_dir)), 48.0);
  col += vec3<f32>(1.4, 1.15, 0.90) * spec * smoothstep(-0.05, 0.15, sun_elev);
  return col;
}

// Analytical 1-ray interior mapping for glass curtain-wall office bays (\`u_m\` x \`v_m\` meters)
// with \`fwidth\` pixel-footprint anti-aliasing to eliminate distant mullion shimmer!
fn shadeCurtainWallInterior(
  uv_m: vec2<f32>,
  fw_uv_m: vec2<f32>,
  view_dir_rte: vec3<f32>,
  n_ecef: vec3<f32>,
  up_ecef: vec3<f32>,
  sun_dir: vec3<f32>,
  seed_f: f32,
) -> vec3<f32> {
  let bay_size = vec2<f32>(1.65, 3.85);
  let cell = floor(uv_m / bay_size);
  let fuv = fract(uv_m / bay_size);
  let fw_cell = clamp(fw_uv_m / bay_size, vec2<f32>(0.004), vec2<f32>(0.45));

  // Smoothly anti-aliased mullion + floor spandrel aluminum frame
  let mx = 1.0 - smoothstep(0.055 - fw_cell.x, 0.055 + fw_cell.x, fuv.x)
         + smoothstep(0.945 - fw_cell.x, 0.945 + fw_cell.x, fuv.x);
  let my = 1.0 - smoothstep(0.20 - fw_cell.y, 0.20 + fw_cell.y, fuv.y)
         + smoothstep(0.94 - fw_cell.y, 0.94 + fw_cell.y, fuv.y);
  let frame_mask = clamp(max(mx, my), 0.0, 1.0);
  // Attenuate sub-pixel frame contrast at far distance toward exact area average (~0.34)
  let detail_fade = 1.0 - smoothstep(0.18, 0.42, max(fw_cell.x, fw_cell.y));
  let filtered_frame = mix(0.34, frame_mask, detail_fade);
  let frame_col = vec3<f32>(0.11, 0.13, 0.16);

  // Build wall tangent basis (\`tangent = normalize(cross(up, n))\`, \`bitangent = up\`)
  let tang = normalize(cross(up_ecef, n_ecef));
  let bitang = normalize(cross(n_ecef, tang));
  let v_local = vec3<f32>(
    dot(view_dir_rte, tang),
    dot(view_dir_rte, bitang),
    max(0.08, dot(view_dir_rte, -n_ecef)),
  );

  // Intersect ray into \`[0,1] x [0,1] x [0, room_depth]\` interior office box
  let room_depth = 0.85;
  let tx = select((0.0 - fuv.x) / min(-1e-4, v_local.x), (1.0 - fuv.x) / max(1e-4, v_local.x), v_local.x > 0.0);
  let ty = select((0.0 - fuv.y) / min(-1e-4, v_local.y), (1.0 - fuv.y) / max(1e-4, v_local.y), v_local.y > 0.0);
  let tz = room_depth / v_local.z;
  let t_hit = min(min(tx, ty), tz);
  let hit_p = vec3<f32>(fuv.x, fuv.y, 0.0) + v_local * t_hit;

  let room_rnd = hash21(vec2<f32>(floor(cell.x * 0.5) + seed_f * 13.0, cell.y));
  let blinds = step(0.82, room_rnd) * 0.55;
  var interior_col = mix(vec3<f32>(0.09, 0.11, 0.14), vec3<f32>(0.24, 0.22, 0.19), room_rnd);
  if (t_hit == ty && v_local.y > 0.0) {
    interior_col *= 1.35; // Ceiling light panels
  } else if (t_hit == ty) {
    interior_col *= 0.65; // Carpeted floor
  }
  interior_col *= (1.0 - 0.45 * (hit_p.z / room_depth)) * (1.0 - blinds);

  // Warm illuminated office interiors at golden hour / dusk!
  let sun_elev = dot(sun_dir, up_ecef);
  let dusk_glow = smoothstep(0.24, -0.06, sun_elev) * step(0.38, room_rnd);
  interior_col += vec3<f32>(1.15, 0.82, 0.44) * dusk_glow * (0.6 + 0.4 * fract(room_rnd * 7.3));

  // Exterior low-iron architectural glass tint + Fresnel sky reflection
  let refl = reflect(view_dir_rte, n_ecef);
  let cos_i = clamp(dot(-view_dir_rte, n_ecef), 0.0, 1.0);
  let fresnel = 0.08 + 0.72 * pow(1.0 - cos_i, 4.0);
  let sky_refl = skyReflectionColor(refl, up_ecef, sun_dir);
  let glass_tint = mix(vec3<f32>(0.58, 0.72, 0.80), vec3<f32>(0.72, 0.78, 0.76), fract(seed_f * 3.7));
  let pane_col = mix(interior_col * glass_tint, sky_refl, fresnel);

  return mix(pane_col, frame_col, filtered_frame);
}

fn sampleSunShadow(pos_rte: vec3<f32>, n_ecef: vec3<f32>, sun_dir: vec3<f32>) -> f32 {
  let strength = frame.style_params.w;
  if (strength <= 0.005) {
    return 1.0;
  }
  let biased_rte = pos_rte + n_ecef * 1.1 + sun_dir * 0.6;
  let clip = frame.light_view_proj_rte * vec4<f32>(biased_rte, 1.0);
  let suv = vec2<f32>(clip.x * 0.5 + 0.5, 0.5 - clip.y * 0.5);
  let z = clip.z;
  if (suv.x <= 0.01 || suv.x >= 0.99 || suv.y <= 0.01 || suv.y >= 0.99 || z <= 0.0 || z >= 1.0) {
    return 1.0;
  }
  let texel = 1.0 / 2048.0;
  let s0 = textureSampleCompareLevel(shadow_map, shadow_sampler, suv + vec2<f32>(-texel, -texel), z);
  let s1 = textureSampleCompareLevel(shadow_map, shadow_sampler, suv + vec2<f32>(texel, -texel), z);
  let s2 = textureSampleCompareLevel(shadow_map, shadow_sampler, suv + vec2<f32>(-texel, texel), z);
  let s3 = textureSampleCompareLevel(shadow_map, shadow_sampler, suv + vec2<f32>(texel, texel), z);
  let pcf = 0.25 * (s0 + s1 + s2 + s3);
  let edge_fade =
    smoothstep(0.01, 0.08, suv.x) *
    smoothstep(0.01, 0.08, 1.0 - suv.x) *
    smoothstep(0.01, 0.08, suv.y) *
    smoothstep(0.01, 0.08, 1.0 - suv.y);
  return mix(1.0, pcf, strength * edge_fade);
}

struct GBufferOutput {
  @location(0) hdr_color: vec4<f32>,
  @location(1) normal_rough: vec4<f32>,
  @location(2) feature_id: u32,
};

@fragment
fn fs_main(in: VertexOutput) -> GBufferOutput {
  let n = normalize(in.normal_ecef);
  let up_dir = normalize(frame.camera_up_ecef.xyz);
  let sun_dir = normalize(frame.sun_dir_ecef.xyz);
  let view_dir = normalize(in.pos_rte);

  let mat_class = in.mat_flags & 0xFFu;
  let is_roof = (in.mat_flags & 0x100u) != 0u;
  let seed_u = (in.mat_flags >> 16u) & 0xFFFFu;
  let seed_f = f32(seed_u) / 65535.0;

  // Sample rooftop aerial ortho & compute UV derivatives in uniform control flow before branching!
  let roof_uv = clamp(in.uv * btile.ortho_uv_xform.xy + btile.ortho_uv_xform.zw, vec2<f32>(0.002), vec2<f32>(0.998));
  let ortho_roof_rgb = textureSample(roof_ortho_tex, aniso_sampler, roof_uv).rgb;
  let fw_uv = max(fwidth(in.uv), vec2<f32>(0.01));
  let roof_ortho_z = btile.meta_ids.z;

  var base_rgb: vec3<f32>;
  var roughness = 0.75;
  var unlit_emissive = vec3<f32>(0.0);

  if (is_roof) {
    // High-res aerial ortho (\`z >= 15\`) drapes directly; coarse Sentinel-2 ortho (\`z < 15\`)
    // blends smoothly toward crisp procedural architectural roof material (gravel/terracotta/slate)
    // modulated by satellite tone so non-aerial global cities stay razor sharp!
    let slope = 1.0 - clamp(dot(n, up_dir), 0.0, 1.0);
    let pitched_mask = smoothstep(0.08, 0.36, slope);
    let shingle_tint = mix(vec3<f32>(0.36, 0.28, 0.24), vec3<f32>(0.52, 0.29, 0.20), fract(seed_f * 5.1));
    let flat_gravel = mix(vec3<f32>(0.38, 0.39, 0.41), vec3<f32>(0.56, 0.54, 0.51), fract(seed_f * 9.3));

    // Subtle rooftop mechanical grid / gravel variation (distance-filtered via \`fwidth\`!)
    let roof_grid = fract(in.uv * 48.0);
    let roof_grain = 0.94 + 0.12 * hash21(floor(in.uv * 64.0) + vec2<f32>(seed_f * 19.0, 0.0));
    let hvac_box = step(0.32, roof_grid.x) * step(roof_grid.x, 0.48) * step(0.35, roof_grid.y) * step(roof_grid.y, 0.52)
                 * step(0.72, hash21(floor(in.uv * 48.0) + vec2<f32>(seed_f * 7.0, 1.3)));
    let sat_luma = clamp(dot(ortho_roof_rgb, vec3<f32>(0.2126, 0.7152, 0.0722)) * 1.45 + 0.35, 0.45, 1.25);
    let proc_flat = mix(flat_gravel * roof_grain, vec3<f32>(0.62, 0.64, 0.67), hvac_box * 0.45) * sat_luma;
    let proc_pitched = shingle_tint * (0.92 + 0.14 * sin(in.uv.y * 220.0)) * sat_luma;
    let proc_roof = mix(proc_flat, proc_pitched, pitched_mask);

    let hi_res_roof = mix(ortho_roof_rgb * 0.96, mix(ortho_roof_rgb, shingle_tint, 0.32), pitched_mask);
    let coarse_blend = select(0.0, 0.68, roof_ortho_z > 0u && roof_ortho_z < 15u);
    base_rgb = mix(hi_res_roof, proc_roof, coarse_blend);
    roughness = 0.86;
  } else if (mat_class == 0u) {
    // Glass curtain-wall skyscraper: combines lit aluminum frames + interior parallax + sky Fresnel!
    let glass_col = shadeCurtainWallInterior(in.uv, fw_uv, view_dir, n, up_dir, sun_dir, seed_f);
    base_rgb = glass_col * 0.35;
    unlit_emissive = glass_col * 0.72 * in.ao;
    roughness = 0.18;
  } else {
    // Masonry / Brick / Residential / Concrete wall synthesis with \`fwidth\` analytical anti-aliasing
    let win_size = vec2<f32>(select(2.2, 1.55, mat_class == 3u), select(3.5, 3.15, mat_class == 3u));
    let cell = floor(in.uv / win_size);
    let fuv = fract(in.uv / win_size);
    let fw_cell = clamp(fw_uv / win_size, vec2<f32>(0.005), vec2<f32>(0.45));

    var wall_albedo: vec3<f32>;
    if (mat_class == 1u) {
      // Warm limestone & sandstone masonry (Haussmann / Nob Hill / Beaux-Arts)
      wall_albedo = mix(vec3<f32>(0.62, 0.58, 0.51), vec3<f32>(0.74, 0.70, 0.63), fract(seed_f * 7.9));
    } else if (mat_class == 2u) {
      // Historic brick (SoMa / Amsterdam / Boston / London)
      wall_albedo = mix(vec3<f32>(0.42, 0.21, 0.16), vec3<f32>(0.52, 0.29, 0.21), fract(seed_f * 11.3));
    } else if (mat_class == 3u) {
      // Painted residential plaster / cream, sage, slate-blue, warm ochre
      let p = seed_u % 4u;
      if (p == 0u) { wall_albedo = vec3<f32>(0.76, 0.72, 0.64); }
      else if (p == 1u) { wall_albedo = vec3<f32>(0.58, 0.66, 0.62); }
      else if (p == 2u) { wall_albedo = vec3<f32>(0.60, 0.65, 0.73); }
      else { wall_albedo = vec3<f32>(0.74, 0.63, 0.54); }
    } else {
      // Architectural precast concrete
      wall_albedo = mix(vec3<f32>(0.50, 0.52, 0.54), vec3<f32>(0.64, 0.65, 0.66), seed_f);
    }

    // Distance-filtered brick/stone course weathering micro-detail (zero distant aliasing)
    let micro_fade = 1.0 - smoothstep(0.15, 0.40, max(fw_cell.x, fw_cell.y));
    let course_noise = (hash21(floor(in.uv * vec2<f32>(1.2, 2.4)) + vec2<f32>(seed_f * 17.0, 0.0)) - 0.5) * 0.08 * micro_fade;
    wall_albedo = max(vec3<f32>(0.04), wall_albedo + vec3<f32>(course_noise));

    // Horizontal floor cornice band & ground-floor retail plinth
    let cornice = smoothstep(0.91 - fw_cell.y, 0.96 + fw_cell.y, fuv.y) * micro_fade;
    wall_albedo *= (1.0 - 0.13 * cornice);
    let plinth_mask = 1.0 - smoothstep(3.9, 4.3, in.uv.y);
    wall_albedo *= mix(1.0, 0.84, plinth_mask);

    // Smoothly anti-aliased recessed window aperture (\`in.uv.y > 4.0 m\` above sunken base)
    let wx = smoothstep(0.24 - fw_cell.x, 0.24 + fw_cell.x, fuv.x)
           * (1.0 - smoothstep(0.76 - fw_cell.x, 0.76 + fw_cell.x, fuv.x));
    let wy = smoothstep(0.24 - fw_cell.y, 0.24 + fw_cell.y, fuv.y)
           * (1.0 - smoothstep(0.78 - fw_cell.y, 0.78 + fw_cell.y, fuv.y));
    let above_plinth = smoothstep(3.8, 4.1, in.uv.y);
    let raw_win = wx * wy * above_plinth;
    // Fade toward true window area fraction (~0.28) at far range to eliminate moire shimmer
    let win_mask = mix(0.28 * above_plinth, raw_win, micro_fade);

    let refl = reflect(view_dir, n);
    let sky_r = skyReflectionColor(refl, up_dir, sun_dir);
    let room_r = hash21(cell + vec2<f32>(seed_f * 31.0, 0.0));
    let sun_elev = dot(sun_dir, up_dir);
    let night_lit = smoothstep(0.20, -0.05, sun_elev) * step(0.55, room_r);
    let win_rgb = mix(vec3<f32>(0.05, 0.07, 0.10), sky_r * 0.45, 0.42);
    let win_emit = vec3<f32>(1.05, 0.74, 0.38) * night_lit * 0.65;

    base_rgb = mix(wall_albedo, win_rgb, win_mask);
    unlit_emissive = win_emit * win_mask;
    roughness = mix(0.84, 0.22, win_mask);
  }

  // Optional GeoDB Space Version dynamic overlay tint (\`meta_ids.y\`: 1 = v1 Landmarks, 2 = v2 Transit/Height)
  let space_mode = btile.meta_ids.y;
  if (space_mode == 1u && mat_class == 0u && (seed_u % 5u == 0u)) {
    // Public Space v1: highlight landmark Financial District towers in subtle Geo sapphire
    unlit_emissive += vec3<f32>(0.06, 0.22, 0.48) * in.ao;
  } else if (space_mode == 2u && (seed_u % 4u == 1u)) {
    // Branch Draft v2: highlight transit-corridor upzoned parcels in warm amber
    base_rgb = mix(base_rgb, vec3<f32>(0.85, 0.52, 0.18), 0.35);
    unlit_emissive += vec3<f32>(0.18, 0.09, 0.02);
  }

  // Physical directional sun + sky hemisphere + baked horizon-ray street-canyon AO!
  let sun_elev = clamp(dot(sun_dir, up_dir), -0.15, 1.0);
  let daylight = mix(0.08, 1.0, smoothstep(-0.08, 0.26, sun_elev));
  let sun_color = mix(vec3<f32>(1.35, 0.68, 0.36), vec3<f32>(1.08, 1.02, 0.96), smoothstep(0.02, 0.38, sun_elev));

  let ndotl = max(0.0, dot(n, sun_dir));
  let shadow_vis = select(1.0, sampleSunShadow(in.pos_rte, n, sun_dir), ndotl > 0.01);
  let sky_hemi = 0.5 + 0.5 * clamp(dot(n, up_dir), -1.0, 1.0);
  let ambient = mix(vec3<f32>(0.14, 0.16, 0.22), vec3<f32>(0.28, 0.36, 0.48), sky_hemi) * in.ao * daylight;
  let direct = sun_color * ndotl * daylight * (0.35 + 0.65 * in.ao) * shadow_vis;

  var hdr = base_rgb * (ambient + direct * frame.sun_dir_ecef.w) + unlit_emissive;

  // Direction-Style 2D Architectural Parcel Rendering (\`m2d\`: 0 = 3D PBR, 1 = Crisp High-Contrast 2D Footprints)
  let m2d = clamp(frame.style_params.x, 0.0, 1.0);
  if (m2d > 0.001) {
    let parcel_tone = 0.95 + 0.10 * fract(seed_f * 13.7);
    let roof_2d = select(
      vec3<f32>(0.92, 0.90, 0.86) * parcel_tone, // Residential / Masonry crisp warm-stone parcel
      vec3<f32>(1.42, 1.44, 1.46) * parcel_tone, // Civic / Downtown tower bright ivory parcel
      mat_class == 0u
    );
    // Soft grazing-attenuated 2.5D bevel so sub-pixel wall slivers & terraced risers never shimmer
    let wall_vis = smoothstep(0.08, 0.34, abs(dot(n, -view_dir)));
    let wall_2d = mix(roof_2d, roof_2d * (0.78 + 0.08 * ndotl), wall_vis);
    var bldg_2d = select(wall_2d, roof_2d, is_roof);

    if (space_mode == 1u && mat_class == 0u && (seed_u % 5u == 0u)) {
      bldg_2d = mix(bldg_2d, vec3<f32>(0.28, 0.62, 1.35), 0.72);
    } else if (space_mode == 2u && (seed_u % 4u == 1u)) {
      bldg_2d = mix(bldg_2d, vec3<f32>(1.35, 0.72, 0.18), 0.72);
    }
    hdr = mix(hdr, bldg_2d, m2d);
  }

  let packed_id = (btile.meta_ids.x << 16u) | (in.feature_idx & 0xFFFFu);

  var out: GBufferOutput;
  out.hdr_color = vec4<f32>(hdr, 1.0);
  out.normal_rough = vec4<f32>(n * 0.5 + 0.5, roughness);
  out.feature_id = packed_id;
  return out;
}
`, Ve = 256, yt = 512;
class gn {
  constructor(e, n) {
    this.gpu = e;
    const t = e.device;
    this.tileBgl = t.createBindGroupLayout({
      label: "buildings-tile-bgl",
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform", hasDynamicOffset: !0, minBindingSize: 48 }
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "float" }
        }
      ]
    });
    const i = t.createShaderModule({
      label: "buildings_pbr.wgsl",
      code: mn
    });
    this.pipeline = t.createRenderPipeline({
      label: "buildings-pbr-pipeline",
      layout: t.createPipelineLayout({
        bindGroupLayouts: [n, this.tileBgl]
      }),
      vertex: {
        module: i,
        entryPoint: "vs_main",
        buffers: [
          {
            arrayStride: 44,
            // `GpuBuildingVertex` = 44 B
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x3" },
              // pos_local_ecef
              { shaderLocation: 1, offset: 12, format: "float32x3" },
              // normal_ecef
              { shaderLocation: 2, offset: 24, format: "float32x2" },
              // uv
              { shaderLocation: 3, offset: 32, format: "float32" },
              // ao
              { shaderLocation: 4, offset: 36, format: "uint32" },
              // mat_flags
              { shaderLocation: 5, offset: 40, format: "uint32" }
              // feature_idx
            ]
          }
        ]
      },
      fragment: {
        module: i,
        entryPoint: "fs_main",
        targets: [
          { format: "rgba16float" },
          { format: "rgba16float" },
          { format: "r32uint" }
        ]
      },
      primitive: {
        topology: "triangle-list",
        frontFace: "ccw",
        cullMode: "back"
      },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: !0,
        depthCompare: "greater-equal"
      }
    }), this.dynamicUniformBuf = t.createBuffer({
      label: "buildings-dynamic-uniforms",
      size: Ve * yt,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
  }
  pipeline;
  tileBgl;
  dynamicUniformBuf;
  stagingBuffer = new ArrayBuffer(Ve * yt);
  stagingFloats = new Float32Array(this.stagingBuffer);
  stagingUints = new Uint32Array(this.stagingBuffer);
  bindGroupCache = /* @__PURE__ */ new Map();
  prepareUniforms(e, n, t) {
    const i = Math.min(n.length, yt), a = Ve / 4;
    for (let s = 0; s < i; s++) {
      const r = n[s], o = s * a;
      this.stagingFloats[o + 0] = r.tile.originEcef[0] - e.eyeEcef[0], this.stagingFloats[o + 1] = r.tile.originEcef[1] - e.eyeEcef[1], this.stagingFloats[o + 2] = r.tile.originEcef[2] - e.eyeEcef[2], this.stagingFloats[o + 3] = 1, this.stagingFloats[o + 4] = r.orthoUvTransform[0], this.stagingFloats[o + 5] = r.orthoUvTransform[1], this.stagingFloats[o + 6] = r.orthoUvTransform[2], this.stagingFloats[o + 7] = r.orthoUvTransform[3], this.stagingUints[o + 8] = r.tile.slotId, this.stagingUints[o + 9] = t, this.stagingUints[o + 10] = r.roofOrtho.z, this.stagingUints[o + 11] = 0;
    }
    return i > 0 && this.gpu.device.queue.writeBuffer(
      this.dynamicUniformBuf,
      0,
      this.stagingBuffer,
      0,
      i * Ve
    ), i;
  }
  record(e, n, t, i) {
    if (i !== 0) {
      e.setPipeline(this.pipeline), e.setBindGroup(0, n);
      for (let a = 0; a < i; a++) {
        const s = t[a], r = s.roofOrtho.key;
        let o = this.bindGroupCache.get(r);
        o || (o = this.gpu.device.createBindGroup({
          layout: this.tileBgl,
          entries: [
            { binding: 0, resource: { buffer: this.dynamicUniformBuf, size: 48 } },
            { binding: 1, resource: s.roofOrtho.view }
          ]
        }), this.bindGroupCache.size > 512 && this.bindGroupCache.clear(), this.bindGroupCache.set(r, o)), e.setBindGroup(1, o, [a * Ve]), e.setVertexBuffer(0, s.tile.vertexBuffer), e.setIndexBuffer(s.tile.indexBuffer, "uint32"), e.drawIndexed(s.tile.indexCount);
      }
    }
  }
  invalidateTextureKey(e) {
    this.bindGroupCache.delete(e);
  }
}
const _n = `// \`shaders/atmosphere_composite.wgsl\`
// Fullscreen Atmospheric Sky, Aerial Perspective Distance Haze, Half-Res \`GTAO\` Composite,
// \`r32uint\` Hovered/Selected Building Silhouette Highlight, and AgX Filmic Tone Mapping.

struct FrameUniforms {
  view_proj_rte: mat4x4<f32>,
  inv_view_proj_rte: mat4x4<f32>,
  sun_dir_ecef: vec4<f32>,       // xyz = normalized sun vector in ECEF, w = sun intensity
  camera_up_ecef: vec4<f32>,     // xyz = local sky up at camera, w = time_sec
  camera_ecef_low: vec4<f32>,    // xyz = eye_ecef, w = near_m
  viewport_and_flags: vec4<f32>, // xy = (width, height), z = flags, w = gtao_strength (0..1)
  selected_ids: vec4<u32>,       // x = hovered_packed_id, y = selected_packed_id
  style_params: vec4<f32>,       // x = map_2d_blend (0 = 3D photorealistic, 1 = 2D direction map)
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var linear_sampler: sampler;
@group(0) @binding(2) var hdr_color_tex: texture_2d<f32>;
@group(0) @binding(3) var depth_tex: texture_depth_2d;
@group(0) @binding(4) var ao_half_tex: texture_2d<f32>;
@group(0) @binding(5) var feature_id_tex: texture_2d<u32>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VsOut {
  // Fullscreen triangle covering \`[0, 1]\` UV without vertex buffers
  let x = f32((vid << 1u) & 2u);
  let y = f32(vid & 2u);
  var out: VsOut;
  out.pos = vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
  out.uv = vec2<f32>(x, y);
  return out;
}

// Physically-motivated Rayleigh + Mie sky radiance along \`ray_dir\` in ECEF
fn evalPhysicalSky(ray_dir: vec3<f32>, up_dir: vec3<f32>, sun_dir: vec3<f32>) -> vec3<f32> {
  let cos_zenith = clamp(dot(ray_dir, up_dir), -0.25, 1.0);
  let sun_elev = clamp(dot(sun_dir, up_dir), -0.2, 1.0);
  let cos_theta = clamp(dot(ray_dir, sun_dir), -1.0, 1.0);

  // Day -> Golden Hour -> Dusk sky palette transitions
  let day_factor = smoothstep(-0.08, 0.30, sun_elev);
  let sunset_factor = exp(-pow((sun_elev - 0.03) / 0.14, 2.0));

  let zenith_day = vec3<f32>(0.085, 0.24, 0.62);
  let horizon_day = vec3<f32>(0.44, 0.64, 0.88);
  let zenith_dusk = vec3<f32>(0.025, 0.045, 0.14);
  let horizon_sunset = vec3<f32>(0.95, 0.44, 0.18);

  let zenith = mix(zenith_dusk, zenith_day, day_factor);
  var horizon = mix(vec3<f32>(0.06, 0.09, 0.18), horizon_day, day_factor);
  horizon = mix(horizon, horizon_sunset, sunset_factor * (0.45 + 0.55 * max(0.0, cos_theta)));

  let t_h = pow(1.0 - max(0.0, cos_zenith), 3.2);
  var sky = mix(zenith, horizon, t_h);

  // Henyey-Greenstein Mie solar aureole + crisp solar disc
  let g = 0.78;
  let mie_phase = (1.0 - g * g) / (4.0 * 3.14159265 * pow(max(0.02, 1.0 + g * g - 2.0 * g * cos_theta), 1.5));
  let sun_color = mix(vec3<f32>(1.4, 0.55, 0.22), vec3<f32>(1.15, 1.08, 0.98), smoothstep(0.0, 0.35, sun_elev));
  sky += sun_color * mie_phase * 0.065 * smoothstep(-0.12, 0.1, sun_elev);

  let sun_disc = smoothstep(0.99965, 0.99992, cos_theta) * smoothstep(-0.02, 0.04, cos_zenith);
  sky += sun_color * sun_disc * 14.0;

  return max(sky, vec3<f32>(0.0));
}

// Filmic AgX / ACES curve preventing blown highlights on bright SF roofs & Bay sun glints
fn filmicToneMap(hdr: vec3<f32>) -> vec3<f32> {
  let x = max(vec3<f32>(0.0), hdr);
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn linearToSrgb(lin: vec3<f32>) -> vec3<f32> {
  let lo = lin * 12.92;
  let hi = 1.055 * pow(max(lin, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.4)) - 0.055;
  return select(lo, hi, lin > vec3<f32>(0.0031308));
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let dims = vec2<i32>(textureDimensions(hdr_color_tex));
  let px = clamp(vec2<i32>(in.pos.xy), vec2<i32>(0), dims - vec2<i32>(1));

  let rev_z = textureLoad(depth_tex, px, 0);

  // Reconstruct world-RTE ray from NDC + \`inv_view_proj_rte\`
  let ndc_xy = vec2<f32>(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let far_h = frame.inv_view_proj_rte * vec4<f32>(ndc_xy, 1e-4, 1.0);
  let ray_rte = far_h.xyz / far_h.w;
  let ray_dir = normalize(ray_rte);

  let up_dir = normalize(frame.camera_up_ecef.xyz);
  let sun_dir = normalize(frame.sun_dir_ecef.xyz);
  let sky_hdr = evalPhysicalSky(ray_dir, up_dir, sun_dir);

  let m2d = clamp(frame.style_params.x, 0.0, 1.0);
  if (rev_z <= 0.0) {
    let nav_bg = vec3<f32>(0.76, 0.82, 0.90);
    let mapped_sky = mix(filmicToneMap(sky_hdr), nav_bg, m2d);
    let sky_out = select(linearToSrgb(mapped_sky), mapped_sky, frame.viewport_and_flags.z > 0.5);
    return vec4<f32>(sky_out, 1.0);
  }

  // Reconstruct exact world-RTE position & distance in meters (\`Infinite Reverse-Z\`: \`z_ndc = near / dist\`)
  let world_h = frame.inv_view_proj_rte * vec4<f32>(ndc_xy, rev_z, 1.0);
  let pos_rte = world_h.xyz / world_h.w;
  let dist_m = length(pos_rte);

  var scene_hdr = textureLoad(hdr_color_tex, px, 0).rgb;

  // Apply Half-Resolution GTAO (\`frame.viewport_and_flags.w\` = GTAO strength, attenuated in flat 2D)
  let ao_sample = textureSampleLevel(ao_half_tex, linear_sampler, in.uv, 0.0).r;
  let ao = mix(1.0, ao_sample, frame.viewport_and_flags.w * (1.0 - m2d * 0.82));
  scene_hdr *= ao;

  // Physical Aerial Perspective (disabled in 2D mode so direction maps stay crisp at all zoom levels!)
  let extinction = (1.0 - exp(-dist_m * 0.000038)) * (1.0 - m2d);
  let inscatter_color = evalPhysicalSky(normalize(vec3<f32>(ray_dir.x, ray_dir.y, ray_dir.z) + up_dir * 0.12), up_dir, sun_dir);
  scene_hdr = mix(scene_hdr, inscatter_color, clamp(extinction * 0.85, 0.0, 0.82));

  // Crisp GPU Picking Silhouette & 2D Architectural Parcel Outlines
  let center_id = textureLoad(feature_id_tex, px, 0).r;
  let hover_id = frame.selected_ids.x;
  let sel_id = frame.selected_ids.y;
  let max_px = dims - vec2<i32>(1);

  if (center_id != 0u && (center_id == hover_id || center_id == sel_id)) {
    let id_r = textureLoad(feature_id_tex, clamp(px + vec2<i32>(2, 0), vec2<i32>(0), max_px), 0).r;
    let id_l = textureLoad(feature_id_tex, clamp(px - vec2<i32>(2, 0), vec2<i32>(0), max_px), 0).r;
    let id_u = textureLoad(feature_id_tex, clamp(px + vec2<i32>(0, 2), vec2<i32>(0), max_px), 0).r;
    let id_d = textureLoad(feature_id_tex, clamp(px - vec2<i32>(0, 2), vec2<i32>(0), max_px), 0).r;
    let is_edge = (id_r != center_id) || (id_l != center_id) || (id_u != center_id) || (id_d != center_id);

    if (center_id == sel_id) {
      scene_hdr = select(mix(scene_hdr, vec3<f32>(0.25, 0.78, 1.35), 0.35), vec3<f32>(0.18, 0.85, 1.95), is_edge);
    } else {
      scene_hdr = select(mix(scene_hdr, vec3<f32>(1.15, 0.92, 0.35), 0.22), vec3<f32>(1.45, 1.05, 0.25), is_edge);
    }
  } else if (m2d > 0.02) {
    // Smooth, flicker-free 2D building footprint silhouette:
    // - Strokes ONLY true outer building-to-street boundaries (no interior terraced roof contour stripes!)
    // - Uses 4-neighbor coverage on both sides of the boundary so rotated street grids never shimmer.
    let px_r = clamp(px + vec2<i32>(1, 0), vec2<i32>(0), max_px);
    let px_d = clamp(px + vec2<i32>(0, 1), vec2<i32>(0), max_px);
    let px_l = clamp(px - vec2<i32>(1, 0), vec2<i32>(0), max_px);
    let px_u = clamp(px - vec2<i32>(0, 1), vec2<i32>(0), max_px);
    let n_r = textureLoad(feature_id_tex, px_r, 0).r;
    let n_d = textureLoad(feature_id_tex, px_d, 0).r;
    let n_l = textureLoad(feature_id_tex, px_l, 0).r;
    let n_u = textureLoad(feature_id_tex, px_u, 0).r;

    if (center_id != 0u) {
      let bg_count =
        select(0.0, 1.0, n_r == 0u) +
        select(0.0, 1.0, n_d == 0u) +
        select(0.0, 1.0, n_l == 0u) +
        select(0.0, 1.0, n_u == 0u);
      if (bg_count > 0.0) {
        let edge_w = clamp(0.42 + 0.14 * bg_count, 0.0, 0.72);
        scene_hdr = mix(scene_hdr, vec3<f32>(0.18, 0.21, 0.26), m2d * edge_w);
      }
    } else {
      let fg_count =
        select(0.0, 1.0, n_r != 0u) +
        select(0.0, 1.0, n_d != 0u) +
        select(0.0, 1.0, n_l != 0u) +
        select(0.0, 1.0, n_u != 0u);
      if (fg_count > 0.0) {
        let shadow_w = clamp(0.14 * fg_count, 0.0, 0.36);
        scene_hdr = mix(scene_hdr, vec3<f32>(0.12, 0.15, 0.20), m2d * shadow_w);
      }
    }
  }

  let mapped = filmicToneMap(scene_hdr);
  // Swapchain is typically \`bgra8unorm\` (non-sRGB view), so encode sRGB unless swapchain is \`-srgb\`.
  let out_rgb = select(linearToSrgb(mapped), mapped, frame.viewport_and_flags.z > 0.5);
  return vec4<f32>(out_rgb, 1.0);
}
`;
class vn {
  constructor(e, n) {
    this.gpu = e, this.frameUniformBuf = n;
    const t = e.device;
    this.bgl = t.createBindGroupLayout({
      label: "atmosphere-composite-bgl",
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "uint" } }
      ]
    });
    const i = t.createShaderModule({
      label: "atmosphere_composite.wgsl",
      code: _n
    });
    this.pipeline = t.createRenderPipeline({
      label: "atmosphere-composite-pipeline",
      layout: t.createPipelineLayout({ bindGroupLayouts: [this.bgl] }),
      vertex: { module: i, entryPoint: "vs_main" },
      fragment: {
        module: i,
        entryPoint: "fs_main",
        targets: [{ format: e.presentationFormat }]
      },
      primitive: { topology: "triangle-list" }
    });
  }
  pipeline;
  bgl;
  cachedBindGroup = null;
  cachedTargetW = 0;
  cachedTargetH = 0;
  record(e, n) {
    const t = this.gpu.targets;
    (!this.cachedBindGroup || this.cachedTargetW !== t.width || this.cachedTargetH !== t.height) && (this.cachedBindGroup = this.gpu.device.createBindGroup({
      layout: this.bgl,
      entries: [
        { binding: 0, resource: { buffer: this.frameUniformBuf } },
        { binding: 1, resource: this.gpu.linearSampler },
        { binding: 2, resource: t.hdrColorView },
        { binding: 3, resource: t.depthView },
        { binding: 4, resource: t.aoHalfView },
        { binding: 5, resource: t.featureIdView }
      ]
    }), this.cachedTargetW = t.width, this.cachedTargetH = t.height);
    const i = e.beginRenderPass({
      label: "pass-atmosphere-composite",
      colorAttachments: [
        {
          view: n,
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0.02, g: 0.05, b: 0.12, a: 1 }
        }
      ]
    });
    i.setPipeline(this.pipeline), i.setBindGroup(0, this.cachedBindGroup), i.draw(3), i.end();
  }
}
const yn = `// \`shaders/gtao.wgsl\`
// Half-Resolution Ground-Truth Screen-Space Ambient Occlusion (\`GTAO\`) Compute Pass over Reverse-Z
// \`depth32float\` + \`normalRoughTex\` for deep Financial District & Nob Hill street canyons.

struct FrameUniforms {
  view_proj_rte: mat4x4<f32>,
  inv_view_proj_rte: mat4x4<f32>,
  sun_dir_ecef: vec4<f32>,
  camera_up_ecef: vec4<f32>,
  camera_ecef_low: vec4<f32>,
  viewport_and_flags: vec4<f32>,
  selected_ids: vec4<u32>,
  style_params: vec4<f32>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var depth_tex: texture_depth_2d;
@group(0) @binding(2) var normal_tex: texture_2d<f32>;
@group(0) @binding(3) var ao_out: texture_storage_2d<rgba8unorm, write>;

fn reconstructPosRte(uv: vec2<f32>, rev_z: f32) -> vec3<f32> {
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let h = frame.inv_view_proj_rte * vec4<f32>(ndc, rev_z, 1.0);
  return h.xyz / h.w;
}

fn ignNoise(px: vec2<u32>) -> f32 {
  return fract(52.9829189 * fract(dot(vec2<f32>(px), vec2<f32>(0.06711056, 0.00583715))));
}

@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let out_dims = textureDimensions(ao_out);
  if (gid.x >= out_dims.x || gid.y >= out_dims.y) {
    return;
  }

  let full_dims = textureDimensions(depth_tex);
  let full_px = clamp(vec2<i32>(gid.xy * 2u), vec2<i32>(0), vec2<i32>(full_dims) - vec2<i32>(1));
  let center_z = textureLoad(depth_tex, full_px, 0);
  if (center_z <= 0.0) {
    textureStore(ao_out, vec2<i32>(gid.xy), vec4<f32>(1.0));
    return;
  }

  let uv = (vec2<f32>(gid.xy) + vec2<f32>(0.5)) / vec2<f32>(out_dims);
  let center_pos = reconstructPosRte(uv, center_z);
  let dist_m = length(center_pos);
  let n_world = normalize(textureLoad(normal_tex, full_px, 0).xyz * 2.0 - 1.0);

  // World-space occlusion radius scales gently with camera distance (\`6 m\` street -> \`35 m\` skyline)
  let world_radius_m = clamp(dist_m * 0.018, 5.0, 38.0);
  let px_radius = clamp((world_radius_m / max(10.0, dist_m)) * f32(out_dims.y) * 0.9, 3.0, 26.0);

  let rot = ignNoise(gid.xy) * 3.14159265;
  var occlusion = 0.0;
  let num_dirs = 4;
  let num_steps = 3;

  for (var d = 0; d < num_dirs; d++) {
    let angle = rot + (f32(d) / f32(num_dirs)) * 3.14159265 * 2.0;
    let dir_px = vec2<f32>(cos(angle), sin(angle));

    var dir_occ = 0.0;
    for (var s = 1; s <= num_steps; s++) {
      let step_f = f32(s) / f32(num_steps);
      let sample_half = vec2<f32>(gid.xy) + vec2<f32>(0.5) + dir_px * (px_radius * step_f);
      let sample_uv = sample_half / vec2<f32>(out_dims);
      if (sample_uv.x < 0.0 || sample_uv.x > 1.0 || sample_uv.y < 0.0 || sample_uv.y > 1.0) {
        continue;
      }

      let spx = clamp(vec2<i32>(sample_uv * vec2<f32>(full_dims)), vec2<i32>(0), vec2<i32>(full_dims) - vec2<i32>(1));
      let sz = textureLoad(depth_tex, spx, 0);
      if (sz <= 0.0) {
        continue;
      }

      let s_pos = reconstructPosRte(sample_uv, sz);
      let delta = s_pos - center_pos;
      let delta_len = length(delta);
      if (delta_len > 0.25 && delta_len < world_radius_m * 1.6) {
        let horizon = max(0.0, dot(n_world, delta / delta_len) - 0.08);
        let falloff = 1.0 - clamp(delta_len / (world_radius_m * 1.6), 0.0, 1.0);
        dir_occ = max(dir_occ, horizon * falloff);
      }
    }
    occlusion += dir_occ;
  }

  let ao = clamp(1.0 - (occlusion / f32(num_dirs)) * 1.35, 0.25, 1.0);
  textureStore(ao_out, vec2<i32>(gid.xy), vec4<f32>(ao, ao, ao, 1.0));
}
`;
class xn {
  constructor(e, n) {
    this.gpu = e, this.frameUniformBuf = n;
    const t = e.device;
    this.bgl = t.createBindGroupLayout({
      label: "gtao-compute-bgl",
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: "depth" } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: "float" } },
        {
          binding: 3,
          visibility: GPUShaderStage.COMPUTE,
          storageTexture: { access: "write-only", format: "rgba8unorm" }
        }
      ]
    });
    const i = t.createShaderModule({
      label: "gtao.wgsl",
      code: yn
    });
    this.pipeline = t.createComputePipeline({
      label: "gtao-compute-pipeline",
      layout: t.createPipelineLayout({ bindGroupLayouts: [this.bgl] }),
      compute: { module: i, entryPoint: "cs_main" }
    });
  }
  pipeline;
  bgl;
  cachedBindGroup = null;
  cachedW = 0;
  cachedH = 0;
  record(e, n) {
    if (!n) return;
    const t = this.gpu.targets;
    (!this.cachedBindGroup || this.cachedW !== t.width || this.cachedH !== t.height) && (this.cachedBindGroup = this.gpu.device.createBindGroup({
      layout: this.bgl,
      entries: [
        { binding: 0, resource: { buffer: this.frameUniformBuf } },
        { binding: 1, resource: t.depthView },
        { binding: 2, resource: t.normalRoughView },
        { binding: 3, resource: t.aoHalfView }
      ]
    }), this.cachedW = t.width, this.cachedH = t.height);
    const i = Math.max(1, t.width >> 1), a = Math.max(1, t.height >> 1), s = e.beginComputePass({ label: "pass-gtao-half-res" });
    s.setPipeline(this.pipeline), s.setBindGroup(0, this.cachedBindGroup), s.dispatchWorkgroups(Math.ceil(i / 8), Math.ceil(a / 8), 1), s.end();
  }
}
const bn = `// \`shaders/shadow_buildings.wgsl\`
// Depth-only orthographic directional sun shadow map pass for 3D LOD2 buildings (\`2048x2048\`).

struct ShadowUniforms {
  light_view_proj_rte: mat4x4<f32>,
};

struct TileShadowUniforms {
  rte_offset: vec4<f32>,
};

@group(0) @binding(0) var<uniform> shadow: ShadowUniforms;
@group(1) @binding(0) var<uniform> btile: TileShadowUniforms;

struct VsIn {
  @location(0) pos_local_ecef: vec3<f32>,
};

@vertex
fn vs_main(in: VsIn) -> @builtin(position) vec4<f32> {
  let pos_rte = in.pos_local_ecef + btile.rte_offset.xyz;
  return shadow.light_view_proj_rte * vec4<f32>(pos_rte, 1.0);
}
`, xt = 2048, $e = 256, bt = 512;
class wn {
  constructor(e) {
    this.gpu = e;
    const n = e.device;
    this.shadowTex = n.createTexture({
      label: "sun-shadow-depth-2048",
      size: [xt, xt, 1],
      format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    }), this.shadowView = this.shadowTex.createView(), this.shadowSampler = n.createSampler({
      label: "sun-shadow-pcf-sampler",
      compare: "less",
      magFilter: "linear",
      minFilter: "linear"
    }), this.shadowUniformBuf = n.createBuffer({
      label: "sun-shadow-matrix-ubo",
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    }), this.tileDynamicBuf = n.createBuffer({
      label: "sun-shadow-tile-offsets",
      size: $e * bt,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    const t = n.createBindGroupLayout({
      label: "sun-shadow-bgl",
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } }]
    }), i = n.createBindGroupLayout({
      label: "sun-shadow-tile-bgl",
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: "uniform", hasDynamicOffset: !0, minBindingSize: 16 }
        }
      ]
    });
    this.shadowBg = n.createBindGroup({
      layout: t,
      entries: [{ binding: 0, resource: { buffer: this.shadowUniformBuf } }]
    }), this.tileBg = n.createBindGroup({
      layout: i,
      entries: [{ binding: 0, resource: { buffer: this.tileDynamicBuf, size: 16 } }]
    });
    const a = n.createShaderModule({
      label: "shadow_buildings.wgsl",
      code: bn
    });
    this.pipeline = n.createRenderPipeline({
      label: "sun-shadow-buildings-pipeline",
      layout: n.createPipelineLayout({ bindGroupLayouts: [t, i] }),
      vertex: {
        module: a,
        entryPoint: "vs_main",
        buffers: [
          {
            arrayStride: 44,
            // `GpuBuildingVertex`
            attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }]
          }
        ]
      },
      primitive: {
        topology: "triangle-list",
        frontFace: "ccw",
        cullMode: "none"
      },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: !0,
        depthCompare: "less",
        depthBias: 2,
        depthBiasSlopeScale: 1.8
      }
    });
  }
  shadowTex;
  shadowView;
  shadowSampler;
  lightViewProjRte = new Float32Array(16);
  pipeline;
  shadowUniformBuf;
  shadowBg;
  tileDynamicBuf;
  tileBg;
  tileStaging = new Float32Array($e / 4 * bt);
  /**
   * Computes texel-snapped orthographic `lightViewProjRte` and records the shadow pass.
   * Returns shadow strength `[0..1]` (`0` when in pure 2D, night, or high altitude).
   */
  record(e, n, t, i, a) {
    const s = Ee(n.targetLonDeg, n.targetLatDeg), r = t[0] * s.up[0] + t[1] * s.up[1] + t[2] * s.up[2], o = 1 - Math.max(0, Math.min(1, (n.map2dBlend - 0.15) / 0.75)), d = 1 - Math.max(0, Math.min(1, (n.rangeM - 5500) / 3500)), c = Math.max(0, Math.min(1, (r - 0.04) / 0.14)), h = o * d * c;
    if (h <= 5e-3 || a === 0)
      return 0;
    const g = Math.max(420, Math.min(3200, n.rangeM * 1.35)), v = 2600, M = -t[0], R = -t[1], k = -t[2];
    let u = s.up[1] * k - s.up[2] * R, x = s.up[2] * M - s.up[0] * k, p = s.up[0] * R - s.up[1] * M, m = Math.hypot(u, x, p);
    m < 1e-4 && (u = s.east[0], x = s.east[1], p = s.east[2], m = 1), u /= m, x /= m, p /= m;
    const w = R * p - k * x, B = k * u - M * p, T = M * x - R * u, L = oe(n.targetLonDeg, n.targetLatDeg, n.targetAltM), A = 2 * g / xt, E = L[0] * u + L[1] * x + L[2] * p, D = L[0] * w + L[1] * B + L[2] * T, O = Math.floor(E / A) * A - E, b = Math.floor(D / A) * A - D, y = L[0] - n.eyeEcef[0] + u * O + w * b, j = L[1] - n.eyeEcef[1] + x * O + B * b, Y = L[2] - n.eyeEcef[2] + p * O + T * b, te = y * u + j * x + Y * p, Z = y * w + j * B + Y * T, _ = y * M + j * R + Y * k, V = 1 / g, I = 1 / v, $ = this.lightViewProjRte;
    $[0] = u * V, $[1] = w * V, $[2] = M * I, $[3] = 0, $[4] = x * V, $[5] = B * V, $[6] = R * I, $[7] = 0, $[8] = p * V, $[9] = T * V, $[10] = k * I, $[11] = 0, $[12] = -te * V, $[13] = -Z * V, $[14] = -(_ - v * 0.5) * I, $[15] = 1, this.gpu.device.queue.writeBuffer(this.shadowUniformBuf, 0, this.lightViewProjRte);
    const K = Math.min(a, bt), q = $e / 4;
    for (let z = 0; z < K; z++) {
      const Q = i[z].tile, X = z * q;
      this.tileStaging[X + 0] = Q.originEcef[0] - n.eyeEcef[0], this.tileStaging[X + 1] = Q.originEcef[1] - n.eyeEcef[1], this.tileStaging[X + 2] = Q.originEcef[2] - n.eyeEcef[2], this.tileStaging[X + 3] = 0;
    }
    this.gpu.device.queue.writeBuffer(
      this.tileDynamicBuf,
      0,
      this.tileStaging.buffer,
      0,
      K * $e
    );
    const H = e.beginRenderPass({
      label: "pass-sun-shadow-2048",
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.shadowView,
        depthClearValue: 1,
        depthLoadOp: "clear",
        depthStoreOp: "store"
      }
    });
    H.setPipeline(this.pipeline), H.setBindGroup(0, this.shadowBg);
    for (let z = 0; z < K; z++) {
      const Q = i[z].tile;
      H.setBindGroup(1, this.tileBg, [z * $e]), H.setVertexBuffer(0, Q.vertexBuffer), H.setIndexBuffer(Q.indexBuffer, "uint32"), H.drawIndexed(Q.indexCount);
    }
    return H.end(), h;
  }
  destroy() {
    this.shadowTex.destroy(), this.shadowUniformBuf.destroy(), this.tileDynamicBuf.destroy();
  }
}
const Mn = `// \`shaders/terrain_ortho.wgsl\`
// Renders \`WGS84\` \`ECEF\` Relative-To-Eye (\`RTE\`) adaptive Martini terrain TINs draped with \`16x\`
// anisotropic \`KTX2\` (\`BC7\` / \`ASTC 4x4\`) aerial orthoimagery, smooth 150ms ancestor-to-child
// cross-fades, and subtle 1m 3DEP slope relief enhancement.

struct FrameUniforms {
  view_proj_rte: mat4x4<f32>,
  inv_view_proj_rte: mat4x4<f32>,
  sun_dir_ecef: vec4<f32>,      // xyz = normalized sun vector in ECEF, w = sun intensity
  camera_up_ecef: vec4<f32>,    // xyz = local sky up at camera, w = time_sec
  camera_ecef_low: vec4<f32>,   // xyz = eye_ecef (for sky ray direction), w = near_m
  viewport_and_flags: vec4<f32>,// xy = (width, height), z = wireframe/debug mode, w = gtao_strength
  selected_ids: vec4<u32>,      // x = hovered_packed_id, y = selected_packed_id
  style_params: vec4<f32>,      // x = map_2d_blend, y = range_m, z = heading_rad, w = shadow_strength
  light_view_proj_rte: mat4x4<f32>,
};

struct TileUniforms {
  rte_offset: vec4<f32>,        // xyz = (tile.origin_ecef - camera.eye_ecef) computed in f64, w = fade_alpha
  sub_uv_rect: vec4<f32>,       // xy = scale, zw = offset for sub-tile clipping ([1,1,0,0] when full tile)
  ortho_uv_xform: vec4<f32>,    // xy = scale, zw = offset mapping terrain UV -> child ortho UV
  parent_uv_xform: vec4<f32>,   // xy = scale, zw = offset mapping terrain UV -> parent ortho UV
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var aniso_sampler: sampler;
@group(0) @binding(2) var shadow_map: texture_depth_2d;
@group(0) @binding(3) var shadow_sampler: sampler_comparison;

@group(1) @binding(0) var<uniform> tile: TileUniforms;
@group(1) @binding(1) var ortho_tex: texture_2d<f32>;
@group(1) @binding(2) var parent_ortho_tex: texture_2d<f32>;

struct VertexInput {
  @location(0) pos_local_ecef: vec3<f32>,
  @location(1) uv: vec2<f32>,
  @location(2) normal_ecef: vec3<f32>,
};

struct VertexOutput {
  @builtin(position) clip_pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) normal_ecef: vec3<f32>,
  @location(2) pos_rte: vec3<f32>,
  @location(3) alt_m: f32,
  @location(4) horiz_m: f32,
};

@vertex
fn vs_main(in: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  let pos_rte = in.pos_local_ecef + tile.rte_offset.xyz;
  out.clip_pos = frame.view_proj_rte * vec4<f32>(pos_rte, 1.0);
  out.uv = in.uv;
  out.normal_ecef = normalize(in.normal_ecef);
  out.pos_rte = pos_rte;

  // Sub-millimeter curvature-corrected altitude above WGS84 sea level (\`camera_ecef_low.xyz = sea_origin_rte\`)
  // Valid strictly within \`< 55 km\` of target; guarded in \`fs_main\` via \`horiz_m\` at globe scale!
  let up_dir = normalize(frame.camera_up_ecef.xyz);
  let rel_sea = pos_rte - frame.camera_ecef_low.xyz;
  let h_up = dot(rel_sea, up_dir);
  let horiz_sq = max(0.0, dot(rel_sea, rel_sea) - h_up * h_up);
  out.alt_m = h_up + horiz_sq * (1.0 / 12742000.0);
  out.horiz_m = sqrt(horiz_sq);
  return out;
}

// Multi-octave procedural SF Bay / Golden Gate wind-driven wave slope
fn sampleBayWaveSlope(world_rte: vec3<f32>, up_dir: vec3<f32>, t: f32) -> vec3<f32> {
  // Build stable horizontal tangent plane perpendicular to \`up_dir\`
  let ref_axis = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(up_dir.x) > 0.85);
  let east = normalize(cross(ref_axis, up_dir));
  let north = cross(up_dir, east);
  let p_m = vec2<f32>(dot(world_rte, east), dot(world_rte, north));

  let dist_m = length(world_rte);
  let atten = 1.0 / (1.0 + dist_m * 0.0003);

  let d0 = vec2<f32>(0.92, -0.39);
  let d1 = vec2<f32>(0.78, 0.62);
  let d2 = vec2<f32>(0.41, -0.91);
  let d3 = vec2<f32>(-0.64, -0.77);

  let s =
    d0 * (cos(dot(p_m, d0) * 0.095 + t * 1.45) * 0.028) +
    d1 * (cos(dot(p_m, d1) * 0.230 + t * 2.05) * 0.019) +
    d2 * (cos(dot(p_m, d2) * 0.560 + t * 2.75) * 0.012) +
    d3 * (cos(dot(p_m, d3) * 1.350 + t * 3.50) * 0.007);

  return normalize(up_dir - east * (s.x * atten) - north * (s.y * atten));
}

fn evalSkyRefl(refl_dir: vec3<f32>, up_dir: vec3<f32>, sun_dir: vec3<f32>) -> vec3<f32> {
  let cos_z = clamp(dot(refl_dir, up_dir), -0.1, 1.0);
  let sun_elev = clamp(dot(sun_dir, up_dir), -0.15, 1.0);
  let day = smoothstep(-0.08, 0.28, sun_elev);
  let sunset = exp(-pow((sun_elev - 0.03) / 0.14, 2.0));
  let zenith = mix(vec3<f32>(0.025, 0.045, 0.14), vec3<f32>(0.09, 0.25, 0.62), day);
  var horizon = mix(vec3<f32>(0.06, 0.09, 0.18), vec3<f32>(0.44, 0.64, 0.88), day);
  horizon = mix(horizon, vec3<f32>(0.95, 0.44, 0.18), sunset * 0.75);
  return mix(horizon, zenith, pow(max(0.0, cos_z), 0.55));
}

fn sampleTerrainSunShadow(pos_rte: vec3<f32>, n_ecef: vec3<f32>, sun_dir: vec3<f32>) -> f32 {
  let strength = frame.style_params.w;
  if (strength <= 0.005) {
    return 1.0;
  }
  let biased_rte = pos_rte + n_ecef * 1.4 + sun_dir * 0.6;
  let clip = frame.light_view_proj_rte * vec4<f32>(biased_rte, 1.0);
  let suv = vec2<f32>(clip.x * 0.5 + 0.5, 0.5 - clip.y * 0.5);
  let z = clip.z;
  if (suv.x <= 0.01 || suv.x >= 0.99 || suv.y <= 0.01 || suv.y >= 0.99 || z <= 0.0 || z >= 1.0) {
    return 1.0;
  }
  let texel = 1.0 / 2048.0;
  let s0 = textureSampleCompareLevel(shadow_map, shadow_sampler, suv + vec2<f32>(-texel, -texel), z);
  let s1 = textureSampleCompareLevel(shadow_map, shadow_sampler, suv + vec2<f32>(texel, -texel), z);
  let s2 = textureSampleCompareLevel(shadow_map, shadow_sampler, suv + vec2<f32>(-texel, texel), z);
  let s3 = textureSampleCompareLevel(shadow_map, shadow_sampler, suv + vec2<f32>(texel, texel), z);
  let pcf = 0.25 * (s0 + s1 + s2 + s3);
  let edge_fade =
    smoothstep(0.01, 0.08, suv.x) *
    smoothstep(0.01, 0.08, 1.0 - suv.x) *
    smoothstep(0.01, 0.08, suv.y) *
    smoothstep(0.01, 0.08, 1.0 - suv.y);
  return mix(1.0, pcf, strength * edge_fade);
}

struct GBufferOutput {
  @location(0) hdr_color: vec4<f32>,
  @location(1) normal_rough: vec4<f32>,
  @location(2) feature_id: u32,
};

@fragment
fn fs_main(in: VertexOutput) -> GBufferOutput {
  // Compute explicit UV derivatives BEFORE any sub-quad discard so hardware 16x anisotropic mip
  // selection remains valid in uniform control flow!
  let child_uv = clamp(in.uv * tile.ortho_uv_xform.xy + tile.ortho_uv_xform.zw, vec2<f32>(0.001), vec2<f32>(0.999));
  let ddx_child = dpdx(in.uv * tile.ortho_uv_xform.xy);
  let ddy_child = dpdy(in.uv * tile.ortho_uv_xform.xy);

  let parent_uv = clamp(in.uv * tile.parent_uv_xform.xy + tile.parent_uv_xform.zw, vec2<f32>(0.001), vec2<f32>(0.999));
  let ddx_parent = dpdx(in.uv * tile.parent_uv_xform.xy);
  let ddy_parent = dpdy(in.uv * tile.parent_uv_xform.xy);

  // When rendering a high-res z16/z17 ortho sub-quad over a z15 terrain mesh, clip outside its rect
  let sub_min = tile.sub_uv_rect.zw;
  let sub_max = sub_min + tile.sub_uv_rect.xy;
  if (tile.sub_uv_rect.x < 0.999) {
    if (in.uv.x < sub_min.x - 0.0025 || in.uv.x > sub_max.x + 0.0025 ||
        in.uv.y < sub_min.y - 0.0025 || in.uv.y > sub_max.y + 0.0025) {
      discard;
    }
  }

  let child_rgba = textureSampleGrad(ortho_tex, aniso_sampler, child_uv, ddx_child, ddy_child);
  var albedo = child_rgba.rgb;
  // Optional vector water mask baked into KTX2 alpha (\`alpha = 0\` water, \`1\` land; backward-compatible!)
  var baked_water_mask = clamp(1.0 - child_rgba.a, 0.0, 1.0);
  if (tile.rte_offset.w < 0.999) {
    let parent_rgba = textureSampleGrad(parent_ortho_tex, aniso_sampler, parent_uv, ddx_parent, ddy_parent);
    albedo = mix(parent_rgba.rgb, child_rgba.rgb, tile.rte_offset.w);
    baked_water_mask = mix(clamp(1.0 - parent_rgba.a, 0.0, 1.0), baked_water_mask, tile.rte_offset.w);
  }

  // Subtle 1m LiDAR slope relief modulation: preserves baked aerial colors while giving Twin Peaks,
  // Nob Hill, and Marin cliffs natural sun-facing warmth and sky-hemisphere shadow depth.
  var n = normalize(in.normal_ecef);
  let up_dir = normalize(frame.camera_up_ecef.xyz);
  let sun_dir = normalize(frame.sun_dir_ecef.xyz);
  let sun_elev = clamp(dot(sun_dir, up_dir), -0.15, 1.0);
  let daylight = mix(0.14, 1.0, smoothstep(-0.08, 0.28, sun_elev));
  let golden_tint = mix(vec3<f32>(1.08, 0.78, 0.58), vec3<f32>(1.0, 0.99, 0.97), smoothstep(0.02, 0.38, sun_elev));

  let range_m = max(1.0, frame.style_params.y);
  // Parabolic \`alt_m\` sea-level check is strictly valid at local city/regional distance (\`< 55 km\`);
  // fade it out smoothly before coarse globe triangles or curvature sag can misclassify continents!
  let local_elev_trust =
    (1.0 - smoothstep(22000.0, 55000.0, in.horiz_m)) *
    (1.0 - smoothstep(25000.0, 65000.0, range_m));

  // Exact USGS 3DEP LiDAR sea-level elevation (\`alt_m <= 0.85 m\`) + achromatic pier deck preservation:
  let sea_elev_mask = smoothstep(1.05, 0.20, in.alt_m) * smoothstep(0.985, 0.998, dot(n, up_dir)) * local_elev_trust;
  let luma = dot(albedo, vec3<f32>(0.2126, 0.7152, 0.0722));
  let chroma = max(albedo.r, max(albedo.g, albedo.b)) - min(albedo.r, min(albedo.g, albedo.b));
  let is_pier_concrete = smoothstep(0.28, 0.44, luma) * (1.0 - smoothstep(0.03, 0.09, chroma)) * smoothstep(0.05, 0.45, in.alt_m);
  let local_water_mask = clamp(sea_elev_mask * (1.0 - is_pier_concrete), 0.0, 1.0);
  let water_mask = clamp(max(local_water_mask, baked_water_mask), 0.0, 1.0);

  let ndotl = clamp(dot(n, sun_dir), -0.35, 1.0);
  let hemi = 0.5 + 0.5 * clamp(dot(n, up_dir), -1.0, 1.0);
  let terrain_shadow = sampleTerrainSunShadow(in.pos_rte, n, sun_dir);
  // Subtle directional building cast shadow onto avenues/parks while keeping cool sky ambient fill
  let relief = (0.76 + 0.24 * max(0.0, ndotl)) * (0.88 + 0.12 * hemi);
  let shadow_tint = mix(vec3<f32>(0.54, 0.58, 0.68), vec3<f32>(1.0), terrain_shadow);
  var lit_hdr = albedo * golden_tint * shadow_tint * (relief * daylight * frame.sun_dir_ecef.w);
  var out_rough = 0.92;

  if (water_mask > 0.01) {
    let t = frame.camera_up_ecef.w;
    let wave_n = sampleBayWaveSlope(in.pos_rte, up_dir, t);
    let view_dir = normalize(in.pos_rte);
    let cos_theta = clamp(dot(-view_dir, wave_n), 0.02, 1.0);
    let fresnel = 0.025 + 0.975 * pow(1.0 - cos_theta, 5.0);
    let sky_refl = evalSkyRefl(reflect(view_dir, wave_n), up_dir, sun_dir);

    let bay_body = mix(albedo * 0.55, vec3<f32>(0.014, 0.058, 0.092), 0.78) * daylight * frame.sun_dir_ecef.w;
    let half_v = normalize(sun_dir - view_dir);
    let glint = pow(max(0.0, dot(wave_n, half_v)), 240.0) * 6.0 * smoothstep(-0.02, 0.18, sun_elev);
    let water_hdr = mix(bay_body, sky_refl, clamp(fresnel * 0.88, 0.05, 0.88)) + golden_tint * glint;

    lit_hdr = mix(lit_hdr, water_hdr, water_mask);
    n = normalize(mix(n, wave_n, water_mask));
    out_rough = mix(0.92, 0.08, water_mask);
  }

  // Direction-Style 2D Cartographic Map Blend (\`m2d\`: 0 = 3D Aerial, 1 = Crisp 2D Navigation/Atlas Map)
  let m2d = clamp(frame.style_params.x, 0.0, 1.0);
  if (m2d > 0.001) {
    // 1. City-scale (\`< 25 km\`) high-contrast navigation map: crisp cool-slate streets, lush green parks,
    //    rich cartographic water, and clean NW hillshade so bright building footprints pop unmistakably!
    let green_excess = albedo.g - max(albedo.r * 0.94, albedo.b * 0.96);
    let green_mask = clamp(green_excess * 5.8, 0.0, 1.0) * smoothstep(0.012, 0.075, albedo.g);
    let t_luma = smoothstep(0.01, 0.55, luma);

    let street_canvas = mix(vec3<f32>(0.22, 0.25, 0.29), vec3<f32>(0.36, 0.39, 0.43), t_luma * 0.85);
    let park_canvas = mix(vec3<f32>(0.11, 0.31, 0.13), vec3<f32>(0.19, 0.46, 0.20), t_luma * 0.75);
    var city_2d_hdr = mix(street_canvas, park_canvas, green_mask * 0.92);

    // Classic NW cartographic hillshade using tile-local surface normal
    let ref_ax = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(up_dir.x) > 0.85);
    let east_ax = normalize(cross(ref_ax, up_dir));
    let north_ax = cross(up_dir, east_ax);
    let nw_light = normalize(-east_ax * 0.55 + north_ax * 0.55 + up_dir * 1.25);
    let shade_2d = 0.86 + 0.22 * clamp(dot(normalize(in.normal_ecef), nw_light), 0.0, 1.0);
    city_2d_hdr *= shade_2d;

    let flat_bay_blue =
      smoothstep(2.0, 0.4, in.alt_m) *
      smoothstep(0.992, 0.999, dot(n, up_dir)) *
      smoothstep(0.006, 0.024, albedo.b - max(albedo.r * 1.12, albedo.g * 0.98)) *
      (1.0 - smoothstep(0.14, 0.28, luma)) *
      local_elev_trust;
    let city_water_mask = clamp(
      max(
        max(
          smoothstep(1.15, 0.15, in.alt_m) * (1.0 - is_pier_concrete) * local_elev_trust,
          flat_bay_blue * (1.0 - is_pier_concrete),
        ),
        baked_water_mask,
      ),
      0.0,
      1.0,
    );
    let nav_water = mix(vec3<f32>(0.10, 0.29, 0.58), vec3<f32>(0.06, 0.21, 0.48), smoothstep(0.0, 0.9, city_water_mask));
    city_2d_hdr = mix(city_2d_hdr, nav_water, city_water_mask);

    // 2. Regional -> Continental -> Globe-scale (\`> 30 km\`) Cartographic World Atlas:
    // Preserves exact satellite continent/island coastlines via spectral ocean classification + baked
    // water alpha instead of parabolic \`alt_m\` (which diverges at planetary scale!).
    let atlas_blend = smoothstep(22000.0, 110000.0, range_m);
    let blue_dom = albedo.b - max(albedo.r * 1.06, albedo.g * 0.96);
    let is_dark_ocean =
      smoothstep(0.001, 0.014, blue_dom) *
      (1.0 - smoothstep(0.14, 0.28, luma)) *
      smoothstep(0.004, 0.02, albedo.b);
    let atlas_ocean_mask = clamp(max(is_dark_ocean, baked_water_mask), 0.0, 1.0);

    // Crisp cartographic land palette preserving biome shapes (vegetation, arid interiors, snow peaks)
    let veg_atlas = clamp((albedo.g - albedo.r * 0.92) * 6.0, 0.0, 1.0);
    let arid_atlas = clamp((albedo.r - albedo.b * 1.18) * 3.8, 0.0, 1.0) * (1.0 - veg_atlas * 0.7);
    let snow_atlas = smoothstep(0.32, 0.62, luma) * (1.0 - smoothstep(0.04, 0.14, chroma));
    var atlas_land = mix(vec3<f32>(0.38, 0.37, 0.33), vec3<f32>(0.17, 0.35, 0.17), veg_atlas * 0.85);
    atlas_land = mix(atlas_land, vec3<f32>(0.52, 0.44, 0.30), arid_atlas * 0.78);
    atlas_land = mix(atlas_land, vec3<f32>(0.88, 0.91, 0.94), snow_atlas * 0.85);
    // Blend 26% true satellite detail so mountain ranges, rivers & coasts stay crisp at every zoom
    atlas_land = mix(atlas_land, albedo * 1.15 + vec3<f32>(0.10), 0.26) * (0.88 + 0.18 * clamp(dot(normalize(in.normal_ecef), nw_light), 0.0, 1.0));

    // Uniform serene cartographic ocean blue (avoids magnifying slight z2/z3/z4 satellite tile tint seams!)
    let atlas_ocean = vec3<f32>(0.07, 0.23, 0.50);
    let atlas_2d_hdr = mix(atlas_land, atlas_ocean, atlas_ocean_mask);

    let map2d_hdr = mix(city_2d_hdr, atlas_2d_hdr, atlas_blend);
    lit_hdr = mix(lit_hdr, map2d_hdr, m2d);
  }

  var out: GBufferOutput;
  out.hdr_color = vec4<f32>(lit_hdr, 1.0);
  out.normal_rough = vec4<f32>(n * 0.5 + 0.5, out_rough);
  out.feature_id = 0u;
  return out;
}
`, Ne = 256, wt = 512;
class Bn {
  constructor(e, n) {
    this.gpu = e;
    const t = e.device;
    this.tileBindGroupLayout = t.createBindGroupLayout({
      label: "terrain-tile-bgl",
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform", hasDynamicOffset: !0, minBindingSize: 64 }
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "float" }
        },
        {
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "float" }
        }
      ]
    });
    const i = t.createShaderModule({
      label: "terrain_ortho.wgsl",
      code: Mn
    });
    this.pipeline = t.createRenderPipeline({
      label: "terrain-ortho-pipeline",
      layout: t.createPipelineLayout({
        bindGroupLayouts: [n, this.tileBindGroupLayout]
      }),
      vertex: {
        module: i,
        entryPoint: "vs_main",
        buffers: [
          {
            arrayStride: 32,
            // `GpuTerrainVertex`: pos(12) + uv(8) + normal(12)
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x3" },
              { shaderLocation: 1, offset: 12, format: "float32x2" },
              { shaderLocation: 2, offset: 20, format: "float32x3" }
            ]
          }
        ]
      },
      fragment: {
        module: i,
        entryPoint: "fs_main",
        targets: [
          { format: "rgba16float" },
          { format: "rgba16float" },
          { format: "r32uint" }
        ]
      },
      primitive: {
        topology: "triangle-list",
        cullMode: "none"
      },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: !0,
        depthCompare: "greater-equal"
      }
    }), this.dynamicUniformBuf = t.createBuffer({
      label: "terrain-tile-dynamic-uniforms",
      size: Ne * wt,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
  }
  pipeline;
  tileBindGroupLayout;
  dynamicUniformBuf;
  uniformStaging = new Float32Array(Ne / 4 * wt);
  bindGroupCache = /* @__PURE__ */ new Map();
  prepareUniforms(e, n) {
    const t = Math.min(n.length, wt), i = Ne / 4;
    for (let a = 0; a < t; a++) {
      const s = n[a], r = a * i;
      this.uniformStaging[r + 0] = s.terrain.originEcef[0] - e.eyeEcef[0], this.uniformStaging[r + 1] = s.terrain.originEcef[1] - e.eyeEcef[1], this.uniformStaging[r + 2] = s.terrain.originEcef[2] - e.eyeEcef[2], this.uniformStaging[r + 3] = s.fadeAlpha, this.uniformStaging[r + 4] = s.terrainUvTransform[0], this.uniformStaging[r + 5] = s.terrainUvTransform[1], this.uniformStaging[r + 6] = s.terrainUvTransform[2], this.uniformStaging[r + 7] = s.terrainUvTransform[3], this.uniformStaging[r + 8] = s.orthoUvTransform[0], this.uniformStaging[r + 9] = s.orthoUvTransform[1], this.uniformStaging[r + 10] = s.orthoUvTransform[2], this.uniformStaging[r + 11] = s.orthoUvTransform[3], this.uniformStaging[r + 12] = s.parentOrthoUvTransform[0], this.uniformStaging[r + 13] = s.parentOrthoUvTransform[1], this.uniformStaging[r + 14] = s.parentOrthoUvTransform[2], this.uniformStaging[r + 15] = s.parentOrthoUvTransform[3];
    }
    return t > 0 && this.gpu.device.queue.writeBuffer(
      this.dynamicUniformBuf,
      0,
      this.uniformStaging.buffer,
      0,
      t * Ne
    ), t;
  }
  record(e, n, t, i) {
    if (i !== 0) {
      e.setPipeline(this.pipeline), e.setBindGroup(0, n);
      for (let a = 0; a < i; a++) {
        const s = t[a], r = s.parentOrtho ?? s.ortho, o = `${s.ortho.key}|${r.key}`;
        let d = this.bindGroupCache.get(o);
        d || (d = this.gpu.device.createBindGroup({
          layout: this.tileBindGroupLayout,
          entries: [
            { binding: 0, resource: { buffer: this.dynamicUniformBuf, size: 64 } },
            { binding: 1, resource: s.ortho.view },
            { binding: 2, resource: r.view }
          ]
        }), this.bindGroupCache.size > 1024 && this.bindGroupCache.clear(), this.bindGroupCache.set(o, d)), e.setBindGroup(1, d, [a * Ne]), e.setVertexBuffer(0, s.terrain.vertexBuffer), e.setIndexBuffer(s.terrain.indexBuffer, "uint32"), e.drawIndexed(s.terrain.indexCount);
      }
    }
  }
  invalidateTextureKey(e) {
    for (const n of this.bindGroupCache.keys())
      (n.startsWith(`${e}|`) || n.endsWith(`|${e}`)) && this.bindGroupCache.delete(n);
  }
}
const Sn = `// \`shaders/vectors_2d.wgsl\`
// Anti-aliased 2D Cartographic Vector Road Ribbons (motorways, primary, secondary, tertiary)
// with crisp casings, rendered over terrain and beneath 2D building footprints when \`m2d > 0.08\`.

struct FrameUniforms {
  view_proj_rte: mat4x4<f32>,
  inv_view_proj_rte: mat4x4<f32>,
  sun_dir_ecef: vec4<f32>,
  camera_up_ecef: vec4<f32>,
  camera_ecef_low: vec4<f32>,
  viewport_and_flags: vec4<f32>,
  selected_ids: vec4<u32>,
  style_params: vec4<f32>,
  light_view_proj_rte: mat4x4<f32>,
};

struct ShardRoadUniforms {
  rte_offset: vec4<f32>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<uniform> shard: ShardRoadUniforms;

struct VsIn {
  @location(0) pos_local_ecef: vec3<f32>,
  @location(1) edge_u: f32,      // [-1 .. +1] across road width
  @location(2) road_class: f32,  // 0 = motorway/trunk, 1 = primary, 2 = secondary, 3 = tertiary
};

struct VsOut {
  @builtin(position) clip_pos: vec4<f32>,
  @location(0) edge_u: f32,
  @location(1) @interpolate(flat) road_class: f32,
};

@vertex
fn vs_main(in: VsIn) -> VsOut {
  var out: VsOut;
  let pos_rte = in.pos_local_ecef + shard.rte_offset.xyz;
  out.clip_pos = frame.view_proj_rte * vec4<f32>(pos_rte, 1.0);
  // Subtle Reverse-Z depth lift so road ribbons never z-fight with terrain triangles
  out.clip_pos.z += 0.000018 * out.clip_pos.w;
  out.edge_u = in.edge_u;
  out.road_class = in.road_class;
  return out;
}

struct GBufferOutput {
  @location(0) hdr_color: vec4<f32>,
  @location(1) normal_rough: vec4<f32>,
  @location(2) feature_id: u32,
};

@fragment
fn fs_main(in: VsOut) -> GBufferOutput {
  let m2d = clamp(frame.style_params.x, 0.0, 1.0);
  let range_m = max(1.0, frame.style_params.y);
  let range_fade = 1.0 - smoothstep(28000.0, 52000.0, range_m);
  let alpha_vis = smoothstep(0.08, 0.45, m2d) * range_fade;
  if (alpha_vis <= 0.01) {
    discard;
  }

  let abs_u = abs(in.edge_u);
  let fw = max(fwidth(abs_u), 0.04);
  let casing_mask = smoothstep(0.76 - fw, 0.76 + fw, abs_u);
  let edge_alpha = 1.0 - smoothstep(1.0 - fw, 1.0, abs_u);
  if (edge_alpha <= 0.02) {
    discard;
  }

  var fill_col = vec3<f32>(0.94, 0.96, 0.99);
  var casing_col = vec3<f32>(0.42, 0.48, 0.58);
  if (in.road_class < 0.5) {
    // Motorway / Trunk: warm cartographic amber-gold with crisp bronze casing
    fill_col = vec3<f32>(1.15, 0.78, 0.34);
    casing_col = vec3<f32>(0.68, 0.42, 0.16);
  } else if (in.road_class < 1.5) {
    // Primary arterial: warm ivory-gold
    fill_col = vec3<f32>(1.12, 1.04, 0.82);
    casing_col = vec3<f32>(0.52, 0.54, 0.60);
  } else if (in.road_class < 2.5) {
    // Secondary avenue: clean bright white
    fill_col = vec3<f32>(1.04, 1.06, 1.10);
    casing_col = vec3<f32>(0.48, 0.54, 0.64);
  } else {
    // Tertiary / local collector
    fill_col = vec3<f32>(0.88, 0.91, 0.96);
    casing_col = vec3<f32>(0.52, 0.58, 0.68);
  }

  let col = mix(fill_col, casing_col, casing_mask);
  let up_dir = normalize(frame.camera_up_ecef.xyz);

  var out: GBufferOutput;
  out.hdr_color = vec4<f32>(col, 1.0);
  out.normal_rough = vec4<f32>(up_dir * 0.5 + 0.5, 0.9);
  out.feature_id = 0u;
  return out;
}
`, He = 256, st = 64;
function Mt(l) {
  return l === "motorway" || l === "trunk" ? { id: 0, halfWidthM: 11.5, liftM: 1.6 } : l === "primary" ? { id: 1, halfWidthM: 8, liftM: 1.3 } : l === "secondary" ? { id: 2, halfWidthM: 5.8, liftM: 1.1 } : { id: 3, halfWidthM: 4.2, liftM: 0.9 };
}
class Tn {
  constructor(e, n) {
    this.gpu = e;
    const t = e.device;
    this.shardBgl = t.createBindGroupLayout({
      label: "vectors2d-shard-bgl",
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: "uniform", hasDynamicOffset: !0, minBindingSize: 16 }
        }
      ]
    }), this.dynamicUniformBuf = t.createBuffer({
      label: "vectors2d-shard-ubo",
      size: He * st,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    }), this.shardBg = t.createBindGroup({
      layout: this.shardBgl,
      entries: [{ binding: 0, resource: { buffer: this.dynamicUniformBuf, size: 16 } }]
    });
    const i = t.createShaderModule({
      label: "vectors_2d.wgsl",
      code: Sn
    });
    this.pipeline = t.createRenderPipeline({
      label: "vectors2d-roads-pipeline",
      layout: t.createPipelineLayout({
        bindGroupLayouts: [n, this.shardBgl]
      }),
      vertex: {
        module: i,
        entryPoint: "vs_main",
        buffers: [
          {
            arrayStride: 20,
            // vec3 pos + f32 edge_u + f32 road_class
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x3" },
              { shaderLocation: 1, offset: 12, format: "float32" },
              { shaderLocation: 2, offset: 16, format: "float32" }
            ]
          }
        ]
      },
      fragment: {
        module: i,
        entryPoint: "fs_main",
        targets: [
          { format: "rgba16float" },
          { format: "rgba16float" },
          { format: "r32uint" }
        ]
      },
      primitive: {
        topology: "triangle-list",
        cullMode: "none"
      },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: !1,
        depthCompare: "greater-equal"
      }
    });
  }
  pipeline;
  shardBgl;
  dynamicUniformBuf;
  shardBg;
  stagingFloats = new Float32Array(He / 4 * st);
  shards = /* @__PURE__ */ new Map();
  addShardRoads(e, n) {
    if (this.shards.has(e) || n.length === 0) return;
    let t = 0, i = 0, a = !1;
    for (const v of n)
      if (v.pts.length >= 2) {
        t = v.pts[0][0], i = v.pts[0][1], a = !0;
        break;
      }
    if (!a) return;
    const s = oe(t, i, 0), o = Ee(t, i).up, d = [...n].sort((v, M) => Mt(M.cls).id - Mt(v.cls).id), c = [];
    for (const v of d) {
      const M = v.pts;
      if (M.length < 2) continue;
      const R = Mt(v.cls), k = R.halfWidthM;
      for (let u = 0; u < M.length - 1; u++) {
        const x = M[u], p = M[u + 1], m = oe(x[0], x[1], (x[2] ?? 0) + R.liftM), w = oe(p[0], p[1], (p[2] ?? 0) + R.liftM), B = w[0] - m[0], T = w[1] - m[1], L = w[2] - m[2];
        if (Math.hypot(B, T, L) < 0.5) continue;
        let E = T * o[2] - L * o[1], D = L * o[0] - B * o[2], O = B * o[1] - T * o[0];
        const b = Math.hypot(E, D, O);
        if (b < 1e-4) continue;
        E = E / b * k, D = D / b * k, O = O / b * k;
        const y = m[0] - s[0] - E, j = m[1] - s[1] - D, Y = m[2] - s[2] - O, te = m[0] - s[0] + E, Z = m[1] - s[1] + D, _ = m[2] - s[2] + O, V = w[0] - s[0] - E, I = w[1] - s[1] - D, $ = w[2] - s[2] - O, K = w[0] - s[0] + E, q = w[1] - s[1] + D, H = w[2] - s[2] + O, z = R.id;
        c.push(y, j, Y, -1, z, te, Z, _, 1, z, K, q, H, 1, z), c.push(y, j, Y, -1, z, K, q, H, 1, z, V, I, $, -1, z);
      }
    }
    if (c.length === 0) return;
    const h = new Float32Array(c), g = this.gpu.device.createBuffer({
      label: `roads-2d-${e}`,
      size: h.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
    });
    if (this.gpu.device.queue.writeBuffer(g, 0, h), this.shards.size >= st) {
      const v = this.shards.keys().next().value;
      v && (this.shards.get(v)?.vertexBuffer.destroy(), this.shards.delete(v));
    }
    this.shards.set(e, {
      key: e,
      originEcef: s,
      vertexBuffer: g,
      vertexCount: h.length / 5
    });
  }
  record(e, n, t) {
    if (t.map2dBlend <= 0.08 || t.rangeM > 52e3 || this.shards.size === 0) return;
    const i = [];
    for (const s of this.shards.values()) {
      const r = s.originEcef[0] - t.eyeEcef[0], o = s.originEcef[1] - t.eyeEcef[1], d = s.originEcef[2] - t.eyeEcef[2];
      if (!(Math.hypot(r, o, d) > 22e4) && (i.push(s), i.length >= st))
        break;
    }
    if (i.length === 0) return;
    const a = He / 4;
    for (let s = 0; s < i.length; s++) {
      const r = i[s], o = s * a;
      this.stagingFloats[o + 0] = r.originEcef[0] - t.eyeEcef[0], this.stagingFloats[o + 1] = r.originEcef[1] - t.eyeEcef[1], this.stagingFloats[o + 2] = r.originEcef[2] - t.eyeEcef[2], this.stagingFloats[o + 3] = 0;
    }
    this.gpu.device.queue.writeBuffer(
      this.dynamicUniformBuf,
      0,
      this.stagingFloats.buffer,
      0,
      i.length * He
    ), e.setPipeline(this.pipeline), e.setBindGroup(0, n);
    for (let s = 0; s < i.length; s++) {
      const r = i[s];
      e.setBindGroup(1, this.shardBg, [s * He]), e.setVertexBuffer(0, r.vertexBuffer), e.draw(r.vertexCount);
    }
  }
  destroy() {
    for (const e of this.shards.values()) e.vertexBuffer.destroy();
    this.shards.clear(), this.dynamicUniformBuf.destroy();
  }
}
const kn = `// \`shaders/water_pbr.wgsl\`
// Vector-Masked Animated PBR Water for San Francisco Bay, Golden Gate Strait, & Pacific Ocean.
// Replaces static photographed water seams/wakes with dual-scrolled multi-octave wave normals,
// Schlick Fresnel sky reflection, solar glints, and smooth coastal pier feathering.

struct FrameUniforms {
  view_proj_rte: mat4x4<f32>,
  inv_view_proj_rte: mat4x4<f32>,
  sun_dir_ecef: vec4<f32>,
  camera_up_ecef: vec4<f32>,
  camera_ecef_low: vec4<f32>,
  viewport_and_flags: vec4<f32>,
  selected_ids: vec4<u32>,
  style_params: vec4<f32>,
};

struct WaterUniforms {
  rte_offset: vec4<f32>,  // xyz = (water_origin_ecef - camera.eye_ecef)
  east_ecef: vec4<f32>,   // xyz = local East basis in ECEF
  north_ecef: vec4<f32>,  // xyz = local North basis in ECEF
  up_ecef: vec4<f32>,     // xyz = local Up basis in ECEF
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<uniform> water: WaterUniforms;

struct VsIn {
  @location(0) pos_local_ecef: vec3<f32>,
  @location(1) enu_xy_and_shore: vec3<f32>, // x = east_m, y = north_m, z = shore_alpha (0..1)
};

struct VsOut {
  @builtin(position) clip_pos: vec4<f32>,
  @location(0) pos_rte: vec3<f32>,
  @location(1) enu_xy: vec2<f32>,
  @location(2) shore_alpha: f32,
};

@vertex
fn vs_main(in: VsIn) -> VsOut {
  var out: VsOut;
  let pos_rte = in.pos_local_ecef + water.rte_offset.xyz;
  out.clip_pos = frame.view_proj_rte * vec4<f32>(pos_rte, 1.0);
  out.pos_rte = pos_rte;
  out.enu_xy = in.enu_xy_and_shore.xy;
  out.shore_alpha = in.enu_xy_and_shore.z;
  return out;
}

// Multi-octave procedural ocean wave slope \`(dh/dx, dh/dy)\` in local meters + seconds
fn sampleWaveSlope(p_m: vec2<f32>, t: f32) -> vec2<f32> {
  var slope = vec2<f32>(0.0);
  // 4 wind-driven wave octaves aligned with Golden Gate WNW swell!
  let dirs = array<vec2<f32>, 4>(
    vec2<f32>(0.92, -0.39),
    vec2<f32>(0.78, 0.62),
    vec2<f32>(0.41, -0.91),
    vec2<f32>(-0.64, -0.77),
  );
  let freqs = array<f32, 4>(0.085, 0.21, 0.53, 1.35);
  let speeds = array<f32, 4>(1.35, 1.95, 2.60, 3.40);
  let amps = array<f32, 4>(0.032, 0.022, 0.014, 0.008);

  for (var i = 0; i < 4; i++) {
    let d = dirs[i];
    let phase = dot(p_m, d) * freqs[i] + t * speeds[i];
    let c = cos(phase);
    slope += d * (c * amps[i]);
  }
  return slope;
}

fn evalSkyForWater(refl_dir: vec3<f32>, up_dir: vec3<f32>, sun_dir: vec3<f32>) -> vec3<f32> {
  let cos_z = clamp(dot(refl_dir, up_dir), -0.1, 1.0);
  let sun_elev = clamp(dot(sun_dir, up_dir), -0.15, 1.0);
  let day = smoothstep(-0.08, 0.28, sun_elev);
  let sunset = exp(-pow((sun_elev - 0.03) / 0.14, 2.0));

  let zenith = mix(vec3<f32>(0.025, 0.045, 0.14), vec3<f32>(0.09, 0.25, 0.62), day);
  var horizon = mix(vec3<f32>(0.06, 0.09, 0.18), vec3<f32>(0.44, 0.64, 0.88), day);
  horizon = mix(horizon, vec3<f32>(0.95, 0.44, 0.18), sunset * 0.75);
  return mix(horizon, zenith, pow(max(0.0, cos_z), 0.55));
}

struct WaterOut {
  @location(0) hdr_color: vec4<f32>,
};

@fragment
fn fs_main(in: VsOut) -> WaterOut {
  let t = frame.camera_up_ecef.w;
  let dist_m = length(in.pos_rte);
  // Attenuate micro-chop at orbital distances to eliminate aliasing
  let wave_atten = 1.0 / (1.0 + dist_m * 0.00025);
  let slope = sampleWaveSlope(in.enu_xy, t) * wave_atten;

  let n_ecef = normalize(
    water.up_ecef.xyz -
    water.east_ecef.xyz * slope.x -
    water.north_ecef.xyz * slope.y
  );

  let view_dir = normalize(in.pos_rte);
  let sun_dir = normalize(frame.sun_dir_ecef.xyz);
  let up_dir = normalize(frame.camera_up_ecef.xyz);
  let sun_elev = clamp(dot(sun_dir, up_dir), -0.15, 1.0);
  let daylight = mix(0.08, 1.0, smoothstep(-0.08, 0.26, sun_elev));

  // Deep SF Bay blue-teal absorption + coastal turquoise scatter
  let shallow_col = vec3<f32>(0.032, 0.135, 0.155) * daylight;
  let deep_col = vec3<f32>(0.010, 0.048, 0.088) * daylight;
  let water_body = mix(shallow_col, deep_col, smoothstep(0.0, 1.0, in.shore_alpha));

  // Schlick Fresnel (\`F0 = 0.02\` for water IOR 1.333)
  let cos_theta = clamp(dot(-view_dir, n_ecef), 0.02, 1.0);
  let fresnel = 0.02 + 0.98 * pow(1.0 - cos_theta, 5.0);

  let refl_dir = reflect(view_dir, n_ecef);
  let sky_refl = evalSkyForWater(refl_dir, up_dir, sun_dir);

  // GGX-inspired solar glitter path across Golden Gate & Bay ripples
  let half_vec = normalize(sun_dir - view_dir);
  let ndoth = max(0.0, dot(n_ecef, half_vec));
  let sun_glint = pow(ndoth, 220.0) * 6.5 * smoothstep(-0.02, 0.18, sun_elev);
  let sun_col = mix(vec3<f32>(1.5, 0.65, 0.25), vec3<f32>(1.2, 1.12, 0.98), smoothstep(0.0, 0.35, sun_elev));

  let hdr_3d = mix(water_body, sky_refl, clamp(fresnel * 0.92, 0.04, 0.92)) + sun_col * sun_glint;
  let m2d = clamp(frame.style_params.x, 0.0, 1.0);
  // Crisp cartographic navigation blue in 2D mode (lighter near piers/shore, rich serene bay deeper out)
  let nav_water_2d = mix(vec3<f32>(0.34, 0.58, 0.84), vec3<f32>(0.24, 0.48, 0.76), smoothstep(0.0, 1.0, in.shore_alpha));
  let hdr = mix(hdr_3d, nav_water_2d, m2d);

  // Soft shore alpha (\`0.78 -> 0.94\`) lets Embarcadero piers and shallow reefs blend naturally!
  let alpha = mix(mix(0.76, 0.95, smoothstep(0.0, 0.65, in.shore_alpha)), 0.96, m2d);
  var out: WaterOut;
  out.hdr_color = vec4<f32>(hdr, alpha);
  return out;
}
`, Bt = -122.42, at = 37.8;
function Ln(l) {
  let e = l.length;
  if (e >= 2 && Math.hypot(l[0][0] - l[e - 1][0], l[0][1] - l[e - 1][1]) < 1e-6 && (e -= 1), e < 3) return [];
  let n = 0;
  for (let o = 0; o < e; o++) {
    const d = l[o], c = l[(o + 1) % e];
    n += d[0] * c[1] - c[0] * d[1];
  }
  const t = [];
  if (n >= 0)
    for (let o = 0; o < e; o++) t.push(o);
  else
    for (let o = e - 1; o >= 0; o--) t.push(o);
  const i = [];
  let a = e * e * 2, s = 0;
  const r = (o, d, c, h, g, v, M, R) => {
    const k = (g - c) * (d - h) - (v - h) * (o - c), u = (M - g) * (d - v) - (R - v) * (o - g), x = (c - M) * (d - R) - (h - R) * (o - M);
    return k >= -1e-6 && u >= -1e-6 && x >= -1e-6;
  };
  for (; t.length > 3 && a-- > 0; ) {
    const o = t.length, d = t[(s + o - 1) % o], c = t[s % o], h = t[(s + 1) % o], g = l[d], v = l[c], M = l[h];
    let k = (v[0] - g[0]) * (M[1] - g[1]) - (v[1] - g[1]) * (M[0] - g[0]) > 1e-7;
    if (k)
      for (let u = 0; u < o; u++) {
        const x = t[u];
        if (x === d || x === c || x === h) continue;
        const p = l[x];
        if (r(p[0], p[1], g[0], g[1], v[0], v[1], M[0], M[1])) {
          k = !1;
          break;
        }
      }
    k ? (i.push(d, c, h), t.splice(s % o, 1), s >= t.length && (s = 0)) : s = (s + 1) % t.length;
  }
  return t.length === 3 && i.push(t[0], t[1], t[2]), i;
}
class Pn {
  constructor(e, n) {
    this.gpu = e;
    const t = e.device;
    this.waterBgl = t.createBindGroupLayout({
      label: "water-bgl",
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" }
        }
      ]
    });
    const i = t.createShaderModule({
      label: "water_pbr.wgsl",
      code: kn
    });
    this.pipeline = t.createRenderPipeline({
      label: "water-pbr-pipeline",
      layout: t.createPipelineLayout({
        bindGroupLayouts: [n, this.waterBgl]
      }),
      vertex: {
        module: i,
        entryPoint: "vs_main",
        buffers: [
          {
            arrayStride: 24,
            // pos_local_ecef(12) + enu_xy_and_shore(12)
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x3" },
              { shaderLocation: 1, offset: 12, format: "float32x3" }
            ]
          }
        ]
      },
      fragment: {
        module: i,
        entryPoint: "fs_main",
        targets: [
          {
            format: "rgba16float",
            blend: {
              color: {
                srcFactor: "src-alpha",
                dstFactor: "one-minus-src-alpha",
                operation: "add"
              },
              alpha: {
                srcFactor: "one",
                dstFactor: "zero",
                operation: "add"
              }
            }
          }
        ]
      },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: !1,
        depthCompare: "greater-equal"
      }
    }), this.waterUniformBuf = t.createBuffer({
      label: "water-uniforms",
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    }), this.waterBindGroup = t.createBindGroup({
      layout: this.waterBgl,
      entries: [{ binding: 0, resource: { buffer: this.waterUniformBuf } }]
    });
  }
  pipeline;
  waterBgl;
  waterUniformBuf;
  waterBindGroup;
  originEcef = oe(Bt, at, 0.35);
  basis = Ee(Bt, at);
  uniformData = new Float32Array(16);
  vertexBuffer = null;
  indexBuffer = null;
  indexCount = 0;
  uploadWaterPolygons(e) {
    const n = [], t = [], i = 111132.92, a = 111412.84 * Math.cos(at * Math.PI / 180);
    for (const o of e) {
      if (!o.outer || o.outer.length < 4) continue;
      let d = 999, c = -999, h = 999, g = -999;
      const v = [];
      for (const u of o.outer)
        d = Math.min(d, u[0]), c = Math.max(c, u[0]), h = Math.min(h, u[1]), g = Math.max(g, u[1]), v.push([
          (u[0] - Bt) * a,
          (u[1] - at) * i
        ]);
      if (Math.hypot((c - d) * a, (g - h) * i) < 380) continue;
      const R = Ln(v);
      if (R.length === 0) continue;
      const k = n.length / 6;
      for (let u = 0; u < o.outer.length; u++) {
        const x = o.outer[u][0], p = o.outer[u][1], m = oe(x, p, 1.2), w = v[u];
        n.push(
          m[0] - this.originEcef[0],
          m[1] - this.originEcef[1],
          m[2] - this.originEcef[2],
          w[0],
          w[1],
          1
        );
      }
      for (const u of R)
        t.push(k + u);
    }
    if (t.length === 0) return;
    const s = new Float32Array(n), r = new Uint32Array(t);
    this.vertexBuffer = this.gpu.device.createBuffer({
      label: "sf-bay-water-vb",
      size: s.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
    }), this.indexBuffer = this.gpu.device.createBuffer({
      label: "sf-bay-water-ib",
      size: r.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST
    }), this.gpu.device.queue.writeBuffer(this.vertexBuffer, 0, s), this.gpu.device.queue.writeBuffer(this.indexBuffer, 0, r), this.indexCount = r.length;
  }
  record(e, n, t) {
    if (!this.vertexBuffer || !this.indexBuffer || this.indexCount === 0) return;
    this.uniformData[0] = this.originEcef[0] - n.eyeEcef[0], this.uniformData[1] = this.originEcef[1] - n.eyeEcef[1], this.uniformData[2] = this.originEcef[2] - n.eyeEcef[2], this.uniformData[3] = 0, this.uniformData.set(this.basis.east, 4), this.uniformData.set(this.basis.north, 8), this.uniformData.set(this.basis.up, 12), this.gpu.device.queue.writeBuffer(this.waterUniformBuf, 0, this.uniformData);
    const i = e.beginRenderPass({
      label: "pass-pbr-water",
      colorAttachments: [
        {
          view: this.gpu.targets.hdrColorView,
          loadOp: "load",
          storeOp: "store"
        }
      ],
      depthStencilAttachment: {
        view: this.gpu.targets.depthView,
        depthLoadOp: "load",
        depthStoreOp: "store"
      }
    });
    i.setPipeline(this.pipeline), i.setBindGroup(0, t), i.setBindGroup(1, this.waterBindGroup), i.setVertexBuffer(0, this.vertexBuffer), i.setIndexBuffer(this.indexBuffer, "uint32"), i.drawIndexed(this.indexCount), i.end();
  }
}
function It(l, e, n) {
  if (l === 0) return 0;
  let t = (Math.pow(4, l) - 1) / 3, i = e, a = n, s = 1 << l;
  for (let r = s >> 1; r > 0; r >>= 1) {
    const o = (i & r) !== 0 ? 1 : 0, d = (a & r) !== 0 ? 1 : 0;
    if (t += r * r * (3 * o ^ d), i &= r - 1, a &= r - 1, d === 0) {
      o === 1 && (i = r - 1 - i, a = r - 1 - a);
      const c = i;
      i = a, a = c;
    }
  }
  return t;
}
function We(l, e) {
  let n = 0, t = 0;
  for (; t < 28; ) {
    const s = l[e.pos++];
    if (n |= (s & 127) << t, (s & 128) === 0) return n >>> 0;
    t += 7;
  }
  let i = n >>> 0, a = 268435456;
  for (; ; ) {
    const s = l[e.pos++];
    if (i += (s & 127) * a, (s & 128) === 0) return i;
    a *= 128;
  }
}
function Ot(l) {
  const e = { pos: 0 }, n = We(l, e), t = new Array(n);
  let i = 0;
  for (let a = 0; a < n; a++)
    i += We(l, e), t[a] = { tileId: i, offset: 0, length: 0, runLength: 0 };
  for (let a = 0; a < n; a++)
    t[a].runLength = We(l, e);
  for (let a = 0; a < n; a++)
    t[a].length = We(l, e);
  for (let a = 0; a < n; a++) {
    const s = We(l, e);
    a > 0 && s === 0 ? t[a].offset = t[a - 1].offset + t[a - 1].length : t[a].offset = s - 1;
  }
  return t;
}
function rt(l, e) {
  if (l.length === 0 || e < l[0].tileId) return null;
  let n = 0, t = l.length;
  for (; n < t; ) {
    const s = n + t >>> 1;
    l[s].tileId <= e ? n = s + 1 : t = s;
  }
  const i = n - 1, a = l[i];
  if (a.runLength === 0 || e < a.tileId + a.runLength) return a;
  for (let s = i - 1; s >= 0; s--)
    if (l[s].runLength === 0) return l[s];
  return null;
}
class _e {
  url;
  workers;
  header = null;
  rootEntries = [];
  leafCache = /* @__PURE__ */ new Map();
  initPromise = null;
  constructor(e, n) {
    this.url = e, this.workers = n;
  }
  async ensureInitialized() {
    return this.initPromise || (this.initPromise = this.loadHeaderAndRoot().catch((e) => {
      throw this.initPromise = null, e;
    })), this.initPromise;
  }
  async fetchRange(e, n, t) {
    const i = await fetch(this.url, {
      headers: { Range: `bytes=${e}-${e + n - 1}` },
      signal: t ?? null
    });
    if (!i.ok && i.status !== 206)
      throw new Error(`HTTP ${i.status} fetching ${this.url}`);
    return new Uint8Array(await i.arrayBuffer());
  }
  async loadHeaderAndRoot() {
    const e = await this.fetchRange(0, 16384), n = new DataView(e.buffer, e.byteOffset, e.byteLength);
    if (String.fromCharCode(...e.subarray(0, 7)) !== "PMTiles" || e[7] !== 3)
      throw new Error(`Invalid PMTiles v3 magic in ${this.url}`);
    const i = (r) => Number(n.getBigUint64(r, !0));
    this.header = {
      rootDirOffset: i(8),
      rootDirBytes: i(16),
      leafDirsOffset: i(40),
      leafDirsBytes: i(48),
      tileDataOffset: i(56),
      tileDataBytes: i(64),
      internalCompression: e[97],
      tileType: e[99],
      minZoom: e[100],
      maxZoom: e[101]
    };
    let a;
    this.header.rootDirOffset + this.header.rootDirBytes <= e.byteLength ? a = e.subarray(
      this.header.rootDirOffset,
      this.header.rootDirOffset + this.header.rootDirBytes
    ) : a = await this.fetchRange(this.header.rootDirOffset, this.header.rootDirBytes);
    const s = this.header.internalCompression === 4 ? await this.workers.decompressZstd(a) : a;
    this.rootEntries = Ot(s);
  }
  /** Synchronously checks whether `(z, x, y)` exists when no leaf directories are needed, or async otherwise. */
  async hasTile(e, n, t) {
    await this.ensureInitialized();
    const i = this.header;
    if (e < i.minZoom || e > i.maxZoom) return !1;
    const a = It(e, n, t), s = rt(this.rootEntries, a);
    if (!s) return !1;
    if (s.runLength > 0) return !0;
    const r = await this.getLeafDir(s.offset, s.length), o = rt(r, a);
    return o !== null && o.runLength > 0;
  }
  getLeafDir(e, n) {
    let t = this.leafCache.get(e);
    return t || (t = (async () => {
      const i = this.header, a = await this.fetchRange(i.leafDirsOffset + e, n), s = i.internalCompression === 4 ? await this.workers.decompressZstd(a) : a;
      return Ot(s);
    })().catch((i) => {
      throw this.leafCache.delete(e), i;
    }), this.leafCache.set(e, t)), t;
  }
  async fetchTileZxy(e, n, t, i) {
    await this.ensureInitialized();
    const a = this.header;
    if (e < a.minZoom || e > a.maxZoom) return null;
    const s = It(e, n, t);
    let r = rt(this.rootEntries, s);
    if (!r) return null;
    if (r.runLength === 0) {
      const o = await this.getLeafDir(r.offset, r.length);
      if (r = rt(o, s), !r || r.runLength === 0) return null;
    }
    return this.fetchRange(a.tileDataOffset + r.offset, r.length, i);
  }
}
const En = {}, Un = [
  [-130, 23, -64, 51.5],
  // North America (US + Southern Canada)
  [-161, 18.5, -154, 22.8],
  // Hawaii
  [-11, 35.5, 22, 58],
  // Western & Central Europe + UK
  [128, 30.5, 146, 44],
  // Japan & Korea
  [143, -39.5, 154.5, -26.5]
  // SE Australia
], Rn = [-122.525, 37.705, -122.35, 37.84], Ze = [-122.426, 37.781, -122.384, 37.811];
function je(l, e) {
  return l.west <= e[2] && l.east >= e[0] && l.south <= e[3] && l.north >= e[1];
}
function Dn(l, e) {
  const t = Math.max(0, Math.min(255, Math.floor((l + 180) / 360 * 256))), i = Math.max(-85.05, Math.min(85.05, e)) * Math.PI / 180, a = Math.max(
    0,
    Math.min(255, Math.floor((1 - Math.log(Math.tan(i) + 1 / Math.cos(i)) / Math.PI) * 0.5 * 256))
  );
  return [t, a];
}
class ot {
  constructor(e, n, t, i) {
    if (this.workers = e, this.onLabelsUpdated = t, this.onRoadsLoaded = i, this.z9Bboxes = n?.overview?.z9Bboxes && n.overview.z9Bboxes.length > 0 ? n.overview.z9Bboxes : Un, n && Object.keys(n.shardsZ8).length > 0) {
      this.isShardedR2 = !0, this.baseUrl = n.baseUrl.replace(/\/+$/, ""), this.overviewMaxZ = n.overview.maxZ, this.overviewOrtho = new _e(
        `${this.baseUrl}/${n.overview.ortho}`,
        e
      ), this.overviewTerrain = new _e(
        `${this.baseUrl}/${n.overview.terrain}`,
        e
      );
      for (const [a, s] of Object.entries(n.shardsZ8)) {
        this.shardMap.set(a, s);
        const [r, o] = a.split("/"), d = Number.parseInt(r ?? "-1", 10), c = Number.parseInt(o ?? "-1", 10);
        Number.isFinite(d) && Number.isFinite(c) && this.shardCoords.push({ sx: d, sy: c, info: s });
      }
      if (n.shardsZ4)
        for (const [a, s] of Object.entries(n.shardsZ4)) {
          this.shardZ4Map.set(a, s);
          const [r, o] = a.split("/"), d = Number.parseInt(r ?? "-1", 10), c = Number.parseInt(o ?? "-1", 10);
          Number.isFinite(d) && Number.isFinite(c) && this.shardZ4Coords.push({ sx: d, sy: c, info: s });
        }
      this.metros = n.metros, n.overview.labels && fetch(`${this.baseUrl}/${n.overview.labels}`).then((a) => a.ok ? a.json() : null).then((a) => {
        if (a?.labels) {
          for (const s of a.labels) {
            const r = `ov:${s.kind}:${s.name}:${Math.round(s.lon * 10)}:${Math.round(s.lat * 10)}`;
            this.accumulatedLabels.has(r) || this.accumulatedLabels.set(r, s);
          }
          this.onLabelsUpdated(Array.from(this.accumulatedLabels.values()));
        }
      }).catch(() => {
      });
    } else
      this.isShardedR2 = !1, this.overviewMaxZ = 17, this.overviewOrtho = new _e("/archives/sf-ortho.pmtiles", e), this.overviewTerrain = new _e("/archives/sf-terrain.pmtiles", e), this.legacyBldgClient = new _e("/archives/sf-buildings.pmtiles", e), this.metros = [], fetch("/archives/sf-vectors.json").then((a) => a.json()).then((a) => this.onLabelsUpdated(a.labels)).catch(() => {
      });
  }
  shardMap = /* @__PURE__ */ new Map();
  shardCoords = [];
  shardZ4Map = /* @__PURE__ */ new Map();
  shardZ4Coords = [];
  orthoClients = /* @__PURE__ */ new Map();
  terrainClients = /* @__PURE__ */ new Map();
  orthoZ4Clients = /* @__PURE__ */ new Map();
  terrainZ4Clients = /* @__PURE__ */ new Map();
  bldgClients = /* @__PURE__ */ new Map();
  loadedVectorShards = /* @__PURE__ */ new Set();
  accumulatedLabels = /* @__PURE__ */ new Map();
  z9Bboxes;
  overviewOrtho;
  overviewTerrain;
  legacyBldgClient = null;
  overviewMaxZ = 9;
  baseUrl = "/archives";
  isShardedR2;
  metros;
  static async load(e, n, t) {
    const i = (En?.VITE_MAPS_CDN_URL ?? "https://tiles.geobrowser.io").replace(/\/+$/, "");
    try {
      const a = await fetch(`${i}/manifests/latest.json`);
      if (a.ok) {
        const s = await a.json();
        return new ot(e, s, n, t);
      }
    } catch {
    }
    return new ot(e, null, n, t);
  }
  inZ9Coverage(e) {
    for (const n of this.z9Bboxes)
      if (je(e, n)) return !0;
    return !1;
  }
  maxOrthoZoomAt(e, n, t, i, a) {
    const s = a ? 15 : 17, r = a ? 15 : 16;
    if (!this.isShardedR2)
      return je(i, Ze) ? s : je(i, Rn) ? 15 : 2;
    if (e < 8) {
      const g = 8 - e, v = n << g, M = (n + 1 << g) - 1, R = t << g, k = (t + 1 << g) - 1;
      for (const u of this.shardCoords)
        if (u.sx >= v && u.sx <= M && u.sy >= R && u.sy <= k)
          return Math.min(s, u.info.orthoMaxZ);
      if (this.shardZ4Coords.length > 0)
        if (e < 4) {
          const u = 4 - e, x = n << u, p = (n + 1 << u) - 1, m = t << u, w = (t + 1 << u) - 1;
          for (const B of this.shardZ4Coords)
            if (B.sx >= x && B.sx <= p && B.sy >= m && B.sy <= w)
              return Math.min(s, B.info.orthoMaxZ);
        } else {
          const u = e - 4, x = this.shardZ4Map.get(`${n >> u}/${t >> u}`);
          if (x) return Math.min(s, x.orthoMaxZ);
        }
      return this.inZ9Coverage(i) ? this.overviewMaxZ : 7;
    }
    const o = e - 8, d = n >> o, c = t >> o, h = this.shardMap.get(`${d}/${c}`);
    if (!h) {
      const g = this.shardZ4Map.get(`${n >> e - 4}/${t >> e - 4}`);
      return g ? Math.min(s, g.orthoMaxZ) : this.inZ9Coverage(i) ? this.overviewMaxZ : 7;
    }
    return !a && h.coreBbox && je(i, h.coreBbox) ? h.orthoMaxZ : h.urbanBbox && je(i, h.urbanBbox) ? Math.min(r, h.orthoMaxZ) : 13;
  }
  maxTerrainZoomAt(e, n, t) {
    if (!this.isShardedR2 || e < 8) return 15;
    const i = e - 8, a = this.shardMap.get(`${n >> i}/${t >> i}`);
    if (a) return a.terrainMaxZ;
    const s = this.shardZ4Map.get(`${n >> e - 4}/${t >> e - 4}`);
    return s ? s.terrainMaxZ : this.overviewMaxZ;
  }
  fetchOrthoTile(e, n, t, i) {
    if (!this.isShardedR2 || e <= this.overviewMaxZ)
      return this.overviewOrtho.fetchTileZxy(e, n, t, i);
    const a = e - 8, s = `${n >> a}/${t >> a}`, r = this.shardMap.get(s);
    if (r && e <= r.orthoMaxZ) {
      let c = this.orthoClients.get(s);
      return c || (c = new _e(`${this.baseUrl}/${r.ortho}`, this.workers), this.orthoClients.set(s, c)), c.fetchTileZxy(e, n, t, i);
    }
    const o = `${n >> e - 4}/${t >> e - 4}`, d = this.shardZ4Map.get(o);
    if (d && e <= d.orthoMaxZ) {
      let c = this.orthoZ4Clients.get(o);
      return c || (c = new _e(`${this.baseUrl}/${d.ortho}`, this.workers), this.orthoZ4Clients.set(o, c)), c.fetchTileZxy(e, n, t, i);
    }
    return Promise.resolve(null);
  }
  fetchTerrainTile(e, n, t, i) {
    if (!this.isShardedR2 || e <= this.overviewMaxZ)
      return this.overviewTerrain.fetchTileZxy(e, n, t, i);
    const a = e - 8, s = `${n >> a}/${t >> a}`, r = this.shardMap.get(s);
    if (r && e <= r.terrainMaxZ) {
      let c = this.terrainClients.get(s);
      return c || (c = new _e(`${this.baseUrl}/${r.terrain}`, this.workers), this.terrainClients.set(s, c)), c.fetchTileZxy(e, n, t, i);
    }
    const o = `${n >> e - 4}/${t >> e - 4}`, d = this.shardZ4Map.get(o);
    if (d && e <= d.terrainMaxZ) {
      let c = this.terrainZ4Clients.get(o);
      return c || (c = new _e(`${this.baseUrl}/${d.terrain}`, this.workers), this.terrainZ4Clients.set(o, c)), c.fetchTileZxy(e, n, t, i);
    }
    return Promise.resolve(null);
  }
  hasBuildingsAtTile(e, n, t) {
    if (!this.isShardedR2) {
      const s = 1 << e, r = (n + 0.5) / s * 360 - 180, o = Math.atan(Math.sinh(Math.PI * (1 - 2 * (t + 0.5) / s))) * 180 / Math.PI;
      return r >= Ze[0] && r <= Ze[2] && o >= Ze[1] && o <= Ze[3];
    }
    if (e < 8) return !1;
    const i = e - 8;
    return !!this.shardMap.get(`${n >> i}/${t >> i}`)?.buildings;
  }
  fetchBuildingTile(e, n, t) {
    if (!this.isShardedR2)
      return this.legacyBldgClient ? this.legacyBldgClient.fetchTileZxy(e, n, t) : Promise.resolve(null);
    const i = e - 8, a = `${n >> i}/${t >> i}`, s = this.shardMap.get(a);
    if (!s?.buildings) return Promise.resolve(null);
    let r = this.bldgClients.get(a);
    return r || (r = new _e(`${this.baseUrl}/${s.buildings}`, this.workers), this.bldgClients.set(a, r)), r.fetchTileZxy(e, n, t);
  }
  ensureVectorsNear(e, n) {
    if (!this.isShardedR2) return;
    const [t, i] = Dn(e, n);
    for (let a = -1; a <= 1; a++)
      for (let s = -1; s <= 1; s++) {
        const r = `${t + s}/${i + a}`;
        if (this.loadedVectorShards.has(r)) continue;
        const o = this.shardMap.get(r);
        o?.vectors && (this.loadedVectorShards.add(r), fetch(`${this.baseUrl}/${o.vectors}`).then((d) => d.ok ? d.json() : null).then((d) => {
          if (d) {
            if (d.labels) {
              for (const c of d.labels) {
                const h = `${c.name}:${Math.round(c.lon * 100)}:${Math.round(c.lat * 100)}`;
                this.accumulatedLabels.has(h) || this.accumulatedLabels.set(h, c);
              }
              this.onLabelsUpdated(Array.from(this.accumulatedLabels.values()));
            }
            d.roads && d.roads.length > 0 && this.onRoadsLoaded?.(r, d.roads);
          }
        }).catch(() => {
        }));
      }
  }
}
const Me = 9;
function An(l, e, n, t) {
  const i = Me, a = new Float32Array(i * i), s = new Uint16Array(i * i), r = l.length / 8 | 0, o = Math.max(1, r / 256 | 0), d = kt(e), c = d.latDeg * Math.PI / 180, h = d.lonDeg * Math.PI / 180, g = Math.cos(c) * Math.cos(h), v = Math.cos(c) * Math.sin(h), M = Math.sin(c), R = d.altM;
  for (let x = 0; x < r; x += o) {
    const p = x * 8, m = l[p + 3], w = l[p + 4], B = Math.max(0, Math.min(i - 1, Math.round(m * (i - 1)))), T = Math.max(0, Math.min(i - 1, Math.round(w * (i - 1)))), L = R + l[p] * g + l[p + 1] * v + l[p + 2] * M, A = T * i + B;
    a[A] += L, s[A] += 1;
  }
  const k = Math.max(0, 0.5 * (n + t)), u = new Float32Array(i * i);
  for (let x = 0; x < i * i; x++)
    u[x] = s[x] > 0 ? a[x] / s[x] : k;
  return u;
}
function he(l, e, n) {
  return `${l}/${e}/${n}`;
}
function qt(l, e, n) {
  const t = 1 << l, i = e / t * 360 - 180, a = (e + 1) / t * 360 - 180, s = Math.atan(Math.sinh(Math.PI * (1 - 2 * n / t))) * 180 / Math.PI, r = Math.atan(Math.sinh(Math.PI * (1 - 2 * (n + 1) / t))) * 180 / Math.PI;
  return { west: i, south: r, east: a, north: s };
}
class Cn {
  constructor(e, n, t, i) {
    this.router = e, this.vram = n, this.uploadOrthoTile = t, this.uploadTerrainTile = i;
  }
  orthoMap = /* @__PURE__ */ new Map();
  terrainMap = /* @__PURE__ */ new Map();
  missingOrtho = /* @__PURE__ */ new Set();
  missingTerrain = /* @__PURE__ */ new Set();
  orthoBackoff = /* @__PURE__ */ new Map();
  terrainBackoff = /* @__PURE__ */ new Map();
  inFlightOrtho = /* @__PURE__ */ new Map();
  inFlightTerrain = /* @__PURE__ */ new Map();
  abortedFetchCount = 0;
  activeFetchCount = 0;
  hasActiveFades = !1;
  get totalInFlight() {
    return this.inFlightOrtho.size + this.inFlightTerrain.size;
  }
  /** Bilinearly samples the highest-resolution loaded `QM01` terrain elevation (`m`) at `(lonDeg, latDeg)`. */
  sampleGroundHeightM(e, n) {
    const i = Math.max(-85.05, Math.min(85.05, n)) * Math.PI / 180, a = (e + 180) / 360, s = (1 - Math.log(Math.tan(i) + 1 / Math.cos(i)) / Math.PI) * 0.5, r = 32768, o = Math.max(0, Math.min(r - 1, Math.floor(a * r))), d = Math.max(0, Math.min(r - 1, Math.floor(s * r))), c = this.findNearestTerrain(15, o, d);
    if (!c) return 0;
    const h = c.tile, g = h.heightGrid;
    if (!g) return Math.max(0, 0.5 * (h.minHeightM + h.maxHeightM));
    const v = 1 << h.z, M = Math.max(0, Math.min(1, a * v - h.x)), R = Math.max(0, Math.min(1, s * v - h.y)), k = M * (Me - 1), u = R * (Me - 1), x = Math.min(Me - 2, Math.floor(k)), p = Math.min(Me - 2, Math.floor(u)), m = k - x, w = u - p, B = g[p * Me + x], T = g[p * Me + x + 1], L = g[(p + 1) * Me + x], A = g[(p + 1) * Me + x + 1];
    return (B * (1 - m) + T * m) * (1 - w) + (L * (1 - m) + A * m) * w;
  }
  /**
   * Traverses the planetary quadtree for `camera`, returning a 100% hole-free list of renderable
   * leaf tiles (backed by ancestor UV fallback whenever child ortho/terrain is still streaming)
   * and dispatching/aborting prioritized HTTP `206` fetches.
   */
  updateFrame(e, n, t, i, a) {
    const s = e.viewMode === "2d" || e.map2dBlend > 0.65, r = e.rangeM > 12e4, o = e.isMovingFast ? s ? 13 : 11.5 : s ? r ? 7.2 : 9.5 : 7.5, d = 2 * Math.tan(e.fovYRad * 0.5), c = /* @__PURE__ */ new Map(), h = /* @__PURE__ */ new Map(), g = [];
    for (let p = 0; p <= 1; p++) {
      const m = 1 << p;
      for (let w = 0; w < m; w++)
        for (let B = 0; B < m; B++) {
          const T = he(p, B, w);
          !this.orthoMap.has(T) && !this.missingOrtho.has(T) && c.set(T, { z: p, x: B, y: w, priority: 1e9 - p * 1e6 }), !this.terrainMap.has(T) && !this.missingTerrain.has(T) && h.set(T, { z: p, x: B, y: w, priority: 12e8 - p * 1e6 });
        }
    }
    const v = [
      e.eyeEcef[0] / 6378137,
      e.eyeEcef[1] / 6378137,
      e.eyeEcef[2] / Be
    ], M = v[0] * v[0] + v[1] * v[1] + v[2] * v[2], R = kt(e.eyeEcef), k = (p, m, w) => {
      const B = qt(p, m, w), T = 0.5 * (B.west + B.east), L = 0.5 * (B.south + B.north), A = oe(T, L, 20);
      if (p >= 3 && M > 1.0005) {
        const J = Math.max(B.west, Math.min(B.east, R.lonDeg)), se = Math.max(B.south, Math.min(B.north, R.latDeg)), ae = oe(J, se, 4e3), me = ae[0] / 6378137 - v[0], fe = ae[1] / 6378137 - v[1], ye = ae[2] / Be - v[2], Ce = -(me * v[0] + fe * v[1] + ye * v[2]), Ue = M - 1;
        if (Ce > Ue) {
          const ze = me * me + fe * fe + ye * ye, Pe = Ce - Ue;
          if (Pe * Pe / Math.max(1e-12, ze) > Ue) return;
        }
      }
      const E = L * Math.PI / 180, D = 4007501668e-2 * Math.max(0.15, Math.cos(E)) / (1 << p), O = A[0] - e.eyeEcef[0], b = A[1] - e.eyeEcef[1], y = A[2] - e.eyeEcef[2];
      if (p >= 3) {
        let J = D * 0.9 + 1200;
        if (p <= 5) {
          const se = oe(B.west, B.south, 20), ae = oe(B.east, B.north, 20), me = Math.hypot(se[0] - A[0], se[1] - A[1], se[2] - A[2]), fe = Math.hypot(ae[0] - A[0], ae[1] - A[1], ae[2] - A[2]);
          J = Math.max(J, me, fe) + 2e4;
        }
        for (const se of e.frustumPlanesRte)
          if (se.nx * O + se.ny * b + se.nz * y + se.d < -J)
            return;
      }
      const j = Math.hypot(O, b, y), Y = Math.max(1, j - D * 0.5), Z = D / 256 * t / (Y * d), _ = this.router.maxOrthoZoomAt(p, m, w, B, s), V = this.router.maxTerrainZoomAt(p, m, w), I = Math.max(_, s ? Math.min(V, 15) : V), K = p < I && (p < 4 || Z > o), q = he(p, m, w), H = e.projectEcefToScreen(A, n, t), z = Math.pow(H.x / n * 2 - 1, 2) + Math.pow(H.y / t * 2 - 1, 2), Q = 1 / (1 + 2 * Math.min(4, z)), X = Z * Q;
      if (p <= _ && !this.orthoMap.has(q) && !this.missingOrtho.has(q)) {
        const J = this.orthoBackoff.get(q);
        (!J || a >= J.retryAfterMs) && (!K || p === 4 || p === 8 || p === 12) && c.set(q, { z: p, x: m, y: w, priority: X * 1.2 });
      }
      const ce = Math.min(p, V), le = p - ce, pe = m >> le, ve = w >> le, Le = he(ce, pe, ve);
      if (!this.terrainMap.has(Le) && !this.missingTerrain.has(Le)) {
        const J = this.terrainBackoff.get(Le);
        (!J || a >= J.retryAfterMs) && (!K || ce === 4 || ce === 8 || ce === 12) && h.set(Le, { z: ce, x: pe, y: ve, priority: X * 1.5 });
      }
      if (K) {
        const J = m * 2, se = w * 2;
        k(p + 1, J, se), k(p + 1, J + 1, se), k(p + 1, J, se + 1), k(p + 1, J + 1, se + 1);
      } else
        g.push({ z: p, x: m, y: w });
    };
    k(0, 0, 0), this.reconcileInFlight(
      this.inFlightOrtho,
      c,
      (p, m, w, B) => this.router.fetchOrthoTile(p, m, w, B),
      this.missingOrtho,
      this.orthoBackoff,
      async (p, m, w, B) => {
        const T = await this.uploadOrthoTile(p, m, w, B, p <= 2);
        return T ? (this.orthoMap.set(T.key, T), !0) : !1;
      },
      10
    ), this.reconcileInFlight(
      this.inFlightTerrain,
      h,
      (p, m, w, B) => this.router.fetchTerrainTile(p, m, w, B),
      this.missingTerrain,
      this.terrainBackoff,
      async (p, m, w, B) => {
        const T = await this.uploadTerrainTile(p, m, w, B, p <= 2);
        return T ? (this.terrainMap.set(T.key, T), !0) : !1;
      },
      8
    ), this.activeFetchCount = this.totalInFlight;
    const u = [], x = /* @__PURE__ */ new Set();
    this.hasActiveFades = !1;
    for (const p of g) {
      const m = this.findNearestOrtho(p.z, p.x, p.y), w = Math.min(p.z, 15), B = p.z - w, T = this.findNearestTerrain(
        w,
        p.x >> B,
        p.y >> B
      );
      if (!m || !T) continue;
      this.vram.touch(`ortho:${m.tile.key}`, i), this.vram.touch(`dem:${T.tile.key}`, i);
      const L = Math.max(T.tile.z, m.tile.z, Math.min(p.z, 15)), A = Math.max(0, p.z - L), E = p.x >> A, D = p.y >> A, O = `${L}/${E}/${D}@dem:${T.tile.key}`;
      if (x.has(O)) continue;
      x.add(O);
      const b = L - T.tile.z, y = 1 / Math.pow(2, b), j = (E - T.tile.x * Math.pow(2, b)) * y, Y = (D - T.tile.y * Math.pow(2, b)) * y, te = Math.pow(2, m.tile.z - T.tile.z), Z = T.tile.x * te - m.tile.x, _ = T.tile.y * te - m.tile.y, V = a - m.tile.readyTimeMs;
      let I = 1, $ = null, K = [
        te,
        te,
        Z,
        _
      ];
      if (V < 160 && m.tile.z > 0) {
        const q = this.findNearestOrtho(
          m.tile.z - 1,
          m.tile.x >> 1,
          m.tile.y >> 1
        );
        if (q) {
          this.vram.touch(`ortho:${q.tile.key}`, i), $ = q.tile;
          const H = Math.pow(2, q.tile.z - T.tile.z);
          K = [
            H,
            H,
            T.tile.x * H - q.tile.x,
            T.tile.y * H - q.tile.y
          ], I = Math.min(1, Math.max(0, V / 160)), I < 1 && (this.hasActiveFades = !0);
        }
      }
      u.push({
        z: L,
        x: E,
        y: D,
        terrain: T.tile,
        terrainUvTransform: [y, y, j, Y],
        ortho: m.tile,
        orthoUvTransform: [te, te, Z, _],
        parentOrtho: $,
        parentOrthoUvTransform: K,
        fadeAlpha: I
      });
    }
    return u;
  }
  findNearestOrtho(e, n, t) {
    let i = e, a = n, s = t;
    for (; i >= 0; ) {
      const r = this.orthoMap.get(he(i, a, s));
      if (r) return { tile: r };
      i -= 1, a >>= 1, s >>= 1;
    }
    return null;
  }
  findNearestTerrain(e, n, t) {
    let i = e, a = n, s = t;
    for (; i >= 0; ) {
      const r = this.terrainMap.get(he(i, a, s));
      if (r) return { tile: r };
      i -= 1, a >>= 1, s >>= 1;
    }
    return null;
  }
  reconcileInFlight(e, n, t, i, a, s, r) {
    for (const [d, c] of e)
      n.has(d) ? c.missedFrames = 0 : (c.missedFrames += 1, c.missedFrames >= 2 && (c.ctrl.abort(), e.delete(d), this.abortedFetchCount += 1));
    if (e.size >= r) return;
    const o = [...n.entries()].filter(([d]) => !e.has(d)).sort((d, c) => c[1].priority - d[1].priority);
    for (const [d, c] of o) {
      if (e.size >= r) break;
      const h = new AbortController();
      e.set(d, { ctrl: h, missedFrames: 0 }), t(c.z, c.x, c.y, h.signal).then(async (g) => {
        if (h.signal.aborted) return;
        if (!g) {
          a.delete(d), i.add(d);
          return;
        }
        await s(c.z, c.x, c.y, g) ? a.delete(d) : a.set(d, { attempts: 1, retryAfterMs: performance.now() + 2500 });
      }).catch(() => {
        if (h.signal.aborted) return;
        const v = (a.get(d)?.attempts ?? 0) + 1;
        v >= 2 ? (a.delete(d), i.add(d)) : a.set(d, { attempts: v, retryAfterMs: performance.now() + 2e3 * v });
      }).finally(() => {
        e.delete(d);
      });
    }
  }
}
const St = 16383;
class zn {
  constructor(e, n, t, i) {
    this.router = e, this.workers = n, this.device = t, this.vram = i;
  }
  loadedTiles = /* @__PURE__ */ new Map();
  missingKeys = /* @__PURE__ */ new Set();
  inFlight = /* @__PURE__ */ new Set();
  pendingUploads = [];
  pendingUploadKeys = /* @__PURE__ */ new Set();
  retryBackoff = /* @__PURE__ */ new Map();
  slotToTile = /* @__PURE__ */ new Map();
  nextSlot = 1;
  activeTargetZ = 15;
  get hasPendingLoads() {
    return this.inFlight.size > 0 || this.pendingUploads.length > 0;
  }
  canRequestKey(e, n) {
    if (this.missingKeys.has(e) || this.inFlight.has(e) || this.pendingUploadKeys.has(e)) return !1;
    const t = this.retryBackoff.get(e);
    return !t || n >= t.retryAfterMs;
  }
  /**
   * Drains decoded building buffers onto the GPU with a strict per-frame byte budget so
   * multi-megabyte `z15` tile bursts never cause main-thread / GPU upload seizures while zooming!
   */
  drainPendingUploads(e) {
    if (this.pendingUploads.length === 0) return;
    const n = e ? 1 : 2, t = e ? 3 * 1024 * 1024 : 8 * 1024 * 1024;
    let i = 0, a = 0;
    for (; this.pendingUploads.length > 0 && i < n; ) {
      const s = this.pendingUploads.shift();
      if (this.pendingUploadKeys.delete(s.key), this.loadedTiles.has(s.key)) continue;
      const r = s.vertexBytes.byteLength, o = s.indices.byteLength, d = r + o, c = this.device.createBuffer({
        label: `bldg-vb-${s.key}`,
        size: r,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
      }), h = this.device.createBuffer({
        label: `bldg-ib-${s.key}`,
        size: o,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST
      });
      this.device.queue.writeBuffer(c, 0, s.vertexBytes), this.device.queue.writeBuffer(h, 0, s.indices);
      const g = this.allocateSlot(), v = {
        key: s.key,
        slotId: g,
        z: s.z,
        x: s.x,
        y: s.y,
        originEcef: s.originEcef,
        vertexBuffer: c,
        indexBuffer: h,
        indexCount: s.indices.length,
        byteLength: d,
        features: s.features
      };
      if (!this.vram.admit(
        {
          key: `bldg:${s.key}`,
          byteLength: d,
          pinnedRoot: !1,
          lastUsedFrame: this.vram.latestFrame,
          destroy: () => {
            this.loadedTiles.delete(s.key), this.slotToTile.delete(g), c.destroy(), h.destroy();
          }
        },
        this.vram.latestFrame
      )) {
        c.destroy(), h.destroy(), this.retryBackoff.set(s.key, { attempts: 1, retryAfterMs: performance.now() + 2500 });
        continue;
      }
      if (this.retryBackoff.delete(s.key), this.slotToTile.set(g, v), this.loadedTiles.set(s.key, v), i += 1, a += d, a >= t) break;
    }
  }
  resolvePickedFeature(e) {
    if (e === 0) return null;
    const n = e >>> 16 & 65535, t = e & 65535, i = this.slotToTile.get(n);
    return !i || t === 0 || t > i.features.length ? null : {
      tileKey: i.key,
      featureIdx: t,
      summary: i.features[t - 1]
    };
  }
  /**
   * Finds the packed `(slotId << 16) | featureIdx` of the loaded building closest to `(lonDeg, latDeg)`
   * within `maxDistM`, preferring full `z15` footprints (3x3 tile neighborhood) over `z13` HLOD.
   */
  findNearestPackedId(e, n, t = 48) {
    const a = Math.max(-84, Math.min(84, n)) * Math.PI / 180, s = (e + 180) / 360, r = (1 - Math.log(Math.tan(a) + 1 / Math.cos(a)) / Math.PI) * 0.5, o = Math.cos(a), d = (c, h) => {
      const g = 1 << c, v = Math.max(0, Math.min(g - 1, Math.floor(s * g))), M = Math.max(0, Math.min(g - 1, Math.floor(r * g)));
      let R = t, k = 0;
      for (let u = -h; u <= h; u++)
        for (let x = -h; x <= h; x++) {
          const p = v + x, m = M + u;
          if (p < 0 || p >= g || m < 0 || m >= g) continue;
          const w = this.loadedTiles.get(he(c, p, m));
          if (!(!w || w.features.length === 0))
            for (let B = 0; B < w.features.length; B++) {
              const T = w.features[B], L = (T.centroidLat - n) * 111132.92, A = (T.centroidLon - e) * 111412.84 * o, E = Math.hypot(L, A);
              E < R && (R = E, k = (w.slotId & 65535) << 16 | B + 1 & 65535);
            }
        }
      return k !== 0 ? { packedId: k, z: c } : null;
    };
    return d(15, 1) ?? d(13, 0);
  }
  allocateSlot() {
    for (let e = 0; e < St; e++) {
      const n = (this.nextSlot - 1 + e) % St + 1;
      if (!this.slotToTile.has(n))
        return this.nextSlot = n % St + 1, n;
    }
    return 1;
  }
  updateFrame(e, n, t, i, a) {
    this.drainPendingUploads(e.isMovingFast);
    const s = e.map2dBlend > 0.5, r = s ? 16e3 : 34e3;
    if (!i || !t || e.rangeM > r) return [];
    const o = s ? 5200 : 8e3, d = s ? 4600 : 7200;
    this.activeTargetZ === 15 && e.rangeM > o ? this.activeTargetZ = 13 : this.activeTargetZ === 13 && e.rangeM < d && (this.activeTargetZ = 15);
    const c = this.activeTargetZ, h = oe(e.targetLonDeg, e.targetLatDeg, 20), g = (b, y, j, Y) => {
      if (!this.router.hasBuildingsAtTile(b, y, j)) return -1;
      const te = qt(b, y, j), Z = oe(0.5 * (te.west + te.east), 0.5 * (te.south + te.north), 60), _ = Z[0] - h[0], V = Z[1] - h[1], I = Z[2] - h[2], $ = Math.hypot(_, V, I);
      if ($ > Y) return -1;
      const K = Z[0] - e.eyeEcef[0], q = Z[1] - e.eyeEcef[1], H = Z[2] - e.eyeEcef[2], z = b === 13 ? 2900 : 980;
      for (const Q of e.frustumPlanesRte)
        if (Q.nx * K + Q.ny * q + Q.nz * H + Q.d < -z) return -1;
      return $;
    }, v = [], M = /* @__PURE__ */ new Set(), R = (b, y) => {
      M.has(b.key) || (M.add(b.key), v.push({ tile: b, distM: y }));
    }, k = 8192, u = 0.24, x = 0.19, p = Math.max(0, Math.floor((e.targetLonDeg - u + 180) / 360 * k)), m = Math.min(k - 1, Math.floor((e.targetLonDeg + u + 180) / 360 * k)), w = (b) => {
      const y = Math.max(-84, Math.min(84, b)) * Math.PI / 180;
      return Math.max(0, Math.min(k - 1, Math.floor((1 - Math.log(Math.tan(y) + 1 / Math.cos(y)) / Math.PI) * 0.5 * k)));
    }, B = w(e.targetLatDeg + x), T = w(e.targetLatDeg - x), L = s ? Math.min(6e3, Math.max(4200, e.rangeM * 1.45)) : Math.min(8500, Math.max(5800, e.rangeM * 1.45)), A = s ? 8 : 14, E = performance.now(), D = [];
    for (let b = B; b <= T; b++)
      for (let y = p; y <= m; y++) {
        const j = g(13, y, b, 25e3);
        if (j < 0) continue;
        const Y = he(13, y, b);
        if (!(c === 15 && j <= L)) {
          const I = this.loadedTiles.get(Y);
          I ? R(I, j) : this.canRequestKey(Y, E) && D.push({ z: 13, tx: y, ty: b, distM: j + 4e3 });
          continue;
        }
        const Z = [], _ = y << 2, V = b << 2;
        for (let I = 0; I < 4; I++)
          for (let $ = 0; $ < 4; $++) {
            const K = _ + $, q = V + I, H = g(15, K, q, L + 1200);
            if (H < 0) continue;
            const z = he(15, K, q), Q = this.loadedTiles.get(z);
            Q ? Z.push({ tile: Q, distM: H }) : this.canRequestKey(z, E) && D.push({ z: 15, tx: K, ty: q, distM: H });
          }
        if (Z.length > 0)
          for (const I of Z) R(I.tile, I.distM);
        else {
          const I = this.loadedTiles.get(Y);
          I ? R(I, j) : this.canRequestKey(Y, E) && D.push({ z: 13, tx: y, ty: b, distM: j + 2e3 });
        }
      }
    D.sort((b, y) => b.distM - y.distM);
    for (const b of D) {
      if (this.inFlight.size >= A) break;
      e.isMovingFast && b.z === 15 || this.triggerLoad(b.z, b.tx, b.ty);
    }
    v.sort((b, y) => b.distM - y.distM);
    const O = [];
    for (const { tile: b } of v) {
      this.vram.touch(`bldg:${b.key}`, a);
      const y = this.findOrthoForBuildingTile(
        b.z,
        b.x,
        b.y,
        n,
        t
      );
      this.vram.touch(`ortho:${y.ortho.key}`, a), O.push({
        tile: b,
        roofOrtho: y.ortho,
        orthoUvTransform: y.uvTransform
      });
    }
    return O;
  }
  findOrthoForBuildingTile(e, n, t, i, a) {
    let s = e, r = n, o = t;
    for (; s >= 0; ) {
      const d = i.get(he(s, r, o));
      if (d) {
        const c = e - s, h = 1 / (1 << c);
        return {
          ortho: d,
          uvTransform: [h, h, (n - (r << c)) * h, (t - (o << c)) * h]
        };
      }
      s -= 1, r >>= 1, o >>= 1;
    }
    return { ortho: a, uvTransform: [1, 1, 0, 0] };
  }
  triggerLoad(e, n, t) {
    const i = he(e, n, t);
    this.inFlight.add(i), this.router.fetchBuildingTile(e, n, t).then(async (a) => {
      if (!a) {
        this.missingKeys.add(i);
        return;
      }
      const s = await this.workers.decodeBuildingsBm01(a);
      this.loadedTiles.has(i) || this.pendingUploadKeys.has(i) || (this.pendingUploadKeys.add(i), this.pendingUploads.push({
        key: i,
        z: e,
        x: n,
        y: t,
        originEcef: s.originEcef,
        vertexBytes: s.vertexBytes,
        indices: s.indices,
        features: s.features
      }));
    }).catch((a) => {
      const r = (this.retryBackoff.get(i)?.attempts ?? 0) + 1;
      r >= 2 ? (this.retryBackoff.delete(i), this.missingKeys.add(i)) : this.retryBackoff.set(i, {
        attempts: r,
        retryAfterMs: performance.now() + 2e3 * r
      }), console.warn("Building tile load error:", i, a);
    }).finally(() => {
      this.inFlight.delete(i);
    });
  }
}
const Fn = [
  {
    category: "Aerial & Satellite Imagery",
    source: "USGS HRO/NAIP · GSI Japan · IGN FR/ES · swisstopo · PDOK · Berlin · basemap.at · NSW · Toronto · EOX Sentinel-2",
    detail: "8–30 cm open urban orthoimagery (z14–z17) + global Sentinel-2 / BlueMarble overview (KTX2 BC7/ASTC)",
    license: "Public Domain · CC0 · CC-BY 4.0 · Etalab 2.0"
  },
  {
    category: "Terrain & Coastal Elevation",
    source: "USGS 3DEP · Copernicus DEM GLO-30 · National LiDAR (DEFRA, IGN, GSI, HRDEM, ELVIS)",
    detail: "1 m–30 m global bare-earth elevation triangulated into error-bounded RTIN meshes (QM01)",
    license: "Public Domain · Open Government"
  },
  {
    category: "3D Buildings & Entity Links",
    source: "Overture Maps Foundation · DataSF · NYC DoITT · MLIT PLATEAU · 3DBAG · OpenStreetMap",
    detail: "Global 128-bit GERS UUIDs, municipal LiDAR heights & roof shapes (BM01 z13 HLOD + z15 LOD2)",
    license: "CDLA-Permissive-2.0 · ODbL · Public Domain"
  },
  {
    category: "Shorelines, Places & Streets",
    source: "OpenStreetMap · OpenFreeMap",
    detail: "Global water polygons, multilingual neighborhood hierarchy, and street/landmark labels",
    license: "ODbL 1.0"
  }
];
class Gn {
  rootEl;
  btnEl;
  popoverEl;
  isOpen = !1;
  constructor(e) {
    this.rootEl = document.createElement("div"), this.rootEl.className = "geo-datasets-anchor";
    const n = Fn.map(
      (i) => `
      <div class="geo-dataset-item">
        <div class="geo-dataset-head">
          <span class="geo-dataset-cat">${i.category}</span>
          <span class="geo-dataset-lic">${i.license}</span>
        </div>
        <div class="geo-dataset-src">${i.source}</div>
        <div class="geo-dataset-desc">${i.detail}</div>
      </div>
    `
    ).join("");
    this.rootEl.innerHTML = `
      <div class="geo-datasets-popover" id="geo-datasets-popover" hidden>
        <div class="geo-datasets-popover-header">
          <span>Map Datasets &amp; Open Licenses</span>
          <button type="button" class="geo-datasets-close" aria-label="Close datasets info">&times;</button>
        </div>
        <div class="geo-datasets-list">
          ${n}
        </div>
      </div>
      <button type="button" class="geo-datasets-btn" id="geo-datasets-btn" aria-expanded="false">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 1.6L1.5 5L8 8.4L14.5 5L8 1.6Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
          <path d="M1.5 8.2L8 11.6L14.5 8.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M1.5 11.3L8 14.7L14.5 11.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <span>Datasets</span>
      </button>
    `, e.appendChild(this.rootEl), this.btnEl = this.rootEl.querySelector("#geo-datasets-btn"), this.popoverEl = this.rootEl.querySelector("#geo-datasets-popover");
    const t = this.rootEl.querySelector(".geo-datasets-close");
    this.btnEl.onclick = (i) => {
      i.stopPropagation(), this.setOpen(!this.isOpen);
    }, t.onclick = (i) => {
      i.stopPropagation(), this.setOpen(!1);
    }, this.popoverEl.onclick = (i) => i.stopPropagation(), window.addEventListener("pointerdown", (i) => {
      this.isOpen && !this.rootEl.contains(i.target) && this.setOpen(!1);
    }), window.addEventListener("keydown", (i) => {
      i.key === "Escape" && this.isOpen && this.setOpen(!1);
    });
  }
  setOpen(e) {
    this.isOpen = e, this.popoverEl.hidden = !e, this.btnEl.setAttribute("aria-expanded", e ? "true" : "false"), this.btnEl.classList.toggle("active", e);
  }
}
const Vt = "geo-maps-elev-styles", In = `
.geo-elev-ctrl {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 24;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(11, 17, 29, 0.84);
  backdrop-filter: blur(12px);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.34);
  font-family: Inter, system-ui, sans-serif;
  user-select: none;
}
.geo-elev-ctrl[hidden] { display: none !important; }
.geo-elev-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #cbd5e1;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}
.geo-elev-btn:hover { background: rgba(56, 189, 248, 0.18); color: #ffffff; }
.geo-elev-btn:active { background: rgba(56, 189, 248, 0.32); color: #ffffff; }
.geo-elev-handle {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 34px;
  height: 24px;
  padding: 0 4px;
  border: 1px solid rgba(255, 255, 255, 0.10);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.06);
  color: #94a3b8;
  font: 600 10px ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  cursor: ns-resize;
  touch-action: none;
}
.geo-elev-handle.active {
  color: #7dd3fc;
  border-color: rgba(56, 189, 248, 0.45);
  background: rgba(56, 189, 248, 0.16);
}
`;
function On() {
  if (typeof document > "u" || document.getElementById(Vt)) return;
  const l = document.createElement("style");
  l.id = Vt, l.textContent = In, document.head.appendChild(l);
}
class Vn {
  root;
  handleBtn;
  holdTimer = null;
  lastRoundedM = -1;
  constructor(e, n, t = 12) {
    On();
    const i = document.createElement("div");
    i.className = "geo-elev-ctrl", i.style.bottom = `${t}px`, i.title = "Vertical elevation (Z): Alt+Scroll, Alt+Drag, PageUp/PageDown, or drag Z handle", i.innerHTML = `
      <button type="button" class="geo-elev-btn" data-dir="up" aria-label="Move up in Z" title="Move up in Z (Alt+Scroll / PageUp)">&#9650;</button>
      <button type="button" class="geo-elev-handle" aria-label="Z elevation (drag vertically or click to reset to ground)" title="Drag vertically to adjust Z · Click to reset to ground">Z</button>
      <button type="button" class="geo-elev-btn" data-dir="down" aria-label="Move down in Z" title="Move down in Z (Alt+Scroll / PageDown)">&#9660;</button>
    `, e.appendChild(i), this.root = i, this.handleBtn = i.querySelector(".geo-elev-handle");
    const a = () => {
      this.holdTimer !== null && (clearInterval(this.holdTimer), this.holdTimer = null);
    }, s = (c, h) => {
      c.addEventListener("pointerdown", (g) => {
        g.stopPropagation(), g.preventDefault(), c.setPointerCapture(g.pointerId), n.onStep(h, 1), a(), this.holdTimer = setInterval(() => n.onStep(h, 0.55), 55);
      }), c.addEventListener("pointerup", (g) => {
        g.stopPropagation(), a();
      }), c.addEventListener("pointercancel", a);
    };
    s(i.querySelector('[data-dir="up"]'), 1), s(i.querySelector('[data-dir="down"]'), -1);
    let r = !1, o = 0, d = 0;
    this.handleBtn.addEventListener("pointerdown", (c) => {
      c.stopPropagation(), c.preventDefault(), this.handleBtn.setPointerCapture(c.pointerId), r = !0, o = 0, d = c.clientY;
    }), this.handleBtn.addEventListener("pointermove", (c) => {
      if (!r) return;
      c.stopPropagation();
      const h = c.clientY - d;
      d = c.clientY, o += Math.abs(h), Math.abs(h) > 0.25 && n.onDragDeltaPx(h);
    }), this.handleBtn.addEventListener("pointerup", (c) => {
      c.stopPropagation(), r && o < 4 && n.onReset(), r = !1;
    }), this.handleBtn.addEventListener("pointercancel", () => {
      r = !1;
    }), i.addEventListener(
      "wheel",
      (c) => {
        c.preventDefault(), c.stopPropagation();
        const h = c.deltaY < 0 ? 1 : -1, g = Math.min(2.2, Math.max(0.25, Math.abs(c.deltaY) / 50));
        n.onStep(h, g);
      },
      { passive: !1 }
    );
  }
  setVisible(e) {
    this.root.hidden = !e;
  }
  syncElevationM(e) {
    const n = Math.max(0, Math.round(e));
    n !== this.lastRoundedM && (this.lastRoundedM = n, n <= 0 ? (this.handleBtn.textContent = "Z", this.handleBtn.classList.remove("active")) : n >= 1e3 ? (this.handleBtn.textContent = `+${(n / 1e3).toFixed(1)}k`, this.handleBtn.classList.add("active")) : (this.handleBtn.textContent = `+${n}m`, this.handleBtn.classList.add("active")));
  }
  destroy() {
    this.holdTimer !== null && (clearInterval(this.holdTimer), this.holdTimer = null), this.root.remove();
  }
}
const $t = 72, $n = /* @__PURE__ */ new Set([
  "of",
  "the",
  "and",
  "in",
  "on",
  "at",
  "de",
  "del",
  "la",
  "las",
  "los",
  "du",
  "des",
  "von",
  "van",
  "da",
  "do",
  "dos"
]);
function Nn(l) {
  const e = l.trim();
  if (!e) return e;
  const n = e === e.toUpperCase() && e !== e.toLowerCase(), t = e === e.toLowerCase() && e !== e.toUpperCase();
  return !n && !t ? e : e.toLowerCase().split(/\s+/).map((i, a) => a > 0 && $n.has(i) ? i : i.replace(/(^|[-/'(])(\p{L})/gu, (s, r, o) => r + o.toUpperCase())).join(" ");
}
class Hn {
  constructor(e) {
    this.container = e;
    for (let n = 0; n < $t; n++) {
      const t = document.createElement("div");
      t.className = "geo-map-label place", t.style.opacity = "0", this.container.appendChild(t), this.freeSlots.push({
        el: t,
        lastText: "",
        lastClass: "geo-map-label place",
        lastTransform: "",
        visible: !1
      });
    }
  }
  items = [];
  freeSlots = [];
  activeSlotByKey = /* @__PURE__ */ new Map();
  isMode2d = !1;
  lastCamSig = "";
  setLabels(e) {
    this.items.length = 0, this.lastCamSig = "";
    for (const t of e) {
      const i = t.kind === "place" ? 55 : 24, a = t.kind === "place" ? 18 : 8, s = Nn(t.name);
      this.items.push({
        key: `${t.kind}:${s}:${Math.round(t.lon * 1e4)}:${Math.round(t.lat * 1e4)}`,
        name: s,
        kind: t.kind,
        rank: t.rank,
        ecef3d: oe(t.lon, t.lat, i),
        ecef2d: oe(t.lon, t.lat, a),
        approxW: s.length * 7.1 + 16
      });
    }
    const n = (t) => t === "place" ? 0 : t === "capital" ? 1 : t === "city" ? 2 : 3;
    this.items.sort((t, i) => {
      const a = n(t.kind), s = n(i.kind);
      return a !== s ? a - s : t.rank - i.rank;
    });
  }
  update(e, n, t) {
    if (this.items.length === 0) return;
    const i = `${e.targetLonDeg.toFixed(7)},${e.targetLatDeg.toFixed(7)},${e.rangeM.toFixed(2)},${e.headingRad.toFixed(5)},${e.tiltRad.toFixed(5)},${e.map2dBlend.toFixed(3)},${n}x${t},${this.items.length}`;
    if (i === this.lastCamSig) return;
    this.lastCamSig = i;
    const a = e.map2dBlend > 0.5;
    a !== this.isMode2d && (this.isMode2d = a, this.container.classList.toggle("mode-2d", a));
    const s = [];
    s.push({ x0: 0, y0: 0, x1: 356, y1: 290 }), s.push({ x0: n - 150, y0: t - 56, x1: n, y1: t });
    const r = e.map2dBlend, o = 5500 + 3500 * r, d = 45e3, c = e.eyeEcef[0], h = e.eyeEcef[1], g = e.eyeEcef[2], v = 65e3 * 65e3, M = 18e3 * 18e3, R = [], k = /* @__PURE__ */ new Set();
    for (const u of this.items) {
      if (R.length >= $t) break;
      const x = u.kind === "capital" || u.kind === "city", p = u.kind === "place" || x;
      if (x) {
        const E = u.kind === "capital" ? 14e6 : u.rank <= 250 ? 6e6 : u.rank <= 1e3 ? 22e5 : 65e4;
        if (e.rangeM > E || e.rangeM < 8e3) continue;
        const D = u.ecef3d, O = D[0] * c + D[1] * h + D[2] * g, b = D[0] * D[0] + D[1] * D[1] + D[2] * D[2];
        if (O <= b * 1.0002) continue;
      } else {
        const E = p ? d : o;
        if (e.rangeM > E) continue;
        const D = u.ecef3d[0] - c, O = u.ecef3d[1] - h, b = u.ecef3d[2] - g;
        if (D * D + O * O + b * b > (p ? v : M)) continue;
      }
      const m = [
        u.ecef3d[0] + (u.ecef2d[0] - u.ecef3d[0]) * r,
        u.ecef3d[1] + (u.ecef2d[1] - u.ecef3d[1]) * r,
        u.ecef3d[2] + (u.ecef2d[2] - u.ecef3d[2]) * r
      ], w = e.projectEcefToScreen(m, n, t);
      if (!w.visible || w.x < 40 || w.x > n - 40 || w.y < 24 || w.y > t - 28)
        continue;
      const B = u.approxW * 0.5, T = 11, L = {
        x0: w.x - B,
        y0: w.y - T,
        x1: w.x + B,
        y1: w.y + T
      };
      let A = !1;
      for (const E of s)
        if (L.x0 < E.x1 && L.x1 > E.x0 && L.y0 < E.y1 && L.y1 > E.y0) {
          A = !0;
          break;
        }
      A || (s.push(L), k.has(u.key) || (k.add(u.key), R.push({ lbl: u, isPlace: p, x: w.x, y: w.y })));
    }
    for (const [u, x] of this.activeSlotByKey)
      k.has(u) || (this.activeSlotByKey.delete(u), x.visible && (x.visible = !1, x.el.style.opacity = "0"), this.freeSlots.push(x));
    for (const u of R) {
      let x = this.activeSlotByKey.get(u.lbl.key);
      if (!x) {
        if (x = this.freeSlots.pop(), !x) break;
        this.activeSlotByKey.set(u.lbl.key, x);
      }
      const p = u.isPlace ? "geo-map-label place" : "geo-map-label street";
      x.lastClass !== p && (x.lastClass = p, x.el.className = p), x.lastText !== u.lbl.name && (x.lastText = u.lbl.name, x.el.textContent = u.lbl.name);
      const m = `translate3d(${Math.round(u.x)}px, ${Math.round(u.y)}px, 0) translate(-50%, -50%)`;
      x.lastTransform !== m && (x.lastTransform = m, x.el.style.transform = m), x.visible || (x.visible = !0, x.el.style.opacity = "1");
    }
  }
}
const Xt = `var P = /* @__PURE__ */ ((s) => (s[s.ETC2_RGBA = 1] = "ETC2_RGBA", s[s.BC7_RGBA = 6] = "BC7_RGBA", s[s.ASTC_4X4_RGBA = 10] = "ASTC_4X4_RGBA", s[s.RGBA32 = 13] = "RGBA32", s))(P || {});
let M = null;
const R = "https://tiles.geobrowser.io/wasm/v2/maps_core.wasm";
async function V(s) {
  const e = typeof self < "u" && self.location?.origin?.startsWith("http") ? self.location.origin : "", t = e ? \`\${e}/wasm/maps_core.wasm\` : "", r = [
    ...s ? [s] : [],
    R,
    ...t ? [t] : []
  ];
  for (const n of r)
    try {
      const o = await fetch(n);
      if (!o.ok || (o.headers.get("content-type") ?? "").includes("text/html")) continue;
      const c = await o.arrayBuffer(), m = new Uint8Array(c, 0, 4);
      if (m[0] === 0 && m[1] === 97 && m[2] === 115 && m[3] === 109)
        return c;
    } catch {
    }
  throw new Error("Failed to load maps_core.wasm from local or R2 CDN");
}
async function C(s) {
  const e = new Proxy(
    {},
    {
      get: () => () => 0
    }
  ), r = (await WebAssembly.instantiate(s, {
    wasi_snapshot_preview1: e
  })).exports;
  return r.maps_wasm_ktx2_init(), r;
}
function D(s) {
  return M || (M = (async () => {
    const e = await V(s), t = await WebAssembly.compile(e);
    return C(t);
  })()), M;
}
function q(s) {
  let e = "";
  for (let t = 0; t < s.length; t++)
    e += s[t].toString(16).padStart(2, "0");
  return e;
}
self.onmessage = async (s) => {
  const e = s.data;
  if (e.kind === "init_wasm") {
    M || (M = C(e.wasmModule));
    return;
  }
  try {
    const t = await D(e.wasmUrl);
    if (t.maps_scratch_reset(), e.kind === "zstd_decompress") {
      const r = t.maps_scratch_alloc(e.compressed.byteLength), n = t.maps_scratch_alloc(e.maxBytes);
      if (!r || !n) throw new Error("WASM scratch overflow in zstd_decompress");
      new Uint8Array(t.memory.buffer, r, e.compressed.byteLength).set(e.compressed);
      const o = t.maps_wasm_zstd_decompress(
        r,
        e.compressed.byteLength,
        n,
        e.maxBytes
      );
      if (o === 0) throw new Error("Zstd decompression failed");
      const i = new Uint8Array(o);
      i.set(new Uint8Array(t.memory.buffer, n, o));
      const c = { id: e.id, ok: !0, kind: "zstd_decompress", raw: i };
      self.postMessage(c, [i.buffer]);
      return;
    }
    if (e.kind === "transcode_ktx2") {
      const r = e.ktx2Bytes.byteLength, n = t.maps_scratch_alloc(r), o = t.maps_scratch_alloc(24);
      if (!n || !o) throw new Error("WASM scratch overflow in transcode_ktx2");
      if (new Uint8Array(t.memory.buffer, n, r).set(e.ktx2Bytes), !t.maps_wasm_ktx2_inspect(n, r, o))
        throw new Error("Invalid KTX2 header");
      const i = new DataView(t.memory.buffer, o, 24), c = i.getUint32(0, !0), m = i.getUint32(4, !0), h = i.getUint32(8, !0), f = i.getUint32(20, !0) === 1, l = e.targetFormat !== P.RGBA32, a = [], d = [];
      for (let w = 0; w < h; w++) {
        const g = Math.max(1, c >> w), B = Math.max(1, m >> w);
        if (l && (g < 4 || B < 4)) break;
        const A = t.maps_wasm_ktx2_level_bytes(n, r, w, e.targetFormat);
        if (A === 0) break;
        const y = t.maps_scratch_alloc(A);
        if (!y) throw new Error("WASM scratch overflow on mip level");
        const p = t.maps_wasm_ktx2_transcode_level(
          n,
          r,
          w,
          e.targetFormat,
          y,
          A
        );
        if (p === 0) throw new Error(\`KTX2 transcode failed at level \${w}\`);
        const _ = new Uint8Array(p);
        _.set(new Uint8Array(t.memory.buffer, y, p)), a.push({ width: g, height: B, bytes: _ }), d.push(_.buffer);
      }
      const b = {
        id: e.id,
        ok: !0,
        kind: "transcode_ktx2",
        width: c,
        height: m,
        isSrgb: f,
        levels: a
      };
      self.postMessage(b, d);
      return;
    }
    if (e.kind === "decode_terrain_qm01") {
      const r = e.qmBytes.byteLength, n = t.maps_scratch_alloc(r), o = t.maps_scratch_alloc(8), i = t.maps_scratch_alloc(8), c = t.maps_scratch_alloc(24);
      if (!n || !o || !i || !c)
        throw new Error("WASM scratch overflow in decode_terrain_qm01");
      if (new Uint8Array(t.memory.buffer, n, r).set(e.qmBytes), !t.maps_wasm_qm01_counts(n, r, o, i))
        throw new Error("Invalid QM01 terrain header");
      const m = new DataView(t.memory.buffer, o, 8), h = m.getUint32(0, !0), f = m.getUint32(4, !0), l = new DataView(t.memory.buffer, i, 8), a = l.getFloat32(0, !0), d = l.getFloat32(4, !0), b = h * 32, w = f * 4, g = t.maps_scratch_alloc(b), B = t.maps_scratch_alloc(w);
      if (!g || !B) throw new Error("WASM scratch overflow for terrain mesh");
      if (!t.maps_wasm_qm01_decode(
        n,
        r,
        e.z,
        e.x,
        e.y,
        g,
        h,
        B,
        f,
        c
      )) throw new Error("QM01 meshopt decode failed");
      const y = new DataView(t.memory.buffer, c, 24), p = [
        y.getFloat64(0, !0),
        y.getFloat64(8, !0),
        y.getFloat64(16, !0)
      ], _ = new Float32Array(h * 8);
      _.set(new Float32Array(t.memory.buffer, g, h * 8));
      const x = new Uint32Array(f);
      x.set(new Uint32Array(t.memory.buffer, B, f));
      const U = {
        id: e.id,
        ok: !0,
        kind: "decode_terrain_qm01",
        originEcef: p,
        minHeightM: a,
        maxHeightM: d,
        vertices: _,
        indices: x
      };
      self.postMessage(U, [_.buffer, x.buffer]);
      return;
    }
    if (e.kind === "decode_buildings_bm01") {
      const r = new DataView(
        e.bmBytes.buffer,
        e.bmBytes.byteOffset,
        e.bmBytes.byteLength
      ), n = e.bmBytes.byteLength >= 52 && e.bmBytes[0] === 66 && e.bmBytes[1] === 77 && e.bmBytes[2] === 48 && e.bmBytes[3] === 49, o = e.bmBytes.byteLength >= 52 && e.bmBytes[0] === 66 && e.bmBytes[1] === 77 && e.bmBytes[2] === 48 && e.bmBytes[3] === 50;
      if (!n && !o)
        throw new Error("Invalid BM01/BM02 building tile magic");
      const i = [
        r.getFloat64(4, !0),
        r.getFloat64(12, !0),
        r.getFloat64(20, !0)
      ], c = r.getUint32(28, !0), m = r.getUint32(32, !0), h = r.getUint32(36, !0), f = r.getUint32(40, !0), l = r.getUint32(44, !0);
      let a, d;
      if (o) {
        const v = e.bmBytes.subarray(52), u = f + l + h * 32, k = t.maps_scratch_alloc(v.byteLength), E = t.maps_scratch_alloc(u);
        if (!k || !E)
          throw new Error("WASM scratch overflow decompressing BM02 body");
        new Uint8Array(t.memory.buffer, k, v.byteLength).set(v);
        const L = t.maps_wasm_zstd_decompress(
          k,
          v.byteLength,
          E,
          u
        );
        if (L < u)
          throw new Error("BM02 Zstd decompression failed");
        a = new Uint8Array(L), a.set(new Uint8Array(t.memory.buffer, E, L)), d = new DataView(a.buffer, a.byteOffset, a.byteLength), t.maps_scratch_reset();
      } else
        a = e.bmBytes.subarray(52), d = new DataView(a.buffer, a.byteOffset, a.byteLength);
      const b = 44, w = a.subarray(0, f), g = a.subarray(f, f + l), B = f + l, A = t.maps_scratch_alloc(f), y = t.maps_scratch_alloc(c * b);
      if (!A || !y)
        throw new Error("WASM scratch overflow in decode_buildings_bm01 (vertices)");
      if (new Uint8Array(t.memory.buffer, A, f).set(w), !t.maps_wasm_meshopt_decode_vertices(
        A,
        f,
        c,
        b,
        y,
        c * b
      ))
        throw new Error("BM01 vertex meshopt decode failed");
      const p = new Uint8Array(c * b);
      p.set(new Uint8Array(t.memory.buffer, y, c * b)), t.maps_scratch_reset();
      const _ = t.maps_scratch_alloc(l), x = t.maps_scratch_alloc(m * 4);
      if (!_ || !x)
        throw new Error("WASM scratch overflow in decode_buildings_bm01 (indices)");
      if (new Uint8Array(t.memory.buffer, _, l).set(g), !t.maps_wasm_meshopt_decode_indices_u32(_, l, m, x))
        throw new Error("BM01 index meshopt decode failed");
      const U = new Uint32Array(m);
      U.set(new Uint32Array(t.memory.buffer, x, m));
      const S = [];
      for (let v = 0; v < h; v++) {
        const u = B + v * 32, k = q(a.subarray(u, u + 16));
        S.push({
          uuidHex: k,
          centroidLon: d.getFloat32(u + 16, !0),
          centroidLat: d.getFloat32(u + 20, !0),
          groundM: d.getFloat32(u + 24, !0),
          totalHeightM: d.getFloat32(u + 28, !0)
        });
      }
      const F = {
        id: e.id,
        ok: !0,
        kind: "decode_buildings_bm01",
        originEcef: i,
        vertexBytes: p.buffer,
        vertexCount: c,
        indices: U,
        features: S
      };
      self.postMessage(F, [p.buffer, U.buffer]);
      return;
    }
  } catch (t) {
    const r = {
      id: e.id,
      ok: !1,
      error: t instanceof Error ? t.message : String(t)
    };
    self.postMessage(r);
  }
};
//# sourceMappingURL=decode_worker-Cg0EtKjk.js.map
`, Nt = typeof self < "u" && self.Blob && new Blob(["URL.revokeObjectURL(import.meta.url);", Xt], { type: "text/javascript;charset=utf-8" });
function Wn(l) {
  let e;
  try {
    if (e = Nt && (self.URL || self.webkitURL).createObjectURL(Nt), !e) throw "";
    const n = new Worker(e, {
      type: "module",
      name: l?.name
    });
    return n.addEventListener("error", () => {
      (self.URL || self.webkitURL).revokeObjectURL(e);
    }), n;
  } catch {
    return new Worker(
      "data:text/javascript;charset=utf-8," + encodeURIComponent(Xt),
      {
        type: "module",
        name: l?.name
      }
    );
  }
}
const Ht = "https://tiles.geobrowser.io/wasm/v2/maps_core.wasm", Wt = /* @__PURE__ */ new Map();
function Zn(l) {
  const e = l ?? Ht;
  let n = Wt.get(e);
  return n || (n = (async () => {
    const t = typeof window < "u" && window.location?.origin?.startsWith("http") ? window.location.origin : "", i = t ? `${t}/wasm/maps_core.wasm` : "", a = [
      ...l ? [l] : [],
      Ht,
      ...i ? [i] : []
    ];
    for (const s of a)
      try {
        const r = await fetch(s);
        if (!r.ok || (r.headers.get("content-type") ?? "").includes("text/html")) continue;
        const d = await r.arrayBuffer(), c = new Uint8Array(d, 0, 4);
        if (c[0] === 0 && c[1] === 97 && c[2] === 115 && c[3] === 109)
          return await WebAssembly.compile(d);
      } catch {
      }
    return null;
  })(), Wt.set(e, n)), n;
}
class jn {
  workers = [];
  inFlightCount = [];
  pending = /* @__PURE__ */ new Map();
  nextId = 1;
  wasmUrl;
  wasmInitDone;
  constructor(e, n) {
    this.wasmUrl = n;
    const t = e ?? Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < t; i++) {
      const a = new Wn();
      a.onmessage = (s) => this.handleMessage(s.data), this.workers.push(a), this.inFlightCount.push(0);
    }
    this.wasmInitDone = Zn(n).then((i) => {
      if (!(!i || this.workers.length === 0))
        for (const a of this.workers)
          a.postMessage({ id: 0, kind: "init_wasm", wasmModule: i });
    });
  }
  destroy() {
    for (const e of this.workers)
      e.terminate();
    this.workers.length = 0;
    for (const [, e] of this.pending)
      e.reject(new Error("DecodeWorkerPool destroyed"));
    this.pending.clear();
  }
  get size() {
    return this.workers.length;
  }
  handleMessage(e) {
    const n = this.pending.get(e.id);
    n && (this.pending.delete(e.id), this.inFlightCount[n.workerIdx] = Math.max(0, (this.inFlightCount[n.workerIdx] ?? 1) - 1), e.ok ? n.resolve(e) : n.reject(new Error(e.error)));
  }
  async dispatch(e, n) {
    if (await this.wasmInitDone, this.workers.length === 0)
      throw new Error("DecodeWorkerPool destroyed");
    let t = 0;
    for (let s = 1; s < this.workers.length; s++)
      (this.inFlightCount[s] ?? 0) < (this.inFlightCount[t] ?? 0) && (t = s);
    const i = this.nextId++;
    this.inFlightCount[t] = (this.inFlightCount[t] ?? 0) + 1;
    const a = this.wasmUrl ? { ...e, id: i, wasmUrl: this.wasmUrl } : { ...e, id: i };
    return new Promise((s, r) => {
      this.pending.set(i, { resolve: s, reject: r, workerIdx: t }), this.workers[t].postMessage(a, n);
    });
  }
  async decompressZstd(e, n = 4 * 1024 * 1024) {
    const t = new Uint8Array(e), i = await this.dispatch(
      { kind: "zstd_decompress", compressed: t, maxBytes: n },
      [t.buffer]
    );
    if (i.ok && i.kind === "zstd_decompress") return i.raw;
    throw new Error("Unexpected worker response");
  }
  async transcodeKtx2(e, n) {
    const t = await this.dispatch(
      { kind: "transcode_ktx2", ktx2Bytes: e, targetFormat: n },
      [e.buffer]
    );
    if (t.ok && t.kind === "transcode_ktx2")
      return {
        width: t.width,
        height: t.height,
        isSrgb: t.isSrgb,
        levels: t.levels
      };
    throw new Error("Unexpected worker response");
  }
  async decodeTerrainQm01(e, n, t, i) {
    const a = await this.dispatch(
      { kind: "decode_terrain_qm01", qmBytes: e, z: n, x: t, y: i },
      [e.buffer]
    );
    if (a.ok && a.kind === "decode_terrain_qm01")
      return {
        originEcef: a.originEcef,
        minHeightM: a.minHeightM,
        maxHeightM: a.maxHeightM,
        vertices: a.vertices,
        indices: a.indices
      };
    throw new Error("Unexpected worker response");
  }
  async decodeBuildingsBm01(e) {
    const n = await this.dispatch({ kind: "decode_buildings_bm01", bmBytes: e }, [e.buffer]);
    if (n.ok && n.kind === "decode_buildings_bm01")
      return {
        originEcef: n.originEcef,
        vertexBytes: n.vertexBytes,
        vertexCount: n.vertexCount,
        indices: n.indices,
        features: n.features
      };
    throw new Error("Unexpected worker response");
  }
}
function qn(l, e, n) {
  const t = Ee(l, e), i = (n - 12.5) / 12 * Math.PI, a = e * Math.PI / 180, s = 14 * Math.PI / 180, r = Math.sin(a) * Math.sin(s) + Math.cos(a) * Math.cos(s) * Math.cos(i), o = Math.sqrt(Math.max(0, 1 - r * r)), d = -Math.cos(s) * Math.sin(i) / Math.max(1e-4, o), c = (Math.sin(s) - Math.sin(a) * r) / Math.max(1e-4, Math.cos(a) * o), h = t.east[0] * (d * o) + t.north[0] * (c * o) + t.up[0] * r, g = t.east[1] * (d * o) + t.north[1] * (c * o) + t.up[1] * r, v = t.east[2] * (d * o) + t.north[2] * (c * o) + t.up[2] * r, M = Math.hypot(h, g, v) || 1;
  return [h / M, g / M, v / M];
}
function Xn(l, e) {
  const n = Math.max(60, l.rangeM * 0.62), t = 111132.92, i = Math.max(1e3, 111412.84 * Math.cos(l.targetLatDeg * Math.PI / 180)), a = n / t, s = n * Math.max(0.5, e) / i, r = Math.max(1, Math.min(20, Math.log2(4007501668e-2 / (n * 2))));
  return {
    bounds: {
      lonMin: Math.max(-180, l.targetLonDeg - s),
      latMin: Math.max(-85, l.targetLatDeg - a),
      lonMax: Math.min(180, l.targetLonDeg + s),
      latMax: Math.min(85, l.targetLatDeg + a)
    },
    zoom: r
  };
}
function Jn() {
  return typeof navigator < "u" && "gpu" in navigator;
}
const Zt = "geo-maps-embed-styles", Yn = `
.geo-embed-host .geo-map-label {
  position: absolute; left: 0; top: 0; will-change: transform, opacity;
  color: #f8fafc; font: 600 11.5px Inter, system-ui, sans-serif; letter-spacing: 0.02em;
  paint-order: stroke fill; -webkit-text-stroke: 2.5px rgba(8, 13, 23, 0.85); white-space: nowrap;
}
.geo-embed-host .geo-map-label.place {
  font-size: 12px; font-weight: 700; letter-spacing: 0.01em;
  color: #fef3c7; -webkit-text-stroke: 3px rgba(8, 13, 23, 0.9);
}
.geo-embed-host .geo-label-layer.mode-2d .geo-map-label {
  color: #1e293b; font-weight: 600; -webkit-text-stroke: 3px rgba(255, 255, 255, 0.96);
}
.geo-embed-host .geo-label-layer.mode-2d .geo-map-label.place {
  color: #0f172a; font-weight: 700; letter-spacing: 0.01em; -webkit-text-stroke: 3.5px rgba(255, 255, 255, 0.98);
}
.geo-embed-host .geo-datasets-anchor {
  position: absolute; left: 10px; bottom: 10px; z-index: 24;
  display: flex; flex-direction: column; align-items: flex-start;
  font-family: Inter, system-ui, sans-serif;
}
.geo-embed-host .geo-datasets-btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px;
  border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(11, 17, 29, 0.82); backdrop-filter: blur(12px);
  color: #cbd5e1; font-size: 11px; font-weight: 500; cursor: pointer;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
}
.geo-embed-host .geo-datasets-btn:hover, .geo-embed-host .geo-datasets-btn.active {
  color: #ffffff; border-color: rgba(56, 189, 248, 0.6); background: rgba(15, 23, 42, 0.94);
}
.geo-embed-host .geo-datasets-popover {
  width: min(340px, calc(100vw - 40px)); margin-bottom: 8px; padding: 11px 13px;
  border-radius: 12px; background: rgba(11, 17, 29, 0.94); backdrop-filter: blur(16px);
  border: 1px solid rgba(255, 255, 255, 0.15); box-shadow: 0 14px 36px rgba(0, 0, 0, 0.48); font-size: 11px;
}
.geo-embed-host .geo-datasets-popover[hidden] { display: none !important; }
.geo-embed-host .geo-datasets-popover-header {
  display: flex; align-items: center; justify-content: space-between;
  font-weight: 600; font-size: 12px; color: #f8fafc;
  padding-bottom: 7px; margin-bottom: 7px; border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
.geo-embed-host .geo-datasets-close {
  background: transparent; border: none; color: #94a3b8; font-size: 16px; line-height: 1; cursor: pointer; padding: 0 3px;
}
.geo-embed-host .geo-datasets-list { display: flex; flex-direction: column; gap: 7px; }
.geo-embed-host .geo-dataset-item {
  padding: 6px 8px; border-radius: 7px; background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.07);
}
.geo-embed-host .geo-dataset-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 2px; }
.geo-embed-host .geo-dataset-cat { font-weight: 600; font-size: 10.5px; color: #7dd3fc; }
.geo-embed-host .geo-dataset-lic {
  font-size: 9px; color: #94a3b8; background: rgba(255, 255, 255, 0.06); padding: 1px 5px; border-radius: 4px;
}
.geo-embed-host .geo-dataset-src { font-weight: 500; color: #f1f5f9; font-size: 10.5px; margin-bottom: 1px; }
.geo-embed-host .geo-dataset-desc { color: #94a3b8; font-size: 10px; line-height: 1.35; }
`;
function Kn() {
  if (typeof document > "u" || document.getElementById(Zt)) return;
  const l = document.createElement("style");
  l.id = Zt, l.textContent = Yn, document.head.appendChild(l);
}
async function ei(l, e = {}) {
  Kn();
  const n = document.createElement("div");
  n.className = "geo-embed-host", n.style.cssText = "position:relative;width:100%;height:100%;overflow:hidden;background:#0b111d;user-select:none;";
  const t = document.createElement("canvas");
  t.style.cssText = "display:block;width:100%;height:100%;cursor:grab;", n.appendChild(t);
  const i = document.createElement("div");
  i.className = "geo-label-layer", i.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:10;overflow:hidden;", n.appendChild(i);
  const a = document.createElement("div");
  a.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:14;overflow:hidden;", n.appendChild(a);
  const s = e.showModeSwitch !== !1;
  let r = null, o = null;
  if (s) {
    const f = document.createElement("div");
    f.style.cssText = "position:absolute;top:10px;left:10px;z-index:20;display:flex;align-items:center;gap:5px;padding:4px 6px;border-radius:9px;background:rgba(11,17,29,0.82);backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,0.14);color:#f8fafc;font:600 11.5px Inter,system-ui,sans-serif;", f.innerHTML = `
      <div style="display:inline-flex;background:rgba(2,6,15,0.65);border-radius:7px;padding:2px;gap:2px;">
        <button type="button" data-mode="3d" style="border:none;border-radius:5px;padding:3px 9px;cursor:pointer;font-size:11px;font-weight:600;">3D</button>
        <button type="button" data-mode="2d" style="border:none;border-radius:5px;padding:3px 9px;cursor:pointer;font-size:11px;font-weight:600;">2D</button>
      </div>
    `, n.appendChild(f), r = f.querySelector('[data-mode="3d"]'), o = f.querySelector('[data-mode="2d"]');
  }
  new Gn(n), l.appendChild(n);
  const d = new Hn(i), c = new jn(void 0, e.wasmUrl);
  let h = !1, g = !1, v = !1, M = !0, R = !1, k = !1, u = -1, x = -1, p = 1, m = performance.now(), w = -1, B = 0, T = "", L = !1, A = 0, E = null;
  const D = [], O = () => new Promise((f) => {
    D.push(f), b();
  }), b = () => {
    h || (M = !0, m = performance.now(), g && !v && (v = !0, requestAnimationFrame(Rt)));
  };
  let y, j;
  const Y = [];
  let te = null;
  try {
    [y, j] = await Promise.all([
      Lt.create(t),
      ot.load(
        c,
        (f) => {
          d.setLabels(f), b();
        },
        (f, P) => {
          Y.push({ key: f, roads: P }), b();
        }
      )
    ]);
  } catch (f) {
    throw c.destroy(), n.remove(), f;
  }
  const Z = new un(e.maxVramBytes ?? 512 * 1024 * 1024), _ = new cn(), V = new pn(y.device), I = (f) => {
    i.classList.toggle("mode-2d", f === "2d"), $.setVisible(f === "3d"), r && o && (r.style.background = f === "3d" ? "#0284c7" : "transparent", r.style.color = f === "3d" ? "#fff" : "#94a3b8", o.style.background = f === "2d" ? "#0284c7" : "transparent", o.style.color = f === "2d" ? "#fff" : "#94a3b8");
  }, $ = new Vn(n, {
    onStep: (f, P = 1) => {
      L = !0, _.adjustElevationStep(f, P), b();
    },
    onDragDeltaPx: (f) => {
      L = !0;
      const P = Math.max(0.45, (_.rangeM + _.elevationOffsetM) * 32e-4);
      _.adjustElevationM(-f * P), b();
    },
    onReset: () => {
      _.setElevationOffsetM(0), b();
    }
  }), K = e.initialViewMode ?? "2d";
  _.setViewMode(K), I(K);
  const q = () => {
    if (h || !e.onViewportChange) return;
    const f = Math.max(2, n.clientWidth), P = Math.max(2, n.clientHeight), S = `${_.targetLonDeg.toFixed(4)},${_.targetLatDeg.toFixed(4)},${Math.round(_.rangeM)},${L ? 1 : 0}`;
    if (S !== T) {
      T = S;
      const F = Xn(_, f / P);
      e.onViewportChange(F.bounds, F.zoom, L);
    }
  }, H = () => {
    e.onViewportChange && (E && clearTimeout(E), E = setTimeout(() => {
      E = null, !(h || _.isAnimating) && q();
    }, 260));
  };
  r && (r.onclick = () => {
    _.setViewMode("3d"), I("3d"), b();
  }), o && (o.onclick = () => {
    _.setViewMode("2d"), I("2d"), b();
  });
  let z = "none", Q = 0, X = 0, ce = 0, le = 0, pe = !1;
  n.addEventListener("pointerenter", () => {
    pe = !0;
  }), n.addEventListener("pointerleave", () => {
    pe = !1;
  });
  const ve = (f) => {
    if (!pe && !n.contains(document.activeElement)) return;
    const P = f.target?.tagName;
    P === "INPUT" || P === "SELECT" || P === "TEXTAREA" || f.target?.isContentEditable || _.viewMode === "3d" && (f.key === "PageUp" || f.altKey && f.key === "ArrowUp" ? (f.preventDefault(), L = !0, _.adjustElevationStep(1, 1), b()) : (f.key === "PageDown" || f.altKey && f.key === "ArrowDown") && (f.preventDefault(), L = !0, _.adjustElevationStep(-1, 1), b()));
  };
  window.addEventListener("keydown", ve), t.addEventListener("contextmenu", (f) => f.preventDefault()), t.addEventListener("pointerdown", (f) => {
    t.setPointerCapture(f.pointerId), Q = ce = f.clientX, X = le = f.clientY, f.altKey && _.viewMode === "3d" ? z = "elevate" : f.ctrlKey || f.metaKey ? z = "tight-rotate" : f.button === 2 || f.button === 1 || f.shiftKey ? z = "orbit" : z = "pan", b();
  }), t.addEventListener("pointermove", (f) => {
    const P = t.getBoundingClientRect();
    if (u = f.clientX - P.left, x = f.clientY - P.top, z === "none") {
      R = !0, b();
      return;
    }
    const S = f.clientX - ce, F = f.clientY - le;
    if (ce = f.clientX, le = f.clientY, (Math.abs(S) > 0.5 || Math.abs(F) > 0.5) && (L = !0, A = performance.now(), E && (clearTimeout(E), E = null)), z === "pan")
      _.panScreenDelta(S, F, t.clientHeight);
    else if (z === "elevate") {
      const U = Math.max(0.45, (_.rangeM + _.elevationOffsetM) * 32e-4);
      _.adjustElevationM(-F * U);
    } else z === "tight-rotate" ? _.rotateTightByRad(-S * 55e-4, -F * 45e-4) : _.orbitDelta(-S * 55e-4, -F * 45e-4);
    b();
  }), t.addEventListener("pointerup", (f) => {
    if (z !== "none" && f.button === 0 && Math.hypot(f.clientX - Q, f.clientY - X) < 4.5) {
      const P = t.getBoundingClientRect();
      u = f.clientX - P.left, x = f.clientY - P.top, k = !0, b();
    }
    z = "none";
  }), t.addEventListener(
    "wheel",
    (f) => {
      if (f.preventDefault(), L = !0, A = performance.now(), E && (clearTimeout(E), E = null), f.altKey && _.viewMode === "3d") {
        const P = f.deltaY < 0 ? 1 : -1, S = Math.min(2.2, Math.max(0.25, Math.abs(f.deltaY) / 50));
        _.adjustElevationStep(P, S);
      } else if (f.ctrlKey || f.metaKey) {
        const P = Math.abs(f.deltaX) > Math.abs(f.deltaY) ? f.deltaX : f.deltaY, S = Math.sign(P) * Math.min(60, Math.abs(P)) * 0.25;
        _.rotateTightByDeg(S);
      } else if (f.shiftKey) {
        const P = -Math.sign(f.deltaY) * Math.min(60, Math.abs(f.deltaY)) * 32e-4;
        _.orbitDelta(0, P);
      } else
        _.zoomFactor(Math.exp(Math.sign(f.deltaY) * Math.min(80, Math.abs(f.deltaY)) * 22e-4));
      b();
    },
    { passive: !1 }
  );
  const Le = 48;
  let J = [], se = null, ae = null, me = 0, fe = "", ye = -1, Ce = -1, Ue = [];
  const ze = [], Pe = /* @__PURE__ */ new Map(), Yt = (f) => {
    if (J.length === 0) return [];
    if (f < 0 || J.length <= 18)
      return J.map((U) => ({
        key: `p:${U.pin.id}`,
        ecef: U.ecef,
        isCluster: !1,
        bg: U.pin.id === se ? "#0284c7" : "#2563eb",
        text: U.pin.name,
        actionPinId: U.pin.id,
        actionPinLon: U.pin.lon,
        actionPinLat: U.pin.lat,
        actionBounds: null
      }));
    const P = 1 << f, S = /* @__PURE__ */ new Map();
    for (const U of J) {
      const C = Math.min(P - 1, Math.max(0, Math.floor(U.mx * P))), G = Math.min(P - 1, Math.max(0, Math.floor(U.my * P))), re = `${C}:${G}`, ee = S.get(re);
      ee ? (ee.count += 1, ee.sumLon += U.pin.lon, ee.sumLat += U.pin.lat, ee.lonMin = Math.min(ee.lonMin, U.pin.lon), ee.lonMax = Math.max(ee.lonMax, U.pin.lon), ee.latMin = Math.min(ee.latMin, U.pin.lat), ee.latMax = Math.max(ee.latMax, U.pin.lat)) : S.set(re, {
        count: 1,
        sumLon: U.pin.lon,
        sumLat: U.pin.lat,
        first: U,
        lonMin: U.pin.lon,
        lonMax: U.pin.lon,
        latMin: U.pin.lat,
        latMax: U.pin.lat
      });
    }
    const F = [];
    for (const [U, C] of S) {
      const G = C.count > 1, re = C.sumLon / C.count, ee = C.sumLat / C.count;
      F.push({
        key: G ? `c:${f}:${U}` : `p:${C.first.pin.id}`,
        ecef: G ? oe(re, ee, 18) : C.first.ecef,
        isCluster: G,
        bg: G ? "#6d28d9" : C.first.pin.id === se ? "#0284c7" : "#2563eb",
        text: G ? `${C.count} places` : C.first.pin.name,
        actionPinId: G ? null : C.first.pin.id,
        actionPinLon: G ? re : C.first.pin.lon,
        actionPinLat: G ? ee : C.first.pin.lat,
        actionBounds: G ? { lonMin: C.lonMin, latMin: C.latMin, lonMax: C.lonMax, latMax: C.latMax } : null
      });
    }
    return F;
  }, Fe = (f, P = !1, S, F, U = !1) => {
    const C = S ?? 0.5 * (f.lonMin + f.lonMax), G = F ?? 0.5 * (f.latMin + f.latMax), re = Math.max(180, (f.latMax - f.latMin) * 111132.92), ee = Math.max(
      180,
      (f.lonMax - f.lonMin) * 111412.84 * Math.cos(G * Math.PI / 180)
    ), xe = Math.max(260, Math.min(12e6, Math.max(re, ee) * 1.38)), ue = P ? Math.max(240, Math.min(xe, _.rangeM * 0.34)) : xe;
    U ? _.jumpTo(C, G, ue) : _.flyTo(C, G, ue), b();
  }, Kt = () => {
    const f = e.detailInsetPx ?? 0;
    if (f <= 0 || typeof window > "u" || window.innerWidth < 640) return 0;
    const P = n.getBoundingClientRect(), S = window.innerWidth - Math.min(f, window.innerWidth), F = P.right - S;
    return Math.max(0, Math.min(P.width * 0.64, F));
  }, Pt = (f, P) => {
    const S = _.viewMode === "3d" ? 285 : 350, F = _.viewMode === "3d" ? 46 : void 0, U = Kt();
    _.flyToOffset(
      f,
      P,
      S,
      Math.max(1, n.clientHeight),
      U,
      void 0,
      F,
      !0
    ), b();
  };
  for (let f = 0; f < Le; f++) {
    const P = document.createElement("button");
    P.type = "button", P.style.cssText = "position:absolute;left:0;top:0;pointer-events:auto;display:none;align-items:center;gap:4px;padding:2.5px 8px;border-radius:999px;border:1.5px solid #ffffff;background:#2563eb;color:#ffffff;font:600 11px Inter,system-ui,sans-serif;cursor:pointer;white-space:nowrap;contain:layout style;";
    const S = {
      el: P,
      lastText: "",
      lastBg: "#2563eb",
      lastTransform: "",
      visible: !1,
      actionPinId: null,
      actionPinLon: 0,
      actionPinLat: 0,
      actionBounds: null
    };
    P.onpointerdown = (F) => {
      F.stopPropagation();
    }, P.onclick = (F) => {
      if (F.stopPropagation(), S.actionPinId) {
        se = S.actionPinId, ye = -1, fe = "", ae = {
          lon: S.actionPinLon,
          lat: S.actionPinLat,
          ecef: oe(S.actionPinLon, S.actionPinLat, 18),
          resolved: !1,
          pickAttempts: 0
        };
        const U = Se.findNearestPackedId(S.actionPinLon, S.actionPinLat);
        V.selectedPackedId = U ? U.packedId : 0, Pt(S.actionPinLon, S.actionPinLat), e.onOpenEntity?.(S.actionPinId, P);
      } else S.actionBounds && (L = !0, A = performance.now(), Fe(S.actionBounds, !0, S.actionPinLon, S.actionPinLat));
    }, a.appendChild(P), ze.push(S);
  }
  const lt = (f, P = !1) => {
    if (J = f.slice(0, 2e3).map((S) => {
      const U = Math.max(-85.05, Math.min(85.05, S.lat)) * Math.PI / 180;
      return {
        pin: S,
        ecef: oe(S.lon, S.lat, 18),
        mx: (S.lon + 180) / 360,
        my: (1 - Math.log(Math.tan(U) + 1 / Math.cos(U)) / Math.PI) * 0.5
      };
    }), me += 1, ye = -1, fe = "", P && f.length > 0) {
      let S = 180, F = -180, U = 90, C = -90;
      for (const G of f)
        S = Math.min(S, G.lon), F = Math.max(F, G.lon), U = Math.min(U, G.lat), C = Math.max(C, G.lat);
      Fe({ lonMin: S, latMin: U, lonMax: F, latMax: C });
    } else
      b();
  }, Ge = new wn(y), Ie = y.device.createBuffer({
    label: "embed-frame-uniforms",
    size: 320,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
  }), Oe = y.device.createBindGroupLayout({
    label: "embed-frame-bgl",
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } }
    ]
  }), Ye = y.device.createBindGroup({
    layout: Oe,
    entries: [
      { binding: 0, resource: { buffer: Ie } },
      { binding: 1, resource: y.anisoSampler },
      { binding: 2, resource: Ge.shadowView },
      { binding: 3, resource: Ge.shadowSampler }
    ]
  }), ct = new Bn(y, Oe), dt = new Tn(y, Oe);
  te = dt;
  const ht = new gn(y, Oe), Qt = new Pn(y, Oe), Jt = new xn(y, Ie), en = new vn(y, Ie), Se = new zn(j, c, y.device, Z), ge = new Cn(
    j,
    Z,
    async (f, P, S, F, U) => {
      if (h) return null;
      const C = he(f, P, S), G = await c.transcodeKtx2(F, y.wasmTargetFormat);
      if (h || (await O(), h)) return null;
      const re = y.createOrthoTexture(`ortho-${C}`, G.width, G.height, G.levels), ee = {
        key: C,
        z: f,
        x: P,
        y: S,
        texture: re.texture,
        view: re.view,
        byteLength: re.byteLength,
        readyTimeMs: performance.now()
      };
      return Z.admit(
        {
          key: `ortho:${C}`,
          byteLength: re.byteLength,
          pinnedRoot: U,
          lastUsedFrame: p,
          destroy: () => {
            ge.orthoMap.delete(C), ct.invalidateTextureKey(C), ht.invalidateTextureKey(C), re.texture.destroy();
          }
        },
        p
      ) ? ee : (re.texture.destroy(), null);
    },
    async (f, P, S, F, U) => {
      if (h) return null;
      const C = he(f, P, S), G = await c.decodeTerrainQm01(F, f, P, S);
      if (h || (await O(), h)) return null;
      const re = G.vertices.byteLength, ee = G.indices.byteLength, xe = y.device.createBuffer({
        label: `dem-vb-${C}`,
        size: re,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
      }), ue = y.device.createBuffer({
        label: `dem-ib-${C}`,
        size: ee,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST
      });
      y.device.queue.writeBuffer(xe, 0, G.vertices), y.device.queue.writeBuffer(ue, 0, G.indices);
      const Ke = {
        key: C,
        z: f,
        x: P,
        y: S,
        originEcef: G.originEcef,
        minHeightM: G.minHeightM,
        maxHeightM: G.maxHeightM,
        vertexBuffer: xe,
        indexBuffer: ue,
        indexCount: G.indices.length,
        byteLength: re + ee,
        heightGrid: An(
          G.vertices,
          G.originEcef,
          G.minHeightM,
          G.maxHeightM
        )
      };
      return Z.admit(
        {
          key: `dem:${C}`,
          byteLength: Ke.byteLength,
          pinnedRoot: U,
          lastUsedFrame: p,
          destroy: () => {
            ge.terrainMap.delete(C), xe.destroy(), ue.destroy();
          }
        },
        p
      ) ? Ke : (xe.destroy(), ue.destroy(), null);
    }
  ), Et = new ResizeObserver(() => b());
  Et.observe(n);
  const ft = new ArrayBuffer(320), ne = new Float32Array(ft), Ut = new Uint32Array(ft), tn = y.presentationFormat.endsWith("-srgb"), Rt = (f) => {
    if (v = !1, h) return;
    const P = Math.min(0.1, (f - m) * 1e-3);
    m = f;
    const S = Math.min(1.5, window.devicePixelRatio || 1), F = Math.max(2, n.clientWidth), U = Math.max(2, n.clientHeight), C = Math.max(2, Math.floor(F * S)), G = Math.max(2, Math.floor(U * S));
    (t.width !== C || t.height !== G) && (t.width = C, t.height = G, y.resizeTargets(C, G), M = !0), _.update(P, C / G, (ie, de) => ge.sampleGroundHeightM(ie, de)), $.syncElevationM(_.elevationOffsetM);
    const re = _.isMovingFast ? 2 : 4;
    for (let ie = 0; ie < re && D.length > 0; ie++)
      D.shift()();
    if (!_.isMovingFast && Y.length > 0 && te) {
      const ie = Y.shift();
      te.addShardRoads(ie.key, ie.roads), M = !0;
    }
    const ee = ge.orthoMap.size + ge.terrainMap.size + Se.loadedTiles.size;
    if (ee !== w && (w = ee, M = !0), !_.isAnimating && e.onViewportChange && (f - A >= 260 ? (E && (clearTimeout(E), E = null), q()) : E || H()), !_.isAnimating && !M && !R && !k && !(ae && !ae.resolved && Se.loadedTiles.size > 0) && D.length === 0 && Y.length === 0 && ge.activeFetchCount === 0 && !ge.hasActiveFades && !Se.hasPendingLoads) {
      if (B += 1, B > 2) return;
    } else
      B = 0;
    M = !1, p += 1, j.ensureVectorsNear(_.targetLonDeg, _.targetLatDeg);
    const ue = ge.updateFrame(_, C, G, p, f), Ke = ge.orthoMap.get("0/0/0") ?? ue[0]?.ortho ?? null, Qe = Se.updateFrame(_, ge.orthoMap, Ke, !0, p);
    ne.set(_.viewProjRte, 0), ne.set(_.invViewProjRte, 16);
    const Je = qn(_.targetLonDeg, _.targetLatDeg, 15.2);
    ne[32] = Je[0], ne[33] = Je[1], ne[34] = Je[2], ne[35] = 1.48;
    const ut = Ee(_.targetLonDeg, _.targetLatDeg);
    ne[36] = ut.up[0], ne[37] = ut.up[1], ne[38] = ut.up[2], ne[39] = f * 1e-3;
    const nn = _.targetLonDeg > -89 && _.targetLonDeg < -85 && _.targetLatDeg > 41.4 && _.targetLatDeg < 45.5, pt = oe(_.targetLonDeg, _.targetLatDeg, nn ? 176.4 : 0);
    ne[40] = pt[0] - _.eyeEcef[0], ne[41] = pt[1] - _.eyeEcef[1], ne[42] = pt[2] - _.eyeEcef[2], ne[43] = _.nearM, ne[44] = C, ne[45] = G, ne[46] = tn ? 1 : 0, ne[47] = 0.85, Ut[48] = V.hoveredPackedId, Ut[49] = V.selectedPackedId, ne[52] = _.map2dBlend, ne[53] = _.rangeM, ne[54] = _.headingRad;
    const sn = ct.prepareUniforms(_, ue), mt = ht.prepareUniforms(_, Qe, 0), be = y.device.createCommandEncoder({ label: "embed-geo-map" }), an = Ge.record(be, _, Je, Qe, mt);
    ne[55] = an, ne.set(Ge.lightViewProjRte, 56), y.device.queue.writeBuffer(Ie, 0, ft);
    const et = be.beginRenderPass({
      colorAttachments: [
        { view: y.targets.hdrColorView, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } },
        { view: y.targets.normalRoughView, loadOp: "clear", storeOp: "store", clearValue: { r: 0.5, g: 0.5, b: 1, a: 1 } },
        { view: y.targets.featureIdView, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 0 } }
      ],
      depthStencilAttachment: {
        view: y.targets.depthView,
        depthClearValue: 0,
        depthLoadOp: "clear",
        depthStoreOp: "store"
      }
    });
    ct.record(et, Ye, ue, sn), dt.record(et, Ye, _), ht.record(et, Ye, Qe, mt), et.end();
    const Dt = k, At = !Dt && !!(ae && !ae.resolved && !_.isAnimating && mt > 0 && !Se.hasPendingLoads), rn = !At && R && p % 2 === 0;
    let Te = -1, Re = "hover";
    if (Dt && u >= 0)
      Te = V.recordPickCopy(be, y.targets.featureIdTex, u * S, x * S), Te >= 0 && (k = !1, R = !1, Re = "click");
    else if (At && ae) {
      const ie = _.projectEcefToScreen(ae.ecef, F, U);
      ie.visible && ie.x >= 0 && ie.x < F && ie.y >= 0 && ie.y < U ? (Te = V.recordPickCopy(be, y.targets.featureIdTex, ie.x * S, ie.y * S), Te >= 0 && (Re = "pin", ae.pickAttempts += 1)) : ae.resolved = !0;
    } else rn && u >= 0 && (Te = V.recordPickCopy(be, y.targets.featureIdTex, u * S, x * S), Te >= 0 && (R = !1, Re = "hover"));
    if (Qt.record(be, _, Ye), Jt.record(be, _.map2dBlend < 0.96), en.record(be, y.context.getCurrentTexture().createView()), y.device.queue.submit([be.finish()]), Te >= 0) {
      const ie = V.hoveredPackedId, de = ae;
      V.resolveCopySlot(Te, (we) => {
        if (!h) {
          if (Re === "pin") {
            if (ae === de && de)
              if (we !== 0)
                V.selectedPackedId = we, de.resolved = !0, b();
              else {
                const W = Se.findNearestPackedId(de.lon, de.lat);
                W && (V.selectedPackedId = W.packedId), de.resolved = !0, b();
              }
            return;
          }
          if (t.style.cursor = we !== 0 ? "pointer" : "grab", (we !== ie || Re === "click") && b(), Re === "click") {
            ae = null, V.selectedPackedId = we;
            const W = Se.resolvePickedFeature(we);
            W?.summary && (se = null, ye = -1, fe = "", Pt(W.summary.centroidLon, W.summary.centroidLat)), e.onPickBuilding?.(W?.summary ?? null);
          }
        }
      });
    }
    d.update(_, F, U);
    const Ct = `${me}:${_.targetLonDeg.toFixed(6)},${_.targetLatDeg.toFixed(6)},${_.rangeM.toFixed(1)},${_.headingRad.toFixed(4)},${_.tiltRad.toFixed(4)},${_.map2dBlend.toFixed(3)},${F}x${U}`;
    if (Ct !== fe) {
      fe = Ct;
      const ie = _.rangeM <= 380 || J.length <= 18 ? -1 : Math.max(
        1,
        Math.min(18, Math.round(Math.log2(4007501668e-2 / Math.max(1, _.rangeM * 0.14))))
      );
      (ye !== me || Ce !== ie) && (ye = me, Ce = ie, Ue = Yt(ie));
      const de = [], we = /* @__PURE__ */ new Set();
      for (const W of Ue) {
        if (de.length >= Le) break;
        const N = _.projectEcefToScreen(W.ecef, F, U);
        !N.visible || N.x < -30 || N.x > F + 30 || N.y < -15 || N.y > U + 15 || (we.add(W.key), de.push({ item: W, x: Math.round(N.x), y: Math.round(N.y) }));
      }
      for (const [W, N] of Pe)
        we.has(W) || (Pe.delete(W), N.visible && (N.visible = !1, N.el.style.display = "none"), ze.push(N));
      for (const W of de) {
        let N = Pe.get(W.item.key);
        if (!N) {
          if (N = ze.pop(), !N) break;
          Pe.set(W.item.key, N);
        }
        N.actionPinId = W.item.actionPinId, N.actionPinLon = W.item.actionPinLon, N.actionPinLat = W.item.actionPinLat, N.actionBounds = W.item.actionBounds;
        const gt = !!(W.item.actionPinId && W.item.actionPinId === se), _t = gt ? "#0ea5e9" : W.item.bg;
        N.lastBg !== _t && (N.lastBg = _t, N.el.style.background = _t, N.el.style.boxShadow = gt ? "0 0 0 3px rgba(14, 165, 233, 0.45), 0 4px 12px rgba(0,0,0,0.4)" : "", N.el.style.zIndex = gt ? "18" : ""), N.lastText !== W.item.text && (N.lastText = W.item.text, N.el.textContent = W.item.text);
        const vt = `translate3d(${W.x}px, ${W.y}px, 0) translate(-50%, ${W.item.isCluster ? "-50%" : "-100%"})`;
        N.lastTransform !== vt && (N.lastTransform = vt, N.el.style.transform = vt), N.visible || (N.visible = !0, N.el.style.display = "inline-flex");
      }
    }
    h || (v = !0, requestAnimationFrame(Rt));
  };
  return g = !0, e.initialBounds ? (e.pins && e.pins.length > 0 && lt(e.pins, !1), Fe(e.initialBounds, !1, void 0, void 0, !0)) : e.pins && e.pins.length > 0 ? lt(e.pins, !0) : b(), {
    setPins: lt,
    setViewMode(f) {
      _.setViewMode(f), I(f), b();
    },
    flyTo(f, P, S, F, U) {
      _.flyTo(f, P, S, F, U), b();
    },
    fitBounds: Fe,
    fitPins: () => {
      if (J.length === 0) return;
      let f = 180, P = -180, S = 90, F = -90;
      for (const U of J)
        f = Math.min(f, U.pin.lon), P = Math.max(P, U.pin.lon), S = Math.min(S, U.pin.lat), F = Math.max(F, U.pin.lat);
      L = !0, Fe({ lonMin: f, latMin: S, lonMax: P, latMax: F });
    },
    zoomByFactor(f) {
      L = !0, _.zoomFactor(f), b();
    },
    rotateByDeg(f) {
      L = !0, _.rotateTightByDeg(f), b();
    },
    adjustElevationM(f) {
      L = !0, _.adjustElevationM(f), b();
    },
    resetElevation() {
      _.setElevationOffsetM(0), b();
    },
    resetNorth() {
      _.resetNorth(), b();
    },
    destroy() {
      if (!h) {
        for (h = !0, E && clearTimeout(E); D.length > 0; ) D.shift()();
        window.removeEventListener("keydown", ve), $.destroy(), Et.disconnect(), Z.destroyAll(), Ge.destroy(), dt.destroy(), Ie.destroy(), c.destroy(), n.remove();
      }
    }
  };
}
const qe = {
  "v1-public": {
    key: "v1-public",
    sourceVector: [
      {
        spaceId: "01939a40-7f00-7000-8000-000000005f01",
        versionId: "b3:8e24c910a7714c3f9812e4b09a1c55d021f8a93e77c1094b66a2e018cc91d401",
        role: "public-sealed"
      }
    ],
    landmarks: [
      {
        entityId: "01939a41-1001-7000-8000-5f0000000001",
        name: "Transamerica Pyramid",
        lon: -122.4027,
        lat: 37.7952,
        radiusM: 65,
        claims: [
          { property: "Architect", value: "William Pereira", provenance: "sf-urban-landmarks@v1" },
          { property: "Completed", value: "1972", provenance: "sf-urban-landmarks@v1" },
          { property: "Architectural Height", value: "260.0 m (48 floors)", provenance: "DataSF 50cm LiDAR" }
        ]
      },
      {
        entityId: "01939a41-1002-7000-8000-5f0000000002",
        name: "Salesforce Tower",
        lon: -122.3969,
        lat: 37.7897,
        radiusM: 75,
        claims: [
          { property: "Architect", value: "Pelli Clarke & Partners", provenance: "sf-urban-landmarks@v1" },
          { property: "Structural Height", value: "326.1 m (61 floors)", provenance: "DataSF 50cm LiDAR" },
          { property: "LEED Rating", value: "Platinum Core & Shell", provenance: "sf-urban-landmarks@v1" }
        ]
      },
      {
        entityId: "01939a41-1003-7000-8000-5f0000000003",
        name: "San Francisco Ferry Building",
        lon: -122.3937,
        lat: 37.7955,
        radiusM: 95,
        claims: [
          { property: "Architect", value: "A. Page Brown (1898)", provenance: "sf-urban-landmarks@v1" },
          { property: "Landmark Status", value: "SF Designated Landmark #90", provenance: "sf-urban-landmarks@v1" }
        ]
      },
      {
        entityId: "01939a41-1004-7000-8000-5f0000000004",
        name: "Coit Tower (Telegraph Hill)",
        lon: -122.4058,
        lat: 37.8024,
        radiusM: 60,
        claims: [
          { property: "Architect", value: "Arthur Brown Jr. (1933)", provenance: "sf-urban-landmarks@v1" },
          { property: "Murals", value: "Public Works of Art Project (26 artists)", provenance: "sf-urban-landmarks@v1" }
        ]
      }
    ],
    decals: [
      {
        kind: "ring",
        lon: -122.4027,
        lat: 37.7952,
        altM: 12,
        headingDeg: 0,
        halfWidthM: 78,
        halfLengthM: 78,
        colorHdr: [0.18, 0.72, 1.45],
        opacity: 0.75
      },
      {
        kind: "ring",
        lon: -122.3937,
        lat: 37.7955,
        altM: 4,
        headingDeg: 0,
        halfWidthM: 95,
        halfLengthM: 95,
        colorHdr: [0.18, 0.72, 1.45],
        opacity: 0.72
      }
    ]
  },
  "v2-draft": {
    key: "v2-draft",
    sourceVector: [
      {
        spaceId: "01939a40-7f00-7000-8000-000000005f01",
        versionId: "b3:8e24c910a7714c3f9812e4b09a1c55d021f8a93e77c1094b66a2e018cc91d401",
        role: "public-sealed"
      },
      {
        spaceId: "01939a40-9b12-7000-8000-000000005f99",
        versionId: "b3:f4190d82e110c4a977b3e8291044fa881209cd4511a083e2b77129c0a113f9e2",
        role: "branch-draft"
      }
    ],
    landmarks: [],
    decals: [
      // Market Street Car-Free Transit Priority Corridor (Ferry Building -> Civic Center)
      {
        kind: "corridor",
        lon: -122.4035,
        lat: 37.7888,
        altM: 12,
        headingDeg: -128.5,
        halfWidthM: 34,
        halfLengthM: 1150,
        colorHdr: [1.35, 0.68, 0.14],
        opacity: 0.85
      },
      // Embarcadero Seawall Adaptation Zone (Branch Proposal)
      {
        kind: "corridor",
        lon: -122.3948,
        lat: 37.7972,
        altM: 3,
        headingDeg: -36,
        halfWidthM: 42,
        halfLengthM: 920,
        colorHdr: [0.15, 1.15, 0.75],
        opacity: 0.8
      }
    ]
  },
  none: {
    key: "none",
    sourceVector: [],
    landmarks: [],
    decals: []
  }
};
function jt(l) {
  return l.length !== 32 ? l : `${l.slice(0, 8)}-${l.slice(8, 12)}-${l.slice(12, 16)}-${l.slice(16, 20)}-${l.slice(20)}`;
}
class ti {
  constructor(e, n) {
    this.cardSlotEl = e, this.onFlyTo = n;
  }
  activeKey = "v1-public";
  selectedDecal = null;
  setVersionKey(e) {
    this.activeKey = qe[e] ? e : "none";
  }
  getActiveDecals() {
    const e = qe[this.activeKey] ?? qe.none;
    return this.selectedDecal ? [...e.decals, this.selectedDecal] : e.decals;
  }
  inspectPickedBuilding(e) {
    if (!e) {
      this.selectedDecal = null, this.cardSlotEl.innerHTML = "";
      return;
    }
    const { summary: n } = e;
    this.selectedDecal = {
      kind: "ring",
      lon: n.centroidLon,
      lat: n.centroidLat,
      altM: n.groundM,
      headingDeg: 0,
      halfWidthM: 42,
      halfLengthM: 42,
      colorHdr: [0.35, 1.25, 2.1],
      opacity: 0.92
    };
    const t = qe[this.activeKey] ?? qe["v1-public"], i = 111132.92, a = 111412.84 * Math.cos(n.centroidLat * Math.PI / 180);
    let s = null;
    for (const M of t.landmarks)
      if (Math.hypot(
        (n.centroidLon - M.lon) * a,
        (n.centroidLat - M.lat) * i
      ) <= M.radiusM) {
        s = M;
        break;
      }
    const r = s?.entityId ?? jt(n.uuidHex), o = s?.name ?? "SF Parcel Structure", d = t.sourceVector[t.sourceVector.length - 1], c = d ? `${d.role} · ${d.versionId.slice(0, 19)}…` : "Unbound Base Feature", h = [
      {
        property: "DataSF GERS / GlobalId",
        value: jt(n.uuidHex),
        provenance: "datasf-ynuv-fyni"
      },
      {
        property: "LiDAR Roof Height",
        value: `${n.totalHeightM.toFixed(1)} m (Ground +${n.groundM.toFixed(1)} m NAVD88)`,
        provenance: "USGS 3DEP 50cm"
      },
      {
        property: "WGS84 Centroid",
        value: `${n.centroidLat.toFixed(5)}°N, ${Math.abs(n.centroidLon).toFixed(5)}°W`,
        provenance: `Tile ${e.tileKey}#${e.featureIdx}`
      }
    ], g = s ? [...s.claims, ...h] : h, v = document.createElement("div");
    v.className = "geo-entity-card", v.innerHTML = `
      <h3>${o}</h3>
      <div class="geo-entity-meta">
        EntityId: ${r}<br/>
        Snapshot: ${c}
      </div>
      <div class="geo-entity-claims">
        ${g.map(
      (M) => `<div><strong style="color:#cbd5e1">${M.property}:</strong> ${M.value} <span style="color:#64748b;font-size:10px">[${M.provenance}]</span></div>`
    ).join("")}
      </div>
      <div style="margin-top:10px;display:flex;gap:8px;">
        <button id="geo-card-focus" style="background:#0284c7;color:#fff;border:none;border-radius:6px;padding:5px 10px;font-size:11px;cursor:pointer;">Orbit Structure</button>
        <button id="geo-card-close" style="background:rgba(255,255,255,0.1);color:#cbd5e1;border:none;border-radius:6px;padding:5px 10px;font-size:11px;cursor:pointer;">Clear</button>
      </div>
    `, this.cardSlotEl.innerHTML = "", this.cardSlotEl.appendChild(v), v.querySelector("#geo-card-focus")?.addEventListener("click", () => {
      this.onFlyTo(n.centroidLon, n.centroidLat);
    }), v.querySelector("#geo-card-close")?.addEventListener("click", () => {
      this.inspectPickedBuilding(null);
    });
  }
}
export {
  ot as ArchiveRouter,
  cn as CameraEcef,
  ti as GeoKnowledgeOverlay,
  un as GpuVramBudget,
  Lt as MapsGpuContext,
  _e as PmTilesArchiveClient,
  Ee as enuBasisAt,
  Jn as isGeoMapWebGpuSupported,
  oe as llaToEcef,
  ei as mountGeoMap,
  It as zxyToTileId
};
