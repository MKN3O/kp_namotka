// main.js – геодезическая намотка ленты: каретка вдоль Z, лента с чёрными
// кромками, пауза, выбор проекции
"use strict";

// ==================== ГЛОБАЛЬНЫЕ ПЕРЕМЕННЫЕ ====================
let canvas, gl, program;
let u_mvpMatrix, u_color;
// Освещение по Фонгу
let u_modelMatrix, u_lighting, u_lightDir, u_eyePos, u_specular, u_shininess;
// Направление НА источник света в мировых координатах: свет неподвижен,
// оправка вращается под ним
const LIGHT_DIR = [0.3, 0.8, 0.5];

// Геометрия оправки
let mandrelVertices, mandrelNormals, mandrelIndices;
let pathPoints = [];

// Точки ленты, уложенной с начала текущего цикла
let currentPassPoints = [];

// Буферы
let mandrelVAO, mandrelVBO, mandrelNBO, mandrelIBO;
let tapeVAO, tapeVBO;
// Вершина ленты: x, y, z, сдвиг глубины, координата поперёк ленты (−1…+1),
// нормаль nx, ny, nz
const TAPE_FLOATS = 8;
let markerVAO, markerCount;
let lineVAO, lineVBO;
const MAX_TRACE_POINTS = 400000;
const CLEARANCE = 0.5; // расстояние от каретки до поверхности оправки

// Параметры
const params = {
  R: 1.5,
  L: 4.0,
  rn: 0.7,
  tapeWidth: 0.15,
  speed: 0.5,
  pause: true,
};

// Анимация
let animationTime = 0;          // накопленное время анимации (сек), растёт только без паузы
let lastFrameTime = performance.now();
let lastCarriageIdx = 0;
let windingDone = false;        // траектория пройдена до конца, оправка замотана
let pauseController = null;     // галочка «Пауза» в GUI
let numPoints = 0;

// Камера
let cameraAzimuth = 0.7;
let cameraElevation = 0.5;
let cameraDistance = 9.0;
let cameraTarget = [0, 0, 0];
let mouseDown = false;
let lastMouseX, lastMouseY;
let manualCameraActive = true;

// ==================== ЗАГРУЗКА ШЕЙДЕРОВ ====================
async function loadShaderSource(url) {
  const response = await fetch(url);
  return response.text();
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error('Shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

async function initWebGL() {
  canvas = document.getElementById('webgl');
  gl = canvas.getContext('webgl2', { antialias: true });
  if (!gl) {
    alert('WebGL2 не поддерживается');
    return false;
  }

  const vsSource = await loadShaderSource('vertex.glsl');
  const fsSource = await loadShaderSource('fragment.glsl');

  const vShader = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fShader = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  program = gl.createProgram();
  gl.attachShader(program, vShader);
  gl.attachShader(program, fShader);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('Program link error:', gl.getProgramInfoLog(program));
    return false;
  }
  gl.useProgram(program);
  u_mvpMatrix = gl.getUniformLocation(program, 'u_mvpMatrix');
  u_color = gl.getUniformLocation(program, 'u_Color');
  u_modelMatrix = gl.getUniformLocation(program, 'u_modelMatrix');
  u_lighting = gl.getUniformLocation(program, 'u_lighting');
  u_lightDir = gl.getUniformLocation(program, 'u_lightDir');
  u_eyePos = gl.getUniformLocation(program, 'u_eyePos');
  u_specular = gl.getUniformLocation(program, 'u_specular');
  u_shininess = gl.getUniformLocation(program, 'u_shininess');
  gl.uniform3fv(u_lightDir, LIGHT_DIR);

  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0.95, 0.95, 0.95, 1.0);
  return true;
}

// ==================== ПОСТРОЕНИЕ ОПРАВКИ ====================
function buildMandrelGeometry() {
  const R = params.R;
  const L = params.L;
  const rn = params.rn;
  const domeH = Math.sqrt(R * R - rn * rn);
  const zCylStart = -L / 2;
  const zCylEnd = L / 2;
  const zLeftStart = zCylStart - domeH;
  const zRightEnd = zCylEnd + domeH;

  const stepsAng = 60; // количество шагов по углу
  const stepsCyl = 20; // количество шагов по цилиндру (в длину)
  const stepsDome = 15; // количество шагов по днищу оправки

  const verts = [];
  const norms = [];
  const idxs = [];

  // кольцо вершин оправки; zc – центр сферы днища (для цилиндра null).
  // Нормаль: на днище – от центра сферы, на цилиндре – радиальная.
  function addRing(z, r, zc) {
    for (let i = 0; i < stepsAng; i++) {
      const angle = (i / stepsAng) * Math.PI * 2;
      const x = r * Math.cos(angle), y = r * Math.sin(angle);
      verts.push(x, y, z);
      if (zc === null) norms.push(Math.cos(angle), Math.sin(angle), 0);
      else norms.push(x / R, y / R, (z - zc) / R);
    }
  }

  // Левое днище
  for (let j = 0; j <= stepsDome; j++) {
    const t = j / stepsDome;
    const z = zLeftStart + t * domeH;
    const r = Math.sqrt(R * R - (z - zCylStart) * (z - zCylStart));
    addRing(z, r, zCylStart);
  }
  const leftBase = 0;
  const leftRings = stepsDome + 1;

  // Цилиндр
  const cylBase = verts.length / 3;
  for (let j = 0; j <= stepsCyl; j++) {
    const t = j / stepsCyl;
    const z = zCylStart + t * (zCylEnd - zCylStart);
    addRing(z, R, null);
  }
  const cylRings = stepsCyl + 1;

  // Правое днище
  const rightBase = verts.length / 3;
  for (let j = 0; j <= stepsDome; j++) {
    const t = j / stepsDome;
    const z = zCylEnd + t * domeH;
    const r = Math.sqrt(R * R - (z - zCylEnd) * (z - zCylEnd));
    addRing(z, r, zCylEnd);
  }
  const rightRings = stepsDome + 1;

  function addQuads(baseRing, rings) {
    for (let i = 0; i < rings - 1; i++) {
      const curr = baseRing + i * stepsAng;
      const next = curr + stepsAng;
      for (let j = 0; j < stepsAng; j++) {
        const jNext = (j + 1) % stepsAng;
        // обход против часовой стрелки при взгляде снаружи -> нормаль наружу
        idxs.push(curr + j, curr + jNext, next + j);
        idxs.push(curr + jNext, next + jNext, next + j);
      }
    }
  }

  addQuads(leftBase, leftRings);
  addQuads(cylBase, cylRings);
  addQuads(rightBase, rightRings);

  mandrelVertices = new Float32Array(verts);
  mandrelNormals = new Float32Array(norms);
  mandrelIndices = new Uint16Array(idxs);
}


// ==================== ГЕОДЕЗИЧЕСКАЯ ТРАЕКТОРИЯ ====================
function computeGeodesicPath() {
  // Четверть днища: геодезическая от полюсного отверстия (r = c) до стыка
  // с цилиндром. Полная система уравнений геодезической по длине дуги s
  // с интегралом Клеро r²·θ' = c; состояние y = (u, w, θ), u = z − z_c, w = dz/ds:
  //   u' = w,   w' = −u/r²·(w² + c²/R²),   θ' = c/r²,   r² = R² − u².
  // Особенности у полюса нет: в точке поворота w просто проходит через 0.
  // Интегрирование RK4 от полюса (u = −domeH, w = 0) до стыка u = 0.
  // Возвращает точки {u, r, th}; th – угол поворота от полюса.
  function integrateDomeQuarter() {
    const c2R2 = (c * c) / (R * R);
    const rhs = (u, w) => {
      const r2 = R * R - u * u;
      return [w, -u / r2 * (w * w + c2R2), c / r2];
    };
    const rk4 = (y, h) => {
      const k1 = rhs(y[0], y[1]);
      const k2 = rhs(y[0] + h / 2 * k1[0], y[1] + h / 2 * k1[1]);
      const k3 = rhs(y[0] + h / 2 * k2[0], y[1] + h / 2 * k2[1]);
      const k4 = rhs(y[0] + h * k3[0], y[1] + h * k3[1]);
      return y.map((v, i) => v + h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
    };
    const toPoint = (y) => ({ u: y[0], r: Math.sqrt(R * R - y[0] * y[0]), th: y[2] });
    // Инвариант единичной скорости: (R²/r²)·w² + c²/r² − 1 = 0
    let maxDrift = 0;
    const trackDrift = (y) => {
      const r2 = R * R - y[0] * y[0];
      maxDrift = Math.max(maxDrift, Math.abs((R * R * y[1] * y[1] + c * c) / r2 - 1));
    };

    let y = [-domeH, 0, 0];
    const quarter = [toPoint(y)];
    if (domeH < 1e-9) return quarter;   // c = R: днища нет
    while (true) {
      let y1 = rk4(y, h);
      if (y1[0] < 0) { trackDrift(y1); quarter.push(toPoint(y1)); y = y1; continue; }
      // Стык на этом шаге: укороченный шаг h* так, чтобы u = 0 (метод Ньютона,
      // начальная оценка h* = −u/w; на стыке w = cos β₀ ≠ 0)
      let hs = y[1] > 1e-12 ? Math.min(-y[0] / y[1], h) : h;
      for (let it = 0; it < 8; it++) {
        y1 = rk4(y, hs);
        if (Math.abs(y1[0]) < 1e-12) break;
        hs -= y1[0] / y1[1];
      }
      y1[0] = 0;
      trackDrift(y1);
      if (hs > 1e-9) quarter.push(toPoint(y1)); else quarter[quarter.length - 1] = toPoint(y1);
      y = y1;
      break;
    }

    // Контроль по точному решению: Δθ = π/2, w на стыке = cos β₀
    const thq = quarter[quarter.length - 1].th;
    console.log(
      `RK4 днище (h = ${h}): точек ${quarter.length}, ` +
      `Δθ = ${thq.toFixed(10)} (π/2 = ${(Math.PI / 2).toFixed(10)}, ошибка ${(thq - Math.PI / 2).toExponential(2)}), ` +
      `w на стыке = ${y[1].toFixed(10)} (cos β₀ = ${Math.cos(beta0).toFixed(10)}), ` +
      `дрейф инварианта = ${maxDrift.toExponential(2)}`
    );
    return quarter;
  }

  // Проход днища. zc – центр сферы (±L/2), sign: +1 – левое днище (z = zc + u),
  // −1 – правое (z = zc − u). outward: от полюса к стыку, иначе от стыка к полюсу.
  // Первая точка прохода не добавляется – она совпадает с концом предыдущего.
  function domePass(zc, sign, outward) {
    const N = quarter.length - 1;
    const theta0 = theta;
    if (outward) {
      for (let i = 1; i <= N; i++) {
        const q = quarter[i];
        pathPoints.push({ theta: theta0 + q.th, z: zc + sign * q.u, r: q.r, takt });
      }
    } else {
      for (let i = N - 1; i >= 0; i--) {
        const q = quarter[i];
        pathPoints.push({ theta: theta0 + thetaQ - q.th, z: zc + sign * q.u, r: q.r, takt });
      }
    }
    theta = theta0 + thetaQ;
  }

  // Проход цилиндра по замкнутой формуле θ(z) = θ_A + tg β₀ / R · |z − z_A|.
  // Шаг по z согласован с шагом h по дуге: Δz = h·cos β₀.
  function cylPass(zA, dir) {
    const n = Math.max(1, Math.ceil(L / (h * Math.cos(beta0))));
    const theta0 = theta;
    for (let k = 1; k <= n; k++) {
      const dzAbs = L * k / n;
      pathPoints.push({ theta: theta0 + kCyl * dzAbs, z: zA + dir * dzAbs, r: R, takt });
    }
    theta = theta0 + kCyl * L;
  }

  // Доворот оправки на полюсе: каретка стоит, оправка поворачивается на dPhi,
  // лента ложится по полюсной параллели r = c. Точки добавляются, чтобы
  // полоса не соединяла полюс хордой, а θ оставалась монотонной.
  function dwell(zPole, dPhi) {
    if (dPhi <= 0) return;
    const n = Math.max(1, Math.ceil(dPhi * c / h));
    for (let k = 1; k <= n; k++) {
      pathPoints.push({ theta: theta + dPhi * k / n, z: zPole, r: c, takt });
    }
    theta += dPhi;
  }

  // Один такт намотки (двойной ход каретки, полюс – полюс – полюс).
  // dPhiPole – доворот на каждом полюсе (Δφ, ф. 10),
  // dPhiTape – поворот на угловую ширину ленты в конце такта (Δφ_Л, ф. 11).
  function windTakt(dPhiPole, dPhiTape) {
    // прямой ход
    domePass(-L / 2, +1, true);                   // левое днище: полюс → стык
    cylPass(-L / 2, +1);                          // цилиндр слева направо
    domePass(L / 2, -1, false);                   // правое днище: стык → полюс
    dwell(zEnd, dPhiPole);                        // доворот на правом полюсе
    takt += 1;

    // обратный ход
    domePass(L / 2, -1, true);                    // правое днище: полюс → стык
    cylPass(L / 2, -1);                           // цилиндр справа налево
    domePass(-L / 2, +1, false);                  // левое днище: стык → полюс
    dwell(zStart, dPhiPole + dPhiTape);           // доворот на левом полюсе + Δφ_Л
    takt += 1;
  }

  const R = params.R;
  const L = params.L;
  const c = params.rn;           // радиус полюсного отверстия = константа Клеро
  const domeH = Math.sqrt(R * R - c * c);
  const zStart = -L / 2 - domeH; // начальная точка намотки (левый полюс)
  const zEnd = L / 2 + domeH;    // правый полюс
  const h = 0.01;                // шаг по длине дуги
  const twoPi = 2 * Math.PI;
  const beta0 = Math.asin(c / R);
  const kCyl = Math.tan(beta0) / R;

  let takt = 15;
  let theta = 0;

  const quarter = integrateDomeQuarter();
  const thetaQ = quarter[quarter.length - 1].th;   // ≈ π/2

  // ---- Расчёт параметров намотки по методичке Ивченко ----
  // (8) расчётный угол поворота оправки за такт φ_ТР = φ_Ц + 2φ_ДН:
  // два прохода цилиндра и четыре четверти днищ. Θq берётся из той же
  // численной траектории, что и рисуется.
  const phiTR = 2 * kCyl * L + 4 * thetaQ;

  // (9) расчётный угловой шаг φ_Р – остаток от целых оборотов
  const phiP = phiTR - twoPi * Math.floor(phiTR / twoPi);

  // (6) угловой шаг φ* – кратный угол, не меньший φ_Р:
  // 60, 72, 90, 120, 180°, а при φ_Р > 180° – 240, 270, 288, 300, 360°.
  // φ* = j·(2π/k): k – через сколько тактов начало витка возвращается
  // (k·φ* ≡ 0 mod 2π).
  const steps = [
    { deg: 60, k: 6, j: 1 }, { deg: 72, k: 5, j: 1 }, { deg: 90, k: 4, j: 1 },
    { deg: 120, k: 3, j: 1 }, { deg: 180, k: 2, j: 1 }, { deg: 240, k: 3, j: 2 },
    { deg: 270, k: 4, j: 3 }, { deg: 288, k: 5, j: 4 }, { deg: 300, k: 6, j: 5 },
    { deg: 360, k: 1, j: 1 },
  ];

  // (11) угловая ширина ленты Δφ_Л = t_Л / (R cos β_ц). Она должна
  // укладываться в 2π/k целое число раз (m): Δφ_Л' = (2π/k) / m, m берётся с
  // округлением вверх (лёгкое перекрытие вместо зазора). Дополнительно
  // требуется НОД(j·m + 1, k) = 1 – иначе начала витков повторяются раньше,
  // чем слой закроется, и остаются щели.
  const dPhiTapeNominal = params.tapeWidth / (R * Math.cos(beta0));
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  function tapeStepFor(s) {
    const period = twoPi / s.k;
    let m = Math.max(1, Math.ceil(period / dPhiTapeNominal - 1e-9));
    while (gcd(s.j * m + 1, s.k) !== 1) m++;
    return { ...s, m, dPhiTape: period / m };
  }
  // Берётся ближайший φ* ≥ φ_Р (наименьший доворот), при котором перекрытие
  // соседних лент не превышает MAX_OVERLAP. Если такого нет – вариант
  // с наименьшим перекрытием.
  const MAX_OVERLAP = 0.05;
  let step = null, best = null;
  for (const s of steps) {
    if (s.deg * Math.PI / 180 < phiP - 1e-9) continue;
    const cand = tapeStepFor(s);
    if (1 - cand.dPhiTape / dPhiTapeNominal <= MAX_OVERLAP) { step = cand; break; }
    if (!best || cand.dPhiTape > best.dPhiTape + 1e-12) best = cand;
  }
  if (!step) step = best;
  const phiStar = step.deg * Math.PI / 180;
  const m = step.m;
  const dPhiTape = step.dPhiTape;

  // (10) доворот на каждом из фланцев
  const dPhiPole = (phiStar - phiP) / 2;

  // (15) число тактов для двойного спирального слоя
  const T = step.k * m;                   // = 2π / Δφ_Л' (точно, без округления)

  // ---- Построение траектории слоя ----
  pathPoints = [{ theta: 0, z: zStart, r: c, takt }];
  for (let i = 0; i < T; i++) {
    windTakt(dPhiPole, dPhiTape);
  }
  numPoints = pathPoints.length;

  console.log(
    `φ_ТР = ${(phiTR * 180 / Math.PI).toFixed(2)}°, φ_Р = ${(phiP * 180 / Math.PI).toFixed(2)}°, ` +
    `φ* = ${step.deg}°, Δφ = ${(dPhiPole * 180 / Math.PI).toFixed(3)}°, ` +
    `Δφ_Л = ${(dPhiTapeNominal * 180 / Math.PI).toFixed(3)}° → ${(dPhiTape * 180 / Math.PI).toFixed(3)}°, ` +
    `T = ${T} тактов, точек: ${numPoints}`
  );
}

// ==================== ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ====================
function forwardWorld(i) {  // функции превращают координаты из координат на поверхности
                                    // вращения в мировые координаты
  const pt = pathPoints[i];
  const theta = pt.theta;
  return [pt.r * Math.cos(theta), pt.r * Math.sin(theta), pt.z, pt.takt];
}


// Синхронизация каретки с вращением оправки: ищет на траектории место,
// где угол θ равен targetTheta (θ монотонно растёт вдоль пути).
// Возвращает индекс последней точки с θ <= targetTheta и долю f ∈ [0,1]
// до следующей точки (для плавного положения точки касания).
function findPathPosition(targetTheta) {
  let lo = 0, hi = numPoints - 1;
  if (targetTheta <= pathPoints[0].theta) return { idx: 0, f: 0 };
  if (targetTheta >= pathPoints[hi].theta) return { idx: hi, f: 0 };
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pathPoints[mid].theta <= targetTheta) lo = mid; else hi = mid;
  }
  const t0 = pathPoints[lo].theta, t1 = pathPoints[hi].theta;
  const f = t1 > t0 ? (targetTheta - t0) / (t1 - t0) : 0;
  return { idx: lo, f };
}

function normalFromWorld(x, y, z) {  // нормаль к оправке
  const halfL = params.L / 2;
  if (Math.abs(z) >= halfL) {  // днище: нормаль от центра сферы
    const dz = z - Math.sign(z) * halfL;
    const len = Math.sqrt(x*x + y*y + dz*dz);
    return [x/len, y/len, dz/len];
  }
  const r = Math.sqrt(x*x + y*y);
  return [x/r, y/r, 0];
}

// Строит полосу ленты. Кромки отдельно не строятся: каждой вершине передаётся
// координата поперёк ленты (+1 – правый край, −1 – левый), и чёрная кромка
// с градиентом рисуются во фрагментном шейдере.
function updateTape(points) {
  if (points.length < 2) return;
  const halfW = params.tapeWidth * 0.5;
  const verts = [];

  // Предыдущая корректная касательная и бинормаль – используются, если в
  // текущей точке их нельзя вычислить (совпадающие точки, t || n)
  let prevT = null;
  let prevB = null;

  for (let i = 0; i < points.length; i++) {
    const P = points[i];
    const offset = -P[3] * 0.001;
    const normal = normalFromWorld(P[0], P[1], P[2]);
    const nx = normal[0], ny = normal[1], nz = normal[2];
    let tx, ty, tz;
    const A = i < points.length - 1 ? P : points[i-1];
    const B = i < points.length - 1 ? points[i+1] : P;
    const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2];
    const len = Math.sqrt(dx*dx + dy*dy + dz*dz);
    if (len > 1e-6) {
      tx = dx/len; ty = dy/len; tz = dz/len;
      prevT = [tx, ty, tz];
    } else if (prevT) {
      [tx, ty, tz] = prevT;
    } else {
      tx = 1; ty = 0; tz = 0;
    }

    let bx = ny*tz - nz*ty;
    let by = nz*tx - nx*tz;
    let bz = nx*ty - ny*tx;
    const lenB = Math.sqrt(bx*bx + by*by + bz*bz);
    if (lenB >= 1e-6) {
      bx /= lenB; by /= lenB; bz /= lenB;
      prevB = [bx, by, bz];
    } else if (prevB) {
      [bx, by, bz] = prevB;
    } else {
      // бинормаль не определена: вырожденная пара вершин. Шаг массива
      // сохраняется – TAPE_FLOATS float на вершину
      verts.push(P[0], P[1], P[2], offset, 1, nx, ny, nz,
                 P[0], P[1], P[2], offset, -1, nx, ny, nz);
      continue;
    }
    const leftX = P[0] - halfW * bx;
    const leftY = P[1] - halfW * by;
    const leftZ = P[2] - halfW * bz;
    const rightX = P[0] + halfW * bx;
    const rightY = P[1] + halfW * by;
    const rightZ = P[2] + halfW * bz;
    // Порядок в полосе: правая, затем левая вершина. Тогда треугольник
    // (R_i, L_i, R_{i+1}) имеет нормаль (L-R)x(R_{i+1}-R) ~ -b x t = +n,
    // т.е. лицевая сторона ленты смотрит наружу от оправки
    // Нормаль берётся в самой точке кромки: лента огибает оправку, и
    // освещение поперёк ленты меняется вместе с поверхностью
    const nR = normalFromWorld(rightX, rightY, rightZ);
    const nL = normalFromWorld(leftX, leftY, leftZ);
    verts.push(rightX, rightY, rightZ, offset, 1, nR[0], nR[1], nR[2],
               leftX, leftY, leftZ, offset, -1, nL[0], nL[1], nL[2]);
  }

  // Обновление полосы
  gl.bindBuffer(gl.ARRAY_BUFFER, tapeVBO);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(verts));
}

// ==================== БУФЕРЫ ====================
function setupMandrelBuffers() {
  if (mandrelVAO) gl.deleteVertexArray(mandrelVAO);
  if (mandrelVBO) gl.deleteBuffer(mandrelVBO);
  if (mandrelNBO) gl.deleteBuffer(mandrelNBO);
  if (mandrelIBO) gl.deleteBuffer(mandrelIBO);
  mandrelVAO = gl.createVertexArray();
  gl.bindVertexArray(mandrelVAO);

  mandrelVBO = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, mandrelVBO);
  gl.bufferData(gl.ARRAY_BUFFER, mandrelVertices, gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);

  mandrelNBO = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, mandrelNBO);
  gl.bufferData(gl.ARRAY_BUFFER, mandrelNormals, gl.STATIC_DRAW);
  gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(3);

  mandrelIBO = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mandrelIBO);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mandrelIndices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
}

function setupTapeBuffer() {
  if (tapeVAO) gl.deleteVertexArray(tapeVAO);
  tapeVAO = gl.createVertexArray();
  gl.bindVertexArray(tapeVAO);

  tapeVBO = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, tapeVBO);
  const stride = TAPE_FLOATS * 4;
  gl.bufferData(gl.ARRAY_BUFFER, MAX_TRACE_POINTS * 2 * stride, gl.DYNAMIC_DRAW);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  gl.vertexAttribPointer(1, 1, gl.FLOAT, false, stride, 3 * 4); // атрибут смещения по Z
  gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 4 * 4); // координата поперёк ленты
  gl.vertexAttribPointer(3, 3, gl.FLOAT, false, stride, 5 * 4); // нормаль
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  gl.enableVertexAttribArray(2);
  gl.enableVertexAttribArray(3);
  gl.bindVertexArray(null);
}

function buildMarkerGeometry() { // создание геометрии каретки, lat - lon - количество разбиений.
  const radius = 0.08;
  const latBands = 10, lonBands = 10;
  const verts = [];
  const idxs = [];
  for (let lat = 0; lat <= latBands; lat++) {
    const theta = lat * Math.PI / latBands;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    for (let lon = 0; lon <= lonBands; lon++) {
      const phi = lon * 2 * Math.PI / lonBands;
      verts.push(radius * sinT * Math.cos(phi), radius * cosT, radius * sinT * Math.sin(phi));
    }
  }
  for (let lat = 0; lat < latBands; lat++) {
    for (let lon = 0; lon < lonBands; lon++) {
      const first = lat * (lonBands + 1) + lon;
      const second = first + lonBands + 1;
      // обход против часовой стрелки при взгляде снаружи -> нормаль наружу
      idxs.push(first, first + 1, second);
      idxs.push(second, first + 1, second + 1);
    }
  }
  markerCount = idxs.length;

  markerVAO = gl.createVertexArray();
  gl.bindVertexArray(markerVAO);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);
  // нормаль сферы с центром в начале координат – её точка, делённая на радиус
  const nbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, nbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts.map(v => v / radius)), gl.STATIC_DRAW);
  gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(3);
  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idxs), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
}

function setupLineBuffer() {
  if (lineVAO) gl.deleteVertexArray(lineVAO);
  lineVAO = gl.createVertexArray();
  gl.bindVertexArray(lineVAO);

  lineVBO = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, lineVBO);
  gl.bufferData(gl.ARRAY_BUFFER, 2 * 3 * 4, gl.DYNAMIC_DRAW);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);
  gl.bindVertexArray(null);
}

// Ставит/снимает паузу и обновляет галочку в GUI
function setPause(value) {
  params.pause = value;
  if (pauseController) pauseController.updateDisplay();
}

// Возвращает намотку в начало: чистая оправка, каретка на левом полюсе, пауза
function resetAnimation() {
  currentPassPoints = [];
  lastCarriageIdx = 0;
  animationTime = 0;
  windingDone = false;
  lastFrameTime = performance.now();
  setPause(true);
}

// пересоздаёт оправку и траекторию и возвращает намотку в начало
function rebuildAll() {
  buildMandrelGeometry();
  setupMandrelBuffers();
  computeGeodesicPath();
  resetAnimation();
}

function updateView(view) {
  manualCameraActive = false;
  switch (view) {
    case 'Спереди': cameraAzimuth = 0; cameraElevation = 0; break;
    case 'Сзади': cameraAzimuth = Math.PI; cameraElevation = 0; break;
    case 'Слева': cameraAzimuth = -Math.PI/2; cameraElevation = 0; break;
    case 'Справа': cameraAzimuth = Math.PI/2; cameraElevation = 0; break;
    case 'Сверху': cameraAzimuth = 0; cameraElevation = Math.PI/2 - 0.01; break;
    case 'Снизу': cameraAzimuth = 0; cameraElevation = -Math.PI/2 + 0.01; break;
    case 'Изометрия':
    default:
      cameraAzimuth = 0.7; cameraElevation = 0.5; break;
  }
  cameraDistance = 9.0;
  cameraTarget = [0, 0, 0];
}

// отрисовка
function drawScene(now) {
  if (!params.pause) {
    const delta = Math.min((now - lastFrameTime) * 0.001, 0.1);
    animationTime += delta;
  }
  lastFrameTime = now;

  const omega = params.speed * 2.0 * Math.PI;

  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  const aspect = canvas.width / canvas.height;
  const projMatrix = glMatrix.mat4.perspective(glMatrix.mat4.create(), Math.PI / 3, aspect, 0.5, 50.0);

  const camPos = [
    cameraDistance * Math.sin(cameraAzimuth) * Math.cos(cameraElevation),
    cameraDistance * Math.sin(cameraElevation),
    cameraDistance * Math.cos(cameraAzimuth) * Math.cos(cameraElevation)
  ];
  const viewMatrix = glMatrix.mat4.lookAt(glMatrix.mat4.create(), camPos, cameraTarget, [0, 1, 0]);
  const vpMatrix = glMatrix.mat4.multiply(glMatrix.mat4.create(), projMatrix, viewMatrix);

  // Синхронизация: оправка вращается с постоянной ω, за время t от начала
  // намотки она повернулась на ω·t. Точка касания – точка траектории с
  // θ = θ0 + ω·t. Поворот оправки на -θ_касания переводит эту точку в
  // направление на каретку (угол 0, ось +X).
  const pathReady = numPoints > 1 && omega > 0.001;
  let targetTheta = 0;
  if (pathReady) {
    const theta0 = pathPoints[0].theta;
    const thetaSpan = pathPoints[numPoints - 1].theta - theta0;
    const windingTime = thetaSpan / omega;   // время намотки всей траектории
    // Конец траектории: время фиксируется на windingTime, ставится пауза,
    // намотанная лента остаётся на оправке
    if (animationTime >= windingTime) {
      animationTime = windingTime;
      if (!windingDone) {
        windingDone = true;
        setPause(true);
      }
    }
    // в конце берётся точный последний угол, чтобы уложилась последняя точка
    targetTheta = animationTime >= windingTime ? theta0 + thetaSpan : theta0 + omega * animationTime;
  }
  const mandrelAngle = pathReady ? -targetTheta : -omega * animationTime;
  const modelMatrix = glMatrix.mat4.rotateZ(glMatrix.mat4.create(), glMatrix.mat4.create(), mandrelAngle);

  gl.uniform3fv(u_eyePos, camPos);
  gl.uniform1f(u_lighting, 1.0);

  // отрисовка оправки 
  let mvp = glMatrix.mat4.multiply(glMatrix.mat4.create(), vpMatrix, modelMatrix);
  gl.uniformMatrix4fv(u_mvpMatrix, false, mvp);
  gl.uniformMatrix4fv(u_modelMatrix, false, modelMatrix);
  gl.uniform3f(u_color, 0.75, 0.75, 0.75);
  gl.uniform1f(u_specular, 0.5);     // металлическая оправка: заметный узкий блик
  gl.uniform1f(u_shininess, 48.0);
  gl.bindVertexArray(mandrelVAO);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mandrelIBO);
  gl.drawElements(gl.TRIANGLES, mandrelIndices.length, gl.UNSIGNED_SHORT, 0);

  if (pathReady) {
    // Положение каретки определяется углом поворота оправки, а не равномерно
    // по индексу точки (точки идут с постоянным шагом по z, а не по θ)
    const pathPos = findPathPosition(targetTheta);
    const currentIdx = pathPos.idx;

    // Добавление новых точек в текущий проход
    for (let i = lastCarriageIdx + 1; i <= currentIdx; i++) {
      currentPassPoints.push(forwardWorld(i));
    }
    lastCarriageIdx = currentIdx;

    // Лента текущего прохода и её кромки
    if (currentPassPoints.length >= 2) {
      updateTape(currentPassPoints);
      gl.bindVertexArray(tapeVAO);
      gl.uniform3f(u_color, 0.9, 0.2, 0.1);
      gl.uniform1f(u_specular, 0.3);   // пропитанная лента: слабее и шире блик
      gl.uniform1f(u_shininess, 24.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, currentPassPoints.length * 2);
    }

    // ---- Каретка + линия связи ----
    if (currentIdx >= 0 && currentIdx < numPoints) {
      // Точка касания – интерполяция между соседними точками траектории
      // в координатах поверхности (θ, z, r), чтобы точка не уходила под оправку
      const pA = pathPoints[currentIdx];
      const pB = pathPoints[Math.min(currentIdx + 1, numPoints - 1)];
      const f = pathPos.f;
      const th = pA.theta + (pB.theta - pA.theta) * f;
      const rr = pA.r + (pB.r - pA.r) * f;
      const localTouch = [rr * Math.cos(th), rr * Math.sin(th), pA.z + (pB.z - pA.z) * f];
      const worldTouch = glMatrix.vec3.transformMat4(
        glMatrix.vec3.create(),
        glMatrix.vec3.fromValues(localTouch[0], localTouch[1], localTouch[2]),
        modelMatrix
      );

      const carriageX = params.R + CLEARANCE;
      const carriageY = 0.0;
      const carriageZ = localTouch[2];
      const carriagePos = [carriageX, carriageY, carriageZ];

      const lineVertices = new Float32Array([
        carriagePos[0], carriagePos[1], carriagePos[2],
        worldTouch[0], worldTouch[1], worldTouch[2]
      ]);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineVBO);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, lineVertices);
      gl.bindVertexArray(lineVAO);
      mvp = glMatrix.mat4.multiply(glMatrix.mat4.create(), vpMatrix, glMatrix.mat4.create());
      gl.uniformMatrix4fv(u_mvpMatrix, false, mvp);
      gl.uniform3f(u_color, 1.0, 0.5, 0.0);
      gl.uniform1f(u_lighting, 0.0);   // у линии нити нет нормали – плоский цвет
      gl.drawArrays(gl.LINES, 0, 2);
      gl.uniform1f(u_lighting, 1.0);

      const markerModel = glMatrix.mat4.translate(glMatrix.mat4.create(), glMatrix.mat4.create(), carriagePos);
      mvp = glMatrix.mat4.multiply(glMatrix.mat4.create(), vpMatrix, markerModel);
      gl.uniformMatrix4fv(u_mvpMatrix, false, mvp);
      gl.uniformMatrix4fv(u_modelMatrix, false, markerModel);
      gl.uniform3f(u_color, 0.1, 0.4, 0.9);
      gl.uniform1f(u_specular, 0.6);
      gl.uniform1f(u_shininess, 64.0);
      gl.bindVertexArray(markerVAO);
      gl.drawElements(gl.TRIANGLES, markerCount, gl.UNSIGNED_SHORT, 0);
    }
  }

  requestAnimationFrame(drawScene);
}


function setupMouseControls() {
  canvas.addEventListener('mousedown', (e) => {
    mouseDown = true;
    manualCameraActive = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  });
  window.addEventListener('mouseup', () => { mouseDown = false; });
  window.addEventListener('mousemove', (e) => {
    if (!mouseDown || !manualCameraActive) return;
    const dx = e.clientX - lastMouseX;
    const dy = e.clientY - lastMouseY;
    cameraAzimuth -= dx * 0.01;
    cameraElevation += dy * 0.01;
    cameraElevation = Math.max(-Math.PI / 2.1, Math.min(Math.PI / 2.1, cameraElevation));
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  });
  canvas.addEventListener('wheel', (e) => {
    if (!manualCameraActive) return;
    cameraDistance *= Math.exp(-e.deltaY * 0.001);
    cameraDistance = Math.max(2, Math.min(30, cameraDistance));
    e.preventDefault();
  });
}


function setupGUI() {
  const gui = new dat.GUI();
  gui.add(params, 'R', 0.5, 3.0).name('Радиус R').onChange(rebuildAll);
  gui.add(params, 'L', 1.0, 8.0).name('Длина L').onChange(rebuildAll);
  gui.add(params, 'rn', 0.1, 1.5).name('r полюс.отв.').onChange(rebuildAll);
  gui.add(params, 'tapeWidth', 0.05, 0.5).name('Ширина ленты').onChange(rebuildAll);
  gui.add(params, 'speed', 0.1, 5.0).name('Скорость (об/с)').onChange(rebuildAll);
  pauseController = gui.add(params, 'pause').name('Пауза').onChange((paused) => {
    // Снятие паузы после окончания намотки запускает её заново
    if (!paused && windingDone) {
      resetAnimation();
      setPause(false);
    }
  });
  gui.add({ view: 'Изометрия' }, 'view', ['Спереди', 'Сзади', 'Слева', 'Справа', 'Сверху', 'Снизу', 'Изометрия']).name('Проекция').onChange(updateView);
  gui.add({ reset: resetAnimation }, 'reset').name('Сброс анимации');
}


window.onload = async () => {
  if (!(await initWebGL())) return;
  rebuildAll();
  setupTapeBuffer();
  // Для оправки, каретки и нити атрибут 2 не подключён и берётся общее
  // значение 0 – середина ленты: ни кромки, ни градиента.
  gl.vertexAttrib1f(2, 0.0);
  buildMarkerGeometry();
  setupLineBuffer();
  setupMouseControls();
  setupGUI();

  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  gl.viewport(0, 0, canvas.width, canvas.height);
  window.addEventListener('resize', () => {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    gl.viewport(0, 0, canvas.width, canvas.height);
  });

  requestAnimationFrame(drawScene);
};